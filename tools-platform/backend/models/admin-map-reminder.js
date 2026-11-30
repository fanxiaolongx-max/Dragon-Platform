// 行政作战地图（tool-mttuw8kn）· 每日到期提醒推送（Beta）
//
// 每个团队独立配置，默认关闭。到点后读取该团队的工具数据，生成「今日到期 + 已逾期」清单：
//   - 内网：经 welink-cli（本机登录的个人身份）按工号发给指定人员，仅默认团队可用；
//   - 外网：经平台「微信助理」频道发给指定联系人（对方需先给助理发过消息）。
// 「自动」模式按 welink-network 的内网探测结果选择通道。
// 设置与发送记录存于本团队 sys_kv_store（admin_map_reminder），不写入工具数据，
// 因此不会与页面编辑产生版本冲突。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { readKV, writeKV } = require('./kv-store');
const { runWithTenant, getTenantId, DEFAULT_TENANT_ID } = require('./tenant-context');

const SLUG = 'tool-mttuw8kn';
const KV = 'admin_map_reminder';
const ASSETS = path.join(__dirname, '../builtin-tools', SLUG, 'assets');
const TICK_MS = 60 * 1000;
const MAX_RECEIVERS = 30;
const MAX_RUNS = 30;
const ACCOUNT_RE = /^[A-Za-z0-9][A-Za-z0-9_.@-]{1,63}$/;

const DEFAULT_SETTINGS = Object.freeze({
    enabled: false,
    time: '08:30',
    workdays: [0, 1, 2, 3, 4], // 埃及工作周：周日–周四
    network: 'auto', // auto | intranet | extranet
    skipEmpty: true,
    welink: [], // [{ account: '工号', owner: '只推送此责任人的事项（可空）' }]
    weixin: [] // [{ id: '微信联系人 id', name: '', owner: '' }]
});

function httpError(message, statusCode = 400, code = 'ADMIN_REMINDER_INVALID') {
    return Object.assign(new Error(message), { statusCode, code });
}

// ── 复用前端的清单与文案逻辑（同一份 worklist.js / planning.js）──
let planningCache = null;
function planning() {
    const files = ['worklist.js', 'planning.js'].map(name => path.join(ASSETS, name));
    const stamp = files.map(file => fs.statSync(file).mtimeMs).join(':');
    if (planningCache && planningCache.stamp === stamp) return planningCache.api;
    const context = { window: {} };
    files.forEach(file => vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file }));
    planningCache = { stamp, api: { model: context.window.AdminWorklist, planning: context.window.AdminPlanning } };
    return planningCache.api;
}

// ── 设置 ──────────────────────────────────────────────────
const clean = (value, max = 64) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function normalizeSettings(input = {}) {
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(input.time || '')) ? input.time : DEFAULT_SETTINGS.time;
    const workdays = Array.isArray(input.workdays)
        ? [...new Set(input.workdays.map(Number).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].sort()
        : [...DEFAULT_SETTINGS.workdays];
    const welink = (Array.isArray(input.welink) ? input.welink : []).map(item => ({
        account: clean(item && item.account),
        owner: clean(item && item.owner, 40)
    })).filter(item => item.account);
    const bad = welink.find(item => !ACCOUNT_RE.test(item.account));
    if (bad) throw httpError(`工号格式不正确：${bad.account}`);
    const weixin = (Array.isArray(input.weixin) ? input.weixin : []).map(item => ({
        id: clean(item && item.id, 128),
        name: clean(item && item.name, 60),
        owner: clean(item && item.owner, 40)
    })).filter(item => item.id);
    if (welink.length + weixin.length > MAX_RECEIVERS) throw httpError(`接收人最多 ${MAX_RECEIVERS} 个`);
    return {
        enabled: input.enabled === true,
        time,
        workdays,
        network: ['auto', 'intranet', 'extranet'].includes(input.network) ? input.network : 'auto',
        skipEmpty: input.skipEmpty !== false,
        welink,
        weixin
    };
}

async function getSettings() {
    return normalizeSettings({ ...DEFAULT_SETTINGS, ...(await readKV(KV, 'settings', {})) });
}

