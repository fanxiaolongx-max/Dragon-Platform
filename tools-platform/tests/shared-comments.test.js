// 共享对话评论：成员各自的本地副本消息 id 不同，评论按消息指纹挂载，所有成员看到同一份；前后端指纹算法一致。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const sandbox = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'dragon-claw-shared-comments-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');
const express = require('../backend/node_modules/express');
const auth = require('../backend/middleware/auth');
const { tenantMiddleware, runWithTenant } = require('../backend/models/tenant-context');
const authSessions = require('../backend/models/auth-sessions-repository');
const authUsers = require('../backend/models/auth-users-repository');
const chat = require('../backend/models/ai-chat-repository');
const shared = require('../backend/models/shared-conversations');
const comments = require('../backend/models/shared-comments');
const pool = require('../backend/models/tenant-sqlite-pool');
const appDb = require('../backend/models/app-db');
const platformDb = require('../backend/models/platform-db');
const controlDb = require('../backend/models/control-db');

test.after(async () => {
    shared._resetCache();
    await pool.closeAll();
    await appDb.closeDatabase();
    await platformDb.closeDatabase();
    await controlDb.closeDatabase();
    // 后台计时器可能还在往沙箱里写：多试几次，清不掉也不影响结果
    try { fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* 临时目录由系统清理 */ }
});

test('frontend and backend compute the same message fingerprint, ignoring relinked file paths', () => {
    const source = fs.readFileSync(path.join(__dirname, '../frontend/js/home/shared-conversations.js'), 'utf8');
    const begin = source.indexOf('    function normalizeForAnchor(text) {');
    const end = source.indexOf('    const cmtThread', begin);
    const context = {};
    vm.runInNewContext(`${source.slice(begin, end)}\nthis.fingerprint = fingerprint;`, context);
    const samples = [['user', '看看这个文件 [spec.md](</Users/a/uploads/spec.md>) 继续'], ['model', '## 结论\n\n- set interfaces xe-0/0/1 unit 0\n- `vrrp-group 1`'], ['user', '继续']];
    for (const [role, text] of samples) assert.equal(context.fingerprint(role, text), comments.fingerprint(role, text));
    // 接收方的附件被复制到自己的目录：链接目标不同，指纹不变
    assert.equal(comments.fingerprint('user', '看 [a.md](</Users/alice/x/a.md>)'), comments.fingerprint('user', '看 [a.md](</Users/bob/shared-1/a.md>)'));
    // 相同内容按出现顺序编号
    const anchors = comments.anchorsFor([{ id: '1', role: 'user', content: '继续' }, { id: '2', role: 'model', content: '好' }, { id: '3', role: 'user', content: '继续' }]);
    assert.notEqual(anchors[0].anchor, anchors[2].anchor);
    assert.match(anchors[2].anchor, /\.2$/);
});

