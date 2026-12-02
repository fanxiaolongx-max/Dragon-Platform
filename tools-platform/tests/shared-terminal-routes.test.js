// 共享终端隧道的 HTTP 链路：同一服务上的两个账号（共享者 / 成员），以及内网直连共享里另一台电脑经节点接口访问。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dragon-claw-shared-term-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');
process.env.LAN_SHARE = '1';
process.env.LAN_SHARE_ADDRESS = '127.0.0.1';
process.env.LAN_SHARE_HEARTBEAT_MS = '60000';
const express = require('../backend/node_modules/express');
const auth = require('../backend/middleware/auth');
const { tenantMiddleware, runWithTenant } = require('../backend/models/tenant-context');
const authSessions = require('../backend/models/auth-sessions-repository');
const authUsers = require('../backend/models/auth-users-repository');
const chat = require('../backend/models/ai-chat-repository');
const shared = require('../backend/models/shared-conversations');
const lanShare = require('../backend/models/lan-share');
const terminals = require('../backend/models/terminal-sessions');
const sharedTerminal = require('../backend/models/shared-terminal');
const pool = require('../backend/models/tenant-sqlite-pool');
const appDb = require('../backend/models/app-db');
const platformDb = require('../backend/models/platform-db');
const controlDb = require('../backend/models/control-db');
lanShare._setIdentityProbe(async () => ({ cli: false }));

let server;
let base;
test.before(async () => {
    const app = express();
    app.use(express.json());
    const peer = require('../backend/routes/lan-peer');
    app.use('/api/lan-peer', peer.api);
    app.use('/api', auth.checkAuth, tenantMiddleware);
    const serverSource = fs.readFileSync(path.join(__dirname, '../backend/server.js'), 'utf8');
    const begin = serverSource.indexOf("app.use('/api', (req, res, next) => {");
    const end = serverSource.indexOf('\n});', begin) + 4;
    vm.runInNewContext(serverSource.slice(begin, end), { app, requireAdmin: auth.requireAdmin });
    app.use('/api/terminal', require('../backend/routes/terminal'));
    app.use('/api/lan-share', require('../backend/routes/lan-share'));
    app.use('/api/shared-conversations', require('../backend/routes/shared-conversations'));
    app.use('/api/shared-terminal', require('../backend/routes/shared-terminal'));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    process.env.PORT = String(server.address().port);
    base = `http://127.0.0.1:${server.address().port}`;
    await authUsers.ensureReady();
    await authUsers.createUser({ username: 'alice', role: 'admin', passwordHash: 'x', tenantId: 'alice', displayName: '爱丽丝' });
    await authUsers.createUser({ username: 'bob', role: 'user', passwordHash: 'x', tenantId: 'bob', displayName: '鲍勃' });
    await authUsers.createUser({ username: 'carol', role: 'admin', passwordHash: 'x', tenantId: 'carol', displayName: '卡罗尔' });
    for (const [user, role] of [['alice', 'admin'], ['bob', 'user'], ['carol', 'admin']]) await authSessions.saveSession(`tok-${user}`, user, role, Date.now() + 600000, user);
});
test.after(async () => {
    for (const shareId of [...sharedTerminal._states.keys()]) sharedTerminal.ownerClose({ shareId });
    for (const session of [...terminals._internal.sessions.values()]) terminals.kill(session.owner, session.id);
    lanShare.stopAll();
    shared._resetCache();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await pool.closeAll();
    await appDb.closeDatabase();
    await platformDb.closeDatabase();
    await controlDb.closeDatabase();
    try { fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* 系统清理 */ }
});

