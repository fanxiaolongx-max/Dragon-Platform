'use strict';
// 给卡片看的画面：320×176，切成 16×16 的小格，只发变了的格子。每格和 JPEG 一样做变换、量化和霍夫曼编码，
// 但是没有文件头，也不参考前面的画面，卡片收到一格画一格，不需要整幅画面的内存。
// 卡片端是固件的 main/tv_codec.c，两边的表和格式要一致。
//
// 一包 = 时间（毫秒，4 字节小端）、量化系数、第一格、格数，后面是比特流（高位在前）：
//   每格先 1 比特：0 没变，1 有内容；有内容时依次是 4 块亮度（左上、右上、左下、右下）、Cb、Cr。直流的预测值每包从 0 开始。
// 量化系数的最高位是 1 时（固件 1.14 起，请求里带 v=2），有内容的格子再多 1 比特：1 = 粗略的，亮度只有一块，
// 是缩小一半的，卡片放大了画。在动的地方用它，省字节也省卡片的运算；停下来以后再补清楚。
const W = 320, H = 176, COLS = W / 16, ROWS = H / 16, CELLS = COLS * ROWS;
const HEAD = 7, PACKET = 1500;             // 超过这么多就换一包；一格最多几百字节，不会超过卡片的缓冲（PACKET_MAX）
const PACKET_MAX = 3072;
const Q_MIN = 6, Q_MAX = 80;

const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
    35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
// JPEG 标准里的量化表（按 zigzag 顺序）和霍夫曼表
const QUANT = [
    [16, 11, 12, 14, 12, 10, 16, 14, 13, 14, 18, 17, 16, 19, 24, 40, 26, 24, 22, 22, 24, 49, 35, 37, 29, 40, 58, 51, 61, 60, 57, 51, 56, 55, 64, 72, 92, 78, 64, 68, 87, 69, 55, 56, 80, 109, 81, 87, 95, 98, 103, 104, 103, 62, 77, 113, 121, 112, 100, 120, 92, 101, 103, 99],
    [17, 18, 18, 24, 21, 24, 47, 26, 26, 47, 99, 66, 56, 66, ...Array(50).fill(99)],
];
const DC = [[0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]];
const DC_VALUES = '000102030405060708090a0b';
const AC = [[0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125], [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119]];
const AC_VALUES = [
    '01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa',
    '000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa',
];
function codes(counts, hex) {
    const values = Buffer.from(hex, 'hex'), code = new Uint16Array(256), length = new Uint8Array(256);
    let next = 0, at = 0;
    counts.forEach((count, i) => {
        for (let n = 0; n < count; n++) { code[values[at]] = next++; length[values[at++]] = i + 1; }
        next <<= 1;
    });
    return { code, length };
}
const DC_CODES = DC.map(counts => codes(counts, DC_VALUES)), AC_CODES = AC.map((counts, i) => codes(counts, AC_VALUES[i]));

const COS = new Float32Array(64);
for (let u = 0; u < 8; u++) for (let x = 0; x < 8; x++) COS[u * 8 + x] = Math.cos((2 * x + 1) * u * Math.PI / 16) * (u ? 0.5 : Math.SQRT1_2 / 2);
const work = new Float32Array(64);
/** 8×8 变换，结果按 zigzag 顺序放到 out[at..]。 */
function dct(plane, stride, from, out, at) {
    for (let y = 0; y < 8; y++) {
        const p = from + y * stride;
        for (let u = 0; u < 8; u++) {
            let sum = 0;
            for (let x = 0; x < 8; x++) sum += (plane[p + x] - 128) * COS[u * 8 + x];
            work[y * 8 + u] = sum;
        }
    }
    for (let k = 0; k < 64; k++) {
        const z = ZIGZAG[k], v = z >> 3, u = z & 7;
        let sum = 0;
        for (let y = 0; y < 8; y++) sum += work[y * 8 + u] * COS[v * 8 + y];
        out[at + k] = sum;
    }
}

/** 量化步长；卡片端用同样的整数算法。 */
const step = (table, k, q) => Math.max(1, (QUANT[table][k] * q + 8) >> 4);

class Bits {
    constructor() { this.bytes = Buffer.alloc(PACKET_MAX * 2); this.reset(); }
    reset() { this.length = HEAD; this.hold = 0; this.count = 0; }
    put(value, bits) {
        for (this.hold = (this.hold << bits) | (value & ((1 << bits) - 1)), this.count += bits; this.count >= 8; this.count -= 8) this.bytes[this.length++] = this.hold >> (this.count - 8);
        this.hold &= (1 << this.count) - 1;
    }
    end() { if (this.count) this.put(0xFF, 8 - this.count); }
}
const sizeOf = v => 32 - Math.clz32(v < 0 ? -v : v);

