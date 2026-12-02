// 共享终端隧道：共享对话里的任意成员（共享者）把自己的一个终端标签共享给对话里的其他成员。
// 同一个共享对话同一时刻只有一个共享终端：有人在共享时，其他人要等对方停止后才能共享自己的。
//
// - 终端始终在共享者自己的电脑（本服务进程）里执行；这里只是隧道：把一个人的按键原样写进终端、把输出原样推给观看的人。
// - 同一时刻只有一个控制者；其他人只能「观看」（只读，看实时输出）。观看、控制都要先申请，只有共享者能批准、拒绝或忽略；
//   控制者只能自己「交还控制」，不能把控制权转给别人。共享者随时可以「收回控制」，自己接着用。
// - 共享者必须把这个终端一直显示在最前面（终端面板打开、该标签在前台、页面可见），心跳超时或切走时远程输入立即暂停，
//   防止共享者看不到的情况下被人执行命令；回到前台自动恢复。
// - 控制期间终端加锁（terminal-sessions.setLock）：共享者本机键盘、智能体都写不进去，只有隧道能写；收回控制即解锁。
//
// 参与者标识 pid：同一服务上的账号为 u:<租户>:<账号>；内网直连共享里其他电脑上的成员为 p:<节点>:<账号>。
// 本模块不关心传输方式：本机账号走 /api/shared-terminal，其他电脑经 /api/lan-peer/:shareId/terminal/* 转到这里。
const crypto = require('crypto');
const terminals = require('./terminal-sessions');

const FOCUS_TTL_MS = Math.max(1000, Number(process.env.SHARED_TERMINAL_FOCUS_TTL_MS) || 4500);
const REQUEST_TTL_MS = 3 * 60 * 1000;
const MAX_REQUESTS = 50;
const MAX_VIEWERS = 50;
const MAX_INPUT_CHARS = 64 * 1024;

const states = new Map(); // shareId → state

