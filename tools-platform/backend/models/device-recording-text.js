'use strict';
// 在设备的小屏幕上看录音（眼镜、AI Passport 共用，接口见 docs/device-voice.md）：最近几段的清单，和一段录音的总结。都是直接能显示的纯文字。
const fsp = require('fs/promises');
const recordings = require('./device-recordings');
const { clip } = require('./device-alerts');
const { plainText } = require('./device-voice');

const RATE = 16000;
const LIMIT = 10;
const LIMIT_MAX = 20;
const TITLE_BYTES = 90;
const TEXT_MAX = 3000;               // 设备内存小；完整文字在网页的对话里
const WAITING = { recording: '还在录', busy: '正在整理', failed: '没有整理成功' };

const two = value => String(value).padStart(2, '0');
/** 今天 08:12、昨天 20:15、12月25日 09:03 */
function when(ms, now) {
    const at = new Date(ms);
    const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86400000);
    return `${days === 0 ? '今天' : days === 1 ? '昨天' : `${at.getMonth() + 1}月${at.getDate()}日`} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/** 在行尾截断，免得最后一句只剩半截。 */
function fit(text) {
    if (text.length <= TEXT_MAX) return text;
    const head = text.slice(0, TEXT_MAX);
    return `${head.slice(0, Math.max(head.lastIndexOf('\n'), TEXT_MAX / 2))}\n\n后面还有，请到网页的对话里看。`;
}

function createRecordingText({ chats = require('./ai-chat-repository'), voices = require('./recording-voices').createRecordingVoices({ chats }), now = Date.now } = {}) {
    const read = rec => voices.parts(rec).catch(() => ({ segments: [], notes: null }));

    async function titleOf(rec, state) {
        if (state !== 'done') return WAITING[rec.status === 'recording' ? 'recording' : state];
        const { segments, notes } = await read(rec);
        return clip(plainText(notes?.title || notes?.summary || segments.find(item => item.text)?.text || ''), TITLE_BYTES) || '没有说话';
    }
    const seconds = async rec => (rec.samples || await fsp.stat(recordings.file(rec.id, 'pcm')).then(stat => stat.size / 2, () => 0)) / RATE;

    /** 账号名下所有设备最近的录音，新的在前。每行：编号、done 或 busy、时间、时长、标题，制表符分隔。 */
    async function recent({ username, limit = LIMIT }) {
        const mine = (await recordings.list()).filter(rec => rec.username === username).sort((a, b) => b.startedAt - a.startedAt);
        const rows = [];
        for (const rec of mine) {
            if (rows.length >= Math.min(Math.max(1, limit), LIMIT_MAX)) break;
            if (rec.sessionId && !await chats.getSession(rec.sessionId)) continue;      // 对话删掉了，录音等着清理
            const state = recordings.stateOf(rec);
            rows.push([rec.id, state === 'busy' ? 'busy' : 'done', when(rec.startedAt, now()), recordings.duration(await seconds(rec)), await titleOf(rec, state)]);
        }
        return rows.map(row => `${row.join('\t')}\n`).join('');
    }

    /** 一段录音的总结、标记的重点、要点、待办和说话的人。还没整理好时直接说明。 */
    async function notes({ username, id }) {
        const rec = await recordings.load(id);
        if (!rec || rec.username !== username) throw Object.assign(new Error('没有这个录音'), { statusCode: 404, code: 'DEVICE_RECORDING_UNKNOWN' });
        const state = recordings.stateOf(rec);
        if (state === 'busy') return '这段录音还在整理，过一会儿再看。';
        if (state === 'failed') return '这段录音没有整理成功。录音还在，可以到网页的对话里听。';
        const { segments, notes: summary } = await read(rec);
        const spoken = segments.filter(item => item.text);
        const one = text => plainText(text).replace(/\s*\n\s*/g, ' ');
        const list = (title, items) => items.length ? `${title}\n${items.join('\n')}` : '';
        const names = [...new Set(segments.map(item => item.name).filter(Boolean))];
        const known = names.filter(name => !recordings.UNKNOWN.test(name));
        const unknown = names.length - known.length;
        return fit([
            summary ? one(summary.summary) : spoken.length ? '总结没有写成，下面是原话。' : '没有听到说话的声音。',
            list('标记的重点', recordings.marksOf(rec, segments, summary).map(item => `${recordings.clock(item.at)} ${one(item.text) || '这时没有人说话'}`)),
            list('要点', (summary?.points || []).map((item, i) => `${i + 1}. ${one(item)}`)),
            list('待办', (summary?.todos || []).map((item, i) => `${i + 1}. ${one(item)}`)),
            known.length || unknown > 1 ? `说话的人：${[...known, ...(unknown ? [`${unknown} 个不认识的人`] : [])].join('、')}` : '',
            summary ? '' : spoken.map(item => `${item.name ? `${item.name}：` : ''}${one(item.text)}`).join('\n')
        ].filter(Boolean).join('\n\n'));
    }

    return { recent, notes };
}

module.exports = { createRecordingText, when };
