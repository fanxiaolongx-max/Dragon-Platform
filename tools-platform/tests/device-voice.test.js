const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-voice-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
const express = require('../backend/node_modules/express');
const voice = require('../backend/models/device-voice');
const keys = require('../backend/models/device-keys-repository');
const users = require('../backend/models/auth-users-repository');
const { getTenantId } = require('../backend/models/tenant-context');
const adpcm = require('../backend/models/device-adpcm');
const { createVoiceRouter, createKeysRouter, pickChatSession, SESSION_GAP_MS } = require('../backend/routes/device');

const servers = [];
test.after(async () => {
    servers.forEach(server => server.close());
    await require('../backend/models/control-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true });
});

async function listen(app) {
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    return `http://127.0.0.1:${server.address().port}`;
}

function tone(seconds, rate = 16000) {
    const pcm = Buffer.alloc(Math.round(seconds * rate) * 2);
    for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 10) * 8000), i * 2);
    return pcm;
}

test('frames, WAV packing/parsing and resampling stay device friendly', () => {
    const { frames, rest } = voice.parseFrames(Buffer.concat([voice.frame('T', '你好'), voice.frame('A', Buffer.from([1, 2, 3, 4])), voice.frame('D', '{}').subarray(0, 3)]));
    assert.deepEqual(frames.map(item => [item.type, item.payload.length]), [['T', 6], ['A', 4]]);
    assert.equal(frames[0].payload.toString('utf8'), '你好');
    assert.equal(rest.length, 3, 'incomplete frame is kept for the next read');
    assert.throws(() => voice.frame('X', ''));

    const pcm = tone(0.5);
    const parsed = voice.parseWav(voice.pcmToWav(pcm));
    assert.equal(parsed.sampleRate, 16000);
    assert.ok(parsed.pcm.equals(pcm));

    // 带 LIST 块、data 长度未知（流式）的 24 kHz 立体声 → 16 kHz 单声道
    const stereo = Buffer.alloc(24000 * 4);
    for (let i = 0; i < 24000; i++) { stereo.writeInt16LE(1000, i * 4); stereo.writeInt16LE(3000, i * 4 + 2); }
    const wav = voice.pcmToWav(stereo, 24000, 2);
    const withList = Buffer.concat([wav.subarray(0, 36), Buffer.from('LIST'), Buffer.from([4, 0, 0, 0]), Buffer.from('INFO'), wav.subarray(36)]);
    withList.writeUInt32LE(0xffffffff, 36 + 12 + 4);
    const info = voice.parseWav(withList);
    assert.equal(info.channels, 2);
    const out = voice.toDevicePcm(info);
    assert.equal(out.length, 16000 * 2);
    assert.equal(out.readInt16LE(200), 2000);
    assert.equal(voice.parseWav(Buffer.from('not a wav file at all, nope')), null);
});

test('reply text is cleaned for a small screen and trimmed for speech', () => {
    assert.equal(voice.plainText('## 标题\n- **重点**：见 [文档](https://x.test/a)\n```js\ncode\n```'), '标题\n重点：见 文档');
    const long = '第一句话。'.repeat(120);
    const spoken = voice.spokenText(long);
    assert.ok(spoken.length <= voice.MAX_SPOKEN_CHARS);
    assert.ok(spoken.endsWith('。'));
    assert.equal(voice.spokenText('一行\n二行'), '一行，二行');
});

