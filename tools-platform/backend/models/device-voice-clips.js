'use strict';
// 在设备上按住说的每句话，把原声留在对话里：挂在那条提问的 events 里（{ type: 'recording', id, voice: true }），
// 网页和手机用播放长录音的同一个地址（GET /api/device-recordings/<id>）播放。
// 存文件在后台做，不拖慢回答；只有本人能取，对话删掉后就取不到，文件随后清理。
const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const { getDataDir } = require('./tenant-context');
const { convert, SHORT_FILTER, TYPES } = require('./device-recordings');

const DAY_MS = 24 * 60 * 60 * 1000;
const validId = id => /^[0-9a-f]{16}$/.test(String(id || ''));
const directory = () => path.join(getDataDir(), 'device-voice-clips');
const jobs = new Map();        // 正在存的：编号 → 存完时结束
const swept = new Map();       // 数据目录 → 上次清理的时间

async function load(dir, id) {
    try { return JSON.parse(await fsp.readFile(path.join(dir, `${id}.json`), 'utf8')); } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}
async function save(dir, clip) {
    const target = path.join(dir, `${clip.id}.json`);
    await fsp.writeFile(`${target}.tmp`, JSON.stringify(clip), { mode: 0o600 });
    await fsp.rename(`${target}.tmp`, target);
}
const discard = (dir, id) => Promise.all(['json', 'json.tmp', 'pcm', ...Object.keys(TYPES)].map(ext => fsp.rm(path.join(dir, `${id}.${ext}`), { force: true })));

/**
 * 留下一句话的原声。立即返回 { id, belongsTo(对话编号) }，存文件在后台；存不成只记日志，不影响对话。
 * clean：卡片的麦克风录得轻、有底噪，存之前清理一下。在账号的团队里调用。
 */
function keep({ username, pcm, clean = false }, { toAudio = convert, now = Date.now } = {}) {
    const dir = directory();
    const clip = { id: crypto.randomBytes(8).toString('hex'), username, sessionId: '', at: now() };
    const stem = path.join(dir, clip.id);
    let work = Promise.resolve();
    const then = step => {
        const job = work = work.then(step).catch(error => console.warn('[device] voice clip not saved:', error.message));
        jobs.set(clip.id, job);
        job.then(() => { if (jobs.get(clip.id) === job) jobs.delete(clip.id); });
    };
    then(async () => {
        await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
        await save(dir, clip);
        await fsp.writeFile(`${stem}.pcm`, pcm, { mode: 0o600 });
        clip.ext = await toAudio(stem, undefined, clean && SHORT_FILTER);
        await save(dir, clip);
        await fsp.rm(`${stem}.pcm`, { force: true });
    });
    return {
        id: clip.id,
        belongsTo(sessionId) {
            if (!sessionId || clip.sessionId === sessionId) return;
            clip.sessionId = sessionId;
            then(() => save(dir, clip));
        }
    };
}

/** 给网页播放：只有本人能取，对话还在才给；还没存好时等它存完。在账号的团队里调用。 */
async function playable({ id, username }, { chats = require('./ai-chat-repository') } = {}) {
    if (!validId(id)) return null;
    await jobs.get(id);
    const dir = directory();
    const clip = await load(dir, id);
    if (!clip?.ext || clip.username !== username) return null;
    // 新对话的第一句：对话可能还没入库，一天内照常能听
    const alive = clip.sessionId && await chats.getSession(clip.sessionId);
    if (!alive && Date.now() - clip.at > DAY_MS) return null;
    if (!alive && clip.sessionId && !require('./chat-live-runs').isRunning(clip.sessionId, username)) return null;
    return { path: path.join(dir, `${id}.${clip.ext}`), type: TYPES[clip.ext] };
}

/** 对话已经删掉的、没存成的一起清理。最近一小时的不动：可能还在回答。在账号的团队里调用。 */
async function sweep({ chats = require('./ai-chat-repository'), now = Date.now() } = {}) {
    const dir = directory();
    const names = await fsp.readdir(dir).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    const kept = new Map();
    for (const name of names.filter(item => /^[0-9a-f]{16}\.json$/.test(item))) {
        const id = name.slice(0, 16);
        const clip = await load(dir, id).catch(() => null);
        if (!clip || jobs.has(id) || now - clip.at < DAY_MS / 24) continue;
        if (clip.ext && clip.sessionId) {
            if (!kept.has(clip.sessionId)) kept.set(clip.sessionId, Boolean(await chats.getSession(clip.sessionId)));
            if (kept.get(clip.sessionId)) continue;
        }
        await discard(dir, id);
    }
}

/** 一天最多清理一次，在后台做。 */
function sweepSometimes(options = {}) {
    const dir = directory();
    if (Date.now() - (swept.get(dir) || 0) < DAY_MS) return;
    swept.set(dir, Date.now());
    sweep(options).catch(error => console.warn('[device] voice clips not swept:', error.message));
}

module.exports = { keep, playable, sweep, sweepSometimes };
