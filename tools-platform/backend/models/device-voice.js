'use strict';
// 硬件设备（如 FoloToy AI Passport）语音对话的纯函数：帧编码、WAV 封装/解析、重采样、播报文本清理。
// 设备内存很小（无 PSRAM），所以协议刻意简单：请求体是裸 PCM，响应是长度前缀的二进制帧流，
// 设备边收边处理，不需要缓存整段回复或解析 JSON/多段表单。
//
// 帧格式：1 字节类型 + 4 字节小端长度 + 负载。
//   S 状态（UTF-8，如 "thinking"）  T 识别出的文字   R 回复文字（已清理，适合屏幕显示）
//   A 音频（16 kHz、16 bit、单声道小端 PCM）       E 错误（UTF-8 提示）   D 结束（JSON 元数据）

const DEVICE_SAMPLE_RATE = 16000;
const MAX_INPUT_SECONDS = 60;
const MAX_INPUT_BYTES = DEVICE_SAMPLE_RATE * 2 * MAX_INPUT_SECONDS;
const MIN_INPUT_BYTES = DEVICE_SAMPLE_RATE * 2 * 0.3;
const AUDIO_FRAME_BYTES = 4096;
const MAX_SPOKEN_CHARS = 400;
const FRAME_TYPES = new Set(['S', 'T', 'R', 'A', 'E', 'D']);

function frame(type, payload) {
    if (!FRAME_TYPES.has(type)) throw new Error(`unknown frame type ${type}`);
    const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ''), 'utf8');
    const head = Buffer.alloc(5);
    head.write(type, 0, 'ascii');
    head.writeUInt32LE(body.length, 1);
    return Buffer.concat([head, body]);
}

/** 按帧边界解析（供测试与调试工具使用）；返回已完整的帧和剩余字节。 */
function parseFrames(buffer) {
    const frames = [];
    let offset = 0;
    while (buffer.length - offset >= 5) {
        const length = buffer.readUInt32LE(offset + 1);
        if (buffer.length - offset - 5 < length) break;
        frames.push({ type: String.fromCharCode(buffer[offset]), payload: buffer.subarray(offset + 5, offset + 5 + length) });
        offset += 5 + length;
    }
    return { frames, rest: buffer.subarray(offset) };
}

function pcmToWav(pcm, sampleRate = DEVICE_SAMPLE_RATE, channels = 1, bitsPerSample = 16) {
    const header = Buffer.alloc(44);
    const byteRate = sampleRate * channels * bitsPerSample / 8;
    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write('WAVE', 8, 'ascii');
    header.write('fmt ', 12, 'ascii');
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(channels * bitsPerSample / 8, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36, 'ascii');
    header.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([header, pcm]);
}

/** 解析 PCM WAV（逐块查找 fmt/data，兼容带 LIST 等附加块的文件）；不是 16 bit PCM 时返回 null。 */
function parseWav(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') return null;
    let offset = 12;
    let format = null;
    while (offset + 8 <= buffer.length) {
        const id = buffer.toString('ascii', offset, offset + 4);
        const size = buffer.readUInt32LE(offset + 4);
        const start = offset + 8;
        if (id === 'fmt ' && start + 16 <= buffer.length) {
            format = {
                audioFormat: buffer.readUInt16LE(start),
                channels: buffer.readUInt16LE(start + 2),
                sampleRate: buffer.readUInt32LE(start + 4),
                bitsPerSample: buffer.readUInt16LE(start + 14)
            };
        } else if (id === 'data') {
            if (!format || format.audioFormat !== 1 || format.bitsPerSample !== 16 || !format.channels || !format.sampleRate) return null;
            // 流式生成的 WAV 可能把 data 长度写成 0 或 0xFFFFFFFF：按实际剩余字节截断
            const end = Math.min(buffer.length, size && size !== 0xffffffff ? start + size : buffer.length);
            const usable = end - start - ((end - start) % (2 * format.channels));
            return { ...format, pcm: buffer.subarray(start, start + usable) };
        }
        offset = start + size + (size % 2);
    }
    return null;
}

/** 16 bit PCM 转单声道并线性插值重采样到目标采样率。 */
function toDevicePcm({ pcm, sampleRate, channels = 1 }, targetRate = DEVICE_SAMPLE_RATE) {
    const frames = Math.floor(pcm.length / (2 * channels));
    const mono = new Int16Array(frames);
    for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += pcm.readInt16LE((i * channels + c) * 2);
        mono[i] = Math.round(sum / channels);
    }
    if (sampleRate === targetRate) return Buffer.from(mono.buffer, mono.byteOffset, mono.byteLength);
    const outFrames = Math.floor(frames * targetRate / sampleRate);
    const out = Buffer.alloc(outFrames * 2);
    const step = sampleRate / targetRate;
    for (let i = 0; i < outFrames; i++) {
        const pos = i * step;
        const left = Math.floor(pos);
        const right = Math.min(left + 1, frames - 1);
        const frac = pos - left;
        out.writeInt16LE(Math.round(mono[left] * (1 - frac) + mono[right] * frac), i * 2);
    }
    return out;
}

/** 去掉 Markdown 与链接等不适合设备显示/朗读的标记，压缩空白。 */
function plainText(text) {
    return String(text || '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/https?:\/\/\S+/g, '')
        .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
        .replace(/(\*\*|__|\*|_|~~)(.+?)\1/g, '$2')
        .replace(/\|/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/** 朗读用文本：在句末截断到上限，避免合成超时。 */
function spokenText(text, limit = MAX_SPOKEN_CHARS) {
    const plain = plainText(text).replace(/\s*\n\s*/g, '，');
    if (plain.length <= limit) return plain;
    const head = plain.slice(0, limit);
    const cut = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'), head.lastIndexOf('. '));
    return (cut > limit * 0.5 ? head.slice(0, cut + 1) : head) + (cut > limit * 0.5 ? '' : '……');
}

const VOICE_CONTEXT = [
    '【语音设备】这条消息来自用户手持的小屏幕语音设备（按住说话，回复会显示在 240×320 小屏上并朗读出来）。',
    '请用简短、口语化的中文直接回答，一般不超过 80 个字；不要使用 Markdown、表格、代码块、链接或表情符号。',
    '用户的话由语音识别转写，可能有同音错字，请按最合理的意思理解。'
].join('\n');

module.exports = {
    AUDIO_FRAME_BYTES,
    DEVICE_SAMPLE_RATE,
    MAX_INPUT_BYTES,
    MAX_INPUT_SECONDS,
    MIN_INPUT_BYTES,
    MAX_SPOKEN_CHARS,
    VOICE_CONTEXT,
    frame,
    parseFrames,
    parseWav,
    pcmToWav,
    plainText,
    spokenText,
    toDevicePcm
};
