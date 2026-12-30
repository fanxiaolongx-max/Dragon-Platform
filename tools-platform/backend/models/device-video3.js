'use strict';
// 给卡片看的画面，v=3（固件 1.15 起）：卡片记得上一幅，所以多数格子只说"从上一幅挪了多少，再补这点差别"。
// 同样的流量比 device-video.js 每幅都从头画清楚得多。卡片端是固件的 main/tv_codec.c，两边的表和算法要一致。
//
// 卡片没有放整幅画面（84 KB）的内存，上一幅是压着存的（4×4 一小块记最暗、差多少、每点第几档）。这里照同样的办法压一遍再当参考，
// 两边一点不差，误差不会积累。每一包都依赖前面的，不能漏发。
//
// 一包 = 时间（毫秒，4 字节小端）、量化系数、第一格、格数，后面是比特流（高位在前）。每格：
//   1 比特：0 没变，1 有内容；
//   有内容的再 1 比特：0 重画：4 块亮度、Cb、Cr，和 JPEG 一样，直流的预测值每包从 0 开始；
//     1 搬来的：横、竖各挪多少（四分之一点，和这一包里上一个搬来的格子的差，用亮度直流的码），
//       然后 1 比特有没有要补的；有就 6 比特说哪几块，每块 64 个系数都用交流的码。
const { W, H, PACKET_MAX, parts } = require('./device-video');
const { ZIGZAG, QUANT, DC_CODES, AC_CODES, Bits, sizeOf, HEAD, PACKET } = parts;

const COLS = W / 16, ROWS = H / 16, CELLS = COLS * ROWS, Y = W * H, C = Y / 4, CW = W / 2, CH = H / 2, FRAME = Y * 3 / 2;
const Q_MIN = 5, Q_MAX = 100;
const REACH_X = 124, REACH_Y = 64;     // 最多挪这么多（四分之一点）；往上超过一格，卡片那边原来的样子已经没有了

// ---------- 和卡片一致的运算 ----------

const RANGES = [0, 2, 4, 6, 7, 9, 11, 13, 15, 18, 21, 24, 28, 32, 37, 42, 48, 55, 63, 72, 82, 93, 105, 118, 133, 150, 168, 188, 210, 235, 245, 255];
const RANGE_OF = Uint8Array.from({ length: 256 }, (_, i) => RANGES.findIndex(range => range >= i));
const SCALE = [7, 3].map(top => RANGES.map(range => (range ? Math.floor(top * 65536 / range) : 0)));
const LEVEL = [7, 3].map(top => RANGES.map(range => Array.from({ length: 8 }, (_, i) => (i * Math.floor(range * 256 / top) + 128) >> 8)));
/** 一小块（4×4）压一遍再展开，就是卡片记住的样子。 */
function remember(plane, stride, at, kind, out) {
    let low = 255, high = 0;
    for (let y = 0, p = at; y < 4; y++, p += stride) for (let x = 0; x < 4; x++) { const v = plane[p + x]; if (v < low) low = v; if (v > high) high = v; }
    const range = RANGE_OF[high - low], scale = SCALE[kind][range], level = LEVEL[kind][range];
    if (low + RANGES[range] > 255) low = 255 - RANGES[range];
    for (let y = 0, p = at; y < 4; y++, p += stride) for (let x = 0; x < 4; x++) out[p + x] = low + level[((plane[p + x] - low) * scale + 32768) >> 16];
}

const F = x => Math.floor(x * 4096 + 0.5);
const [F0, F1, F2, F3, F4, F5, F6, F7, F8, F9, F10, F11] = [0.5411961, 1.847759065, 0.765366865, 1.175875602, 0.298631336, 2.053119869,
    3.072711026, 1.501321110, 0.899976223, 2.562915447, 1.961570560, 0.390180644].map(F);
