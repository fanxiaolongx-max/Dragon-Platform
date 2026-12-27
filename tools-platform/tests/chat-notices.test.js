const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-notices-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
const express = require('../backend/node_modules/express');
const notices = require('../backend/models/chat-notices');
const liveRuns = require('../backend/models/chat-live-runs');
const inbox = require('../backend/models/agent-approval-inbox');
const { runWithTenant, DEFAULT_TENANT_ID } = require('../backend/models/tenant-context');

let server, base;
test.before(async () => {
    const app = express();
    app.get('/notices', (req, res) => notices.stream({ ...req, query: req.query, user: { username: req.query.user } }, res, { tenant: String(req.query.tenant || DEFAULT_TENANT_ID) }));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}/notices`;
});
test.after(async () => {
    server.closeAllConnections();
    server.close();
    await require('../backend/models/app-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true });
});

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function connect(query) {
    const controller = new AbortController();
    const res = await fetch(`${base}?${new URLSearchParams(query)}`, { signal: controller.signal });
    const events = [];
    if (res.ok) (async () => {
        let buffer = '';
        for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
            const lines = (buffer + chunk).split('\n');
            buffer = lines.pop();
            events.push(...lines.map(line => JSON.parse(line)));
        }
    })().catch(() => {});
    for (let i = 0; i < 50 && res.ok && !events.length; i++) await wait(10);
    return { status: res.status, events, notices: () => events.filter(event => event.kind), close: () => controller.abort() };
}

const chat = (owner, handler, options = {}) => runWithTenant(DEFAULT_TENANT_ID, () => liveRuns.startDetached({ user: { username: owner }, body: { messages: [{ role: 'user', content: '汇总本周工单\n并写结论' }] } }, handler, options));
const reply = events => async (req, res) => { res.flushHeaders(); events.forEach(event => res.write(`${JSON.stringify(event)}\n`)); res.end(); };

test('finished and failed replies reach only their owner; stopped and device rounds stay quiet', async () => {
    const mine = await connect({ user: 'alice' });
    const other = await connect({ user: 'bob' });
    const otherTeam = await connect({ user: 'alice', tenant: 'team-b' });
    await chat('alice', reply([{ type: 'start', sessionId: 's1' }, { type: 'title', sessionId: 's1', title: '本周工单' }, { type: 'done', sessionId: 's1' }]));
    await chat('alice', reply([{ type: 'start', sessionId: 's2' }, { type: 'error', error: '模型暂时不可用' }]));
    await chat('alice', reply([{ type: 'start', sessionId: 's3' }, { type: 'done', sessionId: 's3' }]), { origin: 'device' });
    await chat('alice', reply([{ type: 'start', sessionId: 's4' }])); // 被停止：没有 done
    await wait(60);
    assert.deepEqual(mine.notices().map(({ kind, sessionId, title, text }) => ({ kind, sessionId, title, text })), [
        { kind: 'done', sessionId: 's1', title: '本周工单', text: '' },
        { kind: 'error', sessionId: 's2', title: '汇总本周工单 并写结论', text: '模型暂时不可用' }
    ]);
    assert.equal(other.notices().length, 0);
    assert.equal(otherTeam.notices().length, 0);
    [mine, other, otherTeam].forEach(item => item.close());
});

test('a pending approval is announced, and one settled at once is not', async () => {
    const mine = await connect({ user: 'alice' });
    await runWithTenant(DEFAULT_TENANT_ID, async () => {
        inbox.add({ id: 'ap1', owner: `${DEFAULT_TENANT_ID}::alice`, chatSessionId: 's1', tool: 'run_command', args: { command: 'npm test' }, settle() {}, expiresInMs: 60000 });
        inbox.add({ id: 'ap2', owner: `${DEFAULT_TENANT_ID}::alice`, chatSessionId: 's1', tool: 'run_command', args: { command: 'ls' }, settle() {}, expiresInMs: 60000 });
        inbox.remove('ap2', 'allow');
        await wait(300);
        inbox.remove('ap1', 'allow');
        await inbox.flushPending();
    });
    assert.deepEqual(mine.notices().map(item => [item.kind, item.sessionId, item.text]), [['approval', 's1', '执行命令：npm test']]);
    mine.close();
});

test('reconnecting replays only what was missed in the same server run', async () => {
    const first = await connect({ user: 'carol' });
    const { boot, id } = first.events[0];
    first.close();
    await wait(30);
    notices.publish({ tenant: DEFAULT_TENANT_ID, owner: 'carol', kind: 'done', sessionId: 'x' });
    const again = await connect({ user: 'carol', boot, since: id });
    const restarted = await connect({ user: 'carol', boot: 'older', since: 0 });
    await wait(30);
    assert.deepEqual(again.notices().map(item => item.sessionId), ['x']);
    assert.equal(restarted.notices().length, 0);
    again.close(); restarted.close();
});

test('connections per account are limited and released on close', async () => {
    const open = [];
    for (let i = 0; i < notices.MAX_WATCHERS; i++) open.push(await connect({ user: 'dave' }));
    assert.equal((await connect({ user: 'dave' })).status, 429);
    assert.equal((await connect({ user: '' })).status, 401);
    open.forEach(item => item.close());
    await wait(60);
    const next = await connect({ user: 'dave' });
    assert.equal(next.status, 200);
    next.close();
});
