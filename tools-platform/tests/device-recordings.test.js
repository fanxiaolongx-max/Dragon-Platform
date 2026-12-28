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
async function listen(play) {
    const app = express();
    app.use(express.json());
    app.use('/api/device/recording', createDeviceRouter({ keys: { authenticate: async key => people[key] || null } }));
    app.use('/api/device-recordings', (req, _res, next) => {
        const username = req.headers['x-user'];
        if (username) req.user = { username };
        runWithTenant('team-b', next);
    }, createPlayRouter(play));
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
    const liveEvents = [];
    let prompt;
    let calls = 0;
    const live = require('../backend/models/chat-live-runs');
    const deps = {
        transcribe: async wav => { calls++; return wav.length > 60 * RATE * 2 ? { text: '我们周五发布 <audio src="/x">', model: 'asr-1' } : { text: '小王负责测试', model: '本机 Whisper' }; },
        getClient: async () => ({ model: 'first', generateText: async options => { prompt = options; return { autoSwitch: { used: true, from: 'x/first', to: 'x/second' }, usage: { promptTokens: 320, outputTokens: 85, totalTokens: 405 }, text: '```json\n{"title":"发布安排","summary":"周五发布，小王负责测试。","points":["周五发布"],"todos":["小王：测试"]}\n```' }; } }),
        live: { startDetached: (req, handler, options) => live.startDetached(req, handler, { ...options, onEvent: event => liveEvents.push(event) }) },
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
    assert.deepEqual(question.events, [{ type: 'recording', id }], 'the page plays it in the question');
    assert.match(answer.content, /使用的模型：语音识别 asr-1、本机 Whisper · 总结 second\n/, 'names the models that really answered');
    assert.equal(answer.model_name, 'second', 'bottom badge uses the summary model');
    assert.equal(answer.input_tokens, 320);
    assert.equal(answer.output_tokens, 85);
    assert.equal(answer.tokens, 405);
    const doneEvent = liveEvents.find(event => event.type === 'done');
    assert.deepEqual(doneEvent?.model, { name: 'second' }, 'live stream done event includes model');
    assert.deepEqual(doneEvent?.usage, { inputTokens: 320, outputTokens: 85 });
    assert.equal(doneEvent?.tokens, 405);
    assert.match(answer.content, /01:40 起缺了 2 秒/);
    assert.match(answer.content, /\*\*总结\*\*：周五发布，小王负责测试。/);
    assert.match(answer.content, /### 待办\n- 小王：测试/);
    assert.match(answer.content, /\*\*01:1[45]\*\* 小王负责测试/, 'cut in the pause');
    assert.ok(!answer.content.includes('<audio'), 'no player in the reply, and recognized text cannot add one');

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

test('people are named in the text and for the summary; without them the recording still works', async () => {
    const base = await listen();
    const run = async (id, whoSpoke, note = '好') => {
        for (const part of blocks(sound(8))) await send(base, id, part);
        const alerts = [];
        let prompt;
        await runWithTenant('team-b', () => recordings.finish({ id, deviceId: 'dev-1' }, {
            whoSpoke, transcribe: async wav => ({ text: wav.length > 5 * RATE * 2 ? '周五发布' : '我来测试' }),
            getClient: async () => ({ generateText: async options => { prompt = options; return { text: JSON.stringify({ title: note, summary: note, points: [], todos: [] }) }; } }),
            alerts: { add: async alert => { alerts.push(alert); } }
        }));
        for (let i = 0; i < 200 && !alerts.length; i++) await new Promise(resolve => setTimeout(resolve, 50));
        const messages = await runWithTenant('team-b', () => chats.listMessages(meta(id).sessionId, { owner: 'bob' }));
        return { text: (messages.items || messages).at(-1).content, prompt };
    };
    let asked;
    const named = await run('17'.repeat(8), async options => { asked = options; return { cuts: [{ start: 0, end: 5.5, name: '我' }, { start: 5.5, end: 8, name: '说话人 1' }], known: ['我'], unknown: 1 }; });
    assert.deepEqual([asked.username, asked.source, asked.total, fs.existsSync(asked.pcm)], ['bob', 'device', 8, false]);
    assert.match(named.text, /说话的人（按声纹辨认，可能认错）：我、1 个不认识的人/);
    assert.match(named.text, /\*\*00:00 我\*\* 周五发布\n\n\*\*00:05 说话人 1\*\* 我来测试/);
    assert.match(named.prompt.messages[0].content, /\[00:00 我\] 周五发布\\n\[00:05 说话人 1\] 我来测试/);
    const plain = await run('28'.repeat(8), async () => { throw new Error('crashed'); });
    assert.match(plain.text, /\*\*00:00\*\* 周五发布/);
    assert.ok(!plain.text.includes('说话的人') && !plain.text.includes('使用的模型'));
});

test('renaming a speaker changes the text and summary, and can remember the voice', async () => {
    const { createRecordingVoices, parseReply } = require('../backend/models/recording-voices');
    const learned = [];
    let broken = false;
    const voices = createRecordingVoices({
        people: { learn: async options => { learned.push(options); return { learned: true, message: '记住了' }; } },
        summarize: async transcript => { if (broken) throw new Error('down'); return { title: '', summary: `新总结 ${transcript.split('\n').length} 段`, points: [], todos: [], model: 'm', usage: { inputTokens: 150, outputTokens: 40, totalTokens: 190 } }; }
    });
    const base = await listen({ voices });
    const id = '39'.repeat(8);
    for (const part of blocks(sound(30))) await send(base, id, part);
    let done = false;
    let n = 0;
    await runWithTenant('team-b', () => recordings.finish({ id, deviceId: 'dev-1' }, {
        whoSpoke: async () => ({ cuts: [{ start: 0, end: 12, name: '说话人 1' }, { start: 12, end: 20, name: '我' }, { start: 20, end: 30, name: '说话人 1' }] }),
        transcribe: async () => ({ text: `第${++n}句` }), getClient: async () => ({ generateText: async () => ({ text: '{"title":"","summary":"说话人 1 会来，说话人 12 不来","points":[],"todos":["说话人 1：订票"]}' }) }),
        alerts: { add: async () => { done = true; } }
    }));
    for (let i = 0; i < 200 && !done; i++) await new Promise(resolve => setTimeout(resolve, 50));
    const call = (body, user = 'bob') => fetch(`${base}/api/device-recordings/${id}/speaker`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user': user }, body: JSON.stringify(body) });
    const reply = async () => (await runWithTenant('team-b', () => chats.listMessages(meta(id).sessionId, { owner: 'bob' }))).at(-1).content;

    const listed = await (await fetch(`${base}/api/device-recordings`, { headers: { 'x-user': 'bob' } })).json();
    const row = listed.recordings.find(item => item.id === id);
    assert.deepEqual(row.speakers.map(item => [item.name, item.unknown, item.count, item.at, item.end]), [['说话人 1', true, 2, 0, 12], ['我', false, 1, 12, 20]]);
    assert.deepEqual([row.summary, row.points, row.todos], ['说话人 1 会来，说话人 12 不来', [], ['说话人 1：订票']]);
    const all = await (await fetch(`${base}/api/device-recordings?all=1`, { headers: { 'x-user': 'bob' } })).json();
    assert.ok(all.recordings.length > listed.recordings.length, 'recordings without speakers are listed on request');
    assert.ok(all.recordings.some(item => !item.speakers.length && item.summary));
    assert.ok(!(await (await fetch(`${base}/api/device-recordings`, { headers: { 'x-user': 'eve' } })).json()).recordings.length);
    assert.equal((await fetch(`${base}/api/device-recordings`)).status, 401);
    assert.equal((await call({ from: '说话人 1', to: '小王' }, 'eve')).status, 404);
    assert.equal((await call({ from: '说话人 1', to: ' ** ' })).status, 422);
    assert.equal((await call({ from: '谁', to: '小王' })).status, 409);

    broken = true;
    await call({ from: '说话人 1', to: '小<b>王*', learn: true });
    let text = await reply();
    assert.match(text, /说话的人（按声纹辨认，可能认错）：小b王、我/);
    assert.match(text, /\*\*总结\*\*：小b王 会来，说话人 12 不来/, 'without a model the number is replaced, others are not touched');
    assert.match(text, /- 小b王：订票/);
    assert.equal(text.match(/小b王\*\*/g).length, 2);
    assert.deepEqual([learned.length, learned[0].name, learned[0].source, learned[0].clips.length], [1, '小b王', 'device', 5]);
    assert.equal(learned[0].clips[0].length, 5 * RATE * 2);

    broken = false;
    const one = await (await call({ from: '小b王', to: '我', index: 2, learn: true })).json();
    const updatedMessage = (await runWithTenant('team-b', () => chats.listMessages(meta(id).sessionId, { owner: 'bob' }))).at(-1);
    text = updatedMessage.content;
    assert.equal(one.content, text);
    assert.equal(updatedMessage.model_name, 'm');
    assert.equal(updatedMessage.input_tokens, 150);
    assert.equal(updatedMessage.output_tokens, 40);
    assert.match(text, /新总结 3 段/);
    assert.match(text, /\*\*00:00 小b王\*\* 第.句\n\n\*\*00:12 我\*\* 第.句\n\n\*\*00:20 我\*\*/, 'only one line changed');
    assert.equal(learned.length, 1, 'a single line is not learned');

    // 早先的录音没有存分段：从回复里读回来，读出来的和存的一样
    const saved = meta(id);
    const read = parseReply(text, 30);
    assert.deepEqual(read.segments.map(item => [item.at, item.end, item.name, item.text]), saved.segments.map(item => [item.at, item.end, item.name, item.text]));
    assert.equal(read.notes.summary, '新总结 3 段');
});

test('a stranger is remembered while processing; naming them updates every recording', async () => {
    const { createRecordingVoices } = require('../backend/models/recording-voices');
    let stored = false;
    const calls = [];
    const voices = createRecordingVoices({
        summarize: async () => null,
        people: {
            learn: async options => { calls.push(options); if (options.dry) return { can: false, message: '太短' }; stored = true; return { learned: true, name: '陌生人 7' }; },
            stranger: async () => stored || null,
            nameStranger: async options => { calls.push(options); stored = false; return { learned: true, message: '记住了' }; }
        }
    });
    const base = await listen({ voices });
    const make = async (id, name) => {
        for (const part of blocks(sound(6))) await send(base, id, part);
        let done = false;
        await runWithTenant('team-b', () => recordings.finish({ id, deviceId: 'dev-1' }, {
            whoSpoke: async () => ({ cuts: [{ start: 0, end: 6, name }] }), keepStrangers: voices.keepStrangers, transcribe: async () => ({ text: '你好' }),
            getClient: async () => ({ generateText: async () => ({ text: '{"summary":"陌生人 7 打招呼"}' }) }), alerts: { add: async () => { done = true; } }
        }));
        for (let i = 0; i < 200 && !done; i++) await new Promise(resolve => setTimeout(resolve, 50));
        return id;
    };
    const one = await make('4a'.repeat(8), '说话人 1');
    const two = await make('5b'.repeat(8), '陌生人 7');
    assert.deepEqual([calls.length, calls[0].auto, calls[0].clips.length], [1, true, 2]);
    const reply = async id => (await runWithTenant('team-b', () => chats.listMessages(meta(id).sessionId, { owner: 'bob' }))).at(-1).content;
    for (const id of [one, two]) assert.match(await reply(id), /\*\*00:00 陌生人 7\*\* 你好/);
    const headers = { 'Content-Type': 'application/json', 'x-user': 'bob' };
    const check = name => fetch(`${base}/api/device-recordings/${one}/speaker?name=${encodeURIComponent(name)}`, { headers }).then(res => res.json());
    assert.deepEqual(await check('陌生人 7'), { can: true, message: '' });
    stored = false;
    assert.deepEqual(await check('陌生人 7'), { can: false, message: '太短' });
    stored = true;
    const done = await (await fetch(`${base}/api/device-recordings/${one}/speaker`, { method: 'POST', headers, body: JSON.stringify({ from: '陌生人 7', to: '小周', learn: true, canAsk: true }) })).json();
    assert.deepEqual([done.learned, done.message], [true, '记住了']);
    assert.deepEqual([calls.at(-1).to, calls.at(-1).canAsk, calls.at(-1).keep], ['小周', true, true]);
    for (const id of [one, two]) assert.match(await reply(id), /\*\*总结\*\*：小周 打招呼[\s\S]*\*\*00:00 小周\*\* 你好/);
});

test('marked moments are listed in the summary, and devices can read recent recordings', async () => {
    const base = await listen();
    const id = '4c'.repeat(8);
    const parts = blocks(sound(8));
    const upload = (part, mark) => fetch(`${base}/api/device/recording?id=${id}&at=${part.at}&mark=${mark}`, { method: 'POST', headers: { Authorization: 'Bearer dck_bob' }, body: part.body });
    const read = async (route, key = 'dck_bob') => { const response = await fetch(`${base}/api/device/recording/${route}`, { headers: { Authorization: `Bearer ${key}` } }); return { status: response.status, text: await response.text() }; };
    for (const part of parts.slice(0, 7)) assert.equal((await send(base, id, part)).status, 200);
    for (let i = 0; i < 2; i++) assert.equal((await upload(parts[7], `${7 * RATE},x,-1,${3 * RATE}`)).status, 200, 'resending is fine');
    assert.deepEqual(meta(id).marks, [3 * RATE, 7 * RATE], 'sorted, no doubles, nonsense ignored');
    const row = async (query = '') => (await read(`recent${query}`)).text.split('\n').map(line => line.split('\t')).find(item => item[0] === id);
    assert.deepEqual([(await row())[1], (await row())[3], (await row())[4]], ['busy', '8 秒', '还在录']);
    assert.equal((await read(`notes?id=${id}`)).text, '这段录音还在整理，过一会儿再看。');

    let prompt;
    let done = false;
    await runWithTenant('team-b', () => recordings.finish({ id, deviceId: 'dev-1', marks: [7 * RATE] }, {
        whoSpoke: async () => ({ cuts: [{ start: 0, end: 5.5, name: '小王' }, { start: 5.5, end: 8, name: '说话人 1' }] }),
        transcribe: async wav => ({ text: wav.length > 5 * RATE * 2 ? '周五发布' : '我来测试' }),
        getClient: async () => ({ generateText: async options => { prompt = options; return { text: '{"title":"发布安排","summary":"周五发布。","points":["周五发布"],"todos":["说话人 1：测试"],"marks":["周五要发布",""]}' }; } }),
        alerts: { add: async () => { done = true; } }
    }));
    for (let i = 0; i < 200 && !done; i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(JSON.parse(prompt.messages[0].content).marks, [{ time: '00:03', near: '小王：周五发布 说话人 1：我…' }, { time: '00:07', near: '小王：周五发布 说话人 1：我来测试' }]);
    assert.match(prompt.systemInstruction, /"marks" 数组/);
    const reply = (await runWithTenant('team-b', () => chats.listMessages(meta(id).sessionId, { owner: 'bob' }))).at(-1).content;
    assert.match(reply, /周五发布。\n\n### 标记的重点\n- \*\*00:03\*\* 周五要发布\n- \*\*00:07\*\* 小王：周五发布 说话人 1：我来测试\n\n### 要点/, 'the words around it when the model has nothing');

    const [, state, time, length, title] = await row('?limit=1');
    assert.deepEqual([state, length, title], ['done', '8 秒', '发布安排']);
    assert.match(time, /^(今天|昨天) \d\d:\d\d$/);
    assert.equal((await read('recent?limit=1')).text.trim().split('\n').length, 1);
    assert.equal((await read(`notes?id=${id}`)).text, '周五发布。\n\n标记的重点\n00:03 周五要发布\n00:07 小王：周五发布 说话人 1：我来测试\n\n要点\n1. 周五发布\n\n待办\n1. 说话人 1：测试\n\n说话的人：小王、1 个不认识的人');
    assert.deepEqual(await read('recent', 'dck_eve'), { status: 200, text: '' });
    assert.equal((await read(`notes?id=${id}`, 'dck_eve')).status, 404);
    assert.equal((await read('recent', 'dck_nobody')).status, 401);

    // 早先的录音没有存分段和总结；对话删掉的不再列出
    const file = path.join(getDataDir('team-b'), 'device-recordings', `${id}.json`);
    const { segments, notes, ...old } = meta(id);
    fs.writeFileSync(file, JSON.stringify(old));
    assert.equal((await row())[4], '周五发布。');
    assert.match((await read(`notes?id=${id}`)).text, /^周五发布。\n\n标记的重点\n00:03 小王：周五发布/);
    fs.writeFileSync(file, JSON.stringify({ ...old, segments, notes, status: 'processing', attempts: 3 }));
    assert.deepEqual([(await row())[1], (await row())[4]], ['done', '没有整理成功']);
    fs.writeFileSync(file, JSON.stringify({ ...old, segments, notes, sessionId: 'deleted-session' }));
    assert.equal(await row(), undefined);
});

test('recording times read naturally on a small screen', () => {
    const { when } = require('../backend/models/device-recording-text');
    const now = new Date(2026, 11, 27, 8, 5).getTime();
    assert.equal(when(new Date(2026, 11, 27, 0, 1).getTime(), now), '今天 00:01');
    assert.equal(when(new Date(2026, 11, 26, 23, 59).getTime(), now), '昨天 23:59');
    assert.equal(when(new Date(2026, 11, 25, 9, 3).getTime(), now), '12月25日 09:03');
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
        return (messages.items || messages).at(-1);
    };
    let asked = 0;
    const silentMsg = await finish('d4'.repeat(8), Buffer.alloc(3 * RATE * 2), async () => { asked++; return 'x'; });
    assert.match(silentMsg.content, /没有听到说话的声音/);
    assert.equal(silentMsg.model_name, '');
    assert.equal(asked, 0, 'silence is not sent anywhere');
    assert.match((await finish('e5'.repeat(8), sound(3), async () => { throw new Error('down'); })).content, /00:00\*\* （这一段没有识别出来）/);
    const noSummaryMsg = await finish('f6'.repeat(8), sound(3), async () => ({ text: '你好', model: '本机 Whisper' }));
    assert.match(noSummaryMsg.content, /总结没有写成[\s\S]*你好/);
    assert.equal(noSummaryMsg.model_name, '本机 Whisper', 'falls back to ASR model when summary is unavailable');
    assert.equal(noSummaryMsg.input_tokens, 0);
    assert.equal(noSummaryMsg.output_tokens, 0);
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

test('AI Passport recordings are cleaned for listening', async t => {
    const ffmpeg = require('../backend/models/local-speech').capability().ffmpeg;
    if (!ffmpeg) return t.skip('no ffmpeg');
    await runWithTenant('team-b', async () => {
        const folder = path.join(getDataDir(), 'device-recordings');
        fs.mkdirSync(folder, { recursive: true });
        const pcm = Buffer.alloc(RATE * 4 * 2);                       // 低频嗡声 + 5 kHz 尖声
        for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(150 * Math.sin(2 * Math.PI * 25 * i / RATE) + 40 * Math.sin(2 * Math.PI * 5000 * i / RATE)), i * 2);
        const level = async (id, clean) => {
            fs.writeFileSync(path.join(folder, `${id}.pcm`), pcm);
            assert.equal(await recordings.encode(id, ffmpeg, clean), 'm4a');
            const out = require('node:child_process').execFileSync(ffmpeg, ['-loglevel', 'error', '-i', path.join(folder, `${id}.m4a`), '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-'], { maxBuffer: 1 << 26 });
            assert.ok(Math.abs(out.length - pcm.length) < RATE / 2, 'same length, so playing from a time still works');
            let sum = 0;
            for (let i = RATE; i < RATE * 3; i++) sum += out.readInt16LE(i * 2) ** 2;
            return Math.sqrt(sum / (RATE * 2));
        };
        const before = await level('00000000000000a1', false);
        const after = await level('00000000000000a2', true);
        assert.ok(after < before / 3, `${before} → ${after}`);
    });
});

test('recordings made soon after each other share one conversation', async () => {
    const base = await listen();
    const device = 'dev-3';
    people.dck_ann = { device: { id: device, kind: '' }, user: { username: 'ann', role: 'user', tenantId: 'team-b' } };
    const start = Date.now() - 3600 * 1000;
    const put = async (n, minutes) => {
        const id = `${n}c`.repeat(8);
        for (const part of blocks(sound(6))) assert.equal((await send(base, id, part, 'dck_ann')).status, 200);
        await runWithTenant('team-b', () => recordings.exclusive(id, async () => { const rec = await recordings.load(id); rec.startedAt = start + minutes * 60000; await recordings.save(rec); }));
        return id;
    };
    const alerts = [];
    const finish = (id, title) => runWithTenant('team-b', () => recordings.finish({ id, deviceId: device }, {
        whoSpoke: async () => null,
        transcribe: async () => { await new Promise(resolve => setTimeout(resolve, title === '买菜' ? 150 : 5)); return { text: title }; },
        getClient: async () => ({ generateText: async () => ({ text: JSON.stringify({ title, summary: title, points: [], todos: [] }) }) }),
        alerts: { add: async alert => { alerts.push(alert); } }
    }));
    const ids = [await put(1, 0), await put(2, 2), await put(3, 11), await put(4, 40)];
    await finish(ids[0], '买菜');
    await finish(ids[1], '买车');
    await finish(ids[2], '订位');
    await finish(ids[3], '开会');
    for (let i = 0; i < 200 && alerts.length < 4; i++) await new Promise(resolve => setTimeout(resolve, 50));
    const [a, b, c, d] = ids.map(meta);
    assert.equal(b.sessionId, a.sessionId);
    assert.equal(c.sessionId, a.sessionId, 'counted from the end of the one before');
    assert.notEqual(d.sessionId, a.sessionId, 'too late');
    await runWithTenant('team-b', async () => {
        const found = await chats.listMessages(a.sessionId, { owner: 'ann' });
        const messages = found.items || found;
        assert.deepEqual(messages.map(item => item.role), ['user', 'model', 'user', 'model', 'user', 'model'], 'never mixed up');
        assert.deepEqual(messages.filter(item => item.role === 'user').map(item => item.events[0].id), ids.slice(0, 3));
        assert.match(messages[3].content, /买车/);
        assert.equal(await chats.displayTitle(a.sessionId, 'ann'), '📟 买菜 等 3 段录音');
        assert.equal(await chats.displayTitle(d.sessionId, 'ann'), '📟 开会');
        await chats.deleteSession(a.sessionId, { owner: 'ann' });
        const late = await put(5, 12);
        await finish(late, '散步');
        for (let i = 0; i < 200 && alerts.length < 5; i++) await new Promise(resolve => setTimeout(resolve, 50));
        assert.notEqual(meta(late).sessionId, a.sessionId, 'a deleted conversation is not brought back');
    });
});