const tmp = new Int32Array(64), io = new Int32Array(8);
function idct8(s0, s1, s2, s3, s4, s5, s6, s7, round, shift) {
    let p1 = (s2 + s6) * F0;
    const e2 = p1 - s6 * F1, e3 = p1 + s2 * F2, e0 = (s0 + s4) * 4096, e1 = (s0 - s4) * 4096;
    const x0 = e0 + e3 + round, x3 = e0 - e3 + round, x1 = e1 + e2 + round, x2 = e1 - e2 + round;
    let p3 = s7 + s3, p4 = s5 + s1;
    const p5 = (p3 + p4) * F3;
    p1 = p5 - (s7 + s1) * F8;
    const p2 = p5 - (s5 + s3) * F9;
    p3 *= -F10; p4 *= -F11;
    const t3 = s1 * F7 + p1 + p4, t2 = s3 * F6 + p2 + p3, t1 = s5 * F5 + p2 + p4, t0 = s7 * F4 + p1 + p3;
    io[0] = (x0 + t3) >> shift; io[7] = (x0 - t3) >> shift; io[1] = (x1 + t2) >> shift; io[6] = (x1 - t2) >> shift;
    io[2] = (x2 + t1) >> shift; io[5] = (x2 - t1) >> shift; io[3] = (x3 + t0) >> shift; io[4] = (x3 - t0) >> shift;
}
const clamp = v => (v < 0 ? 0 : v > 255 ? 255 : v);
const natural = new Int16Array(64);
/** 系数（zigzag 顺序，已乘回步长）变回来，加到 out 上。 */
function addBlock(levels, from, steps, out, at, stride) {
    let last = 0;
    natural.fill(0);
    for (let k = 0; k < 64; k++) { const v = levels[from + k]; if (v) { natural[ZIGZAG[k]] = v * steps[k]; last = k; } }
    if (!last) {
        const v = (natural[0] + 4) >> 3;
        if (v) for (let y = 0, p = at; y < 8; y++, p += stride) for (let x = 0; x < 8; x++) out[p + x] = clamp(out[p + x] + v);
        return;
    }
    const d = natural;
    for (let i = 0; i < 8; i++) {
        idct8(d[i], d[i + 8], d[i + 16], d[i + 24], d[i + 32], d[i + 40], d[i + 48], d[i + 56], 512, 10);
        for (let k = 0; k < 8; k++) tmp[k * 8 + i] = io[k];
    }
    for (let y = 0, p = at; y < 8; y++, p += stride) {
        const v = y * 8;
        idct8(tmp[v], tmp[v + 1], tmp[v + 2], tmp[v + 3], tmp[v + 4], tmp[v + 5], tmp[v + 6], tmp[v + 7], 65536, 17);
        for (let x = 0; x < 8; x++) out[p + x] = clamp(out[p + x] + io[x]);
    }
}

/** 从 plane 的 from（左上角）按四分之一点取 n×n：先横着过渡，再竖着。卡片一次算 4 个点，只有取中间这一种运算，这里照它的舍入。 */
const line = new Uint8Array(17 * 16);
function blend(plane, stride, from, fx, fy, n, out, at) {
    for (let y = 0, k = 0; y < n + (fy ? 1 : 0); y++, from += stride) for (let x = 0, p = from; x < n; x++, p++, k++) {
        const a = plane[p], b = fx ? plane[p + 1] : a;
        line[k] = !fx ? a : fx === 2 ? (a + b + 1) >> 1 : ((fx === 1 ? a : b) + ((a + b) >> 1) + 1) >> 1;
    }
    for (let k = 0; k < n * n; k++) {
        const a = line[k], b = fy ? line[k + n] : a;
        out[at + k] = !fy ? a : fy === 2 ? (a + b) >> 1 : ((fy === 1 ? a : b) + ((a + b) >> 1) + 1) >> 1;
    }
}

const stepsFor = q => [0, 1].map(moved => [0, 1].map(table => Uint16Array.from({ length: 64 }, (_, k) => Math.max(1, moved
    ? ((table ? 29 + (k * 42 >> 5) : 24 + (k * 35 >> 5)) * q + 16) >> 5
    : (QUANT[table][k] * q + 8) >> 4))));

