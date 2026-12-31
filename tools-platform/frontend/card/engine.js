// 网页上的卡片：把固件（web-sim/build.py 编出来的 core.wasm）跑起来，给它接上屏幕、网络、声音、麦克风和存储。
// 只管“机器”，不管界面；界面见 app.js，画面见 draw.js。和固件的约定见固件仓库 web-sim/sim_js.h。
import { fnv } from './draw.js';

const APP_FROM = 0x1000, APP_TO = 0x40000, APP_SLOT = 1023;   // 正开着的应用用的那段内存，和它在函数表里的位置
export const KEY = { up: 0, down: 1, ok: 2 };

/** 逐块把采样率换成 rate，前后块接得上。 */
function createResampler(from, to) {
    const step = from / to;
    let tail = [0, 0, 0], at = 3;   // at：下一个要算的点，在 tail + 新来的 里的位置
    return input => {
        const all = new Float32Array(tail.length + input.length);
        all.set(tail); all.set(input, tail.length);
        const out = new Float32Array(Math.max(0, Math.ceil((all.length - 2 - at) / step)));
        let n = 0;
        for (; at < all.length - 2 && n < out.length; at += step) {
            const i = Math.floor(at), t = at - i, a = all[i - 1], b = all[i], c = all[i + 1], d = all[i + 2];
            out[n++] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
        }
        const keep = Math.min(all.length, Math.max(3, all.length - Math.floor(at) + 1));
        tail = Array.from(all.subarray(all.length - keep));
        at -= all.length - keep;
        return out.subarray(0, n);
    };
}

/** 一路连续的声音：攒够了才开始放，断了再攒。 */
function createAudio() {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    let context = null, gain = null, volume = 1, stream = null;
    const ready = () => {
        if (!Context) return null;
        if (!context) {
            if (navigator.audioSession) try { navigator.audioSession.type = 'playback'; } catch { /* 旧系统 */ }   // iPhone 静音开关拨着时也出声
            context = new Context({ latencyHint: 'interactive' });
            gain = context.createGain();
            gain.gain.value = volume;
            gain.connect(context.destination);
        }
        return context;
    };
    const place = (samples, when, into) => {
        const buffer = context.createBuffer(1, samples.length, context.sampleRate);
        buffer.copyToChannel(samples, 0);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(gain);
        source.start(when);
        into?.add(source);
        source.onended = () => into?.delete(source);
    };
    const now = () => context ? context.currentTime : performance.now() / 1000;
    const ahead = () => stream ? stream.waiting / stream.out + Math.max(0, stream.next - now()) : 0;
    // 把攒着的排上去；每块不短于 60 毫秒，免得太碎
    const pump = () => {
        const s = stream;
        if (!s) return;
        if (s.playing && s.next < now()) s.playing = false;
        if (!s.playing) {
            if (!s.waiting || (!s.ended && s.waiting / s.out < s.prebuffer)) return;
            s.next = now() + 0.03;
            s.playing = true;
        }
        if (!s.waiting || (!s.ended && s.waiting / s.out < 0.06)) return;
        const all = new Float32Array(s.waiting);
        let at = 0;
        for (const part of s.parts) { all.set(part, at); at += part.length; }
        s.parts = [];
        s.waiting = 0;
        if (context) place(all, s.next, s.sources);
        s.next += all.length / s.out;
        s.placed += all.length / s.out;
    };
    const stop = () => {
        for (const source of stream?.sources || []) { source.onended = null; try { source.stop(); } catch { /* 还没开始 */ } }
        stream = null;
    };
    return {
        ready,
        /** 要在点击里调用一次，浏览器才让出声。 */
        async unlock() { if (ready()?.state !== 'running') await context?.resume().catch(() => {}); },
        locked: () => Boolean(context && context.state !== 'running'),
        start(rate, prebufferMs) {
            stop();
            ready();
            const out = context ? context.sampleRate : 48000;
            stream = { out, prebuffer: prebufferMs / 1000, resample: rate === out ? x => x : createResampler(rate, out), parts: [], waiting: 0, next: 0, placed: 0, playing: false, ended: false, sources: new Set() };
        },
        push(pcm) {
            if (!stream) return;
            const input = new Float32Array(pcm.length);
            for (let i = 0; i < pcm.length; i++) input[i] = pcm[i] / 32768;
            const made = stream.resample(input);
            stream.parts.push(made === input ? made : made.slice());
            stream.waiting += made.length;
            pump();
        },
        end() { if (stream) { stream.ended = true; pump(); } },
        stop,
        state() {
            pump();
            if (!stream) return [0, 0, 2];
            const left = Math.max(0, stream.next - now());
            return [Math.max(0, stream.placed - (stream.playing ? left : 0)) * 1000, ahead() * 1000, stream.playing && left > 0 ? 1 : stream.ended && !stream.waiting ? 2 : 0];
        },
        note(pcm) {
            if (!ready() || context.state !== 'running') return;
            const input = new Float32Array(pcm.length + 4);
            for (let i = 0; i < pcm.length; i++) input[i] = pcm[i] / 32768;
            const samples = createResampler(16000, context.sampleRate)(input);
            if (samples.length) place(samples, context.currentTime + 0.01);
        },
        level: () => volume,
        volume(percent) {
            volume = (percent / 100) ** 1.5;
            if (gain) gain.gain.setTargetAtTime(volume, context.currentTime, 0.02);
        },
        close() { stop(); context?.close().catch(() => {}); context = null; }
    };
}