const call = async (user, method, url, body, headers = {}) => {
    const res = await fetch(`${base}${url}`, { method, headers: { ...(user ? { Authorization: `Bearer tok-${user}` } : {}), 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => ({})) };
};
/** 读 NDJSON 流直到 predicate 命中 */
async function readStream(url, headers, predicate, ms = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    const events = [];
    try {
        const res = await fetch(`${base}${url}`, { headers, signal: controller.signal });
        assert.equal(res.status, 200, `stream status ${res.status}`);
        const decoder = new TextDecoder();
        let buffer = '';
        for await (const chunk of res.body) {
            buffer += decoder.decode(chunk, { stream: true });
            let index;
            while ((index = buffer.indexOf('\n')) >= 0) {
                const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
                if (!line) continue;
                events.push(JSON.parse(line));
                if (predicate(events)) { controller.abort(); return events; }
            }
        }
    } catch (error) {
        if (error.name !== 'AbortError') throw error;
    } finally {
        clearTimeout(timer);
    }
    return events;
}
const outputOf = events => events.filter(e => e.type === 'data' || e.type === 'snapshot').map(e => e.data || '').join('');

async function newShare() {
    const sessionId = await runWithTenant('alice', () => chat.addMessage({ owner: 'alice', pagePath: '/', role: 'user', content: '一起看设备' }));
    return sessionId;
}

test('same-server member asks, owner approves, member drives the owner\'s terminal; owner input is locked until revoked', async () => {
    const aliceSession = await newShare();
    const invited = await call('alice', 'POST', `/api/shared-conversations/session/${aliceSession}/invite`, { title: '设备排障', usernames: ['bob'] });
    assert.equal(invited.status, 200);
    const inbox = await call('bob', 'GET', '/api/shared-conversations/inbox');
    const accepted = await call('bob', 'POST', `/api/shared-conversations/invites/${inbox.body.items[0].shareId}/respond`, { action: 'accept' });
    const bobSession = accepted.body.sessionId;

    // Alice 新建终端并共享到这个对话
    const created = await call('alice', 'POST', '/api/terminal/sessions', { cols: 100, rows: 28, title: 'SSH' });
    const terminalId = created.body.session.id;
    assert.equal((await call('bob', 'POST', `/api/shared-terminal/session/${bobSession}/owner/open`, { terminalId })).status, 404, '成员不能共享别人的终端');
    const opened = await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/open`, { terminalId });
    assert.equal(opened.status, 200);
    assert.equal(opened.body.shared, true);

    // Bob 看得到「共享了终端」，但没批准时看不了也写不了
    let state = await call('bob', 'GET', `/api/shared-terminal/session/${bobSession}/state`);
    assert.deepEqual([state.body.shared, state.body.role, state.body.owner], [true, 'none', '爱丽丝']);
    assert.equal((await call('bob', 'POST', `/api/shared-terminal/session/${bobSession}/input`, { data: 'id\r' })).status, 403);
    assert.equal((await fetch(`${base}/api/shared-terminal/session/${bobSession}/stream`, { headers: { Authorization: 'Bearer tok-bob' } })).status, 403);

    // Bob 申请控制 → Alice 心跳里看到申请并同意
    await call('bob', 'POST', `/api/shared-terminal/session/${bobSession}/request`, { kind: 'control' });
    let owner = await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/heartbeat`, { focused: true });
    assert.deepEqual(owner.body.requests.map(r => [r.name, r.kind]), [['鲍勃', 'control']]);
    owner = await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/decide`, { requestId: owner.body.requests[0].id, action: 'allow' });
    assert.equal(owner.body.controller.name, '鲍勃');
    state = await call('bob', 'GET', `/api/shared-terminal/session/${bobSession}/state`);
    assert.equal(state.body.role, 'controller');

    // Bob 的按键在 Alice 的终端里执行，输出经流回到 Bob
    const streaming = readStream(`/api/shared-terminal/session/${bobSession}/stream`, { Authorization: 'Bearer tok-bob' }, events => /via-tunnel-56/.test(outputOf(events)));
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal((await call('bob', 'POST', `/api/shared-terminal/session/${bobSession}/input`, { data: 'echo via-tunnel-$((7*8))\r' })).status, 200);
    const events = await streaming;
    assert.equal(events[0].type, 'snapshot');
    assert.equal(events[0].session.cols, 100);
    assert.match(outputOf(events), /via-tunnel-56/);

    // Alice 本机被锁；收回控制后解锁，Bob 不能再写
    const locked = await call('alice', 'POST', `/api/terminal/sessions/${terminalId}/input`, { data: 'echo local\r' });
    assert.equal(locked.status, 423);
    assert.match(locked.body.error, /鲍勃/);
    await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/revoke`);
    assert.equal((await call('alice', 'POST', `/api/terminal/sessions/${terminalId}/input`, { data: '\r' })).status, 200);
    assert.equal((await call('bob', 'POST', `/api/shared-terminal/session/${bobSession}/input`, { data: 'x' })).status, 403);

    // 共享者切走终端：重新获得控制的 Bob 输入被暂停
    await call('bob', 'POST', `/api/shared-terminal/session/${bobSession}/request`, { kind: 'control' });
    owner = await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/heartbeat`, { focused: false });
    await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/decide`, { requestId: owner.body.requests[0].id, action: 'allow' });
    const paused = await call('bob', 'POST', `/api/shared-terminal/session/${bobSession}/input`, { data: 'x' });
    assert.deepEqual([paused.status, paused.body.code], [423, 'SHARED_TERMINAL_PAUSED']);

    // Bob 退出共享对话 → 被移出共享终端，Alice 本机解锁
    await call('bob', 'POST', `/api/shared-conversations/session/${bobSession}/leave`);
    owner = await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/heartbeat`, { focused: true });
    assert.equal(owner.body.controller, null);
    assert.equal(terminals.view(require('../backend/models/agent-run-manager').ownerKey({ username: 'alice', role: 'admin' }, 'alice'), terminalId).lockedBy, '');
});

test('a member on another desktop (LAN share) goes through the peer API on the sharer\'s computer', async () => {
    const aliceSession = await newShare();
    const created = await call('alice', 'POST', `/api/lan-share/session/${aliceSession}/link`, { title: '内网设备' });
    const { shareId, token } = lanShare.parseLink(created.body.lan.link);
    const remote = { peerId: 'pc_remote01', key: 'remote-secret-key', username: 'bob', name: '鲍勃（10.0.0.2）', url: 'http://127.0.0.1:1' };
    assert.equal((await call(null, 'POST', `/api/lan-peer/${shareId}/join`, { ...remote, token })).status, 200);
    const peerHeaders = { 'x-lan-peer': remote.peerId, 'x-lan-key': remote.key };

    const terminalId = (await call('alice', 'POST', '/api/terminal/sessions', { title: 'Telnet' })).body.session.id;
    await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/open`, { terminalId });

    // 节点校验：错误密钥拒绝
    assert.equal((await call(null, 'POST', `/api/lan-peer/${shareId}/terminal/state`, { username: 'bob' }, { ...peerHeaders, 'x-lan-key': 'bad' })).status, 403);
    let state = await call(null, 'POST', `/api/lan-peer/${shareId}/terminal/state`, { username: 'bob' }, peerHeaders);
    assert.deepEqual([state.body.shared, state.body.role], [true, 'none']);
    await call(null, 'POST', `/api/lan-peer/${shareId}/terminal/request`, { username: 'bob', kind: 'watch' }, peerHeaders);
    const owner = await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/heartbeat`, { focused: true });
    assert.equal(owner.body.requests[0].name, '鲍勃（10.0.0.2）', '显示远端电脑的名字');
    await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/decide`, { requestId: owner.body.requests[0].id, action: 'allow' });

    // 观看：能收到输出，但不能写
    const streaming = readStream(`/api/lan-peer/${shareId}/terminal/stream?username=bob`, peerHeaders, events => /from-owner-9/.test(outputOf(events)));
    await new Promise(resolve => setTimeout(resolve, 300));
    await call('alice', 'POST', `/api/terminal/sessions/${terminalId}/input`, { data: 'echo from-owner-$((3*3))\r' });
    assert.match(outputOf(await streaming), /from-owner-9/);
    assert.equal((await call(null, 'POST', `/api/lan-peer/${shareId}/terminal/input`, { username: 'bob', data: 'x' }, peerHeaders)).status, 403);

    // 共享者移出这台电脑 → 立即失去观看
    await call('alice', 'POST', `/api/shared-conversations/session/${aliceSession}/remove`, { username: `lan:${remote.peerId}` });
    state = await call(null, 'POST', `/api/lan-peer/${shareId}/terminal/state`, { username: 'bob' }, peerHeaders);
    assert.notEqual(state.body.role, 'viewer');
});

