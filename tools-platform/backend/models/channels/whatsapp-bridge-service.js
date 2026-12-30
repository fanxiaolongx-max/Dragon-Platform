// WhatsApp 桥接服务：通过 WhatsApp Web 多设备协议（Baileys）接入个人/业务 WhatsApp，
// 支持「扫码登录」与「手机号配对码」两种绑定方式；收到的消息交给与 WeLink / 微信 / Telegram 相同的 Provider 处理。
// - 华为内网环境无法访问 web.whatsapp.com，自动禁用收发、扫码、配对与推送；
// - 人员与群组默认「仅白名单」，仅机主本人（含「发给自己」）与显式放行的联系人/群可使用，防止误回亲友消息；
// - 追踪机器人发出的消息 ID，彻底避免「发给自己」或自回复产生死循环。
const crypto = require('crypto');
const { runWithTenant, getTenantId } = require('../tenant-context');
const client = require('./whatsapp-client');
const configRepo = require('./whatsapp-config-repository');
const targetsRepo = require('./channel-targets-repository');
const welinkNetwork = require('./welink-network');
const access = require('./welink-access');
const { WeLinkProvider } = require('./welink-provider');

const CHANNEL = 'whatsapp';
const LABEL = 'WhatsApp';
const OWNER_NAME = '本人（WhatsApp 绑定号）';
const LOG_KEEP = 200;
const MAX_SENT_IDS = 500;
const MAX_PUSH_TARGETS = 200;
const MAX_PUSH_CHARS = 8000;
const QR_TIMEOUT_MS = 4 * 60 * 1000;
const PAIRING_TIMEOUT_MS = 3 * 60 * 1000;
const MAX_QR_REFRESH = 4;
const DISCONNECT_LOGGED_OUT = 401;
const DISCONNECT_RESTART_REQUIRED = 515;
const DISCONNECT_REPLACED = 440;
const instances = new Map();

const serviceError = (code, message, statusCode = 400) => Object.assign(new Error(message), { code, statusCode });

function getInstance(tenantId) {
    if (!instances.has(tenantId)) {
        instances.set(tenantId, {
            tenantId,
            handle: null,
            provider: null,
            config: null,
            runtime: 'idle',
            failureReason: null,
            startedAt: null,
            lastEventAt: null,
            lastError: null,
            logs: [],
            busy: null,
            chains: new Map(),
            sentIds: new Set(),
            groupSubjects: new Map(),
            reconnectTimer: null,
            reconnectAttempts: 0,
            closing: false,
            pairing: null
        });
    }
    return instances.get(tenantId);
}

function appendLog(instance, level, message) {
    instance.logs.push({ at: new Date().toISOString(), level, message: String(message || '').slice(0, 500) });
    if (instance.logs.length > LOG_KEEP) instance.logs.splice(0, instance.logs.length - LOG_KEEP);
}

async function withLock(instance, task) {
    while (instance.busy) await instance.busy.catch(() => {});
    const pending = task();
    instance.busy = pending;
    try {
        return await pending;
    } finally {
        if (instance.busy === pending) instance.busy = null;
    }
}

function trackSentId(instance, id) {
    const value = String(id || '').trim();
    if (!value) return;
    instance.sentIds.add(value);
    if (instance.sentIds.size > MAX_SENT_IDS) {
        const first = instance.sentIds.values().next().value;
        if (first) instance.sentIds.delete(first);
    }
}

function setFailure(instance, code, message) {
    instance.runtime = 'failed';
    instance.failureReason = message;
    instance.lastError = { code, message, at: new Date().toISOString() };
}

async function assertNotDisabledOnIntranet(refresh = false) {
    const check = await welinkNetwork.isWhatsappDisabled({ refresh });
    if (check.disabled) {
        throw serviceError('WHATSAPP_DISABLED_ON_INTRANET', check.hint || '华为内网环境无法连接 WhatsApp 外网服务，已自动禁用', 400);
    }
}

// ── 入站消息解析 ─────────────────────────────────────────

function unwrapMessageContent(raw) {
    let msg = raw;
    for (let i = 0; i < 4 && msg && typeof msg === 'object'; i += 1) {
        if (msg.ephemeralMessage?.message) { msg = msg.ephemeralMessage.message; continue; }
        if (msg.viewOnceMessage?.message) { msg = msg.viewOnceMessage.message; continue; }
        if (msg.viewOnceMessageV2?.message) { msg = msg.viewOnceMessageV2.message; continue; }
        if (msg.viewOnceMessageV2Extension?.message) { msg = msg.viewOnceMessageV2Extension.message; continue; }
        if (msg.documentWithCaptionMessage?.message) { msg = msg.documentWithCaptionMessage.message; continue; }
        break;
    }
    return msg || null;
}

function extractContextInfo(content) {
    if (!content || typeof content !== 'object') return null;
    return content.extendedTextMessage?.contextInfo
        || content.imageMessage?.contextInfo
        || content.videoMessage?.contextInfo
        || content.documentMessage?.contextInfo
        || content.audioMessage?.contextInfo
        || null;
}