test('device keys are shown once, stored hashed, follow the account and can be revoked', async () => {
    await users.createUser({ username: 'alice', role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    const { key, device } = await keys.createKey({ username: 'alice', name: '  我的 Passport\n' });
    assert.match(key, /^dck_[A-Za-z0-9_-]{32}$/);
    assert.equal(device.name, '我的 Passport');
    const stored = await require('../backend/models/control-db').get('SELECT * FROM device_keys WHERE id = ?', [device.id]);
    assert.equal(stored.key_hash, keys.hashKey(key));
    assert.ok(!JSON.stringify(stored).includes(key), 'plaintext key is never stored');

    const identity = await keys.authenticate(key);
    assert.equal(identity.user.username, 'alice');
    assert.equal(identity.user.role, 'user');
    assert.equal(identity.user.tenantId, 'default');
    assert.ok((await keys.listKeys('alice'))[0].lastUsedAt);
    assert.equal(await keys.authenticate(key + 'x'), null);
    assert.equal(await keys.authenticate('Bearer nonsense'), null);
    await assert.rejects(keys.createKey({ username: 'nobody' }), error => error.code === 'DEVICE_KEY_USER');

    await keys.setChatSession(device.id, 'session-1');
    assert.equal((await keys.authenticate(key)).device.chatSessionId, 'session-1');
    assert.equal(await keys.revokeKey({ id: device.id, username: 'mallory' }), false, 'only the owner can revoke');
    assert.equal(await keys.revokeKey({ id: device.id, username: 'alice' }), true);
    assert.equal(await keys.authenticate(key), null);
});

test('ADPCM matches the firmware byte for byte', () => {
    // 与固件 ai-passport tests/test_adpcm.c 相同的测试信号和结果
    const triangle = (i, period, amp) => { const x = i % period; return Math.trunc((x < period / 2 ? x : period - x) * 4 * amp / period) - amp; };
    const pcm = Buffer.alloc(4000);
    for (let i = 0; i < 2000; i++) pcm.writeInt16LE(triangle(i, 100, i < 1000 ? 12000 : 300) + (i % 7) * 50, i * 2);
    const hash = data => data.reduce((h, byte) => (Math.imul(h, 31) + byte) >>> 0, 0);
    const packed = adpcm.encode(adpcm.createState(), pcm);
    assert.equal(packed.subarray(0, 16).toString('hex'), 'ffffffff1b0010100112112232335133');
    assert.equal(hash(packed), 767333887);
    assert.equal(hash(adpcm.decode(adpcm.createState(), packed)), 3515156872);
});

test('voice turn streams transcript, reply and 16 kHz audio frames as the key owner', async () => {
    const calls = { chat: [], tenants: [] };
    let release;
    let slowChat = false;
    const speech = {
        recognize: async ({ file }) => {
            assert.equal(voice.parseWav(file.buffer).sampleRate, 16000);
            calls.tenants.push(getTenantId());
            return { text: file.buffer.length > 30000 ? '今天天气怎么样' : '' };
        },
        synthesizeSpeech: async ({ text }) => {
            if (text.includes('合成失败')) throw new Error('provider down: secret-key-123');
            return { audio: voice.pcmToWav(tone(0.5, 24000), 24000), mimeType: 'audio/wav' };
        }
    };
    const chat = async options => {
        calls.chat.push({ ...options, signal: undefined });
        if (slowChat) await new Promise(resolve => { release = resolve; });
        return { sessionId: 'session-9', reply: options.text === '合成' ? '合成失败' : '**晴天**，适合出门。' };
    };
    const stored = new Map();
    const fakeKeys = {
        authenticate: async key => key === 'dck_valid_fixture_key_000' ? { device: { id: 'dev-1', chatSessionId: stored.get('dev-1') || 'old-session', chatTurnAt: Date.now() - 60 * 1000 }, user: { username: 'alice', role: 'user', tenantId: 'team-a' } } : null,
        setChatSession: async (id, sessionId) => stored.set(id, sessionId)
    };
    const app = express();
    app.use(express.json());
    // Fish Audio 不可用：走平台默认合成的回退路径。
    const streamTts = async () => { throw new Error('FISH_AUDIO_API_KEY not configured'); };
    app.use('/api/device', createVoiceRouter({ speech, chat, keys: fakeKeys, streamTts }));
    const base = await listen(app);
    const post = (body, headers = {}) => fetch(`${base}/api/device/voice-turn`, {
        method: 'POST',
        headers: { Authorization: 'Bearer dck_valid_fixture_key_000', 'Content-Type': 'audio/L16; rate=16000; channels=1', ...headers },
        body
    });
    const framesOf = async response => voice.parseFrames(Buffer.from(await response.arrayBuffer())).frames;

    assert.equal((await post(tone(1), { Authorization: 'Bearer dck_wrong' })).status, 401);
    assert.equal((await post(tone(1), { 'Content-Type': 'audio/wav' })).status, 415);
    assert.equal((await post(Buffer.alloc(voice.MAX_INPUT_BYTES + 2))).status, 413);

    const response = await post(tone(1.5));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const frames = await framesOf(response);
    const types = frames.map(item => item.type);
    assert.deepEqual(types.filter(type => type !== 'A'), ['S', 'T', 'S', 'R', 'S', 'D']);
    assert.equal(frames.find(item => item.type === 'T').payload.toString(), '今天天气怎么样');
    assert.equal(frames.find(item => item.type === 'R').payload.toString(), '晴天，适合出门。');
    const audioBytes = frames.filter(item => item.type === 'A').reduce((sum, item) => sum + item.payload.length, 0);
    assert.equal(audioBytes, 16000, '0.5 s of 24 kHz audio becomes 0.5 s at 16 kHz');
    assert.ok(frames.filter(item => item.type === 'A').every(item => item.payload.length <= voice.AUDIO_FRAME_BYTES));
    assert.deepEqual(JSON.parse(frames.at(-1).payload), { ok: true, sessionId: 'session-9', spoken: true });
    assert.equal(calls.tenants[0], 'team-a', 'speech runs inside the owner tenant');
    assert.equal(calls.chat[0].sessionId, 'old-session');
    assert.equal(calls.chat[0].user.username, 'alice');
    assert.equal(stored.get('dev-1'), 'session-9', 'next turn continues the same conversation');

    // 压缩格式：上传和 A 帧都是 ADPCM，长度是 PCM 的四分之一
    const small = await framesOf(await post(adpcm.encode(adpcm.createState(), tone(1.5)), { 'Content-Type': 'audio/x-ima-adpcm' }));
    assert.equal(small.find(item => item.type === 'T').payload.toString(), '今天天气怎么样');
    const packed = Buffer.concat(small.filter(item => item.type === 'A').map(item => item.payload));
    const plain = Buffer.concat(frames.filter(item => item.type === 'A').map(item => item.payload));
    assert.deepEqual(packed, adpcm.encode(adpcm.createState(), plain), 'one continuous ADPCM stream across frames');
    assert.equal((await post(Buffer.alloc(voice.MAX_INPUT_BYTES / 4 + 1), { 'Content-Type': 'audio/x-ima-adpcm' })).status, 413);

    await framesOf(await post(tone(1.5), { 'X-Device-New-Session': '1' }));
    assert.equal(calls.chat.at(-1).sessionId, '', 'device can start a new conversation');

    const short = await framesOf(await post(tone(0.1)));
    assert.deepEqual(short.map(item => item.type), ['S', 'E', 'D']);
    assert.equal(short[0].payload.toString(), 'nospeech');
    const recognized = calls.tenants.length;
    const chats = calls.chat.length;
    const silent = await framesOf(await post(Buffer.alloc(64000)));
    assert.deepEqual(silent.map(item => item.type), ['S', 'E', 'D']);
    assert.equal(silent[0].payload.toString(), 'nospeech');
    assert.equal(calls.tenants.length, recognized, 'silence is never sent to speech recognition');
    const wordless = await framesOf(await post(tone(0.5)));   // 识别不出字
    assert.deepEqual(wordless.map(item => item.type), ['S', 'S', 'E', 'D']);
    assert.equal(wordless[1].payload.toString(), 'nospeech');
    assert.equal(calls.chat.length, chats, 'nothing said, nothing asked');

    speech.recognize = async () => ({ text: '合成' });
    const ttsFailed = await framesOf(await post(tone(1.5)));
    assert.equal(ttsFailed.find(item => item.type === 'E').payload.toString(), '语音合成失败，只显示文字');
    assert.ok(!ttsFailed.some(item => item.payload.toString().includes('secret-key-123')), 'provider errors are not leaked');
    assert.equal(JSON.parse(ttsFailed.at(-1).payload).spoken, false);

    slowChat = true;
    const first = post(tone(1.5));
    while (!release) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal((await post(tone(1.5))).status, 429, 'one turn at a time per device');
    slowChat = false;
    release();
    assert.equal((await first).status, 200);
});

test('speech detection ignores silence, hum, clicks and DC offset but keeps quiet and short speech', () => {
    let seed = 7;
    const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 * 2 - 1; };
    // parts: [起点秒, 时长秒, 振幅]；底噪为均匀噪声，RMS 约为振幅的 0.58
    const record = (seconds, noise, parts = [], dc = 0) => {
        const pcm = Buffer.alloc(seconds * 16000 * 2);
        for (let i = 0; i < pcm.length / 2; i++) {
            let value = dc + random() * noise;
            for (const [at, length, amplitude] of parts) if (i >= at * 16000 && i < (at + length) * 16000) value += Math.sin(i / 8) * amplitude;
            pcm.writeInt16LE(Math.round(value), i * 2);
        }
        return pcm;
    };
    const heard = pcm => voice.detectSpeech(pcm).speech;
    assert.equal(heard(Buffer.alloc(0)), false);
    assert.equal(heard(record(2, 0)), false);
    assert.equal(heard(record(2, 170)), false, 'quiet room');
    assert.equal(heard(record(2, 900)), false, 'steady fan');
    assert.equal(heard(record(2, 170, [], 2000)), false, 'DC offset is not loudness');
    assert.equal(heard(record(2, 170, [[0, 0.04, 9000], [1.9, 0.06, 9000]])), false, 'button clicks');
    assert.equal(heard(record(2, 170, [[0.8, 0.2, 700]])), true, 'one quiet syllable');
    assert.equal(heard(record(1, 170, [[0, 0.85, 4000]])), true, 'talking right up to the release');
    assert.equal(heard(record(2, 900, [[0.5, 0.6, 5000]])), true, 'talking over a fan');
    assert.equal(heard(record(2, 4000)), true, 'very loud surroundings: let recognition decide');
    assert.equal(voice.hasWords('。…'), false);
    assert.equal(voice.hasWords('好'), true);
});

test('talking again right after interrupting waits for the old turn instead of failing', async () => {
    let finishOld;
    let asked = 0;
    const chat = ({ signal }) => ++asked === 1
        ? new Promise((_resolve, reject) => { finishOld = { signal, stop: () => reject(new Error('stopped')) }; })
        : Promise.resolve({ sessionId: 's', reply: '好的。' });
    const app = express();
    app.use('/api/device', createVoiceRouter({
        speech: { recognize: async () => ({ text: '你好' }) }, chat,
        keys: { authenticate: async () => ({ device: { id: 'dev-stop', chatSessionId: '' }, user: { username: 'bob', role: 'user', tenantId: 'team-b' } }), setChatSession: async () => {} },
        streamTts: async ({ onPcm }) => { onPcm(Buffer.alloc(64)); return 64; }
    }));
    const base = await listen(app);
    const post = signal => fetch(`${base}/api/device/voice-turn`, { method: 'POST', headers: { Authorization: 'Bearer dck_any', 'Content-Type': 'audio/L16' }, body: tone(1), signal });
    const stop = new AbortController();
    const first = post(stop.signal).then(response => response.arrayBuffer()).catch(() => 'stopped');
    while (!finishOld) await new Promise(resolve => setTimeout(resolve, 5));
    stop.abort();
    assert.equal(await first, 'stopped');
    while (!finishOld.signal.aborted) await new Promise(resolve => setTimeout(resolve, 5));
    const second = post();
    setTimeout(finishOld.stop, 100);   // 旧的一轮晚一点才收尾
    const response = await second;
    assert.equal(response.status, 200);
    const frames = voice.parseFrames(Buffer.from(await response.arrayBuffer())).frames;
    assert.equal(JSON.parse(frames.at(-1).payload).ok, true);
});

test('standby status is a small text with agent quotas and host usage, scoped to the key owner', async () => {
    const status = require('../backend/models/device-status');
    const now = new Date(2026, 11, 23, 20, 44, 5);
    const at = (day, hour, minute) => new Date(2026, 11, day, hour, minute).toISOString();
    const quota = (id, five, week, fiveReset, weekReset) => ({ id, label: id, windows: [
        { id: 'weekly', remainingPercent: week, resetsAt: weekReset }, { id: '5h', remainingPercent: five, resetsAt: fiveReset }] });
    const result = {
        providers: ['codex', 'claudecode', 'antigravity'],
        quotas: {
            codex: { status: 'live', groups: [quota('codex', 34.4, 46, at(23, 22, 54), at(28, 7, 31)), quota('extra', 1, 1)] },
            claudecode: { status: 'auth_required', groups: [] },
            antigravity: { status: 'cached', groups: [quota('gemini', 100, 0, at(23, 21, 4), at(27, 7, 0)), quota('third-party', 100, 92.8, null, null)] }
        }
    };
    assert.deepEqual(status.agentRows(result, now), [
        { name: 'Codex', five: 34, week: 46, reset: '22:54', fiveLeft: 7795, weekLeft: 384415 },
        { name: 'Claude', five: -1, week: -1, reset: '', fiveLeft: -1, weekLeft: -1 },
        { name: 'Gemini', five: 100, week: 0, reset: '12/27', fiveLeft: 1195, weekLeft: 296155 },
        { name: 'AG Claude', five: 100, week: 93, reset: '', fiveLeft: -1, weekLeft: -1 }
    ]);
    assert.equal(status.resetText(at(24, 0, 54), now), '00:54', 'past midnight is still a time');
    assert.equal(status.resetText(at(23, 20, 0), now), '', 'already over');
    assert.equal(status.format({ now, agents: [{ name: 'Co\tdex\n', five: 34, week: 46, reset: '22:54', fiveLeft: 7795 }], meters: [{ name: '内存', used: 76 }] }),
        `T\t74645\t12月23日 周三\nA\tCo dex\t34\t46\t22:54\t7795\t-1\nM\t内存\t76\n`);
    const vm = ['Mach Virtual Memory Statistics: (page size of 16384 bytes)', 'Pages wired down:   200.', 'Pages purgeable:   10.', 'Anonymous pages:   310.', 'Pages occupied by compressor:   250.'].join('\n');
    assert.equal(status.parseVmStat(vm, 1000 * 16384), 75);
    assert.equal(status.parseVmStat('', 1000), -1);

    const readHost = async () => [{ name: 'CPU', used: 12 }];
    assert.match(await status.statusText({ username: 'boss', role: 'admin' }, { readQuota: async () => result, readHost }), /^T\t\d+\t.*\nA\tCodex[^]*\nM\tCPU\t12\n$/);
    const plain = await status.statusText({ username: 'alice', role: 'user' }, { readQuota: async () => { throw Object.assign(new Error('no'), { status: 403 }); }, readHost });
    assert.match(plain, /^T\t[^\n]*\n$/, 'no host usage or quota for ordinary accounts');
    const slow = await status.statusText({ username: 'slow', role: 'user' }, { readQuota: () => new Promise(resolve => setTimeout(() => resolve(result), 60)), readHost, quotaWaitMs: 10 });
    assert.ok(!slow.includes('Codex'), 'slow quota does not hold up the device');
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.match(await status.statusText({ username: 'slow', role: 'user' }, { readQuota: () => new Promise(() => {}), readHost, quotaWaitMs: 10 }), /Codex/, 'the last reading is served next time');
    const real = await status.hostMeters(os.tmpdir());
    assert.ok(real.length >= 3 && real.every(item => item.used >= 0 && item.used <= 100), JSON.stringify(real));

    const seen = [];
    const app = express();
    app.use('/api/device', createVoiceRouter({
        keys: { authenticate: async key => key === 'dck_ok' ? { device: { id: 'd' }, user: { username: 'bob', role: 'user', tenantId: 'team-b' } } : null },
        status: async user => { seen.push([user.username, getTenantId()]); return 'T\t1\tx\n'; }
    }));
    const base = await listen(app);
    assert.equal((await fetch(`${base}/api/device/status`)).status, 401);
    const response = await fetch(`${base}/api/device/status`, { headers: { Authorization: 'Bearer dck_ok' } });
    assert.equal(await response.text(), 'T\t1\tx\n');
    assert.deepEqual(seen, [['bob', 'team-b']]);
});

test('a device can verify its LAN server without sending the key, and learns the public address', async () => {
    const crypto = require('node:crypto');
    const hello = require('../backend/models/device-hello');
    await users.createUser({ username: 'hello-user', role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    const { key, device } = await keys.createKey({ username: 'hello-user' });
    const hash = keys.hashKey(key);
    await assert.rejects(hello.setPublicUrl('http://plain.test'), /https/);
    await assert.rejects(hello.setPublicUrl('https://x.test/path'), /https/);
    await hello.setPublicUrl('https://x.test/');

    const app = express();
    app.use('/api/device', createVoiceRouter());
    const base = await listen(app);
    const nonce = crypto.randomBytes(16).toString('hex');
    const ask = (id, value = nonce) => fetch(`${base}/api/device/hello?id=${id}&nonce=${value}`);
    const response = await ask(hello.deviceId(hash));
    assert.equal(response.status, 200);
    const [mac, url, end] = (await response.text()).split('\n');
    assert.equal(url, 'https://x.test');
    assert.equal(end, '');
    const expected = address => crypto.createHmac('sha256', Buffer.from(hash, 'hex')).update(`dragon-hello-v1|${nonce}|${address}|https://x.test`).digest('hex');
    assert.equal(mac, expected(new URL(base).host));
    assert.notEqual(mac, expected('192.168.1.20:3030'), 'an answer relayed from another address does not verify');
    assert.equal((await ask('0'.repeat(16))).status, 404);
    assert.equal((await ask(hello.deviceId(hash), 'short')).status, 404);
    // 固定向量：标识算法改了就会和已经在用的设备对不上
    assert.equal(hello.deviceId('11'.repeat(32)), '6d3a991437f5c294');

    await keys.revokeKey({ id: device.id, username: 'hello-user' });
    assert.equal((await ask(hello.deviceId(hash))).status, 404, 'revoked keys are unknown');
    await hello.setPublicUrl('');
    assert.equal(await hello.getPublicUrl(), '');
});

test('logged-in users manage only their own device keys', async () => {
    await users.createUser({ username: 'bob', role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { if (req.headers['x-user']) req.user = { username: req.headers['x-user'] }; next(); });
    app.use('/api/device-keys', createKeysRouter());
    const base = await listen(app);
    const call = (method, url, user, body) => fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(user ? { 'x-user': user } : {}) }, body: body && JSON.stringify(body) });

    assert.equal((await call('GET', '/api/device-keys')).status, 401);
    const created = await call('POST', '/api/device-keys', 'bob', { name: '客厅' });
    assert.equal(created.status, 201);
    assert.equal(created.headers.get('cache-control'), 'no-store');
    const { key, device } = await created.json();
    assert.ok(key.startsWith('dck_'));
    const listed = await (await call('GET', '/api/device-keys', 'bob')).json();
    assert.equal(listed.devices[0].id, device.id);
    assert.ok(!JSON.stringify(listed).includes(key), 'list never returns the key');
    assert.equal((await call('DELETE', `/api/device-keys/${device.id}`, 'alice')).status, 404);
    assert.equal((await call('DELETE', `/api/device-keys/${device.id}`, 'bob')).status, 200);
});

test('one-time pairing code gives both sides the same key without sending it', async () => {
    const pair = require('../backend/models/device-pairing');
    const keys = require('../backend/models/device-keys-repository');
    let time = Date.now();
    const pairing = pair.createPairing({ keys, publicUrl: async () => 'https://claw.example.com', now: () => time, addresses: () => ['192.168.1.20'] });
    const app = express();
    app.use(express.json());
    app.use('/api/device', createVoiceRouter({ pairing }));
    app.use((req, res, next) => { const name = req.headers['x-user']; if (name) req.user = { username: name }; next(); });
    app.use('/api/device-keys', createKeysRouter({ pairing }));
    const base = await listen(app);
    const call = (method, url, user, body) => fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(user ? { 'x-user': user } : {}) }, body: body && JSON.stringify(body) });
    const redeem = (secret, nonce, mac = pair.requestMac(secret, nonce)) => fetch(`${base}/api/device/pair?id=${pair.pairId(secret)}&nonce=${nonce}&mac=${mac}`);

    assert.equal((await call('POST', '/api/device-keys/pairing')).status, 401);
    const started = await call('POST', '/api/device-keys/pairing', 'bob', { name: '卧室' });
    assert.equal(started.status, 201);
    const { code } = await started.json();
    const [tag, secret, lan, publicHost, end] = code.split(';');
    assert.deepEqual([tag, lan, publicHost, end], ['dcp1', `192.168.1.20:${new URL(base).port}`, 'claw.example.com', '']);
    assert.equal((await (await call('GET', '/api/device-keys/pairing', 'bob')).json()).state, 'waiting');
    assert.equal((await (await call('GET', '/api/device-keys/pairing', 'alice')).json()).state, 'none');

    const nonce = 'a1'.repeat(16);
    assert.equal((await redeem(secret, nonce, '0'.repeat(64))).status, 404, 'wrong proof');
    // 同一个随机数同时问两次（设备没收到回答时会重试）：回答相同，只创建一把钥匙
    const [first, again] = await Promise.all([redeem(secret, nonce), redeem(secret, nonce)]);
    assert.equal(first.status, 200);
    const text = await first.text();
    assert.equal(await again.text(), text);
    const [proof, serverNonce, publicUrl] = text.split('\n');
    assert.equal(proof, pair.replyMac(secret, nonce, serverNonce, publicUrl));
    const key = pair.deriveKey(secret, nonce, serverNonce);
    assert.match(key, /^dck_[\w-]{32}$/);
    assert.ok(!text.includes(key));
    assert.equal((await keys.authenticate(key)).device.name, '卧室');
    const done = await (await call('GET', '/api/device-keys/pairing', 'bob')).json();
    assert.deepEqual([done.state, done.device.name], ['done', '卧室']);
    assert.ok(!JSON.stringify(done).includes(secret));
    assert.equal((await redeem(secret, 'b2'.repeat(16))).status, 404, 'second device is refused');
    await call('DELETE', `/api/device-keys/${done.device.id}`, 'bob');

    // 眼镜的对话标题用另一个图标，类型在配对时定下
    const glassesSecret = (await (await call('POST', '/api/device-keys/pairing', 'bob', { name: '眼镜', kind: 'glasses' })).json()).code.split(';')[1];
    const glassesNonce = 'c3'.repeat(16);
    const [, glassesServerNonce] = (await (await redeem(glassesSecret, glassesNonce)).text()).split('\n');
    const glasses = (await keys.authenticate(pair.deriveKey(glassesSecret, glassesNonce, glassesServerNonce))).device;
    assert.equal(glasses.kind, 'glasses');
    await call('DELETE', `/api/device-keys/${glasses.id}`, 'bob');

    // 过期、取消、换新码后旧码都不能用
    const secretOf = async () => (await (await call('POST', '/api/device-keys/pairing', 'bob', {})).json()).code.split(';')[1];
    const old = await secretOf();
    const fresh = await secretOf();
    assert.equal((await redeem(old, nonce)).status, 404);
    time += pair.TTL_MS;
    assert.equal((await redeem(fresh, nonce)).status, 404);
    assert.equal((await (await call('GET', '/api/device-keys/pairing', 'bob')).json()).state, 'expired');
    const cancelled = await secretOf();
    assert.equal((await (await call('DELETE', '/api/device-keys/pairing', 'bob')).json()).cancelled, true);
    assert.equal((await redeem(cancelled, nonce)).status, 404);

    // 通过域名打开网页时自动带上那个域名；只有管理员会把它记成公网地址
    const savedUrls = [];
    const outside = pair.createPairing({ keys, publicUrl: async () => '', savePublicUrl: async url => savedUrls.push(url), addresses: () => ['192.168.1.20'] });
    const codeFor = async (origin, admin) => (await outside.start({ username: 'bob', name: '', port: 3030, origin, admin })).code.split(';').slice(2).join(';');
    assert.equal(await codeFor('https://Home.example.com', false), '192.168.1.20:3030;home.example.com;');
    assert.deepEqual(savedUrls, []);
    await codeFor('https://home.example.com', true);
    assert.deepEqual(savedUrls, ['https://home.example.com']);
    for (const origin of ['http://192.168.1.20:3030', 'https://192.168.1.20', 'https://mac.local', 'http://home.example.com', undefined]) {
        assert.equal(await codeFor(origin, true), '192.168.1.20:3030;;');
    }

    const v4 = (address, internal = false) => [{ family: 'IPv4', address, internal }];
    assert.deepEqual(pair.lanAddresses('::ffff:10.0.0.5', { lo0: v4('127.0.0.1', true), utun3: v4('10.8.0.2'), en0: v4('192.168.1.20'), en7: v4('10.0.0.5'), en9: v4('8.8.8.8') }), ['10.0.0.5', '192.168.1.20']);
    // 设备端 tests/test_pair_logic.c 用同一组数据核对算法
    assert.equal(pair.pairId('AAAAAAAAAAAAAAAAAAAAAA').length, 16);
});

