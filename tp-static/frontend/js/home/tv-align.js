// 电视小窗和卡片的声音对齐。两边各收各的直播，差几秒到几十秒，也没有共同的时间。
// 办法：把浏览器收到的一小段声音交给服务器，它和发给卡片的声音比响度的起伏，找到同一段（backend/models/device-tv-ear.js），
// 就知道该跳到哪里。差得多就跳过去，差一点就稍微放快放慢。
// 不在浏览器里解码：桌面版的 Electron 28 在 macOS 27 上一用网页音频接口就崩。
(function (root) {
    'use strict';
    const KEEP_S = 90, SPAN_S = 20, MOST = 4 * 1024 * 1024, LOOK = [0, -16, 12], AGAIN_MS = 60 * 1000;
    const FAR_S = 0.35, CALM_S = 1.2, NEAR_S = 0.04, EASE = 0.05, EASE_FAR = 0.08;   // 已经对齐过的，差到 CALM_S 才跳：跳一下画面会顿

    // —— 浏览器收到的每一小段 MP4 ——
    const INSIDE = new Set(['moov', 'trak', 'mdia', 'moof', 'traf']);
    /** 声音那一轨的编号和时间单位（来自开头），或者每一轨从什么时候开始（来自每一小段）。 */
    function boxes(data, visit, from = 0, to = data.length) {
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        for (let at = from; at + 8 <= to;) {
            const size = view.getUint32(at) || to - at, type = String.fromCharCode(...data.subarray(at + 4, at + 8));
            if (size < 8 || at + size > to) return;
            visit(type, at + 8, view);
            if (INSIDE.has(type)) boxes(data, visit, at + 8, at + size);
            at += size;
        }
    }
    function trackOf(init) {
        let id = 0, scale = 0, found = null;
        boxes(init, (type, at, view) => {
            if (type === 'tkhd') id = view.getUint32(at + (view.getUint8(at) ? 20 : 12));
            if (type === 'mdhd') scale = view.getUint32(at + (view.getUint8(at) ? 20 : 12));
            if (type === 'hdlr' && view.getUint32(at + 8) === 0x736F756E) found = { id, scale };   // soun
        });
        return found;
    }
    function startOf(data, track) {
        let id = 0, start = null;
        boxes(data, (type, at, view) => {
            if (type === 'tfhd') id = view.getUint32(at + 4);
            if (type === 'tfdt' && id === track.id && start === null) start = (view.getUint8(at) ? view.getUint32(at + 4) * 2 ** 32 + view.getUint32(at + 8) : view.getUint32(at + 4)) / track.scale;
        });
        return start;
    }

    /** 收着 hls.js 交给浏览器的声音。返回 near(秒)：那一刻前后十来秒的，{ start, body }。 */
    function createEar(Hls, hls) {
        const inits = {};
        let pieces = [];
        hls.on(Hls.Events.BUFFER_APPENDING, (_event, { type, data }) => {
            if (type === 'video' || !data?.length) return;
            const track = trackOf(data);
            if (track) { inits[type] = { data: data.slice(), track }; return; }
            const init = inits[type], start = init ? startOf(data, init.track) : null;
            if (start === null) return;
            pieces = pieces.filter(item => item.init === init && Math.abs(item.start - start) > 0.01 && Math.abs(item.start - start) < KEEP_S);
            pieces.push({ init, start, data: data.slice() });
            pieces.sort((a, b) => a.start - b.start);
        });
        return time => {
            const some = [];
            let size = 0;
            for (let n = pieces.findLastIndex(item => item.start <= time - SPAN_S / 2); n < pieces.length; n++) {
                const item = pieces[n];
                if (!item) continue;
                size += item.data.length;
                if (size > MOST || (some.length && item.start > time + SPAN_S / 2)) break;
                some.push(item);
            }
            return some.length ? { start: some[0].start, body: new Blob([some[0].init.data, ...some.map(item => item.data)]) } : null;
        };
    }

    /**
     * 让 video 跟着卡片的声音。ask() 取 { at, run }；compare(声音) 取 { from, run }：这段声音的开头是卡片的第几毫秒。
     * nudge() 是手动调的秒数，正的 = 网页晚一点。
     * tell(状态)：'' 没在对、finding 正在找、ok 对齐了、far 电视台给网页的比卡片已经放到的还晚，跟不上。
     */
    function create({ Hls, hls, video, ask, compare, nudge, tell }) {
        const near = createEar(Hls, hls);
        let timer = 0, slow = 0, over = false, state = '', turn = 0, tries = 0, found = null, back = '';
        const now = value => { if (value !== state) tell(state = value); };
        const plain = () => { clearTimeout(slow); if (video.playbackRate !== 1) video.playbackRate = 1; };
        async function find(run) {
            const some = near(video.currentTime + LOOK[tries++ % LOOK.length]), got = some && await compare(some.body);
            if (got?.run === run && Number.isFinite(got.from)) { found = { run, zero: some.start - got.from / 1000, at: performance.now() }; tries = 0; }
        }
        async function once() {
            let sent = performance.now(), card = await ask();
            if (over) return 0;
            if (!card) { found = null; plain(); now(''); return 2000; }
            if (video.paused) return 1500;
            if (found?.run !== card.run || performance.now() - found.at > AGAIN_MS) {      // 换了台、断过，或者隔了一阵：重新比一次
                if (found?.run !== card.run) { found = null; now('finding'); }
                await find(card.run);
                if (!found && tries % LOOK.length) return 500;
                if (!found) {
                    // 都不像：多半是网页超前，手里没有卡片那里的。往回退一次
                    const first = hls.levels?.[hls.currentLevel]?.details?.fragments?.[0]?.start;
                    if (back !== card.run && first < video.currentTime - 5) { back = card.run; video.currentTime = Math.max(first + 0.1, video.currentTime - 12); return 1200; }
                    return 2500;
                }
                found.at = performance.now();
                sent = performance.now(); card = await ask();
                if (over || card?.run !== found.run) return 500;
            }
            const half = (performance.now() - sent) / 2, target = found.zero + (card.at + half) / 1000 - nudge(), off = target - video.currentTime;
            plain();
            if (Math.abs(off) < NEAR_S) { now('ok'); return 5000; }
            if (Math.abs(off) < (state === 'ok' ? CALM_S : FAR_S)) {
                const ease = Math.abs(off) < FAR_S ? EASE : EASE_FAR, last = Math.min(5000, Math.abs(off) / ease * 1000);   // 每 5 秒重新看一次差多少
                video.playbackRate = 1 + Math.sign(off) * ease;
                slow = setTimeout(plain, last);
                now('ok');
                return last + (last < 5000 ? 1500 : 0);
            }
            const ready = [...Array(video.buffered.length).keys()].some(i => video.buffered.start(i) <= target && video.buffered.end(i) > target + 0.5);
            if (!ready && off > 0) {                                             // 网页还没收到那里，跳过去只会卡住
                const edge = hls.levels?.[hls.currentLevel]?.details?.edge;
                if (edge && target < edge - 0.5) { now('finding'); return 800; }  // 电视台已经有了，正在下载
                now('far'); return 4000;
            }
            video.currentTime = target;
            now('finding');
            return 1500;
        }
        async function loop() {
            const mine = ++turn;
            let wait = 3000;
            try { wait = await once(); } catch (_) { /* 下次再对 */ }
            if (!over && mine === turn) timer = setTimeout(loop, wait);
        }
        timer = setTimeout(loop, 1500);
        return { again() { clearTimeout(timer); if (!over) loop(); }, stop() { over = true; clearTimeout(timer); plain(); } };
    }

    const all = { create, trackOf, startOf };
    if (typeof module === 'object' && module.exports) module.exports = all; else root.TvAlign = all;
})(typeof window === 'undefined' ? globalThis : window);