function extractQuotedText(contextInfo) {
    const quoted = unwrapMessageContent(contextInfo?.quotedMessage);
    if (!quoted) return '';
    return String(
        quoted.conversation
        || quoted.extendedTextMessage?.text
        || quoted.imageMessage?.caption
        || quoted.videoMessage?.caption
        || quoted.documentMessage?.caption
        || ''
    ).replace(/\s*\n\s*/g, ' ').trim().slice(0, 300);
}

function isOwnerIdentifier(jidOrId, config) {
    if (!jidOrId || !config) return false;
    const stripped = configRepo.stripDeviceSuffix(jidOrId);
    const phone = configRepo.phoneFromJid(stripped) || configRepo.normalizePhone(stripped);
    const owners = new Set(configRepo.ownerIdsOf(config).map(v => v.toLowerCase()));
    if (owners.has(stripped.toLowerCase())) return true;
    if (phone && config.ownerPhone && phone === config.ownerPhone) return true;
    return false;
}

function addressedInGroup(content, contextInfo, config, sentIds) {
    const mentioned = Array.isArray(contextInfo?.mentionedJid) ? contextInfo.mentionedJid : [];
    if (mentioned.some(jid => isOwnerIdentifier(jid, config))) return true;
    if (contextInfo?.stanzaId && sentIds?.has?.(String(contextInfo.stanzaId))) return true;
    if (contextInfo?.participant && isOwnerIdentifier(contextInfo.participant, config)) return true;
    const rawText = String(content?.conversation || content?.extendedTextMessage?.text || content?.imageMessage?.caption || '').trim();
    if (config?.ownerPhone && new RegExp(`@${config.ownerPhone}(?!\\d)`).test(rawText)) return true;
    return false;
}

function inboundText(rawMessage, config) {
    const content = unwrapMessageContent(rawMessage?.message);
    if (!content) return '';
    const contextInfo = extractContextInfo(content);
    const parts = [];
    const quoted = extractQuotedText(contextInfo);
    if (quoted) parts.push(`> 引用：${quoted}`);
    let text = String(
        content.conversation
        || content.extendedTextMessage?.text
        || content.imageMessage?.caption
        || content.videoMessage?.caption
        || content.documentMessage?.caption
        || ''
    );
    if (config?.ownerPhone) {
        text = text.replace(new RegExp(`@${config.ownerPhone}(?!\\d)`, 'g'), '');
    }
    const lidUser = config?.ownerLid ? config.ownerLid.split('@')[0] : '';
    if (lidUser) {
        text = text.replace(new RegExp(`@${lidUser}(?!\\d)`, 'g'), '');
    }
    text = text.trim();
    if (text.startsWith('/')) return text;
    if (content.imageMessage) parts.push('[图片]');
    if (content.documentMessage) parts.push(`[文件${content.documentMessage.fileName ? `：${content.documentMessage.fileName}` : ''}]`);
    if (content.audioMessage) parts.push('[语音消息，暂不能识别]');
    if (content.videoMessage) parts.push('[视频]');
    if (content.stickerMessage) parts.push('[贴纸]');
    const hasBody = Boolean(text) || parts.length > (quoted ? 1 : 0);
    if (text) parts.push(text);
    return hasBody ? parts.join('\n').trim() : '';
}

const sessionIdFor = (kind, id) => `wa_${kind === 'group' ? 'g' : 'u'}_${crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 16)}`;

// ── 发送与入站处理 ───────────────────────────────────────

async function sendToJid(instance, jid, markdown, { quotedMessage } = {}) {
    const sock = instance.handle?.sock;
    if (!sock || instance.runtime !== 'ready') {
        throw serviceError('WHATSAPP_NOT_CONNECTED', 'WhatsApp 助理未连接，请在「全局设置 › 频道对接 › WhatsApp」扫码并启用', 503);
    }
    const formatted = client.toWhatsAppText(markdown) || '（无回复内容）';
    const chunks = client.chunkText(formatted);
    for (const [index, chunk] of chunks.entries()) {
        const options = quotedMessage && index === 0 ? { quoted: quotedMessage } : undefined;
        const sent = await sock.sendMessage(jid, { text: chunk }, options);
        if (sent?.key?.id) trackSentId(instance, sent.key.id);
    }
    return chunks.length;
}

async function resolveGroupSubject(instance, groupJid) {
    const cached = instance.groupSubjects.get(groupJid);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.subject;
    try {
        const meta = await instance.handle?.sock?.groupMetadata?.(groupJid);
        const subject = String(meta?.subject || '').trim();
        if (subject) {
            instance.groupSubjects.set(groupJid, { subject, at: Date.now() });
            return subject;
        }
    } catch { /* 群名查询失败时回退群 ID */ }
    return cached?.subject || '';
}

