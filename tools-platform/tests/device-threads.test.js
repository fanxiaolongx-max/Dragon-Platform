// 智能眼镜跟踪对话：列表合并、实时进度、排队、权限。协议见 docs/device-voice.md。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'device-threads-')));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
process.env.TOOLS_AGENT_BROWSER = 'off';
const express = require('../backend/node_modules/express');
const voice = require('../backend/models/device-voice');
const alerts = require('../backend/models/device-alerts');
const keys = require('../backend/models/device-keys-repository');
const users = require('../backend/models/auth-users-repository');
const { createThreads, listLines, viewText } = require('../backend/models/device-threads');
const { createVoiceRouter } = require('../backend/routes/device');

const boss = { username: 'boss', isSuper: true }, member = { username: 'member', isSuper: false };
const AG = '11111111-2222-3333-4444-555555555555';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const servers = [];
test.after(async () => {
    servers.forEach(server => server.close());
    require('../backend/models/alert-center-repository').clearPendingAiEnqueues?.();
    await require('../backend/models/alert-ai-analyzer').stop?.();
    await require('../backend/models/app-db').closeDatabase().catch(() => {});
    await require('../backend/models/control-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function world() {
    const w = { runs: new Map(), pages: { s1: [{ role: 'user', content: '旧问题' }, { role: 'model', content: '**旧回答**' }] }, sent: [], queue: [], items: [], busy: false, canSend: true };
    w.live = {
        findBySession: (id, { includeDone }) => { const run = w.runs.get(id); return run && (includeDone || !run.done) ? run : null; },
        isRunning: id => Boolean(w.runs.get(id) && !w.runs.get(id).done),
        runningSessions: () => [...w.runs].filter(([, run]) => !run.done).map(([sessionId, run]) => ({ sessionId, question: run.question, startedAt: run.startedAt }))
    };
    w.chats = {
        listOwnedSessions: async () => [{ id: 's1', title: '👓 旧对话', updatedAt: '2026-12-27 08:00:00' }],
        listMessagesPage: async id => ({ items: w.pages[id] || [] }),
        assertSessionOwner: async (id, owner) => { if (owner !== 'boss') throw Object.assign(new Error('不能访问'), { statusCode: 403 }); return w.pages[id] ? { id } : undefined; }
    };
    w.agents = {
        list: async () => ({ items: [{ id: AG, provider: 'codex', title: '修登录', updatedAt: '2026-12-27T09:00:00Z', busy: true }, { id: AG, provider: 'claudecode', title: '写文档', updatedAt: '2026-12-26T09:00:00Z', busy: false }], providers: [{ id: 'codex', canSend: true }, { id: 'claudecode', canSend: false }] }),
        messages: async (_owner, _provider, _id, options) => { w.options = options; return { items: w.items, busy: w.busy, canSend: w.canSend, queue: w.queue }; },
        send: async (_owner, provider, id, body) => { w.sent.push(['send', provider, id, body.text]); },
        enqueue: async (_owner, provider, id, body) => { w.sent.push(['queue', provider, id, body.text]); }
    };
    w.threads = createThreads({ live: w.live, chats: w.chats, agents: w.agents, holdMs: 300, lookMs: 10 });
    return w;
}

test('the list mixes own and desktop conversations, newest first; only the super admin sees desktop ones', async () => {
    const w = world();
    const { threads, more } = await w.threads.list({ user: boss });
    assert.deepEqual(threads.map(item => [item.id, item.from, item.title, item.busy, item.canSend]), [
        [`codex:${AG}`, 'Codex', '修登录', true, true], ['claw:s1', 'Dragon Claw', '旧对话', false, true], [`claudecode:${AG}`, 'Claude Code', '写文档', false, false]
    ]);
    assert.equal(threads[1].at, Date.UTC(2026, 11, 27, 8), 'own times are UTC');
    assert.equal(more, false);
    assert.deepEqual((await w.threads.list({ user: member })).threads.map(item => item.id), ['claw:s1']);
    await assert.rejects(w.threads.read({ user: member, id: `codex:${AG}` }), { statusCode: 404 });
    await assert.rejects(w.threads.send({ user: member, id: `codex:${AG}`, text: 'x' }), { statusCode: 404 });
    w.runs.set('new', { question: '刚开始的', startedAt: Date.UTC(2026, 11, 28), events: [], done: false });
    assert.deepEqual((await w.threads.list({ user: boss, limit: 1 })), { threads: [{ id: 'claw:new', title: '刚开始的', at: Date.UTC(2026, 11, 28), busy: true, canSend: true, from: 'Dragon Claw' }], more: true });
    w.agents.list = async () => { throw new Error('not connected'); };
    assert.equal((await w.threads.list({ user: boss })).threads.length, 2, 'own conversations still listed');
    for (const id of ['', 'other:x', 'claw:', 'codex:../x']) await assert.rejects(w.threads.read({ user: boss, id }), { statusCode: 404 });
});

test('an own conversation: progress while running without tool details, then the saved answer; a reader waits for a change', async () => {
    const w = world();
    const run = { question: '查一下', startedAt: 1, done: false, events: [{ type: 'delta', delta: '先看看' }, { type: 'tool_start', tool: 'run_command', args: 'cat secret' }] };
    w.runs.set('s1', run);
    const first = await w.threads.read({ user: boss, id: 'claw:s1' });
    assert.deepEqual([first.busy, first.question, first.text, first.doing], [true, '查一下', '先看看', '正在执行第 1 步']);
    assert.ok(!JSON.stringify(first).includes('secret') && !JSON.stringify(first).includes('run_command'));
    const started = Date.now();
    const next = w.threads.read({ user: boss, id: 'claw:s1', rev: first.rev });
    await wait(60);
    run.events.push({ type: 'delta', delta: '找到了' });
    const second = await next;
    assert.deepEqual([second.text, second.doing], ['找到了', '']);
    assert.ok(Date.now() - started < 250, 'answers as soon as it changes');
    assert.equal((await w.threads.read({ user: boss, id: 'claw:s1', rev: second.rev })).rev, second.rev, 'gives up after a while');
    run.done = true;
    w.pages.s1.push({ role: 'user', content: '查一下' }, { role: 'model', content: '# 结果\n**好了**' });
    const last = await w.threads.read({ user: boss, id: 'claw:s1', rev: second.rev });
    assert.deepEqual([last.busy, last.text], [false, '结果\n好了']);
});

test('asking in an own conversation runs in the background; while it is busy one question waits', async () => {
    const w = world();
    const asked = [];
    const chat = ({ text, sessionId, origin, signal }) => new Promise(resolve => {
        assert.equal(signal.aborted, false);
        const run = { question: text, startedAt: 1, events: [], done: false };
        w.runs.set(sessionId, run);
        asked.push([text, sessionId, origin]);
        w.finish = () => { run.done = true; resolve({}); };
    });
    assert.equal(await w.threads.send({ user: boss, id: 'claw:s1', text: '一', chat }), 'sent');
    assert.equal(await w.threads.send({ user: boss, id: 'claw:s1', text: '二', chat }), 'queued');
    assert.equal((await w.threads.read({ user: boss, id: 'claw:s1' })).queued, '二');
    await assert.rejects(w.threads.send({ user: boss, id: 'claw:s1', text: '三', chat }), { statusCode: 409 });
    w.finish();
    for (let i = 0; i < 300 && asked.length < 2; i++) await wait(10);
    assert.deepEqual(asked, [['一', 's1', 'glasses'], ['二', 's1', 'glasses']]);
    await wait(150);
    assert.equal((await w.threads.read({ user: boss, id: 'claw:s1' })).queued, '');
    w.finish();
    await assert.rejects(w.threads.send({ user: boss, id: 'claw:gone', text: 'x', chat }), { statusCode: 404 });
    await assert.rejects(w.threads.send({ user: boss, id: 'claw:s1', text: 'x', chat: async () => { throw new Error('没有额度'); } }), /没有额度/);
});

test('a desktop conversation: latest note while busy, final answer when done; queued while busy, refused when read-only', async () => {
    const w = world();
    const id = `codex:${AG}`;
    w.busy = true;
    w.items = [{ role: 'user', content: '旧' }, { role: 'assistant', content: '旧答' }, { role: 'user', content: '修一下' }, { role: 'assistant', content: '在看代码', channel: 'commentary' }, { role: 'assistant', content: '在跑测试', channel: 'commentary' }];
    let view = await w.threads.read({ user: boss, id });
    assert.deepEqual([view.question, view.text, view.busy], ['修一下', '在跑测试', true]);
    assert.equal(w.options.passive, true, 'never switches the window on the computer');
    assert.equal(await w.threads.send({ user: boss, id, text: '再看下日志' }), 'queued');
    w.busy = false;
    w.items.push({ role: 'assistant', content: '修好了', channel: 'final' }, { role: 'assistant', content: '收尾', channel: 'commentary' });
    view = await w.threads.read({ user: boss, id });
    assert.deepEqual([view.text, view.busy], ['修好了', false]);
    assert.equal(await w.threads.send({ user: boss, id, text: '谢谢' }), 'sent');
    assert.deepEqual(w.sent, [['queue', 'codex', AG, '再看下日志'], ['send', 'codex', AG, '谢谢']]);
    w.queue = [{ status: 'failed', text: 'x', error: '窗口关着' }];
    assert.match((await w.threads.read({ user: boss, id })).problem, /没有发出去：窗口关着/);
    w.items = null;
    w.queue = [];
    assert.match((await w.threads.read({ user: boss, id })).problem, /请在电脑上打开/);
    w.canSend = false;
    await assert.rejects(w.threads.send({ user: boss, id, text: 'x' }), { statusCode: 409 });
});

test('over HTTP: speech goes into the chosen conversation instead of the usual one', async () => {
    const calls = [];
    const threads = {
        list: async ({ user, limit }) => ({ threads: [], more: false, who: user.username, limit }),
        read: async ({ id, rev }) => { if (id === 'claw:x') throw Object.assign(new Error('没有这个对话'), { statusCode: 404 }); return { id, rev }; },
        send: async ({ id, text }) => { calls.push([id, text]); if (id === 'codex:bad') throw Object.assign(new Error('只能看'), { statusCode: 409 }); return 'queued'; }
    };
    const app = express();
    app.use('/api/device', createVoiceRouter({ threads, chat: async () => { calls.push('chat'); return { sessionId: '', reply: '好' }; }, streamTts: async () => 0, status: async () => 'T\t1\tx\n' }));
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/device`;
    await users.createUser({ username: 'boss', role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    const glasses = await keys.createKey({ username: 'boss', kind: 'glasses' });
    const handheld = await keys.createKey({ username: 'boss' });
    const auth = made => ({ authorization: `Bearer ${made.key}` });
    assert.equal((await fetch(`${base}/threads`)).status, 401);
    assert.equal((await fetch(`${base}/alerts`, { headers: auth(handheld) })).status, 403);
    assert.equal(await (await fetch(`${base}/threads?format=text`, { headers: auth(handheld) })).text(), '');
    assert.deepEqual(await (await fetch(`${base}/threads?limit=5`, { headers: auth(glasses) })).json(), { threads: [], more: false, who: 'boss', limit: '5' });
    assert.deepEqual(await (await fetch(`${base}/thread?id=codex:1&rev=ab`, { headers: auth(glasses) })).json(), { id: 'codex:1', rev: 'ab' });
    const missing = await fetch(`${base}/thread?id=claw:x`, { headers: auth(glasses) });
    assert.deepEqual([missing.status, (await missing.json()).error], [404, '没有这个对话']);

    const say = async (made, thread) => voice.parseFrames(Buffer.from(await (await fetch(`${base}/voice-turn`, { method: 'POST', headers: { ...auth(made), 'content-type': 'text/plain', 'x-device-thread': thread }, body: '继续' })).arrayBuffer())).frames.filter(item => item.type !== 'A').map(item => `${item.type}:${item.payload}`);
    assert.deepEqual(await say(glasses, 'codex:1'), ['T:继续', 'S:thinking', 'S:queued', 'D:{"ok":true}']);
    assert.deepEqual((await say(glasses, 'codex:bad')).slice(-2), ['E:只能看', 'D:{"ok":false}']);
    assert.deepEqual(calls, [['codex:1', '继续'], ['codex:bad', '继续']]);
    await say(handheld, 'codex:1');
    assert.deepEqual(calls.at(-1), ['codex:1', '继续']);
    await say(handheld, '');
    assert.equal(calls.at(-1), 'chat', 'no thread: the usual conversation');

    const id = await alerts.add({ username: 'boss', title: '备份完成', body: '都好' });
    const recent = async () => (await (await fetch(`${base}/alerts`, { headers: auth(glasses) })).json()).alerts.map(item => [item.id, item.title, item.body, item.seen]);
    assert.deepEqual(await recent(), [[id, '备份完成', '都好', false]]);
    await fetch(`${base}/status?seen=${id}`, { headers: auth(glasses) });
    assert.deepEqual(await recent(), [[id, '备份完成', '都好', true]]);
});

test('the plain text for AI Passport: short, cut between characters, only the revision when nothing changed', () => {
    const now = Date.UTC(2026, 11, 27, 12);
    assert.equal(listLines({ threads: [{ id: 'codex:1', from: 'Codex', at: now - 5 * 60000, busy: true, title: '修登录' }, { id: 'claw:2', from: 'Dragon Claw', at: now - 50 * 3600000, busy: false, title: '字'.repeat(60) }] }, now),
        `codex:1\tCodex\t5 分钟前\t1\t修登录\nclaw:2\tDragon Claw\t2 天前\t0\t${'字'.repeat(30)}\n`);
    const view = { rev: 'abc', busy: false, canSend: true, question: '问', text: '答', doing: '', queued: '', problem: '' };
    assert.equal(viewText(view), 'V\tabc\nS\t0\t1\t\nQ\t问\nR\n答');
    assert.equal(viewText(view, 'abc'), 'V\tabc\n');
    assert.match(viewText({ ...view, queued: '二' }), /\nS\t1\t1\t在排队/);
    assert.match(viewText({ ...view, problem: '没有发出去' }), /R\n没有发出去\n\n答$/);
    const long = '头' + '中'.repeat(3000) + '尾';
    const done = viewText({ ...view, text: long }), running = viewText({ ...view, busy: true, text: long });
    assert.ok(done.includes('R\n头') && !done.includes('尾') && !done.includes('\uFFFD'));
    assert.ok(running.endsWith('尾') && !running.includes('头') && !running.includes('\uFFFD'));
    assert.ok(Buffer.byteLength(done) < 2400 && Buffer.byteLength(running) < 2400);
});

test('reading a followed conversation aloud sends only sound, shortened; a question on the device keeps its origin', async () => {
    const spoken = [];
    const threads = { read: async ({ id }) => ({ id, question: '问', text: id === 'claw:none' ? '' : '很长的回答', problem: '' }) };
    const app = express();
    app.use('/api/device', createVoiceRouter({ threads, brief: async ({ reply }) => `${reply}的重点。先做第一步。再做第二步。`, streamTts: async ({ text, onPcm }) => { spoken.push(text); onPcm(Buffer.alloc(640)); return 640; }, status: async () => '' }));
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    const { key } = await keys.createKey({ username: 'boss' });
    const read = id => fetch(`http://127.0.0.1:${server.address().port}/api/device/thread-read?id=${id}`, { method: 'POST', headers: { authorization: `Bearer ${key}` } });
    const types = voice.parseFrames(Buffer.from(await (await read('claw:s1')).arrayBuffer())).frames.map(item => item.type);
    assert.ok(types.includes('A') && types.at(-1) === 'D' && !types.includes('T') && !types.includes('R'));
    assert.deepEqual(spoken.join(''), '很长的回答的重点。先做第一步。再做第二步。');
    // 断网后接着念：从断的那一句开始，仍然只有声音；念完了就没有了
    const resume = ms => fetch(`http://127.0.0.1:${server.address().port}/api/device/resume?ms=${ms}`, { method: 'POST', headers: { authorization: `Bearer ${key}` } });
    spoken.length = 0;
    assert.equal((await resume(999999)).status, 404);
    const again = voice.parseFrames(Buffer.from(await (await resume(0)).arrayBuffer())).frames.map(item => item.type);
    assert.ok(again.includes('A') && !again.includes('T') && !again.includes('R'));
    assert.equal(spoken.join(''), '很长的回答的重点。先做第一步。再做第二步。');
    assert.equal((await read('claw:none')).status, 404);

    const w = world();
    let seen;
    await w.threads.send({ user: boss, id: 'claw:s1', text: '一', origin: 'device', chat: async options => { seen = options; } });
    assert.deepEqual([seen.origin, seen.inThread], ['device', true]);
});

test('朗读中断后按位置算出还没念的部分', () => {
    const text = '第一句话说完了。第二句话也说完了。第三句话。';
    assert.equal(voice.restOfSpoken(text, 0, 8000), text);
    assert.equal(voice.restOfSpoken(text, 5000, 8000), '第二句话也说完了。第三句话。');
    assert.equal(voice.restOfSpoken(text, 7900, 8000), '');
    assert.equal(voice.restOfSpoken(text, 4000), '第二句话也说完了。第三句话。');   // 不知道总长时按语速估计
    assert.equal(voice.restOfSpoken('', 100, 0), '');
});

test('Agent 的长回复只念重点，压不出来时念开头', async () => {
    const { briefAgentReply } = require('../backend/models/device-reply-shortener');
    const long = `登录页修好了。${'这里是很长的检查过程。'.repeat(40)}要我发布 1.7.1 吗？`;
    const asked = [];
    const client = text => async () => ({ generateText: async options => { asked.push(options); return { text: JSON.stringify({ text }) }; } });
    // 提问里说“详细”也照样精简
    assert.equal(await briefAgentReply({ question: '详细检查一下', reply: long, getClient: client('登录页修好了。要发布 1.7.1 吗？') }), '登录页修好了。要发布 1.7.1 吗？');
    assert.match(asked[0].systemInstruction, /决定或确认/);
    assert.equal(await briefAgentReply({ reply: '好了。', getClient: client('不该用到') }), '好了。');
    for (const getClient of [async () => null, client('改了 99 个文件'), async () => { throw new Error('x'); }]) {
        const spoken = await briefAgentReply({ reply: long, getClient });
        assert.ok(spoken.startsWith('登录页修好了。') && spoken.endsWith('后面的请看屏幕。') && spoken.length < 180);
    }
});