test('members comment on a shared message and on selected text; everyone sees the same comments', async t => {
    const app = express();
    app.use(express.json());
    app.use('/api', auth.checkAuth, tenantMiddleware);
    const serverSource = fs.readFileSync(path.join(__dirname, '../backend/server.js'), 'utf8');
    const begin = serverSource.indexOf("app.use('/api', (req, res, next) => {");
    const end = serverSource.indexOf('\n});', begin) + 4;
    vm.runInNewContext(serverSource.slice(begin, end), { app, requireAdmin: auth.requireAdmin });
    app.use('/api/shared-conversations', require('../backend/routes/shared-conversations'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    await authUsers.ensureReady();
    for (const user of ['alice', 'bob', 'carol']) {
        await authUsers.createUser({ username: user, role: 'user', passwordHash: 'x', tenantId: user, displayName: user.toUpperCase() });
        await authSessions.saveSession(`tok-${user}`, user, 'user', Date.now() + 60000, user);
    }
    const base = `http://127.0.0.1:${server.address().port}/api/shared-conversations`;
    const call = async (user, method, url, body) => {
        const res = await fetch(`${base}${url}`, { method, headers: { Authorization: `Bearer tok-${user}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
        return { status: res.status, body: await res.json() };
    };

    const aliceSession = await runWithTenant('alice', async () => {
        const id = await chat.addMessage({ owner: 'alice', pagePath: '/', role: 'user', content: '帮我梳理 Juniper 接口配置' });
        await chat.addMessage({ sessionId: id, owner: 'alice', pagePath: '/', role: 'model', content: 'set interfaces xe-0/0/1 unit 0 family inet address 10.0.0.1/30' });
        return id;
    });
    const invited = await call('alice', 'POST', `/session/${aliceSession}/invite`, { title: '配置评审', usernames: ['bob'] });
    assert.equal(invited.status, 200);
    const bobSession = (await call('bob', 'POST', `/invites/${invited.body.share.shareId || invited.body.share.id}/respond`, { action: 'accept' })).body.sessionId;
    assert.ok(bobSession);

    // 未加入的人看不到评论
    assert.equal((await call('carol', 'GET', `/session/${aliceSession}/comments`)).status, 404);

    const bobView = await call('bob', 'GET', `/session/${bobSession}/comments`);
    assert.equal(bobView.status, 200);
    assert.equal(bobView.body.anchors.length, 2);
    const answerAnchor = bobView.body.anchors[1].anchor;
    assert.match(answerAnchor, /^m/);

    // Bob 选中 AI 回答里的一段文字评论
    const quoted = await call('bob', 'POST', `/session/${bobSession}/comments`, { anchor: answerAnchor, quote: 'xe-0/0/1', prefix: 'set interfaces ', suffix: ' unit 0', start: 15, body: '这个口是上联吗？' });
    assert.equal(quoted.status, 200);
    assert.equal(quoted.body.comment.mine, true);
    // 伪造作者无效：作者永远是登录账号
    const forged = await call('bob', 'POST', `/session/${bobSession}/comments`, { anchor: answerAnchor, body: '整条回答都对', username: 'alice', author: 'alice' });
    assert.equal(forged.body.comment.author, 'bob');
    assert.equal((await call('bob', 'POST', `/session/${bobSession}/comments`, { anchor: answerAnchor, body: '   ' })).status, 400);
    assert.equal((await call('bob', 'POST', `/session/${bobSession}/comments`, { anchor: 'nope', body: 'x' })).status, 400);

    // Alice 在自己的副本里看到同样的评论，锚点对得上她自己那条消息
    const aliceView = await call('alice', 'GET', `/session/${aliceSession}/comments`);
    assert.deepEqual(aliceView.body.comments.map(item => [item.body, item.name, item.quote]), [['这个口是上联吗？', 'BOB', 'xe-0/0/1'], ['整条回答都对', 'BOB', '']]);
    const aliceMessages = await runWithTenant('alice', () => chat.listMessages(aliceSession, { owner: 'alice' }));
    assert.equal(aliceView.body.anchors.find(item => item.id === String(aliceMessages[1].id)).anchor, answerAnchor);
    // 发起者可以删别人的评论；成员只能删自己的
    const bobComment = aliceView.body.comments[0];
    assert.equal(bobComment.canDelete, true, 'the owner can moderate');
    const aliceOwn = await call('alice', 'POST', `/session/${aliceSession}/comments`, { anchor: aliceView.body.anchors[0].anchor, body: '问题本身' });
    assert.equal((await call('bob', 'DELETE', `/session/${bobSession}/comments/${aliceOwn.body.comment.id}`)).status, 403);
    assert.equal((await call('alice', 'DELETE', `/session/${aliceSession}/comments/${bobComment.id}`)).status, 200);
    assert.deepEqual((await call('bob', 'GET', `/session/${bobSession}/comments`)).body.comments.map(item => item.body), ['整条回答都对', '问题本身']);

    // 在线观看：两人都打开实时连接 → 都看到对方；一人关掉 → 另一人收到更新
    const open = async (user, sessionId) => {
        const controller = new AbortController();
        const res = await fetch(`${base}/session/${sessionId}/live`, { headers: { Authorization: `Bearer tok-${user}` }, signal: controller.signal });
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        const next = async predicate => {
            for (;;) {
                const lines = buffer.split('\n');
                buffer = lines.pop();
                for (const line of lines) { if (!line.trim()) continue; const event = JSON.parse(line); if (predicate(event)) { buffer = lines.slice(lines.indexOf(line) + 1).join('\n') + (buffer ? `\n${buffer}` : ''); return event; } }
                const { value, done } = await reader.read();
                if (done) throw new Error('stream ended');
                buffer += decoder.decode(value, { stream: true });
            }
        };
        return { next, close: () => controller.abort() };
    };
    const aliceLive = await open('alice', aliceSession);
    await aliceLive.next(event => event.type === 'presence' && event.viewers.some(viewer => viewer.username === 'alice'));
    const bobLive = await open('bob', bobSession);
    const both = await bobLive.next(event => event.type === 'presence' && event.viewers.length === 2);
    assert.deepEqual(both.viewers.map(viewer => viewer.name).sort(), ['ALICE', 'BOB']);
    assert.equal(both.askingBy, '');
    await aliceLive.next(event => event.type === 'presence' && event.viewers.length === 2);
    aliceLive.close();
    const alone = await bobLive.next(event => event.type === 'presence' && event.viewers.length === 1);
    assert.equal(alone.viewers[0].username, 'bob');
    bobLive.close();
});
