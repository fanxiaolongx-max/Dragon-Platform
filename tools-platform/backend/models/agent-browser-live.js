// Dragon 浏览器的实时通道（WebSocket）：画面有变化才推送，人工输入走同一条连接，并带回鼠标光标样式。
// 鉴权不在这里重做：先用普通接口（管理员、同源）换一次性票据，连上后第一条消息交票据，票据不进 URL。
// 下行：文本 = {t:'ready'|'view'|'r'|'cursor'}；二进制 = 4 字节头长度 + JSON 头 + JPEG。
// 上行：{t:'auth',ticket} {t:'c',id,action,…} {t:'h',x,y,frameId,token} {t:'a'}（收到一帧） {t:'v'}（要最新状态）
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');
const access = require('./agent-workspace-access');
const { runWithTenant } = require('./tenant-context');

const PATH = '/api/agent-workspace/browser/live';
const LIMITS = { ticketMs: 30000, authMs: 5000, sessionMs: 10 * 60 * 1000, viewMs: 500, window: 4, perOwner: 3, firstFrameMs: 1500 };
const tickets = new Map(), connections = new Map();
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 64 * 1024 });

function issueTicket(owner, tenantId) {
    const now = Date.now();
    for (const [key, item] of tickets) if (item.expiresAt < now) tickets.delete(key);
    const ticket = crypto.randomBytes(24).toString('base64url');
    tickets.set(ticket, { owner, tenantId, expiresAt: now + LIMITS.ticketMs });
    return ticket;
}
function redeem(ticket) {
    const item = typeof ticket === 'string' ? tickets.get(ticket) : null;
    if (item) tickets.delete(ticket);
    return item && item.expiresAt >= Date.now() ? item : null;
}

/** HTTP 服务器 upgrade 事件；不是这条路径时返回 false。 */
function handleUpgrade(req, socket, head) {
    if (String(req.url || '').split('?')[0] !== PATH) return false;
    if (!access.originMatches(req)) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return true; }
    wss.handleUpgrade(req, socket, head, ws => {
        ws.on('error', () => {});
        const timer = setTimeout(() => ws.close(4401, 'auth'), LIMITS.authMs);
        ws.once('message', raw => {
            clearTimeout(timer);
            let message; try { message = JSON.parse(raw); } catch (_error) { message = null; }
            const who = message?.t === 'auth' ? redeem(message.ticket) : null;
            if (!who) return ws.close(4401, 'auth');
            if ((connections.get(who.owner) || 0) >= LIMITS.perOwner) return ws.close(4429, 'limit');
            runWithTenant(who.tenantId, () => session(ws, who));
        });
        ws.once('close', () => clearTimeout(timer));
    });
    return true;
}

function session(ws, { owner, tenantId }) {
    const browser = require('./agent-browser');
    connections.set(owner, (connections.get(owner) || 0) + 1);
    let closed = false, watched = null, unwatch = null, watchedAt = 0, gotFrame = false;
    let latest = null, inflight = 0, viewing = false, viewAgain = false;
    let hoverNext = null, hovering = false, lastCursor = '';
    const open = () => !closed && ws.readyState === WebSocket.OPEN;
    const send = value => { if (open()) ws.send(JSON.stringify(value)); };

    // 只保留最新一帧：网络慢时跳帧，不排队，画面不会越落越远。
    function pump() {
        if (!latest || !open() || inflight >= LIMITS.window || ws.bufferedAmount > 1024 * 1024) return;
        const frame = latest; latest = null;
        const header = browser.registerFrame(owner, frame.page, frame.viewport);
        if (!header) return;
        const json = Buffer.from(JSON.stringify(header)), size = Buffer.alloc(4);
        size.writeUInt32BE(json.length);
        inflight++;
        ws.send(Buffer.concat([size, json, frame.jpeg]));
    }
    function follow(page) {
        if (page === watched) return;
        unwatch?.(); unwatch = null; latest = null; watched = page; watchedAt = Date.now(); gotFrame = false;
        if (page?.watchFrames) unwatch = page.watchFrames(frame => { gotFrame = true; latest = { page, ...frame }; pump(); });
    }
    async function sendView() {
        if (viewing) { viewAgain = true; return; }
        viewing = true;
        try {
            do {
                viewAgain = false;
                // 页面在后台等原因推不出画面时，改为主动截图。
                const still = watched && !gotFrame && Date.now() - watchedAt > LIMITS.firstFrameMs;
                const { image, ...view } = await browser.view(owner, true, { image: Boolean(still) });
                if (!open()) return;
                send({ t: 'view', ...view });
                if (!view.available) return ws.close(1000, 'no-tab');
                const page = browser.activeTab(owner);
                follow(page);
                if (image && page?.id === view.tabId && !gotFrame) { latest = { page, viewport: view.viewport, jpeg: Buffer.from(image.split(',')[1], 'base64') }; pump(); }
            } while (viewAgain && open());
        } catch (_error) { /* 页面正在切换，下一轮再读 */ }
        finally { viewing = false; }
    }
    async function trackMouse(point) {
        hoverNext = point;
        if (hovering) return;
        hovering = true;
        try {
            while (hoverNext && open()) {
                const next = hoverNext; hoverNext = null;
                const result = await browser.hover(owner, next).catch(() => null);
                if (!result) continue;
                const text = JSON.stringify(result);
                if (text !== lastCursor) { lastCursor = text; send({ t: 'cursor', ...result }); }
            }
        } finally { hovering = false; }
    }
    async function command({ id, t: _type, ...args }) {
        if (typeof id !== 'number') return;
        try {
            send({ t: 'r', id, ok: true, result: await browser.control(owner, { ...args, _uploads: undefined, live: true }) });
        } catch (error) {
            const code = error.code || 'BROWSER_CONTROL_FAILED';
            send({ t: 'r', id, ok: false, code, error: /^BROWSER_/.test(code) ? error.message : '浏览器操作未确认，请刷新画面核对后再继续' });
        }
        if (args.action === 'pointer' && args.phase !== 'cancel') trackMouse({ x: args.x, y: args.y, token: args.token, look: true });
        if (!['heartbeat', 'activity'].includes(args.action) && !(args.action === 'pointer' && args.phase === 'move')) sendView();
    }

    ws.on('message', (raw, binary) => runWithTenant(tenantId, () => {
        if (binary) return;
        let message; try { message = JSON.parse(raw); } catch (_error) { return; }
        if (message?.t === 'a') { inflight = Math.max(0, inflight - 1); pump(); }
        else if (message?.t === 'c') command(message);
        else if (message?.t === 'h') trackMouse({ x: message.x, y: message.y, out: message.out === true, frameId: message.frameId, token: message.token });
        else if (message?.t === 'v') sendView();
    }));
    const viewTimer = setInterval(() => runWithTenant(tenantId, sendView), LIMITS.viewMs);
    const endTimer = setTimeout(() => ws.close(1000, 'renew'), LIMITS.sessionMs); // 定期重连，重新核对权限
    ws.on('close', () => {
        closed = true; clearInterval(viewTimer); clearTimeout(endTimer); unwatch?.(); latest = null;
        const count = (connections.get(owner) || 1) - 1;
        count ? connections.set(owner, count) : connections.delete(owner);
    });
    send({ t: 'ready' });
    sendView();
}

module.exports = { PATH, LIMITS, issueTicket, handleUpgrade };
