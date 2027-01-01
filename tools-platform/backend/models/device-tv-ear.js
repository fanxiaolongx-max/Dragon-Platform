'use strict';
// 卡片正放到哪一句：给网页的电视小窗对齐声音用（frontend/js/home/tv-align.js）。
// 两边各收各的直播，没有共同的时间。这里记下发给卡片的声音的响度起伏；网页交来一小段自己收到的，找到同一段就知道差多少。
// 卡片不报告放到哪了，照它的规矩推算：攒够 PRE 毫秒才开始放，放空了重新攒（固件 main/playout.h）。只在内存里。
const { spawn } = require('node:child_process');
const STEP_MS = 20, RATE = 16000, KEEP = 90 * 1000 / STEP_MS, LEAST = 3 * 1000 / STEP_MS;
const SURE = 0.8, CLEAR = 0.08;        // 要这么像才算；别处差不多像就当没找到
const PRE = { near: 200, far: 800 };   // 家里直接连、从外面连（固件的 PREBUFFER_LAN / PREBUFFER_REMOTE）
const LATE_MS = 150;                   // 路上加上喇叭自己的缓冲，大约这么久才真的响

/** 每 20 毫秒一个字节：响度（分贝）的两倍。 */
function levelsOf(pcm) {
    const size = RATE * STEP_MS / 1000, out = [];
    for (let at = 0; (at + size) * 2 <= pcm.length; at += size) {
        let sum = 0;
        for (let i = at; i < at + size; i++) sum += pcm.readInt16LE(i * 2) ** 2;
        out.push(Math.min(255, Math.round(20 * Math.log10(Math.sqrt(sum / size) + 1) * 2)));
    }
    return out;
}

/** part 的第 0 格是 whole 里的第几格（可以是小数、负数）；拿不准时是 null。 */
function match(part, whole) {
    const scores = [], first = Math.min(0, LEAST - part.length), last = whole.length - LEAST;
    for (let lag = first; lag <= last; lag++) {
        let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
        for (let i = Math.max(0, -lag), end = Math.min(part.length, whole.length - lag); i < end; i++) {
            const x = part[i], y = whole[i + lag];
            n++; a += x; b += y; aa += x * x; bb += y * y; ab += x * y;
        }
        const spread = (aa - a * a / n) * (bb - b * b / n);
        scores.push(n >= LEAST && spread > n * n ? (ab - a * b / n) / Math.sqrt(spread) : 0);
    }
    let best = 0;
    for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
    const peak = scores[best] || 0;
    if (peak < SURE || scores.some((score, i) => Math.abs(i - best) > 15 && score > peak - CLEAR)) return null;
    const before = scores[best - 1] || 0, after = scores[best + 1] || 0, bend = before - 2 * peak + after;
    return first + best + (bend < 0 ? Math.max(-0.5, Math.min(0.5, (before - after) / (2 * bend))) : 0);
}

/** 网页交来的一小段 MP4 → 响度起伏。用的是和给卡片的声音一样的滤镜。 */
function decode(body, ffmpeg = require('./device-music').ffmpegPath()) {
    return new Promise((resolve, reject) => {
        const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-threads', '1', '-f', 'mp4', '-i', 'pipe:0', '-map', '0:a:0', '-t', '40', '-af', 'highpass=f=120,alimiter=limit=0.9', '-ar', String(RATE), '-ac', '1', '-f', 's16le', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] });
        const parts = [], timer = setTimeout(() => child.kill('SIGKILL'), 8000);
        child.stdout.on('data', part => parts.push(part));
        child.on('error', reject);
        child.on('close', () => { clearTimeout(timer); resolve(levelsOf(Buffer.concat(parts))); });
        child.stdin.on('error', () => {});
        child.stdin.end(body);
    });
}

function createTvEar({ now = Date.now, hear = decode } = {}) {
    const cards = new Map();
    let runs = 0;
    /** 卡片开始放一个台。返回 { sound(从第几毫秒起, pcm), end() }。 */
    function listen(device, channel, { far = true } = {}) {
        const one = { run: `${now().toString(36)}-${++runs}`, channel, levels: [], from: 0, until: 0, at: 0, since: 0, begun: false }, pre = far ? PRE.far : PRE.near;
        const place = () => (one.since ? Math.min(one.until, one.at + now() - one.since) : one.at);
        cards.set(device, Object.assign(one, { place }));
        return {
            sound(ms, pcm) {
                if (one.since && place() >= one.until) { one.at = one.until; one.since = 0; }   // 放空了
                if (!one.levels.length) one.from = ms;
                one.levels.push(...levelsOf(pcm));
                one.until = ms + pcm.length / 2 * 1000 / RATE;
                if (!one.since && one.until - one.at >= pre) { one.since = now(); one.begun = true; }
                const extra = one.levels.length - KEEP;
                if (extra > 0) { one.levels.splice(0, extra); one.from += extra * STEP_MS; }
            },
            end() { if (cards.get(device) === one) cards.delete(device); }
        };
    }
    const of = (device, channel) => { const one = cards.get(device); return one?.begun && one.channel === channel ? one : null; };
    /** at = 这一刻喇叭里放到第几毫秒，run = 哪一次放的。还没开始放、或者在看别的台时是 null。 */
    function read(device, channel) {
        const one = of(device, channel);
        return one && { run: one.run, at: Math.max(0, one.place() - LATE_MS) };
    }
    /** 这段声音的开头是卡片的第几毫秒；没找到时是 null。 */
    async function find(device, channel, body) {
        const one = of(device, channel), part = one && await hear(body), lag = part?.length >= LEAST ? match(part, one.levels) : null;
        return lag === null ? null : { run: one.run, from: Math.round(one.from + lag * STEP_MS) };
    }
    return { listen, read, find };
}

module.exports = { createTvEar, levelsOf, match, decode, shared: createTvEar() };
