'use strict';
// 硬件设备信息屏第二页（GET /api/device/status?v=2）：接下来的定时任务、最近的录音，
// 以及离下一次该响的提醒还有多少秒——设备据此在休眠中到点自己醒来。协议见 docs/device-voice.md。
const { clip } = require('./device-alerts');

const MAX_PLANS = 4;
const MAX_MEMOS = 3;
const TEXT_BYTES = 42;                // 设备端缓冲区上限
const DAY_MS = 24 * 60 * 60 * 1000;
const FAR_MS = 366 * DAY_MS;
const MEMOS_KEEP_MS = 60 * 1000;      // 录音列表要读很多小文件，一分钟内用上次的
const MAX_STEPS = 60;                 // 周期任务往后找白天的那一次，最多找这么多次

const two = value => String(value).padStart(2, '0');
const time = at => `${two(at.getHours())}:${two(at.getMinutes())}`;
const day = at => `${at.getMonth() + 1}/${at.getDate()}`;
/** 设备夜里不出声（23–8 点）；在设备上说好的提醒除外。 */
const quiet = at => at.getHours() >= 23 || at.getHours() < 8;

/** 这个任务下一次会在设备上响的时间；没有返回 null。 */
function nextRing(item, now, nextRecurring) {
    let at = item.nextRunAt ? new Date(item.nextRunAt) : null;
    if (item.status === 'running') return item.origin === 'device' || !quiet(now) ? now : null;   // 正在执行，马上就好
    if (item.status !== 'active' || !at) return null;
    for (let step = 0; step < MAX_STEPS && at && at - now < FAR_MS; step++) {
        if (item.origin === 'device' || !quiet(at)) return at;
        at = item.kind === 'recurring' ? nextRecurring(item.rule, at, item.timezone) : null;
    }
    return null;
}

function planRow(item, now) {
    const at = new Date(item.nextRunAt);
    const near = at - now < 20 * 60 * 60 * 1000;
    return { at: near ? time(at) : day(at), text: clip(`${near ? '' : `${time(at)} `}${item.instruction}`, TEXT_BYTES) };
}

const memoCache = new Map(); // 团队 + 账号 → { at, rows }
async function recentMemos(username, now, { recordings = require('./device-recordings'), chats = require('./ai-chat-repository') } = {}) {
    const key = `${require('./tenant-context').getTenantId()}\n${username}`;
    const cached = memoCache.get(key);
    if (cached && now - cached.at < MEMOS_KEEP_MS) return cached.rows;
    const mine = (await recordings.list()).filter(rec => rec.username === username && rec.samples > 0)
        .sort((a, b) => b.startedAt - a.startedAt).slice(0, MAX_MEMOS);
    const rows = await Promise.all(mine.map(async rec => {
        const at = new Date(rec.startedAt);
        // 几段录音在同一个对话里时，各自显示自己的标题
        const title = rec.notes?.title ? rec.notes.title : rec.sessionId ? await chats.displayTitle(rec.sessionId, username).catch(() => '') : '';
        const text = title.replace(/^\S*\s*录音 \d+月\d+日 [\d:]+，/, '录音 ') || `录音 ${recordings.duration(rec.samples / 16000)}`;
        return { at: at.toDateString() === now.toDateString() ? time(at) : day(at), text: clip(text, TEXT_BYTES) };
    }));
    memoCache.set(key, { at: now, rows });
    return rows;
}

/** 返回 { next: 秒数或 null, plans, memos }；读不到的部分留空，不影响其他信息。 */
async function agenda(username, { now = new Date(), schedules = require('./dragon-claw-schedules'), nextRecurring = require('./dragon-claw-schedule-parser').nextRecurring, memos = recentMemos } = {}) {
    const items = await schedules.list(username).catch(() => []);
    const rings = items.map(item => nextRing(item, now, nextRecurring)).filter(Boolean);
    return {
        next: rings.length ? Math.max(0, Math.round((Math.min(...rings) - now) / 1000)) : null,
        plans: items.filter(item => item.status === 'active' && item.nextRunAt).sort((a, b) => new Date(a.nextRunAt) - new Date(b.nextRunAt))
            .slice(0, MAX_PLANS).map(item => planRow(item, now)),
        memos: await memos(username, now).catch(error => { console.warn('[device] recordings not listed:', error.message); return []; })
    };
}

module.exports = { agenda, nextRing, quiet };
