'use strict';
// 多人录音：谁在什么时候说话（分段模型 + 声纹聚类），再对照声纹名单（voiceprints.js）写上名字。全部在本机计算。
// 分段模型是可选的，和声纹组件放在同一个目录；没装时返回 null，录音照旧按时间分段。
const fs = require('fs');
const path = require('path');
const { fork } = require('child_process');
const voiceprints = require('./voiceprints');

const SEGMENTATION = 'pyannote-segmentation-3-0.onnx';
const THRESHOLD = 0.6;                       // 聚类松紧：越小分出的人越多
const TIMEOUT_MS = 20 * 60 * 1000;
const JOIN_SECONDS = 2;                      // 同一个人停顿这么久以内算一段
const PAD_SECONDS = 1;                       // 切声音时两边多留一点，免得切掉字头字尾
const MAX_TURNS = 400;                       // 每一段要单独识别一次，太碎时把短的并进前一段

function available() {
    const dir = voiceprints.directory();
    return [SEGMENTATION, voiceprints.MODEL, 'package.json'].every(name => fs.existsSync(path.join(dir, name)));
}

function analyze(pcm, signal) {
    return new Promise((resolve, reject) => {
        const child = fork(path.join(__dirname, 'speaker-segments-worker.js'), [], {
            stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, execArgv: []
        });
        const settle = (work, value) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', stop);
            child.kill();
            work(value);
        };
        const stop = () => settle(reject, new Error('已停止'));
        const timer = setTimeout(() => settle(reject, new Error('分辨说话人超时')), TIMEOUT_MS);
        child.once('message', answer => answer.error ? settle(reject, new Error(answer.error)) : settle(resolve, answer));
        child.once('error', error => settle(reject, error));
        child.once('exit', code => settle(reject, new Error(`分辨说话人的进程退出了（${code}）`)));
        if (signal?.aborted) return stop();
        signal?.addEventListener('abort', stop, { once: true });
        child.send({ dir: voiceprints.directory(), segmentation: SEGMENTATION, embedding: voiceprints.MODEL, pcm, threshold: THRESHOLD }, () => {});
    });
}

/** 把零碎的片段并成一段段话：[{ start, end, name }]，name 相同的相邻片段合并。 */
function toTurns(segments, names, maxTurns = MAX_TURNS) {
    const sorted = segments.map(item => ({ start: item.start, end: item.end, name: names[item.speaker] })).sort((a, b) => a.start - b.start);
    const join = list => list.reduce((turns, item) => {
        const last = turns.at(-1);
        if (last && last.name === item.name && item.start - last.end <= JOIN_SECONDS) last.end = Math.max(last.end, item.end);
        else turns.push({ ...item });
        return turns;
    }, []);
    let turns = join(sorted);
    for (let shortest = 1; turns.length > maxTurns && shortest <= 16; shortest *= 2) {
        let name = turns[0].name;
        turns = join(turns.map(turn => ({ ...turn, name: turn.end - turn.start < shortest ? name : (name = turn.name) })));
    }
    return turns;
}

/**
 * 每段话对应哪一截声音（秒）：两边多留一点，但不伸进别人的话；模型没认成说话的长空档单独成段，名字留空，免得漏掉小声说的话。
 */
function toCuts(turns, total) {
    const cuts = [];
    let from = 0;
    turns.forEach((turn, i) => {
        const next = turns[i + 1];
        const start = Math.max(from, Math.min(turn.start, turn.start - PAD_SECONDS));
        if (start - from >= JOIN_SECONDS) cuts.push({ start: from, end: start, name: '' });
        const end = Math.min(total, turn.end + PAD_SECONDS, next ? Math.max(turn.start + 0.1, (turn.end + next.start) / 2) : total);
        const begin = start - from >= JOIN_SECONDS ? start : from;
        if (end > begin) { cuts.push({ start: begin, end, name: turn.name }); from = end; }
    });
    if (total - from >= JOIN_SECONDS) cuts.push({ start: from, end: total, name: '' });
    else if (cuts.length) cuts.at(-1).end = total;
    return cuts;
}

/** 返回 { cuts: [{ start, end, name }], known: [名字], unknown: 不认识的人数 }；没装组件或没人说话时返回 null。 */
async function whoSpoke({ pcm, total, username, source, signal }, { analyze: work = analyze, usable = available, match = voiceprints.matchSpeakers } = {}) {
    if (!usable()) return null;
    const { segments, speakers } = await work(pcm, signal);
    if (!segments.length) return null;
    const matched = await match({ username, source, speakers: speakers.map(item => item.vectors) });
    // 按第一次开口的先后给不认识的人编号
    const order = [...new Set([...segments].sort((a, b) => a.start - b.start).map(item => item.speaker))];
    const names = [];
    let unknown = 0;
    for (const speaker of order) names[speaker] = matched[speaker] || `说话人 ${++unknown}`;
    const known = [...new Set(order.map(speaker => matched[speaker]).filter(Boolean))];
    return { cuts: toCuts(toTurns(segments, names), total), known, unknown };
}

module.exports = { available, analyze, toTurns, toCuts, whoSpoke, SEGMENTATION };
