'use strict';

// Web 端对话消息快速朗读服务：复用「语音生成」技能同一套 Fish Audio 密钥、权限与 12 款官方音色，
// 采用 s2.1-pro-free -> s3-pro-free 自动切换与故障冷却，首块音频就绪即透传 MP3 流给浏览器播放。

const voiceCreator = require('./voice-creator-agent');
const deviceVoice = require('./device-voice');
const defaultOwnVoices = require('./device-own-voices').shared;
const defaultFavoriteVoices = require('./device-favorite-voices').shared;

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

function publicVoice(item, source = 'official') {
    return {
        id: item.id,
        name: item.name,
        nameEn: item.nameEn || item.name,
        title: item.title || item.name,
        gender: item.gender || '',
        age: item.age || '',
        accent: item.accent || '',
        source: item.source || source,
        author: item.author || '',
        sample: item.sample || '',
        isDefault: Boolean(item.isDefault)
    };
}

async function listAvailableVoices(user, { creator = voiceCreator, ownVoices = defaultOwnVoices, favorites = defaultFavoriteVoices } = {}) {
    const official = (creator.OFFICIAL_VOICES || []).map(item => publicVoice(item, 'official'));
    const seen = new Set(official.map(item => item.id));
    const extras = [];
    if (user?.username) {
        const [ownList, favList] = await Promise.all([
            ownVoices?.list ? ownVoices.list(user).catch(() => []) : [],
            favorites?.list ? favorites.list(user.username).catch(() => []) : []
        ]);
        for (const item of Array.isArray(ownList) ? ownList : []) {
            if (!item?.id || seen.has(item.id)) continue;
            seen.add(item.id);
            extras.push(publicVoice({ id: item.id, name: item.name, title: item.title || item.name }, 'own'));
        }
        for (const item of Array.isArray(favList) ? favList : []) {
            if (!item?.id || seen.has(item.id)) continue;
            seen.add(item.id);
            extras.push(publicVoice({
                id: item.id,
                name: item.name,
                title: item.title || item.name,
                author: item.author || '',
                sample: item.sample || ''
            }, 'favorite'));
        }
    }
    return [...official, ...extras];
}

function resolveVoice(query, voices = voiceCreator.OFFICIAL_VOICES) {
    const list = Array.isArray(voices) && voices.length ? voices : voiceCreator.OFFICIAL_VOICES;
    if (query) {
        const raw = String(query).trim().toLowerCase();
        const aliased = (PERSONA_VOICES[raw] || raw).toLowerCase();
        const hit = list.find(v =>
            String(v.id || '').toLowerCase() === aliased
            || String(v.name || '').toLowerCase() === aliased
            || String(v.nameEn || '').toLowerCase() === aliased
            || String(v.title || '').toLowerCase().includes(aliased)
        );
        if (hit) return hit;
    }
    return list.find(v => v.isDefault) || list[0];
}

async function getReadAloudStatus(user, deps = {}) {
    const { creator = voiceCreator, favorites = defaultFavoriteVoices } = deps;
    const allowed = Boolean(await creator.canUseVoiceCreator(user));
    if (!allowed) {
        return {
            enabled: false,
            allowed: false,
            hasKey: false,
            provider: 'fish-audio',
            voices: [],
            defaultVoiceId: '',
            selectedVoiceId: ''
        };
    }
    const [apiKey, voices, savedSelected] = await Promise.all([
        creator.getApiKey(user?.username),
        listAvailableVoices(user, deps),
        user?.username && favorites?.getSelectedVoice ? favorites.getSelectedVoice(user.username).catch(() => '') : ''
    ]);
    const hasKey = Boolean(String(apiKey || '').trim());
    const defaultVoice = resolveVoice('', voices);
    const defaultVoiceId = defaultVoice?.id || '';
    const selectedVoiceId = voices.some(v => v.id === savedSelected) ? savedSelected : defaultVoiceId;
    return {
        enabled: hasKey,
        allowed: true,
        hasKey,
        provider: 'fish-audio',
        voices,
        defaultVoiceId,
        selectedVoiceId
    };
}

async function setReadAloudVoice(user, voiceId, deps = {}) {
    const {
        creator = voiceCreator,
        favorites = defaultFavoriteVoices,
        deviceKeys = require('./device-keys-repository')
    } = deps;
    if (!user?.username || !(await creator.canUseVoiceCreator(user))) {
        throw ttsError('VOICE_CREATOR_FORBIDDEN', '当前账号未开放语音朗读能力', 403);
    }
    const voices = await listAvailableVoices(user, deps);
    const raw = String(voiceId || '').trim();
    let targetId = '';
    if (raw) {
        const q = (PERSONA_VOICES[raw.toLowerCase()] || raw).toLowerCase();
        const hit = voices.find(v =>
            String(v.id || '').toLowerCase() === q
            || String(v.name || '').toLowerCase() === q
            || String(v.nameEn || '').toLowerCase() === q
        );
        if (!hit) throw ttsError('VOICE_NOT_FOUND', '未找到指定的朗读音色', 400);
        targetId = hit.id;
    }
    if (favorites?.setSelectedVoice) {
        await favorites.setSelectedVoice(user.username, targetId);
    }
    if (deviceKeys?.setVoiceForUser) {
        await deviceKeys.setVoiceForUser(user.username, targetId).catch(() => {});
    }
    return getReadAloudStatus(user, deps);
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
    deps = {}
) {
    const {
        creator = voiceCreator,
        fetchImpl = fetch,
        firstChunkTimeoutMs = FIRST_CHUNK_TIMEOUT_MS,
        now = () => Date.now(),
        favorites = defaultFavoriteVoices
    } = deps;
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
    const voices = await listAvailableVoices(user, deps);
    let requestedVoice = String(voice || '').trim();
    if (!requestedVoice && user?.username && favorites?.getSelectedVoice) {
        requestedVoice = await favorites.getSelectedVoice(user.username).catch(() => '');
    }
    const matched = resolveVoice(requestedVoice, voices);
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
    return { audio: Buffer.concat(chunks), mimeType: stream.mimeType, provider: 'fish-audio', model: stream.model, voice: stream.voiceName };
}

function resetModelCooldowns() {
    modelRestUntil.clear();
}

module.exports = {
    FISH_TTS_URL,
    TTS_MODELS,
    MAX_READ_ALOUD_CHARS,
    cleanReadAloudText,
    listAvailableVoices,
    resolveVoice,
    getReadAloudStatus,
    setReadAloudVoice,
    synthesizeFishStream,
    synthesizeFishAudio,
    resetModelCooldowns
};
