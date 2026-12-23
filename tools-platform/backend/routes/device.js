'use strict';
// 硬件设备语音对话（POST /api/device/voice-turn）与设备钥匙管理（/api/device-keys）。
// 协议与限制见 docs/device-voice.md；帧格式与音频处理见 models/device-voice.js。
const express = require('express');
const { runWithTenant } = require('../models/tenant-context');
const voice = require('../models/device-voice');
const keysRepo = require('../models/device-keys-repository');
const { createSpeaker } = require('../models/device-speaker');

const TURN_TIMEOUT_MS = 150 * 1000;
const FISH_TTS_URL = 'https://api.fish.audio/v1/tts';
// 距上一轮超过这么久就自动开新对话；同一段时间内的问答归入同一个对话。
const SESSION_GAP_MS = 30 * 60 * 1000;

/** 这一轮接着哪个对话：设备要求新对话、没有旧对话或间隔过久时返回 ''（新建）。 */
function pickChatSession(device, { forceNew = false, now = Date.now(), gapMs = SESSION_GAP_MS } = {}) {
    if (forceNew || !device.chatSessionId) return '';
    if (!device.chatTurnAt || now - device.chatTurnAt > gapMs) return '';
    return device.chatSessionId;
}
const activeDevices = new Set();

function bearer(req) {
    const header = String(req.headers.authorization || '');
    return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

/** 读取裸 PCM 请求体；超过上限立即停止接收。 */
function readPcmBody(req, limit) {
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
                finish(Object.assign(new Error(`录音超过 ${voice.MAX_INPUT_SECONDS} 秒`), { statusCode: 413, code: 'DEVICE_AUDIO_TOO_LONG' }));
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => finish(null, Buffer.concat(chunks, size)));
        req.on('error', error => finish(error));
        req.on('aborted', () => finish(Object.assign(new Error('上传中断'), { code: 'DEVICE_UPLOAD_ABORTED' })));
    });
}

/** 以钥匙所属账号的身份走首页同一条对话链路；返回 { sessionId, reply }。 */
async function chatTurn({ user, text, sessionId, signal, onDelta }) {
    const aiRouter = require('./ai');
    const { createVirtualResponse } = require('../models/channels/dragon-claw-channel-bridge');
    let streamed = '';
    let finalPayload = null;
    let failure = null;
    let currentSession = sessionId;
    const res = createVirtualResponse(event => {
        if (event.type === 'start' && event.sessionId) currentSession = event.sessionId;
        else if (event.type === 'delta' && event.delta) {
            streamed += event.delta;
            onDelta?.(event.delta);
        }
        else if (event.type === 'done') finalPayload = event;
        else if (event.type === 'error') failure = String(event.error || 'AI 回答失败');
        else if (event.type === 'http-json' && event.status >= 400) failure = String(event.body?.error || `AI 回答失败（HTTP ${event.status}）`);
    });
    if (signal.aborted) res.abort();
    else signal.addEventListener('abort', () => res.abort(), { once: true });
    await aiRouter.handleChatRequest({
        method: 'POST',
        path: '/chat',
        headers: {},
        user,
        deviceClient: true, // 设备对话完全访问（见 agent-run-manager.applyDeviceAccess）
        get: () => '',
        body: {
            messages: [{ role: 'user', content: text }],
            context: voice.VOICE_CONTEXT,
            pageTitle: 'AI Passport 语音',
            pagePath: '/',
            sessionId: sessionId || undefined,
            persist: true,
            stream: true,
            agent: 'dragon-claw-home',
            uiLanguage: 'zh-CN'
        }
    }, res);
    if (failure) throw Object.assign(new Error(failure), { code: 'DEVICE_CHAT_FAILED' });
    if (signal.aborted && !finalPayload) throw Object.assign(new Error('回答超时'), { code: 'DEVICE_CHAT_TIMEOUT' });
    return { sessionId: finalPayload?.sessionId || currentSession || '', reply: String(finalPayload?.reply || streamed).trim() };
}

/**
 * 用「语音生成」技能同一套 Fish Audio 接口（同一个保险箱密钥、同一组官方音色）合成，
 * 直接要 16 kHz 单声道 s16le PCM，并边收边回调，设备不用等整段合成完就开始播放。
 * 返回送出的 PCM 字节数；没有密钥、没有权限或接口出错时抛错，由调用方回退到平台默认合成。
 */
