// 共享终端隧道：一人控制、观看需批准、只有共享者能批准 / 收回、终端不在最前面时暂停、控制期间本机与智能体写不进去。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-terminal-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.SHARED_TERMINAL_FOCUS_TTL_MS = '1000';

const terminals = require('../backend/models/terminal-sessions');
const st = require('../backend/models/shared-terminal');

const OWNER = 'default::owner';
const alice = { pid: st.localPid('default', 'alice'), name: 'Alice' };
const bob = { pid: st.lanPid('pc_bob', 'bob'), name: 'Bob（10.0.0.2）' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(check, ms = 5000) {
    const start = Date.now();
    while (Date.now() - start < ms) {
        if (check()) return true;
        await sleep(30);
    }
    return false;
}

test.after(() => {
    for (const shareId of [...st._states.keys()]) st.ownerClose({ shareId });
    for (const session of [...terminals._internal.sessions.values()]) terminals.kill(session.owner, session.id);
    fs.rmSync(sandbox, { recursive: true, force: true });
});

test('watch and control need the owner\'s approval; one controller at a time; owner can revoke; locks local input', async () => {
    const session = terminals.create(OWNER, { cwd: sandbox, cols: 90, rows: 24, title: 'T' });
    const opened = st.ownerOpen({ shareId: 's1', ownerKey: OWNER, ownerName: 'Owner', terminalId: session.id });
    assert.equal(opened.shared, true);
    assert.equal(st.participantState({ shareId: 's1', who: alice }).role, 'none');

    // 没批准不能看、不能写
    assert.throws(() => st.subscribe({ shareId: 's1', who: alice, send() {}, close() {} }), err => err.code === 'SHARED_TERMINAL_NOT_VIEWER');
    assert.throws(() => st.input({ shareId: 's1', who: alice, data: 'ls\r' }), err => err.code === 'SHARED_TERMINAL_NOT_CONTROLLER');

    st.request({ shareId: 's1', who: alice, kind: 'watch' });
    st.request({ shareId: 's1', who: bob, kind: 'control' });
    let view = st.ownerState({ shareId: 's1', ownerKey: OWNER });
    assert.deepEqual(view.requests.map(r => [r.name, r.kind]), [['Alice', 'watch'], ['Bob（10.0.0.2）', 'control']]);
    // 非共享者不能批准
    assert.throws(() => st.ownerDecide({ shareId: 's1', ownerKey: 'default::alice', requestId: view.requests[0].id, action: 'allow' }), err => err.code === 'SHARED_TERMINAL_NOT_OWNER');

    st.ownerDecide({ shareId: 's1', ownerKey: OWNER, requestId: view.requests[0].id, action: 'allow' });
    st.ownerDecide({ shareId: 's1', ownerKey: OWNER, requestId: view.requests[1].id, action: 'allow' });
    assert.equal(st.participantState({ shareId: 's1', who: alice }).role, 'viewer');
    assert.equal(st.participantState({ shareId: 's1', who: bob }).role, 'controller');
    assert.equal(st.participantState({ shareId: 's1', who: alice }).controller.name, 'Bob（10.0.0.2）');

    // 观看者收到回放和实时输出
    const seen = [];
    const stop = st.subscribe({ shareId: 's1', who: alice, send: e => seen.push(e), close() {} });
    assert.equal(seen[0].type, 'snapshot');

    // 观看者不能写；控制者可以；本机（共享者自己）被锁
    assert.throws(() => st.input({ shareId: 's1', who: alice, data: 'x' }), err => err.code === 'SHARED_TERMINAL_NOT_CONTROLLER');
    assert.throws(() => terminals.write(OWNER, session.id, 'echo local\r'), err => err.status === 423);
    assert.throws(() => terminals.signal(OWNER, session.id), err => err.status === 423);
    st.ownerHeartbeat({ shareId: 's1', ownerKey: OWNER, focused: true });
    st.input({ shareId: 's1', who: bob, data: 'echo tunnel-$((6*7))\r' });
    assert.ok(await waitFor(() => seen.some(e => e.type === 'data' && /tunnel-42/.test(e.data))), '观看者看到控制者执行的输出');

    // 控制者申请别人接管不行：只有共享者能处理申请；Alice 申请控制 → 共享者批准后 Bob 降为观看
    st.request({ shareId: 's1', who: alice, kind: 'control' });
    view = st.ownerState({ shareId: 's1', ownerKey: OWNER });
    st.ownerDecide({ shareId: 's1', ownerKey: OWNER, requestId: view.requests[0].id, action: 'allow' });
    assert.equal(st.participantState({ shareId: 's1', who: alice }).role, 'controller');
    assert.equal(st.participantState({ shareId: 's1', who: bob }).role, 'viewer');
    assert.throws(() => st.input({ shareId: 's1', who: bob, data: 'x' }), err => err.code === 'SHARED_TERMINAL_NOT_CONTROLLER');

    // 共享者收回控制：解锁，本机能输入，远程不能
    st.ownerRevoke({ shareId: 's1', ownerKey: OWNER });
    assert.equal(st.participantState({ shareId: 's1', who: alice }).role, 'viewer');
    terminals.write(OWNER, session.id, '\r');
    assert.equal(terminals.view(OWNER, session.id).lockedBy, '');
    stop();
});

test('remote input pauses when the owner\'s terminal is not in front, and resumes when it is', async () => {
    const session = terminals.create(OWNER, { cwd: sandbox, title: 'T2' });
    st.ownerOpen({ shareId: 's2', ownerKey: OWNER, ownerName: 'Owner', terminalId: session.id });
    st.request({ shareId: 's2', who: alice, kind: 'control' });
    const [req] = st.ownerState({ shareId: 's2', ownerKey: OWNER }).requests;
    st.ownerDecide({ shareId: 's2', ownerKey: OWNER, requestId: req.id, action: 'allow' });

    st.ownerHeartbeat({ shareId: 's2', ownerKey: OWNER, focused: false });
    assert.equal(st.participantState({ shareId: 's2', who: alice }).paused, true);
    assert.throws(() => st.input({ shareId: 's2', who: alice, data: 'x' }), err => err.code === 'SHARED_TERMINAL_PAUSED');

    st.ownerHeartbeat({ shareId: 's2', ownerKey: OWNER, focused: true });
    st.input({ shareId: 's2', who: alice, data: 'true\r' });
    // 心跳超时（共享者页面关了 / 卡住）也暂停，并主动通知控制者
    const pushed = [];
    const stop = st.subscribe({ shareId: 's2', who: alice, send: e => pushed.push(e), close() {} });
    await sleep(1150);
    assert.equal(pushed.filter(e => e.type === 'state').at(-1).state.paused, true, '超时后推送暂停状态');
    stop();
    assert.throws(() => st.input({ shareId: 's2', who: alice, data: 'x' }), err => err.code === 'SHARED_TERMINAL_PAUSED');
});

test('denied requests notify the requester; agent command tabs cannot be shared; closing the share or terminal ends viewers', async () => {
    const session = terminals.create(OWNER, { cwd: sandbox, title: 'T3' });
    st.ownerOpen({ shareId: 's3', ownerKey: OWNER, ownerName: 'Owner', terminalId: session.id });
    st.request({ shareId: 's3', who: alice, kind: 'watch' });
    let [req] = st.ownerState({ shareId: 's3', ownerKey: OWNER }).requests;
    st.ownerDecide({ shareId: 's3', ownerKey: OWNER, requestId: req.id, action: 'allow' });
    const events = [];
    let closed = false;
    st.subscribe({ shareId: 's3', who: alice, send: e => events.push(e), close: () => { closed = true; } });

    st.request({ shareId: 's3', who: alice, kind: 'control' });
    [req] = st.ownerState({ shareId: 's3', ownerKey: OWNER }).requests;
    st.ownerDecide({ shareId: 's3', ownerKey: OWNER, requestId: req.id, action: 'deny' });
    assert.ok(events.some(e => e.type === 'denied' && e.kind === 'control'));

    const cmd = terminals.createCommand(OWNER, { command: 'sleep 5', cwd: sandbox });
    assert.throws(() => st.ownerOpen({ shareId: 's4', ownerKey: OWNER, ownerName: 'Owner', terminalId: cmd.view.id }), err => err.code === 'SHARED_TERMINAL_COMMAND');
    cmd.kill();

    // 共享对话停止 → 共享终端结束
    st.onRevoked({ shareId: 's3' });
    assert.ok(closed);
    assert.ok(events.some(e => e.type === 'ended'));
    assert.equal(st.participantState({ shareId: 's3', who: alice }).shared, false);

    // 终端退出 → 自动结束
    const s5 = terminals.create(OWNER, { cwd: sandbox, title: 'T5' });
    st.ownerOpen({ shareId: 's5', ownerKey: OWNER, ownerName: 'Owner', terminalId: s5.id });
    terminals.kill(OWNER, s5.id);
    assert.ok(await waitFor(() => !st._states.has('s5'), 2000));
});

test('removing a LAN member kicks that computer out of the shared terminal', () => {
    const session = terminals.create(OWNER, { cwd: sandbox, title: 'T6' });
    st.ownerOpen({ shareId: 's6', ownerKey: OWNER, ownerName: 'Owner', terminalId: session.id });
    st.request({ shareId: 's6', who: bob, kind: 'control' });
    const [req] = st.ownerState({ shareId: 's6', ownerKey: OWNER }).requests;
    st.ownerDecide({ shareId: 's6', ownerKey: OWNER, requestId: req.id, action: 'allow' });
    assert.equal(terminals.view(OWNER, session.id).lockedBy, 'Bob（10.0.0.2）');
    st.onRevoked({ shareId: 's6', username: 'lan:pc_bob' });
    assert.equal(st.participantState({ shareId: 's6', who: bob }).role, 'none');
    assert.equal(terminals.view(OWNER, session.id).lockedBy, '');
});
