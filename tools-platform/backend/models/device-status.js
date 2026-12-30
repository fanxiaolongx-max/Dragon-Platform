'use strict';
// 硬件设备待机屏的信息（GET /api/device/status）：三方 Agent 剩余额度与本机 CPU、内存、磁盘占用。
// 输出是按行、制表符分隔的小文本，设备不用解析 JSON；格式见 docs/device-voice.md。
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

const QUOTA_WAIT_MS = 2500;       // 额度读取可能要几秒：先给上一次的，后台读完下次再给
const QUOTA_STALE_MS = 15 * 60 * 1000;
const CPU_SAMPLE_MAX_AGE_MS = 2 * 60 * 1000;
const MAX_AGENTS = 4;
const MAX_METERS = 4;
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const PROVIDER_NAMES = { codex: 'Codex', claudecode: 'Claude' };
const ANTIGRAVITY_NAMES = { gemini: 'Gemini', 'third-party': 'AG Claude' };

const two = value => String(value).padStart(2, '0');
const clean = text => String(text ?? '').replace(/[\t\r\n]+/g, ' ').trim();
const percent = value => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : -1;

/** 什么时候恢复：20 小时内写时间（5 小时窗口跨零点也看得懂），更久写日期；没有或已过期返回空串。 */
function resetText(value, now) {
    const at = value ? new Date(value) : null;
    if (!at || !Number.isFinite(at.getTime()) || at <= now) return '';
    return at - now < 20 * 3600 * 1000 ? `${two(at.getHours())}:${two(at.getMinutes())}` : `${at.getMonth() + 1}/${at.getDate()}`;
}

/** 离恢复还有几秒，卡片把它画成一排小点；没有或已过期返回 -1。 */
function secondsUntil(value, now) {
    const left = value ? new Date(value) - now : NaN;
    return left > 0 ? Math.ceil(left / 1000) : -1;
}

/** 额度 → 每行一个：名称、5 小时剩余%、本周剩余%、恢复时间。 */
function agentRows(result, now = new Date()) {
    const rows = [];
    for (const provider of result?.providers || []) {
        const quota = result.quotas?.[provider];
        const usable = ['live', 'cached'].includes(quota?.status);
        let groups = usable ? (quota.groups || []) : [];
        if (provider !== 'antigravity') groups = groups.slice(0, 1);
        if (!groups.length) groups = [{ id: provider === 'antigravity' ? 'gemini' : provider, windows: [] }];
        for (const group of groups) {
            const find = id => (group.windows || []).find(item => item.id === id);
            const five = find('5h');
            const week = find('weekly');
            const weekLeft = percent(week?.remainingPercent);
            // 本周用完时 5 小时窗口恢复也没用，改写本周的恢复日期
            const blocking = weekLeft === 0 ? week : five;
            rows.push({
                name: PROVIDER_NAMES[provider] || ANTIGRAVITY_NAMES[group.id] || clean(group.label).slice(0, 9) || provider,
                five: percent(five?.remainingPercent), week: weekLeft, reset: resetText(blocking?.resetsAt, now),
                fiveLeft: secondsUntil(five?.resetsAt, now), weekLeft: secondsUntil(week?.resetsAt, now)
            });
        }
    }
    return rows.slice(0, MAX_AGENTS);
}

const cpuTimes = () => os.cpus().reduce((sum, { times }) => {
    const total = times.user + times.nice + times.sys + times.idle + times.irq;
    return { busy: sum.busy + total - times.idle, total: sum.total + total };
}, { busy: 0, total: 0 });
let lastCpu = null;
/** 距上次读取这段时间的平均占用；没有可用的上次记录时现采 0.4 秒。 */
async function cpuPercent() {
    let from = lastCpu;
    if (!from || Date.now() - from.at > CPU_SAMPLE_MAX_AGE_MS || Date.now() - from.at < 400) {
        from = { ...cpuTimes(), at: Date.now() };
        await new Promise(resolve => setTimeout(resolve, 400));
    }
    const to = { ...cpuTimes(), at: Date.now() };
    lastCpu = to;
    return to.total > from.total ? percent((to.busy - from.busy) / (to.total - from.total) * 100) : -1;
}