test('any member can share their own terminal; the conversation initiator then asks to watch like everyone else', async () => {
    const aliceSession = await newShare();
    await call('alice', 'POST', `/api/shared-conversations/session/${aliceSession}/invite`, { title: '成员共享终端', usernames: ['carol'] });
    const shareId = (await call('carol', 'GET', '/api/shared-conversations/inbox')).body.items.find(item => item.title === '成员共享终端').shareId;
    const carolSession = (await call('carol', 'POST', `/api/shared-conversations/invites/${shareId}/respond`, { action: 'accept' })).body.sessionId;

    assert.equal((await call('carol', 'GET', `/api/shared-terminal/session/${carolSession}/owner`)).body.owner, true, '成员也能共享');
    const terminalId = (await call('carol', 'POST', '/api/terminal/sessions', { cols: 90, rows: 24, title: 'Carol SSH' })).body.session.id;
    const opened = await call('carol', 'POST', `/api/shared-terminal/session/${carolSession}/owner/open`, { terminalId });
    assert.deepEqual([opened.status, opened.body.shared], [200, true]);
    assert.equal((await call('carol', 'GET', `/api/shared-terminal/session/${carolSession}/state`)).body.isOwner, true, '共享者自己不显示「申请观看」');

    // 发起者 Alice 现在是参与者：看到「卡罗尔 共享了终端」，申请观看后由 Carol 批准
    let state = await call('alice', 'GET', `/api/shared-terminal/session/${aliceSession}/state`);
    assert.deepEqual([state.body.shared, state.body.role, state.body.owner], [true, 'none', '卡罗尔']);
    await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/request`, { kind: 'watch' });
    let owner = await call('carol', 'POST', `/api/shared-terminal/session/${carolSession}/owner/heartbeat`, { focused: true });
    assert.deepEqual(owner.body.requests.map(r => [r.name, r.kind]), [['爱丽丝', 'watch']]);
    await call('carol', 'POST', `/api/shared-terminal/session/${carolSession}/owner/decide`, { requestId: owner.body.requests[0].id, action: 'allow' });
    state = await call('alice', 'GET', `/api/shared-terminal/session/${aliceSession}/state`);
    assert.equal(state.body.role, 'viewer');
    const streaming = readStream(`/api/shared-terminal/session/${aliceSession}/stream`, { Authorization: 'Bearer tok-alice' }, events => /from-carol-12/.test(outputOf(events)));
    await new Promise(resolve => setTimeout(resolve, 300));
    await call('carol', 'POST', `/api/terminal/sessions/${terminalId}/input`, { data: 'echo from-carol-$((3*4))\r' });
    assert.match(outputOf(await streaming), /from-carol-12/);

    // Alice 想共享自己的终端：要等 Carol 停止
    const aliceTerminal = (await call('alice', 'POST', '/api/terminal/sessions', { title: 'Alice' })).body.session.id;
    assert.equal((await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/open`, { terminalId: aliceTerminal })).status, 409);
    await call('carol', 'POST', `/api/shared-terminal/session/${carolSession}/owner/close`);
    assert.equal((await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/open`, { terminalId: aliceTerminal })).status, 200);
    assert.equal((await call('carol', 'GET', `/api/shared-terminal/session/${carolSession}/state`)).body.owner, '爱丽丝');
    await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/close`);
});