async function fishStreamPcm({ text, user, signal, onPcm, voiceName = '语彤' }) {
    const creator = require('../models/voice-creator-agent');
    if (!(await creator.canUseVoiceCreator(user))) throw new Error('voice-creator not permitted');
    const apiKey = await creator.getApiKey(user?.username);
    if (!apiKey) throw new Error('FISH_AUDIO_API_KEY not configured');
    const matched = creator.findVoice(voiceName) || creator.OFFICIAL_VOICES[0];
    const response = await fetch(FISH_TTS_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', model: 's2.1-pro-free' },
        body: JSON.stringify({ text, reference_id: matched.id, format: 'pcm', sample_rate: voice.DEVICE_SAMPLE_RATE, latency: 'balanced' }),
        signal
    });
    if (!response.ok || !response.body) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Fish Audio ${response.status}: ${detail.slice(0, 160)}`);
    }
    let bytes = 0;
    for await (const chunk of response.body) {
        if (signal?.aborted) break;
        const data = Buffer.from(chunk);
        bytes += data.length;
        onPcm(data);
    }
    return bytes;
}

function createVoiceRouter({ speech = require('../models/ai-speech'), chat = chatTurn, keys = keysRepo, streamTts = fishStreamPcm } = {}) {
    const router = express.Router();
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
        if (!['audio/l16', 'application/octet-stream'].includes(contentType)) {
            return res.status(415).json({ code: 'DEVICE_AUDIO_FORMAT', error: '请上传 16 kHz、16 bit、单声道 PCM（audio/L16）' });
        }
        const { device, user } = identity;
        if (activeDevices.has(device.id)) return res.status(429).json({ code: 'DEVICE_BUSY', error: '上一轮对话还没结束' });
        activeDevices.add(device.id);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TURN_TIMEOUT_MS);
        const onClose = () => { if (!res.writableEnded) controller.abort(); };
        res.on('close', onClose);
        const send = (type, payload) => { if (!res.destroyed && !res.writableEnded) res.write(voice.frame(type, payload)); };
        try {
            let pcm;
            try {
                pcm = await readPcmBody(req, voice.MAX_INPUT_BYTES);
            } catch (error) {
                return res.status(error.statusCode || 400).json({ code: error.code || 'DEVICE_UPLOAD_FAILED', error: error.message });
            }
            res.status(200);
            res.setHeader('Content-Type', 'application/x-device-voice-frames');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders();
            if (pcm.length < voice.MIN_INPUT_BYTES) {
                send('E', '录音太短，请按住按键说完再松开');
                send('D', JSON.stringify({ ok: false }));
                return;
            }
            await runWithTenant(user.tenantId, async () => {
                send('S', 'recognizing');
                let transcript;
                try {
                    const file = { buffer: voice.pcmToWav(pcm), mimetype: 'audio/wav', originalname: 'device.wav' };
                    transcript = String((await speech.recognize({ file, signal: controller.signal })).text || '').trim();
                } catch (error) {
                    send('E', controller.signal.aborted ? '识别超时，请重试' : '语音识别失败，请稍后再试');
                    send('D', JSON.stringify({ ok: false }));
                    return;
                }
                send('T', transcript);
                if (!transcript) {
                    send('E', '没听清，请再说一遍');
                    send('D', JSON.stringify({ ok: false }));
                    return;
                }
                send('S', 'thinking');
                const sessionId = pickChatSession(device, { forceNew: req.headers['x-device-new-session'] === '1' });
                // 边想边念：回答流式到达时逐句合成下发，第一句出声不用等整段回答写完。
                const speech$ = new AbortController();
                const stopSpeech = () => speech$.abort();
                controller.signal.addEventListener('abort', stopSpeech, { once: true });
                const speaker = createSpeaker({
                    synth: ({ text, signal, onPcm }) => streamTts({ text, user, signal, onPcm }),
                    sendAudio: data => { if (!res.destroyed) send('A', data); },
                    signal: speech$.signal,
                    onFirstAudio: () => send('S', 'speaking'),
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
                let answer;
                try {
                    answer = await chat({
                        user, text: transcript, sessionId, signal: controller.signal,
                        onDelta: delta => { speaker.push(delta); showStreamed(); }
                    });
                } catch (error) {
                    stopSpeech();
                    send('E', controller.signal.aborted ? '回答超时，请重试' : String(error.message || 'AI 回答失败').slice(0, 200));
                    send('D', JSON.stringify({ ok: false }));
                    return;
                } finally {
                    controller.signal.removeEventListener('abort', stopSpeech);
                }
                if (answer.sessionId) await keys.setChatSession(device.id, answer.sessionId).catch(() => {});
                if (answer.sessionId) {
                    await require('../models/ai-chat-repository').markOrigin(answer.sessionId, user.username, 'device')
                        .catch(error => console.warn('[device] mark origin failed:', error.message));
                }
                const shown = voice.plainText(answer.reply) || '（没有回答）';
                if (shown !== shownText) send('R', shown);
                if (controller.signal.aborted) speech$.abort();
                const result = await speaker.finish(answer.reply);
                let spoken = result.audioBytes > 0;
                const text = voice.spokenText(answer.reply);
                // 回退：平台默认语音合成（整段 WAV，转成 16 kHz 后分帧）。
                if (!spoken && text && !controller.signal.aborted && !res.destroyed) {
                    send('S', 'speaking');
                    try {
                        const audio = await speech.synthesizeSpeech({ text, language: 'zh', signal: controller.signal });
                        const wav = voice.parseWav(audio.audio);
                        if (wav) {
                            const out = voice.toDevicePcm(wav);
                            for (let offset = 0; offset < out.length && !res.destroyed; offset += voice.AUDIO_FRAME_BYTES) {
                                send('A', out.subarray(offset, offset + voice.AUDIO_FRAME_BYTES));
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
            });
        } finally {
            clearTimeout(timer);
            res.off('close', onClose);
            activeDevices.delete(device.id);
            if (!res.writableEnded && res.headersSent) res.end();
        }
    });
    return router;
}

function createKeysRouter({ keys = keysRepo } = {}) {
    const router = express.Router();
    router.use((req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        if (!req.user?.username) return res.status(401).json({ code: 'AUTH_REQUIRED', error: '请先登录' });
        next();
    });
    router.get('/', async (req, res) => {
        res.json({ devices: await keys.listKeys(req.user.username) });
    });
    router.post('/', async (req, res) => {
        try {
            res.status(201).json(await keys.createKey({ username: req.user.username, name: req.body?.name }));
        } catch (error) {
            res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_KEY_FAILED', error: error.statusCode ? error.message : '创建设备钥匙失败' });
        }
    });
    router.delete('/:id', async (req, res) => {
        const revoked = await keys.revokeKey({ id: req.params.id, username: req.user.username });
        res.status(revoked ? 200 : 404).json({ revoked });
    });
    return router;
}

module.exports = { createVoiceRouter, createKeysRouter, chatTurn, readPcmBody, pickChatSession, SESSION_GAP_MS };
