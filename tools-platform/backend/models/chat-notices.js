'use strict';
// 网页系统通知的消息源（GET /api/ai/notices）：对话在后台答完 / 出错、有操作等你审批时，推给已开启通知的页面。
// 只在内存里留最近几分钟，断线重连时按编号补上；不落库。页面端见 frontend/js/home/chat-notify.js。
const { EventEmitter } = require('events');
const crypto = require('crypto');

const KEEP_MS = 5 * 60 * 1000;
const KEEP_MAX = 200;
const HEARTBEAT_MS = 25000;          // Cloudflare 约 100 秒没有数据就断开
const MAX_WATCHERS = 10;             // 每个账号；正常每个浏览器只连一条

const bus = new EventEmitter();
bus.setMaxListeners(0);
const boot = crypto.randomUUID().slice(0, 8); // 服务重启后编号从头开始，页面据此知道旧编号作废
const recent = [];
const watchers = new Map();
let lastId = 0;

const oneLine = (text, max) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);

function publish({ tenant, owner, kind, sessionId = '', title = '', text = '', runId = '' }) {
    if (!owner) return null;
    const now = Date.now();
    const notice = { id: ++lastId, tenant: String(tenant || ''), owner: String(owner), at: now, data: { kind, sessionId: String(sessionId || ''), runId: String(runId || ''), title: oneLine(title, 80), text: oneLine(text, 160) } };
    recent.push(notice);
    while (recent.length > KEEP_MAX || (recent.length && now - recent[0].at > KEEP_MS)) recent.shift();
    bus.emit('notice', notice);
    return notice;
}

/** 一轮对话结束（chat-live-runs.js）。设备、定时等不是在网页上问的，以及手动停止的不通知。 */
function chatFinished(run) {
    if (run.origin || run.stopRequested || !run.sessionId) return null;
    const failed = run.events.findLast(event => event.type === 'error');
    const done = run.events.findLast(event => event.type === 'done');
    if (!done && !failed) return null;
    const title = run.events.findLast(event => event.type === 'title')?.title || run.question;
    return publish({ tenant: run.tenant, owner: run.owner, kind: done ? 'done' : 'error', sessionId: run.sessionId, runId: run.id, title, text: done ? '' : failed.error });
}

function stream(req, res, { tenant }) {
    const owner = String(req.user?.username || '');
    const key = `${tenant}\n${owner}`;
    const open = watchers.get(key) || 0;
    if (!owner || open >= MAX_WATCHERS) return res.status(owner ? 429 : 401).json({ error: owner ? '打开的通知连接太多' : '请先登录' });
    watchers.set(key, open + 1);
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const write = value => { if (!res.destroyed && !res.writableEnded) res.write(`${JSON.stringify(value)}\n`); };
    const mine = notice => notice.owner === owner && notice.tenant === tenant;
    const send = notice => { if (mine(notice)) write({ id: notice.id, ...notice.data }); };
    write({ boot, id: lastId });
    // 重连：同一次启动内，把断线期间错过的补上
    const since = Number(req.query.since);
    if (req.query.boot === boot && Number.isInteger(since)) recent.filter(notice => notice.id > since && Date.now() - notice.at <= KEEP_MS).forEach(send);
    bus.on('notice', send);
    const beat = setInterval(() => write({ beat: true }), HEARTBEAT_MS);
    beat.unref?.();
    let closed = false;
    res.on('close', () => {
        if (closed) return;
        closed = true;
        clearInterval(beat);
        bus.off('notice', send);
        const left = (watchers.get(key) || 1) - 1;
        if (left > 0) watchers.set(key, left); else watchers.delete(key);
    });
}

module.exports = { publish, chatFinished, stream, MAX_WATCHERS };