// ---------- 编码 ----------

const COS = new Float32Array(64);
for (let u = 0; u < 8; u++) for (let x = 0; x < 8; x++) COS[u * 8 + x] = Math.cos((2 * x + 1) * u * Math.PI / 16) * (u ? 0.5 : Math.SQRT1_2 / 2);
const diff = new Float32Array(64), work = new Float32Array(64);
/** diff 变换后按 zigzag 顺序放到 out[at..]。 */
function dct(out, at) {
    for (let y = 0; y < 64; y += 8) {
        const a = diff[y] + diff[y + 7], b = diff[y + 1] + diff[y + 6], c = diff[y + 2] + diff[y + 5], d = diff[y + 3] + diff[y + 4];
        const e = diff[y] - diff[y + 7], f = diff[y + 1] - diff[y + 6], g = diff[y + 2] - diff[y + 5], h = diff[y + 3] - diff[y + 4];
        for (let u = 0; u < 8; u += 2) work[y + u] = a * COS[u * 8] + b * COS[u * 8 + 1] + c * COS[u * 8 + 2] + d * COS[u * 8 + 3];
        for (let u = 1; u < 8; u += 2) work[y + u] = e * COS[u * 8] + f * COS[u * 8 + 1] + g * COS[u * 8 + 2] + h * COS[u * 8 + 3];
    }
    for (let k = 0; k < 64; k++) {
        const z = ZIGZAG[k], v = z & 56, u = z & 7;
        let sum = 0;
        for (let y = 0; y < 8; y++) sum += work[y * 8 + u] * COS[v + y];
        out[at + k] = sum;
    }
}

function putNumber(bits, table, value) {
    const size = sizeOf(value);
    bits.put(table.code[size], table.length[size]);
    if (size) bits.put(value < 0 ? value + (1 << size) - 1 : value, size);
}
function putLevels(bits, levels, at, from, table) {
    const { code, length } = AC_CODES[table];
    let run = 0;
    for (let k = from; k < 64; k++) {
        const v = levels[at + k];
        if (!v) { run++; continue; }
        for (; run > 15; run -= 16) bits.put(code[0xF0], length[0xF0]);
        const size = sizeOf(v);
        bits.put(code[run << 4 | size], length[run << 4 | size]);
        bits.put(v < 0 ? v + (1 << size) - 1 : v, size);
        run = 0;
    }
    if (run) bits.put(code[0], length[0]);
}

const SAME = 0, REDRAW = 1, MOVED = 2;
// 一格里的 6 块：在第几个平面的哪里
const LAYOUT = Array.from({ length: CELLS }, (_, cell) => {
    const cx = cell % COLS, cy = cell / COLS | 0, y = cy * 16 * W + cx * 16, c = Y + cy * 8 * CW + cx * 8;
    return [y, y + 8, y + 8 * W, y + 8 * W + 8, c, c + C];
});

