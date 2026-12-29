const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-voice-clips-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
const express = require('../backend/node_modules/express');
const clips = require('../backend/models/device-voice-clips');
const chats = require('../backend/models/ai-chat-repository');
const live = require('../backend/models/chat-live-runs');
const { runWithTenant, getDataDir } = require('../backend/models/tenant-context');
const { createPlayRouter } = require('../backend/routes/device-recordings');
const { createVoiceRouter, chatTurn } = require('../backend/routes/device');

const RATE = 16000;
const servers = [];
test.after(async () => {
    servers.forEach(server => server.close());
    await require('../backend/models/control-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true });
});
const listen = async app => {
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    return `http://127.0.0.1:${server.address().port}`;
};
function sound(seconds) {
    const pcm = Buffer.alloc(seconds * RATE * 2);
    for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 10) * (i / RATE % 1 < 0.6 ? 8000 : 60)), i * 2);
    return pcm;
}
const team = work => runWithTenant('team-b', work);
const files = () => { try { return fs.readdirSync(path.join(getDataDir('team-b'), 'device-voice-clips')).sort(); } catch { return []; } };
const user = { username: 'bob', role: 'user', tenantId: 'team-b' };

test('a spoken question keeps its sound: saved with the message, only its owner can play it', async () => {
    const app = express();
    app.use((req, _res, next) => { if (req.headers['x-user']) req.user = { username: req.headers['x-user'] }; team(next); }, createPlayRouter());
    const base = await listen(app);
    const play = (id, who, headers = {}) => fetch(`${base}/${id}`, { headers: { ...(who ? { 'x-user': who } : {}), ...headers } });

    const aiRouter = require('../backend/routes/ai');
    const original = aiRouter.handleChatRequest;
    let id;
    let sessionId;
    try {
        aiRouter.handleChatRequest = async (req, res) => {
            id = req.deviceClip;
            assert.match(id, /^[0-9a-f]{16}$/);
            sessionId = await chats.addMessage({ pagePath: '/', pageTitle: 'x', role: 'user', content: '在吗', owner: 'bob', events: [{ type: 'recording', id, voice: true }] });
            res.write(`${JSON.stringify({ type: 'start', sessionId })}\n`);
            const run = live.findBySession(sessionId, { owner: 'bob' });
            assert.deepEqual([run.recording, run.voice], [id, true], 'the open page can show it at once');
            assert.equal((await play(id, 'bob')).status, 200, 'playable while the answer is on its way');
            res.end(`${JSON.stringify({ type: 'done', sessionId, reply: '在' })}\n`);
        };
        assert.equal((await team(() => chatTurn({ user, text: '在吗', sessionId: '', sound: sound(3), signal: new AbortController().signal }))).reply, '在');
        const kept = id;
        aiRouter.handleChatRequest = async (req, res) => { assert.equal(req.deviceClip, ''); res.end(`${JSON.stringify({ type: 'done', sessionId, reply: '好' })}\n`); };
        await team(() => chatTurn({ user, text: '快捷指令', sessionId, signal: new AbortController().signal }));
        id = kept;
    } finally { aiRouter.handleChatRequest = original; }

    const whole = await play(id, 'bob');
    assert.equal(whole.status, 200);
    assert.match(whole.headers.get('content-type'), /^audio\/(mp4|wav)/);
    assert.ok((await whole.arrayBuffer()).byteLength > 1000);
    assert.equal((await play(id, 'bob', { Range: 'bytes=0-99' })).status, 206, 'the player can seek');
    assert.equal((await play(id, 'eve')).status, 404);
    assert.equal((await play(id)).status, 404);
    assert.equal((await play('ab'.repeat(8), 'bob')).status, 404);
    assert.equal(files().filter(name => name.endsWith('.pcm')).length, 0, 'the raw copy is gone');
    assert.deepEqual(await (await fetch(base, { headers: { 'x-user': 'bob' } })).json(), { recordings: [] }, 'not listed among the long recordings');

    const later = Date.now() + 2 * 60 * 60 * 1000;
    await team(() => clips.sweep({ now: later }));
    assert.equal((await play(id, 'bob')).status, 200, 'kept while the conversation exists');
    const gone = { chats: { getSession: async () => null } };
    assert.equal(await team(() => clips.playable({ id, username: 'bob' }, gone)), null, 'not playable once the conversation is deleted');
    await team(() => clips.sweep({ ...gone }));
    assert.ok(files().length, 'a recent one may still be in use');
    await team(() => clips.sweep({ ...gone, now: later }));
    assert.deepEqual(files(), []);
});

test('a clip that cannot be saved does not disturb the conversation', async () => {
    const clip = await team(() => clips.keep({ username: 'bob', pcm: sound(1) }, { toAudio: async () => { throw new Error('disk full'); } }));
    clip.belongsTo('s');
    assert.equal(await team(() => clips.playable({ id: clip.id, username: 'bob' })), null);
    await team(() => clips.sweep({ now: Date.now() + 2 * 60 * 60 * 1000 }));
    assert.deepEqual(files(), []);
});

test('the device route hands over the sound of speech, not of typed commands', async () => {
    const asked = [];
    const app = express();
    app.use('/api/device', createVoiceRouter({
        keys: { authenticate: async () => ({ device: { id: 'dev-1', kind: '' }, user }), setChatSession: async () => {} },
        speech: { recognize: async () => ({ text: '今天天气怎么样' }) },
        chat: async options => { asked.push(options); return { sessionId: '', reply: '晴。' }; },
        streamTts: async () => 0
    }));
    const base = await listen(app);
    const post = async (type, body) => (await fetch(`${base}/api/device/voice-turn?mute=1`, { method: 'POST', headers: { Authorization: 'Bearer k', 'Content-Type': type }, body })).arrayBuffer();
    const pcm = sound(2);
    await post('audio/L16', pcm);
    await post('text/plain', '今天有什么安排');
    assert.equal(asked.length, 2);
    assert.ok(asked[0].sound.equals(pcm));
    assert.equal(asked[1].sound, undefined);
});