const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, status: statusCode, code });
const now = () => Date.now();
const cleanName = value => String(value || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
const localPid = (tenantId, username) => `u:${tenantId || 'default'}:${username}`;
const lanPid = (peerId, username) => `p:${peerId}:${username}`;

function stateOf(shareId) {
    const state = states.get(String(shareId || ''));
    if (state) sweep(state);
    return state || null;
}
function requireState(shareId) {
    const state = stateOf(shareId);
    if (!state) throw fail(404, 'SHARED_TERMINAL_NONE', '共享者当前没有共享终端');
    return state;
}
function requireOwner(shareId, ownerKey) {
    const state = requireState(shareId);
    if (state.ownerKey !== ownerKey) throw fail(403, 'SHARED_TERMINAL_NOT_OWNER', '只有共享者可以管理共享终端');
    return state;
}

function sweep(state) {
    const t = now();
    let changed = false;
    for (const [id, request] of state.requests) {
        if (t - request.at > REQUEST_TTL_MS) { state.requests.delete(id); changed = true; }
    }
    if (changed) state.version += 1;
}

const focused = state => state.focused && now() - state.focusAt < FOCUS_TTL_MS;
const roleOf = (state, pid) => (state.controller?.pid === pid ? 'controller' : state.viewers.has(pid) ? 'viewer' : 'none');

function terminalInfo(state) {
    try {
        const view = terminals.view(state.ownerKey, state.terminalId);
        return { title: view.title, shellLabel: view.shellLabel, cols: view.cols, rows: view.rows, exited: view.exited, pty: view.pty };
    } catch (_error) {
        return null;
    }
}

/** 给参与者看的状态（只含自己的申请；不含其他人的标识） */
function participantView(state, pid) {
    if (!state) return { shared: false };
    const role = roleOf(state, pid);
    const mine = [...state.requests.values()].filter(request => request.pid === pid).map(request => request.kind);
    return {
        shared: true,
        shareId: state.shareId,
        owner: state.ownerName,
        terminal: terminalInfo(state),
        controller: state.controller ? { name: state.controller.name, self: state.controller.pid === pid } : null,
        viewers: [...state.viewers.values()].map(viewer => viewer.name),
        role,
        requested: { watch: mine.includes('watch'), control: mine.includes('control') },
        ownerFocused: focused(state),
        paused: role === 'controller' && !focused(state)
    };
}

/** 给共享者自己看的状态（含所有申请，用于同意 / 拒绝） */
function ownerView(state) {
    if (!state) return { shared: false };
    return {
        shared: true,
        shareId: state.shareId,
        terminalId: state.terminalId,
        terminal: terminalInfo(state),
        controller: state.controller ? { pid: state.controller.pid, name: state.controller.name, since: state.controller.since } : null,
        viewers: [...state.viewers.values()].map(viewer => ({ pid: viewer.pid, name: viewer.name, since: viewer.since, controlling: state.controller?.pid === viewer.pid })),
        requests: [...state.requests.values()].sort((a, b) => a.at - b.at).map(request => ({ id: request.id, pid: request.pid, name: request.name, kind: request.kind, at: request.at })),
        focused: focused(state),
        version: state.version
    };
}

function broadcast(state) {
    state.version += 1;
    for (const sub of state.subs) {
        try { sub.send({ type: 'state', state: participantView(state, sub.pid) }); } catch (_error) { /* 连接已断 */ }
    }
}
function endSubs(state, pid, event) {
    for (const sub of [...state.subs]) {
        if (pid && sub.pid !== pid) continue;
        state.subs.delete(sub);
        try { sub.send(event); } catch (_error) { /* 连接已断 */ }
        try { sub.close(); } catch (_error) { /* 已关闭 */ }
    }
}

function lock(state) {
    try { terminals.setLock(state.ownerKey, state.terminalId, state.controller ? { name: state.controller.name } : null); } catch (_error) { /* 终端已关闭 */ }
}

// ── 共享者 ──

/** 共享（或改为共享另一个）终端标签。智能体命令标签不能共享。 */
function ownerOpen({ shareId, ownerKey, ownerName, terminalId }) {
    const id = String(shareId || '');
    if (!id || !ownerKey) throw fail(400, 'SHARED_TERMINAL_INVALID', '参数无效');
    let view;
    try { view = terminals.view(ownerKey, terminalId); } catch (_error) { throw fail(404, 'SHARED_TERMINAL_NOT_FOUND', '终端不存在或已关闭'); }
    if (view.command) throw fail(400, 'SHARED_TERMINAL_COMMAND', '智能体执行命令的标签不能共享，请共享你自己新建的终端');
    if (view.exited) throw fail(409, 'SHARED_TERMINAL_EXITED', '终端已退出');
    const existing = states.get(id);
    if (existing && existing.ownerKey !== ownerKey) throw fail(409, 'SHARED_TERMINAL_BUSY', `${existing.ownerName} 正在共享终端，等对方停止共享后你再共享`);
    if (existing && existing.terminalId === String(terminalId)) return ownerView(existing);
    if (existing) ownerClose({ shareId: id, ownerKey, reason: 'switched' });
    // 一个终端同时只共享到一个对话
    for (const other of states.values()) {
        if (other.ownerKey === ownerKey && other.terminalId === String(terminalId)) ownerClose({ shareId: other.shareId, ownerKey, reason: 'switched' });
    }
    const state = {
        shareId: id, ownerKey, ownerName: cleanName(ownerName) || '共享者', terminalId: String(terminalId),
        controller: null, viewers: new Map(), requests: new Map(), subs: new Set(),
        focused: true, focusAt: now(), version: 1, detach: null
    };
    // 终端退出 / 被关闭：结束共享
    state.detach = terminals.attach(ownerKey, state.terminalId, event => {
        if (event.type === 'exit') setImmediate(() => { if (states.get(id) === state) ownerClose({ shareId: id, ownerKey, reason: 'exited' }); });
    });
    states.set(id, state);
    hookShareEvents();
    return ownerView(state);
}

function ownerClose({ shareId, ownerKey, reason = 'closed' }) {
    const state = states.get(String(shareId || ''));
    if (!state) return { shared: false };
    if (ownerKey && state.ownerKey !== ownerKey) throw fail(403, 'SHARED_TERMINAL_NOT_OWNER', '只有共享者可以停止共享终端');
    states.delete(state.shareId);
    clearTimeout(state.focusTimer);
    state.controller = null;
    lock(state);
    try { state.detach?.(); } catch (_error) { /* 已关闭 */ }
    endSubs(state, '', { type: 'ended', reason });
    return { shared: false };
}

/** 共享者页面心跳：报告终端是否在最前面，返回最新状态（含待处理申请） */
function ownerHeartbeat({ shareId, ownerKey, focused: isFocused }) {
    const state = requireOwner(shareId, ownerKey);
    const before = focused(state);
    state.focused = Boolean(isFocused);
    state.focusAt = now();
    if (before !== focused(state)) broadcast(state);
    // 共享者页面关掉 / 卡住 / 被系统挂起时心跳会断：超时那一刻主动通知控制者「已暂停」，不用等对方按键才发现
    clearTimeout(state.focusTimer);
    if (focused(state)) {
        state.focusTimer = setTimeout(() => { if (states.get(state.shareId) === state && !focused(state)) broadcast(state); }, FOCUS_TTL_MS + 50);
        state.focusTimer.unref?.();
    }
    return ownerView(state);
}

function ownerDecide({ shareId, ownerKey, requestId, action }) {
    const state = requireOwner(shareId, ownerKey);
    const request = state.requests.get(String(requestId || ''));
    if (!request) throw fail(404, 'SHARED_TERMINAL_REQUEST_GONE', '申请已撤回或已过期');
    state.requests.delete(request.id);
    if (action !== 'allow') {
        for (const sub of state.subs) if (sub.pid === request.pid) { try { sub.send({ type: 'denied', kind: request.kind }); } catch (_error) { /* 已断开 */ } }
        broadcast(state);
        return ownerView(state);
    }
    if (!state.viewers.has(request.pid) && state.viewers.size >= MAX_VIEWERS) throw fail(409, 'SHARED_TERMINAL_FULL', `观看人数已达上限（${MAX_VIEWERS}）`);
    const entry = state.viewers.get(request.pid) || { pid: request.pid, name: request.name, since: now() };
    state.viewers.set(request.pid, entry);
    if (request.kind === 'control') {
        // 同一时刻只有一个控制者：原控制者降为观看
        state.controller = { pid: request.pid, name: request.name, since: now() };
        for (const [id, other] of state.requests) if (other.pid === request.pid) state.requests.delete(id);
        lock(state);
    }
    broadcast(state);
    return ownerView(state);
}

/** 共享者收回控制（控制者降为观看），自己接着用 */
function ownerRevoke({ shareId, ownerKey }) {
    const state = requireOwner(shareId, ownerKey);
    if (state.controller) {
        state.controller = null;
        lock(state);
        broadcast(state);
    }
    return ownerView(state);
}

/** 共享者把某人移出观看（若正在控制也一并收回） */
function ownerKick({ shareId, ownerKey, pid }) {
    const state = requireOwner(shareId, ownerKey);
    const target = String(pid || '');
    if (state.controller?.pid === target) { state.controller = null; lock(state); }
    state.viewers.delete(target);
    for (const [id, request] of state.requests) if (request.pid === target) state.requests.delete(id);
    endSubs(state, target, { type: 'ended', reason: 'kicked' });
    broadcast(state);
    return ownerView(state);
}

/** 这个共享对话当前在本服务上共享终端的人（没有则 null） */
function sharerOf(shareId) {
    const state = stateOf(shareId);
    return state ? { ownerKey: state.ownerKey, ownerName: state.ownerName } : null;
}

function ownerState({ shareId, ownerKey }) {
    const state = stateOf(shareId);
    if (!state || state.ownerKey !== ownerKey) return { shared: false };
    return ownerView(state);
}

// ── 参与者（共享对话里的其他成员）──

function participantState({ shareId, who }) {
    return participantView(stateOf(shareId), who.pid);
}

/** 申请观看 / 控制：交给共享者处理（同意、拒绝或忽略），同一人同一种申请只保留一条 */
function request({ shareId, who, kind }) {
    const state = requireState(shareId);
    const type = kind === 'control' ? 'control' : 'watch';
    if (type === 'watch' && state.viewers.has(who.pid)) return participantView(state, who.pid);
    if (type === 'control' && state.controller?.pid === who.pid) return participantView(state, who.pid);
    for (const [id, existing] of state.requests) if (existing.pid === who.pid && existing.kind === type) state.requests.delete(id);
    if (state.requests.size >= MAX_REQUESTS) throw fail(429, 'SHARED_TERMINAL_BUSY', '待处理的申请太多，请稍后再试');
    const id = crypto.randomBytes(8).toString('hex');
    state.requests.set(id, { id, pid: who.pid, name: cleanName(who.name) || who.pid, kind: type, at: now() });
    broadcast(state);
    return participantView(state, who.pid);
}

function cancelRequest({ shareId, who, kind }) {
    const state = requireState(shareId);
    for (const [id, existing] of state.requests) if (existing.pid === who.pid && (!kind || existing.kind === kind)) state.requests.delete(id);
    broadcast(state);
    return participantView(state, who.pid);
}

/** 控制者交还控制（变回观看）；不能转给别人 */
function release({ shareId, who }) {
    const state = requireState(shareId);
    if (state.controller?.pid === who.pid) {
        state.controller = null;
        lock(state);
        broadcast(state);
    }
    return participantView(state, who.pid);
}

/** 不再观看（若在控制一并交还） */
function leave({ shareId, who }) {
    const state = stateOf(shareId);
    if (!state) return { shared: false };
    if (state.controller?.pid === who.pid) { state.controller = null; lock(state); }
    state.viewers.delete(who.pid);
    for (const [id, existing] of state.requests) if (existing.pid === who.pid) state.requests.delete(id);
    endSubs(state, who.pid, { type: 'ended', reason: 'left' });
    broadcast(state);
    return participantView(state, who.pid);
}

/** 控制者的按键（含快捷键、粘贴、控制序列）原样写入终端 */
function input({ shareId, who, data }) {
    const state = requireState(shareId);
    if (state.controller?.pid !== who.pid) throw fail(403, 'SHARED_TERMINAL_NOT_CONTROLLER', '你当前没有控制权（可能已被共享者收回）');
    if (!focused(state)) throw fail(423, 'SHARED_TERMINAL_PAUSED', '共享者的终端不在最前面，远程控制已暂停，等对方切回终端后自动恢复');
    const text = String(data ?? '').slice(0, MAX_INPUT_CHARS);
    if (!text) return { ok: true };
    terminals.write(state.ownerKey, state.terminalId, text, { tunnel: true });
    return { ok: true };
}

/**
 * 订阅终端输出（观看者 / 控制者）：先回放缓冲区（snapshot），再推实时输出、尺寸变化与状态。
 * send(event) 写给对方；close() 结束连接。返回取消订阅函数。
 */
/** 开流前校验（失败时还能返回 JSON 错误码，而不是 200 的流） */
function assertViewer({ shareId, who }) {
    const state = requireState(shareId);
    if (roleOf(state, who.pid) === 'none') throw fail(403, 'SHARED_TERMINAL_NOT_VIEWER', '请先申请观看，共享者同意后才能看到终端');
}
function subscribe({ shareId, who, send, close }) {
    assertViewer({ shareId, who });
    const state = requireState(shareId);
    const sub = { pid: who.pid, send, close };
    state.subs.add(sub);
    let detach = () => {};
    try {
        detach = terminals.attach(state.ownerKey, state.terminalId, event => {
            if (event.type === 'snapshot') send({ type: 'snapshot', session: { cols: event.session.cols, rows: event.session.rows, title: event.session.title, shellLabel: event.session.shellLabel, pty: event.session.pty }, data: event.data });
            else if (event.type === 'data' || event.type === 'resize' || event.type === 'exit') send(event);
        });
    } catch (error) {
        state.subs.delete(sub);
        throw fail(404, 'SHARED_TERMINAL_NOT_FOUND', error.message || '终端不存在或已关闭');
    }
    send({ type: 'state', state: participantView(state, who.pid) });
    return () => {
        state.subs.delete(sub);
        detach();
    };
}

/**
 * 共享对话停止（username 为空）或某个成员被移出：结束共享 / 踢出该成员。
 * username：本服务账号，或内网成员 lan:<节点>[:<账号>]
 */
function onRevoked({ shareId, username = '' } = {}) {
    const state = stateOf(shareId);
    if (!state) return;
    if (!username) { ownerClose({ shareId, reason: 'share-closed' }); return; }
    const name = String(username);
    const parts = name.split(':');
    const matches = pid => (name.startsWith('lan:')
        ? pid.startsWith(`p:${parts[1]}:`) && (!parts[2] || pid === `p:${parts[1]}:${parts.slice(2).join(':')}`)
        : pid.startsWith('u:') && pid.split(':').slice(2).join(':') === name);
    const pids = new Set([...state.viewers.keys(), ...[...state.requests.values()].map(r => r.pid), state.controller?.pid].filter(Boolean));
    for (const pid of pids) if (matches(pid)) ownerKick({ shareId, ownerKey: state.ownerKey, pid });
}
let hooked = false;
function hookShareEvents() {
    if (hooked) return;
    hooked = true;
    try { require('./shared-conversations').shareEvents.on('revoked', event => { try { onRevoked(event); } catch (_error) { /* 忽略 */ } }); } catch (_error) { hooked = false; }
}
const onShareClosed = shareId => onRevoked({ shareId });

module.exports = {
    localPid, lanPid, FOCUS_TTL_MS,
    ownerOpen, ownerClose, ownerHeartbeat, ownerDecide, ownerRevoke, ownerKick, ownerState, sharerOf,
    participantState, request, cancelRequest, release, leave, input, subscribe, assertViewer,
    onShareClosed, onRevoked, hookShareEvents,
    _states: states
};