async function handleMessage(instance, rawMessage) {
    const key = rawMessage?.key || {};
    const remoteJid = configRepo.stripDeviceSuffix(key.remoteJid);
    if (!remoteJid || remoteJid === 'status@broadcast' || /@(?:broadcast|newsletter)$/i.test(remoteJid)) return;
    if (key.id && instance.sentIds.has(String(key.id))) return;
    const config = await runWithTenant(instance.tenantId, () => configRepo.getConfig());
    const isGroup = configRepo.isGroupJid(remoteJid);
    const isSelfChat = !isGroup && isOwnerIdentifier(remoteJid, config);
    // 忽略机主发给别人或群的手动聊天，仅处理「发给自己」（selfChatEnabled）的本人消息
    if (key.fromMe && !(isSelfChat && config.selfChatEnabled)) return;

    const content = unwrapMessageContent(rawMessage.message);
    if (!content) return;
    const contextInfo = extractContextInfo(content);
    if (isGroup && !addressedInGroup(content, contextInfo, config, instance.sentIds)) return;

    const text = inboundText(rawMessage, config);
    if (!text) return;

    const senderJid = isGroup
        ? configRepo.stripDeviceSuffix(key.participant || key.participantAlt || '')
        : (key.fromMe ? (config.ownerJid || remoteJid) : (key.remoteJidAlt ? configRepo.stripDeviceSuffix(key.remoteJidAlt) : remoteJid));
    if (!senderJid) return;

    const senderId = configRepo.targetIdFromJid(senderJid);
    const groupId = isGroup ? remoteJid : '';
    const toolSessionId = isGroup ? sessionIdFor('group', groupId) : sessionIdFor('user', senderId);
    const senderName = String(rawMessage.pushName || '').trim() || (isSelfChat ? (config.accountName || OWNER_NAME) : '');

    if (isGroup) {
        const subject = await resolveGroupSubject(instance, groupId);
        await runWithTenant(instance.tenantId, () => targetsRepo.upsertSession(CHANNEL, {
            toolSessionId,
            title: subject || groupId,
            kind: 'group',
            targetId: groupId,
            senderAccount: senderId
        }));
    }

    const allowed = access.checkInbound(config.access, { kind: isGroup ? 'group' : 'user', senderAccount: senderId, groupId }).allowed;
    const sock = instance.handle?.sock;
    const sendPresence = state => sock?.sendPresenceUpdate?.(state, remoteJid).catch?.(() => {});
    if (allowed) sendPresence('composing');
    const typingTimer = allowed ? setInterval(() => sendPresence('composing'), 8000) : null;

    try {
        const run = await instance.provider.runMessage({
            runId: `warun_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`,
            toolSessionId,
            text,
            context: { sendUserAccount: senderId, sendUserName: senderName },
            ...(isGroup ? { extParameters: { platformExtParam: { businessSessionType: 'group', businessSessionId: groupId } } } : {})
        });
        const finals = new Map();
        for await (const fact of run.facts) {
            if (fact.type === 'text.done') finals.set(fact.messageId, fact.content);
            if (fact.type !== 'message.done' || !finals.has(fact.messageId)) continue;
            const replyText = finals.get(fact.messageId);
            finals.delete(fact.messageId);
            try {
                await sendToJid(instance, remoteJid, replyText, { quotedMessage: isGroup ? rawMessage : undefined });
            } catch (error) {
                appendLog(instance, 'error', `回复 ${remoteJid} 失败：${error.message}`);
                await runWithTenant(instance.tenantId, () => targetsRepo.logMessage(CHANNEL, {
                    direction: 'out',
                    kind: isGroup ? 'group' : 'user',
                    targetId: groupId || senderId,
                    text: replyText,
                    status: 'error',
                    trigger: 'reply',
                    source: 'whatsapp-send',
                    error: error.message
                }));
            }
        }
        await run.result();
    } finally {
        clearInterval(typingTimer);
        if (allowed) sendPresence('paused');
    }
}

function enqueue(instance, rawMessage) {
    const key = String(rawMessage?.key?.remoteJid || 'unknown');
    const next = (instance.chains.get(key) || Promise.resolve())
        .then(() => handleMessage(instance, rawMessage))
        .catch(error => appendLog(instance, 'error', `处理消息失败：${error.message}`))
        .finally(() => { if (instance.chains.get(key) === next) instance.chains.delete(key); });
    instance.chains.set(key, next);
}

// ── 生命周期与断线重连 ───────────────────────────────────

function cancelPairing(instance) {
    if (instance.pairing) {
        try { instance.pairing.cancel(); } catch { /* ignore */ }
        instance.pairing = null;
    }
}

async function stopInstance(instance, reason = 'stop') {
    instance.closing = true;
    clearTimeout(instance.reconnectTimer);
    instance.reconnectTimer = null;
    instance.reconnectAttempts = 0;
    const { handle, provider } = instance;
    instance.handle = null;
    instance.provider = null;
    instance.startedAt = null;
    instance.runtime = 'idle';
    if (handle) {
        handle.close();
        appendLog(instance, 'info', `WhatsApp 连接已关闭（${reason}）`);
    }
    if (provider) await provider.dispose().catch(() => {});
    instance.closing = false;
}

