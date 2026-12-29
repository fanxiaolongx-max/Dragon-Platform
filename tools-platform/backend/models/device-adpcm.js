'use strict';
// IMA ADPCM（4 bit，单声道）：16 bit PCM 压缩到四分之一，硬件设备经公网传语音时用。
// 裸流、无块头：一段语音从头到尾共用一个状态，初值为 0，每字节先低 4 位后高 4 位。
// 固件的 main/adpcm.h 是同一算法，两边用同一个测试向量核对。

const STEPS = [
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
    157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552,
    1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
    12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767
];
const INDEX_STEP = [-1, -1, -1, -1, 2, 4, 6, 8];

const createState = () => ({ value: 0, index: 0 });

function decodeNibble(state, code) {
    const step = STEPS[state.index];
    let diff = step >> 3;
    if (code & 4) diff += step;
    if (code & 2) diff += step >> 1;
    if (code & 1) diff += step >> 2;
    state.value = Math.max(-32768, Math.min(32767, state.value + (code & 8 ? -diff : diff)));
    state.index = Math.max(0, Math.min(88, state.index + INDEX_STEP[code & 7]));
    return state.value;
}

function encodeSample(state, sample) {
    let step = STEPS[state.index];
    let diff = sample - state.value;
    let code = 0;
    if (diff < 0) { code = 8; diff = -diff; }
    if (diff >= step) { code |= 4; diff -= step; }
    step >>= 1;
    if (diff >= step) { code |= 2; diff -= step; }
    step >>= 1;
    if (diff >= step) code |= 1;
    decodeNibble(state, code);
    return code;
}

/** s16le PCM → ADPCM。采样数为奇数时补一个静止采样（只会发生在一段语音的末尾）。 */
function encode(state, pcm) {
    const samples = pcm.length >> 1;
    const out = Buffer.alloc((samples + 1) >> 1);
    for (let i = 0; i < out.length; i++) {
        const low = encodeSample(state, pcm.readInt16LE(i * 4));
        const high = i * 2 + 1 < samples ? encodeSample(state, pcm.readInt16LE(i * 4 + 2)) : encodeSample(state, state.value);
        out[i] = low | (high << 4);
    }
    return out;
}

/** ADPCM → s16le PCM。 */
function decode(state, data) {
    const out = Buffer.alloc(data.length * 4);
    for (let i = 0; i < data.length; i++) {
        out.writeInt16LE(decodeNibble(state, data[i] & 15), i * 4);
        out.writeInt16LE(decodeNibble(state, data[i] >> 4), i * 4 + 2);
    }
    return out;
}

module.exports = { STEPS, INDEX_STEP, createState, encode, decode };
