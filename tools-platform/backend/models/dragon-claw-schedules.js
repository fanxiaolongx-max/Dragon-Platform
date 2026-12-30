// Dragon Claw「/schedule」定时指令（当前租户 tools.db 的 dragon_claw_schedules 表）：
// - 一次性（run_at）或周期（rule_json，复用运营计划的 ops-schedule 规则）；时区取用户浏览器；
// - 到点后以创建者身份走与首页相同的对话链路（handleChatRequest），结果写回发起定时的那段对话，没有则新开一段；
// - 可选「推送到」WeLink/微信的人或群（targets_json）：执行成功后用频道公共推送把结果发过去，权限与频道推送接口一致；
// - 每分钟轮询各租户；认领时先推进 next_run_at，同一次不会重复执行；对话正忙时 2 分钟后重试；停机期间错过的只补跑一次。
const crypto = require('crypto');
const { run, get, all, getDatabase } = require('./app-db');
const { runWithTenant, getTenantId } = require('./tenant-context');
const parser = require('./dragon-claw-schedule-parser');

const TICK_MS = 60 * 1000;
const BUSY_RETRY_MS = 2 * 60 * 1000;
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const BATCH = 10;
const MAX_ACTIVE_PER_USER = 20;
const MAX_TARGETS = 10;
const PUSH_MAX_CHARS = 7800;
const CHANNEL_LABELS = { welink: 'WeLink', weixin: '微信', telegram: 'Telegram', whatsapp: 'WhatsApp' };
const PAGE_TITLE = 'Dragon Claw · 首页';
const DEVICE_ORIGIN = 'device';
const initializations = new WeakMap();
let timer = null;
let ticking = false;

function now() {
    return new Date().toISOString();
}

function serviceError(code, message, statusCode = 400) {
    return Object.assign(new Error(message), { code, statusCode });
}

function parseJson(text, fallback) {
    try {
        return text ? JSON.parse(text) : fallback;
    } catch {
        return fallback;
    }
}

async function ensureSchema() {
    const connection = getDatabase();
    if (!initializations.has(connection)) {
        const pending = (async () => {
            await run(`CREATE TABLE IF NOT EXISTS dragon_claw_schedules (
                id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                instruction TEXT NOT NULL,
                kind TEXT NOT NULL,
                rule_json TEXT,
                timezone TEXT,
                session_id TEXT,
                model_id TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                next_run_at TEXT,
                last_run_at TEXT,
                last_status TEXT,
                last_error TEXT,
                last_reply TEXT,
                run_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )`);
            // 后加的列：已有表补上（推送目标与最近一次推送结果）
            const columns = new Set((await all('PRAGMA table_info(dragon_claw_schedules)')).map(column => column.name));
            if (!columns.has('targets_json')) await run('ALTER TABLE dragon_claw_schedules ADD COLUMN targets_json TEXT');
            if (!columns.has('last_push_json')) await run('ALTER TABLE dragon_claw_schedules ADD COLUMN last_push_json TEXT');
            for (const name of ['origin_channel', 'origin_kind', 'origin_id', 'origin_actor']) {
                if (!columns.has(name)) await run(`ALTER TABLE dragon_claw_schedules ADD COLUMN ${name} TEXT`);
            }
            await run('CREATE INDEX IF NOT EXISTS idx_dc_schedules_due ON dragon_claw_schedules(status, next_run_at)');
            await run('CREATE INDEX IF NOT EXISTS idx_dc_schedules_owner ON dragon_claw_schedules(owner, updated_at DESC)');
        })();
        initializations.set(connection, pending);
        pending.catch(() => initializations.delete(connection));
    }
    return initializations.get(connection);
}