function extractStatusCode(lastDisconnect) {
    return Number(
        lastDisconnect?.error?.output?.statusCode
        || lastDisconnect?.error?.statusCode
        || lastDisconnect?.error?.data?.statusCode
        || 0
    );
}

async function saveLinkedIdentity(tenantId, sockUser, source) {
    const rawId = sockUser?.id || '';
    const rawLid = sockUser?.lid || '';
    const ownerJid = configRepo.stripDeviceSuffix(rawId);
    const ownerLid = configRepo.stripDeviceSuffix(rawLid);
    const ownerPhone = configRepo.phoneFromJid(ownerJid);
    const accountName = String(sockUser?.name || '').trim();
    if (!ownerJid && !ownerPhone) return null;
    return runWithTenant(tenantId, () => configRepo.saveConfig({
        ...(ownerPhone ? { ownerPhone } : {}),
        ...(ownerJid ? { ownerJid } : {}),
        ...(ownerLid ? { ownerLid } : {}),
        ...(accountName ? { accountName } : {}),
        ...(source ? { source } : {})
    }));
}

function scheduleReconnect(instance, delayMs) {
    clearTimeout(instance.reconnectTimer);
    instance.reconnectTimer = setTimeout(async () => {
        instance.reconnectTimer = null;
        if (instance.closing) return;
        const waCheck = await welinkNetwork.isWhatsappDisabled().catch(() => ({ disabled: false }));
        if (waCheck.disabled) {
            await stopInstance(instance, 'intranet-disabled');
            return;
        }
        const config = await runWithTenant(instance.tenantId, () => configRepo.getRawConfig()).catch(() => null);
        if (!config?.enabled || !configRepo.hasAuthState(instance.tenantId)) return;
        try {
            await startSocket(instance, config);
        } catch (error) {
            setFailure(instance, 'WHATSAPP_RECONNECT_FAILED', error.message);
            appendLog(instance, 'warn', `WhatsApp 重连失败：${error.message}`);
            instance.reconnectAttempts += 1;
            scheduleReconnect(instance, Math.min(60000, 3000 * instance.reconnectAttempts));
        }
    }, delayMs);
    instance.reconnectTimer.unref?.();
}

async function startSocket(instance, config) {
    if (!configRepo.hasAuthState(instance.tenantId)) {
        throw serviceError('WHATSAPP_NOT_LINKED', '尚未绑定 WhatsApp 账号：请先点击「扫码登录」或使用「手机号配对码」完成关联。');
    }
    if (instance.handle) {
        instance.handle.close();
        instance.handle = null;
    }
    if (!instance.provider) {
        instance.provider = new WeLinkProvider({
            tenantId: instance.tenantId,
            channel: CHANNEL,
            label: LABEL,
            configRepo,
            accountIsReadable: true,
            defaultUserName: account => (isOwnerIdentifier(account, instance.config) ? (instance.config?.accountName || OWNER_NAME) : null),
            getRuntimeStatus: () => ({ state: instance.runtime }),
            log: entry => appendLog(instance, entry.level || 'info', entry.message || '')
        });
    }
    instance.config = config;
    instance.runtime = 'starting';
    instance.failureReason = null;
    instance.startedAt = new Date().toISOString();

    const handle = await client.createSocket({
        authDir: configRepo.authDir(instance.tenantId),
        onConnectionUpdate: async (update, DisconnectReason = {}) => {
            if (instance.handle !== handle || instance.closing) return;
            const { connection, lastDisconnect, qr } = update || {};
            if (qr) {
                setFailure(instance, 'WHATSAPP_AUTH_REQUIRED', 'WhatsApp 会话需要重新授权，请点击「扫码登录」或使用配对码重新绑定。');
                appendLog(instance, 'warn', '连接要求重新扫码授权，已暂停自动连接');
                handle.close();
                instance.handle = null;
                return;
            }
            if (connection === 'open') {
                instance.runtime = 'ready';
                instance.failureReason = null;
                instance.lastError = null;
                instance.reconnectAttempts = 0;
                instance.lastEventAt = new Date().toISOString();
                const updated = await saveLinkedIdentity(instance.tenantId, handle.sock?.user, config.source || undefined).catch(() => null);
                if (updated) instance.config = updated;
                appendLog(instance, 'info', `WhatsApp 已连接（${instance.config?.ownerPhone || handle.sock?.user?.id || '已绑定'}）`);
                return;
            }
            if (connection === 'close') {
                const statusCode = extractStatusCode(lastDisconnect);
                const loggedOutCode = DisconnectReason.loggedOut || DISCONNECT_LOGGED_OUT;
                const replacedCode = DisconnectReason.connectionReplaced || DISCONNECT_REPLACED;
                const restartCode = DisconnectReason.restartRequired || DISCONNECT_RESTART_REQUIRED;
                if (statusCode === loggedOutCode) {
                    configRepo.clearAuthState(instance.tenantId);
                    setFailure(instance, 'WHATSAPP_LOGGED_OUT', 'WhatsApp 已在手机端退出此关联设备，请重新扫码或配对登录。');
                    appendLog(instance, 'error', 'WhatsApp 设备已被手机端注销（401），已清除旧凭据');
                    instance.handle = null;
                    return;
                }
                if (statusCode === replacedCode) {
                    setFailure(instance, 'WHATSAPP_REPLACED', '同一 WhatsApp 凭据正被另一个客户端占用（440），请停用重复实例后重试。');
                    appendLog(instance, 'warn', 'WhatsApp 连接被替换（440）');
                    instance.handle = null;
                    return;
                }
                instance.runtime = 'reconnecting';
                instance.failureReason = lastDisconnect?.error?.message || `连接已断开（code=${statusCode || 'unknown'}）`;
                instance.handle = null;
                const delay = statusCode === restartCode ? 800 : Math.min(30000, 2000 * (++instance.reconnectAttempts));
                appendLog(instance, 'warn', `WhatsApp 连接断开（code=${statusCode || 'unknown'}），${Math.round(delay / 1000)} 秒后重连`);
                scheduleReconnect(instance, delay);
            }
        },
        onMessagesUpsert: ({ messages, type } = {}) => {
            if (instance.handle !== handle || instance.closing) return;
            if (type && type !== 'notify') return;
            instance.lastEventAt = new Date().toISOString();
            for (const msg of messages || []) {
                if (!msg?.message || !msg?.key?.remoteJid) continue;
                enqueue(instance, msg);
            }
        }
    });
    instance.handle = handle;
    appendLog(instance, 'info', '已启动 WhatsApp 多设备连接');
}

