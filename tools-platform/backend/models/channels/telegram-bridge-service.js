// Telegram 桥接服务：每个 Bot 一条 getUpdates 长轮询，收到的消息交给与 WeLink / 微信相同的 Provider 处理
// （访问控制、斜杠命令、Dragon Claw 回复、联系人与消息日志都复用），回复再经 Bot API 发回。
// 群里只有 @Bot 或回复 Bot 的消息才处理。同一个 Bot 同时只能有一个程序收消息，冲突时 Telegram 返回 409。
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { runWithTenant, getTenantId } = require('../tenant-context');
const api = require('./telegram-client');
const configRepo = require('./telegram-config-repository');
const targetsRepo = require('./channel-targets-repository');
const welinkNetwork = require('./welink-network');
const access = require('./welink-access');
const { WeLinkProvider } = require('./welink-provider');

const CHANNEL = 'telegram';
const LABEL = 'Telegram';
const LOG_KEEP = 200;
const MAX_PUSH_TARGETS = 200;
const MAX_PUSH_CHARS = 8000;
const POLL_SECONDS = 25;
const COMMANDS = [
    { command: 'new', description: '开启新对话（清空上下文）' },
    { command: 'schedule', description: '查看或创建定时任务' },
    { command: 'status', description: '查看助理运行状态' },
    { command: 'whoami', description: '查看我的账号与会话信息' },
    { command: 'help', description: '查看助理能力与命令' }
];
const instances = new Map();

const serviceError = (code, message, statusCode = 400) => Object.assign(new Error(message), { code, statusCode });