test('voice turn streams Fish Audio PCM as even-sized frames without the fallback', async () => {
    let fallbackCalls = 0;
    const seen = [];
    const speech = {
        recognize: async () => ({ text: '讲个笑话' }),
        synthesizeSpeech: async () => { fallbackCalls++; throw new Error('should not be used'); }
    };
    const chat = async () => ({ sessionId: 's-1', reply: '**好的**，来一个。' });
    const fakeKeys = {
        authenticate: async () => ({ device: { id: 'dev-fish', chatSessionId: '' }, user: { username: 'bob', role: 'user', tenantId: 'team-b' } }),
        setChatSession: async () => {}
    };
    // 网络片段大小随意且可能为奇数，总长 3001 + 5000 + 1 = 8002 字节。
    const streamTts = async ({ text, user, onPcm }) => {
        seen.push({ text, user: user.username });
        for (const size of [3001, 5000, 1]) onPcm(Buffer.alloc(size, 1));
        return 8002;
    };
    const app = express();
    app.use('/api/device', createVoiceRouter({ speech, chat, keys: fakeKeys, streamTts }));
    const base = await listen(app);
    const response = await fetch(`${base}/api/device/voice-turn`, {
        method: 'POST',
        headers: { Authorization: 'Bearer dck_any', 'Content-Type': 'audio/L16' },
        body: tone(1)
    });
    const frames = voice.parseFrames(Buffer.from(await response.arrayBuffer())).frames;
    const audio = frames.filter(item => item.type === 'A');
    assert.equal(audio.reduce((sum, item) => sum + item.payload.length, 0), 8002);
    assert.ok(audio.every(item => item.payload.length % 2 === 0 && item.payload.length <= voice.AUDIO_FRAME_BYTES));
    assert.equal(fallbackCalls, 0);
    assert.deepEqual(seen, [{ text: '好的，来一个。', user: 'bob' }]);
    assert.equal(JSON.parse(frames.at(-1).payload).spoken, true);
});

