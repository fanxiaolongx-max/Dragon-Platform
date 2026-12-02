// 共享终端隧道 API（/api/shared-terminal）：按「本机对话 ID」找到它所属的共享对话。共享对话里的任何成员都能共享自己的终端，
// 同一时刻每个对话只有一个共享终端。再分三种情况：
// - 我是共享者：/owner/* 管理共享的终端、处理申请、上报终端是否在最前面；
// - 共享者和我在同一服务上：直接调用 shared-terminal 模型；
// - 内网直连共享、共享者在其他电脑上：经 lan-share 找到那台电脑，转发到它的 /api/lan-peer/:shareId/terminal/*。
// 终端始终在共享者电脑上执行；这里只透传按键与输出。
const express = require('express');
const sharedTerminal = require('../models/shared-terminal');
const shared = require('../models/shared-conversations');
const { get } = require('../models/control-db');
const { getTenantId } = require('../models/tenant-context');

const router = express.Router();
router.use(express.json({ limit: '128kb' }));

const me = req => String(req.user?.username || '');
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const handle = fn => async (req, res) => {
    if (!me(req)) return res.status(401).json({ code: 'AUTH_REQUIRED', error: '请先登录' });
    try {
        res.setHeader('Cache-Control', 'no-store');
        const result = await fn(req, res);
        if (result !== undefined && !res.headersSent) res.json(result);
    } catch (error) {
        const status = error.statusCode || error.status;
        if (!status) console.error('[shared-terminal]', error);
        if (res.headersSent) { if (!res.writableEnded) res.end(); return; }
        res.status(status || 500).json({ code: error.code || 'SHARED_TERMINAL_FAILED', error: status ? error.message : '共享终端操作失败' });
    }
};
const lan = () => require('../models/lan-share');

/** 本机对话 → 共享对话 + 我的身份 */
async function resolve(req) {
    const tenantId = getTenantId();
    const username = me(req);
    const sessionId = String(req.params.sessionId || '');
    await shared.ensureReady();
    const member = await shared.memberByLocal(tenantId, username, sessionId);
    const share = member ? await shared.getShare(member.share_id)
        : await get('SELECT * FROM shared_conversations WHERE owner_tenant = ? AND owner = ? AND origin_session_id = ?', [tenantId, username, sessionId]);
    if (!share || share.status !== 'active') {
        if (share) sharedTerminal.onShareClosed(share.id);
        throw fail(404, 'SHARED_TERMINAL_NO_SHARE', '这个对话不是进行中的共享对话');
    }
    const isOwner = share.owner === username && share.owner_tenant === tenantId;
    // 内网直连共享在加入者电脑上的副本：发起者是 lan:<节点>，终端在那台电脑上
    const remote = !isOwner && share.owner_tenant === 'lan';
    return { tenantId, username, share, isOwner, remote, who: { pid: sharedTerminal.localPid(tenantId, username), name: await displayName(username) } };
}

async function displayName(username) {
    try {
        const names = await shared.displayNames([username]);
        const value = names instanceof Map ? names.get(username) : names?.[username];
        return String(value || username);
    } catch (_error) {
        return username;
    }
}

function ownerKeyOf(req, tenantId) {
    if (req.user?.tempToolToken) throw fail(403, 'SHARED_TERMINAL_FORBIDDEN', '临时免密会话不能共享终端');
    return require('../models/agent-run-manager').ownerKey(req.user, tenantId);
}
// 共享者操作：共享对话里的任何成员都可以共享自己的终端
async function requireOwner(req) {
    const ctx = await resolve(req);
    return { ...ctx, ownerKey: ownerKeyOf(req, ctx.tenantId) };
}
const safeOwnerKey = (req, tenantId) => { try { return ownerKeyOf(req, tenantId); } catch (_error) { return ''; } };
/** 终端请求该去哪：我自己在共享 → 'self'；本服务上有人共享 → 'local'；内网直连共享 → 'remote'（转到共享者电脑） */
async function routeOf(req, ctx) {
    const sharer = sharedTerminal.sharerOf(ctx.share.id);
    if (sharer) return sharer.ownerKey === safeOwnerKey(req, ctx.tenantId) ? 'self' : 'local';
    return await lan().isLanShare(ctx.share.id) ? 'remote' : 'local';
}

// ── 共享者 ──
router.get('/session/:sessionId/owner', handle(async req => {
    const ctx = await resolve(req);
    const ownerKey = safeOwnerKey(req, ctx.tenantId);
    if (!ownerKey) return { owner: false, shared: false };
    return { owner: true, ...sharedTerminal.ownerState({ shareId: ctx.share.id, ownerKey }) };
}));
router.post('/session/:sessionId/owner/open', handle(async req => {
    const ctx = await requireOwner(req);
    // 同一个对话同一时刻只有一个共享终端：其他电脑上已有人在共享就先等对方停止
    const local = sharedTerminal.sharerOf(ctx.share.id);
    if (!local) {
        const remote = await lan().remoteTerminalSharer(ctx.share.id).catch(() => null);
        if (remote) throw fail(409, 'SHARED_TERMINAL_BUSY', `${remote.name || '其他成员'} 正在共享终端，等对方停止共享后你再共享`);
    }
    return sharedTerminal.ownerOpen({ shareId: ctx.share.id, ownerKey: ctx.ownerKey, ownerName: ctx.who.name, terminalId: String(req.body?.terminalId || '') });
}));
router.post('/session/:sessionId/owner/close', handle(async req => {
    const ctx = await requireOwner(req);
    return sharedTerminal.ownerClose({ shareId: ctx.share.id, ownerKey: ctx.ownerKey });
}));
router.post('/session/:sessionId/owner/heartbeat', handle(async req => {
    const ctx = await requireOwner(req);
    return sharedTerminal.ownerHeartbeat({ shareId: ctx.share.id, ownerKey: ctx.ownerKey, focused: req.body?.focused === true });
}));
router.post('/session/:sessionId/owner/decide', handle(async req => {
    const ctx = await requireOwner(req);
    return sharedTerminal.ownerDecide({ shareId: ctx.share.id, ownerKey: ctx.ownerKey, requestId: req.body?.requestId, action: req.body?.action === 'allow' ? 'allow' : 'deny' });
}));
router.post('/session/:sessionId/owner/revoke', handle(async req => {
    const ctx = await requireOwner(req);
    return sharedTerminal.ownerRevoke({ shareId: ctx.share.id, ownerKey: ctx.ownerKey });
}));
router.post('/session/:sessionId/owner/kick', handle(async req => {
    const ctx = await requireOwner(req);
    return sharedTerminal.ownerKick({ shareId: ctx.share.id, ownerKey: ctx.ownerKey, pid: req.body?.pid });
}));

