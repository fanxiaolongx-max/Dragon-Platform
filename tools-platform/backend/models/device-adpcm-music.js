'use strict';
// 给音乐用的 ADPCM 编码：输出格式和 device-adpcm.js 完全一样，设备照常解码，只是更会挑每个 4 bit 的值。
// 普通编码的误差是一层均匀的“沙沙”声，人声盖得住，安静的弹拨和钢琴盖不住。这里做两件事：
//   1. 按这一小段音乐的频谱（LPC）给误差加权，把噪音挪到音乐自己响的频率下面；
//   2. 同时保留几条路径往后看，每段结束时选总误差最小的一条。
const { STEPS, INDEX_STEP } = require('./device-adpcm');

const ORDER = 16;
const BLOCK = 480;          // 一段 20 ms（24 kHz）
const LOOK = 240;           // 分析频谱时两边各多看 10 ms
const PATHS = 8;
const NEAR = 0.9, FAR = 0.5; // 加权滤波 A(z/0.9) / A(z/0.5)
const SPAN = BLOCK + LOOK * 2;
const WINDOW = Float64Array.from({ length: SPAN }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / SPAN));

/** Levinson-Durbin：x 开头 SPAN 个采样的 LPC 系数。 */
function lpc(x, out) {
    const r = new Float64Array(ORDER + 1), w = new Float64Array(SPAN), old = new Float64Array(ORDER + 1);
    for (let i = 0; i < SPAN; i++) w[i] = x[i] * WINDOW[i];
    for (let lag = 0; lag <= ORDER; lag++) for (let i = lag; i < SPAN; i++) r[lag] += w[i] * w[i - lag];
    r[0] = r[0] * 1.0001 + SPAN * 4;   // 全静音时也算得出来
    out.fill(0);
    out[0] = 1;
    let error = r[0];
    for (let m = 1; m <= ORDER; m++) {
        let k = r[m];
        for (let j = 1; j < m; j++) k += out[j] * r[m - j];
        k = -k / error;
        old.set(out);
        for (let j = 1; j < m; j++) out[j] = old[j] + k * old[m - j];
        out[m] = k;
        error *= 1 - k * k;
    }
}

const paths = () => ({
    value: new Int32Array(PATHS), index: new Int32Array(PATHS), cost: new Float64Array(PATHS), from: new Int32Array(PATHS), code: new Uint8Array(PATHS),
    error: new Float64Array(PATHS), weighted: new Float64Array(PATHS),
    errors: new Float64Array(PATHS * ORDER), weights: new Float64Array(PATHS * ORDER)   // 最近 ORDER 个误差，环形存放
});