async function saveSettings(input) {
    const settings = normalizeSettings(input);
    await writeKV(KV, 'settings', settings);
    return settings;
}

async function getRunState() {
    const value = await readKV(KV, 'runs', {});
    return { lastDate: String(value.lastDate || ''), runs: Array.isArray(value.runs) ? value.runs : [] };
}

async function recordRun(run, { claimDate } = {}) {
    const current = await getRunState();
    await writeKV(KV, 'runs', {
        lastDate: claimDate || current.lastDate,
        runs: [run, ...current.runs].slice(0, MAX_RUNS)
    });
}

// ── 时间 ──────────────────────────────────────────────────
const pad = n => String(n).padStart(2, '0');
const localDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** 今天是否该发送：开启、工作日、已到时间、今天还没发过。 */
function isDue(settings, runState, now = new Date()) {
    if (!settings.enabled) return false;
    if (!settings.workdays.includes(now.getDay())) return false;
    if (localTime(now) < settings.time) return false;
    return runState.lastDate !== localDate(now);
}

// ── 通道 ──────────────────────────────────────────────────
async function resolveRoute(settings, { checkIntranet } = {}) {
    if (settings.network === 'intranet') return { channel: 'welink', reason: '已指定内网（WeLink）' };
    if (settings.network === 'extranet') return { channel: 'weixin', reason: '已指定外网（微信）' };
    const probe = checkIntranet || (() => require('./channels/welink-network').checkIntranet());
    try {
        const net = await probe();
        return net && net.intranet
            ? { channel: 'welink', reason: '自动：检测到华为内网' }
            : { channel: 'weixin', reason: '自动：当前为外网' };
    } catch (error) {
        return { channel: 'weixin', reason: `自动：内网检测失败（${error.message}），按外网处理` };
    }
}

const defaultSenders = {
    async welink(account, text) {
        const runner = require('./channels/welink-cli-runner');
        if (!runner.tenantAllowed(getTenantId())) {
            throw httpError('welink-cli 使用本机登录的个人身份，只能在默认团队使用', 403, 'WELINK_CLI_TENANT');
        }
        const result = await runner.run(['im', 'send-to-user', '--receiver', account, '--text', text]);
        if (!result.ok) throw httpError(result.error || 'welink-cli 发送失败', 502, 'WELINK_CLI_SEND_FAILED');
    },
    async weixin(id, text) {
        const result = await require('./channels').push({
            channel: 'weixin', text, targets: [{ kind: 'user', id }], trigger: 'scheduled', source: `${SLUG}:reminder`
        });
        const first = result && Array.isArray(result.results) ? result.results[0] : null;
        if (!first || !first.ok) throw httpError((first && first.error) || '微信推送未成功', 502, 'WEIXIN_PUSH_FAILED');
    }
};

// ── 生成与发送 ────────────────────────────────────────────
async function loadToolState() {
    const repo = require('./custom-tools-repository');
    // distributed: read this team's saved state even when the tool row is distributed from another team
    const stored = await repo.getToolState(SLUG, { distributed: true });
    const data = stored && stored.data;
    if (!data || !data.meta || !Array.isArray(data.modules)) return null;
    return data;
}

/** 每个接收人一条消息；只生成，不发送。 */
async function buildMessages({ settings, state, today, route }) {
    const { planning: plan } = planning();
    const receivers = route.channel === 'welink'
        ? settings.welink.map(item => ({ to: item.account, label: item.account, owner: item.owner }))
        : settings.weixin.map(item => ({ to: item.id, label: item.name || item.id, owner: item.owner }));
    return receivers.map(receiver => {
        const reminder = plan.buildReminder(state, today, { owner: receiver.owner });
        return {
            channel: route.channel,
            to: receiver.to,
            label: receiver.label,
            owner: receiver.owner,
            dueToday: reminder.dueToday,
            overdue: reminder.overdue,
            empty: !reminder.dueToday && !reminder.overdue,
            text: reminder.text
        };
    });
}

