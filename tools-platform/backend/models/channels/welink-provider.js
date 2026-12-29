// WeLink 第三方智能体 Provider：实现 @wecode/bridge-runtime-sdk 的 ThirdPartyAgentProvider SPI。
// SDK 在自己的网络回调里调用这些方法，没有请求级租户上下文，所以每个方法都显式 runWithTenant。
// runMessage 的 facts 由生产者在租户上下文中写入队列，SDK 侧只负责消费，避免上下文丢失。
const crypto = require('crypto');
const { runWithTenant } = require('../tenant-context');
const configRepo = require('./welink-config-repository');
const targetsRepo = require('./channel-targets-repository');
const followupsRepo = require('./channel-followups-repository');
const access = require('./welink-access');
const dragonClawBridge = require('./dragon-claw-channel-bridge');
const welinkSlashCommandsRepo = require('./welink-slash-commands-repository');

const CHANNEL = 'welink';
const NAME_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const memberNameCache = new Map();
const groupMembersLoadedAt = new Map();

function pickMemberName(entry) {
    if (!entry || typeof entry !== 'object') return '';
    const candidates = [entry.userNameCn, entry.nameCn, entry.cnName, entry.userNameZh, entry.userName, entry.nickName, entry.displayName, entry.name, entry.userNameEn, entry.enName];
    for (const val of candidates) {
        const clean = String(val || '').trim();
        if (clean) return clean.slice(0, 80);
    }
    return '';
}

function pickMemberAccount(entry) {
    if (!entry || typeof entry !== 'object') return '';
    for (const key of ['userAccount', 'account', 'userId', 'corpUserId', 'uid', 'id']) {
        const clean = String(entry[key] || '').trim();
        if (clean) return clean.slice(0, 120);
    }
    return '';
}

function extractMemberRows(json) {
    if (!json) return [];
    if (Array.isArray(json)) return json;
    for (const key of ['members', 'list', 'items', 'records', 'users', 'data']) {
        const val = json[key];
        if (Array.isArray(val)) return val;
        if (val && typeof val === 'object') {
            for (const sub of ['members', 'list', 'items', 'records', 'users']) {
                if (Array.isArray(val[sub])) return val[sub];
            }
        }
    }
    return [];
}

async function resolveWeLinkMemberName({ tenantId = 'default', groupId = '', account = '' } = {}) {
    const cleanAccount = String(account || '').trim();
    if (!cleanAccount) return '';
    const scopeTenant = String(tenantId || 'default');
    const key = `${scopeTenant}::${cleanAccount.toLowerCase()}`;
    const cached = memberNameCache.get(key);
    if (cached && Date.now() - cached.at < NAME_CACHE_TTL_MS) return cached.name;
    let runner;
    try { runner = require('./welink-cli-runner'); } catch { return ''; }
    if (!runner || !runner.readConfig?.()?.enabled || !runner.tenantAllowed?.(scopeTenant)) return '';
    const auth = await runner.authStatus().catch(() => null);
    if (!auth?.loggedIn) return '';
    const withTimeout = (promise, ms = 1500) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(null), ms))]);
    const cleanGroup = String(groupId || '').trim();
    if (cleanGroup) {
        const groupKey = `${scopeTenant}::${cleanGroup}`;
        const lastFetched = groupMembersLoadedAt.get(groupKey) || 0;
        if (Date.now() - lastFetched >= NAME_CACHE_TTL_MS) {
            groupMembersLoadedAt.set(groupKey, Date.now());
            const res = await withTimeout(runner.run(['im', 'query-group-member', '--group-id', cleanGroup], { timeoutMs: 2500 }).catch(() => null));
            const rows = res?.ok ? extractMemberRows(res.json) : [];
            for (const row of rows) {
                const acct = pickMemberAccount(row);
                const name = pickMemberName(row);
                if (!acct || !name || name.toLowerCase() === acct.toLowerCase()) continue;
                memberNameCache.set(`${scopeTenant}::${acct.toLowerCase()}`, { name, at: Date.now() });
                targetsRepo.touchTarget(CHANNEL, { kind: 'user', id: acct, displayName: name, countMessage: false }).catch(() => {});
            }
            const hit = memberNameCache.get(key);
            if (hit?.name) return hit.name;
        }
    }
    const detail = await withTimeout(runner.run(['contact', 'detail', cleanAccount], { timeoutMs: 2000 }).catch(() => null));
    const entries = detail?.ok ? extractMemberRows(detail.json) : [];
    const entry = entries[0] || (detail?.ok && detail.json && typeof detail.json === 'object' ? (detail.json.data || detail.json) : null);
    const resolved = pickMemberName(entry);
    if (resolved && resolved.toLowerCase() !== cleanAccount.toLowerCase()) {
        memberNameCache.set(key, { name: resolved, at: Date.now() });
        return resolved;
    }
    return '';
}