async function connect(tenantId = getTenantId()) {
    await assertNotDisabledOnIntranet();
    const instance = getInstance(tenantId);
    cancelPairing(instance);
    return withLock(instance, () => runWithTenant(tenantId, async () => {
        const config = await configRepo.getRawConfig();
        if (instance.handle && instance.runtime === 'ready') {
            instance.config = config;
            return getStatus(tenantId);
        }
        await startSocket(instance, config);
        return getStatus(tenantId);
    }));
}

async function disconnect(tenantId = getTenantId()) {
    const instance = getInstance(tenantId);
    cancelPairing(instance);
    return withLock(instance, async () => {
        await stopInstance(instance, 'manual');
        return getStatus(tenantId);
    });
}

async function restart(tenantId = getTenantId()) {
    await assertNotDisabledOnIntranet();
    await disconnect(tenantId);
    return connect(tenantId);
}

async function applyConfig(tenantId = getTenantId()) {
    const waCheck = await welinkNetwork.isWhatsappDisabled();
    const config = await runWithTenant(tenantId, () => configRepo.getRawConfig());
    const instance = getInstance(tenantId);
    if (!config.enabled || !configRepo.hasAuthState(tenantId) || waCheck.disabled) {
        if (instance.handle || instance.reconnectTimer) await disconnect(tenantId);
        return getStatus(tenantId);
    }
    try {
        await connect(tenantId);
    } catch (error) {
        instance.lastError = { code: error.code || 'WHATSAPP_START_FAILED', message: error.message, at: new Date().toISOString() };
    }
    return getStatus(tenantId);
}

async function logout(tenantId = getTenantId()) {
    const instance = getInstance(tenantId);
    cancelPairing(instance);
    return withLock(instance, () => runWithTenant(tenantId, async () => {
        try {
            if (instance.handle?.sock?.logout) await instance.handle.sock.logout().catch(() => {});
        } catch { /* ignore */ }
        await stopInstance(instance, 'logout');
        configRepo.clearAuthState(tenantId);
        await configRepo.saveConfig({ enabled: false, ownerJid: '', ownerLid: '', accountName: '', source: '' });
        appendLog(instance, 'info', '已退出 WhatsApp 关联设备并清除本地认证凭据');
        return { ok: true, status: await getStatus(tenantId), config: await configRepo.getPublicConfig() };
    }));
}

// ── 扫码登录 & 手机号配对码 ──────────────────────────────

/**
 * 平台扫码登录：打开临时 Baileys 会话，流式推送二维码；手机 WhatsApp 扫码后自动处理 515 重启并完成登录。
 */