const MIC_WORKLET = `registerProcessor('card-mic', class extends AudioWorkletProcessor {
    constructor() { super(); this.held = []; this.count = 0; }
    process([[input]]) {
        if (input) { this.held.push(input.slice()); this.count += input.length; }
        if (this.count >= 1024) {
            const all = new Float32Array(this.count); let at = 0;
            for (const part of this.held) { all.set(part, at); at += part.length; }
            this.held = []; this.count = 0;
            this.port.postMessage(all, [all.buffer]);
        }
        return true;
    }
});`;

/** 麦克风：每 20 毫秒交一次 320 个采样。松开后留半分钟再关，接着说不用等。 */
function createMic(audio, onPcm) {
    const KEEP_MS = 30000, FRAME = 320;
    let wanted = false, state = 0, live = null, closing = 0, opening = false;
    const possible = Boolean(globalThis.isSecureContext && navigator.mediaDevices?.getUserMedia && globalThis.AudioWorkletNode);
    const close = () => {
        live?.stream.getTracks().forEach(track => track.stop());
        live?.node.disconnect();
        live?.source.disconnect();
        live = null;
        if (navigator.audioSession) try { navigator.audioSession.type = 'playback'; } catch { /* 旧系统 */ }
    };
    const open = async () => {
        opening = true;
        state = 0;
        try {
            if (navigator.audioSession) try { navigator.audioSession.type = 'play-and-record'; } catch { /* 旧系统 */ }
            const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
            const context = audio.ready();
            await audio.unlock();
            if (!context.cardMic) context.cardMic = context.audioWorklet.addModule(URL.createObjectURL(new Blob([MIC_WORKLET], { type: 'text/javascript' })));
            await context.cardMic;
            const source = context.createMediaStreamSource(stream), node = new AudioWorkletNode(context, 'card-mic', { numberOfOutputs: 0 });
            // 先滤掉 7 kHz 以上的，降到 16 kHz 才不会有杂音
            const low = context.createBiquadFilter();
            low.type = 'lowpass';
            low.frequency.value = 7000;
            const resample = createResampler(context.sampleRate, 16000);
            let held = new Int16Array(0);
            node.port.onmessage = ({ data }) => {
                if (!wanted) return;
                const samples = resample(data), all = new Int16Array(held.length + samples.length);
                all.set(held);
                for (let i = 0; i < samples.length; i++) all[held.length + i] = Math.max(-1, Math.min(1, samples[i])) * 32767;
                let at = 0;
                for (; at + FRAME <= all.length; at += FRAME) onPcm(all.subarray(at, at + FRAME));
                held = all.slice(at);
            };
            source.connect(low).connect(node);
            live = { stream, source, node };
            stream.getTracks().forEach(track => { track.onended = () => { if (live?.stream === stream) { close(); if (wanted) open(); } }; });
            state = 1;
        } catch (error) {
            state = error.name === 'NotAllowedError' || error.name === 'SecurityError' ? -2 : -1;
            close();
        }
        opening = false;
        if (!wanted && live) closing = setTimeout(close, KEEP_MS);
    };
    return {
        possible,
        set(on) {
            wanted = on && possible;
            clearTimeout(closing);
            if (wanted && !live && !opening) open();
            if (!on && live) closing = setTimeout(close, KEEP_MS);
        },
        state: () => !possible ? -1 : live ? 1 : state === 1 ? 0 : state,
        close() { wanted = false; clearTimeout(closing); close(); }
    };
}