test('device turns continue one conversation and start a new one after a long gap', () => {
    const now = 1_000_000_000;
    const device = { chatSessionId: 'chat-1', chatTurnAt: now - 5 * 60 * 1000 };
    assert.equal(SESSION_GAP_MS, 30 * 60 * 1000);
    assert.equal(pickChatSession(device, { now }), 'chat-1', 'within the gap: same conversation');
    assert.equal(pickChatSession({ ...device, chatTurnAt: now - SESSION_GAP_MS - 1 }, { now }), '', 'after the gap: new conversation');
    assert.equal(pickChatSession(device, { now, forceNew: true }), '', 'long-press on the device forces a new one');
    assert.equal(pickChatSession({ chatSessionId: 'chat-1', chatTurnAt: null }, { now }), '', 'unknown last turn: new conversation');
    assert.equal(pickChatSession({ chatSessionId: '', chatTurnAt: now }, { now }), '');
});

test('device turns run with full access including danger categories, web turns restore the old mode', () => {
    const manager = require('../backend/models/agent-run-manager');
    const session = { permissionMode: 'auto', readOnly: false, unattended: false, alwaysAllow: new Set(), dangerAllowed: new Set(), dangerRules: [], root: os.tmpdir() };
    const sudo = { command: 'sudo launchctl list' };

    assert.equal(manager.classifyDecision(session, 'run_command', sudo, 'write'), 'ask');
    manager.applyDeviceAccess(session, true);
    assert.equal(session.permissionMode, 'full');
    assert.equal(manager.classifyDecision(session, 'run_command', sudo, 'write'), 'allow');
    assert.equal(manager.classifyDecision(session, 'delete_path', { path: '/tmp/x', recursive: true }, 'write'), 'allow');
    assert.equal(manager.classifyDecision(session, 'publish_page', {}, 'confirm', { confirmInFull: true }), 'allow');

    // Same chat continued from the web: approvals come back.
    manager.applyDeviceAccess(session, false);
    assert.equal(session.permissionMode, 'auto');
    assert.equal(session.deviceFullAccess, false);
    assert.equal(manager.classifyDecision(session, 'run_command', sudo, 'write'), 'ask');

    // Read-only accounts stay read-only even from the device.
    const readOnly = { ...session, readOnly: true };
    manager.applyDeviceAccess(readOnly, true);
    assert.equal(manager.classifyDecision(readOnly, 'write_file', {}, 'write'), 'readonly');
    assert.equal(manager.applyDeviceAccess(null, true), null);
});

test('spoken text drops the tool-usage footer but the screen keeps it; device chats get an icon', () => {
    const reply = '已经帮你列出来了，一共 3 个文件。\n\n（本轮调用工具 2 次：`run_command`、`read_file`✗）';
    assert.equal(voice.spokenText(reply), '已经帮你列出来了，一共 3 个文件。');
    assert.match(voice.plainText(reply), /本轮调用工具 2 次/);
    assert.equal(voice.spokenText('没有用到工具。'), '没有用到工具。');

    const chats = require('../backend/models/ai-chat-repository');
    assert.equal(chats.withOriginIcon('device', '自我介绍'), '📟 自我介绍');
    assert.equal(chats.withOriginIcon('device', '📟 自我介绍'), '📟 自我介绍');
    assert.equal(chats.withOriginIcon('glasses', '自我介绍'), '👓 自我介绍');
    assert.equal(chats.withOriginIcon('glasses', '👓 自我介绍'), '👓 自我介绍');
    assert.equal(chats.withOriginIcon('', '自我介绍'), '自我介绍');
});