function getInstance(tenantId) {
    if (!instances.has(tenantId)) instances.set(tenantId, { tenantId, workers: new Map(), offsets: {}, logs: [], busy: null, startedAt: null, lastError: null });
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

function sleep(ms, signal) {
    return new Promise(resolve => {
        if (signal?.aborted) return resolve();
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        return undefined;
    });
}

// ── 入站消息 ─────────────────────────────────────────────

const personName = user => [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || (user?.username ? `@${user.username}` : '');

/** 群消息是否在叫这个 Bot：@用户名、带 @用户名 的命令，或直接回复它的消息。 */
function addressedToBot(message, bot) {
    if (message.chat?.type === 'private') return true;
    if (String(message.reply_to_message?.from?.id || '') === bot.id) return true;
    const source = String(message.text || message.caption || '');
    return new RegExp(`@${bot.username}(?![A-Za-z0-9_])`, 'i').test(source);
}

function inboundText(message, bot) {
    const parts = [];
    const quoted = message.quote?.text || message.reply_to_message?.text || message.reply_to_message?.caption;
    if (quoted) parts.push(`> 引用：${String(quoted).replace(/\s*\n\s*/g, ' ').slice(0, 300)}`);
    let text = String(message.text || message.caption || '').replace(new RegExp(`@${bot.username}(?![A-Za-z0-9_])`, 'gi'), '').trim();
    if (/^\/start(?:\s|$)/i.test(text)) text = '/help';
    // 命令必须在开头才会被识别，这时不带引用
    if (text.startsWith('/')) return text;
    if (message.photo) parts.push('[图片]');
    if (message.document) parts.push(`[文件${message.document.file_name ? `：${message.document.file_name}` : ''}]`);
    if (message.voice || message.audio) parts.push('[语音消息，暂不能识别]');
    if (message.video || message.video_note || message.animation) parts.push('[视频]');
    if (message.sticker) parts.push(`[表情${message.sticker.emoji ? `：${message.sticker.emoji}` : ''}]`);
    const hasBody = Boolean(text) || parts.length > (quoted ? 1 : 0);
    if (text) parts.push(text);
    return hasBody ? parts.join('\n').trim() : '';
}

const sessionIdFor = (kind, id) => `tg_${kind === 'group' ? 'g' : 'u'}_${crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 16)}`;

async function handleMessage(instance, worker, message) {
    const { bot } = worker;
    const text = inboundText(message, bot);
    if (!text) return;
    const isGroup = message.chat.type !== 'private';
    const sender = configRepo.targetId(bot.username, message.from.id);
    const groupId = isGroup ? configRepo.targetId(bot.username, message.chat.id) : '';
    const toolSessionId = isGroup ? sessionIdFor('group', groupId) : sessionIdFor('user', sender);
    const reply = { threadId: message.is_topic_message ? message.message_thread_id : 0, replyTo: isGroup ? message.message_id : 0 };
    if (isGroup) {
        await runWithTenant(instance.tenantId, () => targetsRepo.upsertSession(CHANNEL, { toolSessionId, title: `${bot.name} · ${message.chat.title || message.chat.id}`, kind: 'group', targetId: groupId, senderAccount: sender }));
    }
    // 不在名单里的人不显示「正在输入」，避免陌生人探测到有人在用
    const config = await runWithTenant(instance.tenantId, () => configRepo.getConfig());
    const allowed = access.checkInbound(config.access, { kind: isGroup ? 'group' : 'user', senderAccount: sender, groupId }).allowed;
    const typing = () => api.call(bot.token, 'sendChatAction', { chat_id: message.chat.id, action: 'typing', ...(reply.threadId ? { message_thread_id: reply.threadId } : {}) }).catch(() => {});
    if (allowed) typing();
    const typingTimer = allowed ? setInterval(typing, 4500) : null;
    try {
        const run = await worker.provider.runMessage({
            runId: `tgrun_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`,
            toolSessionId,
            text,
            context: { sendUserAccount: sender, sendUserName: personName(message.from) },
            ...(isGroup ? { extParameters: { platformExtParam: { businessSessionType: 'group', businessSessionId: groupId } } } : {})
        });
        const finals = new Map();
        for await (const fact of run.facts) {
            if (fact.type === 'text.done') finals.set(fact.messageId, fact.content);
            if (fact.type !== 'message.done' || !finals.has(fact.messageId)) continue;
            const content = finals.get(fact.messageId);
            finals.delete(fact.messageId);
            try {
                await api.sendMarkdown(bot.token, message.chat.id, content, reply);
            } catch (error) {
                appendLog(instance, 'error', `@${bot.username} 回复失败：${error.message}`);
                await runWithTenant(instance.tenantId, () => targetsRepo.logMessage(CHANNEL, { direction: 'out', kind: isGroup ? 'group' : 'user', targetId: groupId || sender, text: content, status: 'error', trigger: 'reply', source: 'telegram-send', error: error.message }));
            }
        }
        await run.result();
    } finally {
        clearInterval(typingTimer);
    }
}

/** 同一会话的消息按顺序处理，不同会话并行；不阻塞长轮询。 */
function enqueue(instance, worker, message) {
    const key = String(message.chat.id);
    const next = (worker.chains.get(key) || Promise.resolve())
        .then(() => handleMessage(instance, worker, message))
        .catch(error => appendLog(instance, 'error', `@${worker.bot.username} 处理消息失败：${error.message}`))
        .finally(() => { if (worker.chains.get(key) === next) worker.chains.delete(key); });
    worker.chains.set(key, next);
}

async function pollLoop(instance, worker, signal) {
    const { bot } = worker;
    let failures = 0;
    while (!signal.aborted) {
        try {
            const offset = Number(instance.offsets[bot.id]) || 0;
            // 第一轮立即返回，状态能马上变成「已连接」
            const wait = worker.lastPollAt ? POLL_SECONDS : 0;
            const updates = await api.call(bot.token, 'getUpdates', { timeout: wait, allowed_updates: ['message'], ...(offset ? { offset } : {}) }, { timeoutMs: (wait + 15) * 1000, signal });
            if (signal.aborted) break;
            failures = 0;
            Object.assign(worker, { runtime: 'ready', failureReason: null, lastPollAt: new Date().toISOString() });
            if (!updates.length) continue;
            // 先存游标再处理：重启后不会把同一条消息再执行一遍
            instance.offsets[bot.id] = updates.at(-1).update_id + 1;
            await runWithTenant(instance.tenantId, () => configRepo.saveOffsets(instance.offsets)).catch(error => appendLog(instance, 'warn', `保存同步游标失败：${error.message}`));
            for (const { message } of updates) {
                if (!message?.chat || !message.from || message.from.is_bot || message.chat.type === 'channel') continue;
                if (!addressedToBot(message, bot)) continue;
                appendLog(instance, 'info', `@${bot.username} 收到${message.chat.type === 'private' ? '单聊' : '群聊'}消息：from=${message.from.id}`);
                enqueue(instance, worker, message);
            }
        } catch (error) {
            if (signal.aborted) break;
            failures += 1;
            let pause = Math.min(30000, 2000 * failures);
            worker.runtime = 'reconnecting';
            worker.failureReason = error.message;
            if (error.errorCode === 401 || error.errorCode === 404) {
                worker.runtime = 'failed';
                worker.failureReason = '令牌已失效，请在 @BotFather 重新获取后更新';
                pause = 5 * 60 * 1000;
            } else if (error.errorCode === 409) {
                worker.runtime = 'failed';
                worker.failureReason = /webhook/i.test(error.message) ? '这个 Bot 设置了 webhook，需先取消后才能收消息' : '这个 Bot 正被另一个程序（如 OpenClaw）占用，请先停掉它';
                pause = 30000;
            } else if (error.retryAfter) pause = error.retryAfter * 1000;
            appendLog(instance, 'warn', `@${bot.username} 收消息出错：${error.message}`);
            await sleep(pause, signal);
        }
    }
}

// ── 生命周期 ─────────────────────────────────────────────

const isRunning = instance => instance.workers.size > 0;

function startWorker(instance, bot) {
    const controller = new AbortController();
    const worker = { bot, controller, runtime: 'starting', failureReason: null, lastPollAt: null, chains: new Map() };
    worker.provider = new WeLinkProvider({
        tenantId: instance.tenantId,
        channel: CHANNEL,
        label: LABEL,
        configRepo,
        accountIsReadable: false,
        // 同一个人会和多个 Bot 对话，列表里带上 Bot 名才分得清
        threadName: (_account, name) => `${worker.bot.name} · ${name || '未命名'}`,
        getRuntimeStatus: () => ({ state: worker.runtime }),
        log: entry => appendLog(instance, entry.level || 'info', entry.message || '')
    });
    instance.workers.set(bot.id, worker);
    worker.loop = pollLoop(instance, worker, controller.signal);
    // 命令菜单换成平台支持的命令；失败不影响收发
    api.call(bot.token, 'setMyCommands', { commands: COMMANDS }).catch(error => appendLog(instance, 'warn', `@${bot.username} 更新命令菜单失败：${error.message}`));
    appendLog(instance, 'info', `已启动 @${bot.username}`);
}

async function stopWorker(instance, worker) {
    instance.workers.delete(worker.bot.id);
    worker.controller.abort();
    await worker.loop.catch(() => {});
    await worker.provider.dispose().catch(() => {});
    appendLog(instance, 'info', `已停止 @${worker.bot.username}`);
}

async function stopInstance(instance) {
    await Promise.all([...instance.workers.values()].map(worker => stopWorker(instance, worker)));
    instance.startedAt = null;
}

/** 让运行中的 Bot 与配置一致：只启停有变化的，其余 Bot 的对话不受影响。 */
async function syncWorkers(instance, bots) {
    if (!bots.length) throw serviceError('TELEGRAM_CONFIG_INCOMPLETE', '还没有添加 Bot：请粘贴 Bot 令牌，或从本机 OpenClaw 导入');
    const wanted = new Map(bots.map(bot => [bot.id, bot]));
    await Promise.all([...instance.workers.values()].filter(worker => wanted.get(worker.bot.id)?.token !== worker.bot.token).map(worker => stopWorker(instance, worker)));
    if (!isRunning(instance)) {
        instance.offsets = await configRepo.getOffsets();
        instance.startedAt = new Date().toISOString();
    }
    instance.lastError = null;
    for (const bot of bots) {
        const worker = instance.workers.get(bot.id);
        if (worker) worker.bot = bot; // 改名直接生效
        else startWorker(instance, bot);
    }
}

async function assertNotDisabledOnIntranet(refresh = false) {
    const check = await welinkNetwork.isTelegramDisabled({ refresh });
    if (check.disabled) {
        throw serviceError('TELEGRAM_DISABLED_ON_INTRANET', check.hint || '华为内网环境无法连接 Telegram 外网服务，已自动禁用', 400);
    }
}

async function connect(tenantId = getTenantId()) {
    await assertNotDisabledOnIntranet();
    const instance = getInstance(tenantId);
    return withLock(instance, () => runWithTenant(tenantId, async () => {
        await syncWorkers(instance, (await configRepo.getRawConfig()).bots);
        return getStatus(tenantId);
    }));
}

async function disconnect(tenantId = getTenantId()) {
    const instance = getInstance(tenantId);
    return withLock(instance, async () => {
        await stopInstance(instance);
        return getStatus(tenantId);
    });
}

async function restart(tenantId = getTenantId()) {
    await assertNotDisabledOnIntranet();
    await disconnect(tenantId);
    return connect(tenantId);
}

async function applyConfig(tenantId = getTenantId()) {
    const tgCheck = await welinkNetwork.isTelegramDisabled();
    const config = await runWithTenant(tenantId, () => configRepo.getRawConfig());
    const instance = getInstance(tenantId);
    if (!config.enabled || !config.bots.length || tgCheck.disabled) {
        if (isRunning(instance)) await disconnect(tenantId);
        return getStatus(tenantId);
    }
    try {
        await connect(tenantId);
    } catch (error) {
        instance.lastError = { code: error.code || 'TELEGRAM_START_FAILED', message: error.message, at: new Date().toISOString() };
    }
    return getStatus(tenantId);
}

// ── Bot 管理 ─────────────────────────────────────────────

async function describeToken(token) {
    if (!api.TOKEN_RE.test(token)) throw serviceError('TELEGRAM_TOKEN_INVALID', '令牌格式不对，应类似 123456789:AA…');
    try {
        const me = await api.call(token, 'getMe');
        return { id: String(me.id), username: me.username, name: me.first_name || me.username, token };
    } catch (error) {
        throw serviceError('TELEGRAM_TOKEN_REJECTED', [401, 404].includes(error.errorCode) ? '令牌无效或已被重置' : error.message);
    }
}

async function addTokens(tenantId, tokens) {
    await assertNotDisabledOnIntranet();
    const found = [];
    const errors = [];
    for (const [index, token] of tokens.entries()) {
        try { found.push(await describeToken(String(token || '').trim())); } catch (error) { errors.push(`第 ${index + 1} 个：${error.message}`); }
    }
    if (!found.length) throw serviceError('TELEGRAM_TOKEN_INVALID', errors.length === 1 ? errors[0].replace(/^第 1 个：/, '') : errors.join('；') || '没有可用的令牌');
    await runWithTenant(tenantId, async () => {
        const { bots } = await configRepo.getRawConfig();
        const ids = new Set(found.map(bot => bot.id));
        const next = [...bots.filter(bot => !ids.has(bot.id)), ...found];
        if (next.length > configRepo.MAX_BOTS) throw serviceError('TELEGRAM_BOT_LIMIT', `最多接入 ${configRepo.MAX_BOTS} 个 Bot`);
        await configRepo.saveConfig({ bots: next });
    });
    return { added: found.map(({ token, ...bot }) => bot), errors, status: await applyConfig(tenantId) };
}

const addBot = (token, tenantId = getTenantId()) => addTokens(tenantId, [token]);

async function findBot(id) {
    const { bots } = await configRepo.getRawConfig();
    const bot = bots.find(item => item.id === String(id));
    if (!bot) throw serviceError('TELEGRAM_BOT_NOT_FOUND', '没有找到这个 Bot', 404);
    return { bots, bot };
}

/** 只从平台移除，不会删除 Telegram 里的 Bot。 */
async function removeBot(id, tenantId = getTenantId()) {
    await runWithTenant(tenantId, async () => {
        const { bots, bot } = await findBot(id);
        await configRepo.saveConfig({ bots: bots.filter(item => item !== bot) });
    });
    return { ok: true, status: await applyConfig(tenantId) };
}

/** 改 Telegram 里显示的名字（@用户名不能改）。 */
async function renameBot(id, name, tenantId = getTenantId()) {
    await assertNotDisabledOnIntranet();
    const value = String(name || '').trim();
    if (!value || value.length > 64) throw serviceError('TELEGRAM_NAME_INVALID', '名字需为 1 到 64 个字');
    await runWithTenant(tenantId, async () => {
        const { bot } = await findBot(id);
        try {
            await api.call(bot.token, 'setMyName', { name: value });
        } catch (error) {
            if (error.errorCode === 429) throw serviceError('TELEGRAM_RATE_LIMITED', `Telegram 限制改名频率，请约 ${Math.ceil((error.retryAfter || 60) / 60)} 分钟后再试`, 429);
            throw serviceError('TELEGRAM_RENAME_FAILED', error.message);
        }
        const { bots } = await configRepo.getRawConfig();
        await configRepo.saveConfig({ bots: bots.map(item => (item.id === bot.id ? { ...item, name: value } : item)) });
    });
    return { ok: true, status: await applyConfig(tenantId) };
}

function readOpenClawTokens() {
    try {
        const file = path.join(process.env.OPENCLAW_STATE_DIR || path.join(os.homedir(), '.openclaw'), 'openclaw.json');
        const telegram = JSON.parse(fs.readFileSync(file, 'utf-8')).channels?.telegram || {};
        const tokens = [telegram.botToken, ...Object.values(telegram.accounts || {}).map(item => item?.botToken)];
        return [...new Set(tokens.filter(token => typeof token === 'string' && api.TOKEN_RE.test(token)))];
    } catch {
        return [];
    }
}

async function importFromOpenClaw(tenantId = getTenantId()) {
    await assertNotDisabledOnIntranet();
    const tokens = readOpenClawTokens();
    if (!tokens.length) throw serviceError('OPENCLAW_TELEGRAM_NOT_FOUND', '本机 OpenClaw 配置里没有 Telegram Bot', 404);
    return addTokens(tenantId, tokens);
}

// ── 状态 / 诊断 / 测试 ───────────────────────────────────

function runtimeOf(instance) {
    const workers = [...instance.workers.values()];
    if (!workers.length) return { state: 'idle', failureReason: instance.lastError?.message || null };
    const failed = workers.filter(worker => worker.failureReason);
    const state = ['ready', 'starting', 'reconnecting'].find(value => workers.some(worker => worker.runtime === value)) || 'failed';
    return { state, failureReason: failed.map(worker => `@${worker.bot.username}：${worker.failureReason}`).join('；') || null };
}

async function getStatus(tenantId = getTenantId()) {
    const tgCheck = await welinkNetwork.isTelegramDisabled();
    return runWithTenant(tenantId, async () => {
        const config = await configRepo.getRawConfig();
        const instance = getInstance(tenantId);
        const rawRuntime = runtimeOf(instance);
        const runtime = tgCheck.disabled
            ? { state: 'idle', failureReason: tgCheck.hint || '华为内网已自动停用' }
            : rawRuntime;
        const workers = [...instance.workers.values()];
        const polls = workers.map(worker => worker.lastPollAt).filter(Boolean).sort();
        const summary = await targetsRepo.countSummary(CHANNEL).catch(() => null);
        return {
            channel: CHANNEL,
            tenantId,
            enabled: tgCheck.disabled ? false : config.enabled,
            configEnabled: config.enabled,
            disabledByIntranet: Boolean(tgCheck.disabled),
            disabledReason: tgCheck.reason || null,
            disabledHint: tgCheck.hint || null,
            configured: config.bots.length > 0,
            runtime,
            connected: tgCheck.disabled ? false : (runtime.state === 'ready'),
            startedAt: instance.startedAt,
            lastPollAt: polls.at(-1) || null,
            lastError: instance.lastError,
            stale: false,
            staleReason: null,
            provider: workers.length ? workers.reduce((sum, { provider }) => ({
                inbound: sum.inbound + provider.stats.inbound, denied: sum.denied + provider.stats.denied, replies: sum.replies + provider.stats.replies,
                failures: sum.failures + provider.stats.failures, activeRuns: sum.activeRuns + provider.activeRuns.size
            }), { inbound: 0, denied: 0, replies: 0, failures: 0, activeRuns: 0 }) : null,
            summary,
            bots: config.bots.map(bot => {
                const worker = instance.workers.get(bot.id);
                return { id: bot.id, username: bot.username, name: bot.name, state: tgCheck.disabled ? 'idle' : (worker?.runtime || 'idle'), failureReason: tgCheck.disabled ? null : (worker?.failureReason || null), lastPollAt: worker?.lastPollAt || null };
            }),
            ownerUserId: config.ownerUserId,
            openclaw: { available: readOpenClawTokens().length }
        };
    });
}

async function getDiagnostics(tenantId = getTenantId()) {
    const instance = getInstance(tenantId);
    const status = await getStatus(tenantId);
    return { status, runtime: { ...status.runtime, lastPollAt: status.lastPollAt, bots: status.bots }, logs: instance.logs.slice().reverse() };
}

async function testConnection(tenantId = getTenantId()) {
    const tgCheck = await welinkNetwork.isTelegramDisabled();
    if (tgCheck.disabled) {
        return {
            ok: false,
            steps: [{ key: 'intranet', label: '网络环境检查', ok: false, detail: tgCheck.hint || '华为内网环境无法访问 Telegram 外网服务（api.telegram.org），已自动禁用' }]
        };
    }
    const config = await runWithTenant(tenantId, () => configRepo.getRawConfig());
    if (!config.bots.length) return { ok: false, steps: [{ key: 'config', label: 'Bot 令牌', ok: false, detail: '还没有添加 Bot' }] };
    const steps = [{ key: 'owner', label: '机主 ID', ok: Boolean(config.ownerUserId), detail: config.ownerUserId || '未填写，目前没有人能使用（除非已在白名单里）' }];
    const instance = getInstance(tenantId);
    steps.push(...await Promise.all(config.bots.map(async bot => {
        try {
            await api.call(bot.token, 'getMe');
            const worker = instance.workers.get(bot.id);
            const bad = worker?.failureReason;
            return { key: bot.id, label: `@${bot.username}`, ok: !bad, detail: bad || (worker?.runtime === 'ready' ? '正在收消息' : '令牌有效，频道未启用或还在连接') };
        } catch (error) {
            return { key: bot.id, label: `@${bot.username}`, ok: false, detail: error.message };
        }
    })));
    return { ok: steps.every(step => step.ok), steps };
}

// ── 主动推送 ─────────────────────────────────────────────

function describeSendError(error) {
    if (error.errorCode === 403) return '对方停用了这个 Bot，或 Bot 已不在群里';
    if (error.errorCode === 400 && /chat not found/i.test(error.message)) return '对方还没有给这个 Bot 发过消息';
    return error.message;
}

async function push(tenantId = getTenantId(), { text, targets, trigger = 'system', source = '' } = {}) {
    await assertNotDisabledOnIntranet();
    const content = String(text || '').trim();
    if (!content) throw serviceError('TELEGRAM_PUSH_EMPTY', '推送内容不能为空');
    if (content.length > MAX_PUSH_CHARS) throw serviceError('TELEGRAM_PUSH_TOO_LONG', `推送内容不能超过 ${MAX_PUSH_CHARS} 字`);
    return runWithTenant(tenantId, async () => {
        const config = await configRepo.getConfig();
        const finalTargets = configRepo.normalizeTargets(Array.isArray(targets) && targets.length ? targets : config.push.defaultTargets).slice(0, MAX_PUSH_TARGETS);
        if (!finalTargets.length) throw serviceError('TELEGRAM_PUSH_NO_TARGET', '没有推送目标：请选择会话，或在「频道对接 › Telegram」配置默认推送范围');
        if (!config.enabled) throw serviceError('TELEGRAM_NOT_CONNECTED', 'Telegram 频道未启用，请在「全局设置 › 频道对接 › Telegram」启用', 503);
        const results = [];
        for (const target of finalTargets) {
            const stored = await targetsRepo.getTarget(CHANNEL, target.kind, target.id);
            const bot = config.bots.find(item => item.username === configRepo.botOf(target.id));
            const verdict = access.checkTarget(config.access, target);
            let error = '';
            if (!verdict.allowed) error = access.describeDenial(verdict);
            else if (!bot) error = '这个会话对应的 Bot 已移除';
            else {
                try { await api.sendMarkdown(bot.token, configRepo.telegramId(target.id), content); } catch (sendError) { error = describeSendError(sendError); }
            }
            results.push({ kind: target.kind, id: target.id, name: stored?.name || target.id, ok: !error, ...(error ? { error } : {}) });
            await targetsRepo.logMessage(CHANNEL, { direction: 'out', kind: target.kind, targetId: target.id, text: content, trigger, source, status: error ? (verdict.allowed ? 'error' : 'denied') : 'ok', error: error || null, toolSessionId: stored?.toolSessionId || null });
        }
        const sent = results.filter(item => item.ok).length;
        return { ok: sent === results.length, sent, failed: results.length - sent, results };
    });
}

async function autoStartAll(listTenantIds) {
    const tgCheck = await welinkNetwork.isTelegramDisabled();
    if (tgCheck.disabled) {
        console.log('[Telegram] 检测到处于华为内网环境，自动禁用 Telegram 助理的长轮询与连接。');
        return;
    }
    const ids = new Set(['default']);
    try {
        (await listTenantIds()).forEach(id => id && ids.add(id));
    } catch (error) {
        console.warn('[Telegram] 读取租户列表失败，仅检查默认租户：', error.message);
    }
    for (const tenantId of ids) {
        try {
            const status = await applyConfig(tenantId);
            if (status.enabled && status.configured) console.log(`[Telegram] 租户 ${tenantId} 已启动 ${status.bots.length} 个 Bot`);
        } catch (error) {
            console.warn(`[Telegram] 租户 ${tenantId} 自动连接失败：${error.message}`);
        }
    }
}

async function stopAll() {
    await Promise.allSettled([...instances.values()].map(stopInstance));
}

module.exports = {
    CHANNEL, connect, disconnect, restart, applyConfig, getStatus, getDiagnostics, testConnection, push, autoStartAll, stopAll,
    addBot, removeBot, renameBot, importFromOpenClaw, inboundText, addressedToBot
};
