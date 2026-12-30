'use strict';
// 硬件设备语音对话（POST /api/device/voice-turn）与设备钥匙管理（/api/device-keys）。
// 协议与限制见 docs/device-voice.md；帧格式与音频处理见 models/device-voice.js。
const express = require('express');
const { runWithTenant } = require('../models/tenant-context');
const voice = require('../models/device-voice');
const adpcm = require('../models/device-adpcm');
const { shared: favoriteVoices, MAX_EXTRA } = require('../models/device-favorite-voices');
const keysRepo = require('../models/device-keys-repository');
const { createSpeaker } = require('../models/device-speaker');
const { listLines, viewText } = require('../models/device-threads');
const { briefAgentReply, shortenReply, wantsDetail } = require('../models/device-reply-shortener');

const TURN_TIMEOUT_MS = 150 * 1000;
// 听得出时间的提醒由 models/device-reminders.js 直接定好，走到 AI 这里的都是没听出时间的。
const REMINDER_HINT = '你自己不能定时提醒。用户想定提醒时，只回答：请把时间放在前面再说一遍，比如“十分钟后提醒我关火”。';
const FISH_TTS_URL = 'https://api.fish.audio/v1/tts';
// 距上一轮超过这么久就自动开新对话；同一段时间内的问答归入同一个对话。
const SESSION_GAP_MS = 30 * 60 * 1000;

/** 这一轮接着哪个对话：设备要求新对话、没有旧对话或间隔过久时返回 ''（新建）。 */
function pickChatSession(device, { forceNew = false, now = Date.now(), gapMs = SESSION_GAP_MS } = {}) {
    if (forceNew || !device.chatSessionId) return '';
    if (!device.chatTurnAt || now - device.chatTurnAt > gapMs) return '';
    return device.chatSessionId;
}
// 设备 ID → { controller, finished }：同一台设备同时只有一轮。
const activeDevices = new Map();
const MAX_TEXT_BYTES = 600;
// 用户打断后马上再说：旧的一轮已断开、正在收尾，等它一会儿而不是报"上一轮还没结束"。
const PREVIOUS_TURN_WAIT_MS = 5000;

async function claimDevice(id, controller) {
    const previous = activeDevices.get(id);
    if (previous?.controller.signal.aborted) {
        let timer;
        await Promise.race([previous.finished, new Promise(resolve => { timer = setTimeout(resolve, PREVIOUS_TURN_WAIT_MS); })]);
        clearTimeout(timer);
    }
    if (activeDevices.has(id)) return null;
    let release;
    const finished = new Promise(resolve => { release = resolve; });
    activeDevices.set(id, { controller, finished });
    return () => { activeDevices.delete(id); release(); };
}

// 抢先识别：设备听到一小段安静就先把录音传来（X-Device-Draft: 随机编号），这边先认人、转成文字，
// 等设备确认人真的说完了（POST /voice-turn/commit?draft=）才去回答。人还在说时设备会断开，这一轮就当没发生过。
const DRAFT_WAIT_MS = 10 * 1000;
const drafts = new Map();                    // 设备 ID → { id, decide }：还没确认的录音
const committed = new Map();                 // 设备 ID → 最近确认过的编号：确认可能比录音先到

/** confirmed()：等设备确认，断开或太久没确认时为 false；end()：这一轮结束时调用。 */
function openDraft(deviceId, id, signal, waitMs) {
    let decide;
    const answer = new Promise(resolve => { decide = resolve; });
    if (!id || committed.get(deviceId) === id) decide(true);
    else {
        drafts.set(deviceId, { id, decide });
        signal.addEventListener('abort', () => decide(false), { once: true });
    }
    return {
        async confirmed() {
            const timer = setTimeout(() => decide(false), waitMs);
            try { return await answer; } finally { clearTimeout(timer); }
        },
        end() { if (drafts.get(deviceId)?.decide === decide) drafts.delete(deviceId); }
    };
}

function bearer(req) {
    const header = String(req.headers.authorization || '');
    return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

/** 读取请求体（裸 PCM 或快捷指令的文字）；超过上限立即停止接收。 */
function readPcmBody(req, limit, tooLong = `录音超过 ${voice.MAX_INPUT_SECONDS} 秒`) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let done = false;
        const finish = (error, value) => {
            if (done) return;
            done = true;
            error ? reject(error) : resolve(value);
        };
        req.on('data', chunk => {
            size += chunk.length;
            if (size > limit) {
                req.pause();
                finish(Object.assign(new Error(tooLong), { statusCode: 413, code: 'DEVICE_AUDIO_TOO_LONG' }));
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => finish(null, Buffer.concat(chunks, size)));
        req.on('error', error => finish(error));
        req.on('aborted', () => finish(Object.assign(new Error('上传中断'), { code: 'DEVICE_UPLOAD_ABORTED' })));
    });
}

// 设备 ID → 上一轮的 { title, text }，用来再听一遍；服务重启后改从对话记录里取。
const lastTurns = new Map();
// 设备 ID → 最近念的一段 { title, text, silent, spoken, fromMs, totalMs }：网络断了，设备恢复后从断的地方接着听。
const lastSpoken = new Map();
const RESUME_WAIT_MS = 60 * 1000;
const audioMs = bytes => bytes / 2 / voice.DEVICE_SAMPLE_RATE * 1000;
async function lastTurn({ user, device }, { chats = require('../models/ai-chat-repository') } = {}) {
    if (lastTurns.has(device.id)) return lastTurns.get(device.id);
    if (!device.chatSessionId) return null;
    const messages = await chats.listMessagesPage(device.chatSessionId, { owner: user.username, limit: 20 }).then(page => page.items, () => []);
    const at = messages.findLastIndex(item => item.role === 'model' && String(item.content || '').trim());
    if (at < 0) return null;
    const question = messages.slice(0, at).findLast(item => item.role === 'user');
    return { title: voice.plainText(question?.content).slice(0, 300) || '上一条回答', text: messages[at].content };
}

