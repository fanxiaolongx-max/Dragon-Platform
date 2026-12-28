'use strict';
// 给电子书的一页配音。合成过的存在 device-books/audio/ 下，重听、换语速都不再请求 Fish Audio。
// 免费的语音模型不支持调语速，所以按原速合成和保存，播放时由本机 ffmpeg 变速（不变调）。
const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const adpcm = require('./device-adpcm');
const { createSpeaker } = require('./device-speaker');
const { DEVICE_SAMPLE_RATE } = require('./device-voice');
const { getDataDir } = require('./tenant-context');

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const CACHE_BYTES = 500 * 1024 * 1024;     // 大约 17 小时

const directory = () => path.join(getDataDir(), 'device-books', 'audio');
const running = new Map();                 // 正在合成的：文件 → { chunks, done, error, wake }

/** 只留最近听过的。 */
async function trim(dir, limit) {
    const files = (await Promise.all((await fsp.readdir(dir)).filter(name => name.endsWith('.adpcm')).map(async name => {
        const stat = await fsp.stat(path.join(dir, name)).catch(() => null);
        return stat && { name, size: stat.size, at: stat.mtimeMs };
    }))).filter(Boolean).sort((a, b) => b.at - a.at);
    let total = 0;
    for (const item of files) if ((total += item.size) > limit) await fsp.rm(path.join(dir, item.name), { force: true });
}

function createBookAudio({ cacheBytes = CACHE_BYTES, ffmpegPath = () => require('./local-speech').capability().ffmpeg } = {}) {
    const fileOf = (text, voiceId) => path.join(directory(), `${crypto.createHash('sha256').update(`${voiceId || ''}\n${text}`).digest('hex').slice(0, 32)}.adpcm`);

    /** 开始合成，不等它完成。设备中途走开也合成完这一页：下次接着听就有了。 */
    function begin(file, text, synth) {
        const job = { chunks: [], done: false, error: null, waiting: [] };
        const wake = () => job.waiting.splice(0).forEach(resolve => resolve());
        running.set(file, job);
        (async () => {
            const speaker = createSpeaker({ synth, maxChars: 2000, signal: new AbortController().signal, sendAudio: data => { job.chunks.push(Buffer.from(data)); wake(); }, onError: error => { job.error = error; } });
            await speaker.finish(text);
            if (!job.error && job.chunks.length) {
                await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
                await fsp.writeFile(`${file}.tmp`, adpcm.encode(adpcm.createState(), Buffer.concat(job.chunks)), { mode: 0o600 });
                await fsp.rename(`${file}.tmp`, file);
                await trim(path.dirname(file), cacheBytes);
            }
        })().catch(error => { job.error ||= error; }).finally(() => { job.done = true; running.delete(file); wake(); });
        return job;
    }

    async function* original(text, voiceId, synth) {
        const file = fileOf(text, voiceId);
        if (!running.has(file)) {
            const saved = await fsp.readFile(file).catch(() => null);
            if (saved) {
                const now = new Date();
                fsp.utimes(file, now, now).catch(() => {});
                yield adpcm.decode(adpcm.createState(), saved);
                return;
            }
        }
        const job = running.get(file) || begin(file, text, synth);
        for (let i = 0; ; i++) {
            while (i >= job.chunks.length && !job.done) await new Promise(resolve => job.waiting.push(resolve));
            if (i >= job.chunks.length) break;
            yield job.chunks[i];
        }
        if (!job.chunks.length) throw job.error || new Error('没有合成出声音');
    }

    /** 念 text，声音一块块交给 onPcm（16 kHz 单声道）。 */
    async function speak({ text, voiceId = '', speed = 1, synth, signal, onPcm }) {
        const ffmpeg = speed !== 1 && ffmpegPath();
        if (!ffmpeg) {
            for await (const chunk of original(text, voiceId, synth)) {
                if (signal?.aborted) return;
                await onPcm(chunk);
            }
            return;
        }
        const raw = ['-f', 's16le', '-ar', String(DEVICE_SAMPLE_RATE), '-ac', '1'];
        const child = spawn(ffmpeg, ['-nostdin', '-loglevel', 'error', '-probesize', '32', '-analyzeduration', '0', ...raw, '-i', 'pipe:0', '-af', `atempo=${speed}`, ...raw, '-flush_packets', '1', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
        const stop = () => child.kill('SIGKILL');
        signal?.addEventListener('abort', stop, { once: true });
        if (signal?.aborted) stop();
        const closed = new Promise(resolve => { child.on('error', () => resolve(-1)); child.on('close', resolve); });
        child.stdin.on('error', () => {});       // 停止时管道先断
        let problem = null;
        const feeding = (async () => {
            for await (const chunk of original(text, voiceId, synth)) {
                if (signal?.aborted || child.stdin.destroyed) return;
                child.stdin.write(chunk);
            }
        })().catch(error => { problem = error; }).finally(() => child.stdin.end());
        try {
            for await (const chunk of child.stdout) {
                if (signal?.aborted) break;
                await onPcm(chunk);
            }
        } finally { signal?.removeEventListener('abort', stop); }
        await feeding;
        if (await closed !== 0 && !signal?.aborted) problem ||= new Error('ffmpeg 变速失败');
        if (problem) throw problem;
    }

    /** 先把下一页合成好。 */
    async function prepare({ text, voiceId = '', synth }) {
        const file = fileOf(text, voiceId);
        if (!text || running.has(file) || await fsp.stat(file).then(() => true, () => false)) return;
        if (!running.has(file)) begin(file, text, synth);
    }
    return { speak, prepare };
}

module.exports = { SPEEDS, createBookAudio };
