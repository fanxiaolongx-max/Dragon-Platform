'use strict';
// 自己在 Fish Audio 上做的声音：排在官方音色后面，给硬件设备选。
// 用的是平台那把 Fish 密钥，所以只给超级管理员的设备看——自己做的声音多半是真人的，不能让别的账号用上。

const creator = require('./voice-creator-agent');

const LIST_URL = 'https://api.fish.audio/model?self=true&page_size=20&sort_by=created_at';
const MAX_OWN = 4;            // 设备的列表最多 16 个，官方音色占了 12 个
const FRESH_MS = 60 * 1000;
const TIMEOUT_MS = 4000;

/** 设备上名字只放得下 5 个汉字。中文标题最后带英文名（“亲切女声nico”）时只用英文名。 */
function shortName(title) {
    const clean = String(title || '').replace(/[\s\p{C}]+/gu, ' ').trim();
    const latin = /[^\x00-\x7f]\s*([A-Za-z][A-Za-z0-9-]{1,11})$/.exec(clean);
    if (latin) return latin[1];
    let name = '';
    for (const char of clean) {
        if (Buffer.byteLength(name + char) > 15) break;
        name += char;
    }
    return name.trim();
}

function createOwnVoices({ fetchImpl = (...args) => fetch(...args), getApiKey = owner => creator.getApiKey(owner), now = Date.now } = {}) {
    let known = null;         // 上次读到的；读不到时继续用它
    let readAt = -Infinity;
    let reading = null;

    async function read(username) {
        const apiKey = await getApiKey(username);
        if (!apiKey) return known || [];
        const response = await fetchImpl(LIST_URL, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!response.ok) throw new Error(`Fish Audio ${response.status}`);
        const { items } = await response.json();
        if (!Array.isArray(items)) throw new Error('Fish Audio 返回的列表看不懂');
        known = items
            .filter(item => /^[0-9a-f]{32}$/.test(item?._id) && item.state === 'trained' && item.type === 'tts')
            .filter(item => !creator.OFFICIAL_VOICES.some(voice => voice.id === item._id))
            .map(item => ({ id: item._id, name: shortName(item.title), own: true }))
            .filter(item => item.name)
            .slice(0, MAX_OWN);
        return known;
    }

    /** 这个账号自己做的声音。读不到 Fish 时用上次的，不影响官方音色。 */
    async function list(user) {
        const { isSuperAdmin } = require('../middleware/auth');
        if (!isSuperAdmin(user)) return [];
        if (now() - readAt < FRESH_MS) return known || [];
        reading ||= read(user.username).catch(error => {
            console.warn('[device] own voices unavailable:', error.message);
            return known || [];
        }).finally(() => { readAt = now(); reading = null; });
        return reading;
    }
    return { list };
}

module.exports = { createOwnVoices, shortName, MAX_OWN, shared: createOwnVoices() };