/** 以钥匙所属账号的身份走首页同一条对话链路；sound 是这句话的原声（16 kHz PCM），留在对话里。返回 { sessionId, reply }。 */
async function chatTurn({ user, text, sessionId, signal, onDelta, origin = 'device', inThread = false, speakerName = '', sound = null, context = '' }) {
    const aiRouter = require('./ai');
    const chatLiveRuns = require('../models/chat-live-runs');
    let streamed = '';
    let finalPayload = null;
    let failure = null;
    let currentSession = sessionId;
    const clips = require('../models/device-voice-clips');
    const clip = sound ? clips.keep({ username: user.username, pcm: sound, clean: origin === 'device' }) : null;
    const onEvent = event => {
        if (event.sessionId) clip?.belongsTo(event.sessionId);
        if (event.type === 'start' && event.sessionId) currentSession = event.sessionId;
        else if (event.type === 'delta' && event.delta) {
            streamed += event.delta;
            onDelta?.(event.delta);
        }
        else if (event.type === 'done') finalPayload = event;
        else if (event.type === 'error') failure = String(event.error || 'AI 回答失败');
    };
    // 登记为后台直播的一轮：网页开着同一个对话时能实时看到问题和流式回答
    const run = await chatLiveRuns.startDetached({
        method: 'POST',
        path: '/chat',
        headers: {},
        user,
        deviceClient: true, // 设备对话完全访问（见 agent-run-manager.applyDeviceAccess）
        deviceSpeaker: speakerName, // 声纹认出的名字：跟提问一起保存，网页显示在气泡上
        deviceClip: clip?.id || '', // 原声的编号，同上
        get: () => '',
        body: {
            messages: [{ role: 'user', content: text }],
            context: voice.voiceContext(speakerName, wantsDetail(text)) + (origin === 'device' && !inThread ? `\n${REMINDER_HINT}` : '') + (context ? `\n${context}` : ''),
            pageTitle: origin === 'glasses' ? '智能眼镜语音' : 'AI Passport 语音',
            pagePath: '/',
            sessionId: sessionId || undefined,
            persist: true,
            stream: true,
            agent: 'dragon-claw-home',
            uiLanguage: 'zh-CN'
        }
    }, aiRouter.handleChatRequest, { origin, onEvent, signal, speaker: speakerName, recording: clip?.id || '', voice: Boolean(clip) });
    if (clip) clips.sweepSometimes();
    if (run.jsonResult?.status >= 400) failure = String(run.jsonResult.body?.error || `AI 回答失败（HTTP ${run.jsonResult.status}）`);
    if (failure) throw Object.assign(new Error(failure), { code: 'DEVICE_CHAT_FAILED' });
    if (signal.aborted && !finalPayload) throw Object.assign(new Error('回答超时'), { code: 'DEVICE_CHAT_TIMEOUT' });
    return { sessionId: finalPayload?.sessionId || currentSession || '', reply: String(finalPayload?.reply || streamed).trim() };
}

// 依次尝试的免费模型：前一个快得多（第一声约 0.4 秒对 3 秒），失效时才用后一个。
const TTS_MODELS = ['s2.1-pro-free', 's3-pro-free'];
const TTS_FIRST_AUDIO_MS = 6000;             // 这么久没有第一段声音就当它不可用
const TTS_MODEL_REST_MS = 10 * 60 * 1000;    // 出过错的模型先停用一会儿，不让每句话都先等它失败
const modelRestUntil = new Map();

/** 用一个模型合成；返回送出的字节数。失败时抛错，error.started 表示已经送出过声音。 */
async function fishModelPcm({ model, body, apiKey, signal, onPcm, fetchImpl, firstAudioMs }) {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new Error(`${model} 没有及时出声`)), firstAudioMs);
    let bytes = 0;
    try {
        const response = await fetchImpl(FISH_TTS_URL, {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', model },
            body,
            signal: signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal
        });
        if (!response.ok || !response.body) {
            const detail = await response.text().catch(() => '');
            throw Object.assign(new Error(`Fish Audio ${model} ${response.status}: ${detail.slice(0, 160)}`), { voiceGone: response.status === 400 && /reference not found/i.test(detail) });
        }
        for await (const chunk of response.body) {
            if (signal?.aborted) break;
            clearTimeout(timer);
            const data = Buffer.from(chunk);
            bytes += data.length;
            onPcm(data);
        }
        if (!bytes && !signal?.aborted) throw new Error(`Fish Audio ${model} 没有返回声音`);
        return bytes;
    } catch (error) {
        throw Object.assign(new Error(timeout.signal.aborted && !signal?.aborted ? timeout.signal.reason.message : error.message), { started: bytes > 0, voiceGone: Boolean(error.voiceGone) });
    } finally {
        clearTimeout(timer);
    }
}

/**
 * 用「语音生成」技能同一套 Fish Audio 接口（同一个保险箱密钥、同一组官方音色）合成，
 * 直接要 16 kHz 单声道 s16le PCM，并边收边回调，设备不用等整段合成完就开始播放。
 * 返回送出的 PCM 字节数；没有密钥、没有权限或所有模型都出错时抛错，由调用方回退到平台默认合成。
 */
async function fishStreamPcm({ text, user, signal, onPcm, voiceId = '' }, { creator = require('../models/voice-creator-agent'), fetchImpl = fetch, firstAudioMs = TTS_FIRST_AUDIO_MS } = {}) {
    if (!(await creator.canUseVoiceCreator(user))) throw new Error('voice-creator not permitted');
    const apiKey = await creator.getApiKey(user?.username);
    if (!apiKey) throw new Error('FISH_AUDIO_API_KEY not configured');
    // 选的时候已经核对过，自己做的声音（device-own-voices.js）直接用；在 Fish 上删掉了就换回默认音色
    let reference = /^[0-9a-f]{32}$/.test(voiceId) || creator.OFFICIAL_VOICES.some(item => item.id === voiceId) ? voiceId : creator.OFFICIAL_VOICES[0].id;
    const say = model => fishModelPcm({ model, body: JSON.stringify({ text, reference_id: reference, format: 'pcm', sample_rate: voice.DEVICE_SAMPLE_RATE, latency: 'balanced' }), apiKey, signal, onPcm, fetchImpl, firstAudioMs });
    const ready = TTS_MODELS.filter(model => (modelRestUntil.get(model) || 0) <= Date.now());
    let failure;
    for (const model of ready.length ? ready : TTS_MODELS) {
        try {
            const bytes = await say(model).catch(error => {
                if (!error.voiceGone || reference === creator.OFFICIAL_VOICES[0].id) throw error;
                console.warn('[device] chosen voice is gone, using the default one');
                reference = creator.OFFICIAL_VOICES[0].id;
                return say(model);
            });
            modelRestUntil.delete(model);
            return bytes;
        } catch (error) {
            failure = error;
            // 已经念出一部分就不能换模型重念
            if (signal?.aborted || error.started) throw error;
            modelRestUntil.set(model, Date.now() + TTS_MODEL_REST_MS);
            console.warn('[device] TTS model unavailable, trying the next:', error.message);
        }
    }
    throw failure;
}