/** 返回 encode(画面 yuv420p, 毫秒) → 要发的几包。bytesPerFrame 是平均每幅的字节数，超了就先变糊，再不够就少发几幅。 */
function createMotionEncoder({ bytesPerFrame }) {
    const shown = new Uint8Array(FRAME), known = new Uint8Array(FRAME), old = new Uint8Array(FRAME);   // 屏幕上的；卡片记住的；改写之前的
    const kinds = new Uint8Array(CELLS), coded = new Uint8Array(CELLS), mv = new Int16Array(CELLS * 2);
    const guess = new Uint8Array(CELLS * 384), coefs = new Float32Array(CELLS * 384), levels = new Int16Array(CELLS * 384);
    const bits = new Bits(), trial = new Uint8Array(256);
    let q = 20, credit = bytesPerFrame * 4, first = true, steps = null;

    /** 屏幕上的和现在的差得多不多。 */
    const changed = (frame, cell) => {
        const limit = 64 * (6 + q * 0.9);
        let far = 0;
        for (let b = 0; b < 6; b++) {
            const stride = b < 4 ? W : CW;
            let sum = 0;
            for (let y = 0, p = LAYOUT[cell][b]; y < 8; y++, p += stride) for (let x = 0; x < 8; x++) {
                const d = frame[p + x] - shown[p + x];
                sum += d * d;
                if (d > 20 || d < -20) far++;
            }
            if (sum > limit || far > 4) return true;
        }
        return false;
    };

    /** 找这一格是从上一幅哪里来的，放进 mv；返回差多少。 */
    const search = (frame, cell) => {
        const cx = cell % COLS * 16, cy = (cell / COLS | 0) * 16, at = cy * W + cx;
        const minX = Math.max(-REACH_X, -cx * 4), maxX = Math.min(REACH_X, (W - 16 - cx) * 4);
        const minY = Math.max(-REACH_Y, -cy * 4), maxY = Math.min(REACH_Y, (H - 16 - cy) * 4);
        const px = cx ? mv[cell * 2 - 2] : 0, py = cx ? mv[cell * 2 - 1] : 0;
        let best = Infinity, bx = 0, by = 0;
        const cost = (x, y) => q * (2 + 1.8 * (sizeOf(x - px) + sizeOf(y - py)));
        const attempt = (x, y) => {
            if (x < minX || x > maxX || y < minY || y > maxY || (x === bx && y === by && best < Infinity)) return;
            const fx = x & 3, fy = y & 3, right = fx ? 1 : 0, down = fy ? W : 0, gx = 4 - fx, gy = 4 - fy;
            let sum = cost(x, y), from = (cy + (y >> 2)) * W + cx + (x >> 2);
            for (let j = 0, s = at; j < 16 && sum < best; j++, from += W, s += W) {
                if (fx || fy) for (let i = 0, p = from; i < 16; i++, p++) {
                    const d = frame[s + i] - (((old[p] * gx + old[p + right] * fx) * gy + (old[p + down] * gx + old[p + down + right] * fx) * fy + 8) >> 4);
                    sum += d < 0 ? -d : d;
                } else for (let i = 0, p = from; i < 16; i++, p++) { const d = frame[s + i] - old[p]; sum += d < 0 ? -d : d; }
            }
            if (sum < best) { best = sum; bx = x; by = y; }
        };
        attempt(0, 0);
        attempt(px, py);
        if (cy) attempt(mv[(cell - COLS) * 2], mv[(cell - COLS) * 2 + 1]);
        if (cy && cell % COLS < COLS - 1) attempt(mv[(cell - COLS + 1) * 2], mv[(cell - COLS + 1) * 2 + 1]);
        attempt(mv[cell * 2], mv[cell * 2 + 1]);   // 上一幅里这一格挪了多少
        if (best > 256 * 3) {   // 还不够像：在周围隔几点粗找一遍，每 4 点看 1 点
            let rough = Infinity, rx = 0, ry = 0;
            for (let y = -16; y <= 16; y += 4) for (let x = -28; x <= 28; x += 4) {
                if (x * 4 < minX || x * 4 > maxX || y * 4 < minY || y * 4 > maxY) continue;
                let sum = cost(x * 4, y * 4) / 4;
                for (let j = 0; j < 16 && sum < rough; j += 2) for (let i = j & 2 ? 1 : 0, p = at + (y + j) * W + x, s = at + j * W; i < 16; i += 2) { const d = frame[s + i] - old[p + i]; sum += d < 0 ? -d : d; }
                if (sum < rough) { rough = sum; rx = x; ry = y; }
            }
            attempt(rx * 4, ry * 4);
        }
        for (let d = 8; d; d >>= 1) {
            for (let turn = 0; turn < (d === 4 ? 6 : 1); turn++) {
                const ox = bx, oy = by;
                for (let j = -d; j <= d; j += d) for (let i = -d; i <= d; i += d) if (i || j) attempt(ox + i, oy + j);
                if (ox === bx && oy === by) break;
            }
        }
        mv[cell * 2] = bx; mv[cell * 2 + 1] = by;
        return best;
    };

    /** 这一格自己有多花：比从上一幅搬来还省事，就重画。 */
    const texture = (frame, cell) => {
        const at = LAYOUT[cell][0];
        let sum = 0, off = 0;
        for (let y = 0, p = at; y < 16; y++, p += W) for (let x = 0; x < 16; x++) sum += frame[p + x];
        sum /= 256;
        for (let y = 0, p = at; y < 16; y++, p += W) for (let x = 0; x < 16; x++) off += Math.abs(frame[p + x] - sum);
        return off;
    };

    const prepare = (frame, cell) => {
        const at = cell * 384;
        if (kinds[cell] === MOVED) {
            let x = mv[cell * 2], y = mv[cell * 2 + 1];
            blend(old, W, LAYOUT[cell][0] + (y >> 2) * W + (x >> 2), x & 3, y & 3, 16, trial, 0);
            guess.set(trial, at);
            x >>= 1; y >>= 1;
            for (let b = 4; b < 6; b++) blend(old, CW, LAYOUT[cell][b] + (y >> 2) * CW + (x >> 2), x & 3, y & 3, 8, guess, at + b * 64);
        } else guess.fill(128, at, at + 384);
        for (let b = 0; b < 6; b++) {
            const stride = b < 4 ? W : CW, wide = b < 4 ? 16 : 8;
            for (let y = 0, p = LAYOUT[cell][b], g = guessAt(cell, b); y < 8; y++, p += stride, g += wide) for (let x = 0; x < 8; x++) diff[y * 8 + x] = frame[p + x] - guess[g + x];
            dct(coefs, at + b * 64);
        }
    };
    const guessAt = (cell, b) => cell * 384 + (b < 4 ? (b >> 1) * 128 + (b & 1) * 8 : b * 64);

    /** 量化一格；返回哪几块有东西（高位是第一块）。 */
    const quantize = cell => {
        const moved = kinds[cell] === MOVED, bias = moved ? 0.33 : 0.4;
        let filled = 0;
        for (let b = 0; b < 6; b++) {
            const step = steps[moved ? 1 : 0][b > 3 ? 1 : 0], at = cell * 384 + b * 64;
            let any = 0;
            for (let k = 0; k < 64; k++) {
                const x = coefs[at + k] / step[k];
                let v = x < 0 ? -Math.floor((k || moved ? bias : 0.5) - x) : Math.floor((k || moved ? bias : 0.5) + x);
                if (v > 1023) v = 1023; else if (v < -1023) v = -1023;
                levels[at + k] = v;
                any |= v;
            }
            filled = filled << 1 | (any ? 1 : 0);
        }
        return filled;
    };

    const write = ms => {
        steps = stepsFor(q);
        const packets = [];
        let dc = [0, 0, 0], mx = 0, my = 0, start = 0, count = 0, skipped = 0, last = 0;
        const flush = () => {
            if (count) {
                bits.end();
                bits.bytes.writeUInt32LE(ms, 0); bits.bytes[4] = q; bits.bytes[5] = start; bits.bytes[6] = last + 1 - start;
                packets.push(Buffer.from(bits.bytes.subarray(0, bits.length)));
            }
            bits.reset(); dc = [0, 0, 0]; mx = my = count = skipped = 0;
        };
        bits.reset();
        for (let cell = 0; cell < CELLS; cell++) {
            coded[cell] = 0;
            const filled = kinds[cell] === SAME ? 0 : quantize(cell), moved = kinds[cell] === MOVED;
            // 原地不动、又没有要补的，就是没变：屏幕上的比卡片记住的清楚，别拿它盖
            if (kinds[cell] === SAME || (moved && !filled && !mv[cell * 2] && !mv[cell * 2 + 1])) { skipped++; continue; }
            if (count) while (skipped) { bits.put(0, 1); skipped--; }   // 没变的格子等后面还有变的才写
            else { start = cell; skipped = 0; }
            coded[cell] = 1; count++; last = cell;
            bits.put(1, 1);
            bits.put(moved ? 1 : 0, 1);
            if (moved) {
                putNumber(bits, DC_CODES[0], mv[cell * 2] - mx); putNumber(bits, DC_CODES[0], mv[cell * 2 + 1] - my);
                mx = mv[cell * 2]; my = mv[cell * 2 + 1];
                bits.put(filled ? 1 : 0, 1);
                if (filled) bits.put(filled, 6);
                for (let b = 0; b < 6; b++) if (filled >> (5 - b) & 1) putLevels(bits, levels, cell * 384 + b * 64, 0, b > 3 ? 1 : 0);
            } else for (let b = 0; b < 6; b++) {
                const at = cell * 384 + b * 64, p = b < 4 ? 0 : b - 3;
                putNumber(bits, DC_CODES[p ? 1 : 0], levels[at] - dc[p]);
                dc[p] = levels[at];
                putLevels(bits, levels, at, 1, p ? 1 : 0);
            }
            if (bits.length > PACKET) flush();
        }
        flush();
        return packets;
    };

    /** 发出去的格子，照卡片的办法画一遍、记一遍。 */
    const settle = cell => {
        const kind = steps[kinds[cell] === MOVED ? 1 : 0];
        for (let b = 0; b < 6; b++) {
            const stride = b < 4 ? W : CW, wide = b < 4 ? 16 : 8, g = guessAt(cell, b), p = LAYOUT[cell][b];
            addBlock(levels, cell * 384 + b * 64, kind[b > 3 ? 1 : 0], guess, g, wide);
            for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) shown[p + y * stride + x] = guess[g + y * wide + x];
            for (let y = 0; y < 8; y += 4) for (let x = 0; x < 8; x += 4) remember(shown, stride, p + y * stride + x, b > 3 ? 1 : 0, known);
        }
    };

    const total = packets => packets.reduce((sum, packet) => sum + packet.length + 5, 0);
    function encode(frame, ms) {
        credit = Math.min(credit + bytesPerFrame, bytesPerFrame * 4);
        if (credit < bytesPerFrame / 2) return [];
        old.set(known);
        let any = false;
        for (let cell = 0; cell < CELLS; cell++) {
            if (!first && !changed(frame, cell)) { kinds[cell] = SAME; mv[cell * 2] = mv[cell * 2 + 1] = 0; continue; }
            any = true;
            kinds[cell] = first || search(frame, cell) > texture(frame, cell) * 0.9 + 200 + q * 4 ? REDRAW : MOVED;
            if (first) mv[cell * 2] = mv[cell * 2 + 1] = 0;
            prepare(frame, cell);
        }
        if (!any) { if (q > Q_MIN) q = Math.max(Q_MIN, Math.floor(q * 0.8)); return []; }
        const limit = Math.max(bytesPerFrame, credit * 0.7);
        let packets = write(ms), size = total(packets);
        for (let tries = 0; tries < 5 && size > limit && q < Q_MAX; tries++) {
            q = Math.min(Q_MAX, Math.ceil(q * Math.min(2, Math.max(1.1, (size / limit) ** 1.1))));
            packets = write(ms); size = total(packets);
        }
        for (let cell = 0; cell < CELLS; cell++) if (coded[cell]) settle(cell);
        first = false;
        credit -= size;
        if (size < bytesPerFrame * 0.8 && q > Q_MIN) q = Math.max(Q_MIN, Math.floor(q * (size < bytesPerFrame * 0.4 ? 0.8 : 0.93)));
        return packets;
    }
    return Object.assign(encode, { shown, known });
}

module.exports = { createMotionEncoder, PACKET_MAX };
