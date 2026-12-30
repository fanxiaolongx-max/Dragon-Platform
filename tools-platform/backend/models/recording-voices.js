'use strict';
// 录音里的说话人：列出每段录音里有谁、把“说话人 1”改成真名（文字稿和总结一起改），并按需记住这个人的声音。
// 不认识但说得够多的人自动记成“陌生人 N”，以后的录音里能对上同一个人；起名后所有录音一起改，声纹转进名单（voiceprints.js）。
const fs = require('fs');
const fsp = require('fs/promises');
const { spawn } = require('child_process');
const recordings = require('./device-recordings');
const voiceprints = require('./voiceprints');

const RATE = 16000;
const PIECE_SECONDS = 5;             // 记声音时切成这么长的小段，互相比较，剔除混进来的别人
const MAX_PIECES = 24;               // 长录音跨时段最多采样 24 段（约 2 分钟），覆盖开头/中间/结尾的不同语气与距离
const STRANGER = /^陌生人 \d+$/;
const LIST_MAX = 20;
const { UNKNOWN } = recordings;
const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

/** 名字会写进 Markdown 和总结的素材里，去掉会打乱格式的符号。 */
const safeName = name => voiceprints.cleanName(String(name || '').replace(/[*`<>[\]\\|]/g, ''));

/** 早先的录音没有单独存分段：从回复的文字里读回来。 */
function parseReply(content, total) {
    const [head, body = ''] = String(content).split('### 完整文字\n');
    const segments = body.split('\n\n').flatMap(line => {
        const match = /^\*\*(?:(\d+):)?(\d\d):(\d\d)(?: (.+?))?\*\* ([\s\S]*)$/.exec(line);
        if (!match) return [];
        const failed = match[5] === '（这一段没有识别出来）';
        return [{ at: (Number(match[1]) || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]), name: match[4] || '', text: failed ? '' : match[5], failed }];
    });
    segments.forEach((item, i) => { item.end = Math.max(item.at + 0.5, segments[i + 1]?.at ?? total); });
    const section = title => (head.split(`### ${title}\n`)[1] || '').split('\n\n')[0].split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2));
    const summary = /^\*\*总结\*\*：(.+)$/m.exec(head)?.[1];
    return { segments, notes: summary ? { title: '', summary, points: section('要点'), todos: section('待办'), model: '' } : null };
}

/** 从存好的录音里取一截声音（16 kHz 单声道）。 */
async function readClip(rec, from, seconds, ffmpeg = require('./local-speech').capability().ffmpeg) {
    const raw = recordings.file(rec.id, 'pcm');                    // 整理期间原始声音还在
    const source = fs.existsSync(raw) ? raw : recordings.file(rec.id, rec.ext);
    if (source === raw || rec.ext === 'wav') {
        const handle = await fsp.open(source, 'r');
        try {
            const buffer = Buffer.alloc(Math.round(seconds * RATE) * 2);
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, (source === raw ? 0 : 44) + Math.round(from * RATE) * 2);
            return buffer.subarray(0, bytesRead & ~1);
        } finally { await handle.close(); }
    }
    if (!ffmpeg) throw new Error('没有 ffmpeg，读不了录音');
    return new Promise((resolve, reject) => {
        const child = spawn(ffmpeg, ['-nostdin', '-loglevel', 'error', '-ss', String(from), '-t', String(seconds), '-i', source, '-f', 's16le', '-ar', String(RATE), '-ac', '1', 'pipe:1'],
            { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
        const parts = [];
        child.stdout.on('data', part => parts.push(part));
        child.on('error', error => { clearTimeout(timer); reject(error); });
        child.on('close', code => { clearTimeout(timer); code === 0 ? resolve(Buffer.concat(parts)) : reject(new Error('读取录音失败')); });
    });
}

/** 跨时段轮询采样最长的多段发言，避免长录音只采到同一分钟的单一语气。 */
function pieces(segments) {
    const turns = [...segments]
        .filter(item => item.end - item.at >= 0.7)
        .sort((a, b) => (b.end - b.at) - (a.end - a.at))
        .map(item => ({ cursor: item.at, end: item.end }));
    const list = [];
    while (list.length < MAX_PIECES && turns.length) {
        let progressed = false;
        for (const turn of turns) {
            if (list.length >= MAX_PIECES) break;
            if (turn.end - turn.cursor < 0.7) continue;
            const len = Math.min(PIECE_SECONDS, turn.end - turn.cursor);
            list.push([turn.cursor, len]);
            turn.cursor += len;
            progressed = true;
        }
        if (!progressed) break;
    }
    return list;
}

function createRecordingVoices({ chats = require('./ai-chat-repository'), people = voiceprints, summarize = recordings.summarize, clip = readClip } = {}) {
    async function owned(id, username) {
        const rec = await recordings.load(id);
        if (!rec || rec.username !== username) throw failure(404, 'DEVICE_RECORDING_UNKNOWN', '没有这个录音');
        if (rec.status !== 'done' || !rec.sessionId) throw failure(409, 'DEVICE_RECORDING_BUSY', '这段录音还在整理，请稍后再改');
        return rec;
    }

    /** 录音那条提问后面的第一条回答。 */
    async function replyOf(rec) {
        const found = await chats.listMessages(rec.sessionId, { owner: rec.username });
        const at = found.findIndex(item => item.role === 'user' && (item.events || []).some(event => event?.type === 'recording' && event.id === rec.id));
        const reply = found.slice(at < 0 ? 0 : at + 1).find(item => item.role === 'model');
        if (!reply) throw failure(409, 'DEVICE_RECORDING_REPLY', '找不到这段录音整理好的文字');
        return reply;
    }

    const partsOf = async (rec, reply) => rec.segments
        ? { segments: rec.segments, notes: rec.notes || null }
        : parseReply((reply || await replyOf(rec)).content, rec.samples / RATE);

    /** 最近的录音、总结和里面的人；at、end 是这个人最长的一段，拿来试听。没分出说话人的录音只在 all 时列出。 */
    async function list(username, { all = false } = {}) {
        const mine = (await recordings.list()).filter(rec => rec.username === username && rec.status === 'done' && rec.ext && rec.sessionId)
            .sort((a, b) => b.startedAt - a.startedAt).slice(0, LIST_MAX);
        const rows = await Promise.all(mine.map(async rec => {
            const { segments, notes } = await partsOf(rec).catch(() => ({ segments: [], notes: null }));
            const speakers = new Map();
            for (const item of segments) {
                if (!item.name) continue;
                const entry = speakers.get(item.name) || { name: item.name, unknown: UNKNOWN.test(item.name), seconds: 0, count: 0, at: item.at, end: item.end };
                if (item.end - item.at > entry.end - entry.at) Object.assign(entry, { at: item.at, end: item.end });
                entry.seconds += item.end - item.at;
                entry.count++;
                speakers.set(item.name, entry);
            }
            return {
                id: rec.id, sessionId: rec.sessionId, title: recordings.heading(rec), startedAt: rec.startedAt, origin: rec.origin,
                summary: notes?.summary || '', points: notes?.points || [], todos: notes?.todos || [], speakers: [...speakers.values()]
            };
        }));
        return all ? rows : rows.filter(row => row.speakers.length);
    }

    const clipsOf = async (rec, segments) => {
        const clips = [];
        for (const [at, seconds] of pieces(segments)) clips.push(await clip(rec, at, seconds));
        return clips;
    };
    const sourceOf = rec => rec.origin === 'glasses' ? 'glasses' : 'device';

    /** 记住声音；不能记时说明原因，不影响改名。 */
    async function remember(rec, segments, options) {
        try {
            return await people.learn({ username: rec.username, source: sourceOf(rec), clips: await clipsOf(rec, segments), ...options });
        } catch (error) {
            if (!error.statusCode) console.warn('[device] voice not learned from recording:', error.message);
            return { learned: false, message: error.statusCode ? error.message : '读取录音失败' };
        }
    }

    /** 这个人的声音够不够记住：{ can, message }。 */
    async function check({ id, username, name }) {
        const rec = await owned(id, username);
        if (STRANGER.test(name) && await people.stranger(username, name)) return { can: true, message: '' };
        const { segments } = await partsOf(rec);
        const { can = false, message } = await remember(rec, segments.filter(item => item.name === name), { dry: true });
        return { can, message };
    }

    /** 录音整理时调用：不认识但说得够多的人自动记下声纹，“说话人 N”换成全部录音通用的“陌生人 N”。直接改 cuts 里的名字。 */
    async function keepStrangers(rec, cuts) {
        for (const name of new Set(cuts.map(item => item.name).filter(item => item && UNKNOWN.test(item) && !STRANGER.test(item)))) {
            const mine = cuts.filter(item => item.name === name);
            const kept = await remember(rec, mine.map(item => ({ at: item.start, end: item.end })), { auto: true });
            if (kept.learned) mine.forEach(item => { item.name = kept.name; });
        }
    }

    /** 长录音自动强化熟人声纹：对本段录音中清晰且高置信度匹配到的已命名说话人，保守融合新场景样本（防漂移、防混音）。 */
    async function refineKnown(rec, cuts) {
        for (const name of new Set(cuts.map(item => item.name).filter(item => item && !UNKNOWN.test(item)))) {
            const mine = cuts.filter(item => item.name === name);
            const totalSec = mine.reduce((sum, item) => sum + Math.max(0, item.end - item.start), 0);
            if (totalSec < 15) continue;
            await remember(rec, mine.map(item => ({ at: item.start, end: item.end })), { name, passive: true });
        }
    }

    const swapNotes = (notes, from, to) => {
        const swap = text => text.replace(new RegExp(`${from}(?!\\d)`, 'g'), () => to);
        return notes && {
            ...notes, summary: swap(notes.summary), points: notes.points.map(swap), todos: notes.todos.map(swap),
            ...(notes.marks ? { marks: notes.marks.map(item => ({ ...item, text: swap(item.text) })) } : {})
        };
    };
    async function store(rec, reply, segments, notes) {
        const content = recordings.compose({ rec, segments, notes, stopped: rec.stopped === true });
        const modelName = recordings.replyModel(segments, notes);
        const usage = recordings.summaryUsage(notes?.usage);
        await chats.setMessageContent({
            sessionId: rec.sessionId, messageId: reply.id, owner: rec.username, content,
            ...(modelName ? { modelName } : {}),
            ...(usage ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, tokens: usage.totalTokens } : {})
        });
        Object.assign(rec, { segments, notes });
        await recordings.save(rec);
        return content;
    }

    /** 给“陌生人 N”起名：所有录音里一起改，声纹转到这个名字下。 */
    async function nameStranger({ username, from, to, canAsk = false, learn = true }) {
        const name = safeName(to);
        if (!name || UNKNOWN.test(name)) throw failure(422, 'VOICE_PERSON_NAME', name ? '这个名字留给不认识的人用，请换一个' : '请填名字');
        const kept = await people.nameStranger({ username, name: from, to: name, canAsk, keep: learn });
        for (const { id } of (await recordings.list()).filter(rec => rec.username === username && rec.status === 'done' && rec.segments?.some(item => item.name === from))) {
            await recordings.exclusive(id, async () => {
                const rec = await owned(id, username);
                rec.segments.forEach(item => { if (item.name === from) item.name = name; });
                await store(rec, await replyOf(rec), rec.segments, swapNotes(rec.notes, from, name));
            }).catch(error => console.warn('[device] recording not renamed:', error.message));
        }
        return kept;
    }

    /**
     * 改名。from 是现在的名字；index 有值时只改这一段（文字稿里的第几段，从 0 数），否则改这个人的全部。
     * learn 记住声音，canAsk 允许这个人提问（只在记住时有效）。返回 { content, learned, message }。
     */
    async function rename({ id, username, from, to, index = null, learn = false, canAsk = false }) {
        const name = safeName(to);
        if (!name) throw failure(422, 'VOICE_PERSON_NAME', '请填名字');
        if (name === from) throw failure(422, 'VOICE_PERSON_NAME', '名字没有变');
        const whole = index === null;
        const done = await recordings.exclusive(id, async () => {
            const rec = await owned(id, username);
            const reply = await replyOf(rec);
            const { segments, notes: before } = await partsOf(rec, reply);
            const targets = whole ? segments.filter(item => item.name === from) : [segments[index]].filter(item => item?.name === from);
            if (!from || !targets.length) throw failure(409, 'DEVICE_RECORDING_CHANGED', '这段文字已经改过了，请刷新页面再试');
            const known = whole && STRANGER.test(from) && Boolean(await people.stranger(username, from));
            const kept = learn && whole && !known && !UNKNOWN.test(name) ? await remember(rec, targets, { name, canAsk }) : { learned: false, message: '' };
            targets.forEach(item => { item.name = name; });
            // 总结里谁说了什么也要跟着变：重写一次；写不成时，“说话人 1”这种独特的名字直接替换，其余保持原样并说明
            const spoken = segments.filter(item => item.text);
            let notes = spoken.length ? await summarize(recordings.script(spoken), { signal: AbortSignal.timeout(80 * 1000), moments: recordings.markedMoments(rec, segments) }).catch(error => {
                console.warn('[device] recording summary not refreshed:', error.message);
                return null;
            }) : null;
            let message = kept.learned || !kept.message ? kept.message : `${kept.message}，只改了名字，没有记住声音`;
            if (!notes && before) {
                const exact = whole && UNKNOWN.test(from);
                notes = exact ? swapNotes(before, from, name) : before;
                if (!exact) message = [message, '总结这次没能重写，里面的人名还是原来的'].filter(Boolean).join('；');
            }
            return { known, learned: kept.learned, message, content: await store(rec, reply, segments, notes) };
        });
        const { known, ...result } = done;
        if (!known || UNKNOWN.test(name)) return result;
        const kept = await nameStranger({ username, from, to: name, canAsk, learn });
        return { ...result, learned: Boolean(kept?.learned), message: [kept?.message, result.message].filter(Boolean).join('；') };
    }

    return { list, parts: partsOf, rename, check, nameStranger, keepStrangers, refineKnown };
}

module.exports = { createRecordingVoices, parseReply, readClip, pieces, safeName };