const storage = {
    get(key) { try { return localStorage.getItem(`card:${key}`); } catch { return null; } },
    set(key, value) { try { if (value === null) localStorage.removeItem(`card:${key}`); else localStorage.setItem(`card:${key}`, value); } catch { /* 无痕模式放不下：这次开着时有效 */ } }
};

/**
 * 打开一张网页上的卡片。
 * request(path, options)：带着登录去访问 DragonClaw，返回 fetch 的 Response；screen：画在哪里，见 draw.js；
 * onBacklight(percent)、onLog(text)、onProgress(0..1)、onRestart()；onNoMic()：要用麦克风但用不了；onQuiet()：要出声但音量是 0。
 */
export async function createEngine({ request, screen, onBacklight = () => {}, onLog = () => {}, onProgress = () => {}, onRestart = () => {}, onCrash = () => {}, onNoMic = () => {}, onQuiet = () => {}, store = storage }) {
    const manifest = await request('/api/device/sim').then(async response => {
        if (!response.ok) throw Object.assign(new Error((await response.json().catch(() => ({}))).error || '取不到网页版卡片'), { status: response.status });
        return response.json();
    });
    const file = async (info, progress) => {
        const response = await request(`/api/device/sim/${info.sha256}`);
        if (!response.ok) throw new Error('下载没有完成');
        if (!progress || !response.body) return response.arrayBuffer();
        const all = new Uint8Array(info.size), reader = response.body.getReader();
        for (let at = 0; ;) {
            const { done, value } = await reader.read();
            if (done) break;
            all.set(value, at);
            at += value.length;
            progress(at / info.size);
        }
        return all.buffer;
    };

    class Restart extends Error {}
    const encoder = new TextEncoder(), decoder = new TextDecoder();
    const nv = new Map(), modules = new Map();
    const draw = screen.drawing;
    let bookPage = null;                          // 最近一次要的书页，补清楚的图时照着要
    let memory, core, closed = false, turn = null, load = 0, catalogSha = '', deskChanged = () => {}, hidden = 0, frame = 0;
    const bytes = (at, length) => new Uint8Array(memory.buffer, at, length);
    const text = at => { const all = new Uint8Array(memory.buffer); return decoder.decode(all.subarray(at, all.indexOf(0, at))); };
    const put = data => { const at = core.sim_alloc(data.length || 1); bytes(at, data.length).set(data); return at; };
    const withText = (value, run) => { const at = put(encoder.encode(value + '\0')); try { return run(at); } finally { core.sim_free(at); } };
    /** 进固件的每个入口都从这里走：重启和出错在这里接住。 */
    const enter = run => {
        if (closed) return undefined;
        try { return run(); } catch (error) {
            close();
            if (error instanceof Restart) onRestart();
            else { console.error('[card]', error.stack); onCrash(error); }
            return undefined;
        }
    };

    const audio = createAudio();
    const mic = createMic(audio, pcm => enter(() => { const at = core.sim_alloc(640); new Int16Array(memory.buffer, at, 320).set(pcm); core.sim_mic(at); core.sim_free(at); }));

    const loadModule = id => {
        if (!modules.has(id)) {
            const made = file(manifest.apps[id]).then(data => WebAssembly.compile(data));
            modules.set(id, made);
            made.catch(() => modules.delete(id));
        }
        return modules.get(id);
    };
    const cancelTurn = () => { turn?.controller.abort(); turn = null; };
    const TYPES = ['application/octet-stream', 'audio/x-ima-adpcm', 'text/plain'];

    async function runTurn(gen, path, options, mine) {
        const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
        try {
            const response = await request(path, { ...options, signal: mine.controller.signal });
            if (turn !== mine) return;
            enter(() => core.sim_turn_status(gen, response.status));
            const reader = response.body?.getReader();
            while (reader && turn === mine && !closed) {
                const { done, value } = await reader.read();
                if (done || turn !== mine) break;
                enter(() => { const at = put(value); core.sim_turn_data(gen, at, value.length); core.sim_free(at); });
                while (turn === mine && !closed && !enter(() => core.sim_turn_room(gen))) await pause(60);   // 存够了：先不收，让网络等着
            }
        } catch (error) {
            if (turn === mine && error.name !== 'AbortError') enter(() => core.sim_turn_status(gen, 0));
        }
        if (turn === mine) { turn = null; enter(() => core.sim_turn_end(gen)); }
    }

    async function refreshCatalog() {
        try {
            const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
            const response = await request(`/api/device/apps?abi=1&desk=1&nonce=${nonce}`);
            if (!response.ok) return;
            const sha = (await response.text()).split('\n')[2];
            if (sha === catalogSha) return;
            const image = await request(`/api/device/apps/image?sha256=${sha}`);
            if (!image.ok) return;
            const data = new Uint8Array(await image.arrayBuffer());
            if (enter(() => core.sim_catalog(put(data), data.length))) { catalogSha = sha; deskChanged(); }
        } catch { /* 下次再取 */ }
    }

    const env = {
        js_now: () => performance.now(),
        js_epoch: () => Date.now() / 1000,
        js_random: () => crypto.getRandomValues(new Uint32Array(1))[0] | 0,
        js_log: (at, length) => onLog(decoder.decode(bytes(at, length).slice())),
        js_backlight: percent => onBacklight(percent),
        js_restart: () => { throw new Restart(); },
        js_nv_get(key, out, room) {
            const name = text(key), saved = nv.has(name) ? nv.get(name) : store.get(name);
            if (saved === null) return -1;
            const data = Uint8Array.from(atob(saved), char => char.charCodeAt(0));
            if (room > 0) bytes(out, Math.min(room, data.length)).set(data.subarray(0, room));
            return data.length;
        },
        js_nv_set(key, at, length) {
            const value = length < 0 ? null : btoa(String.fromCharCode(...bytes(at, length)));
            nv.set(text(key), value);
            store.set(text(key), value);
        },
        js_fetch(slot, at) {
            const path = text(at), book = path.startsWith('/api/device/library/page?');
            if (book) bookPage = path;
            request(book ? `${path}&sharp=1` : path, { signal: AbortSignal.timeout(20000) }).then(async response => {
                let data = new Uint8Array(await response.arrayBuffer());
                const plain = Number(response.headers.get('X-Page-Length'));       // 后面接着的是同一页的清楚版
                if (book && response.ok && plain && plain < data.length) {
                    screen.sharpPage(fnv(data.subarray(data.indexOf(10) + 1, plain)), data.slice(plain)).catch(() => {});
                    data = data.subarray(0, plain);
                }
                enter(() => core.sim_http_done(slot, response.status, put(data), data.length));
            }).catch(() => enter(() => core.sim_http_done(slot, 0, 0, 0)));
        },
        js_catalog: () => { refreshCatalog(); },
        js_app_load(at) {
            const id = text(at), mine = ++load;
            if (!manifest.apps[id]) { setTimeout(() => enter(() => withText(id, name => core.sim_app_failed(name, 1)))); return; }
            loadModule(id).then(module => enter(() => {
                if (mine !== load) return;
                bytes(APP_FROM, APP_TO - APP_FROM).fill(0);
                const table = core.__indirect_function_table;
                const app = new WebAssembly.Instance(module, { env: { memory, __indirect_function_table: table } });
                table.set(APP_SLOT, app.exports[`app_${id}`]);
                withText(id, name => core.sim_app_ready(name, APP_SLOT));
            }), () => enter(() => { if (mine === load) withText(id, name => core.sim_app_failed(name, 0)); }));
        },
        js_app_drop: () => {},
        js_turn(gen, at, body, length, type, fresh) {
            cancelTurn();
            const mine = turn = { controller: new AbortController() };
            const options = body ? { method: 'POST', body: bytes(body, length).slice(), headers: { 'Content-Type': TYPES[type], ...(fresh ? { 'X-Device-New-Session': '1' } : {}) } } : {};
            runTurn(gen >>> 0, text(at), options, mine);
        },
        js_turn_cancel: cancelTurn,
        js_post(at, body, length) {
            request(text(at), { method: 'POST', body: bytes(body, length).slice(), headers: { 'Content-Type': TYPES[1] } })
                .then(async response => [response.status, await response.text()], () => [0, ''])
                .then(([status, reply]) => enter(() => withText(reply.slice(0, 200), pointer => core.sim_post_done(status, pointer))));
        },
        js_audio_start: (rate, prebuffer) => { audio.start(rate, prebuffer); if (!audio.level()) onQuiet(); },
        js_audio_push: (at, count) => audio.push(new Int16Array(memory.buffer, at, count)),
        js_audio_end: () => audio.end(),
        js_audio_stop: () => audio.stop(),
        js_audio_state: at => new Float64Array(memory.buffer, at, 3).set(audio.state()),
        js_note: (at, count) => audio.note(new Int16Array(memory.buffer, at, count)),
        js_volume: percent => audio.volume(percent),
        js_mic: on => { mic.set(Boolean(on)); if (on && !mic.possible) onNoMic(); },
        js_mic_state: () => mic.state(),
        // 画：编号和颜色是无符号的
        js_shift: draw.shift, js_clip: draw.clip, js_fill: draw.fill, js_shade: draw.shade, js_border: draw.border, js_arc: draw.arc, js_line: draw.line, js_triangle: draw.triangle,
        js_text: (at, length, font, x, base, width, rgb, opa) => draw.text(decoder.decode(bytes(at, length)), font, x, base, width, rgb, opa),
        js_image: (key, format, at, stride, w, h, x, y, zoom, rgb, opa) => draw.image(key >>> 0, format, () => bytes(at, stride * h * 2 + 1024), stride, w, h, x, y, zoom, rgb, opa),
        js_page: (key, start, bits, inks) => draw.page(key >>> 0, start, () => bytes(bits, 19200), new Uint16Array(memory.buffer, inks, 4)),
        js_glow: at => draw.glow(new Uint8ClampedArray(memory.buffer, at, 240 * 320 * 4).slice()),
        js_tv: (flags, at, length, soc, net, how, volume) => draw.tv(flags, decoder.decode(bytes(at, length)), soc, net, how, volume),
        js_tv_decode: (ms, at, length) => draw.tvDecode(ms >>> 0, bytes(at, length).slice()),
        js_tv_show: ms => draw.tvShow(ms >>> 0)
    };

    const { instance } = await WebAssembly.instantiate(await file(manifest.core, onProgress), { env });
    core = instance.exports;
    memory = core.memory;

    const online = () => enter(() => core.sim_net(navigator.onLine === false ? 0 : 1));
    let before = performance.now();
    const step = () => {
        const now = performance.now(), times = Math.min(3, Math.max(1, Math.round((now - before) / 10)));
        before = now;
        for (let i = 0; i < times && !closed; i++) enter(() => core.sim_step());
        if (!closed) screen.present();
    };
    const visible = () => typeof document === 'undefined' || !document.hidden;
    const loop = () => { frame = 0; if (closed) return; step(); if (visible()) frame = requestAnimationFrame(loop); };
    const wake = () => { if (visible() && !frame && !closed) frame = requestAnimationFrame(loop); };
    function close() {
        closed = true;
        cancelTurn();
        clearInterval(hidden);
        audio.close();
        mic.close();
        globalThis.removeEventListener?.('online', online);
        globalThis.removeEventListener?.('offline', online);
        globalThis.document?.removeEventListener('visibilitychange', wake);
    }

    screen.onRedraw(() => { if (core) enter(() => core.sim_redraw()); });
    // 念着书翻过去的那一页没有带清楚的图：单独要一次
    const asked = new Set();
    screen.onMissingPage((key, at) => {
        if (!bookPage || asked.has(key)) return;
        asked.add(key);
        const query = new URLSearchParams(bookPage.split('?')[1]);
        for (const name of ['jump', 'now']) query.delete(name);
        query.set('at', at);
        request(`/api/device/library/page?${query}&sharp=only`).then(async response => { if (response.ok) await screen.sharpPage(key, await response.arrayBuffer()); }).catch(() => asked.delete(key));
    });
    enter(() => core.sim_boot());
    if (manifest.art) file(manifest.art).then(data => screen.load(JSON.parse(decoder.decode(data)))).then(() => deskChanged?.()).catch(error => console.warn('[card]', error));
    online();
    globalThis.addEventListener?.('online', online);
    globalThis.addEventListener?.('offline', online);
    if (typeof requestAnimationFrame === 'function') {
        globalThis.document?.addEventListener('visibilitychange', wake);
        hidden = setInterval(() => { if (!visible()) step(); }, 100);   // 切到后台时声音接着放
        wake();
    }
    // 空闲时把应用都取好（一共不到 100 KB），点开就能用
    const prefetch = async () => {
        for (const id of Object.keys(manifest.apps)) {
            if (closed) return;
            await loadModule(id).then(() => enter(() => withText(id, name => core.sim_app_have(name))), () => {});
        }
    };

    return {
        version: manifest.version,
        micPossible: mic.possible,
        step, prefetch,
        /** 服务器上换了新的程序没有。 */
        async outdated() {
            const response = await request('/api/device/sim').catch(() => null);
            return Boolean(response?.ok && (await response.json()).core.sha256 !== manifest.core.sha256);
        },
        unlock: () => audio.unlock(),
        soundLocked: () => audio.locked(),
        key: (button, down) => enter(() => core.sim_key(button, down ? 1 : 0)),
        tap: (x, y) => enter(() => core.sim_tap(x, y)),
        /** 手指按下或移动：返回 true = 这里跟着手指走（游戏、调音量），放开时要 drop。 */
        drag: (x, y) => Boolean(enter(() => core.sim_drag(x, y))),
        drop: () => enter(() => core.sim_drop()),
        /** 一按下就要算数的地方是哪个键；-1 = 等抬起再看是点还是滑。 */
        zone: (x, y) => enter(() => core.sim_zone(x, y)) ?? -1,
        hold: (x, y) => Boolean(enter(() => core.sim_hold(x, y))),
        swipe: direction => enter(() => core.sim_swipe(direction)),
        /** 主界面旁边那一页（1 下一页，-1 上一页）马上画出来，0 = 变回来；没有那一页时返回 false。 */
        peek: direction => Boolean(enter(() => core.sim_peek(direction))),
        /** 清单滚到了哪里：{ at, max }，单位是卡片屏幕上的点；这里不是清单时是 null。 */
        get scroll() { const max = enter(() => core.sim_scroll_max()) ?? -1; return max < 0 ? null : { at: core.sim_scroll_at(), max }; },
        /** settled = 停下了。可以拉过头，也可以带小数。 */
        scrollTo: (at, settled) => enter(() => core.sim_scroll_to(at, settled ? 1 : 0)),
        home: () => enter(() => core.sim_home()),
        open: id => Boolean(enter(() => withText(id, at => core.sim_open(at)))),
        ask: question => enter(() => withText(question, at => core.sim_ask(at))),
        talk: down => enter(() => core.sim_talk(down ? 1 : 0)),
        get volume() { return enter(() => core.sim_volume_now()) ?? 0; },
        set volume(percent) { enter(() => core.sim_volume(percent)); },
        /** 现在在哪里 */
        get view() { const v = enter(() => core.sim_view()) ?? 0; return { id: v & 255, home: Boolean(v & 256), tv: Boolean(v & 512), busy: Boolean(v & 1024), touch: Boolean(v & 2048), arrows: Boolean(v & 4096) }; },
        battery: (percent, charging = false) => enter(() => core.sim_battery(percent, charging ? 1 : 0)),
        tilt: (x, y, z) => enter(() => core.sim_tilt(x, y, z)),
        /** 桌面上的图标，按顺序：编号、名字、颜色和 28×28 的图案（每点一个透明度；对话没有图案）。 */
        desk() {
            const list = [], at = core.sim_alloc(16);
            for (let i = 0; enter(() => core.sim_desk(i, at)); i++) {
                const [id, name, color, glyph] = new Uint32Array(memory.buffer, at, 4);
                list.push({ id: text(id), name: text(name), color: `#${color.toString(16).padStart(6, '0')}`, glyph: glyph ? bytes(glyph, 784).slice() : null });
            }
            core.sim_free(at);
            return list;
        },
        onDesk(listener) { deskChanged = listener; listener(); },
        close
    };
}
