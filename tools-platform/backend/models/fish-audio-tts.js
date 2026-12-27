'use strict';

// Web 端对话消息快速朗读服务：复用「语音生成」技能同一套 Fish Audio 密钥、权限与 12 款官方音色，
// 采用 s2.1-pro-free -> s3-pro-free 自动切换与故障冷却，首块音频就绪即透传 MP3 流给浏览器播放。

const voiceCreator = require('./voice-creator-agent');
const deviceVoice = require('./device-voice');

const FISH_TTS_URL = 'https://api.fish.audio/v1/tts';
const TTS_MODELS = ['s2.1-pro-free', 's3-pro-free'];
const FIRST_CHUNK_TIMEOUT_MS = 6500;
const MODEL_REST_MS = 10 * 60 * 1000;
const MAX_READ_ALOUD_CHARS = 1200;
// 手机设置里的五种音色对应的 Fish 官方音色
const PERSONA_VOICES = Object.freeze({ kore: '语彤', aoede: '雨薇', zephyr: '晓彤', charon: '建国', puck: '浩然' });
const TOOL_FOOTER_RE = /\s*（\s*本轮调用工具\s*\d+\s*次[^）]*）\s*$/u;

const modelRestUntil = new Map();

function ttsError(code, message, statusCode = 500) {
    return Object.assign(new Error(message), { code, statusCode });
}

function cleanReadAloudText(raw, maxChars = MAX_READ_ALOUD_CHARS) {
    const stripped = String(raw || '').replace(TOOL_FOOTER_RE, '');
    const plain = deviceVoice.plainText(stripped).replace(/\s*\n+\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!plain || !/[\p{L}\p{N}]/u.test(plain)) return '';
    return plain.slice(0, Math.max(1, Number(maxChars) || MAX_READ_ALOUD_CHARS));
}

function publicVoice(item) {
    return {
        id: item.id,
        name: item.name,
        nameEn: item.nameEn || item.name,
        title: item.title || item.name,
        gender: item.gender || '',
        age: item.age || '',
        accent: item.accent || '',
        isDefault: Boolean(item.isDefault)
    };
}

function resolveVoice(query, voices = voiceCreator.OFFICIAL_VOICES) {
    const list = Array.isArray(voices) && voices.length ? voices : voiceCreator.OFFICIAL_VOICES;
    if (query) {
        const q = String(query).trim().toLowerCase();
        const hit = list.find(v =>
            String(v.id || '').toLowerCase() === q
            || String(v.name || '').toLowerCase() === q
            || String(v.nameEn || '').toLowerCase() === q
            || String(v.title || '').toLowerCase().includes(q)
        );
        if (hit) return hit;
    }
    return list.find(v => v.isDefault) || list[0];
}

async function getReadAloudStatus(user, { creator = voiceCreator } = {}) {
    const allowed = Boolean(await creator.canUseVoiceCreator(user));
    if (!allowed) {
        return {
            enabled: false,
            allowed: false,
            hasKey: false,
            provider: 'fish-audio',
            voices: [],
            defaultVoiceId: ''
        };
    }
    const apiKey = String((await creator.getApiKey(user?.username)) || '').trim();
    const hasKey = Boolean(apiKey);
    const voices = (creator.OFFICIAL_VOICES || []).map(publicVoice);
    const defaultVoice = resolveVoice('', creator.OFFICIAL_VOICES);
    return {
        enabled: hasKey,
        allowed: true,
        hasKey,
        provider: 'fish-audio',
        voices,
        defaultVoiceId: defaultVoice?.id || ''
    };
}