async function runQrAuth(tenantId, onSnapshot = () => {}) {
    await assertNotDisabledOnIntranet(true);
    const instance = getInstance(tenantId);
    cancelPairing(instance);
    await withLock(instance, async () => {
        if (instance.handle || instance.reconnectTimer) await stopInstance(instance, 'qr-relink');
        // 重新扫码时先清理旧凭据，避免旧会话拦截二维码下发
        configRepo.clearAuthState(tenantId);
    });

    let activeHandle = null;
    let finished = false;
    let qrCount = 0;
    let restartCount = 0;

    return new Promise((resolve, reject) => {
        let timer = null;
        const cleanup = () => {
            clearTimeout(timer);
            if (instance.pairing?.cancel === cancel) instance.pairing = null;
            if (activeHandle) { activeHandle.close(); activeHandle = null; }
        };
        const finish = async (result, snapshot) => {
            if (finished) return;
            finished = true;
            cleanup();
            if (snapshot) onSnapshot(snapshot);
            resolve(result);
        };
        const cancel = () => {
            if (finished) return;
            finished = true;
            cleanup();
            resolve({ saved: false });
        };
        instance.pairing = { mode: 'qr', cancel };
        timer = setTimeout(() => {
            finish({ saved: false }, { type: 'failed', serviceError: { message: '扫码登录超时，请重试' } });
        }, QR_TIMEOUT_MS);

        const openPairingSocket = async () => {
            if (finished) return;
            try {
                const handle = await client.createSocket({
                    authDir: configRepo.authDir(tenantId),
                    onConnectionUpdate: async (update, DisconnectReason = {}) => {
                        if (finished || activeHandle !== handle) return;
                        const { connection, lastDisconnect, qr } = update || {};
                        if (qr) {
                            qrCount += 1;
                            if (qrCount > MAX_QR_REFRESH) {
                                await finish({ saved: false }, { type: 'failed', serviceError: { message: '二维码多次过期未扫描，请重试' } });
                                return;
                            }
                            if (qrCount > 1) onSnapshot({ type: 'expired' });
                            onSnapshot({
                                type: 'qrcode_generated',
                                qrcode: qr,
                                display: { qrcode: qr },
                                expiresAt: new Date(Date.now() + 60 * 1000).toISOString()
                            });
                            return;
                        }
                        if (connection === 'open') {
                            const savedConfig = await saveLinkedIdentity(tenantId, handle.sock?.user, 'qrcode');
                            appendLog(instance, 'info', `WhatsApp 扫码绑定成功（${savedConfig?.ownerPhone || handle.sock?.user?.id || '已绑定'}）`);
                            const saved = { saved: true, status: null };
                            finished = true;
                            clearTimeout(timer);
                            if (instance.pairing?.cancel === cancel) instance.pairing = null;
                            handle.close();
                            activeHandle = null;
                            onSnapshot({ type: 'confirmed' });
                            saved.status = await applyConfig(tenantId);
                            resolve(saved);
                            return;
                        }
                        if (connection === 'close') {
                            const statusCode = extractStatusCode(lastDisconnect);
                            const restartCode = DisconnectReason.restartRequired || DISCONNECT_RESTART_REQUIRED;
                            if (statusCode === restartCode && restartCount < 2) {
                                restartCount += 1;
                                onSnapshot({ type: 'scanned' });
                                handle.close();
                                activeHandle = null;
                                setTimeout(openPairingSocket, 400);
                                return;
                            }
                            const message = lastDisconnect?.error?.message || `连接关闭（code=${statusCode || 'unknown'}）`;
                            await finish({ saved: false }, { type: 'failed', serviceError: { message } });
                        }
                    }
                });
                if (finished) { handle.close(); return; }
                activeHandle = handle;
            } catch (error) {
                if (!finished) {
                    finished = true;
                    cleanup();
                    reject(error);
                }
            }
        };

        openPairingSocket();
    });
}

/**
 * 手机号 8 位配对码登录：适合在手机浏览器或不便扫码的场景。
 * 返回格式化的配对码（如 ABCD-1234），后台保持配对连接最长 3 分钟等待手机确认。
 */
async function requestPairingCode(tenantId, rawPhone) {
    await assertNotDisabledOnIntranet(true);
    const phone = configRepo.normalizePhone(rawPhone);
    if (!phone) {
        throw serviceError('WHATSAPP_PHONE_INVALID', '请输入包含国家码的手机号（纯数字，例如 8613800138000 或 2010xxxxxxxx）');
    }
    const instance = getInstance(tenantId);
    cancelPairing(instance);
    await withLock(instance, async () => {
        if (instance.handle || instance.reconnectTimer) await stopInstance(instance, 'pairing-code');
        configRepo.clearAuthState(tenantId);
    });

    let activeHandle = null;
    let done = false;
    let restartCount = 0;

    const cleanup = () => {
        if (instance.pairing?.cancel === cancel) instance.pairing = null;
        if (activeHandle) { activeHandle.close(); activeHandle = null; }
    };
    const cancel = () => {
        if (done) return;
        done = true;
        cleanup();
    };
    instance.pairing = { mode: 'code', phone, cancel };

    const timeout = setTimeout(cancel, PAIRING_TIMEOUT_MS);
    timeout.unref?.();

    const attachBackgroundLifecycle = () => client.createSocket({
        authDir: configRepo.authDir(tenantId),
        onConnectionUpdate: async (update, DisconnectReason = {}) => {
            if (done) return;
            const { connection, lastDisconnect } = update || {};
            if (connection === 'open') {
                done = true;
                clearTimeout(timeout);
                const savedConfig = await saveLinkedIdentity(tenantId, activeHandle?.sock?.user, 'pairing-code');
                appendLog(instance, 'info', `WhatsApp 配对码绑定成功（${savedConfig?.ownerPhone || phone}）`);
                cleanup();
                await applyConfig(tenantId).catch(() => {});
                return;
            }
            if (connection === 'close') {
                const code = extractStatusCode(lastDisconnect);
                const restartCode = DisconnectReason.restartRequired || DISCONNECT_RESTART_REQUIRED;
                if (code === restartCode && restartCount < 2) {
                    restartCount += 1;
                    if (activeHandle) { activeHandle.close(); activeHandle = null; }
                    setTimeout(async () => {
                        if (done) return;
                        try { activeHandle = await attachBackgroundLifecycle(); } catch { cancel(); }
                    }, 400);
                    return;
                }
                cancel();
            }
        }
    });

    try {
        activeHandle = await attachBackgroundLifecycle();
        if (typeof activeHandle.sock?.requestPairingCode !== 'function') {
            throw serviceError('WHATSAPP_PAIRING_UNSUPPORTED', '当前协议库不支持手机号配对码，请使用扫码登录');
        }
        // 等待 WebSocket 握手初始化完成再请求配对码
        await new Promise(resolve => setTimeout(resolve, 1200));
        if (done || !activeHandle) throw serviceError('WHATSAPP_PAIRING_ABORTED', '配对会话已中断，请重试');
        const rawCode = String(await activeHandle.sock.requestPairingCode(phone)).trim();
        const code = rawCode.length === 8 && !rawCode.includes('-') ? `${rawCode.slice(0, 4)}-${rawCode.slice(4)}` : rawCode;
        await runWithTenant(tenantId, () => configRepo.saveConfig({ ownerPhone: phone }));
        appendLog(instance, 'info', `已生成 WhatsApp 配对码（phone=${phone}）`);
        return { ok: true, phone, code, expiresInSeconds: Math.round(PAIRING_TIMEOUT_MS / 1000) };
    } catch (error) {
        clearTimeout(timeout);
        cancel();
        throw error.statusCode ? error : serviceError('WHATSAPP_PAIRING_FAILED', `获取配对码失败：${error.message}`, 502);
    }
}