// ── 参与者 ──
const PARTICIPANT_ACTIONS = {
    state: (ctx) => sharedTerminal.participantState({ shareId: ctx.share.id, who: ctx.who }),
    request: (ctx, body) => sharedTerminal.request({ shareId: ctx.share.id, who: ctx.who, kind: body.kind }),
    cancel: (ctx, body) => sharedTerminal.cancelRequest({ shareId: ctx.share.id, who: ctx.who, kind: body.kind }),
    release: (ctx) => sharedTerminal.release({ shareId: ctx.share.id, who: ctx.who }),
    leave: (ctx) => sharedTerminal.leave({ shareId: ctx.share.id, who: ctx.who }),
    input: (ctx, body) => sharedTerminal.input({ shareId: ctx.share.id, who: ctx.who, data: body.data })
};
async function participant(req, action) {
    const ctx = await resolve(req);
    const route = await routeOf(req, ctx);
    if (route === 'self') {
        if (action === 'state') return { shared: false, isOwner: true };
        throw fail(400, 'SHARED_TERMINAL_IS_OWNER', '这是你自己共享的终端，直接在终端面板里使用');
    }
    const body = req.body || {};
    if (route === 'remote') {
        const payload = { username: ctx.username, name: await lan().nodeName(ctx.username).catch(() => ctx.who.name), ...(action === 'input' ? { data: body.data } : {}), ...(body.kind ? { kind: body.kind } : {}) };
        try {
            return await lan().terminalCall(ctx.share.id, `/${action}`, { method: 'POST', body: payload, timeout: action === 'input' ? 8000 : 6000 });
        } catch (error) {
            if (action === 'state' && !error.statusCode) return { shared: false, unreachable: true };
            if (action === 'state' && error.code === 'SHARED_TERMINAL_NONE') return { shared: false };
            throw error;
        }
    }
    return PARTICIPANT_ACTIONS[action](ctx, body);
}
router.get('/session/:sessionId/state', handle(req => participant(req, 'state')));
for (const action of ['request', 'cancel', 'release', 'leave', 'input']) {
    router.post(`/session/:sessionId/${action}`, handle(req => participant(req, action)));
}

/**
 * NDJSON 输出流：终端输出按 16ms 合并成一包（刷屏时也流畅），其他事件立即发送；20 秒心跳防代理断开。
 * start({ send, close }) 返回取消订阅函数。
 */
function ndjson(req, res, start) {
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    req.socket?.setNoDelay?.(true);
    let pending = '';
    let timer = null;
    let closed = false;
    const write = event => { if (!closed && !res.writableEnded) res.write(`${JSON.stringify(event)}\n`); };
    const flush = () => { timer = null; if (pending) { write({ type: 'data', data: pending }); pending = ''; } };
    const send = event => {
        if (event.type === 'data') {
            pending += event.data;
            if (!timer) timer = setTimeout(flush, 16);
            return;
        }
        flush();
        write(event);
    };
    let stop = () => {};
    const close = () => {
        if (closed) return;
        flush();
        closed = true;
        clearTimeout(timer);
        clearInterval(heartbeat);
        stop();
        if (!res.writableEnded) res.end();
    };
    const heartbeat = setInterval(() => write({ type: 'ping' }), 20000);
    req.on('close', close);
    try {
        stop = start({ send, close }) || (() => {});
    } catch (error) {
        write({ type: 'error', code: error.code || 'SHARED_TERMINAL_FAILED', error: error.message || '连接失败' });
        close();
    }
    if (closed) stop();
}

router.get('/session/:sessionId/stream', handle(async (req, res) => {
    const ctx = await resolve(req);
    const route = await routeOf(req, ctx);
    if (route === 'self') throw fail(400, 'SHARED_TERMINAL_IS_OWNER', '这是你自己共享的终端，直接在终端面板里使用');
    if (route === 'remote') {
        // 转发共享者电脑的输出流：逐行原样透传
        const controller = new AbortController();
        req.on('close', () => controller.abort());
        const upstream = await lan().terminalStream(ctx.share.id, { username: ctx.username }, controller.signal);
        res.status(200);
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        req.socket?.setNoDelay?.(true);
        try {
            for await (const chunk of upstream.body) {
                if (res.writableEnded) break;
                res.write(chunk);
            }
        } catch (_error) { /* 对方断开或本机页面关闭 */ }
        if (!res.writableEnded) res.end();
        return;
    }
    sharedTerminal.assertViewer({ shareId: ctx.share.id, who: ctx.who });
    ndjson(req, res, ({ send, close }) => sharedTerminal.subscribe({ shareId: ctx.share.id, who: ctx.who, send, close }));
}));

module.exports = router;
module.exports.ndjson = ndjson;