function toSchedule(row) {
    if (!row) return null;
    const schedule = {
        id: row.id,
        instruction: row.instruction,
        kind: row.kind,
        rule: parseJson(row.rule_json, null),
        timezone: row.timezone || '',
        sessionId: row.session_id || '',
        status: row.status,
        nextRunAt: row.next_run_at || null,
        lastRunAt: row.last_run_at || null,
        lastStatus: row.last_status || '',
        lastError: row.last_error || '',
        lastReply: row.last_reply || '',
        targets: parseJson(row.targets_json, []),
        lastPush: parseJson(row.last_push_json, null),
        runCount: Number(row.run_count) || 0,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        origin: row.origin_channel || ''
    };
    schedule.description = parser.describe(schedule);
    return schedule;
}

async function workdays() {
    try {
        return (await require('./channels/welink-config-repository').getConfig()).followup.calendar.workdays;
    } catch {
        return null;
    }
}

function channelConfigRepo(channel) {
    return require('./channels/channel-config').configRepository(channel);
}

/**
 * 校验并补全推送目标：只接受频道里出现过、可主动推送的人/群；微信暂不支持群推送。
 * 权限与 /api/channels/:channel/push 一致：管理员不限，普通用户需开启「允许普通用户推送」且只能推到默认推送范围。
 */
