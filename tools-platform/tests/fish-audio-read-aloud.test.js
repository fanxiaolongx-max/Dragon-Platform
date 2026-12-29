'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-read-aloud-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');

const express = require('../backend/node_modules/express');
const { runWithTenant } = require('../backend/models/tenant-context');
const fishTts = require('../backend/models/fish-audio-tts');
const speech = require('../backend/models/ai-speech');
const voiceCreator = require('../backend/models/voice-creator-agent');
const shortener = require('../backend/models/device-reply-shortener');
const speechRouter = require('../backend/routes/ai-speech');

const root = path.join(__dirname, '..');

test.after(() => {
    fishTts.resetModelCooldowns();
    fs.rmSync(sandbox, { recursive: true, force: true });
});

test('cleanReadAloudText keeps multilingual content (Arabic/Chinese/English) and strips markdown & tool footer', () => {
    const arabic = 'وعليكم السلام ورحمة الله وبركاته، أهلاً بك! كيف يمكنني مساعدتك اليوم؟';
    assert.equal(fishTts.cleanReadAloudText(arabic), arabic);

    const mixed = [
        '## 结论',
        '当前**一切正常**，详情见 [报告](https://example.com/a)。',
        '```js\nconsole.log("ignore code");\n```',
        '（本轮调用工具 2 次：`run_command`、`read_file`）'
    ].join('\n');
    const cleaned = fishTts.cleanReadAloudText(mixed);
    assert.match(cleaned, /结论/);
    assert.match(cleaned, /一切正常/);
    assert.doesNotMatch(cleaned, /https?:\/\//);
    assert.doesNotMatch(cleaned, /console\.log/);
    assert.doesNotMatch(cleaned, /本轮调用工具/);

    assert.equal(fishTts.cleanReadAloudText('   --- *** ...   '), '');
    assert.equal(fishTts.cleanReadAloudText('```js\n1+1\n```'), '');
});

test('getReadAloudStatus strictly gates non-admins without voice-creator and returns 12 voices when allowed + configured', async () => {
    const denied = await fishTts.getReadAloudStatus(
        { username: 'viewer1', role: 'viewer' },
        {
            creator: {
                OFFICIAL_VOICES: voiceCreator.OFFICIAL_VOICES,
                canUseVoiceCreator: async () => false,
                getApiKey: async () => { throw new Error('must not read key when forbidden'); }
            }
        }
    );
    assert.deepEqual(denied, {
        enabled: false,
        allowed: false,
        hasKey: false,
        provider: 'fish-audio',
        voices: [],
        defaultVoiceId: '',
        selectedVoiceId: ''
    });

    const missingKey = await fishTts.getReadAloudStatus(
        { username: 'admin', role: 'admin' },
        {
            creator: {
                OFFICIAL_VOICES: voiceCreator.OFFICIAL_VOICES,
                canUseVoiceCreator: async () => true,
                getApiKey: async () => ''
            }
        }
    );
    assert.equal(missingKey.enabled, false);
    assert.equal(missingKey.allowed, true);
    assert.equal(missingKey.hasKey, false);
    assert.equal(missingKey.voices.length, voiceCreator.OFFICIAL_VOICES.length);

    const allowed = await fishTts.getReadAloudStatus(
        { username: 'admin', role: 'admin' },
        {
            creator: {
                OFFICIAL_VOICES: voiceCreator.OFFICIAL_VOICES,
                canUseVoiceCreator: async () => true,
                getApiKey: async () => 'fish-test-key'
            }
        }
    );
    assert.equal(allowed.enabled, true);
    assert.equal(allowed.allowed, true);
    assert.equal(allowed.hasKey, true);
    assert.equal(allowed.provider, 'fish-audio');
    assert.equal(allowed.voices.length, 12);
    assert.equal(allowed.defaultVoiceId, voiceCreator.OFFICIAL_VOICES.find(v => v.isDefault).id);
});

test('synthesizeFishStream enforces 403/400/503 and fails over from s2.1-pro-free to s3-pro-free seamlessly', async () => {
    fishTts.resetModelCooldowns();
    const fakeCreator = (opts = {}) => ({
        OFFICIAL_VOICES: voiceCreator.OFFICIAL_VOICES,
        canUseVoiceCreator: async () => opts.allowed !== false,
        getApiKey: async () => (opts.key === undefined ? 'fish-key-123' : opts.key)
    });

    await assert.rejects(
        fishTts.synthesizeFishStream({ text: '你好', user: { username: 'u1' } }, { creator: fakeCreator({ allowed: false }) }),
        err => err.code === 'VOICE_CREATOR_FORBIDDEN' && err.statusCode === 403
    );

    await assert.rejects(
        fishTts.synthesizeFishStream({ text: '   ', user: { username: 'admin' } }, { creator: fakeCreator() }),
        err => err.code === 'AI_SPEECH_SYNTHESIS_EMPTY' && err.statusCode === 400
    );

    await assert.rejects(
        fishTts.synthesizeFishStream({ text: '你好', user: { username: 'admin' } }, { creator: fakeCreator({ key: '' }) }),
        err => err.code === 'FISH_AUDIO_NOT_CONFIGURED' && err.statusCode === 503
    );

    const calledModels = [];
    const seenPayloads = [];
    const fetchImpl = async (url, init) => {
        assert.equal(url, fishTts.FISH_TTS_URL);
        assert.equal(init.headers.Authorization, 'Bearer fish-key-123');
        calledModels.push(init.headers.model);
        seenPayloads.push(JSON.parse(init.body));
        if (init.headers.model === 's2.1-pro-free') {
            return new Response('rate limited', { status: 429 });
        }
        const chunks = [Buffer.from('ID3-chunk-1-'), Buffer.from('mp3-chunk-2')];
        const body = new ReadableStream({
            start(controller) {
                for (const c of chunks) controller.enqueue(c);
                controller.close();
            }
        });
        return new Response(body, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    };

    const out = await fishTts.synthesizeFishStream(
        { text: 'وعليكم السلام', voice: '梓轩', user: { username: 'admin' } },
        { creator: fakeCreator(), fetchImpl }
    );
    assert.deepEqual(calledModels, ['s2.1-pro-free', 's3-pro-free']);
    assert.equal(out.provider, 'fish-audio');
    assert.equal(out.model, 's3-pro-free');
    assert.equal(out.voiceName, '梓轩');
    assert.equal(out.mimeType, 'audio/mpeg');
    assert.equal(seenPayloads[1].reference_id, out.voiceId);
    assert.equal(seenPayloads[1].text, 'وعليكم السلام');

    const parts = [out.firstChunk];
    for await (const chunk of out.rest()) parts.push(chunk);
    assert.equal(Buffer.concat(parts).toString('utf8'), 'ID3-chunk-1-mp3-chunk-2');

    // Second call skips s2.1-pro-free because it is in cooldown
    calledModels.length = 0;
    const second = await fishTts.synthesizeFishStream(
        { text: 'Hello', user: { username: 'admin' } },
        { creator: fakeCreator(), fetchImpl }
    );
    assert.deepEqual(calledModels, ['s3-pro-free']);
    assert.equal(second.model, 's3-pro-free');
    fishTts.resetModelCooldowns();
});

test('HTTP /speech/read-aloud enforces auth + 403 without fallback, streams MP3 for allowed users, and falls back only on transient upstream failure', async () => {
    const origStatus = fishTts.getReadAloudStatus;
    const origSynth = fishTts.synthesizeFishStream;
    const origFallback = speech.synthesizeSpeech;

    let fallbackCalls = 0;
    speech.synthesizeSpeech = async ({ text }) => {
        fallbackCalls += 1;
        return {
            audio: Buffer.from(`WAV:${text}`),
            mimeType: 'audio/wav',
            model: 'gemini-fallback',
            voice: 'Kore'
        };
    };

    fishTts.getReadAloudStatus = async user => {
        if (user?.role === 'admin') {
            return {
                enabled: true,
                allowed: true,
                hasKey: true,
                provider: 'fish-audio',
                voices: [{ id: 'v1', name: '语彤', isDefault: true }],
                defaultVoiceId: 'v1'
            };
        }
        return {
            enabled: false,
            allowed: false,
            hasKey: false,
            provider: 'fish-audio',
            voices: [],
            defaultVoiceId: ''
        };
    };

    fishTts.synthesizeFishStream = async ({ text, user }) => {
        if (user?.role !== 'admin') {
            throw Object.assign(new Error('当前账号未开放语音朗读能力'), { code: 'VOICE_CREATOR_FORBIDDEN', statusCode: 403 });
        }
        if (text === '__boom__') {
            throw Object.assign(new Error('Fish Audio 502'), { code: 'FISH_AUDIO_UPSTREAM', statusCode: 502 });
        }
        return {
            provider: 'fish-audio',
            model: 's2.1-pro-free',
            voiceId: 'v1',
            voiceName: '语彤',
            mimeType: 'audio/mpeg',
            firstChunk: Buffer.from('MP3-HEAD:'),
            async *rest() {
                yield Buffer.from(text);
            }
        };
    };

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        if (req.headers['x-user']) {
            req.user = { username: req.headers['x-user'], role: req.headers['x-role'] || 'viewer' };
        }
        runWithTenant('default', next);
    });
    app.use('/speech', speechRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
        // 1. Unauthenticated -> 401
        assert.equal((await fetch(`${base}/speech/read-aloud`)).status, 401);
        assert.equal((await fetch(`${base}/speech/read-aloud`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: 'hi' })
        })).status, 401);

        // 2. Non-admin without voice-creator -> enabled: false & POST returns 403 WITHOUT fallback
        const viewerStatus = await (await fetch(`${base}/speech/read-aloud`, { headers: { 'x-user': 'bob', 'x-role': 'viewer' } })).json();
        assert.equal(viewerStatus.enabled, false);
        assert.equal(viewerStatus.allowed, false);

        const forbiddenRes = await fetch(`${base}/speech/read-aloud`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-user': 'bob', 'x-role': 'viewer' },
            body: JSON.stringify({ text: '不应被降级朗读' })
        });
        assert.equal(forbiddenRes.status, 403);
        const forbiddenJson = await forbiddenRes.json();
        assert.equal(forbiddenJson.code, 'VOICE_CREATOR_FORBIDDEN');
        assert.equal(fallbackCalls, 0, 'forbidden non-admin MUST NOT fall back to cloud TTS');

        // 3. Admin / authorized -> enabled: true & POST streams audio/mpeg
        const adminStatus = await (await fetch(`${base}/speech/read-aloud`, { headers: { 'x-user': 'admin', 'x-role': 'admin' } })).json();
        assert.equal(adminStatus.enabled, true);
        assert.equal(adminStatus.voices.length, 1);

        const okRes = await fetch(`${base}/speech/read-aloud`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-user': 'admin', 'x-role': 'admin' },
            body: JSON.stringify({ text: '你好世界', turnId: 't1' })
        });
        assert.equal(okRes.status, 200);
        assert.equal(okRes.headers.get('content-type'), 'audio/mpeg');
        assert.equal(okRes.headers.get('x-speech-provider'), 'fish-audio');
        assert.equal(okRes.headers.get('x-speech-model'), 's2.1-pro-free');
        assert.equal(await okRes.text(), 'MP3-HEAD:你好世界');

        // 4. Allowed user with transient Fish Audio upstream error -> falls back cleanly
        const fbRes = await fetch(`${base}/speech/read-aloud`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-user': 'admin', 'x-role': 'admin' },
            body: JSON.stringify({ text: '__boom__', turnId: 't2' })
        });
        assert.equal(fbRes.status, 200);
        assert.equal(fbRes.headers.get('x-speech-provider'), 'fallback-tts');
        assert.equal(fallbackCalls, 1);
    } finally {
        fishTts.getReadAloudStatus = origStatus;
        fishTts.synthesizeFishStream = origSynth;
        speech.synthesizeSpeech = origFallback;
        server.close();
    }
});