/** macOS 与「活动监视器」的"已使用内存"同口径：App 内存 + 联动 + 压缩。 */
function parseVmStat(text, totalBytes) {
    const pageSize = Number(/page size of (\d+) bytes/.exec(text)?.[1]);
    const pages = name => Number(new RegExp(`^"?${name}"?:\\s+(\\d+)`, 'm').exec(text)?.[1]);
    const used = (pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')) * pageSize;
    return Number.isFinite(used) && totalBytes > 0 ? percent(used / totalBytes * 100) : -1;
}
async function memoryPercent() {
    if (process.platform === 'darwin') {
        const text = await new Promise(resolve => execFile('/usr/bin/vm_stat', { timeout: 3000 }, (error, stdout) => resolve(error ? '' : stdout)));
        const value = parseVmStat(text, os.totalmem());
        if (value >= 0) return value;
    }
    return percent((1 - os.freemem() / os.totalmem()) * 100);
}

/** 系统盘，加上服务数据所在的另一块盘（如果有）。 */
async function diskMeters(dataDir) {
    const paths = [{ path: process.platform === 'darwin' ? '/System/Volumes/Data' : os.homedir(), name: '系统盘' }];
    const volume = /^\/Volumes\/([^/]+)/.exec(dataDir || '');
    if (volume) paths.push({ path: volume[0], name: clean(volume[1]).slice(0, 5) });
    return Promise.all(paths.map(async ({ path, name }) => {
        try {
            const stat = await fs.promises.statfs(path);
            return { name, used: percent((1 - stat.bavail / stat.blocks) * 100) };
        } catch { return { name, used: -1 }; }
    }));
}
async function hostMeters(dataDir = require('./tenant-context').getDataDir()) {
    const [cpu, memory, disks] = await Promise.all([cpuPercent(), memoryPercent(), diskMeters(dataDir)]);
    return [{ name: 'CPU', used: cpu }, { name: '内存', used: memory }, ...disks].slice(0, MAX_METERS);
}

const quotaCache = new Map(); // 账号 → { rowsFrom, at, pending }
async function quotaFor(username, read, waitMs = QUOTA_WAIT_MS) {
    const entry = quotaCache.get(username) || {};
    quotaCache.set(username, entry);
    entry.pending ||= Promise.resolve().then(() => read(username))
        .then(value => { entry.value = value; entry.at = Date.now(); })
        .catch(error => { if (error?.status === 409 || error?.status === 403) entry.value = null; }) // 没有绑定桌面 Agent：不显示额度
        .finally(() => { entry.pending = null; });
    let timer;
    await Promise.race([entry.pending, new Promise(resolve => { timer = setTimeout(resolve, waitMs); })]);
    clearTimeout(timer);
    return entry.value && Date.now() - entry.at < QUOTA_STALE_MS ? entry.value : null;
}

function format({ now, agents, meters, build = '', alert = null, agenda = null }) {
    const seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    return [
        ['T', seconds, `${now.getMonth() + 1}月${now.getDate()}日 周${WEEKDAYS[now.getDay()]}`],
        ...agents.map(row => ['A', clean(row.name), row.five, row.week, row.reset, row.fiveLeft ?? -1, row.weekLeft ?? -1]),
        ...meters.map(row => ['M', clean(row.name), row.used]),
        ...(build ? [['F', build.slice(0, 16)]] : []),
        ...(alert ? [['N', alert.id, alert.waiting, clean(alert.title), ...(alert.loud ? [1] : [])]] : []),
        ...(Number.isFinite(agenda?.next) && agenda.next !== null ? [['W', agenda.next]] : []),
        ...(agenda?.plans || []).map(row => ['S', row.at, clean(row.text)]),
        ...(agenda?.memos || []).map(row => ['R', row.at, clean(row.text)])
    ].map(fields => fields.join('\t')).join('\n') + '\n';
}

/** 本机占用只给管理员账号的设备；额度沿用桌面 Agent 的本人绑定校验。 */
async function statusText(user, { readQuota = name => require('./desktop-agents/quota').read(name), readHost = hostMeters, readFirmware = require('./device-firmware').current, alerts = require('./device-alerts'), readAgenda = name => require('./device-agenda').agenda(name), seen = 0, popped = 0, deviceId = '', full = false, quotaWaitMs } = {}) {
    const [quota, meters, firmware, agenda] = await Promise.all([
        quotaFor(user.username, readQuota, quotaWaitMs),
        user.role === 'admin' ? readHost().catch(() => []) : [],
        readFirmware().catch(() => null),
        full ? readAgenda(user.username).catch(error => { console.warn('[device] agenda failed:', error.message); return null; }) : null
    ]);
    const now = new Date();
    const agents = agentRows(quota, now);
    await alerts.quiet(() => alerts.checkStatus(user.username, { agents, meters }));
    const alert = await alerts.next({ username: user.username, deviceId, seen, popped }).catch(() => null);
    return format({ now, agents, meters, build: firmware?.build, alert, agenda });
}

module.exports = { statusText, agentRows, parseVmStat, resetText, format, hostMeters };