function putBlock(bits, coefs, at, table, steps, before) {
    const dc = Math.round(coefs[at] / steps[0]), diff = dc - before;
    let size = sizeOf(diff);
    bits.put(DC_CODES[table].code[size], DC_CODES[table].length[size]);
    if (size) bits.put(diff < 0 ? diff + (1 << size) - 1 : diff, size);
    const { code, length } = AC_CODES[table];
    let run = 0;
    for (let k = 1; k < 64; k++) {
        const x = coefs[at + k] / steps[k];
        const v = x < 0 ? -Math.floor(0.4 - x) : Math.floor(0.4 + x);   // 偏向 0：省不少字节，几乎看不出
        if (!v) { run++; continue; }
        for (; run > 15; run -= 16) bits.put(code[0xF0], length[0xF0]);
        const level = Math.max(-1023, Math.min(1023, v));
        size = sizeOf(level);
        bits.put(code[run << 4 | size], length[run << 4 | size]);
        bits.put(level < 0 ? level + (1 << size) - 1 : level, size);
        run = 0;
    }
    if (run) bits.put(code[0], length[0]);
    return dc;
}

/** 一个 8×8 块和上次发的差得多不多。 */
function differs(plane, old, stride, from, limit) {
    let sum = 0, corner = 0;
    for (let y = 0; y < 8; y++) {
        for (let x = 0, p = from + y * stride; x < 8; x++, p++) { const d = Math.abs(plane[p] - old[p]); sum += d; if (d > 24) corner++; }
        if (sum > limit || corner > 2) return true;
    }
    return false;
}

const half = new Uint8Array(64), wide = new Int16Array(16);
/** 一格亮度缩小一半放到 half；返回按卡片的办法放大回来以后，平均每点差多少（平方）。 */
function shrink(plane, at) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const p = at + y * 2 * W + x * 2;
        half[y * 8 + x] = (plane[p] + plane[p + 1] + plane[p + W] + plane[p + W + 1] + 2) >> 2;
    }
    let sum = 0;
    for (let y = 0; y < 16; y++) {
        const near = y >> 1, far = Math.min(7, Math.max(0, near + (y & 1 ? 1 : -1)));
        for (let x = 0; x < 8; x++) wide[x] = half[near * 8 + x] * 3 + half[far * 8 + x];
        for (let x = 0; x < 16; x++) {
            const a = x >> 1, b = Math.min(7, Math.max(0, a + (x & 1 ? 1 : -1))), d = ((wide[a] * 3 + wide[b] + 8) >> 4) - plane[at + y * W + x];
            sum += d * d;
        }
    }
    return sum / 256;
}

const FULL = 1, COARSE = 2;
const MOVING = 5;            // 在动的格子，可以粗略到这么多倍
const STILL_LOSS = 10;       // 停下来以后，粗略的格子差得比这多就补清楚
const REFINE = 24;           // 一幅最多补这么多格

/**
 * 返回 encode(画面 yuv420p, 毫秒) → 要发的几包。bytesPerFrame 是平均每幅的字节数，超了就先变糊，再不够就少发几幅。
 * coarse = 卡片认得粗略的格子。
 */
