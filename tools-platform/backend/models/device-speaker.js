'use strict';
// 设备语音的"边想边念"：AI 回答流式到达时按句切分，逐句合成并按顺序下发 A 帧。
// 前一句在播放时，后一句的合成请求已经发出（最多同时 MAX_PARALLEL 个），句与句之间不留等待。
// 合成函数 synth({ text, signal, onPcm }) 返回 PCM 字节数，失败时抛错（该句跳过，不影响后面）。
const voice = require('./device-voice');

const MAX_PARALLEL = 2;

function createSpeaker({ synth, sendAudio, signal, maxChars = voice.MAX_SPOKEN_CHARS, onFirstAudio, onError }) {
    let buffer = '';          // 还没切成句子的流式文本
    let streamed = '';        // 到目前为止收到的全部流式文本（原文）
    let spokenChars = 0;
    let first = true;
    let closed = false;
    let audioBytes = 0;
    let carry = Buffer.alloc(0);
    let running = 0;
    const waiting = [];       // 等待并发名额的句子
    const jobs = [];          // 按顺序播放的句子
    let playIndex = 0;
    let playing = null;

    const emit = data => {
        carry = carry.length ? Buffer.concat([carry, data]) : data;
        while (carry.length >= voice.AUDIO_FRAME_BYTES) {
            if (audioBytes === 0) onFirstAudio?.();
            sendAudio(carry.subarray(0, voice.AUDIO_FRAME_BYTES));
            audioBytes += voice.AUDIO_FRAME_BYTES;
            carry = carry.subarray(voice.AUDIO_FRAME_BYTES);
        }
    };

    const startJob = job => {
        running++;
        job.started = true;
        Promise.resolve()
            .then(() => synth({ text: job.text, signal, onPcm: data => { job.chunks.push(Buffer.from(data)); job.wake?.(); } }))
            .catch(error => { job.error = error; if (!signal?.aborted) onError?.(error, job.text); })
            .finally(() => {
                job.done = true;
                job.wake?.();
                running--;
                const next = waiting.shift();
                if (next) startJob(next);
            });
    };

    const enqueue = raw => {
        if (signal?.aborted || spokenChars >= maxChars) return;
        let text = voice.speakableSentence(raw);
        if (!text) return;
        if (spokenChars + text.length > maxChars) text = text.slice(0, maxChars - spokenChars) + '……';
        spokenChars += text.length;
        const job = { text, chunks: [], done: false, started: false, error: null, wake: null };
        jobs.push(job);
        if (running < MAX_PARALLEL) startJob(job);
        else waiting.push(job);
        if (!playing) playing = playLoop();
    };

    // 严格按句子顺序播放：当前句的 PCM 一到就转发，播完再转下一句。
    async function playLoop() {
        while (playIndex < jobs.length && !signal?.aborted) {
            const job = jobs[playIndex];
            for (;;) {
                while (job.chunks.length) emit(job.chunks.shift());
                if (job.done || signal?.aborted) break;
                await new Promise(resolve => { job.wake = resolve; });
                job.wake = null;
            }
            playIndex++;
        }
        playing = null;
    }

    const pump = () => {
        const { sentences, rest } = voice.takeSentences(buffer, { first });
        buffer = rest;
        for (const sentence of sentences) {
            first = false;
            enqueue(sentence);
        }
    };

    return {
        /** 流式文本到达。 */
        push(delta) {
            if (closed || !delta) return;
            streamed += delta;
            buffer += delta;
            pump();
        },
        /** 回答结束：final 是完整回答；流里没有的部分（或没有流式输出时的整段）补念。 */
        async finish(final = '') {
            closed = true;
            const full = String(final || '');
            if (full && full.startsWith(streamed)) buffer += full.slice(streamed.length);
            else if (!streamed && full) buffer = full;
            else if (full && streamed && !full.startsWith(streamed)) {
                console.warn('[device] final reply differs from the streamed text; speaking only what was streamed');
            }
            const { sentences, rest } = voice.takeSentences(buffer, { first });
            for (const sentence of [...sentences, rest]) enqueue(sentence);
            buffer = '';
            while (playing) await playing;
            const tail = carry.subarray(0, carry.length & ~1);
            if (tail.length && !signal?.aborted) {
                if (audioBytes === 0) onFirstAudio?.();
                sendAudio(tail);
                audioBytes += tail.length;
            }
            carry = Buffer.alloc(0);
            return { audioBytes, sentences: jobs.length, failed: jobs.filter(job => job.error).length };
        },
        get streamedText() { return streamed; }
    };
}

module.exports = { createSpeaker, MAX_PARALLEL };
