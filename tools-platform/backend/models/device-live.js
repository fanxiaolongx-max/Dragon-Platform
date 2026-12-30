'use strict';
// 电视和电台的直播源，以及“提前收好前后几个台”：正在放一个台时，把前后的也用 ffmpeg 收着，按正常速度丢掉旧的，
// 只留最新几秒。换过去就从那里接着放，不用等电视台。刚离开的台也留一会儿。电脑忙或内存紧时少收或不收。
const { spawn, execFile } = require('child_process');
const os = require('os');

const IDLE_MS = 20 * 1000;          // 不看了多久以后全部关掉（换台、重连都在这之内）
const LONG_MS = 10 * 60 * 1000;     // 一个台看了这么久，多半不换了
const FIRST_MS = 1500;              // 先让正在看的放稳
const CHECK_MS = 5000;
const RETRY_MS = 60 * 1000;         // 收不到的台过这么久再试
const WARM_MAX = 6;                 // 所有卡片加起来

/** 一路输出：按固定大小一块块取，攒多了就先不读。 */
function reader(stream, size, most) {
    let parts = [], bytes = 0, ended = false, wake = () => {};
    stream.on('data', data => { parts.push(data); bytes += data.length; if (bytes > most) stream.pause(); wake(); });
    for (const event of ['end', 'close', 'error']) stream.on(event, () => { ended = true; wake(); });
    return {
        get ready() { return bytes >= size; },
        get ended() { return ended; },
        onData(next) { wake = next; },
        take() {
            const all = parts.length === 1 ? parts[0] : Buffer.concat(parts, bytes), out = all.subarray(0, size);
            parts = [all.subarray(size)]; bytes -= size;
            if (bytes < most) stream.resume();
            return out;
        },
    };
}

/** 一串连着的 JPEG，一张张取，用法和 reader 一样。 */
function jpegReader(stream, most) {
    const ready = [];
    let rest = Buffer.alloc(0), bytes = 0, ended = false, wake = () => {};
    stream.on('data', data => {
        let from = Math.max(0, rest.length - 1), at, start = 0;
        rest = rest.length ? Buffer.concat([rest, data]) : data;
        while ((at = rest.indexOf('ffd9', from, 'hex')) >= 0) {
            ready.push(Buffer.from(rest.subarray(start, at + 2)));
            bytes += at + 2 - start;
            start = from = at + 2;
        }
        rest = rest.subarray(start);
        if (bytes > most) stream.pause();
        wake();
    });
    for (const event of ['end', 'close', 'error']) stream.on(event, () => { ended = true; wake(); });
    return {
        get ready() { return ready.length > 0; },
        get ended() { return ended; },
        onData(next) { wake = next; },
        take() { const out = ready.shift(); bytes -= out.length; if (bytes < most) stream.resume(); return out; }
    };
}

/** 一串连着的 JPEG：只留最近 keep 张，从不让 ffmpeg 等。JPEG 里的数据不会出现 FF D9，见到就是一张的结尾。 */
const JPEG_MAX = 2 * 1024 * 1024;
function keepShots(stream, { stepMs, keep }) {
    const shots = [];
    let rest = Buffer.alloc(0), n = 0;
    stream.on('data', data => {
        let from = Math.max(0, rest.length - 1), at;
        rest = rest.length ? Buffer.concat([rest, data]) : data;
        while ((at = rest.indexOf('ffd9', from, 'hex')) >= 0) {
            shots.push({ ms: n++ * stepMs, jpeg: Buffer.from(rest.subarray(0, at + 2)) });
            if (shots.length > keep) shots.shift();
            rest = rest.subarray(at + 2);
            from = 0;
        }
        if (rest.length > JPEG_MAX) rest = Buffer.alloc(0);
    });
    stream.on('error', () => {});
    return shots;
}

const alive = new Set();
process.on('exit', () => { for (const child of alive) child.kill('SIGKILL'); });

/** outs：[{ fd, size, stepMs, most }]，每路每块多大（没有 size = 一张张 JPEG）、多长时间、最多攒多少。shots：{ fd, stepMs, keep }，另一路 JPEG，只留最近几张。 */
function openSource(ffmpeg, args, outs, shots) {
    const stdio = ['ignore', 'ignore', 'pipe'];
    for (const { fd } of shots ? [...outs, shots] : outs) stdio[fd] = 'pipe';
    const child = spawn(ffmpeg, args, { stdio, windowsHide: true });
    alive.add(child);
    const source = { problem: '', closed: null, dead: false };
    child.stderr.on('data', data => { if (source.problem.length < 500) source.problem += data; });
    source.closed = new Promise(resolve => {
        const done = () => { source.dead = true; alive.delete(child); resolve(); };
        child.on('error', error => { source.problem ||= error.message; done(); });
        child.on('close', done);
    });
    source.outs = outs.map(({ fd, size, stepMs, most }) => {
        const from = size ? reader(child.stdio[fd], size, most) : jpegReader(child.stdio[fd], most);
        const out = { n: 0, get ms() { return out.n * stepMs; }, get ready() { return from.ready; }, get ended() { return from.ended; }, onData: from.onData, take() { out.n++; return from.take(); } };
        return out;
    });
    source.shots = shots ? keepShots(child.stdio[shots.fd], shots) : [];
    source.close = () => {
        source.rest();
        child.kill('SIGKILL');
        for (const { fd } of shots ? [...outs, shots] : outs) child.stdio[fd].destroy();      // 可能还有没读的，不关掉就等不到 close
        return source.closed;
    };
    // 没人看时照正常速度往前走，旧的丢掉；断粮就停下来等，和播放器一样。
    let timer = null;
    source.warm = (now = Date.now) => {
        let clock = 0;
        const position = () => Math.min(...source.outs.map(out => out.ms));
        const step = () => {
            if (!clock) { if (!source.outs.every(out => out.ready)) return; clock = now() - position(); }
            for (const out of source.outs) {
                while (out.ready && out.ms < now() - clock) out.take();
                if (!out.ready && out.ms < now() - clock) clock = now() - out.ms;
            }
        };
        for (const out of source.outs) out.onData(() => {});
        clearInterval(timer);
        timer = setInterval(step, 100);
        timer.unref?.();
    };
    source.rest = () => { clearInterval(timer); timer = null; };
    return source;
}

