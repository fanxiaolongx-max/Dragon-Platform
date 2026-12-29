'use strict';
// 收藏的音色：把 Fish Audio 上别人公开分享的声音加进本人设备的音色列表（卡片和眼镜用同一份）。
// 只收公开的声音，读资料不用密钥；朗读时仍走平台的合成接口和权限。
const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const { getDataDir, DEFAULT_TENANT_ID } = require('./tenant-context');
const creator = require('./voice-creator-agent');
const { shortName, MAX_OWN } = require('./device-own-voices');

const MAX_EXTRA = MAX_OWN;    // 官方音色以外一共能放几个：设备的列表最多 16 个
const TIMEOUT_MS = 8000;
const ID_RE = /^[0-9a-f]{32}$/;
const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

/** 从音色页或语音合成页的链接里找出 ID，也可以直接给 ID。 */
function parseVoiceId(text) {
    const value = String(text || '').trim();
    if (ID_RE.test(value.toLowerCase())) return value.toLowerCase();
    let url;
    try { url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`); } catch (_) { return ''; }
    if (!/^(?:[\w-]+\.)*fish\.audio$/i.test(url.hostname)) return '';
    const id = url.searchParams.get('modelId') || /\/m\/([0-9a-f]{32})(?:\/|$)/i.exec(url.pathname)?.[1] || '';
    return ID_RE.test(id.toLowerCase()) ? id.toLowerCase() : '';
}

/** 样音只用 Fish 自己的地址，网页会直接播放它。 */
function sampleUrl(samples) {
    for (const item of Array.isArray(samples) ? samples : []) {
        try {
            const url = new URL(item?.audio);
            if (url.protocol === 'https:' && url.hostname.endsWith('.fish.audio')) return url.href;
        } catch (_) { /* 看下一段 */ }
    }
    return '';
}

function createFavoriteVoices({ fetchImpl = (...args) => fetch(...args), directory = () => path.join(getDataDir(DEFAULT_TENANT_ID), 'device-voices') } = {}) {
    const file = username => path.join(directory(), `${crypto.createHash('sha256').update(String(username)).digest('hex').slice(0, 32)}.json`);
    let writing = Promise.resolve();
    const exclusive = work => { const run = writing.then(work); writing = run.catch(() => {}); return run; };

    async function readRecord(username) {
        try {
            const saved = JSON.parse(await fsp.readFile(file(username), 'utf8'));
            const voices = Array.isArray(saved.voices) ? saved.voices.filter(item => ID_RE.test(item?.id) && item.name) : [];
            const selectedVoiceId = ID_RE.test(String(saved.selectedVoiceId || '').trim().toLowerCase())
                ? String(saved.selectedVoiceId).trim().toLowerCase()
                : '';
            return { voices, selectedVoiceId };
        } catch (error) {
            if (error.code === 'ENOENT') return { voices: [], selectedVoiceId: '' };
            throw error;
        }
    }
    async function read(username) {
        return (await readRecord(username)).voices;
    }
    async function writeRecord(username, { voices, selectedVoiceId = '' }) {
        await fsp.mkdir(directory(), { recursive: true, mode: 0o700 });
        const temp = `${file(username)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        const payload = selectedVoiceId ? { voices, selectedVoiceId } : { voices };
        await fsp.writeFile(temp, JSON.stringify(payload), { mode: 0o600 });
        await fsp.rename(temp, file(username));
    }

    /** 加之前先看看是谁：名字、作者和样音。 */
    async function find(text) {
        const id = parseVoiceId(text);
        if (!id) throw failure(400, 'VOICE_LINK', '看不懂这个链接，请粘贴 Fish Audio 音色页的链接');
        if (creator.OFFICIAL_VOICES.some(item => item.id === id)) throw failure(409, 'VOICE_OFFICIAL', '这是官方音色，列表里已经有了');
        let response;
        try { response = await fetchImpl(`https://api.fish.audio/model/${id}`, { signal: AbortSignal.timeout(TIMEOUT_MS) }); } catch (_) { throw failure(502, 'VOICE_OFFLINE', '连不上 Fish Audio，请稍后再试'); }
        if ([400, 401, 403, 404, 422].includes(response.status)) throw failure(404, 'VOICE_NONE', '没找到这个声音，或者它不是公开的');
        if (!response.ok) throw failure(502, 'VOICE_OFFLINE', 'Fish Audio 暂时没有回应，请稍后再试');
        const item = await response.json().catch(() => null);
        if (item?._id !== id || item.type !== 'tts' || item.state !== 'trained' || item.visibility !== 'public' || item.dmca_taken_down) throw failure(404, 'VOICE_NONE', '没找到这个声音，或者它不是公开的');
        const title = String(item.title || '').replace(/[\s\p{C}]+/gu, ' ').trim().slice(0, 60);
        const name = shortName(title);
        if (!name) throw failure(422, 'VOICE_NAME', '这个声音没有名字，加不了');
        return { id, name, title, author: String(item.author?.nickname || '').slice(0, 40), sample: sampleUrl(item.samples) };
    }

    /** own 是自己做的声音，和收藏的一起占位置。 */
    async function add(username, text, own = []) {
        const voice = await find(text);
        return exclusive(async () => {
            const record = await readRecord(username);
            if (record.voices.some(item => item.id === voice.id) || own.some(item => item.id === voice.id)) throw failure(409, 'VOICE_EXISTS', '这个声音已经在列表里了');
            if (record.voices.length + own.length >= MAX_EXTRA) throw failure(409, 'VOICE_FULL', `自己做的和收藏的一共最多 ${MAX_EXTRA} 个，请先删掉一个`);
            await writeRecord(username, { voices: [...record.voices, voice], selectedVoiceId: record.selectedVoiceId });
            return voice;
        });
    }
    const remove = (username, id) => exclusive(async () => {
        const record = await readRecord(username);
        const left = record.voices.filter(item => item.id !== id);
        if (left.length === record.voices.length) return false;
        const nextSelected = record.selectedVoiceId === id ? '' : record.selectedVoiceId;
        await writeRecord(username, { voices: left, selectedVoiceId: nextSelected });
        return true;
    });
    const getSelectedVoice = async username => (await readRecord(username)).selectedVoiceId;
    const setSelectedVoice = (username, voiceId) => exclusive(async () => {
        const clean = String(voiceId || '').trim().toLowerCase();
        const nextSelected = ID_RE.test(clean) ? clean : '';
        const record = await readRecord(username);
        await writeRecord(username, { voices: record.voices, selectedVoiceId: nextSelected });
        return nextSelected;
    });
    return { list: read, find, add, remove, getSelectedVoice, setSelectedVoice };
}

module.exports = { createFavoriteVoices, parseVoiceId, MAX_EXTRA, shared: createFavoriteVoices() };
