const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-recordings-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
const express = require('../backend/node_modules/express');
const adpcm = require('../backend/models/device-adpcm');
const recordings = require('../backend/models/device-recordings');
const chats = require('../backend/models/ai-chat-repository');
const { runWithTenant, getDataDir } = require('../backend/models/tenant-context');
const { createDeviceRouter, createPlayRouter } = require('../backend/routes/device-recordings');

const RATE = 16000;
const servers = [];
test.after(async () => {
    servers.forEach(server => server.close());
    await require('../backend/models/control-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true });
});

const people = {
    dck_bob: { device: { id: 'dev-1', kind: '' }, user: { username: 'bob', role: 'user', tenantId: 'team-b' } },
    dck_eve: { device: { id: 'dev-2', kind: '' }, user: { username: 'eve', role: 'user', tenantId: 'team-b' } }
};
async function listen() {
    const app = express();
    app.use('/api/device/recording', createDeviceRouter({ keys: { authenticate: async key => people[key] || null } }));
    app.use('/api/device-recordings', (req, _res, next) => {
        const username = req.headers['x-user'];
        if (username) req.user = { username };
        runWithTenant('team-b', next);
    }, createPlayRouter());
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    return `http://127.0.0.1:${server.address().port}`;
}

/** 有起伏的声音（会被当成说话）；quiet 秒之后安静 0.4 秒。 */
function sound(seconds, quietAt = -1) {
    const pcm = Buffer.alloc(Math.round(seconds * RATE) * 2);
    for (let i = 0; i < pcm.length / 2; i++) {
        const t = i / RATE;
        const quiet = quietAt >= 0 && t >= quietAt && t < quietAt + 0.4;
        pcm.writeInt16LE(quiet ? 0 : Math.round(Math.sin(i / 10) * (t % 1 < 0.6 ? 8000 : 60)), i * 2);
    }
    return pcm;
}
/** 和设备一样切成 1 秒的小段，每段带编码器状态。 */
function blocks(pcm) {
    const state = adpcm.createState();
    const out = [];
    for (let at = 0; at < pcm.length / 2; at += RATE) {
        const head = Buffer.alloc(4);
        head.writeInt16LE(state.value, 0);
        head[2] = state.index;
        out.push({ at, body: Buffer.concat([head, adpcm.encode(state, pcm.subarray(at * 2, (at + RATE) * 2))]) });
    }
    return out;
}
const send = (base, id, { at, body }, key = 'dck_bob') => fetch(`${base}/api/device/recording?id=${id}&at=${at}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'audio/x-ima-adpcm' }, body });
const stored = id => fs.readFileSync(path.join(getDataDir('team-b'), 'device-recordings', `${id}.pcm`));
const meta = id => JSON.parse(fs.readFileSync(path.join(getDataDir('team-b'), 'device-recordings', `${id}.json`)));

test('blocks are stored in order, resent blocks are not doubled and lost ones become silence', async () => {
    const base = await listen();
    const id = 'a1'.repeat(8);
    const pcm = sound(4);
    const parts = blocks(pcm);
    assert.equal((await send(base, id, parts[0], 'dck_nobody')).status, 401);
    assert.equal((await send(base, 'nope', parts[0])).status, 400);
    assert.equal((await send(base, id, { at: '-1', body: parts[0].body })).status, 400);
    assert.equal((await send(base, id, { at: 0, body: Buffer.from([0, 0, 200, 0, 1]) })).status, 400);
    assert.equal((await send(base, id, parts[0])).status, 200);
    assert.equal((await send(base, id, parts[0])).status, 200, 'resending is fine');
    assert.equal((await send(base, id, parts[1])).status, 200);
    assert.equal((await send(base, id, parts[2], 'dck_eve')).status, 404, 'another device cannot write into it');
    assert.equal((await send(base, id, parts[3])).status, 200, 'the third second got lost');
    const got = stored(id);
    assert.equal(got.length, pcm.length);
    const whole = adpcm.decode(adpcm.createState(), adpcm.encode(adpcm.createState(), pcm));
    assert.ok(got.subarray(0, 2 * RATE * 2).equals(whole.subarray(0, 2 * RATE * 2)), 'continuous across blocks');
    assert.ok(got.subarray(3 * RATE * 2).equals(whole.subarray(3 * RATE * 2)), 'picks up again after a gap');
    assert.ok(got.subarray(2 * RATE * 2, 3 * RATE * 2).every(value => value === 0));
    assert.deepEqual(meta(id).gaps, [[2 * RATE, RATE]]);
    assert.equal((await send(base, id, { at: recordings.MAX_SAMPLES, body: parts[0].body })).status, 413);
});

test('a finished recording becomes a conversation with player, summary and text', async () => {
    const base = await listen();
    const id = 'b2'.repeat(8);
    for (const part of blocks(sound(100, 75))) assert.equal((await send(base, id, part)).status, 200);
    const alerts = [];
    let prompt;
    let calls = 0;
    const deps = {
        transcribe: async wav => { calls++; return wav.length > 60 * RATE * 2 ? '我们周五发布 <audio src="/x">' : '小王负责测试'; },
        getClient: async () => ({ generateText: async options => { prompt = options; return { text: '```json\n{"title":"发布安排","summary":"周五发布，小王负责测试。","points":["周五发布"],"todos":["小王：测试"]}\n```' }; } }),
        alerts: { add: async alert => { alerts.push(alert); return 1; } }
    };
    await runWithTenant('team-b', () => recordings.finish({ id, deviceId: 'dev-1', samples: 102 * RATE }, deps));
    for (let i = 0; i < 200 && !alerts.length; i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(calls, 2, 'cut into two segments');
    assert.ok(!prompt.tools, 'the summary never gets tools');
    assert.match(prompt.messages[0].content, /\[00:00\] 我们周五发布/);
    assert.equal(alerts[0].title, '录音总结好了：发布安排');
    assert.equal(alerts[0].body, '周五发布，小王负责测试。');
    assert.equal(alerts[0].deviceId, 'dev-1');

    const rec = meta(id);
    assert.equal(rec.status, 'done');
    const messages = await runWithTenant('team-b', () => chats.listMessages(rec.sessionId, { owner: 'bob' }));
    const [question, answer] = messages.items || messages;
    assert.match(question.content, /^录音 \d+月\d+日 \d\d:\d\d，1 分 40 秒$/);
    assert.ok(answer.content.startsWith(`<audio controls src="/api/device-recordings/${id}"></audio>`));
    assert.match(answer.content, /01:40 起缺了 2 秒/);
    assert.match(answer.content, /\*\*总结\*\*：周五发布，小王负责测试。/);
    assert.match(answer.content, /### 待办\n- 小王：测试/);
    assert.match(answer.content, /\*\*01:1[45]\*\* 小王负责测试/, 'cut in the pause');
    assert.equal(answer.content.match(/<audio/g).length, 1, 'recognized text cannot add tags');

    const play = (user, headers = {}) => fetch(`${base}/api/device-recordings/${id}`, { headers: { ...(user ? { 'x-user': user } : {}), ...headers } });
    const whole = await play('bob');
    assert.equal(whole.status, 200);
    assert.match(whole.headers.get('content-type'), /^audio\/(mp4|wav)/);
    assert.ok((await whole.arrayBuffer()).byteLength > 1000);
    assert.equal((await play('bob', { Range: 'bytes=0-99' })).status, 206, 'the player can seek');
    assert.equal((await play('eve')).status, 404);
    assert.equal((await play('')).status, 404);
    assert.equal((await fetch(`${base}/api/device-recordings/..%2F..%2Fx`, { headers: { 'x-user': 'bob' } })).status, 404);
    const dir = path.join(getDataDir('team-b'), 'device-recordings');
    assert.ok(!fs.existsSync(path.join(dir, `${id}.pcm`)));
    assert.equal((await send(base, id, blocks(sound(1))[0])).status, 409, 'closed');

    await runWithTenant('team-b', async () => {
        await recordings.sweep();
        assert.ok(await recordings.playable({ id, username: 'bob' }), 'kept while the conversation exists');
        await chats.deleteSession(rec.sessionId, { owner: 'bob' });
        await recordings.sweep();
        assert.equal(await recordings.playable({ id, username: 'bob' }), null);
    });
    assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith(id)), []);
});

test('short, silent and failed recordings end cleanly', async () => {
    const base = await listen();
    const short = 'c3'.repeat(8);
    await send(base, short, blocks(sound(0.5))[0]);
    const done = await fetch(`${base}/api/device/recording/finish?id=${short}&samples=8000`, { method: 'POST', headers: { Authorization: 'Bearer dck_bob' } });
    assert.equal(await done.text(), 'short');
    assert.equal((await fetch(`${base}/api/device/recording/finish?id=${short}`, { method: 'POST', headers: { Authorization: 'Bearer dck_bob' } })).status, 404);

    const finish = async (id, pcm, transcribe) => {
        for (const part of blocks(pcm)) await send(base, id, part);
        const alerts = [];
        await runWithTenant('team-b', () => recordings.finish({ id, deviceId: 'dev-1' }, { transcribe, getClient: async () => { throw new Error('no model'); }, alerts: { add: async alert => { alerts.push(alert); } } }));
        for (let i = 0; i < 200 && !alerts.length; i++) await new Promise(resolve => setTimeout(resolve, 50));
        const messages = await runWithTenant('team-b', () => chats.listMessages(meta(id).sessionId, { owner: 'bob' }));
        return (messages.items || messages).at(-1).content;
    };
    let asked = 0;
    assert.match(await finish('d4'.repeat(8), Buffer.alloc(3 * RATE * 2), async () => { asked++; return 'x'; }), /没有听到说话的声音/);
    assert.equal(asked, 0, 'silence is not sent anywhere');
    assert.match(await finish('e5'.repeat(8), sound(3), async () => { throw new Error('down'); }), /00:00\*\* （这一段没有识别出来）/);
    assert.match(await finish('f6'.repeat(8), sound(3), async () => '你好'), /总结没有写成[\s\S]*你好/);
});

test('after a restart unfinished work continues', async () => {
    const id = '0a'.repeat(8);
    const base = await listen();
    for (const part of blocks(Buffer.alloc(2 * RATE * 2))) await send(base, id, part);
    const file = path.join(getDataDir('team-b'), 'device-recordings', `${id}.json`);
    fs.writeFileSync(file, JSON.stringify({ ...meta(id), status: 'processing', samples: 2 * RATE }));
    await recordings.resume();
    assert.equal(meta(id).status, 'done');
});