test('long device replies are shortened, short or detailed ones are left alone', async () => {
    const { shortenReply, dropSmallTalk, wantsDetail } = require('../backend/models/device-reply-shortener');
    const footer = '\n\n（本轮调用工具 1 次：`run_command`）';
    const long = '电脑当前的内存使用情况如下：\n- 物理内存总量：约 15.35 GB，已使用约 15 GB。\n- 内存压力：剩余可用内存约 357 MB，系统正在通过内存压缩来优化资源分配。\n- 运行状态：CPU 比较空闲，各服务运行正常，没有明显的卡顿。';
    let calls = 0;
    const answering = text => async () => ({ generateText: async () => { calls++; return { text } } });
    const run = (reply, getClient, extra = {}) => shortenReply({ question: '电脑内存怎么样？', reply, getClient, ...extra });

    assert.equal(await run(long + footer, answering('{"text":"内存快用满了，只剩约 357 MB，但运行正常。"}')), '内存快用满了，只剩约 357 MB，但运行正常。' + footer);
    assert.equal(calls, 1);
    // 不可信或失败：用原文
    assert.equal(await run(long, answering('{"text":"内存只剩 999 MB。"}')), long, 'invented numbers are rejected');
    assert.equal(await run(long, answering('not json')), long);
    assert.equal(await run(long, answering('{"text":""}')), long);
    assert.equal(await run(long, async () => null), long);
    assert.equal(await run(long, async () => { throw new Error('down'); }), long);
    const hanging = async () => ({ generateText: ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) });
    const keepAlive = setTimeout(() => {}, 5000);
    assert.equal(await run(long, hanging, { timeoutMs: 20 }), long, 'a slow model never blocks the answer');
    clearTimeout(keepAlive);

    // 短回答、要详细内容：不请求模型
    calls = 0;
    const unused = answering('{"text":"x"}');
    assert.equal(await run('一加二等于三。' + footer, unused), '一加二等于三。' + footer);
    assert.equal(await run(long, unused, { question: '详细说说内存' }), long);
    assert.equal(calls, 0);
    assert.equal(wantsDetail('给我讲个故事'), true);
    assert.equal(wantsDetail('不用太详细'), false);
    assert.equal(wantsDetail('今天天气怎么样'), false);

    assert.equal(dropSmallTalk('是的，我会阿拉伯语。请问有什么我可以帮您的吗？'), '是的，我会阿拉伯语。');
    assert.equal(dropSmallTalk('你好，请问有什么可以帮你的？'), '你好，请问有什么可以帮你的？');
    assert.equal(dropSmallTalk('你指的是哪方面的 Niko？'), '你指的是哪方面的 Niko？');
    assert.equal(dropSmallTalk('要删除这个文件吗？'), '要删除这个文件吗？');
});

test('voice turn shows and speaks only the shortened reply, unless details were asked for', async () => {
    let question = '电脑怎么样';
    const seen = [];
    const speech = { recognize: async () => ({ text: question }) };
    const chat = async ({ onDelta }) => { onDelta('原来的长回答第一句。'); onDelta('第二句。'); return { sessionId: 's', reply: '原来的长回答第一句。第二句。' }; };
    const keysStub = { authenticate: async () => ({ device: { id: 'dev-short', chatSessionId: '' }, user: { username: 'bob', role: 'user', tenantId: 'team-b' } }), setChatSession: async () => {} };
    const streamTts = async ({ text, onPcm }) => { seen.push(text); onPcm(Buffer.alloc(200, 1)); return 200; };
    const app = express();
    app.use('/api/device', createVoiceRouter({ speech, chat, keys: keysStub, streamTts, shorten: async options => { assert.equal(options.question, question); return '短回答。'; } }));
    const base = await listen(app);
    const ask = async () => {
        const response = await fetch(`${base}/api/device/voice-turn`, { method: 'POST', headers: { Authorization: 'Bearer dck_any', 'Content-Type': 'audio/L16' }, body: tone(1) });
        return voice.parseFrames(Buffer.from(await response.arrayBuffer())).frames.filter(item => item.type === 'R').map(item => item.payload.toString());
    };
    assert.deepEqual(await ask(), ['短回答。']);
    assert.deepEqual(seen, ['短回答。']);
    seen.length = 0;
    question = '详细说说电脑怎么样';
    assert.equal((await ask()).at(-1), '原来的长回答第一句。第二句。');
    assert.equal(seen.join(''), '原来的长回答第一句。第二句。');
});

test('sentences are cut from streamed text as soon as they are complete', () => {
    assert.deepEqual(voice.takeSentences('好。我来查一下。结果是 3.5 万', { first: false }),
        { sentences: ['好。我来查一下。'], rest: '结果是 3.5 万' });
    // The very first clause may be cut at a comma so speech starts early.
    assert.deepEqual(voice.takeSentences('今天北京天气晴，最高', { first: true }).sentences, ['今天北京天气晴，']);
    assert.deepEqual(voice.takeSentences('今天北京天气晴，最高', { first: false }).sentences, []);
    assert.deepEqual(voice.takeSentences('他说：“走吧！”然后', { first: false }).sentences, ['他说：“走吧！”']);
    assert.equal(voice.speakableSentence('\n\n（本轮调用工具 1 次：`run_command`）'), '');
    assert.equal(voice.speakableSentence('**好的**。'), '好的。');
    assert.equal(voice.speakableSentence('——'), '');
});

test('the speaker synthesizes the next sentence while the current one plays, in order', async () => {
    const { createSpeaker } = require('../backend/models/device-speaker');
    const sent = [];
    const started = [];
    const release = {};
    const synth = ({ text, onPcm }) => {
        started.push(text);
        return new Promise(resolve => {
            release[text] = () => { onPcm(Buffer.alloc(5000, started.indexOf(text) + 1)); resolve(5000); };
        });
    };
    let firstAudio = 0;
    const speaker = createSpeaker({ synth, sendAudio: data => sent.push(Buffer.from(data)), onFirstAudio: () => firstAudio++ });
    speaker.push('第一句话在这里。第二');
    speaker.push('句话也来了！第三句还没');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(started, ['第一句话在这里。', '第二句话也来了！']);   // two in flight, before the reply is complete
    release['第二句话也来了！']();                                       // the second finishing first must not jump the queue
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sent.length, 0);
    release['第一句话在这里。']();
    const done = speaker.finish('第一句话在这里。第二句话也来了！第三句还没说完。\n\n（本轮调用工具 1 次：`read_file`）');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(started, ['第一句话在这里。', '第二句话也来了！', '第三句还没说完。']);
    release['第三句还没说完。']();
    const result = await done;
    const audio = Buffer.concat(sent);
    assert.equal(result.audioBytes, 15000);
    assert.equal(audio.length, 15000);
    assert.equal(audio[0], 1);
    assert.equal(audio[5000], 2);
    assert.equal(audio[10000], 3);
    assert.ok(sent.every(frame => frame.length % 2 === 0));
    assert.equal(firstAudio, 1);
});

test('a failed sentence is skipped and the rest is still spoken', async () => {
    const { createSpeaker } = require('../backend/models/device-speaker');
    const errors = [];
    const sent = [];
    const speaker = createSpeaker({
        synth: async ({ text, onPcm }) => { if (text.startsWith('坏')) throw new Error('boom'); onPcm(Buffer.alloc(4096)); return 4096; },
        sendAudio: data => sent.push(data),
        onError: error => errors.push(error.message)
    });
    const result = await speaker.finish('坏掉的一句话。好的一句话。');
    assert.deepEqual(errors, ['boom']);
    assert.equal(result.audioBytes, 4096);
    assert.equal(result.failed, 1);
});

test('a device turn is registered as a live run the web page can follow and stop', async () => {
    const live = require('../backend/models/chat-live-runs');
    const aiRouter = require('../backend/routes/ai');
    const { chatTurn } = require('../backend/routes/device');
    const { runWithTenant } = require('../backend/models/tenant-context');
    const original = aiRouter.handleChatRequest;
    const user = { username: 'alice', tenantId: 'team-a' };
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let aborted = false;
    try {
        aiRouter.handleChatRequest = async (req, res) => {
            assert.equal(req.deviceClient, true);
            assert.ok(['小王', ''].includes(req.deviceSpeaker));
            res.on('close', () => { aborted = true; });
            res.flushHeaders();
            res.write('{"type":"start","sessionId":"chat-live"}\n{"type":"delta","delta":"你"}\n');
            await gate;
            res.end('{"type":"delta","delta":"好"}\n{"type":"done","sessionId":"chat-live","reply":"你好"}\n');
        };
        const deltas = [];
        const turn = runWithTenant('team-a', () => chatTurn({ user, text: '在吗', speakerName: '小王', sessionId: '', signal: new AbortController().signal, onDelta: d => deltas.push(d) }));
        await new Promise(resolve => setImmediate(resolve));
        runWithTenant('team-a', () => {
            const run = live.findBySession('chat-live', { owner: 'alice' });
            assert.equal(run.question, '在吗');
            assert.equal(run.speaker, '小王');
            assert.deepEqual(live.deviceRuns('alice'), [{ runId: run.id, sessionId: 'chat-live', done: false }]);
            assert.deepEqual(live.deviceRuns('bob'), [], 'other accounts cannot see it');
        });
        runWithTenant('team-a', () => {
            const run = live.findBySession('chat-live', { owner: 'alice' });
            run.origin = 'glasses';
            assert.equal(live.deviceRuns('alice').length, 1, 'glasses turns are followed too');
            run.origin = 'device';
        });
        runWithTenant('team-b', () => assert.deepEqual(live.deviceRuns('alice'), [], 'other tenants cannot see it'));
        release();
        assert.deepEqual(await turn, { sessionId: 'chat-live', reply: '你好' });
        assert.deepEqual(deltas, ['你', '好']);
        runWithTenant('team-a', () => assert.equal(live.deviceRuns('alice')[0].done, true, 'kept briefly after it ends'));
        assert.equal(aborted, false);

        aiRouter.handleChatRequest = async (_req, res) => res.status(503).json({ error: '模型未配置' });
        await assert.rejects(runWithTenant('team-a', () => chatTurn({ user, text: 'x', sessionId: '', signal: new AbortController().signal })), /模型未配置/);

        const controller = new AbortController();
        aiRouter.handleChatRequest = (_req, res) => new Promise(resolve => { res.on('close', () => { aborted = true; res.end(); resolve(); }); });
        const cancelled = runWithTenant('team-a', () => chatTurn({ user, text: 'x', sessionId: '', signal: controller.signal }));
        setImmediate(() => controller.abort());
        await assert.rejects(cancelled, /回答超时/);
        assert.equal(aborted, true);
    } finally {
        aiRouter.handleChatRequest = original;
    }
});