/** 设备上可选的音色：每行 ID、名字、说明，正在用的以 * 开头。设备字库只有简体字。 */
function voicesText(voiceId, voices = require('../models/voice-creator-agent').OFFICIAL_VOICES) {
    const current = (voices.find(item => item.id === voiceId) || voices[0]).id;
    return voices.map(item => {
        if (item.own || item.favorite) return `${item.id === current ? '*' : ''}${item.id}\t${item.name}\t${item.own ? '我的声音' : '收藏的声音'}\n`;
        const place = item.accent.startsWith('台湾') ? ' 台湾' : item.accent.includes('北京') ? ' 北京' : '';
        return `${item.id === current ? '*' : ''}${item.id}\t${item.name.replace('詩', '诗')}\t${item.age}${item.gender.replace('性', '声')}${place}\n`;
    }).join('');
}

/** 官方音色以外的：自己做的在前，收藏的在后。读不到收藏时其他音色照常。 */
async function extraVoices(user, { ownVoices, favorites }) {
    const saved = await favorites.list(user.username).catch(error => { console.warn('[device] favorite voices unavailable:', error.message); return []; });
    const own = (await ownVoices.list(user)).filter(item => !saved.some(other => other.id === item.id));
    return [...own.slice(0, Math.max(0, MAX_EXTRA - saved.length)), ...saved.map(item => ({ id: item.id, name: item.name, favorite: true }))];
}