async function resolveTargets(input, role) {
    const list = Array.isArray(input) ? input : [];
    if (list.length > MAX_TARGETS) throw serviceError('SCHEDULE_TARGETS_LIMIT', `最多推送给 ${MAX_TARGETS} 个对象`);
    const targetsRepo = require('./channels/channel-targets-repository');
    const seen = new Set();
    const resolved = [];
    for (const item of list) {
        const channel = Object.hasOwn(CHANNEL_LABELS, String(item?.channel)) ? item.channel : '';
        const kind = item?.kind === 'group' ? 'group' : (item?.kind === 'user' ? 'user' : '');
        const id = String(item?.id || '').trim().slice(0, 200);
        if (!channel || !kind || !id) throw serviceError('SCHEDULE_TARGET_INVALID', '推送对象无效');
        const key = `${channel}:${kind}:${id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (channel === 'weixin' && kind === 'group') throw serviceError('SCHEDULE_TARGET_UNSUPPORTED', '微信助理暂不支持群推送，请选择微信联系人');
        const target = await targetsRepo.getTarget(channel, kind, id);
        if (!target) throw serviceError('SCHEDULE_TARGET_NOT_FOUND', `${CHANNEL_LABELS[channel]}里找不到这个${kind === 'group' ? '群' : '联系人'}`);
        if (!target.toolSessionId) throw serviceError('SCHEDULE_TARGET_NOT_PUSHABLE', `「${target.alias || target.name || id}」还不能主动推送（联系人需先与助理单聊过，群需在群里用过助理）`);
        if (role !== 'admin') {
            const config = await channelConfigRepo(channel).getConfig();
            if (!config.push.allowUserPush) throw serviceError('SCHEDULE_TARGET_FORBIDDEN', `仅管理员可推送${CHANNEL_LABELS[channel]}消息`, 403);
            if (!config.push.defaultTargets.some(entry => entry.kind === kind && entry.id === id)) throw serviceError('SCHEDULE_TARGET_FORBIDDEN', '只能推送到管理员配置的默认推送范围', 403);
        }
        resolved.push({ channel, kind, id, name: String(target.alias || target.name || id).slice(0, 120) });
    }
    return resolved;
}

// 频道内主动提出的预约只允许回到原会话，不受“平台普通用户主动推送范围”影响。
// 创建与到期发送时均重新检查频道开关、发起人及原会话访问规则。
async function resolveChannelTarget(origin, toolSessionId) {
    const { channel, kind, id, actor } = origin || {};
    if (!Object.hasOwn(CHANNEL_LABELS, String(channel)) || !['user', 'group'].includes(kind) || !id || !actor || (channel === 'weixin' && kind !== 'user')) {
        throw serviceError('SCHEDULE_CHANNEL_INVALID', '无法识别预约所在会话');
    }
    const config = await channelConfigRepo(channel).getConfig();
    const access = require('./channels/welink-access');
    const verdict = access.checkInbound(config.access, { kind, senderAccount: actor, groupId: kind === 'group' ? id : '' });
    if (!config.enabled || !verdict.allowed || !access.checkTarget(config.access, { kind, id }).allowed) {
        throw serviceError('SCHEDULE_CHANNEL_FORBIDDEN', '该会话当前不允许预约或接收定时提醒', 403);
    }
    const target = await require('./channels/channel-targets-repository').getTarget(channel, kind, id);
    if (!target?.toolSessionId || (toolSessionId && target.toolSessionId !== toolSessionId)) {
        throw serviceError('SCHEDULE_CHANNEL_NOT_PUSHABLE', '当前会话暂不能接收主动提醒，请先重新给助手发送消息');
    }
    return [{ channel, kind, id, name: String(target.alias || target.name || id).slice(0, 120) }];
}

async function createForChannel({ channel, conversation, actor, toolSessionId, text, sessionId, timezone, modelId }) {
    const origin = { channel, kind: conversation?.kind, id: conversation?.id, actor: String(actor || '') };
    await resolveChannelTarget(origin, toolSessionId);
    const owner = require('./channels/dragon-claw-channel-bridge').conversationUser(channel, conversation, actor).username;
    return create({ owner, role: 'user', text, sessionId, timezone, modelId, origin });
}

async function create({ owner, role, text, sessionId, timezone, modelId, targets, origin }) {
    await ensureSchema();
    if (!owner) throw serviceError('SCHEDULE_OWNER_REQUIRED', '请先登录', 401);
    const parsed = parser.parse(text, { timezone });
    const zone = parsed.timezone;
    const active = await get("SELECT COUNT(*) AS count FROM dragon_claw_schedules WHERE owner = ? AND status = 'active'", [owner]);
    if (Number(active?.count) >= MAX_ACTIVE_PER_USER) throw serviceError('SCHEDULE_LIMIT', `最多同时保留 ${MAX_ACTIVE_PER_USER} 个定时任务，请先取消一些`);
    // 在硬件设备上说好的提醒（device-reminders.js）：到点只在设备上响，没有推送对象
    const pushTargets = origin?.channel === DEVICE_ORIGIN ? [] : origin ? await resolveChannelTarget(origin) : await resolveTargets(targets, role);
    const nextRun = parsed.kind === 'once' ? parsed.runAt : parser.nextRecurring(parsed.rule, new Date(), zone, await workdays());
    if (!nextRun) throw serviceError('SCHEDULE_NO_NEXT_RUN', '按这个规则找不到下一次执行时间');
    if (sessionId) {
        // 只绑定本人已存在的对话；别人的或不存在的对话不绑定，到点时新开一段
        const owned = await require('./ai-chat-repository').assertSessionOwner(String(sessionId), owner).catch(() => null);
        if (!owned) sessionId = '';
    }
    const id = `dcs_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
    const at = now();
    await run(`INSERT INTO dragon_claw_schedules (id, owner, role, instruction, kind, rule_json, timezone, session_id, model_id, targets_json, status, next_run_at, created_at, updated_at, origin_channel, origin_kind, origin_id, origin_actor)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`,
    [id, owner, role === 'admin' ? 'admin' : 'user', parsed.instruction.slice(0, 4000), parsed.kind, parsed.rule ? JSON.stringify(parsed.rule) : null,
        zone, sessionId || null, modelId ? String(modelId).slice(0, 120) : null, pushTargets.length ? JSON.stringify(pushTargets) : null, nextRun.toISOString(), at, at,
        origin?.channel || null, origin?.kind || null, origin?.id || null, origin?.actor || null]);
    if (origin?.channel === DEVICE_ORIGIN && timer) runAt(nextRun);
    return getForOwner(id, owner);
}

/** 设备上说的“五分钟后”要准时，不等下一次每分钟的检查。只对当天的有用，服务重启后照常按分钟检查。 */
function runAt(at) {
    const tenantId = getTenantId();
    const wait = at.getTime() - Date.now() + 100;
    if (wait > 24 * 60 * 60 * 1000) return;
    setTimeout(() => { runTenant(tenantId).catch(error => console.warn('[DragonClaw] 设备提醒处理失败：', error.message)); }, Math.max(0, wait)).unref?.();
}

async function getForOwner(id, owner) {
    await ensureSchema();
    return toSchedule(await get('SELECT * FROM dragon_claw_schedules WHERE id = ? AND owner = ?', [id, owner]));
}

/** 进行中的在前（按下次时间），其后是最近结束/取消的。since：只返回该时间之后执行过的（用于完成提醒）。 */
async function list(owner, { since = '' } = {}) {
    await ensureSchema();
    const rows = since
        ? await all('SELECT * FROM dragon_claw_schedules WHERE owner = ? AND last_run_at > ? ORDER BY last_run_at DESC LIMIT 20', [owner, since])
        : await all(`SELECT * FROM dragon_claw_schedules WHERE owner = ? AND (status = 'active' OR updated_at > ?)
            ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, CASE status WHEN 'active' THEN next_run_at END ASC, updated_at DESC LIMIT 60`,
        [owner, new Date(Date.now() - 7 * 86400000).toISOString()]);
    return rows.map(toSchedule);
}

async function listPage(owner, { page, q, status }) {
    await ensureSchema();
    const conditions = ['owner = ?'];
    const params = [owner];
    if (q) {
        conditions.push('instr(lower(instruction), lower(?)) > 0');
        params.push(q);
    }
    if (status) {
        conditions.push('status = ?');
        params.push(status);
    }
    const rows = await all(`SELECT * FROM dragon_claw_schedules WHERE ${conditions.join(' AND ')}
        ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,
        CASE WHEN status = 'active' THEN next_run_at END, updated_at DESC, id LIMIT 9 OFFSET ?`,
        [...params, (page - 1) * 8]);
    return { items: rows.slice(0, 8).map(toSchedule), hasMore: rows.length > 8 };
}

async function remove(id, owner) {
    await ensureSchema();
    const result = await run("DELETE FROM dragon_claw_schedules WHERE id = ? AND owner = ? AND status <> 'running'", [id, owner]);
    if (!result.changes) {
        if (!await getForOwner(id, owner)) throw serviceError('SCHEDULE_NOT_FOUND', '定时任务不存在', 404);
        throw serviceError('SCHEDULE_RUNNING', '任务正在执行', 409);
    }
}

/** 等待执行或正在执行的任务数（前端据此决定是否继续轮询完成提醒）。 */
async function countActive(owner) {
    await ensureSchema();
    const row = await get("SELECT COUNT(*) AS count FROM dragon_claw_schedules WHERE owner = ? AND status IN ('active', 'running')", [owner]);
    return Number(row?.count) || 0;
}

// 仅按当前频道、会话类型和目标精确匹配；普通用户只看自己的任务，管理员可查看租户内任务。
async function listForTarget({ channel, kind, id, owner, admin = false }) {
    if (!Object.hasOwn(CHANNEL_LABELS, String(channel)) || !['user', 'group'].includes(kind) || !id || (!admin && !owner)) return { items: [], truncated: false };
    await ensureSchema();
    const rows = await all(`SELECT * FROM dragon_claw_schedules
        WHERE (? = 1 OR owner = ?) AND EXISTS (
            SELECT 1 FROM json_each(CASE WHEN json_valid(targets_json) THEN targets_json ELSE '[]' END) target
            WHERE json_extract(CASE WHEN target.type = 'object' THEN target.value ELSE '{}' END, '$.channel') = ?
                AND json_extract(CASE WHEN target.type = 'object' THEN target.value ELSE '{}' END, '$.kind') = ?
                AND json_extract(CASE WHEN target.type = 'object' THEN target.value ELSE '{}' END, '$.id') = ?
        ) ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'active' THEN 1 WHEN 'failed' THEN 2 ELSE 3 END,
            next_run_at ASC, updated_at DESC LIMIT 201`, [admin ? 1 : 0, owner || '', channel, kind, id]);
    return {
        truncated: rows.length > 200,
        items: rows.slice(0, 200).map(row => {
            const item = toSchedule(row);
            // 不返回原始个人对话、回答正文或其他推送对象。
            const push = item.lastPush?.results?.find(target => target.channel === channel && target.kind === kind && target.id === id);
            return {
                id: item.id, instruction: item.instruction, kind: item.kind, description: item.description,
                status: item.status, nextRunAt: item.nextRunAt, lastRunAt: item.lastRunAt,
                lastStatus: item.lastStatus, lastError: item.lastError, runCount: item.runCount,
                timezone: item.timezone, updatedAt: item.updatedAt,
                lastPush: push ? { ok: push.ok === true, error: String(push.error || ''), at: item.lastPush.at } : null
            };
        })
    };
}

async function cancel(id, owner) {
    await ensureSchema();
    const result = await run("UPDATE dragon_claw_schedules SET status = 'cancelled', next_run_at = NULL, updated_at = ? WHERE id = ? AND owner = ? AND status = 'active'", [now(), id, owner]);
    const schedule = await getForOwner(id, owner);
    if (!schedule) throw serviceError('SCHEDULE_NOT_FOUND', '定时任务不存在', 404);
    if (!result?.changes && schedule.status !== 'cancelled') throw serviceError('SCHEDULE_NOT_ACTIVE', '该任务已结束，无需取消');
    return schedule;
}

// ── 执行 ─────────────────────────────────────────────────

function contextNote(schedule, firedAt) {
    const when = firedAt.toLocaleString('zh-CN', { timeZone: schedule.timezone || undefined, hour12: false });
    return [
        `【定时任务】这条消息是用户之前用 /schedule 预约的指令，于 ${when}${schedule.timezone ? `（${schedule.timezone}）` : ''} 自动执行${schedule.kind === 'recurring' ? `，执行规则：${schedule.description}（第 ${schedule.runCount + 1} 次）` : ''}。`,
        '用户此刻可能不在线，请直接完成指令并给出结果；如果指令是提醒，就用醒目的一句话提醒用户。不要反问确认，也不要再创建新的定时任务。'
    ].join('\n');
}

/** 以创建者身份跑一轮对话；返回 { sessionId, reply }，失败抛错（busy=true 表示对话正忙，稍后重试）。 */
async function runTurn(schedule, row, firedAt) {
    if (row.origin_channel === DEVICE_ORIGIN) return { sessionId: '', reply: `提醒你：${schedule.instruction}。` };
    // 简单频道提醒不依赖模型，避免到点时模型不可用或再次回复“已设置”。
    if (row.origin_channel && /^(?:提醒|叫我|通知)/.test(schedule.instruction)) {
        return { sessionId: schedule.sessionId, reply: `⏰ 提醒：${schedule.instruction.replace(/^(?:提醒(?:我|我们|大家)?|叫我|通知(?:我|我们|大家)?)\s*/, '')}` };
    }
    const aiRouter = require('../routes/ai');
    const { createVirtualResponse } = require('./channels/dragon-claw-channel-bridge');
    let streamed = '';
    let finalPayload = null;
    let failure = null;
    let sessionId = schedule.sessionId;
    const res = createVirtualResponse(event => {
        if (event.type === 'start' && event.sessionId) sessionId = event.sessionId;
        else if (event.type === 'delta' && event.delta) streamed += event.delta;
        else if (event.type === 'done') finalPayload = event;
        else if (event.type === 'error') failure = { message: String(event.error || 'AI 执行失败') };
        else if (event.type === 'http-json' && event.status >= 400) failure = { message: String(event.body?.error || `AI 执行失败（HTTP ${event.status}）`), busy: event.body?.code === 'AI_CHAT_BUSY' };
    });
    const timeout = setTimeout(() => res.abort(), RUN_TIMEOUT_MS);
    try {
        await aiRouter.handleChatRequest({
            method: 'POST',
            path: '/chat',
            headers: {},
            user: { username: row.owner, role: row.role },
            get: () => '',
            body: {
                messages: [{ role: 'user', content: schedule.instruction }],
                context: contextNote(schedule, firedAt),
                pageTitle: PAGE_TITLE,
                pagePath: '/',
                sessionId: sessionId || undefined,
                ...(row.origin_channel ? { persist: false } : {}),
                stream: true,
                agent: 'dragon-claw-home',
                uiLanguage: 'zh-CN',
                ...(row.model_id ? { modelId: row.model_id } : {})
            }
        }, res);
    } finally {
        clearTimeout(timeout);
    }
    if (res.destroyed && !finalPayload) throw Object.assign(new Error('执行超时'), { sessionId });
    if (failure) throw Object.assign(new Error(failure.message), { busy: failure.busy, sessionId });
    return { sessionId: finalPayload?.sessionId || sessionId, reply: String(finalPayload?.reply || streamed).trim() };
}

function pushText(schedule, reply) {
    const head = `⏰ **定时任务** · ${schedule.instruction.length > 80 ? `${schedule.instruction.slice(0, 80)}…` : schedule.instruction}`;
    const body = reply.length > PUSH_MAX_CHARS - head.length - 4 ? `${reply.slice(0, PUSH_MAX_CHARS - head.length - 5)}…` : reply;
    return `${head}\n\n${body}`;
}

/** 把结果推给选中的人/群；按频道分批，执行时再校验一次权限（角色或推送范围可能已变）。返回每个对象的结果。 */
async function pushResult(schedule, row, reply, push) {
    const results = [];
    const byChannel = new Map();
    for (const target of schedule.targets) {
        if (!byChannel.has(target.channel)) byChannel.set(target.channel, []);
        byChannel.get(target.channel).push(target);
    }
    const text = pushText(schedule, reply);
    for (const [channel, targets] of byChannel) {
        let allowed = targets;
        try {
            if (row.origin_channel) {
                const [target] = await resolveChannelTarget({ channel: row.origin_channel, kind: row.origin_kind, id: row.origin_id, actor: row.origin_actor });
                if (targets.some(item => item.channel !== target.channel || item.kind !== target.kind || item.id !== target.id)) throw serviceError('SCHEDULE_CHANNEL_INVALID', '频道预约只能发送到原会话');
            } else await resolveTargets(targets, row.role);
        } catch (error) {
            // 单个对象不再允许时逐个判断，其余照常推送
            allowed = [];
            for (const target of targets) {
                try {
                    if (row.origin_channel) {
                        const [original] = await resolveChannelTarget({ channel: row.origin_channel, kind: row.origin_kind, id: row.origin_id, actor: row.origin_actor });
                        if (target.channel !== original.channel || target.kind !== original.kind || target.id !== original.id) throw serviceError('SCHEDULE_CHANNEL_INVALID', '频道预约只能发送到原会话');
                    } else await resolveTargets([target], row.role);
                    allowed.push(target);
                } catch (targetError) {
                    results.push({ ...target, ok: false, error: targetError.message });
                }
            }
        }
        if (!allowed.length) continue;
        try {
            const result = await push({ channel, text, targets: allowed.map(({ kind, id }) => ({ kind, id })), trigger: 'scheduled', source: `dragon-claw-schedule:${schedule.id}:${row.owner}` });
            for (const target of allowed) {
                const item = (result?.results || []).find(entry => entry.kind === target.kind && String(entry.id) === target.id);
                results.push({ ...target, ok: Boolean(item ? item.ok : result?.sent), error: item?.error || (item || result?.sent ? '' : '推送未成功') });
            }
        } catch (error) {
            allowed.forEach(target => results.push({ ...target, ok: false, error: error.message }));
        }
    }
    return { at: now(), sent: results.filter(item => item.ok).length, failed: results.filter(item => !item.ok).length, results };
}

/** 用旧状态、时间和次数认领；完成时只允许写回本次认领的记录。 */
async function claim(row, next) {
    const started = now();
    const result = await run(`UPDATE dragon_claw_schedules SET next_run_at = ?, status = 'running', updated_at = ?
        WHERE id = ? AND status = ? AND next_run_at IS ? AND run_count = ?`,
    [next?.toISOString() || null, started, row.id, row.status, row.next_run_at, row.run_count]);
    return result.changes ? started : null;
}

// 每次执行完在告警台留一条（与基座 Web 版的消息中心一致）：成功是 info，失败是 warn；告警台出问题不影响任务
function noticeRun(row, schedule, { ok, text }) {
    const title = `定时任务${ok ? '已完成' : '执行失败'}：${String(schedule.instruction || row.instruction || '').replace(/\s+/g, ' ').slice(0, 40)}`;
    try {
        require('./alert-center-repository').addEvent({
            eventType: 'system', severity: ok ? 'info' : 'warn', title, message: String(text || '').slice(0, 600),
            actor: row.owner || 'schedule', source: 'dragon_claw_schedule', objectType: 'schedule', objectId: row.id,
            ...(ok ? { aiStatus: 'not_applicable' } : {})
        }).catch(() => {});
    } catch (_) { /* ignore */ }
    const deviceAlerts = require('./device-alerts'); // 硬件设备上也响一声
    deviceAlerts.quiet(() => deviceAlerts.add({ username: row.owner, title: `${ok ? '' : '定时任务失败：'}${schedule.instruction || row.instruction || ''}`, body: text, ...(row.origin_channel === DEVICE_ORIGIN ? { dedupe: `${deviceAlerts.REMINDER}${row.id}` } : {}) }));
}

async function execute(row, firedAt = new Date(), { push = options => require('./channels').push(options) } = {}) {
    const schedule = toSchedule(row);
    const next = row.kind === 'recurring' ? parser.nextRecurring(schedule.rule, firedAt, schedule.timezone, await workdays()) : null;
    const started = await claim(row, next);
    if (!started) return { skipped: true };
    return finishRun(row, schedule, firedAt, push, started);
}

async function runNow(id, owner, expectedCount, expectedStatus) {
    await ensureSchema();
    const row = await get('SELECT * FROM dragon_claw_schedules WHERE id = ? AND owner = ?', [id, owner]);
    if (!row) throw serviceError('SCHEDULE_NOT_FOUND', '定时任务不存在', 404);
    if (row.status === 'running' || row.status !== expectedStatus || row.run_count !== expectedCount) throw serviceError('SCHEDULE_CHANGED', '任务状态已变更，请刷新', 409);
    const at = new Date();
    const schedule = toSchedule(row);
    let next = null;
    if (row.status === 'active' && row.kind === 'recurring') {
        next = row.next_run_at > at.toISOString() ? new Date(row.next_run_at) : parser.nextRecurring(schedule.rule, at, schedule.timezone, await workdays());
    }
    const started = await claim(row, next);
    if (!started) throw serviceError('SCHEDULE_CHANGED', '任务状态已变更，请刷新', 409);
    finishRun(row, schedule, at, options => require('./channels').push(options), started, true).catch(error => console.error('[Schedule] completion failed', error.message));
    return { ...schedule, status: 'running', nextRunAt: next?.toISOString() || null };
}

async function finishRun(row, schedule, firedAt, push, started, manual = false) {
    const where = "WHERE id = ? AND status = 'running' AND updated_at = ?";
    try {
        const result = await runTurn(schedule, row, firedAt);
        const pushed = schedule.targets.length && result.reply ? await pushResult(schedule, row, result.reply, push) : null;
        await run(`UPDATE dragon_claw_schedules SET session_id = ?, last_run_at = ?, last_status = 'ok', last_error = NULL, last_reply = ?, last_push_json = ?,
            run_count = run_count + 1, status = CASE WHEN next_run_at IS NOT NULL THEN 'active' ELSE ? END, updated_at = ? ${where}`,
        [result.sessionId || row.session_id, now(), result.reply.slice(0, 600), pushed ? JSON.stringify(pushed) : null, row.status === 'cancelled' ? 'cancelled' : 'done', now(), row.id, started]);
        noticeRun(row, schedule, { ok: true, text: result.reply });
        return { ran: true };
    } catch (error) {
        if (error.busy && !manual) {
            // 对话正在压缩/执行：恢复到期状态，稍后重试（不计入执行次数）
            await run(`UPDATE dragon_claw_schedules SET next_run_at = ?, status = 'active', updated_at = ? ${where}`,
                [new Date(Date.now() + BUSY_RETRY_MS).toISOString(), now(), row.id, started]);
            return { retry: true };
        }
        await run(`UPDATE dragon_claw_schedules SET session_id = COALESCE(?, session_id), last_run_at = ?, last_status = 'failed', last_error = ?,
            run_count = run_count + 1, status = CASE WHEN next_run_at IS NOT NULL THEN 'active' ELSE ? END, updated_at = ? ${where}`,
        [error.sessionId || null, now(), String(error.message || error).slice(0, 500), row.status === 'cancelled' ? 'cancelled' : 'failed', now(), row.id, started]);
        noticeRun(row, schedule, { ok: false, text: String(error.message || error) });
        return { failed: true, error: error.message };
    }
}

async function runTenant(tenantId, { now: at = new Date(), push } = {}) {
    return runWithTenant(tenantId, async () => {
        await ensureSchema();
        // 服务重启时中断的一次性任务：标为失败，避免永远停在「执行中」
        await run("UPDATE dragon_claw_schedules SET status = CASE WHEN next_run_at IS NULL THEN 'failed' ELSE 'active' END, last_status = 'failed', last_error = '执行过程中服务重启', updated_at = ? WHERE status = 'running' AND updated_at < ?",
            [now(), new Date(at.getTime() - RUN_TIMEOUT_MS - 60000).toISOString()]);
        const due = await all("SELECT * FROM dragon_claw_schedules WHERE status = 'active' AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at LIMIT ?", [at.toISOString(), BATCH]);
        let ran = 0;
        for (const row of due) {
            const result = await execute(row, at, push ? { push } : undefined);
            if (result.ran) ran += 1;
        }
        return { checked: due.length, ran };
    });
}

async function tick(listTenantIds) {
    if (ticking) return;
    ticking = true;
    try {
        const ids = new Set(['default']);
        try { (await listTenantIds()).forEach(id => id && ids.add(id)); } catch { /* 只处理默认租户 */ }
        for (const tenantId of ids) {
            try {
                await runTenant(tenantId);
            } catch (error) {
                console.warn(`[DragonClaw] 租户 ${tenantId} 定时任务处理失败：${error.message}`);
            }
        }
    } finally {
        ticking = false;
    }
}

function start(listTenantIds) {
    if (timer) return;
    timer = setInterval(() => { tick(listTenantIds); }, TICK_MS);
    if (typeof timer.unref === 'function') timer.unref();
    setTimeout(() => tick(listTenantIds), 20 * 1000).unref?.();
}

function stop() {
    if (timer) clearInterval(timer);
    timer = null;
}

module.exports = { listPage, remove, runNow, create, createForChannel, list, listForTarget, countActive, cancel, getForOwner, execute, runTenant, tick, start, stop, ensureSchema };
