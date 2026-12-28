'use strict';
// 网页让 AI Passport 开始或结束录音（docs/device-voice.md「网页发起录音」）。
// 设备在公网另一头，服务器连不到它：设备每隔几秒来问一次有没有指令，录音途中每秒一次的上传顺便带回“停”。
// 指令只在内存里，一分钟内没有设备来接就作废，免得设备很久以后醒来突然开录。
const ACCEPT_MS = 60 * 1000;          // 点了开始，这么久没录起来就作废
const ONLINE_MS = 45 * 1000;          // 这么久内来问过算在线
const LIVE_MS = 8 * 1000;             // 这么久内有新声音算正在录，否则是在说话、放歌或断网，先停着
const LOST_MS = 30 * 60 * 1000;       // 停着这么久就不再等它
const ENDED_MS = 10 * 1000;           // 录完的结果留给网页看一眼
const RATE = 16000;

function createRemoteRecording({ now = Date.now } = {}) {
    const jobs = new Map();           // 设备 → { id, want, askedAt, startedAt, lastAt, samples, endedAt, result }
    const seen = new Map();           // 设备 → 最近一次来问的时间
    let lastId = 0;

    const live = job => job && !job.endedAt && now() - (job.lastAt || job.askedAt) < (job.startedAt ? LOST_MS : ACCEPT_MS);
    const end = (job, result) => Object.assign(job, { endedAt: now(), result });

    /** 开始：已经在录或在等时不变。 */
    function start(deviceId) {
        const job = jobs.get(deviceId);
        if (live(job) && job.want) return status(deviceId);
        lastId = Math.max(lastId + 1, Math.floor(now() / 1000));   // 设备按编号认，重启服务后也不会重复
        jobs.set(deviceId, { id: lastId, want: true, askedAt: now(), startedAt: 0, lastAt: 0, samples: 0, endedAt: 0, result: '' });
        return status(deviceId);
    }
    function stop(deviceId) {
        const job = jobs.get(deviceId);
        if (live(job)) {
            job.want = false;
            if (!job.startedAt) end(job, 'cancelled');
        }
        return status(deviceId);
    }
    /** 设备来问：要开始时回指令编号，否则 "0"。 */
    function poll(deviceId) {
        seen.set(deviceId, now());
        const job = jobs.get(deviceId);
        return live(job) && job.want && !job.startedAt ? String(job.id) : '0';
    }
    /** 设备传来一小段。返回 'stop' 表示网页要它停。没见过的编号（服务重启过）照样认下。 */
    function uploaded(deviceId, id, samples = 0) {
        if (!Number.isSafeInteger(id) || id <= 0) return null;
        seen.set(deviceId, now());
        let job = jobs.get(deviceId);
        if (!job || job.id < id) jobs.set(deviceId, job = { id, want: true, askedAt: now(), startedAt: 0, lastAt: 0, samples: 0, endedAt: 0, result: '' });
        if (job.id !== id) return 'stop';
        if (job.result === 'cancelled') return 'stop';
        if (job.endedAt) Object.assign(job, { endedAt: 0, result: '' });
        job.startedAt ||= now();
        job.lastAt = now();
        job.samples = Math.max(job.samples, samples);
        return job.want ? null : 'stop';
    }
    function finished(deviceId, id, result = 'done') {
        const job = jobs.get(deviceId);
        if (job && job.id === id && !job.endedAt) end(job, result);
    }
    /** 给网页看：state = idle | waiting | recording | paused | stopping | done | short | timeout | cancelled。 */
    function status(deviceId) {
        const online = now() - (seen.get(deviceId) || 0) < ONLINE_MS;
        const job = jobs.get(deviceId);
        const answer = (state, extra = {}) => ({ state, online, ...extra });
        if (!job) return answer('idle');
        const seconds = Math.floor(job.samples / RATE);
        if (job.endedAt) return now() - job.endedAt < ENDED_MS ? answer(job.result, { seconds }) : answer('idle');
        if (!live(job)) {
            const age = now() - (job.lastAt || job.askedAt) - (job.startedAt ? LOST_MS : ACCEPT_MS);
            return !job.startedAt && age < ENDED_MS ? answer('timeout') : answer('idle');
        }
        if (!job.startedAt) return answer('waiting');
        const fresh = now() - job.lastAt < LIVE_MS;
        return { state: !job.want ? 'stopping' : fresh ? 'recording' : 'paused', online: online || fresh, seconds };
    }
    function forget(deviceId) { jobs.delete(deviceId); seen.delete(deviceId); }

    return { start, stop, poll, uploaded, finished, status, forget };
}

module.exports = { createRemoteRecording, shared: createRemoteRecording() };