/** 返回 encode(pcm, last)：吃进 s16le PCM，吐出已经定下来的 ADPCM。为了往后看会留下约 30 ms，last 时全部给出。 */
function createMusicEncoder() {
    let now = paths(), next = paths(), count = 1, head = 0;
    let samples = new Float64Array(LOOK), rest = Buffer.alloc(0);   // samples 前 LOOK 个是已经编过的
    const a = new Float64Array(ORDER + 1), near = new Float64Array(ORDER), far = new Float64Array(ORDER);
    const codes = new Uint8Array(BLOCK * PATHS), froms = new Uint8Array(BLOCK * PATHS), tries = new Int32Array(3);

    function block(length) {
        lpc(samples, a);
        for (let j = 0; j < ORDER; j++) {
            near[j] = a[j + 1] * NEAR ** (j + 1);
            far[j] = a[j + 1] * FAR ** (j + 1);
        }
        for (let t = 0; t < length; t++) {
            const sample = samples[LOOK + t];
            let kept = 0;
            for (let p = 0; p < count; p++) {
                let past = 0;
                for (let j = 0; j < ORDER; j++) {
                    const at = p * ORDER + ((head + ORDER - 1 - j) & (ORDER - 1));
                    past += near[j] * now.errors[at] - far[j] * now.weights[at];
                }
                const step = STEPS[now.index[p]], want = sample - past - now.value[p], sign = want < 0 ? 8 : 0;
                const size = Math.min(7, Math.trunc(Math.abs(want) * 4 / step));
                let options = 0;
                tries[options++] = size | sign;
                if (size < 7) tries[options++] = size + 1 | sign;
                tries[options++] = size > 0 ? size - 1 | sign : 8 - sign;
                for (let o = 0; o < options; o++) {
                    const code = tries[o];
                    let diff = step >> 3;
                    if (code & 4) diff += step;
                    if (code & 2) diff += step >> 1;
                    if (code & 1) diff += step >> 2;
                    const value = Math.max(-32768, Math.min(32767, now.value[p] + (code & 8 ? -diff : diff)));
                    const index = Math.max(0, Math.min(88, now.index[p] + INDEX_STEP[code & 7]));
                    const error = value - sample, weighted = error + past, cost = now.cost[p] + weighted * weighted;
                    // 走到同一个状态的只留最好的；满了就换掉最差的
                    let slot = -1, worst = 0;
                    for (let q = 0; q < kept; q++) {
                        if (next.value[q] === value && next.index[q] === index) { slot = q; break; }
                        if (next.cost[q] > next.cost[worst]) worst = q;
                    }
                    if (slot < 0 && kept < PATHS) slot = kept++;
                    else {
                        if (slot < 0) slot = worst;
                        if (next.cost[slot] <= cost) continue;
                    }
                    next.value[slot] = value; next.index[slot] = index; next.cost[slot] = cost;
                    next.from[slot] = p; next.code[slot] = code; next.error[slot] = error; next.weighted[slot] = weighted;
                }
            }
            for (let q = 0; q < kept; q++) {
                const from = next.from[q] * ORDER, to = q * ORDER;
                for (let j = 0; j < ORDER; j++) {
                    next.errors[to + j] = now.errors[from + j];
                    next.weights[to + j] = now.weights[from + j];
                }
                next.errors[to + head] = next.error[q];
                next.weights[to + head] = next.weighted[q];
                codes[t * PATHS + q] = next.code[q];
                froms[t * PATHS + q] = next.from[q];
            }
            [now, next] = [next, now];
            count = kept;
            head = (head + 1) & (ORDER - 1);
        }
        // 定下最好的一条，后面从它接着走
        let best = 0;
        for (let q = 1; q < count; q++) if (now.cost[q] < now.cost[best]) best = q;
        const out = Buffer.alloc(length >> 1);
        for (let t = length - 1, q = best; t >= 0; t--) {
            out[t >> 1] |= codes[t * PATHS + q] << (t & 1 ? 4 : 0);
            q = froms[t * PATHS + q];
        }
        now.value[0] = now.value[best];
        now.index[0] = now.index[best];
        now.cost[0] = 0;
        now.errors.copyWithin(0, best * ORDER, (best + 1) * ORDER);
        now.weights.copyWithin(0, best * ORDER, (best + 1) * ORDER);
        count = 1;
        return out;
    }

    return (pcm, last = false) => {
        const data = rest.length ? Buffer.concat([rest, pcm]) : pcm;
        const added = data.length >> 1;
        rest = Buffer.from(data.subarray(added * 2));
        const ready = samples.length - LOOK + added;           // 还没编的采样
        const all = new Float64Array(LOOK + ready + (last ? (ready & 1) + BLOCK + LOOK : 0));   // 末尾补静音，供最后一段往后看
        all.set(samples);
        for (let i = 0; i < added; i++) all[samples.length + i] = data.readInt16LE(i * 2);
        const out = [];
        let at = 0;
        const total = ready + (ready & 1);
        for (;;) {
            const length = Math.min(BLOCK, last ? total - at : BLOCK);
            if (length <= 0 || (!last && at + BLOCK + LOOK > ready)) break;
            samples = all.subarray(at);
            out.push(block(length));
            at += length;
        }
        samples = last ? new Float64Array(LOOK) : all.slice(at);
        return Buffer.concat(out);
    };
}

module.exports = { createMusicEncoder };
