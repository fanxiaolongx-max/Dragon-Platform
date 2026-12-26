'use strict';
// 单独的进程（speaker-segments.js 启动）：一小时的录音要算几分钟，不能卡住服务；原生组件出错也只影响这一段录音。
// 收到 { dir, segmentation, embedding, pcm, threshold }，回答 { segments: [{ start, end, speaker }], speakers: [{ vector }] }（秒）。
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const RATE = 16000;
const VOICE_PARTS = 6;            // 每个人取最长的几段算声纹
const VOICE_SECONDS = 10;

function run({ dir, segmentation, embedding, pcm, threshold }) {
    const sherpa = createRequire(path.join(dir, 'package.json'))('sherpa-onnx-node');
    const raw = fs.readFileSync(pcm);
    const samples = new Float32Array(raw.length >> 1);
    for (let i = 0; i < samples.length; i++) samples[i] = raw.readInt16LE(i * 2) / 32768;
    const model = path.join(dir, embedding);
    const segments = new sherpa.OfflineSpeakerDiarization({
        segmentation: { pyannote: { model: path.join(dir, segmentation) }, numThreads: 2 },
        embedding: { model, numThreads: 2 },
        clustering: { numClusters: -1, threshold },
        minDurationOn: 0.3, minDurationOff: 0.5
    }).process(samples);
    const extractor = new sherpa.SpeakerEmbeddingExtractor({ model, numThreads: 2, debug: false });
    const count = segments.reduce((max, item) => Math.max(max, item.speaker + 1), 0);
    const speakers = Array.from({ length: count }, (_, speaker) => {
        const parts = segments.filter(item => item.speaker === speaker && item.end - item.start >= 0.5)
            .sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, VOICE_PARTS);
        const vectors = parts.map(item => {
            const stream = extractor.createStream();
            const from = Math.round(item.start * RATE);
            stream.acceptWaveform({ sampleRate: RATE, samples: samples.slice(from, Math.min(Math.round(item.end * RATE), from + VOICE_SECONDS * RATE)) });
            stream.inputFinished();
            return Array.from(extractor.compute(stream, false));
        });
        return { vectors };
    });
    return { segments: segments.map(({ start, end, speaker }) => ({ start, end, speaker })), speakers };
}

process.once('message', message => {
    let answer;
    try { answer = run(message); } catch (error) { answer = { error: String(error?.message || error).slice(0, 300) }; }
    process.send(answer, () => process.exit(0));
});
process.once('disconnect', () => process.exit(0));