async function preview({ now = new Date(), checkIntranet } = {}) {
    const settings = await getSettings();
    const state = await loadToolState();
    if (!state) throw httpError('还没有行政作战地图数据，请先打开工具保存一次', 404, 'ADMIN_REMINDER_NO_DATA');
    const route = await resolveRoute(settings, { checkIntranet });
    const messages = await buildMessages({ settings, state, today: localDate(now), route });
    return { route, today: localDate(now), messages };
}

/**
 * 发送一轮。trigger=schedule 时先认领当天（写 lastDate）再发，避免重复；
 * 手动「立即发送」不占用当天的定时额度。
 */
async function sendRound({ trigger = 'schedule', now = new Date(), senders = defaultSenders, checkIntranet } = {}) {
    const settings = await getSettings();
    const today = localDate(now);
    const state = await loadToolState();
    const base = { at: now.toISOString(), date: today, trigger };
    if (!state) {
        await recordRun({ ...base, skipped: '没有工具数据' }, { claimDate: trigger === 'schedule' ? today : undefined });
        return { ...base, skipped: '没有工具数据', results: [] };
    }
    const route = await resolveRoute(settings, { checkIntranet });
    const messages = await buildMessages({ settings, state, today, route });
    if (trigger === 'schedule') await recordRun({ ...base, channel: route.channel, claimed: true }, { claimDate: today });
    const results = [];
    if (!messages.length) {
        const run = { ...base, channel: route.channel, route: route.reason, skipped: route.channel === 'welink' ? '没有配置 WeLink 工号' : '没有配置微信联系人', results };
        await recordRun(run);
        return run;
    }
    for (const message of messages) {
        if (message.empty && settings.skipEmpty) {
            results.push({ to: message.label, ok: true, skipped: true, note: '今日无到期、无逾期，未发送' });
            continue;
        }
        try {
            await senders[route.channel](message.to, message.text);
            results.push({ to: message.label, ok: true, dueToday: message.dueToday, overdue: message.overdue });
        } catch (error) {
            results.push({ to: message.label, ok: false, error: String(error.message || error).slice(0, 300) });
        }
    }
    const run = { ...base, channel: route.channel, route: route.reason, results };
    await recordRun(run);
    return run;
}

async function status() {
    const [settings, runState] = await Promise.all([getSettings(), getRunState()]);
    const route = await resolveRoute(settings);
    const runner = require('./channels/welink-cli-runner');
    return {
        beta: true,
        settings,
        route,
        lastDate: runState.lastDate,
        runs: runState.runs.filter(run => !run.claimed).slice(0, 10),
        welinkCliAllowed: runner.tenantAllowed(getTenantId()),
        isDefaultTenant: getTenantId() === DEFAULT_TENANT_ID
    };
}

// ── 调度 ──────────────────────────────────────────────────
let timer = null;
let running = false;

async function runTenant(tenantId, options = {}) {
    return runWithTenant(tenantId, async () => {
        const now = options.now || new Date();
        const [settings, runState] = await Promise.all([getSettings(), getRunState()]);
        if (!isDue(settings, runState, now)) return { due: false };
        return { due: true, run: await sendRound({ ...options, now, trigger: 'schedule' }) };
    });
}

async function tick(listTenantIds) {
    if (running) return;
    running = true;
    try {
        const ids = new Set([DEFAULT_TENANT_ID]);
        try { (await listTenantIds()).forEach(id => id && ids.add(id)); } catch { /* 只处理默认团队 */ }
        for (const tenantId of ids) {
            try {
                await runTenant(tenantId);
            } catch (error) {
                console.warn(`[AdminMapReminder] 团队 ${tenantId} 提醒失败：${error.message}`);
            }
        }
    } finally {
        running = false;
    }
}

function start(listTenantIds) {
    if (timer) return;
    timer = setInterval(() => { tick(listTenantIds); }, TICK_MS);
    if (typeof timer.unref === 'function') timer.unref();
}

function stop() {
    if (timer) clearInterval(timer);
    timer = null;
}

module.exports = {
    SLUG, DEFAULT_SETTINGS, normalizeSettings, getSettings, saveSettings, getRunState, status,
    preview, sendRound, runTenant, isDue, resolveRoute, start, stop, tick
};