test('frontend CSS hides [data-dc-speak] by default when dc-has-read-aloud is absent', () => {
    const css = fs.readFileSync(path.join(root, 'frontend/css/dragon-claw.css'), 'utf8');
    assert.match(css, /\.dc:not\(\.dc-has-read-aloud\)\s*\[data-dc-speak\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
    const js = fs.readFileSync(path.join(root, 'frontend/js/home/dragon-claw.js'), 'utf8');
    assert.match(js, /\/api\/ai\/speech\/read-aloud/);
    assert.match(js, /dc-has-read-aloud/);
    assert.match(js, /data-dc-speak/);
});

test('synthesizeFishAudio returns one whole clip in the matching phone voice', async () => {
    fishTts.resetModelCooldowns();
    const creator = { OFFICIAL_VOICES: voiceCreator.OFFICIAL_VOICES, canUseVoiceCreator: async () => true, getApiKey: async () => 'k' };
    let sent;
    const out = await fishTts.synthesizeFishAudio({ text: '你好', voice: 'Charon', user: { username: 'admin' } }, {
        creator, fetchImpl: async (_url, init) => { sent = JSON.parse(init.body); return new Response('mp3-bytes'); }
    });
    assert.equal(out.audio.toString(), 'mp3-bytes');
    assert.equal(out.voice, '建国');
    assert.equal(sent.reference_id, voiceCreator.OFFICIAL_VOICES.find(v => v.name === '建国').id);
    fishTts.resetModelCooldowns();
});

test('HTTP /speech/synthesize uses Fish Audio first, then the cloud voice, and never answers 502', async () => {
    const original = { fish: fishTts.synthesizeFishAudio, cloud: speech.synthesizeSpeech, brief: shortener.briefAgentReply };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { username: 'admin', role: 'admin' }; runWithTenant('default', next); });
    app.use('/speech', speechRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const post = (extra = {}) => fetch(`http://127.0.0.1:${server.address().port}/speech/synthesize`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: '你好', voice: 'Kore', language: 'zh', ...extra })
    });
    try {
        fishTts.synthesizeFishAudio = async () => ({ audio: Buffer.from('mp3'), mimeType: 'audio/mpeg', model: 's2.1-pro-free', voice: '语彤' });
        speech.synthesizeSpeech = async () => { throw new Error('must not be used'); };
        const fish = await post();
        assert.equal(fish.status, 200);
        assert.equal(fish.headers.get('content-type'), 'audio/mpeg');
        assert.equal(decodeURIComponent(fish.headers.get('x-speech-voice')), '语彤');

        const spoken = [];
        fishTts.synthesizeFishAudio = async ({ text }) => { spoken.push(text); return { audio: Buffer.from('mp3'), mimeType: 'audio/mpeg' }; };
        shortener.briefAgentReply = async ({ reply }) => `重点（原文 ${reply.length} 字）`;
        const long = '这是一段很长的回复。'.repeat(30);
        await post();
        await post({ text: long });
        await post({ text: long, turnId: 'turn-1' });
        assert.deepEqual(spoken, ['你好', '重点（原文 300 字）', long], 'only a whole long message is condensed');

        fishTts.synthesizeFishAudio = async () => { throw Object.assign(new Error('busy'), { code: 'FISH_AUDIO_UPSTREAM', statusCode: 502 }); };
        speech.synthesizeSpeech = async () => ({ audio: Buffer.from('wav'), mimeType: 'audio/wav', model: 'gemini', voice: 'Kore' });
        assert.equal((await post()).headers.get('content-type'), 'audio/wav');

        speech.synthesizeSpeech = async () => { throw Object.assign(new Error('Gemini 语音合成暂不可用 (500)'), { code: 'AI_SPEECH_SYNTHESIS_UPSTREAM', statusCode: 502 }); };
        const failed = await post();
        assert.equal(failed.status, 503);
        assert.match((await failed.json()).error, /暂不可用/);
    } finally {
        fishTts.synthesizeFishAudio = original.fish;
        speech.synthesizeSpeech = original.cloud;
        shortener.briefAgentReply = original.brief;
        server.close();
    }
});