function clearMemberNameCache() {
    memberNameCache.clear();
    groupMembersLoadedAt.clear();
}

const SLASH_COMMANDS = [
    { command: '/help', description: '查看助理能力与命令' },
    { command: '/new', description: '开启新对话（清空上下文）' },
    { command: '/whoami', description: '查看我的账号与当前会话信息' },
    { command: '/status', description: '查看助理运行状态' }
];

class FactQueue {
    constructor() {
        this.items = [];
        this.waiters = [];
        this.done = false;
    }

    push(item) {
        if (this.done) return;
        const waiter = this.waiters.shift();
        if (waiter) waiter({ value: item, done: false });
        else this.items.push(item);
    }

    end() {
        this.done = true;
        while (this.waiters.length) this.waiters.shift()({ value: undefined, done: true });
    }

    [Symbol.asyncIterator]() {
        return {
            next: () => {
                if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false });
                if (this.done) return Promise.resolve({ value: undefined, done: true });
                return new Promise(resolve => this.waiters.push(resolve));
            },
            return: () => {
                this.end();
                return Promise.resolve({ value: undefined, done: true });
            }
        };
    }
}

function newId(prefix) {
    return `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
}

function errorMessage(error) {
    return String(error?.message || error || '未知错误').slice(0, 300);
}

class WeLinkProvider {
    /**
     * @param {object} options
     * @param {string} options.tenantId
     * @param {() => object} [options.getRuntimeStatus] 供 /status 命令展示
     * @param {(entry:object) => void} [options.log]
     * @param {string} [options.channel] 频道标识；微信等频道复用本 Provider 的消息处理（访问控制、命令、回复、日志）
     * @param {string} [options.label] 频道显示名，用于提示词与命令回复
     * @param {{getConfig:Function}} [options.configRepo] 该频道的配置仓库
     * @param {(account:string) => string|null} [options.defaultUserName] 联系人的默认显示名（频道拿不到昵称时使用，如微信 bot 的绑定人）
     * @param {(account:string, name:string) => string} [options.threadName] 单聊在会话列表里的名称（同一个人对应多个 Bot 时用来区分）
     * @param {boolean} [options.accountIsReadable] 账号本身可读（WeLink 工号）时没有备注也用账号称呼；微信这类不透明 ID 设为 false
     */
    constructor({ tenantId, getRuntimeStatus, log, channel = CHANNEL, label = 'WeLink', configRepo: repo = configRepo, defaultUserName, accountIsReadable = true, threadName } = {}) {
        this.defaultUserName = defaultUserName || (() => null);
        this.accountIsReadable = accountIsReadable;
        this.threadName = threadName || null;
        this.tenantId = tenantId || 'default';
        this.channel = channel;
        this.label = label;
        this.configRepo = repo;
        this.getRuntimeStatus = getRuntimeStatus || (() => null);
        this.log = log || (() => {});
        this.outbound = null;
        this.activeRuns = new Map();
        this.stats = { inbound: 0, denied: 0, replies: 0, failures: 0, lastInboundAt: null, lastError: null };
    }

    inTenant(callback) {
        return runWithTenant(this.tenantId, callback);
    }

    async initialize(context) {
        this.outbound = context?.outbound || null;
    }

    async health() {
        return { online: true };
    }

    async createSession(input = {}) {
        return this.inTenant(async () => {
            const toolSessionId = newId('wl');
            const conversation = access.resolveConversation(input);
            await targetsRepo.upsertSession(this.channel, {
                toolSessionId,
                title: input.title || '',
                kind: conversation.kind,
                targetId: conversation.kind === 'group' ? conversation.groupId : conversation.senderAccount,
                senderAccount: conversation.senderAccount,
                ext: input.extParameters ? { platformExtParam: input.extParameters.platformExtParam || null, assistantId: input.assistantId || null } : null
            });
            this.log({ level: 'info', message: 'session created', toolSessionId, kind: conversation.kind });
            return { toolSessionId, ...(input.title ? { title: String(input.title) } : {}) };
        });
    }

    async listSlashCommands() {
        return this.inTenant(async () => {
            const config = await this.configRepo.getConfig();
            if (!config.slashCommandsEnabled) return { slashCommands: [] };
            const custom = await welinkSlashCommandsRepo.listCommands().catch(() => []);
            const customItems = custom
                .filter(c => c.status === 'active')
                .map(c => ({ command: `/${c.name}`, description: c.descZh || c.nameZh || c.name }));
            const known = new Set(SLASH_COMMANDS.map(s => s.command));
            const merged = [...SLASH_COMMANDS];
            for (const item of customItems) {
                if (!known.has(item.command)) {
                    merged.push(item);
                    known.add(item.command);
                }
            }
            return { slashCommands: merged };
        });
    }

    runMessage(input = {}) {
        const runId = String(input.runId || newId('run'));
        const queue = new FactQueue();
        const controller = new AbortController();
        this.activeRuns.set(runId, { controller, toolSessionId: input.toolSessionId });
        let settle;
        const resultPromise = new Promise(resolve => { settle = resolve; });
        this.inTenant(() => this.produceRun(input, runId, queue, controller.signal))
            .then(result => settle(result))
            .catch(error => {
                this.stats.failures += 1;
                this.stats.lastError = errorMessage(error);
                this.log({ level: 'error', message: `runMessage failed: ${errorMessage(error)}`, runId });
                settle({ outcome: 'failed', error: { code: 'internal_error', message: errorMessage(error) } });
            })
            .finally(() => {
                this.activeRuns.delete(runId);
                queue.end();
            });
        return Promise.resolve({ runId, facts: queue, result: () => resultPromise });
    }

    async produceRun(input, runId, queue, signal) {
        const toolSessionId = String(input.toolSessionId || '');
        const text = String(input.text || '');
        const messageId = newId('msg');
        const partId = `${messageId}_text`;
        const config = await this.configRepo.getConfig();
        let stored = toolSessionId ? await targetsRepo.getSession(this.channel, toolSessionId) : null;
        const conversation = access.resolveConversation(input, stored);
        const targetId = conversation.kind === 'group' ? conversation.groupId : conversation.senderAccount;
        await targetsRepo.upsertSession(this.channel, {
            toolSessionId,
            kind: conversation.kind,
            targetId,
            senderAccount: conversation.senderAccount,
            ext: input.extParameters ? { platformExtParam: input.extParameters.platformExtParam || null } : null
        });
        stored = await targetsRepo.getSession(this.channel, toolSessionId);
        const inboundName = String(input.context?.sendUserName || input.context?.senderName || '').trim().slice(0, 80);
        if (conversation.kind === 'group') {
            await targetsRepo.touchTarget(this.channel, { kind: 'group', id: conversation.groupId, displayName: stored?.title || null, toolSessionId });
            await targetsRepo.touchTarget(this.channel, { kind: 'user', id: conversation.senderAccount, displayName: inboundName || null, toolSessionId: null });
        } else {
            await targetsRepo.touchTarget(this.channel, { kind: 'user', id: conversation.senderAccount, displayName: this.threadName?.(conversation.senderAccount, inboundName) || inboundName || this.defaultUserName(conversation.senderAccount), toolSessionId });
        }
        // 发送人称呼：备注优先，其次自动通过 welink-cli 补全中文姓名；账号不可读（微信 ID）时不把它当名字念出来
        let senderTarget = conversation.senderAccount ? await targetsRepo.getTarget(this.channel, 'user', conversation.senderAccount) : null;
        if (this.channel === 'welink' && conversation.senderAccount && (!senderTarget || senderTarget.name === conversation.senderAccount)) {
            const lookedUp = await resolveWeLinkMemberName({ tenantId: this.tenantId, groupId: conversation.groupId, account: conversation.senderAccount }).catch(() => '');
            if (lookedUp) {
                await targetsRepo.touchTarget(this.channel, { kind: 'user', id: conversation.senderAccount, displayName: lookedUp, countMessage: false });
                senderTarget = await targetsRepo.getTarget(this.channel, 'user', conversation.senderAccount);
            }
        }
        conversation.senderName = senderTarget && senderTarget.name !== conversation.senderAccount ? senderTarget.name : '';
        if (this.threadName) conversation.senderName = senderTarget?.alias || inboundName; // 列表里的会话名带 Bot 名，不能当成人名称呼
        conversation.greetName = senderTarget?.alias || (this.accountIsReadable ? (conversation.senderName || conversation.senderAccount) : '');
        this.stats.inbound += 1;
        this.stats.lastInboundAt = new Date().toISOString();

        const verdict = access.checkInbound(config.access, conversation);
        const baseLog = { toolSessionId, kind: conversation.kind, targetId, sender: conversation.senderAccount };
        if (!verdict.allowed) {
            this.stats.denied += 1;
            await targetsRepo.logMessage(this.channel, { ...baseLog, direction: 'in', text, status: 'denied', error: access.describeDenial(verdict) });
            if (!input.context?.suppressReply && config.deniedReply) {
                queue.push({ type: 'message.start', messageId });
                queue.push({ type: 'text.done', messageId, partId, content: config.deniedReply });
                queue.push({ type: 'message.done', messageId, reason: 'denied' });
            }
            return { outcome: 'completed' };
        }
        await targetsRepo.logMessage(this.channel, { ...baseLog, direction: 'in', text, status: 'ok' });

        queue.push({ type: 'message.start', messageId });
        const trimmed = text.trim();
        if (trimmed.length && trimmed.length <= 30 && !trimmed.startsWith('/') && !stored?.aiSessionId) {
            queue.push({ type: 'session.title', title: trimmed });
        }
        const command = trimmed.split(/\s+/)[0].toLowerCase();
        const customCmd = command.startsWith('/') ? await welinkSlashCommandsRepo.getCommand(command.slice(1)).catch(() => null) : null;
        if (config.slashCommandsEnabled && (SLASH_COMMANDS.some(item => item.command === command) || customCmd?.status === 'active')) {
            const reply = await this.handleSlashCommand(command, { toolSessionId, conversation, stored, customCmd });
            queue.push({ type: 'text.done', messageId, partId, content: reply });
            queue.push({ type: 'message.done', messageId });
            await targetsRepo.logMessage(this.channel, { ...baseLog, direction: 'out', text: reply, status: 'ok', trigger: 'reply', source: command });
            this.stats.replies += 1;
            return { outcome: 'completed' };
        }
        if (config.replyEngine === 'rule') {
            const reply = this.ruleReply(trimmed, conversation);
            queue.push({ type: 'text.done', messageId, partId, content: reply });
            queue.push({ type: 'message.done', messageId });
            await targetsRepo.logMessage(this.channel, { ...baseLog, direction: 'out', text: reply, status: 'ok', trigger: 'reply', source: 'rule' });
            this.stats.replies += 1;
            return { outcome: 'completed' };
        }
        return this.dragonClawReply({ config, text, messageId, partId, queue, signal, conversation, stored, toolSessionId, baseLog });
    }

    async dragonClawReply({ config, text, messageId, partId, queue, signal, conversation, stored, toolSessionId, baseLog }) {
        let streamed = '';
        let finalText = '';
        let failure = null;
        let usage = null;
        const conversationRef = { kind: conversation.kind === 'group' ? 'group' : 'user', id: conversation.kind === 'group' ? conversation.groupId : conversation.senderAccount };
        const groupTarget = conversation.kind === 'group' && conversation.groupId ? await targetsRepo.getTarget(this.channel, 'group', conversation.groupId).catch(() => null) : null;
        const groupName = stored?.title || (groupTarget && groupTarget.name !== conversation.groupId ? groupTarget.name : '');
        const groupContext = conversation.kind === 'group' && conversation.groupId
            ? `当前所在群聊 ID（group-id）：${conversation.groupId}${groupName ? `（群名称：${groupName}）` : ''}。`
            : '';
        // 运营群组：叠加群画像、互动要求与运营话术规范（延迟加载，避免与运营服务循环依赖）
        const opsNote = await require('./ops-service').interactionNote(this.channel, conversationRef.kind, conversationRef.id).catch(() => '');
        const botName = this.channel === 'welink' ? String(config.assistantInfo?.name || config.channel || 'GDE Claw').trim() : '平台助理';
        await dragonClawBridge.runTurn({
            channel: this.channel,
            account: conversation.senderAccount,
            senderName: conversation.senderName || '',
            conversation: conversationRef.id ? conversationRef : null,
            toolSessionId,
            text,
            aiSessionId: stored?.aiSessionId || '',
            modelId: config.modelId,
            signal,
            contextNote: `本次对话来自 ${this.label} ${conversation.kind === 'group' ? '群聊' : '单聊'}，${groupContext}发送人：${conversation.senderName || '未设置备注'}（账号 ${conversation.senderAccount || '未知'}）。${this.accountIsReadable ? '若已知道发送人真实姓名（非工号），优先称呼对方姓名，不要在台账和正文里优先写原始工号。' : '称呼对方时用备注名或直接说「你」，不要在回复里复述账号 ID。'}${this.channel === 'welink' ? `你的对外名称是「${botName}」，请保持称呼统一，不要自称 Dragon Claw。` : ''}回复会显示在 ${this.label} 聊天窗口中：${this.channel === 'welink' ? '严禁使用 Markdown 表格（|...|）和 # 多级标题（WeLink 会压缩表格文字并裸露 # 符号），请用简洁分段、「• 」要点列表和轻量 Emoji 排版；避免啰嗦自白和无关内部 ID。' : '直接答当前消息。历史回复的措辞不是风格示范；用户没有提及旧任务时，不推荐继续处理旧文件，也不用提问收尾。'}${this.channel === 'welink' ? `可以按用户要求调用实际可用的工具和 Skill（如用户在群里要求回顾/总结本群聊天记录时，直接用当前群聊 ID ${conversation.groupId || ''} 调用 @welink-office 的 welink_query im query-history-message，无需先搜索群），只有工具成功后才能报告完成。` : '不要输出平台内部相对链接以外的可执行内容。'}${opsNote ? `\n\n${opsNote}` : ''}`,
            onEvent: event => {
                if (event.type === 'start' && event.sessionId) {
                    if (event.sessionId !== stored?.aiSessionId) targetsRepo.bindAiSession(this.channel, toolSessionId, event.sessionId).catch(() => {});
                    // 每个平台对话是该群/人时间线上的一段；/new 或换会话后从新段落开始
                    if (conversationRef.id) followupsRepo.addSegment(this.channel, { ...conversationRef, toolSessionId, aiSessionId: event.sessionId }).catch(() => {});
                } else if (event.type === 'delta' && event.delta) {
                    streamed += event.delta;
                    queue.push({ type: 'text.delta', messageId, partId, content: String(event.delta) });
                } else if (event.type === 'done') {
                    finalText = String(event.reply || streamed);
                    usage = { tokens: event.usage || event.tokens || null, cost: Number(event.cost) || 0 };
                } else if (event.type === 'error') {
                    failure = String(event.error || 'Dragon Claw 回复失败');
                } else if (event.type === 'http-json' && event.status >= 400) {
                    failure = String(event.body?.error || `Dragon Claw 回复失败（HTTP ${event.status}）`);
                }
            }
        });
        if (signal.aborted) {
            queue.push({ type: 'text.done', messageId, partId, content: `${streamed}${streamed ? '\n\n' : ''}（已停止生成）` });
            queue.push({ type: 'message.done', messageId, reason: 'aborted' });
            await targetsRepo.logMessage(this.channel, { ...baseLog, direction: 'out', text: streamed, status: 'aborted', trigger: 'reply', source: 'dragon-claw' });
            return { outcome: 'aborted' };
        }
        if (failure) {
            this.stats.failures += 1;
            this.stats.lastError = failure;
            const content = `${streamed}${streamed ? '\n\n' : ''}⚠️ ${failure}`;
            queue.push({ type: 'text.done', messageId, partId, content });
            queue.push({ type: 'message.done', messageId, reason: 'error' });
            await targetsRepo.logMessage(this.channel, { ...baseLog, direction: 'out', text: content, status: 'error', trigger: 'reply', source: 'dragon-claw', error: failure });
            return { outcome: 'failed', error: { code: 'provider_unavailable', message: failure.slice(0, 300), retryable: true } };
        }
        const content = finalText || streamed || '（无回复内容）';
        queue.push({ type: 'text.done', messageId, partId, content });
        queue.push({ type: 'message.done', messageId, ...(usage?.tokens ? { tokens: usage.tokens } : {}), ...(usage ? { cost: usage.cost } : {}) });
        await targetsRepo.logMessage(this.channel, { ...baseLog, direction: 'out', text: content, status: 'ok', trigger: 'reply', source: 'dragon-claw' });
        this.stats.replies += 1;
        return { outcome: 'completed', usage: usage || undefined };
    }

    ruleReply(text, conversation) {
        if (/^(你好|您好|hello|hi|嗨|在吗)/i.test(text)) {
            return `👋 你好${conversation.greetName ? `，${conversation.greetName}` : ''}！我是平台助理。输入 /help 查看可用命令。`;
        }
        return `收到：「${text.slice(0, 200)}」\n\n当前助理为规则回复模式，管理员可在「全局设置 › 频道对接」切换为 Dragon Claw 智能回复。输入 /help 查看命令。`;
    }

    async handleSlashCommand(command, { toolSessionId, conversation, stored, customCmd } = {}) {
        if (customCmd) {
            if (customCmd.type === 1 || customCmd.type === 2) {
                const targetUrl = customCmd.url || 'http://127.0.0.1:5200';
                return [
                    `🚀 **${customCmd.nameZh || customCmd.name}**`,
                    customCmd.descZh ? `${customCmd.descZh}\n` : '',
                    `👉 点击访问: ${targetUrl}`
                ].filter(Boolean).join('\n');
            }
            return [
                `⚡ **${customCmd.nameZh || customCmd.name}** (本地 Python 斜杠命令)`,
                customCmd.descZh ? `${customCmd.descZh}\n` : '',
                `本命令为本地回调命令。请确保发布者电脑已运行 \`python -m ace serve --env prod\` 保持长连接在线。`
            ].filter(Boolean).join('\n');
        }
        if (command === '/help') {
            const custom = await welinkSlashCommandsRepo.listCommands().catch(() => []);
            const customActive = custom.filter(c => c.status === 'active').map(c => `- \`/${c.name}\` ${c.descZh || c.nameZh}`);
            const allItems = [...SLASH_COMMANDS.map(item => `- \`${item.command}\` ${item.description}`), ...customActive];
            return ['📖 可用命令：', ...allItems, '', '直接发送文字即可与助理对话，可记录跟进任务、收集项目进展或查询指标数据。'].join('\n');
        }
        if (command === '/new') {
            await targetsRepo.bindAiSession(this.channel, toolSessionId, null);
            return '🆕 已开启新对话，之前的上下文不再参与回答。';
        }
        if (command === '/whoami') {
            return [
                '🪪 当前会话信息：',
                ...(conversation.senderName ? [`- 姓名：${conversation.senderName}`] : []),
                `- 账号：${conversation.senderAccount || '未知'}`,
                `- 会话类型：${conversation.kind === 'group' ? '群聊' : '单聊'}`,
                ...(conversation.kind === 'group' ? [`- 群组 ID：${conversation.groupId}`] : []),
                `- 会话 ID：${toolSessionId}`,
                ...(stored?.aiSessionId ? [`- 平台对话：${stored.aiSessionId}`] : [])
            ].join('\n');
        }
        const status = this.getRuntimeStatus() || {};
        return [
            '📊 助理状态：',
            `- 网关：${status.state || 'unknown'}`,
            `- 本次运行收到消息：${this.stats.inbound} 条（拒绝 ${this.stats.denied}）`,
            `- 正在处理：${this.activeRuns.size}`
        ].join('\n');
    }

    async replyQuestion() {
        return { applied: true };
    }

    async replyPermission() {
        return { applied: true };
    }

    async closeSession(input = {}) {
        await this.inTenant(() => targetsRepo.closeSession(this.channel, String(input.toolSessionId || '')));
        return { applied: true };
    }

    async abortSession(input = {}) {
        const runIds = Array.isArray(input.runIds) ? input.runIds : [];
        for (const [runId, run] of this.activeRuns) {
            if (runIds.includes(runId) || (!runIds.length && run.toolSessionId === input.toolSessionId)) run.controller.abort();
        }
        return { applied: true };
    }

    async dispose() {
        for (const run of this.activeRuns.values()) run.controller.abort();
        this.activeRuns.clear();
    }
}

module.exports = { WeLinkProvider, FactQueue, SLASH_COMMANDS, CHANNEL, clearMemberNameCache };