function createVoiceRouter({ speech = require('../models/ai-speech'), chat = chatTurn, keys = keysRepo, streamTts = fishStreamPcm, ownVoices = require('../models/device-own-voices').shared, favorites = favoriteVoices, status = require('../models/device-status').statusText, hello = require('../models/device-hello').answer, firmware = require('../models/device-firmware'), alerts = require('../models/device-alerts'), reports = require('../models/device-reports'), reminders = require('../models/device-reminders'), pairing = require('../models/device-pairing'), shorten = shortenReply, brief = briefAgentReply, voiceprints = require('../models/voiceprints'), threads = require('../models/device-threads'), tvMoment = require('../models/device-tv-moment'), saveFile = (owner, name, buffer) => require('../models/agent-artifacts').saveUpload(owner, { originalname: name, buffer }), draftWaitMs = DRAFT_WAIT_MS } = {}) {
    const router = express.Router();
    // 新设备凭网页上的一次性配对码换钥匙：口令和钥匙都不传输（models/device-pairing.js）。
    router.get('/pair', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const text = await pairing.redeem({ id: req.query.id, nonce: req.query.nonce, mac: req.query.mac });
            if (!text) return res.status(404).type('text/plain').send('');
            res.type('text/plain').send(text);
        } catch (error) {
            console.error('[device] pairing failed:', error.message);
            res.status(error.statusCode || 500).type('text/plain').send('');
        }
    });
    // 设备找服务器：不带钥匙，用挑战应答互相确认（models/device-hello.js）。
    router.get('/hello', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const text = await hello({ id: req.query.id, nonce: req.query.nonce, address: req.socket.localAddress, port: req.socket.localPort });
            if (!text) return res.status(404).type('text/plain').send('');
            res.type('text/plain').send(text);
        } catch (error) {
            console.error('[device] hello failed:', error.message);
            res.status(500).type('text/plain').send('');
        }
    });
    // 待机屏信息：三方 Agent 额度与本机占用，设备空闲时每 30–60 秒读一次。
    router.get('/status', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const identity = await keys.authenticate(bearer(req));
            if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
            // seen：设备已经看过的最后一条提醒
            const seen = /^\d{1,9}$/.test(req.query.seen || '')
                ? await alerts.markSeen({ username: identity.user.username, device: identity.device, id: req.query.seen }) : identity.device.alertSeen;
            const popped = /^\d{1,9}$/.test(req.query.popped || '') ? Number(req.query.popped) : 0;
            const text = await runWithTenant(identity.user.tenantId, () => status(identity.user, { seen, popped, deviceId: identity.device.id, full: req.query.v === '2' }));
            // 小应用的顺序在网页上改了：卡片看到标识变了就来取新目录
            const apps = req.query.apps ? await runWithTenant(identity.user.tenantId, async () => {
                const desk = require('../models/device-desk');
                if (req.query.used) await desk.used(identity.user.username, req.query.used);
                return desk.hint(identity.user.username, req.query.apps);
            }).catch(error => { console.warn('[device] app order failed:', error.message); return ''; }) : '';
            // 眼镜应用据此知道服务器支持抢先识别、跟踪对话
            res.type('text/plain').send(identity.device.kind === 'glasses' ? `${text}X\tdraft threads\n` : text + apps);
        } catch (error) {
            console.error('[device] status failed:', error.message);
            res.status(500).json({ code: 'DEVICE_STATUS_ERROR', error: '读取信息失败' });
        }
    });
    // 跟踪对话：最近的对话、其中一个的实时进度（models/device-threads.js），以及最近的提醒（只给眼镜）。
    // 默认是 JSON；format=text 是给 AI Passport 的简短文字。
    const threadRoute = (work, { glassesOnly = false } = {}) => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const controller = new AbortController();
        res.on('close', () => controller.abort());
        try {
            const identity = await keys.authenticate(bearer(req));
            if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
            if (glassesOnly && identity.device.kind !== 'glasses') return res.status(403).json({ code: 'DEVICE_KIND', error: '只有智能眼镜能用' });
            const body = await runWithTenant(identity.user.tenantId, () => work(req, identity, controller.signal));
            if (!res.destroyed) typeof body === 'string' ? res.type('text/plain').send(body) : res.json(body);
        } catch (error) {
            const status = error.statusCode || error.status || 500;
            if (status === 500) console.error('[device] threads failed:', error.message);
            if (!res.headersSent && !res.destroyed) res.status(status).json({ code: error.code || 'DEVICE_THREAD_ERROR', error: status === 500 ? '读取对话失败' : error.message });
        }
    };
    router.get('/threads', threadRoute(async (req, { user }) => {
        const found = await threads.list({ user, limit: req.query.limit });
        return req.query.format === 'text' ? listLines(found) : found;
    }));
    router.get('/thread', threadRoute(async (req, { user }, signal) => {
        const rev = String(req.query.rev || '');
        const view = await threads.read({ user, id: req.query.id, rev, signal, hold: req.query.hold !== '0' });
        return req.query.format === 'text' ? viewText(view, rev) : view;
    }));
    router.get('/alerts', threadRoute(async (req, { user, device }) => ({ alerts: await alerts.recent({ username: user.username, deviceId: device.id }) }), { glassesOnly: true }));
    // 在线更新：先取带签名的清单，再按清单里的 SHA-256 下载（models/device-firmware.js）。
    const firmwareRoute = send => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const identity = await keys.authenticate(bearer(req));
            if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
            await send(req, res, identity);
        } catch (error) {
            console.error('[device] firmware failed:', error.message);
            if (!res.headersSent) res.status(500).json({ code: 'DEVICE_FIRMWARE_ERROR', error: '读取固件失败' });
        }
    };
    router.get('/firmware', firmwareRoute(async (req, res) => {
        const text = await firmware.manifestText({ keyHash: keysRepo.hashKey(bearer(req)), nonce: req.query.nonce });
        if (!text) return res.status(404).type('text/plain').send('');
        res.type('text/plain').send(text);
    }));
    router.get('/firmware/image', firmwareRoute(async (req, res, { device }) => {
        const file = await firmware.imageFile(req.query.sha256);
        if (!file) return res.status(404).type('text/plain').send('');
        res.type('application/octet-stream');
        await new Promise((resolve, reject) => res.sendFile(file, { dotfiles: 'allow', cacheControl: false }, error => {
            // 设备中途取消下载不算错误
            if (error && error.code !== 'ECONNABORTED' && error.code !== 'EPIPE') return reject(error);
            // 发布后的核对脚本用同一把钥匙下载，不算设备装了
            if (!error && /ESP32/i.test(req.get('user-agent') || '')) firmware.downloaded(device.id, req.query.sha256).catch(problem => console.warn('[device] firmware note failed:', problem.message));
            resolve();
        }));
    }));
    const voicesOf = async user => [...require('../models/voice-creator-agent').OFFICIAL_VOICES, ...await extraVoices(user, { ownVoices, favorites })];
    router.get('/voices', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const identity = await keys.authenticate(bearer(req));
            if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
            res.type('text/plain').send(voicesText(identity.device.voiceId, await voicesOf(identity.user)));
        } catch (error) {
            console.error('[device] voices failed:', error.message);
            res.status(500).json({ code: 'DEVICE_VOICES_ERROR', error: '读取音色失败' });
        }
    });
    // 换音色：用新声音说一句话（和回答同样的帧，ADPCM），确实出声了才保存。
    router.post('/voice', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        req.resume();
        const controller = new AbortController();
        res.on('close', () => { if (!res.writableEnded) controller.abort(); });
        let release;
        try {
            const identity = await keys.authenticate(bearer(req));
            if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
            const { device, user } = identity;
            const chosen = (await voicesOf(user)).find(item => item.id === req.query.id);
            if (!chosen) return res.status(404).json({ code: 'DEVICE_VOICE_UNKNOWN', error: '没有这个音色' });
            release = await claimDevice(device.id, controller);
            if (!release) return res.status(429).json({ code: 'DEVICE_BUSY', error: '上一轮对话还没结束' });
            res.status(200).type('application/x-device-voice-frames');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders();
            const send = (type, payload) => { if (!res.destroyed && !res.writableEnded) res.write(voice.frame(type, payload)); };
            const outState = adpcm.createState();
            let saved = null;
            let ok = false;
            const speaker = createSpeaker({
                synth: ({ text, signal, onPcm }) => runWithTenant(user.tenantId, () => streamTts({ text, user, signal, onPcm, voiceId: chosen.id })),
                sendAudio: data => send('A', adpcm.encode(outState, data)),
                signal: controller.signal,
                onFirstAudio: () => {
                    saved = Promise.all([
                        keys.setVoice(device.id, chosen.id),
                        keys.setVoiceForUser ? keys.setVoiceForUser(user.username, chosen.id).catch(() => {}) : Promise.resolve(),
                        favorites?.setSelectedVoice ? favorites.setSelectedVoice(user.username, chosen.id).catch(() => {}) : Promise.resolve()
                    ]).then(() => true, () => false);
                },
                onError: error => console.warn('[device] voice sample failed:', error.message)
            });
            await speaker.finish(`你好，我是${chosen.name}，以后由我来回答你。`);
            ok = Boolean(saved && await saved);
            send('D', JSON.stringify({ ok }));
        } catch (error) {
            console.error('[device] voice change failed:', error.message);
            if (!res.headersSent) res.status(500).json({ code: 'DEVICE_VOICE_ERROR', error: '换音色失败' });
        } finally {
            release?.();
            if (!res.writableEnded && res.headersSent) res.end();
        }
    });
    // 声纹名单（models/voiceprints.js），账号名下所有设备共用。每个接口都回答最新的名单：
    // 第一行“组件可用 0/1、共要几句、提示”，之后每人一行“ID、名字、能否提问 0/1、已录好 0/1、这次录了几句”，制表符分隔。
    const { sourceOf } = require('../models/voiceprints');
    const peopleRoute = work => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const identity = await keys.authenticate(bearer(req));
            if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
            const { username } = identity.user;
            const source = sourceOf(identity.device);
            let message = '';
            try {
                message = await work(req, { username, source, personId: String(req.query.person || '') }) || '';
            } catch (error) {
                if (![422, 503].includes(error.statusCode)) throw error;
                message = error.message;
            }
            const book = await voiceprints.list(username, source);
            res.type('text/plain').send([[book.available ? 1 : 0, book.need, message],
                ...book.people.map(person => [person.id, person.name, person.canAsk ? 1 : 0, person.recorded ? 1 : 0, person.clips])].map(row => `${row.join('\t')}\n`).join(''));
        } catch (error) {
            if (!error.statusCode) console.error('[device] voiceprint failed:', error.message);
            if (!res.headersSent) res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_VOICEPRINT_ERROR', error: error.statusCode ? error.message : '声纹处理失败' });
        }
    };
    const nameOf = async req => (await readPcmBody(req, 200, '名字太长')).toString('utf8');
    router.get('/voice-people', peopleRoute(async () => {}));
    router.post('/voice-people', peopleRoute(async (req, { username }) => { await voiceprints.addPerson(username, await nameOf(req)); }));
    router.post('/voice-people/rename', peopleRoute(async (req, { username, personId }) => voiceprints.rename(username, personId, await nameOf(req))));
    router.post('/voice-people/can-ask', peopleRoute(async (req, { username, personId }) => { req.resume(); await voiceprints.setCanAsk(username, personId, req.query.on === '1'); }));
    router.post('/voice-people/delete', peopleRoute(async (req, { username, personId }) => { req.resume(); await voiceprints.removePerson(username, personId); }));
    router.post('/voice-people/clip', peopleRoute(async (req, { username, source, personId }) => {
        if (!String(req.headers['content-type'] || '').startsWith('audio/x-ima-adpcm')) throw Object.assign(new Error('请上传 IMA ADPCM（audio/x-ima-adpcm）'), { statusCode: 415, code: 'DEVICE_AUDIO_FORMAT' });
        const pcm = adpcm.decode(adpcm.createState(), await readPcmBody(req, voice.MAX_INPUT_BYTES / 4));
        return voiceprints.addClip({ username, personId, source, pcm, restart: req.query.restart === '1' });
    }));
    // 念一段现成的文字：T 标题、R 正文、A 声音（ADPCM）。find 返回 { title, text, shown?, silent? }，没有时返回 null；silent 表示屏幕上已经有了，只要声音；spoken 是要念的内容和 text 不同时用的。
    const readAloud = (code, missing, find) => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        req.resume();
        const controller = new AbortController();
        res.on('close', () => { if (!res.writableEnded) controller.abort(); });
        let release;
        try {
            const identity = await keys.authenticate(bearer(req));
            if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
            const { device, user } = identity;
            const found = await find(req, identity, controller.signal);
            if (!found) return res.status(404).json({ code: `${code}_UNKNOWN`, error: missing });
            release = await claimDevice(device.id, controller);
            if (!release) return res.status(429).json({ code: 'DEVICE_BUSY', error: '上一轮对话还没结束' });
            res.status(200).type('application/x-device-voice-frames');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders();
            const send = (type, payload) => { if (!res.destroyed && !res.writableEnded) res.write(voice.frame(type, payload)); };
            if (!found.silent) {
                send('T', found.title);
                send('R', voice.plainText(found.text));
            }
            await found.shown?.();
            if (req.query.mute !== '1') {
                const spoken = found.spoken || voice.spokenText(found.text);
                const note = { title: found.title, text: found.text, silent: Boolean(found.silent), spoken, fromMs: found.fromMs || 0, totalMs: 0 };
                lastSpoken.set(device.id, note);
                const outState = adpcm.createState();
                const speaker = createSpeaker({
                    synth: ({ text: part, signal, onPcm }) => runWithTenant(user.tenantId, () => streamTts({ text: part, user, signal, onPcm, voiceId: device.voiceId })),
                    sendAudio: data => send('A', adpcm.encode(outState, data)),
                    signal: controller.signal,
                    onError: error => console.warn('[device] speech failed:', error.message)
                });
                const result = await speaker.finish(spoken);
                if (!controller.signal.aborted) note.totalMs = audioMs(result.audioBytes);
            }
            send('D', JSON.stringify({ ok: true }));
        } catch (error) {
            console.error(`[device] ${code} failed:`, error.message);
            if (!res.headersSent) res.status(500).json({ code: `${code}_ERROR`, error: '读取失败' });
        } finally {
            release?.();
            if (!res.writableEnded && res.headersSent) res.end();
        }
    };
    // 念一条提醒，显示过就算看过。
    router.post('/alert', readAloud('DEVICE_ALERT', '没有这条提醒', async (req, { user, device }) => {
        const alert = await alerts.find({ username: user.username, deviceId: device.id, id: req.query.id });
        return alert && { title: alert.title, text: alert.body || alert.title, shown: () => alerts.markSeen({ username: user.username, device, id: alert.id }) };
    }));
    // 再听一遍上一条回答；不产生新的对话记录。
    router.post('/replay', readAloud('DEVICE_REPLAY', '没有可以再听的回答', (req, identity) => runWithTenant(identity.user.tenantId, () => lastTurn(identity))));
    // 网络断了：ms 是设备已经念到的位置（多次接着念时累计），从那一句开始念剩下的。那一轮还没结束就先等它。
    router.post('/resume', readAloud('DEVICE_RESUME', '没有要接着念的内容', async (req, { device }, signal) => {
        const until = Date.now() + RESUME_WAIT_MS;
        while (activeDevices.has(device.id) && !activeDevices.get(device.id).controller.signal.aborted && !signal.aborted && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 100));
        if (signal.aborted) return null;
        activeDevices.get(device.id)?.controller.abort();
        const note = lastSpoken.get(device.id);
        const ms = Math.max(0, Number(req.query.ms) || 0);
        const spoken = note && voice.restOfSpoken(note.spoken, Math.max(0, ms - note.fromMs), note.totalMs);
        return spoken ? { title: note.title, text: note.text, silent: note.silent, spoken, fromMs: ms } : null;
    }));
    // 念正在跟踪的对话里最新的回复；太长时只念重点，屏幕上的内容不变。
    router.post('/thread-read', readAloud('DEVICE_THREAD_READ', '还没有可以念的内容', (req, { user }, signal) => runWithTenant(user.tenantId, async () => {
        const view = await threads.read({ user, id: req.query.id, hold: false }).catch(error => { if (error.statusCode === 404) return null; throw error; });
        if (!view || !(view.problem || view.text)) return null;
        return { title: view.question, text: view.problem || await brief({ question: view.question, reply: view.text, signal }), silent: true };
    })));
    // 异常重启后的出错记录（models/device-reports.js）。
    router.post('/report', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const identity = await keys.authenticate(bearer(req));
            if (!identity) { req.resume(); return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' }); }
            const id = await reports.add({ device: identity.device, username: identity.user.username, bytes: await readPcmBody(req, reports.MAX_BYTES, '出错记录太长') });
            if (!id) return res.status(400).json({ code: 'DEVICE_REPORT_FORMAT', error: '看不懂的出错记录' });
            console.warn(`[device] crash report ${id} from device ${identity.device.id}`);
            res.type('text/plain').send('');
        } catch (error) {
            if (!error.statusCode) console.error('[device] report failed:', error.message);
            if (!res.headersSent) res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_REPORT_ERROR', error: error.statusCode ? error.message : '保存失败' });
        }
    });
    // 设备确认人说完了：抢先识别的那段录音可以回答了
    router.post('/voice-turn/commit', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        req.resume();
        try {
            const identity = await keys.authenticate(bearer(req));
            if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
            const id = String(req.query.draft || '');
            if (!/^[0-9a-f]{16}$/.test(id)) return res.status(400).json({ code: 'DEVICE_DRAFT_INVALID', error: '录音编号不对' });
            committed.set(identity.device.id, id);
            const waiting = drafts.get(identity.device.id);
            if (waiting?.id === id) {
                drafts.delete(identity.device.id);
                waiting.decide(true);
            }
            res.type('text/plain').send('ok');
        } catch (error) {
            console.error('[device] draft commit failed:', error.message);
            res.status(500).json({ code: 'DEVICE_DRAFT_ERROR', error: '确认失败' });
        }
    });
    router.post('/voice-turn', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        let identity;
        try {
            identity = await keys.authenticate(bearer(req));
        } catch (error) {
            console.error('[device] key check failed:', error.message);
            return res.status(500).json({ code: 'DEVICE_AUTH_ERROR', error: '设备鉴权异常' });
        }
        if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
        const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        // 上传用什么格式，A 帧就用什么格式回。
        const compressed = contentType === 'audio/x-ima-adpcm';
        // 快捷指令：直接送文字，不用识别；声音总是 ADPCM。
        const typed = contentType === 'text/plain';
        const muted = req.query.mute === '1';
        if (!compressed && !typed && !['audio/l16', 'application/octet-stream'].includes(contentType)) {
            return res.status(415).json({ code: 'DEVICE_AUDIO_FORMAT', error: '请上传 16 kHz、单声道的 16 bit PCM（audio/L16）或 IMA ADPCM（audio/x-ima-adpcm），或者 text/plain 文字' });
        }
        const { device, user } = identity;
        // 看电视时长按 OK：问的是放到 tv 毫秒时的那一幕。先停掉还在放的（卡片已经断开，这边可能还不知道）。
        const tvAt = typed && /^\d{1,9}$/.test(req.query.tv || '') ? Number(req.query.tv) : -1;
        const thread = tvAt < 0 ? String(req.headers['x-device-thread'] || req.query.thread || '') : '';
        const controller = new AbortController();
        const onClose = () => { if (!res.writableEnded) controller.abort(); };
        res.on('close', onClose);
        if (drafts.has(device.id)) activeDevices.get(device.id)?.controller.abort();   // 又开始了新的一轮：没确认的旧录音作废
        if (tvAt >= 0) activeDevices.get(device.id)?.controller.abort();
        const release = await claimDevice(device.id, controller);
        if (!release) return res.status(429).json({ code: 'DEVICE_BUSY', error: '上一轮对话还没结束' });
        lastSpoken.delete(device.id);
        const draft = openDraft(device.id, /^[0-9a-f]{16}$/.test(req.headers['x-device-draft'] || '') ? req.headers['x-device-draft'] : '', controller.signal, draftWaitMs);
        // 每一步花了多久，只记时间，用来找慢在哪里
        const laps = [];
        let lapAt = Date.now();
        const lap = name => { const now = Date.now(); laps.push([name, now - lapAt]); lapAt = now; };
        const timer = setTimeout(() => controller.abort(), TURN_TIMEOUT_MS);
        const send = (type, payload) => { if (!res.destroyed && !res.writableEnded) res.write(voice.frame(type, payload)); };
        const outState = adpcm.createState();
        const sendAudio = data => send('A', compressed || typed ? adpcm.encode(outState, data) : data);
        // 没说话：设备收到 nospeech 只轻提示一句，E 是给不认识这个状态的旧固件看的。
        const endWithoutSpeech = () => {
            send('S', 'nospeech');
            send('E', '没听到说话，请按住再说一次');
            send('D', JSON.stringify({ ok: false, reason: 'nospeech' }));
        };
        try {
            if (res.destroyed) return;
            let pcm;
            let transcript = '';
            try {
                if (typed) transcript = (await readPcmBody(req, MAX_TEXT_BYTES, '文字太长')).toString('utf8').trim();
                else pcm = await readPcmBody(req, compressed ? voice.MAX_INPUT_BYTES / 4 : voice.MAX_INPUT_BYTES);
                if (compressed) pcm = adpcm.decode(adpcm.createState(), pcm);
            } catch (error) {
                return res.status(error.statusCode || 400).json({ code: error.code || 'DEVICE_UPLOAD_FAILED', error: error.message });
            }
            lap('upload');
            res.status(200);
            res.setHeader('Content-Type', 'application/x-device-voice-frames');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders();
            if (!typed && pcm.length < voice.MIN_INPUT_BYTES) return endWithoutSpeech();
            const heard = typed ? { speech: true } : voice.detectSpeech(pcm);
            if (!heard.speech) {
                console.log(`[device] no speech: ${(pcm.length / 2 / voice.DEVICE_SAMPLE_RATE).toFixed(1)}s, noise ${heard.noise}, peak ${heard.peak}, voiced ${heard.voicedMs}ms`);
                return endWithoutSpeech();
            }
            // 认出是谁在说。only：只回答名单里允许提问的人，别人说的录音不送识别；认不了时直说，不悄悄放行。
            // name：只标名字，不拦（单击说话）。
            const wanted = !typed && /^(only|name)([123])$/.exec(req.headers['x-device-speaker'] || '');
            let speakerName = '';
            if (wanted) {
                const who = await voiceprints.identify({ username: user.username, source: sourceOf(device), pcm, level: Number(wanted[2]) }).catch(error => {
                    console.error('[device] voiceprint check failed:', error.message);
                    return { ready: false, person: null };
                });
                const only = wanted[1] === 'only';
                if (!who.ready && only) {
                    send('E', '声纹还不能用，请重新录入，或关掉“只听名单里的人”');
                    send('D', JSON.stringify({ ok: false, reason: 'voiceprint' }));
                    return;
                }
                if (who.ready) {
                    const detail = `${who.score.toFixed(2)}/${who.limit.toFixed(2)} ${who.db}dB`;
                    const allowed = !only || Boolean(who.person?.canAsk);
                    // 日志不写名字
                    console.log(`[device] voiceprint ${who.person ? who.person.canAsk ? 'match' : 'not-allowed' : who.unsure ? 'unsure' : 'other'}: ${detail}`);
                    speakerName = who.person?.name || '';
                    send('S', [allowed ? 'speaker' : 'stranger', speakerName, who.unsure ? 'unsure' : '', detail].join('\t'));
                    if (!allowed) {
                        send('D', JSON.stringify({ ok: false, reason: 'stranger' }));
                        return;
                    }
                }
            }
            await runWithTenant(user.tenantId, async () => {
                if (!typed) send('S', 'recognizing');
                if (!typed) try {
                    const file = { buffer: voice.pcmToWav(pcm), mimetype: 'audio/wav', originalname: 'device.wav' };
                    transcript = String((await speech.recognize({ file, signal: controller.signal })).text || '').trim();
                } catch (error) {
                    send('E', controller.signal.aborted ? '识别超时，请重试' : '语音识别失败，请稍后再试');
                    send('D', JSON.stringify({ ok: false }));
                    return;
                }
                if (!voice.hasWords(transcript)) return endWithoutSpeech();
                lap('recognize');
                send('T', transcript);
                if (!await draft.confirmed()) {
                    send('D', JSON.stringify({ ok: false, reason: 'draft' }));
                    return;
                }
                lap('wait');
                send('S', 'thinking');
                // 设备正跟踪某个对话：只管送到，回答由设备自己去读（GET /thread），这边不念也不精简。
                if (thread) {
                    try {
                        send('S', await threads.send({ user, id: thread, text: transcript, speakerName, chat, sound: pcm, origin: device.kind === 'glasses' ? 'glasses' : 'device' }));
                        send('D', JSON.stringify({ ok: true }));
                    } catch (error) {
                        console.warn('[device] thread message not sent:', error.code || error.message);
                        send('E', String(error.message || '没有发出去').slice(0, 200));
                        send('D', JSON.stringify({ ok: false }));
                    }
                    lap('send');
                    console.log(`[device] thread turn: ${laps.map(([name, ms]) => `${name} ${(ms / 1000).toFixed(2)}s`).join(', ')}`);
                    return;
                }
                const sessionId = pickChatSession(device, { forceNew: req.headers['x-device-new-session'] === '1' });
                // 用户要详细内容时边想边念：逐句合成下发，第一句出声不用等整段写完。
                // 其余回答可能要精简，先等写完再显示和朗读，免得念了一半又换成短的。
                const streaming = wantsDetail(transcript);
                const speech$ = new AbortController();
                const stopSpeech = () => speech$.abort();
                controller.signal.addEventListener('abort', stopSpeech, { once: true });
                const speaker = createSpeaker({
                    synth: ({ text, signal, onPcm }) => muted ? 0 : streamTts({ text, user, signal, onPcm, voiceId: device.voiceId }),
                    sendAudio,
                    signal: speech$.signal,
                    onFirstAudio: () => { lap('sound'); send('S', 'speaking'); },
                    onError: error => console.warn('[device] Fish Audio TTS failed for a sentence:', error.message)
                });
                // 屏幕上的回答跟着流式文本更新（节流，免得小屏频繁重排）。
                let shownText = '';
                let shownAt = 0;
                const showStreamed = (force = false) => {
                    const now = Date.now();
                    if (!force && now - shownAt < 400) return;
                    const text = voice.plainText(speaker.streamedText);
                    if (!text || text === shownText) return;
                    shownText = text;
                    shownAt = now;
                    send('R', text);
                };
                const origin = device.kind === 'glasses' ? 'glasses' : 'device';
                let prompt = transcript;
                if (tvAt >= 0) {
                    const moment = tvMoment.take(device.id, tvAt);
                    const owner = require('../models/agent-run-manager').ownerKey(user, require('../models/tenant-context').getTenantId());
                    try {
                        if (!moment) throw new Error('no picture');
                        prompt = await tvMoment.ask({ question: transcript, moment, recognize: speech.recognize, save: (name, buffer) => saveFile(owner, name, buffer), signal: controller.signal });
                    } catch (error) {
                        console.warn('[device] tv moment failed:', error.message);
                        send('E', '没截到画面，请回电视再试');
                        send('D', JSON.stringify({ ok: false }));
                        return;
                    }
                    lap('moment');
                }
                // “十分钟后提醒我关火”：直接定好，不经过 AI。眼镜不会响铃，照常对话。
                const reminded = origin === 'device' && tvAt < 0 ? await reminders.take({ text: transcript, user }).catch(error => { console.error('[device] reminder failed:', error.message); return ''; }) : '';
                let answer;
                try {
                    answer = reminded ? { sessionId: '', reply: reminded } : await chat({
                        user, text: prompt, sessionId, origin, speakerName, sound: pcm, signal: controller.signal, ...(tvAt >= 0 ? { context: tvMoment.CONTEXT } : {}),
                        onDelta: delta => { if (!streaming) return; speaker.push(delta); showStreamed(); }
                    });
                } catch (error) {
                    stopSpeech();
                    // 说到一半被停掉：屏幕上留着这半段，再听一遍时念的也要是它，不是更早的回答
                    if (controller.signal.aborted && shownText) lastTurns.set(device.id, { title: transcript, text: shownText });
                    send('E', controller.signal.aborted ? '回答超时，请重试' : String(error.message || 'AI 回答失败').slice(0, 200));
                    send('D', JSON.stringify({ ok: false }));
                    return;
                } finally {
                    controller.signal.removeEventListener('abort', stopSpeech);
                }
                if (answer.sessionId) await keys.setChatSession(device.id, answer.sessionId).catch(() => {});
                if (answer.sessionId) {
                    await require('../models/ai-chat-repository').markOrigin(answer.sessionId, user.username, origin)
                        .catch(error => console.warn('[device] mark origin failed:', error.message));
                }
                if (!streaming) lap('answer');
                const reply = streaming || reminded ? answer.reply : await shorten({ question: transcript, reply: answer.reply, signal: controller.signal });
                if (!streaming) lap('shorten');
                const shown = voice.plainText(reply) || '（没有回答）';
                if (shown !== shownText) send('R', shown);
                if (reply) lastTurns.set(device.id, { title: transcript, text: reply });
                const note = { title: transcript, text: reply, silent: false, spoken: voice.spokenText(reply), fromMs: 0, totalMs: 0 };
                if (reply && !muted) lastSpoken.set(device.id, note);
                if (controller.signal.aborted) speech$.abort();
                const result = await speaker.finish(reply);
                let spoken = result.audioBytes > 0;
                if (!speech$.signal.aborted) note.totalMs = audioMs(result.audioBytes);
                const text = voice.spokenText(reply);
                // 回退：平台默认语音合成（整段 WAV，转成 16 kHz 后分帧）。
                if (!spoken && !muted && text && !controller.signal.aborted && !res.destroyed) {
                    send('S', 'speaking');
                    try {
                        const audio = await speech.synthesizeSpeech({ text, language: 'zh', signal: controller.signal });
                        const wav = voice.parseWav(audio.audio);
                        if (wav) {
                            const out = voice.toDevicePcm(wav);
                            for (let offset = 0; offset < out.length && !res.destroyed; offset += voice.AUDIO_FRAME_BYTES) {
                                sendAudio(out.subarray(offset, offset + voice.AUDIO_FRAME_BYTES));
                            }
                            spoken = true;
                        } else {
                            send('E', '语音合成格式设备暂不支持，只显示文字');
                        }
                    } catch (error) {
                        if (!controller.signal.aborted) console.warn('[device] fallback TTS failed:', error.message);
                        send('E', '语音合成失败，只显示文字');
                    }
                }
                send('D', JSON.stringify({ ok: true, sessionId: answer.sessionId || '', spoken }));
                console.log(`[device] turn ${origin}: ${laps.map(([name, ms]) => `${name} ${(ms / 1000).toFixed(2)}s`).join(', ')}`);
            });
        } finally {
            clearTimeout(timer);
            res.off('close', onClose);
            draft.end();
            release();
            if (!res.writableEnded && res.headersSent) res.end();
        }
    });
    return router;
}