// ── 状态 / 诊断 / 测试 ───────────────────────────────────

async function getStatus(tenantId = getTenantId()) {
    const waCheck = await welinkNetwork.isWhatsappDisabled();
    return runWithTenant(tenantId, async () => {
        const config = await configRepo.getRawConfig();
        const instance = getInstance(tenantId);
        const linked = configRepo.hasAuthState(tenantId);
        const running = Boolean(instance.handle || instance.reconnectTimer);
        const state = running ? instance.runtime : 'idle';
        const summary = await targetsRepo.countSummary(CHANNEL).catch(() => null);
        return {
            channel: CHANNEL,
            tenantId,
            enabled: waCheck.disabled ? false : config.enabled,
            configEnabled: config.enabled,
            disabledByIntranet: Boolean(waCheck.disabled),
            disabledReason: waCheck.reason || null,
            disabledHint: waCheck.hint || null,
            configured: linked,
            linked,
            runtime: {
                state: waCheck.disabled ? 'idle' : state,
                failureReason: waCheck.disabled ? (waCheck.hint || '华为内网已自动停用') : (running ? instance.failureReason : (instance.lastError?.message || null))
            },
            connected: waCheck.disabled ? false : (state === 'ready'),
            startedAt: instance.startedAt,
            lastEventAt: instance.lastEventAt,
            lastError: instance.lastError,
            stale: false,
            staleReason: null,
            provider: instance.provider ? { ...instance.provider.stats, activeRuns: instance.provider.activeRuns.size } : null,
            summary,
            account: {
                phone: config.ownerPhone,
                jid: config.ownerJid,
                name: config.accountName,
                source: config.source
            },
            pairingPending: Boolean(instance.pairing)
        };
    });
}

async function getDiagnostics(tenantId = getTenantId()) {
    const instance = getInstance(tenantId);
    const status = await getStatus(tenantId);
    return {
        status,
        runtime: {
            ...status.runtime,
            lastEventAt: instance.lastEventAt,
            pendingChains: instance.chains.size,
            cachedGroups: instance.groupSubjects.size
        },
        logs: instance.logs.slice(-LOG_KEEP).reverse()
    };
}

async function testConnection(tenantId = getTenantId()) {
    const waCheck = await welinkNetwork.isWhatsappDisabled();
    if (waCheck.disabled) {
        return {
            ok: false,
            steps: [{ key: 'intranet', label: '网络环境检查', ok: false, detail: waCheck.hint || '华为内网环境无法访问 WhatsApp 外网服务（web.whatsapp.com），已自动禁用' }]
        };
    }
    const steps = [];
    const addStep = (key, label, ok, detail) => steps.push({ key, label, ok, detail: detail || '' });
    const linked = configRepo.hasAuthState(tenantId);
    const config = await runWithTenant(tenantId, () => configRepo.getRawConfig());
    if (!linked) {
        addStep('auth', '设备绑定', false, '尚未绑定 WhatsApp 账号：请先扫码登录或使用手机号配对码');
        return { ok: false, steps };
    }
    addStep('auth', '设备绑定', true, `${config.accountName || config.ownerPhone || '已保存多设备凭据'}（来源：${config.source === 'pairing-code' ? '配对码' : '扫码'}）`);
    const instance = getInstance(tenantId);
    const wasRunning = Boolean(instance.handle);
    try {
        await connect(tenantId);
        const until = Date.now() + 15000;
        while (instance.runtime === 'starting' && Date.now() < until) {
            await new Promise(resolve => setTimeout(resolve, 250));
        }
        const ok = instance.runtime === 'ready';
        addStep('socket', '多设备长连接', ok, ok ? '已就绪，可以在 WhatsApp 中发消息给助理了' : (instance.failureReason || `当前状态：${instance.runtime}`));
    } catch (error) {
        addStep('socket', '多设备长连接', false, error.message);
    }
    if (!config.enabled && !wasRunning) {
        await disconnect(tenantId);
        addStep('cleanup', '恢复状态', true, '频道未启用，测试连接已断开');
    }
    return { ok: steps.every(step => step.ok), steps };
}