async function openModelStream({ model, body, apiKey, signal, fetchImpl, firstChunkTimeoutMs }) {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new Error(`Fish Audio ${model} 首音超时`)), firstChunkTimeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
    let reader = null;
    try {
        const response = await fetchImpl(FISH_TTS_URL, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                model
            },
            body,
            signal: combinedSignal
        });
        if (!response.ok || !response.body) {
            const detail = await response.text().catch(() => '');
            throw ttsError('FISH_AUDIO_UPSTREAM', `Fish Audio ${model} (${response.status}): ${detail.slice(0, 140)}`, 502);
        }
        reader = typeof response.body.getReader === 'function'
            ? response.body.getReader()
            : null;
        if (reader) {
            let firstChunk = null;
            while (!firstChunk) {
                const { done, value } = await reader.read();
                if (done) break;
                const buf = Buffer.isBuffer(value) ? value : Buffer.from(value || []);
                if (buf.length > 0) {
                    firstChunk = buf;
                    break;
                }
            }
            clearTimeout(timer);
            if (!firstChunk) {
                throw ttsError('FISH_AUDIO_EMPTY', `Fish Audio ${model} 未返回有效音频`, 502);
            }
            return {
                firstChunk,
                async *rest() {
                    try {
                        for (;;) {
                            if (signal?.aborted) break;
                            const { done, value } = await reader.read();
                            if (done) break;
                            const buf = Buffer.isBuffer(value) ? value : Buffer.from(value || []);
                            if (buf.length > 0) yield buf;
                        }
                    } finally {
                        try { await reader.cancel(); } catch (_) {}
                    }
                }
            };
        }
        // Node Readable / AsyncIterable fallback
        const iterator = response.body[Symbol.asyncIterator]();
        let firstChunk = null;
        while (!firstChunk) {
            const next = await iterator.next();
            if (next.done) break;
            const buf = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value || []);
            if (buf.length > 0) {
                firstChunk = buf;
                break;
            }
        }
        clearTimeout(timer);
        if (!firstChunk) {
            throw ttsError('FISH_AUDIO_EMPTY', `Fish Audio ${model} 未返回有效音频`, 502);
        }
        return {
            firstChunk,
            async *rest() {
                try {
                    for (;;) {
                        if (signal?.aborted) break;
                        const next = await iterator.next();
                        if (next.done) break;
                        const buf = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value || []);
                        if (buf.length > 0) yield buf;
                    }
                } finally {
                    try { await iterator.return?.(); } catch (_) {}
                }
            }
        };
    } catch (error) {
        clearTimeout(timer);
        if (reader) {
            try { await reader.cancel(); } catch (_) {}
        }
        if (signal?.aborted) throw error;
        if (timeout.signal.aborted) {
            throw ttsError('FISH_AUDIO_TIMEOUT', timeout.signal.reason?.message || 'Fish Audio 首音超时', 504);
        }
        throw error;
    }
}

async function synthesizeFishStream(
    { text, voice = '', user, format = 'mp3', signal } = {},
    { creator = voiceCreator, fetchImpl = fetch, firstChunkTimeoutMs = FIRST_CHUNK_TIMEOUT_MS, now = () => Date.now() } = {}
) {
    if (!(await creator.canUseVoiceCreator(user))) {
        throw ttsError('VOICE_CREATOR_FORBIDDEN', '当前账号未开放语音朗读能力', 403);
    }
    const cleanText = cleanReadAloudText(text);
    if (!cleanText) {
        throw ttsError('AI_SPEECH_SYNTHESIS_EMPTY', '没有可朗读的文字内容', 400);
    }
    const apiKey = String((await creator.getApiKey(user?.username)) || '').trim();
    if (!apiKey) {
        throw ttsError('FISH_AUDIO_NOT_CONFIGURED', '未配置 Fish Audio API 密钥', 503);
    }
    const matched = resolveVoice(voice, creator.OFFICIAL_VOICES);
    const cleanFormat = format === 'wav' ? 'wav' : 'mp3';
    const mimeType = cleanFormat === 'wav' ? 'audio/wav' : 'audio/mpeg';
    const body = JSON.stringify({
        text: cleanText,
        reference_id: matched.id,
        format: cleanFormat,
        ...(cleanFormat === 'mp3' ? { mp3_bitrate: 128 } : {}),
        latency: 'balanced'
    });

    const ts = now();
    const ready = TTS_MODELS.filter(model => (modelRestUntil.get(model) || 0) <= ts);
    let lastError = null;
    for (const model of ready.length ? ready : TTS_MODELS) {
        try {
            const stream = await openModelStream({ model, body, apiKey, signal, fetchImpl, firstChunkTimeoutMs });
            modelRestUntil.delete(model);
            return {
                provider: 'fish-audio',
                model,
                voiceId: matched.id,
                voiceName: matched.name,
                mimeType,
                firstChunk: stream.firstChunk,
                rest: stream.rest
            };
        } catch (error) {
            lastError = error;
            if (signal?.aborted) throw error;
            modelRestUntil.set(model, now() + MODEL_REST_MS);
            console.warn('[fish-tts] model unavailable, trying next:', error.message);
        }
    }
    throw lastError || ttsError('FISH_AUDIO_FAILED', 'Fish Audio 朗读合成失败', 502);
}

/** 合成完整的一段 MP3，给不能边收边播的手机端用 */
async function synthesizeFishAudio({ text, voice = '', user, signal } = {}, deps = {}) {
    const chosen = PERSONA_VOICES[String(voice || '').trim().toLowerCase()] || voice;
    const stream = await synthesizeFishStream({ text, voice: chosen, user, signal }, deps);
    const chunks = [stream.firstChunk];
    for await (const chunk of stream.rest()) chunks.push(chunk);
    if (signal?.aborted) throw ttsError('FISH_AUDIO_TIMEOUT', 'Fish Audio 合成未完成', 504);
    return { audio: Buffer.concat(chunks), mimeType: stream.mimeType, model: stream.model, voice: stream.voiceName };
}

function resetModelCooldowns() {
    modelRestUntil.clear();
}

module.exports = {
    FISH_TTS_URL,
    TTS_MODELS,
    MAX_READ_ALOUD_CHARS,
    cleanReadAloudText,
    resolveVoice,
    getReadAloudStatus,
    synthesizeFishStream,
    synthesizeFishAudio,
    resetModelCooldowns
};