function createKeysRouter({ keys = keysRepo, ownVoices = require('../models/device-own-voices').shared, favorites = favoriteVoices, alerts = require('../models/device-alerts'), reports = require('../models/device-reports'), pairing = require('../models/device-pairing'), remote = require('../models/device-remote-recording').shared } = {}) {
    const router = express.Router();
    router.use((req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        if (!req.user?.username) return res.status(401).json({ code: 'AUTH_REQUIRED', error: '请先登录' });
        next();
    });
    router.get('/', async (req, res) => {
        const [devices, counts] = await Promise.all([keys.listKeys(req.user.username), reports.counts(req.user.username).catch(() => new Map())]);
        res.json({ devices: devices.map(item => ({ ...item, reports: counts.get(item.id) || 0 })) });
    });
    // 这台设备的出错记录，只有本人能看。
    router.get('/:id/reports', async (req, res) => {
        res.json({ reports: await reports.list({ username: req.user.username, deviceId: req.params.id }) });
    });
    router.post('/', async (req, res) => {
        try {
            res.status(201).json(await keys.createKey({ username: req.user.username, name: req.body?.name }));
        } catch (error) {
            res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_KEY_FAILED', error: error.statusCode ? error.message : '创建设备钥匙失败' });
        }
    });
    // 配对新设备：生成一次性配对码、查询是否配好、取消。配对码只返回给本人这一次。
    router.post('/pairing', async (req, res) => {
        try {
            res.status(201).json(await pairing.start({ username: req.user.username, name: req.body?.name, kind: req.body?.kind, address: req.socket.localAddress, port: req.socket.localPort, origin: req.headers.origin, admin: req.user.isSuper === true }));
        } catch (error) {
            if (!error.statusCode) console.error('[device] pairing start failed:', error.message);
            res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_PAIR_FAILED', error: error.statusCode ? error.message : '生成配对码失败' });
        }
    });
    router.get('/pairing', (req, res) => res.json(pairing.status(req.user.username)));
    router.delete('/pairing', (req, res) => res.json({ cancelled: pairing.cancel(req.user.username) }));
    // 网页让 AI Passport 录音：看本人每台设备录到哪了；{ on } 开始或结束。眼镜不支持。
    const recorders = async username => (await keys.listKeys(username)).filter(item => !item.revoked && !item.disabled && item.kind !== 'glasses');
    router.get('/recording', async (req, res) => {
        res.json({ devices: (await recorders(req.user.username)).map(item => ({ id: item.id, name: item.name, ...remote.status(item.id) })) });
    });
    router.post('/:id/recording', async (req, res) => {
        const device = (await recorders(req.user.username)).find(item => item.id === req.params.id);
        if (!device) return res.status(404).json({ code: 'DEVICE_NONE', error: '没有可用的设备' });
        if (typeof req.body?.on !== 'boolean') return res.status(400).json({ code: 'DEVICE_RECORDING_INVALID', error: '要说明开始还是结束' });
        res.json({ id: device.id, name: device.name, ...(req.body.on ? remote.start(device.id) : remote.stop(device.id)) });
    });
    // 收藏的音色：粘贴 Fish Audio 链接，先看是谁、试听，再加进本人设备的音色列表。
    const voiceRoute = work => async (req, res) => {
        try { await work(req, res); } catch (error) {
            if (!error.statusCode) console.error('[device] favorite voices failed:', error.message);
            res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_VOICES_FAILED', error: error.statusCode ? error.message : '音色没处理成功' });
        }
    };
    const voiceLists = async user => {
        const [voices, own] = await Promise.all([favorites.list(user.username), ownVoices.list(user)]);
        return { voices, own: own.filter(item => !voices.some(other => other.id === item.id)).map(({ id, name }) => ({ id, name })), max: MAX_EXTRA };
    };
    router.get('/voices', voiceRoute(async (req, res) => { res.json(await voiceLists(req.user)); }));
    router.get('/voices/find', voiceRoute(async (req, res) => { res.json(await favorites.find(req.query.link)); }));
    router.post('/voices', voiceRoute(async (req, res) => { res.status(201).json(await favorites.add(req.user.username, req.body?.link, await ownVoices.list(req.user))); }));
    router.delete('/voices/:id', voiceRoute(async (req, res) => {
        const removed = await favorites.remove(req.user.username, req.params.id);
        // 正在用它的设备换回默认音色
        if (removed) for (const item of await keys.listKeys(req.user.username)) if (item.voiceId === req.params.id) await keys.setVoice(item.id, '');
        res.status(removed ? 200 : 404).json({ removed });
    }));
    // 停用 / 恢复：设备丢了先停用，正在进行的一轮马上断开。
    router.post('/:id/disabled', async (req, res) => {
        const disabled = req.body?.disabled === true;
        const changed = await keys.setDisabled({ id: req.params.id, username: req.user.username, disabled });
        if (changed && disabled) {
            activeDevices.get(req.params.id)?.controller.abort();
            remote.forget(req.params.id);
        }
        res.status(changed ? 200 : 404).json({ disabled, changed });
    });
    // /test-alert 发给所有设备，/:id/test-alert 只发给这一台
    router.post(['/test-alert', '/:id/test-alert'], async (req, res) => {
        const id = await alerts.add({ username: req.user.username, deviceId: req.params.id || '', title: '这是一条测试提醒', body: '主动提醒工作正常。以后定时任务和长时间的对话完成时，我都会这样告诉你。' });
        res.status(id ? 201 : 409).json(id ? { id } : { code: 'DEVICE_NONE', error: '没有可用的设备' });
    });
    router.delete('/:id', async (req, res) => {
        const revoked = await keys.revokeKey({ id: req.params.id, username: req.user.username });
        if (revoked) {
            activeDevices.get(req.params.id)?.controller.abort();
            lastTurns.delete(req.params.id);
            lastSpoken.delete(req.params.id);
            remote.forget(req.params.id);
            await reports.removeDevice(req.params.id).catch(error => console.warn('[device] reports not removed:', error.message));
        }
        res.status(revoked ? 200 : 404).json({ revoked });
    });
    return router;
}

module.exports = { REMINDER_HINT, claimDevice, fishStreamPcm, voicesText, createVoiceRouter, createKeysRouter, chatTurn, readPcmBody, pickChatSession, SESSION_GAP_MS };