/** 电脑有多空：前后各可以多收几个台。CPU 看两次之间的空闲比例；已经收着的放宽一点，免得开开关关。 */
function createSpare({ cpus = os.cpus, pressure = memoryPressure } = {}) {
    let last = null, idle = null, given = 0;
    return async () => {
        const now = cpus().reduce((sum, { times }) => [sum[0] + times.idle, sum[1] + times.idle + times.user + times.nice + times.sys + times.irq], [0, 0]);
        if (last && now[1] > last[1]) { const fresh = (now[0] - last[0]) / (now[1] - last[1]); idle = idle === null ? fresh : idle * 0.5 + fresh * 0.5; }
        last = now;
        if (idle === null) return (given = 0);
        return (given = Math.min(2 - await pressure(), idle > (given > 1 ? 0.4 : 0.5) ? 2 : idle > (given ? 0.08 : 0.15) ? 1 : 0));
    };
}
/** 内存：0 = 够用，1 = 偏紧，2 = 告急。 */
function memoryPressure() {
    if (process.platform !== 'darwin') { const free = os.freemem() / 1024 / 1024; return Promise.resolve(free < 400 ? 2 : free < 1000 ? 1 : 0); }
    return new Promise(resolve => execFile('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { timeout: 2000 }, (error, text) => resolve(error ? 1 : Number(text) >= 4 ? 2 : Number(text) >= 2 ? 1 : 0)));
}

function createPool({ spare = createSpare(), idleMs = IDLE_MS, firstMs = FIRST_MS, checkMs = CHECK_MS, longMs = LONG_MS, max = WARM_MAX } = {}) {
    const owners = new Map();       // 设备 → { sources: 台 → 直播源, bad: 台 → 什么时候再试, timer, playing }
    const count = () => [...owners.values()].reduce((sum, owner) => sum + owner.sources.size, 0);
    const drop = (owner, key) => { const source = owner.sources.get(key); owner.sources.delete(key); source?.close(); };
    const ownerOf = id => {
        if (!owners.has(id)) owners.set(id, { sources: new Map(), bad: new Map(), timer: null, playing: null });
        return owners.get(id);
    };
    /**
     * 开始放 key。near(k) 给出前后各 k 个台（[key, open]，近的在前）；healthy() = 正在放的这个收得顺不顺。
     * 返回 source 和 end(keep)：keep = 只是不看了，源还好着。
     */
    function play(id, key, open, near, healthy = () => true) {
        const owner = ownerOf(id), session = {}, began = Date.now();
        clearTimeout(owner.timer);
        let source = owner.sources.get(key);
        owner.sources.delete(key);
        if (source?.dead) source = null;
        const warm = Boolean(source);
        source?.rest();
        source ||= open();
        owner.playing = session;
        const check = async () => {
            const room = Date.now() - began < longMs && healthy() ? await spare().catch(() => 0) : 0;
            if (owner.playing !== session) return;
            const wanted = new Map(room ? near(room) : []);
            for (const [name, other] of owner.sources) {
                if (other.dead) { owner.bad.set(name, Date.now() + RETRY_MS); drop(owner, name); }
                else if (!wanted.has(name)) drop(owner, name);
            }
            for (const [name, openIt] of wanted) {
                if (count() >= max) break;
                if (owner.sources.has(name) || owner.bad.get(name) > Date.now()) continue;
                const other = openIt();
                other.warm();
                owner.sources.set(name, other);
            }
            owner.timer = setTimeout(check, healthy() ? checkMs : Math.min(checkMs, 1000));
            owner.timer.unref?.();
        };
        spare().catch(() => 0);     // 先记一次 CPU，下一次才算得出空闲
        owner.timer = setTimeout(check, firstMs);
        owner.timer.unref?.();
        const end = keep => {
            if (keep && !source.dead) { source.warm(); owner.sources.set(key, source); }
            else source.close();
            if (owner.playing !== session) return;
            owner.playing = null;
            clearTimeout(owner.timer);
            owner.timer = setTimeout(() => { for (const name of [...owner.sources.keys()]) drop(owner, name); owners.delete(id); }, idleMs);
            owner.timer.unref?.();
        };
        return { source, warm, end };
    }
    return { play, count, keys: id => [...(owners.get(id)?.sources.keys() || [])], closeAll() { for (const owner of owners.values()) { clearTimeout(owner.timer); owner.playing = null; for (const name of [...owner.sources.keys()]) drop(owner, name); } owners.clear(); } };
}

/** 一圈台里 at 前后各 count 个的下标，近的在前，后一个比前一个优先。 */
function around(length, at, count) {
    const found = [];
    for (let k = 1; k <= count; k++) for (const step of [k, -k]) {
        const n = (at + step + length * k) % length;
        if (n !== at && !found.includes(n)) found.push(n);
    }
    return found;
}

module.exports = { openSource, createPool, createSpare, around, pool: createPool() };