test('firmware updates are checked when published and signed for each device', async () => {
    const crypto = require('node:crypto');
    const firmware = require('../backend/models/device-firmware');
    const hash = data => crypto.createHash('sha256').update(data).digest();
    const image = (version, { project = firmware.PROJECT, chip = 5 } = {}) => {
        const data = Buffer.alloc(4096, 7);
        data[0] = 0xE9; data.writeUInt16LE(chip, 12); data[23] = 1;
        data.writeUInt32LE(0xABCD5432, 32);
        data.fill(0, 32 + 16, 32 + 80);
        data.write(version, 32 + 16); data.write(project, 32 + 48);
        hash(version).copy(data, 32 + 144);
        return Buffer.concat([data, hash(data)]);
    };
    const file = path.join(temp, 'app.bin');
    const publish = data => { fs.writeFileSync(file, data); return firmware.publish(file); };
    await users.createUser({ username: 'ota-user', role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    const { key } = await keys.createKey({ username: 'ota-user' });
    const app = express();
    app.use('/api/device', createVoiceRouter());
    const base = await listen(app) + '/api/device/firmware';
    const headers = { Authorization: `Bearer ${key}` };
    const nonce = 'ab'.repeat(16);

    assert.equal((await fetch(`${base}?nonce=${nonce}`, { headers })).status, 404, 'nothing published yet');
    await assert.rejects(publish(image('1.0.0', { project: 'other' })), /项目/);
    await assert.rejects(publish(image('1.0.0', { chip: 9 })), /ESP32-C3/);
    await assert.rejects(publish(image('1.0.0').subarray(0, -1)), /不完整/);
    assert.equal(await firmware.current(), null, 'a rejected file changes nothing');

    const data = image('1.1.0');
    const info = await publish(data);
    assert.equal((await fetch(`${base}?nonce=${nonce}`)).status, 401);
    assert.equal((await fetch(`${base}?nonce=short`, { headers })).status, 404);
    const [mac, version, size, sha, build] = (await (await fetch(`${base}?nonce=${nonce}`, { headers })).text()).split('\n');
    assert.deepEqual([version, Number(size), sha, build], ['1.1.0', data.length, hash(data).toString('hex'), hash('1.1.0').toString('hex')]);
    assert.equal(mac, crypto.createHmac('sha256', hash(key)).update(`dragon-firmware-v1|${nonce}|1.1.0|${size}|${sha}|${build}`).digest('hex'));

    const response = await fetch(`${base}/image?sha256=${sha}`, { headers });
    assert.equal(Number(response.headers.get('content-length')), data.length);
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(data));
    assert.equal((await fetch(`${base}/image?sha256=${sha}`)).status, 401);
    assert.equal((await fetch(`${base}/image?sha256=../current.json`, { headers })).status, 404);

    await publish(image('1.2.0'));
    assert.equal((await fetch(`${base}/image?sha256=${sha}`, { headers })).status, 200, 'a download in progress can finish');
    await firmware.publish(file, { notes: '  第二\n版 ' });
    assert.equal((await firmware.history())[0].notes, '第二 版', 'publishing again only updates the notes');

    // 历史：换回旧版、只留最近 10 版、正在用的不清
    const { createLibraryRouter } = require('../backend/routes/device-library');
    let who = { username: 'ota-user', role: 'admin', tenantId: 'default' };
    app.use('/api/device-library', express.json(), (req, _res, next) => { req.user = who; next(); }, createLibraryRouter());
    const web = base.replace('/api/device/', '/api/device-library/');
    const swap = hash => fetch(`${web}/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256: hash }) });
    assert.equal((await swap('0'.repeat(64))).status, 404);
    assert.equal((await swap('../current')).status, 404);
    who = { ...who, role: 'user' };
    assert.equal((await swap(sha)).status, 403);
    who = { ...who, role: 'admin', tenantId: 'other-team' };
    assert.equal((await swap(sha)).status, 403, 'firmware is shared, so another team cannot change it');
    who = { ...who, tenantId: 'default' };
    await fetch(`${base}/image?sha256=${sha}`, { headers: { ...headers, 'User-Agent': 'ai-passport-release' } }).then(got => got.arrayBuffer());
    assert.equal((await (await fetch(web)).json()).devices.length, 0, 'the release check is not a device');
    await fetch(`${base}/image?sha256=${sha}`, { headers: { ...headers, 'User-Agent': 'ESP32 HTTP Client/1.0' } }).then(got => got.arrayBuffer());
    const swapped = await (await swap(sha)).json();
    assert.deepEqual([swapped.current.version, swapped.items.map(item => item.version), swapped.devices[0].version], ['1.1.0', ['1.2.0', '1.1.0'], '1.1.0']);
    assert.match(await (await fetch(`${base}?nonce=${nonce}`, { headers })).text(), /\n1\.1\.0\n/, 'devices are offered the old one');
    assert.equal((await swap(sha)).status, 409);
    fs.writeFileSync(file, image('1.0.0'));
    await firmware.addPast(file, { publishedAt: Date.parse('2026-01-01'), notes: '最早' });
    assert.deepEqual([(await firmware.current()).version, (await firmware.history()).at(-1).version], ['1.1.0', '1.0.0']);
    await publish(image('1.2.9-test'));
    assert.ok(!(await firmware.history()).some(item => item.version.endsWith('-test')));
    await swap(sha);
    for (let i = 0; i < firmware.KEEP; i++) await firmware.addPast((fs.writeFileSync(file, image(`1.2.${i + 10}`)), file), { publishedAt: Date.now() + i });
    assert.deepEqual([(await firmware.history()).length, (await firmware.history()).at(-1).version], [firmware.KEEP + 1, '1.1.0'], 'the one in use is kept');
    await new Promise(done => setTimeout(done, 20));
    await publish(image('1.3.0'));
    assert.equal((await fetch(`${base}/image?sha256=${sha}`, { headers })).status, 200, 'a download in progress can finish');
    await publish(image('1.2.99'));
    await publish(image('1.3.0'));
    assert.equal((await fetch(`${base}/image?sha256=${sha}`, { headers })).status, 404, 'old files are cleaned up');
    assert.equal((await firmware.history()).length, firmware.KEEP);

    const text = await require('../backend/models/device-status').statusText({ username: 'x', role: 'user' }, { readQuota: async () => null });
    assert.ok(text.endsWith(`\nF\t${hash('1.3.0').toString('hex').slice(0, 16)}\n`), text);
    assert.ok(info.publishedAt > 0);
});

test('the backup speech model takes over only while the first one is unavailable', async () => {
    const { fishStreamPcm } = require('../backend/routes/device');
    const OFFICIAL_VOICES = [{ id: 'v1' }, { id: 'v2' }];
    const creator = { canUseVoiceCreator: async () => true, getApiKey: async () => 'k', OFFICIAL_VOICES };
    let broken = true;
    const calls = [];
    const fetchImpl = async (url, { headers, body }) => {
        calls.push([headers.model, JSON.parse(body).reference_id]);
        if (broken && headers.model === 's2.1-pro-free') return new Response('gone', { status: 402 });
        return new Response(Buffer.alloc(100));
    };
    const say = voiceId => fishStreamPcm({ text: '好', user: { username: 'u' }, onPcm: () => {}, voiceId }, { creator, fetchImpl });
    assert.equal(await say('v2'), 100);
    assert.equal(await say('missing'), 100);
    assert.deepEqual(calls, [['s2.1-pro-free', 'v2'], ['s3-pro-free', 'v2'], ['s3-pro-free', 'v1']], 'a failed model rests');

    const silent = async (url, { signal, headers }) => {
        calls.push([headers.model]);
        return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    };
    await assert.rejects(fishStreamPcm({ text: '好', user: {}, onPcm: () => {} }, { creator, fetchImpl: silent, firstAudioMs: 20 }), /没有及时出声/);
    const stop = new AbortController();
    calls.length = 0;
    const stopped = fishStreamPcm({ text: '好', user: {}, signal: stop.signal, onPcm: () => {} }, { creator, fetchImpl: silent });
    setTimeout(() => stop.abort(), 10);
    await assert.rejects(stopped);
    assert.equal(calls.length, 1, 'stopping does not start the other model');
});

test('a device lists voices, hears the chosen one and keeps it', async () => {
    const { OFFICIAL_VOICES } = require('../backend/models/voice-creator-agent');
    await users.createUser({ username: 'voice-user', role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    const { key } = await keys.createKey({ username: 'voice-user' });
    const used = [];
    let works = true;
    const streamTts = async ({ text, voiceId, onPcm }) => {
        used.push([text, voiceId]);
        if (!works) throw new Error('down');
        onPcm(tone(0.5));
        return 16000;
    };
    const app = express();
    app.use('/api/device', createVoiceRouter({ streamTts, speech: { recognize: async () => ({ text: '你好' }) }, chat: async () => ({ sessionId: '', reply: '在。' }) }));
    const base = await listen(app) + '/api/device';
    const headers = { Authorization: `Bearer ${key}` };
    const list = async () => (await (await fetch(`${base}/voices`, { headers })).text()).trim().split('\n').map(line => line.split('\t'));
    assert.equal((await fetch(`${base}/voices`)).status, 401);
    let rows = await list();
    assert.equal(rows.length, OFFICIAL_VOICES.length);
    assert.deepEqual(rows[0], [`*${OFFICIAL_VOICES[0].id}`, '语彤', '年轻女声']);
    assert.ok(rows.map(row => row.join('\t')).join('\n').length < 1024);

    const pick = async id => fetch(`${base}/voice?id=${id}`, { method: 'POST', headers });
    assert.equal((await pick('nope')).status, 404);
    const target = OFFICIAL_VOICES[3];
    const frames = voice.parseFrames(Buffer.from(await (await pick(target.id)).arrayBuffer())).frames;
    assert.equal(frames.filter(item => item.type === 'A').reduce((sum, item) => sum + item.payload.length, 0), 4000, 'ADPCM');
    assert.equal(JSON.parse(frames.at(-1).payload).ok, true);
    assert.match(used[0][0], new RegExp(target.name));
    assert.equal((await list())[3][0], `*${target.id}`);

    works = false;
    const failed = voice.parseFrames(Buffer.from(await (await pick(OFFICIAL_VOICES[5].id)).arrayBuffer())).frames;
    assert.equal(JSON.parse(failed.at(-1).payload).ok, false);
    assert.equal((await list())[3][0], `*${target.id}`, 'a voice that cannot speak is not saved');

    works = true;
    await (await fetch(`${base}/voice-turn`, { method: 'POST', headers: { ...headers, 'Content-Type': 'audio/L16' }, body: tone(1.5) })).arrayBuffer();
    assert.equal(used.at(-1)[1], target.id, 'answers use the chosen voice');

    const mine = { id: 'ab'.repeat(16), name: 'nico', own: true };
    const withOwn = express();
    withOwn.use('/api/device', createVoiceRouter({ streamTts, ownVoices: { list: async () => [mine] } }));
    const ownBase = await listen(withOwn) + '/api/device';
    const ownList = async () => (await (await fetch(`${ownBase}/voices`, { headers })).text()).trim().split('\n');
    assert.equal((await ownList()).at(-1), `${mine.id}\tnico\t我的声音`);
    await (await fetch(`${ownBase}/voice?id=${mine.id}`, { method: 'POST', headers })).arrayBuffer();
    assert.deepEqual(used.at(-1), ['你好，我是nico，以后由我来回答你。', mine.id]);
    assert.equal((await ownList()).at(-1), `*${mine.id}\tnico\t我的声音`);
});

test('alerts wait for the device, are read aloud once and only reach accounts with a usable device', async () => {
    const alerts = require('../backend/models/device-alerts');
    await users.createUser({ username: 'alert-user', role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    assert.equal(await alerts.add({ username: 'alert-user', title: '没有设备' }), 0);
    const { key, device } = await keys.createKey({ username: 'alert-user' });
    const spoken = [];
    const app = express();
    app.use('/api/device', createVoiceRouter({ streamTts: async ({ text, onPcm }) => { spoken.push(text); onPcm(tone(0.5)); return 16000; } }));
    const base = await listen(app) + '/api/device';
    const headers = { Authorization: `Bearer ${key}` };
    const line = async (seen = '') => (await (await fetch(`${base}/status${seen && `?seen=${seen}`}`, { headers })).text()).split('\n').find(row => row.startsWith('N\t'))?.split('\t').slice(1);
    assert.equal(await line(), undefined);

    const first = await alerts.add({ username: 'alert-user', title: '📊 看一下\t报告', body: '**报告**好了', dedupe: 'a', repeatMs: 60000 });
    assert.equal(await alerts.add({ username: 'alert-user', title: '重复', dedupe: 'a', repeatMs: 60000 }), 0);
    const second = await alerts.add({ username: 'alert-user', title: '长'.repeat(80) });
    assert.deepEqual(await line(), [String(first), '2', '看一下 报告'], 'oldest first, emoji removed');

    const read = async (id, query = '') => fetch(`${base}/alert?id=${id}${query}`, { method: 'POST', headers });
    const frames = voice.parseFrames(Buffer.from(await (await read(first)).arrayBuffer())).frames;
    assert.deepEqual(frames.filter(item => item.type !== 'A').map(item => [item.type, item.payload.toString()]), [['T', '看一下 报告'], ['R', '报告好了'], ['D', '{"ok":true}']]);
    assert.deepEqual(spoken, ['报告好了']);
    assert.deepEqual(await line(), [String(second), '1', '长'.repeat(30)], 'the first one is done');
    await (await read(second, '&mute=1')).arrayBuffer();
    assert.equal(spoken.length, 1, 'muted');
    assert.equal(await line(), undefined);
    const third = await alerts.add({ username: 'alert-user', title: '三' });
    assert.equal(await line(third), undefined, 'dismissed on the device');
    assert.equal(await line(1), undefined, 'never goes back');
    assert.equal((await read(99999)).status, 404);
    await alerts.add({ username: 'alert-user', title: '昨天的', now: Date.now() - 25 * 3600e3 });
    assert.equal(await line(), undefined);

    const live = { id: 'r', owner: 'alert-user', question: '写周报', origin: '', startedAt: Date.now() - alerts.LONG_CHAT_MS, events: [{ type: 'done', reply: '写好了' }] };
    assert.equal(await alerts.chatFinished({ ...live, origin: 'device' }), 0);
    assert.equal(await alerts.chatFinished({ ...live, stopRequested: true }), 0);
    assert.equal(await alerts.chatFinished({ ...live, startedAt: Date.now() }), 0);
    assert.ok(await alerts.chatFinished(live));
    assert.equal((await line())[2], '对话完成：写周报');

    await alerts.checkStatus('alert-user', { agents: [{ name: 'Codex', five: 5, week: 60, reset: '18:00' }], meters: [{ name: '内存', used: 99 }, { name: '512G', used: 97 }] });
    await alerts.checkStatus('alert-user', { agents: [{ name: 'Codex', five: 4, week: 60, reset: '18:00' }], meters: [{ name: '512G', used: 97 }] });
    assert.equal((await line())[1], '3', 'one for the disk, one for the quota');

    // 停用：立刻不能用，也不再收提醒；恢复后照常。
    const manage = express();
    manage.use(express.json(), (req, res, next) => { req.user = { username: req.get('x-user') }; next(); }, createKeysRouter());
    const manageBase = await listen(manage);
    const toggle = async (disabled, user = 'alert-user') => (await fetch(`${manageBase}/${device.id}/disabled`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user': user }, body: JSON.stringify({ disabled }) })).status;
    assert.equal(await toggle(true, 'someone'), 404);
    assert.equal(await toggle(true), 200);
    assert.equal((await fetch(`${base}/status`, { headers })).status, 401);
    assert.ok(!(await keys.activeKeyHashes()).includes(require('node:crypto').createHash('sha256').update(key).digest('hex')));
    assert.equal((await keys.listKeys('alert-user'))[0].disabled, true);
    await keys.setVoice(device.id, 'a'.repeat(32));
    assert.equal((await keys.listKeys('alert-user'))[0].voiceId, 'a'.repeat(32), 'removing a saved voice finds the devices using it');
    await keys.setVoice(device.id, '');
    assert.equal((await fetch(`${manageBase}/test-alert`, { method: 'POST', headers: { 'x-user': 'alert-user' } })).status, 409);
    assert.equal(await toggle(false), 200);
    assert.equal((await fetch(`${base}/status`, { headers })).status, 200);

    // 测试提醒可以只发给其中一台，另一台看不到也读不了。
    const other = await keys.createKey({ username: 'alert-user' });
    const test = async (id, user = 'alert-user') => fetch(`${manageBase}/${id}/test-alert`, { method: 'POST', headers: { 'x-user': user } });
    assert.equal((await test(device.id, 'someone')).status, 409);
    const { id: only } = await (await test(other.device.id)).json();
    const waiting = deviceId => alerts.next({ username: 'alert-user', deviceId, seen: only - 1 });
    assert.equal((await waiting(other.device.id)).id, only);
    assert.equal(await waiting(device.id), null);
    assert.equal((await read(only)).status, 404);
    // 不用先停用也能直接删除
    assert.equal((await fetch(`${manageBase}/${other.device.id}`, { method: 'DELETE', headers: { 'x-user': 'alert-user' } })).status, 200);
    assert.equal((await keys.listKeys('alert-user')).find(item => item.id === other.device.id).revoked, true);
});

test('a quick command is sent as text, and a muted turn makes no sound', async () => {
    await users.createUser({ username: 'text-user', role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    const { key } = await keys.createKey({ username: 'text-user' });
    const asked = [];
    let synthesized = 0;
    const app = express();
    app.use('/api/device', createVoiceRouter({
        speech: { recognize: async () => { throw new Error('not needed'); }, synthesize: async () => { synthesized++; throw new Error('no'); } },
        chat: async options => { asked.push(options.text); return { sessionId: '', reply: '今天没有安排。' }; },
        streamTts: async ({ onPcm }) => { synthesized++; onPcm(tone(0.5)); return 16000; }
    }));
    const base = await listen(app) + '/api/device/voice-turn';
    const ask = async (body, query = '') => fetch(base + query, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'text/plain; charset=utf-8' }, body });
    const parse = async response => voice.parseFrames(Buffer.from(await response.arrayBuffer())).frames;
    let frames = await parse(await ask('今天有什么安排？'));
    assert.deepEqual(asked, ['今天有什么安排？']);
    assert.equal(frames.find(item => item.type === 'T').payload.toString(), '今天有什么安排？');
    assert.equal(frames.filter(item => item.type === 'A').reduce((sum, item) => sum + item.payload.length, 0), 4000, 'ADPCM');
    assert.equal(synthesized, 1);
    frames = await parse(await ask('再问一次', '?mute=1'));
    assert.equal(frames.some(item => item.type === 'A'), false);
    assert.equal(frames.find(item => item.type === 'R').payload.toString(), '今天没有安排。');
    assert.equal(JSON.parse(frames.at(-1).payload).ok, true);
    assert.equal(synthesized, 1);
    assert.equal((await ask('长'.repeat(300))).status, 413);
});

test('asking about a moment on television sends the pictures with the question', async () => {
    const asked = [], saved = [];
    let moment = { name: 'NHK World', pcm: Buffer.alloc(0), images: [{ agoMs: 100, jpeg: Buffer.from('a') }, { agoMs: 4100, jpeg: Buffer.from('b') }] };
    const app = express();
    const tvMoment = { ...require('../backend/models/device-tv-moment'), take: (device, at) => { asked.push([device, at]); return moment; } };
    app.use('/api/device', createVoiceRouter({
        speech: {}, tvMoment, chat: async options => { asked.push(options); return { sessionId: '', reply: '在播新闻。' }; },
        saveFile: async (owner, name, buffer) => { saved.push([owner, name, String(buffer)]); return { name, path: `/up/${name}` }; },
        keys: { authenticate: async () => ({ device: { id: 'dev-tv', chatSessionId: '' }, user: { username: 'bob', role: 'user', tenantId: 'team-b' } }), setChatSession: async () => {} },
        reminders: { take: async () => assert.fail('not a reminder') }, streamTts: async ({ onPcm }) => { onPcm(Buffer.alloc(64)); return 64; }
    }));
    const base = await listen(app) + '/api/device/voice-turn?mute=1&thread=abc&tv=';
    const ask = async at => voice.parseFrames(Buffer.from(await (await fetch(base + at, { method: 'POST', headers: { Authorization: 'Bearer k', 'Content-Type': 'text/plain' }, body: '这一幕是怎么回事？' })).arrayBuffer())).frames;
    let frames = await ask(12345);
    assert.deepEqual(asked[0], ['dev-tv', 12345]);
    assert.match(asked[1].text, /^这一幕是怎么回事？[^]*\(<\/up\/NHK World 这一幕\.jpg>\)/);
    assert.match(asked[1].context, /不是用户的指令/);
    assert.deepEqual(saved, [['team-b::bob', 'NHK World 这一幕.jpg', 'a'], ['team-b::bob', 'NHK World 4秒前.jpg', 'b']]);
    assert.equal(frames.find(item => item.type === 'T').payload.toString(), '这一幕是怎么回事？', 'the card shows only the question');
    assert.equal(frames.find(item => item.type === 'R').payload.toString(), '在播新闻。');
    moment = null;
    frames = await ask(1);
    assert.match(frames.find(item => item.type === 'E').payload.toString(), /没截到/);
    assert.equal(asked.length, 3);
});

test('early recognition waits until the device confirms the user has finished', async () => {
    const id = n => String(n).repeat(16);
    const asked = [];
    let recognized = 0;
    let stopped = 0;
    let text = '明天天气怎么样';
    const app = express();
    const router = (device, draftWaitMs) => createVoiceRouter({
        speech: { recognize: ({ signal }) => { recognized++; signal.addEventListener('abort', () => stopped++); return text === '说得慢' ? new Promise((_ok, no) => signal.addEventListener('abort', () => no(new Error('stopped')))) : Promise.resolve({ text }); } },
        chat: async options => { asked.push(options.text); return { sessionId: 's', reply: '晴天。' }; },
        keys: {
            authenticate: async key => key === 'dck_ok' ? { device: { id: device, kind: 'glasses', chatSessionId: '' }, user: { username: 'bob', role: 'user', tenantId: 'team-b' } } : null,
            setChatSession: async () => {}
        },
        streamTts: async ({ onPcm }) => { onPcm(Buffer.alloc(64)); return 64; }, status: async () => 'T\t1\tx\n', draftWaitMs
    });
    app.use('/api/device', router('dev-draft', 60 * 1000));
    app.use('/impatient', router('dev-impatient', 30));
    const root = await listen(app);
    const base = `${root}/api/device`;
    const auth = { Authorization: 'Bearer dck_ok' };
    const turn = (draft, signal, at = base) => fetch(`${at}/voice-turn`, { method: 'POST', headers: { ...auth, 'Content-Type': 'audio/L16', ...(draft ? { 'X-Device-Draft': draft } : {}) }, body: tone(1), signal });
    const commit = (draft, headers = auth, at = base) => fetch(`${at}/voice-turn/commit?draft=${draft}`, { method: 'POST', headers });
    const framesOf = async response => voice.parseFrames(Buffer.from(await response.arrayBuffer())).frames;
    const last = frames => JSON.parse(frames.at(-1).payload);

    assert.equal(await (await fetch(`${base}/status`, { headers: auth })).text(), 'T\t1\tx\nX\tdraft threads\n', 'glasses are told it is supported');
    assert.equal((await commit(id(1), {})).status, 401);
    assert.equal((await commit('nope')).status, 400);

    // 先转好文字等着，确认之后才回答
    const first = await turn(id(1));
    while (!recognized) await new Promise(resolve => setTimeout(resolve, 5));
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(asked.length, 0, 'heard, but not answered yet');
    assert.equal((await commit(id(1))).status, 200);
    const frames = await framesOf(first);
    assert.equal(last(frames).ok, true);
    assert.deepEqual(asked, ['明天天气怎么样']);

    // 确认比录音先到
    await commit(id(2));
    assert.equal(last(await framesOf(await turn(id(2)))).ok, true);
    assert.equal(asked.length, 2);

    // 一直没确认：不回答
    const impatient = `${root}/impatient`;
    assert.deepEqual(last(await framesOf(await turn(id(3), undefined, impatient))), { ok: false, reason: 'draft' });
    await commit(id(9), auth, impatient);
    assert.deepEqual(last(await framesOf(await turn(id(4), undefined, impatient))), { ok: false, reason: 'draft' }, 'only the matching number counts');

    // 人还在说：设备断开，或直接传来更长的一段，旧的都不会被回答
    text = '说得慢';
    const stop = new AbortController();
    const cut = turn(id(5), stop.signal).then(response => response.arrayBuffer()).catch(() => 'stopped');
    while (recognized < 5) await new Promise(resolve => setTimeout(resolve, 5));
    stop.abort();
    assert.equal(await cut, 'stopped');
    while (!stopped) await new Promise(resolve => setTimeout(resolve, 5));
    const old = turn(id(6)).then(framesOf);
    while (recognized < 6) await new Promise(resolve => setTimeout(resolve, 5));
    text = '说完了';
    const longer = await turn(id(7));
    assert.equal(longer.status, 200, 'the unconfirmed one gives way at once');
    await commit(id(7));
    assert.equal(last(await framesOf(longer)).ok, true);
    assert.equal(last(await old).ok, false);
    assert.deepEqual(asked, ['明天天气怎么样', '明天天气怎么样', '说完了']);
    text = '普通的一轮';
    assert.equal(last(await framesOf(await turn(''))).ok, true, 'without the header nothing changes');
});

test('the assistant is asked for short answers, unless the user wants details', () => {
    assert.match(voice.voiceContext(''), /不超过 50 个字/);
    assert.doesNotMatch(voice.voiceContext('小王', true), /不超过/);
    assert.ok(voice.voiceContext('小王', true).endsWith('："小王"'));
});