// ── 主动推送 ─────────────────────────────────────────────

async function push(tenantId = getTenantId(), { text, targets, trigger = 'system', source = '' } = {}) {
    await assertNotDisabledOnIntranet();
    const content = String(text || '').trim();
    if (!content) throw serviceError('WHATSAPP_PUSH_EMPTY', '推送内容不能为空');
    if (content.length > MAX_PUSH_CHARS) throw serviceError('WHATSAPP_PUSH_TOO_LONG', `推送内容不能超过 ${MAX_PUSH_CHARS} 字`);
    return runWithTenant(tenantId, async () => {
        const config = await configRepo.getConfig();
        const finalTargets = configRepo.normalizeTargets(Array.isArray(targets) && targets.length ? targets : config.push.defaultTargets).slice(0, MAX_PUSH_TARGETS);
        if (!finalTargets.length) throw serviceError('WHATSAPP_PUSH_NO_TARGET', '没有推送目标：请选择会话，或在「频道对接 › WhatsApp」配置默认推送范围');
        const instance = getInstance(tenantId);
        if (!instance.handle || instance.runtime !== 'ready') {
            throw serviceError('WHATSAPP_NOT_CONNECTED', 'WhatsApp 助理未连接，请在「全局设置 › 频道对接 › WhatsApp」启用并连接', 503);
        }
        const results = [];
        for (const target of finalTargets) {
            const stored = await targetsRepo.getTarget(CHANNEL, target.kind, target.id);
            const verdict = access.checkTarget(config.access, target);
            let error = '';
            if (!verdict.allowed) {
                error = access.describeDenial(verdict);
            } else {
                const jid = configRepo.toJid(target.id, target.kind);
                if (!jid) error = '无效的 WhatsApp 会话标识';
                else {
                    try { await sendToJid(instance, jid, content); } catch (sendError) { error = sendError.message || String(sendError); }
                }
            }
            results.push({ kind: target.kind, id: target.id, name: stored?.name || target.id, ok: !error, ...(error ? { error } : {}) });
            await targetsRepo.logMessage(CHANNEL, {
                direction: 'out',
                kind: target.kind,
                targetId: target.id,
                text: content,
                trigger,
                source,
                status: error ? (verdict.allowed ? 'error' : 'denied') : 'ok',
                error: error || null,
                toolSessionId: stored?.toolSessionId || null
            });
        }
        const sent = results.filter(item => item.ok).length;
        return { ok: sent === results.length, sent, failed: results.length - sent, results };
    });
}

async function autoStartAll(listTenantIds) {
    const waCheck = await welinkNetwork.isWhatsappDisabled();
    if (waCheck.disabled) {
        console.log('[WhatsApp] 检测到处于华为内网环境，自动禁用 WhatsApp 助理的连接。');
        return;
    }
    const ids = new Set(['default']);
    try {
        (await listTenantIds()).forEach(id => id && ids.add(id));
    } catch (error) {
        console.warn('[WhatsApp] 读取租户列表失败，仅检查默认租户：', error.message);
    }
    for (const tenantId of ids) {
        try {
            const status = await applyConfig(tenantId);
            if (status.enabled && status.configured) console.log(`[WhatsApp] 租户 ${tenantId} 已启动 WhatsApp 多设备连接`);
        } catch (error) {
            console.warn(`[WhatsApp] 租户 ${tenantId} 自动连接失败：${error.message}`);
        }
    }
}

async function stopAll() {
    await Promise.allSettled([...instances.values()].map(instance => {
        cancelPairing(instance);
        return stopInstance(instance, 'shutdown');
    }));
}

function resetForTests() {
    for (const instance of instances.values()) {
        cancelPairing(instance);
        clearTimeout(instance.reconnectTimer);
        if (instance.handle) instance.handle.close();
    }
    instances.clear();
}

module.exports = {
    CHANNEL,
    connect,
    disconnect,
    restart,
    applyConfig,
    logout,
    runQrAuth,
    requestPairingCode,
    getStatus,
    getDiagnostics,
    testConnection,
    push,
    autoStartAll,
    stopAll,
    inboundText,
    addressedInGroup,
    isOwnerIdentifier,
    resetForTests
};