test('on a LAN share any desktop that is sharing answers the sharing probe', async () => {
    const aliceSession = await newShare();
    const created = await call('alice', 'POST', `/api/lan-share/session/${aliceSession}/link`, { title: '探测谁在共享' });
    const { shareId, token } = lanShare.parseLink(created.body.lan.link);
    const remote = { peerId: 'pc_probe01', key: 'probe-secret-key', username: 'bob', name: '鲍勃（10.0.0.3）', url: 'http://127.0.0.1:1' };
    assert.equal((await call(null, 'POST', `/api/lan-peer/${shareId}/join`, { ...remote, token })).status, 200);
    const peerHeaders = { 'x-lan-peer': remote.peerId, 'x-lan-key': remote.key };
    assert.equal((await call(null, 'GET', `/api/lan-peer/${shareId}/terminal/sharing`, undefined, { ...peerHeaders, 'x-lan-key': 'bad' })).status, 403);
    assert.deepEqual((await call(null, 'GET', `/api/lan-peer/${shareId}/terminal/sharing`, undefined, peerHeaders)).body, { sharing: false, name: '' });
    const terminalId = (await call('alice', 'POST', '/api/terminal/sessions', { title: 'Probe' })).body.session.id;
    await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/open`, { terminalId });
    assert.deepEqual((await call(null, 'GET', `/api/lan-peer/${shareId}/terminal/sharing`, undefined, peerHeaders)).body, { sharing: true, name: '爱丽丝' });
    // 本机就是共享者时，自己不去问别人
    assert.equal((await call('alice', 'GET', `/api/shared-terminal/session/${aliceSession}/state`)).body.isOwner, true);
    await call('alice', 'POST', `/api/shared-terminal/session/${aliceSession}/owner/close`);
});