function createVideoEncoder({ bytesPerFrame, coarse = false }) {
    const old = Buffer.alloc(W * H * 3 / 2), shown = new Uint8Array(CELLS);   // 上次发的原图；每格发的时候的量化系数，0 = 没发过
    const coefs = new Float32Array(CELLS * 384), small = new Float32Array(CELLS * 64), bits = new Bits();
    const loss = new Float32Array(CELLS), missing = new Float32Array(CELLS), moving = new Uint8Array(CELLS);   // 粗略时差多少；屏幕上现在差多少；连着变了几幅
    const Y = W * H, C = Y / 4, CW = W / 2;
    let q = 20, credit = bytesPerFrame * 4;
    const layout = (frame, cell) => {
        const cx = cell % COLS, cy = cell / COLS | 0, y = cy * 16 * W + cx * 16, c = Y + cy * 8 * CW + cx * 8;
        return [[y, W], [y + 8, W], [y + 8 * W, W], [y + 8 * W + 8, W], [c, CW], [c + C, CW]];
    };
    /** 越省字节，能接受的粗略越多；在动的看不清，再放宽。refine 的一定要清楚的。 */
    const kindOf = (cell, scale, refine) => (coarse && !refine[cell] && loss[cell] < scale * scale * 0.06 * (moving[cell] > 1 ? MOVING : 1) ? COARSE : FULL);
    const write = (sent, refine, scale, ms) => {
        const steps = [0, 1].map(table => QUANT[table].map((_, k) => step(table, k, scale)));
        const packets = [];
        let dc = [0, 0, 0], first = 0, coded = 0, skipped = 0, last = 0;
        const flush = () => {
            if (coded) {
                bits.end();
                bits.bytes.writeUInt32LE(ms, 0); bits.bytes[4] = scale | (coarse ? 0x80 : 0); bits.bytes[5] = first; bits.bytes[6] = last + 1 - first;
                packets.push(Buffer.from(bits.bytes.subarray(0, bits.length)));
            }
            bits.reset(); dc = [0, 0, 0]; coded = skipped = 0;
        };
        bits.reset();
        for (let cell = 0; cell < CELLS; cell++) {
            if (!sent[cell]) { skipped++; continue; }
            if (coded) while (skipped) { bits.put(0, 1); skipped--; }   // 没变的格子等后面还有变的才写
            else { first = cell; skipped = 0; }
            bits.put(1, 1);
            coded++; last = cell;
            sent[cell] = kindOf(cell, scale, refine);
            if (coarse) bits.put(sent[cell] === COARSE ? 1 : 0, 1);
            if (sent[cell] === COARSE) dc[0] = putBlock(bits, small, cell * 64, 0, steps[0], dc[0]);
            for (let b = sent[cell] === COARSE ? 4 : 0; b < 6; b++) { const p = b < 4 ? 0 : b - 3; dc[p] = putBlock(bits, coefs, cell * 384 + b * 64, p ? 1 : 0, steps[p ? 1 : 0], dc[p]); }
            if (bits.length > PACKET) flush();
        }
        flush();
        return packets;
    };
    const total = packets => packets.reduce((sum, packet) => sum + packet.length + 5, 0);
    return function encode(frame, ms) {
        credit = Math.min(credit + bytesPerFrame, bytesPerFrame * 4);
        if (credit < bytesPerFrame / 2) return [];
        const sent = new Uint8Array(CELLS), refine = new Uint8Array(CELLS), stale = [];
        let count = 0;
        for (let cell = 0; cell < CELLS; cell++) {
            const blocks = layout(frame, cell);
            if (!shown[cell] || blocks.some(([at, stride], i) => differs(frame, old, stride, at, i < 4 ? 190 : 150))) {
                sent[cell] = FULL; count++;
                if (moving[cell] < 9) moving[cell]++;
            } else {
                moving[cell] = 0;
                if (missing[cell] > STILL_LOSS) stale.push([cell, 100 + missing[cell]]);
                else if (shown[cell] > q * 1.4) stale.push([cell, shown[cell]]);
            }
        }
        // 没怎么动的时候，把之前发糊了的、粗略的格子补清楚
        if (count < CELLS / (coarse ? 1.5 : 3)) stale.sort((a, b) => b[1] - a[1]).slice(0, coarse ? REFINE : 20).forEach(([cell]) => { sent[cell] = refine[cell] = 1; count++; });
        if (!count) return [];
        for (let cell = 0; cell < CELLS; cell++) {
            if (!sent[cell]) continue;
            const blocks = layout(frame, cell);
            blocks.forEach(([at, stride], i) => dct(frame, stride, at, coefs, cell * 384 + i * 64));
            if (coarse) { loss[cell] = shrink(frame, blocks[0][0]); dct(half, 8, 0, small, cell * 64); }
        }
        const limit = Math.max(bytesPerFrame, credit * 0.7);
        let packets = write(sent, refine, q, ms), size = total(packets);
        for (let tries = 0; tries < 4 && size > limit && q < Q_MAX; tries++) {
            q = Math.min(Q_MAX, Math.ceil(q * Math.min(2.5, Math.max(1.1, (size / limit) ** 1.3))));
            packets = write(sent, refine, q, ms); size = total(packets);
        }
        const used = q;
        if (size < bytesPerFrame * 0.8 && q > Q_MIN) q = Math.max(Q_MIN, Math.floor(q * (size < bytesPerFrame * 0.4 ? 0.8 : 0.93)));
        credit -= size;
        for (let cell = 0; cell < CELLS; cell++) {
            if (!sent[cell]) continue;
            shown[cell] = used;
            missing[cell] = sent[cell] === COARSE ? loss[cell] : 0;
            layout(frame, cell).forEach(([at, stride]) => { for (let y = 0; y < 8; y++) frame.copy(old, at + y * stride, at + y * stride, at + y * stride + 8); });
        }
        return packets;
    };
}

module.exports = {
    createVideoEncoder, W, H, FRAME_BYTES: W * H * 3 / 2, PACKET_MAX,
    parts: { ZIGZAG, QUANT, DC_CODES, AC_CODES, Bits, sizeOf, HEAD, PACKET },   // device-video3.js 也用
};
