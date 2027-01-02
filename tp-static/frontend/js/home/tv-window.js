// 侧栏的电视和广播共用右下角播放器。电视可以遥控卡片，广播可以跟随卡片正在听的频道。
(function () {
    'use strict';
    const L = (zh, en) => (/^en/.test(window.ToolsI18n?.getLanguage?.() || localStorage.getItem('tools_lang') || '') ? en : zh);
    const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const svg = body => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
    const ICON = {
        tv: svg('<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M8 2.5 12 6l4-3.5"/>'),
        radio: svg('<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="m5 7 13-4M6 11h12m-2 4h2m-2 2h2"/><circle cx="9" cy="15.5" r="2"/>'),
        play: svg('<path d="m9 5 11 7-11 7z"/>'),
        pause: svg('<path d="M9 5v14m6-14v14"/>'),
        sync: svg('<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3A4.5 4.5 0 0 0 11 19.4l1-1"/>'),
        remote: svg('<rect x="7" y="2.5" width="10" height="19" rx="3"/><circle cx="12" cy="8" r="2"/><path d="M10.5 14h.01M13.5 14h.01M10.5 17.5h.01M13.5 17.5h.01"/>'),
        size: svg('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M12.5 12.5H18V16h-5.5z"/>'),
        words: svg('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M6.5 11.5h4m2.5 0h4.5M6.5 15h7m2.5 0h1.5"/>'),
        notes: svg('<path d="M12 3.5 13.9 9l5.6 2-5.6 2L12 18.5 10.1 13l-5.6-2 5.6-2zM19 16.5v4m-2-2h4"/>'),
        pin: svg('<rect x="3" y="8" width="14" height="12" rx="2.5"/><path d="M14 3.5h6.5V10M20 4l-8 8"/>'), unpin: svg('<rect x="3" y="8" width="14" height="12" rx="2.5"/><path d="M20.5 3.5 11 13M11 7.5V13h5.5"/>'),
        close: svg('<path d="M6 6l12 12M18 6 6 18"/>'), up: svg('<path d="m6 15 6-6 6 6"/>'), down: svg('<path d="m6 9 6 6 6-6"/>'),
        list: svg('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'),
        full: svg('<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>'),
        unfull: svg('<path d="M9 4v4a1 1 0 0 1-1 1H4M20 9h-4a1 1 0 0 1-1-1V4M15 20v-4a1 1 0 0 1 1-1h4M4 15h4a1 1 0 0 1 1 1v4"/>'),
        sound: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>'), mute: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>'),
        less: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 12h5"/>'), more: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 12h5M18.5 9.5v5"/>')
    };
    const WIDTHS = [320, 480, 720], MIN = 240, EDGE = 12;
    const STATE_MS = 1500, CHECK_MS = 60 * 1000, NONE_MS = 10 * 60 * 1000, AWAKE_MS = 2600, TUNE_MS = 350, STORE_S = 12, STORE_MOST_MS = 5000;
    const read = (store, key) => { try { return JSON.parse(store.getItem(key)); } catch (_) { return null; } };
    const write = (store, key, value) => { try { store.setItem(key, JSON.stringify(value)); } catch (_) { /* 存不了就只管这一次 */ } };
    const token = () => localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
    const library = () => (window.Hls ? Promise.resolve(window.Hls) : (library.work ||= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = './tp-static/frontend/js/vendor/hls.min.js'; script.onload = () => resolve(window.Hls);
        script.onerror = () => { library.work = null; reject(new Error('hls')); };
        document.head.append(script);
    })));
    // 只有电脑上的 Chrome、Edge 能把整个小窗置顶；桌面程序里有这个名字但开不出来
    const desk = typeof window.DragonWindow?.float === 'function' ? window.DragonWindow : null;                    // 桌面程序：自己的无边框小窗
    const canPin = Boolean(desk) || ('documentPictureInPicture' in window && !/Electron/.test(navigator.userAgent));
    let activeWindow = null;

    function install(radio) {
        const KEY = radio ? 'dragon_radio_window_v1' : 'dragon_tv_window_v1', OPEN_KEY = radio ? 'dragon_radio_open' : 'dragon_tv_open';
        const endpoint = radio ? '/api/device-tv/radio' : '/api/device-tv';
        const label = () => radio ? L('广播', 'Radio') : L('电视', 'TV');
        const prefs = { x: 1, y: 1, width: radio ? 320 : 380, channel: '', sync: !radio, words: false, lang: '', pin: false, pinWidth: 0, pinOff: false, nudge: 0, volume: 0.8, muted: false, ...(read(localStorage, KEY) || {}) };
        const keep = () => write(localStorage, KEY, prefs);

        let cards = [], channels = [], entry, entryTimer = 0, win = null;

        async function api(path = '', body) {
            const response = await fetch(endpoint + path, {
                method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(10000),
                headers: { ...(token() ? { Authorization: 'Bearer ' + token() } : {}), ...(body ? { 'Content-Type': body instanceof Blob ? 'application/octet-stream' : 'application/json' } : {}) }, ...(body ? { body: body instanceof Blob ? body : JSON.stringify(body) } : {})
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || L('电脑没有回应', 'No response from the server'));
            return data;
        }
        const nameOf = id => channels.find(item => item.id === id)?.name || '';

        // ---------- 侧栏入口 ----------
        function drawEntry() {
            const ready = cards.length && channels.length, nav = document.querySelector('#homeSidebar .v2-nav');
            if (!ready || !nav) { if (entry) entry.hidden = true; return; }
            if (!entry) {
                entry = document.createElement('button');
                entry.type = 'button'; entry.id = radio ? 'homeRadioEntry' : 'homeTvEntry'; entry.className = 'v2-nav-item home-tv-entry';
                entry.innerHTML = `<span class="v2-ico">${ICON[radio ? 'radio' : 'tv']}</span><span></span><span class="home-tv-now"></span>`;
                entry.addEventListener('click', () => { if (win) return win.close(); open(); if (prefs.pin) win.pin(); });   // 上次是浮在屏幕上的，点开就直接浮出去
            }
            const gate = document.getElementById('homeGateEntry'), tvEntry = radio && document.getElementById('homeTvEntry');
            const after = tvEntry || (gate?.previousElementSibling === nav ? gate : nav);
            if (entry.previousElementSibling !== after) after.after(entry);
            const now = nameOf(cards.find(card => card.watching)?.watching);
            entry.children[1].textContent = label();
            entry.lastElementChild.textContent = now;
            entry.title = radio ? (now ? L(`卡片正在听「${now}」`, `The card is listening to ${now}`) : L('在右下角听广播', 'Listen to radio in the corner'))
                : (now ? L(`卡片正在看「${now}」`, `The card is watching ${now}`) : L('在右下角看电视', 'Watch TV in the corner'));
            entry.setAttribute('aria-pressed', String(Boolean(win)));
            entry.hidden = false;
        }
        async function check() {
            clearTimeout(entryTimer);
            if (!document.hidden && !win) {
                try { ({ cards = [], channels = [] } = await api()); drawEntry(); } catch (_) { /* 过会儿再问 */ }
            }
            entryTimer = setTimeout(check, radio || cards.length ? CHECK_MS : NONE_MS);
        }

        // ---------- 小窗 ----------
        function open({ quiet = false, paused = false } = {}) {
            activeWindow?.close({ focus: false });
            const root = document.createElement('section');
            root.className = radio ? 'tv-win radio-win is-awake' : 'tv-win is-awake'; root.tabIndex = -1; root.setAttribute('role', 'region'); root.setAttribute('aria-label', label());
            const button = (act, icon, text, more = '') => `<button type="button" class="tv-ico" data-act="${act}" title="${esc(text)}" aria-label="${esc(text)}" ${more}>${ICON[icon]}</button>`;
            root.innerHTML = `${radio ? '<audio></audio><canvas class="radio-face" aria-hidden="true"></canvas><div class="radio-words" hidden></div><button type="button" class="rw-key" data-act="cost" hidden></button>' : '<video playsinline webkit-playsinline></video><div class="tv-words" hidden></div>'}
                <div class="tv-mid" hidden><span class="tv-spin"></span><span data-say role="status"></span><button type="button" data-act="retry" hidden></button></div>
                <div class="tv-top"><div class="tv-title"><b aria-live="polite"></b><i hidden></i></div>${button('sync', 'sync', '')}${radio ? '' : button('remote', 'remote', L('遥控卡片', 'Control the card'))}${canPin ? button('pin', 'pin', '') : ''}${button('size', 'size', L('换个大小', 'Change size'))}${button('close', 'close', L('关闭', 'Close'))}</div>
                <div class="tv-foot">${radio ? button('play', 'play', L('播放', 'Play')) : ''}${button('mute', 'sound', L('静音', 'Mute'))}<input class="tv-vol" type="range" min="0" max="100" aria-label="${esc(L('音量', 'Volume'))}"><span class="tv-gap"></span>${radio ? button('notes', 'notes', L('摘要和全文', 'Summary and transcript'), 'hidden') + button('words', 'words', '') : button('notes', 'notes', '')}${button('prev', 'up', L('上一个台', 'Previous channel'))}${button('next', 'down', L('下一个台', 'Next channel'))}${button('list', 'list', L('频道', 'Channels'))}${radio ? '' : button('full', 'full', L('全屏', 'Full screen'))}</div>
                <div class="tv-panel" data-panel="list" hidden><header>${esc(L('频道', 'Channels'))}${button('back', 'close', L('收起', 'Hide'))}</header><div class="tv-list"></div></div>
                <div class="tv-panel" data-panel="remote" hidden><header>${esc(L('遥控卡片', 'Control the card'))}${button('back', 'close', L('收起', 'Hide'))}</header><div class="tv-remote"></div></div>
                <div class="tv-panel" data-panel="cost" hidden><header>${esc(L('字幕花费', 'Caption cost'))}${button('back', 'close', L('收起', 'Hide'))}</header><div class="rw-box rw-cost"></div></div>
                <div class="tv-panel" data-panel="lang" hidden><header>${esc(L('翻译成', 'Translate into'))}${button('back', 'close', L('收起', 'Hide'))}</header><div class="tv-list"></div></div>
                <div class="tv-panel" data-panel="notes" hidden><header><span>${esc(radio ? L('摘要和全文', 'Summary and transcript') : L('AI 总结', 'AI summary'))}</span><button type="button" class="rw-off" data-act="lang"></button>${radio ? '' : `<button type="button" class="rw-off" data-act="cost"></button><button type="button" class="rw-off" data-act="words">${esc(L('关掉', 'Turn off'))}</button>`}${button('back', 'close', L('收起', 'Hide'))}</header><div class="rw-box"></div></div>
                ${['nw', 'ne', 'sw', 'se'].map(corner => `<span class="tv-grip" data-grip="${corner}"></span>`).join('')}`;
            const $ = selector => root.querySelector(selector), media = $(radio ? 'audio' : 'video'), act = name => $(`[data-act="${name}"]`);
            const controller = new AbortController(), on = (node, type, work, options = {}) => node.addEventListener(type, work, { signal: controller.signal, ...options });
            let hls = null, channel = '', turn = 0, tuneTimer = 0, stateTimer = 0, sleepTimer = 0, retryTimer = 0, sizeAt = null, closed = false;
            let picked = '', problem = '', asked = { id: '', until: 0 }, align = null, aligned = '', pausedByUser = paused, face = null, words = null, pip = null, pinning = false, stopCollect = () => {};

            // —— 位置和大小：记的是在可用范围里的比例，窗口变大变小都贴着原来的角 ——
            const full = () => document.fullscreenElement === root;
            /** 小窗现在待的窗口：平时是网页，置顶时是浏览器的置顶小窗。 */
            const view = () => pip || window, away = () => document.hidden && !pip;
            const limit = () => Math.max(MIN, Math.min(innerWidth - EDGE * 2, (innerHeight - EDGE * 2) * 16 / 9));
            const top = () => (document.documentElement.classList.contains('desktop-win') ? 44 : EDGE);
            const room = width => ({ x: Math.max(0, innerWidth - width - EDGE * 2), y: Math.max(0, innerHeight - width * 9 / 16 - top() - EDGE) });
            function put(glide = false) {
                if (pip) return;
                const width = Math.round(Math.max(MIN, Math.min(limit(), prefs.width))), free = room(width);
                root.classList.toggle('is-gliding', glide);
                Object.assign(root.style, { width: width + 'px', left: EDGE + Math.round(free.x * prefs.x) + 'px', top: top() + Math.round(free.y * prefs.y) + 'px' });
                root.classList.toggle('is-small', width < 330);
            }
            function remember(box) {
                const free = room(box.width), part = (value, all) => (all > 0 ? Math.max(0, Math.min(1, value / all)) : 1);
                Object.assign(prefs, { width: Math.round(box.width), x: part(box.left - EDGE, free.x), y: part(box.top - top(), free.y) });
            }
            const snap = value => (value < 0.06 ? 0 : value > 0.94 ? 1 : value);
            function drag(event, grip) {
                if (event.button || full()) return;
                if (pip) { if (desk) dragDesk(event); return; }
                const from = root.getBoundingClientRect(), x0 = event.clientX, y0 = event.clientY;
                let moved = false;
                const move = now => {
                    if (now.pointerId !== event.pointerId) return;
                    const dx = now.clientX - x0, dy = now.clientY - y0;
                    if (!moved && Math.hypot(dx, dy) < 5) return;
                    if (!moved) { moved = true; root.classList.add('is-moving'); root.classList.remove('is-gliding'); root.setPointerCapture(event.pointerId); }
                    let width = from.width, left = from.left + dx, up = from.top + dy;
                    if (grip) {
                        const west = grip[1] === 'w', north = grip[0] === 'n', wide = (west ? -dx : dx), tall = (north ? -dy : dy) * 16 / 9;
                        width = Math.max(MIN, Math.min(limit(), from.width + (Math.abs(wide) > Math.abs(tall) ? wide : tall)));
                        left = west ? from.right - width : from.left; up = north ? from.bottom - width * 9 / 16 : from.top;
                    }
                    left = Math.max(EDGE, Math.min(innerWidth - width - EDGE, left)); up = Math.max(top(), Math.min(innerHeight - width * 9 / 16 - EDGE, up));
                    Object.assign(root.style, { width: width + 'px', left: left + 'px', top: up + 'px' });
                    root.classList.toggle('is-small', width < 330);
                };
                const stop = now => {
                    if (now.pointerId !== event.pointerId) return;
                    for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) host.removeEventListener(type, work);
                    if (!moved) return;
                    root.classList.remove('is-moving');
                    remember(root.getBoundingClientRect());
                    prefs.x = snap(prefs.x); prefs.y = snap(prefs.y);
                    put(true); keep();
                    addEventListener('click', stopClick, { capture: true, once: true }); setTimeout(() => removeEventListener('click', stopClick, true), 0);
                };
                const host = view();
                for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) on(host, type, work);
            }
            const stopClick = event => event.stopPropagation();
            /** 桌面程序的小窗没有标题栏：按住空白处拖整个窗口。 */
            function dragDesk(event) {
                const host = pip, x0 = event.screenX, y0 = event.screenY;
                let moved = false;
                const move = now => {
                    if (now.pointerId !== event.pointerId) return;
                    if (!moved && Math.hypot(now.screenX - x0, now.screenY - y0) < 5) return;
                    if (!moved) { moved = true; root.classList.add('is-moving'); root.setPointerCapture(event.pointerId); }
                    desk.float('move');
                };
                const stop = now => {
                    if (now.pointerId !== event.pointerId) return;
                    for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) host.removeEventListener(type, work);
                    desk.float('end'); root.classList.remove('is-moving');
                    if (moved) { host.addEventListener('click', stopClick, { capture: true, once: true }); setTimeout(() => host.removeEventListener('click', stopClick, true), 0); }
                };
                desk.float('start');
                for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) on(host, type, work);
            }

            // —— 画面 ——
            function say(text, { spin = false, button: label = '' } = {}) {
                $('.tv-mid').hidden = !text && !spin;
                $('.tv-spin').hidden = !spin;
                $('[data-say]').textContent = text || '';
                act('retry').hidden = !label; act('retry').textContent = label;
                face?.update();
            }
            function unload() {
                clearTimeout(retryTimer);
                align?.stop(); align = null; aligned = '';
                hls?.destroy(); hls = null;
                media.onerror = null;
                stopCollect(); stopCollect = () => {};
                media.removeAttribute('src'); media.load();
                $('.tv-title i').hidden = true;
            }
            async function begin() {
                if (pausedByUser) { say(''); return; }
                const mine = turn;
                try { await media.play(); } catch (error) {
                    if (mine !== turn || closed) return;
                    if (error.name !== 'NotAllowedError') return;
                    if (radio) { say(''); return; }                           // 需要用户点击播放
                    media.muted = true;                                      // 刷新后自动接着放：浏览器不许直接出声
                    media.play().catch(() => {});
                    sound();
                }
            }
            // 直接传声音的电台（不是 m3u8）没有“比直播晚多少”可查，看浏览器存了几秒
            const stored = () => { const { buffered } = media; return buffered.length ? Math.max(0, buffered.end(buffered.length - 1) - media.currentTime) : 0; };
            const saving = () => radio && prefs.words && channels.find(item => item.id === channel)?.kind === 'n';
            if (radio) { const timer = setInterval(() => { if (!closed) media.playbackRate = !hls && !media.paused && saving() && stored() < STORE_S - 1 ? 0.96 : 1; else clearInterval(timer); }, 1000); }   // 存得不够就放慢一点点，听不出来，慢慢攒够
            /** 直接传声音的电台自己收、自己存：交给 <audio> 的话 Chrome 只肯存两秒多。浏览器不支持这种声音时返回 false。 */
            async function collect(url, mine) {
                if (!window.MediaSource) return false;
                const stop = new AbortController(), mse = new MediaSource(), gone = () => mine !== turn || closed;
                stopCollect = () => stop.abort();
                let answer;
                try { answer = await fetch(url, { credentials: 'same-origin', signal: stop.signal, headers: token() ? { Authorization: 'Bearer ' + token() } : {} }); } catch (_) { return false; }
                if (gone()) return true;
                const sort = (answer.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), type = { 'audio/mpeg': 'audio/mpeg', 'audio/mp3': 'audio/mpeg', 'audio/aac': 'audio/aac', 'audio/aacp': 'audio/aac', 'audio/x-aac': 'audio/aac' }[sort];
                if (!answer.ok || !answer.body || !type || !MediaSource.isTypeSupported(type)) { stop.abort(); return false; }
                media.src = URL.createObjectURL(mse);
                await new Promise(next => mse.addEventListener('sourceopen', next, { once: true }));
                URL.revokeObjectURL(media.src);
                if (gone()) return true;
                const store = mse.addSourceBuffer(type), reader = answer.body.getReader();
                store.mode = 'sequence';
                const settled = () => new Promise(next => (store.updating ? store.addEventListener('updateend', next, { once: true }) : next()));
                (async () => {
                    try {
                        for (;;) {
                            const { done, value } = await reader.read();
                            if (done || gone()) break;
                            await settled();
                            if (store.buffered.length && media.currentTime - store.buffered.start(0) > 60) { store.remove(0, media.currentTime - 20); await settled(); }
                            store.appendBuffer(value);
                            await settled();
                        }
                    } catch (_) { /* 断了和放完一样收尾 */ }
                    stop.abort();
                    if (!gone() && mse.readyState === 'open') { await settled(); try { mse.endOfStream(); } catch (_) { /* 已经关了 */ } }
                })();
                return true;
            }
            /** 依次试：浏览器直接连电视台、从本站转。 */
            async function load(id, tries = 0) {
                const mine = ++turn, item = channels.find(other => other.id === id);
                unload();
                if (!item) { say(L('没有这个频道了', 'This channel is gone')); return; }
                const proxy = `${endpoint}/live/${encodeURIComponent(id)}`;
                const ways = item.direct && (location.protocol === 'http:' || item.direct.startsWith('https:')) ? [item.direct, proxy] : [proxy];
                const url = ways[Math.min(tries, ways.length - 1)];
                say('', { spin: true });
                const fail = () => {
                    if (mine !== turn || closed) return;
                    if (tries < ways.length) { retryTimer = setTimeout(() => mine === turn && load(id, tries + 1), tries ? 1500 : 0); return; }
                    unload(); say(L('这个台现在没有信号', 'No signal on this channel'), { button: L('再试一次', 'Try again') });
                };
                if (radio && !item.hls) {
                    media.onerror = fail;
                    if (!await collect(url, mine)) { if (mine !== turn || closed) return; media.src = url; }
                    if (mine !== turn || closed) return;
                    // 开着字幕听新闻：先多存几秒再放，字幕才来得及整句、提前出来
                    for (const from = Date.now(); saving() && !media.error && stored() < STORE_S && Date.now() - from < STORE_MOST_MS;) { await new Promise(next => setTimeout(next, 100)); if (mine !== turn || closed) return; }
                    if (media.error) return;
                    await begin();
                    return;
                }
                let Hls;
                try { Hls = await library(); } catch (_) { Hls = null; }
                if (mine !== turn || closed) return;
                if (Hls?.isSupported()) {
                    let broken = 0;
                    hls = new Hls({ abrEwmaDefaultEstimate: 12e6, backBufferLength: 20, liveSyncDurationCount: 3, manifestLoadingTimeOut: 12000, manifestLoadingMaxRetry: 0, levelLoadingTimeOut: 12000, xhrSetup: (xhr, at) => { if (token() && new URL(at, location.href).origin === location.origin) xhr.setRequestHeader('Authorization', 'Bearer ' + token()); } });
                    hls.on(Hls.Events.MANIFEST_PARSED, begin);
                    hls.on(Hls.Events.ERROR, (_event, data) => {
                        if (!data.fatal || mine !== turn) return;
                        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && broken++ < 2) hls.recoverMediaError(); else fail();
                    });
                    if (!radio) align = window.TvAlign?.create({
                        Hls, hls, video: media, nudge: () => prefs.nudge, tell: value => { aligned = value; drawRemote(); },
                        ask: async () => {
                            const card = current();
                            if (!prefs.sync || away() || card?.watching !== id) return null;
                            const got = await api(`/${card.id}/sound?id=${encodeURIComponent(id)}`);
                            return got.run ? got : null;
                        },
                        compare: body => api(`/${current().id}/sound?id=${encodeURIComponent(id)}`, body)
                    });
                    hls.loadSource(url); hls.attachMedia(media);
                } else if (media.canPlayType('application/vnd.apple.mpegurl')) {
                    media.src = url; media.onerror = fail; begin();
                } else say(L('这个浏览器放不了直播', 'This browser cannot play live streams'));
            }
            on(media, 'playing', () => { say(''); if (radio) wake(); });
            on(media, 'waiting', () => { if (!pausedByUser && (!media.paused || hls)) say('', { spin: true }); });
            if (radio) {
                on(media, 'play', drawPlay);
                on(media, 'pause', drawPlay);
                on(media, 'ended', () => { drawPlay(); say(L('广播已中断', 'Radio stream ended'), { button: L('再试一次', 'Try again') }); });
            } else on(media, 'resize', () => { const high = Math.min(media.videoHeight, media.videoWidth), mark = $('.tv-title i'); mark.hidden = !high; mark.textContent = high + 'p'; });

            function show(id, wait = 0) {
                if (!id || id === channel) return;
                channel = prefs.channel = id; keep();
                $('.tv-title b').textContent = nameOf(id);
                face?.update(); words?.update(id);
                wake(); listed();
                clearTimeout(tuneTimer);
                if (pausedByUser) return;
                say('', { spin: true });
                tuneTimer = setTimeout(() => load(id), wait);                 // 连着换台时，停下来才真的去打开
            }
            /** 在小窗里选台：同步着、卡片又正在看，就让它也换。 */
            let sendTimer = 0;
            function choose(id, wait = 0) {
                if (radio) {
                    if (!id || id === channel) return;
                    prefs.sync = false; pausedByUser = false;
                    show(id, wait); drawSync();
                    return;
                }
                show(id, wait);
                const card = current();
                if (!prefs.sync || !card?.watching || !card.can) return;
                asked = { id, until: Date.now() + wait + 12000 };
                clearTimeout(sendTimer);
                sendTimer = setTimeout(() => tell({ what: 'tv', id }), wait);
            }
            const step = by => { const at = channels.findIndex(item => item.id === channel); choose(channels[(at + by + channels.length) % channels.length]?.id, TUNE_MS); };

            // —— 卡片 ——
            const current = () => cards.find(card => card.id === picked) || cards.find(card => card.watching) || cards.find(card => card.online) || cards[0];
            async function tell(body) {
                const card = current();
                if (!card) return;
                try { const { card: now } = await api('/' + card.id, body); problem = ''; cards = cards.map(item => (item.id === now.id ? now : item)); } catch (error) { problem = error.message; if (body.what === 'tv') asked = { id: '', until: 0 }; }
                drawRemote();
            }
            function follow() {
                const card = current();
                if (!prefs.sync || !card?.watching || card.watching === channel) { if (card?.watching === asked.id) asked = { id: '', until: 0 }; return; }
                if (Date.now() < asked.until) return;                         // 刚让它换台，还没换过去
                if (channels.some(item => item.id === card.watching)) show(card.watching);
                else api().then(data => { channels = data.channels || channels; listed(); if (nameOf(card.watching)) show(card.watching); }).catch(() => {});
            }
            async function look() {
                clearTimeout(stateTimer);
                if (!away()) {
                    try {
                        const state = await api('?state=1');
                        if (closed) return;
                        cards = state.cards;
                        if (radio && !cards.length) { close({ focus: false }); return; }
                        follow(); drawSync(); drawRemote(); drawEntry();
                    } catch (_) { /* 下次再问 */ }
                }
                if (!closed) stateTimer = setTimeout(look, STATE_MS);
            }
            function drawSync() {
                const node = act('sync'), card = current(), text = radio ? (prefs.sync ? L('跟随卡片电台：开', 'Follow the card’s station: on') : L('跟随卡片电台：关', 'Follow the card’s station: off'))
                    : !prefs.sync ? L('和卡片同步：关', 'Sync with the card: off')
                    : card?.watching ? L(`和「${card.name}」同步换台，点一下关闭`, `In sync with ${card.name}. Click to turn off`) : L('和卡片同步：开。卡片看电视时，两边一起换台', 'Sync is on: channels change together while the card is watching TV');
                node.classList.toggle('is-on', prefs.sync); node.setAttribute('aria-pressed', String(prefs.sync));
                node.title = text; node.setAttribute('aria-label', text);
            }
            let drawn = '';
            function drawRemote() {
                const box = $('.tv-remote'), card = current();
                if ($('[data-panel="remote"]').hidden || !card) return;
                const busy = card.pending ? L(`正在换到「${nameOf(card.pending)}」…`, `Switching to ${nameOf(card.pending)}…`) : '';
                const text = problem || (!card.online ? L('没开机，或者没连上网', 'Off or not connected') : !card.can ? L('更新到 1.30.0 后才能遥控', 'Update the card to 1.30.0 to control it')
                    : busy || (card.watching ? L(`正在看「${nameOf(card.watching) || '…'}」`, `Watching ${nameOf(card.watching) || '…'}`) : L('没在看电视', 'Not watching TV')));
                const off = !card.can || !card.online ? 'disabled' : '', idle = off || (card.watching ? '' : 'disabled');
                const key = (name, icon, label, more) => `<button type="button" data-key="${name}" title="${esc(label)}" aria-label="${esc(label)}" ${more}>${icon}</button>`;
                const html = `${cards.length > 1 ? `<select aria-label="${esc(L('哪张卡片', 'Which card'))}">${cards.map(item => `<option value="${esc(item.id)}" ${item.id === card.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select>` : ''}
                    <p class="${problem ? 'is-bad' : ''}" role="status">${esc(text)}</p>
                    <div class="tv-keys">${key('prev', ICON.up, L('卡片：上一个台', 'Card: previous channel'), idle)}${key('next', ICON.down, L('卡片：下一个台', 'Card: next channel'), idle)}${key('less', ICON.less, L('卡片：音量小一点', 'Card: volume down'), idle)}${key('more', ICON.more, L('卡片：音量大一点', 'Card: volume up'), idle)}
                    <button type="button" class="${card.watching ? 'is-half' : 'is-wide'}" data-key="here" ${off || (card.watching === channel ? 'disabled' : '')}>${esc(card.watching ? L('看这个台', 'Show this') : L('在卡片上看这个台', 'Watch this on the card'))}</button>${card.watching ? `<button type="button" class="is-half" data-key="off" ${idle}>${esc(L('关电视', 'Turn off'))}</button>` : ''}</div>
                    ${aligned ? `<div class="tv-align"><span>${esc({ ok: L('声音已对齐', 'Sound in sync'), finding: L('正在对齐声音…', 'Syncing sound…'), far: L('这个台网页收得慢，对不齐', 'This page receives the channel later than the card') }[aligned])}${prefs.nudge ? ` ${prefs.nudge > 0 ? '+' : '−'}${Math.abs(prefs.nudge).toFixed(1)}` : ''}</span><button type="button" data-key="early" title="${esc(L('网页的声音早 0.1 秒', 'This page 0.1 s earlier'))}">${esc(L('早一点', 'Earlier'))}</button><button type="button" data-key="late" title="${esc(L('网页的声音晚 0.1 秒', 'This page 0.1 s later'))}">${esc(L('晚一点', 'Later'))}</button></div>` : ''}`;
                if (html === drawn && box.firstChild) return;
                const focus = box.contains(box.ownerDocument.activeElement) && box.ownerDocument.activeElement.dataset.key;
                box.innerHTML = drawn = html;
                if (focus) box.querySelector(`[data-key="${focus}"]`)?.focus();
            }
            function press(name) {
                if (name === 'early' || name === 'late') {
                    prefs.nudge = Math.max(-3, Math.min(3, Math.round(prefs.nudge * 10 + (name === 'late' ? 1 : -1)) / 10));
                    keep(); drawRemote(); align?.again();
                    return;
                }
                const card = current(), order = channels, at = order.findIndex(item => item.id === (card.pending || card.watching));
                if (name === 'less' || name === 'more') return tell({ what: 'vol', by: name === 'more' ? 1 : -1 });
                if (name === 'off') return tell({ what: 'off' });
                return tell({ what: 'tv', id: name === 'here' ? channel : order[(at + (name === 'next' ? 1 : -1) + order.length) % order.length].id });
            }

            // —— 控件 ——
            function wake() {
                root.classList.add('is-awake');
                clearTimeout(sleepTimer);
                if (radio && media.paused) return;                            // 没在响时留着播放键，响了再收起
                sleepTimer = setTimeout(() => { if (![...root.querySelectorAll('.tv-panel')].some(panel => !panel.hidden) && !root.querySelector(':is(.tv-top,.tv-foot) :focus-visible')) root.classList.remove('is-awake'); }, AWAKE_MS);
            }
            function listed() {
                const box = $('[data-panel="list"] .tv-list'), card = current();
                if ($('[data-panel="list"]').hidden) return;
                box.innerHTML = channels.map((item, n) => `<button type="button" data-id="${esc(item.id)}" class="${item.id === channel ? 'is-on' : ''}" ${item.id === channel ? 'aria-current="true"' : ''}><em>${n + 1}</em><span>${esc(item.name)}</span>${item.id === card?.watching ? `<small>${esc(L('卡片', 'Card'))}</small>` : ''}</button>`).join('');
                box.querySelector('.is-on')?.scrollIntoView({ block: 'center' });
            }
            function panel(name) {
                for (const node of root.querySelectorAll('.tv-panel')) node.hidden = node.dataset.panel !== name || !node.hidden;
                drawn = ''; listed(); drawRemote(); words?.draw(); wake();
            }
            function sound() {
                const quietNow = media.muted || !media.volume, node = act('mute'), text = quietNow ? L('打开声音', 'Unmute') : L('静音', 'Mute');
                node.innerHTML = quietNow ? ICON.mute : ICON.sound; node.title = text; node.setAttribute('aria-label', text);
                $('.tv-vol').value = media.muted ? 0 : Math.round(media.volume * 100);
                face?.update();
            }
            function volume(value) { media.volume = prefs.volume = Math.max(0, Math.min(1, value)); media.muted = prefs.muted = false; keep(); sound(); }
            function mute() { media.muted = prefs.muted = !media.muted; if (!media.muted && !media.volume) media.volume = prefs.volume = 0.5; keep(); sound(); }
            function drawPlay() {
                const node = act('play'), paused = media.paused || media.ended, text = paused ? L('播放', 'Play') : L('暂停', 'Pause');
                node.innerHTML = paused ? ICON.play : ICON.pause;
                node.title = text; node.setAttribute('aria-label', text);
                face?.update(); words?.update(channel); wake();
            }
            function togglePlay() {
                if (media.paused || media.ended) {
                    pausedByUser = false;
                    if (!media.getAttribute('src') || media.ended || media.error) load(channel);
                    else begin();
                } else {
                    pausedByUser = true;
                    turn++; clearTimeout(tuneTimer);
                    unload(); say('');
                }
                drawPlay();
            }
            // —— 收音机上的旋钮和刻度盘 ——
            function turnKnob(event) {
                if (event.button) return;
                let level = media.muted ? 0 : media.volume, was = face.around(event), moved = false;
                root.setPointerCapture(event.pointerId);
                // 鼠标绕着旋钮走多少，旋钮就转多少；离中心太近时角度会乱跳，不算
                const move = now => {
                    if (now.pointerId !== event.pointerId) return;
                    const at = face.around(now), by = Math.atan2(Math.sin(at.angle - was.angle), Math.cos(at.angle - was.angle));
                    if (at.far < 0.25 || was.far < 0.25) { was = at; return; }
                    if (!moved && Math.abs(by) < 0.04) return;
                    was = at; moved = true;
                    volume(level = Math.max(0, Math.min(1, level + by / at.sweep)));
                };
                const stop = now => { if (now.pointerId === event.pointerId) for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) host.removeEventListener(type, work); };
                const host = view();
                for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) on(host, type, work);
            }
            // 刻度盘像一条纸带，跟着鼠标走；停手才换到指针底下的台，途中还放着原来的
            let aim = null, aimTimer = 0;
            const ends = at => Math.max(0, Math.min(channels.length - 1, at)), place = () => Math.max(0, channels.findIndex(item => item.id === channel));
            function aimAt(at) { aim = ends(at); face.update(); }
            function land(to) {
                clearTimeout(aimTimer);
                const id = aim === null ? '' : channels[Math.round(ends(to ?? aim))]?.id;
                aim = null;
                if (id) choose(id);
                face.update();
            }
            let slid = 0;                                                    // 刚拖完刻度盘，紧跟着的那次点击不算
            function slide(event) {
                if (event.button) return;
                const from = aim ?? place(), startX = event.clientX, gap = face.gap();
                let moved = false, lastX = startX, lastAt = event.timeStamp, speed = 0;
                clearTimeout(aimTimer);
                root.setPointerCapture(event.pointerId);
                const move = now => {
                    if (now.pointerId !== event.pointerId) return;
                    if (!moved && Math.abs(now.clientX - startX) < 5) return;
                    moved = true; root.classList.add('is-sliding');
                    const ms = now.timeStamp - lastAt;
                    if (ms > 0) { speed = speed * 0.4 + (now.clientX - lastX) / ms * 0.6; lastX = now.clientX; lastAt = now.timeStamp; }
                    aimAt(from - (now.clientX - startX) / gap);
                };
                const stop = now => {
                    if (now.pointerId !== event.pointerId) return;
                    for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) host.removeEventListener(type, work);
                    root.classList.remove('is-sliding');
                    if (!moved) { if (aim !== null) land(); return; }
                    slid = now.timeStamp;
                    land(now.timeStamp - lastAt < 80 ? aim - speed * 160 / gap : aim);       // 甩一下会多滑一点
                };
                const host = view();
                for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) on(host, type, work);
            }
            let rolledFrom = 0;
            function wheel(event) {
                if (event.target.closest('.tv-panel')) return;
                event.preventDefault(); wake();
                const at = face?.hit(event), flat = Math.abs(event.deltaX) > Math.abs(event.deltaY), by = (flat ? event.deltaX : event.deltaY) * (event.deltaMode ? 20 : 1);
                if (at === 'knob') {
                    // 手指或滚轮往上 = 变大。Mac 默认是“自然滚动”，往上推时 deltaY 是正的
                    const natural = event.webkitDirectionInvertedFromDevice ?? /Mac/.test(navigator.platform);
                    return volume((media.muted ? 0 : media.volume) + (natural ? by : -by) / 600);
                }
                if (!face?.onDial(event) || !by || root.classList.contains('is-sliding')) return;
                if (aim === null) rolledFrom = place();
                aimAt((aim ?? rolledFrom) + by / (flat ? face.gap() : Math.max(100, face.gap())));
                clearTimeout(aimTimer);
                // 停下来才换台；只滚了一小下也至少走一个台
                aimTimer = setTimeout(() => { const gone = aim - rolledFrom; land(Math.abs(gone) > 0.12 && Math.abs(gone) < 0.5 ? rolledFrom + Math.sign(gone) : aim); }, 220);
            }
            function radioState() {
                const at = aim ?? place(), item = channels[Math.round(at)] || {};
                const power = !$('.tv-mid').hidden ? (act('retry').hidden ? 'tuning' : 'failed') : media.paused ? 'off' : 'on';
                return { count: channels.length, at, held: aim !== null, name: item.name || '', place: item.place || '', kind: item.kind || 'm', seed: window.RadioFace.hash(item.id), power, volume: media.volume, muted: media.muted, words: prefs.words };
            }
            // —— 字幕和摘要 ——
            const LANGS = { zh: '中文', en: 'English', ja: '日本語', ko: '한국어', fr: 'Français', es: 'Español', de: 'Deutsch', ru: 'Русский', ar: 'العربية' };   // 和 device-radio-words.js 一致
            const langOf = () => (Object.hasOwn(LANGS, prefs.lang || '') ? prefs.lang : L('zh', 'en'));
            function drawLangs() {
                const own = langOf() === prefs.lang ? prefs.lang : '';
                $('[data-panel="lang"] .tv-list').innerHTML = [['', L('跟随界面语言', 'Same as the interface')], ...Object.entries(LANGS)].map(([code, name]) => `<button type="button" data-lang="${code}" class="${code === own ? 'is-on' : ''}" ${code === own ? 'aria-current="true"' : ''}><span>${esc(name)}</span></button>`).join('');
            }
            /** 角落的小牌子：用的是免费 key 还是付费的；点开看省了、花了多少。 */
            function drawKey() {
                const node = act('cost'), via = words?.via() || '';
                node.hidden = !prefs.words || !via;
                node.classList.toggle('is-free', via === 'free');
                node.title = via === 'free' ? L('字幕在用免费 key，点开看省了多少', 'Captions use the free key. See what it saved') : L('字幕在用付费 key，点开看花了多少', 'Captions use the paid key. See what it cost');
                node.setAttribute('aria-label', node.title);
            }
            async function drawCost() {
                const box = $('.rw-cost'), money = usd => (usd >= 0.995 ? `$${usd.toFixed(2)}` : usd >= 0.0005 ? `$${usd.toFixed(3)}` : '$0');
                const spent = ms => (ms < 60000 ? L('不到 1 分钟', 'under 1 min') : ms < 3600000 ? L(`${Math.round(ms / 60000)} 分钟`, `${Math.round(ms / 60000)} min`) : L(`${(ms / 3600000).toFixed(1)} 小时`, `${(ms / 3600000).toFixed(1)} h`));
                box.innerHTML = `<p class="rw-dim">${esc(L('正在算…', 'Loading…'))}</p>`;
                let got; try { got = await api('/caption-usage'); } catch (_) { box.innerHTML = `<p class="rw-dim rw-bad">${esc(L('没取到，稍后再点开', 'Unavailable. Try again later'))}</p>`; return; }
                const part = (kind, title, month, total, ms) => `<section class="${kind}"><h4>${esc(title)}</h4><strong>${money(month)}</strong><small>${esc(L('本月', 'this month'))}</small><p>${esc(L(`一共 ${money(total)}，听了 ${spent(ms)}`, `${money(total)} in total, ${spent(ms)} heard`))}</p></section>`;
                box.innerHTML = `<div class="rw-sums">${part('is-free', L('免费 key 省下', 'Saved by the free key'), got.month.freeUsd, got.total.freeUsd, got.total.freeMs)}${part('is-paid', L('付费 key 花掉', 'Spent on the paid key'), got.month.paidUsd, got.total.paidUsd, got.total.paidMs)}</div>
                    <p class="rw-dim">${esc(L(`从 ${got.since ? new Date(got.since).toLocaleDateString() : '现在'}开始记，包括电视的总结和卡片上的字幕。按用量和谷歌标价估算，以谷歌账单为准。“省下”是同样的实时翻译按付费价要花的钱。`, `Counted since ${got.since ? new Date(got.since).toLocaleDateString() : 'now'}, including TV summaries and the card. Estimated from usage at Google list prices; your Google bill is what counts. "Saved" is what the same live translation would cost on a paid key.`))}</p>`;
            }
            /** 选翻译成什么语言；字幕关着时顺便打开。 */
            function chooseLang(code) {
                const was = langOf();
                prefs.lang = code;
                if (prefs.words) { keep(); panel(''); drawWords(); if (langOf() !== was) words.again(); } else ACTS.words();
            }
            function drawWords() {
                drawKey();
                act('lang').textContent = L(`译成${LANGS[langOf()]}`, `Into ${LANGS[langOf()]}`);
                $('.tv-foot [data-act=notes]').classList.toggle('is-new', Boolean(words?.fresh()));
                if (!radio) {                                                  // 电视只有摘要和全文，不在画面上叠字幕
                    const node = $('.tv-foot [data-act=notes]'), text = prefs.words ? L(`AI 总结：开，用${LANGS[langOf()]}（右键换语言）`, `AI summary: on, in ${LANGS[langOf()]} (right-click to change)`) : L('AI 总结：关。打开后由 AI 听节目在讲什么', 'AI summary: off. AI listens to the program when on');
                    node.classList.toggle('is-on', prefs.words); node.title = text; node.setAttribute('aria-label', text);
                    $('.tv-words').hidden = !prefs.words;
                    return;
                }
                const node = act('words'), text = prefs.words ? L(`字幕和翻译：开，译成${LANGS[langOf()]}（右键换语言）`, `Captions and translation: on, into ${LANGS[langOf()]} (right-click to change)`) : L('字幕和翻译：关。打开后由 AI 听写', 'Captions and translation: off. AI transcribes when on');
                node.classList.toggle('is-on', prefs.words); node.setAttribute('aria-pressed', String(prefs.words)); node.title = text; node.setAttribute('aria-label', text);
                $('.radio-words').hidden = $('.tv-foot [data-act=notes]').hidden = !prefs.words;
            }
            function fullscreen() {
                if (pip) return;
                if (full()) return document.exitFullscreen();
                if (root.requestFullscreen) return root.requestFullscreen().catch(() => {});
                media.webkitEnterFullscreen?.();                              // iPhone 只能让画面自己全屏
            }
            function size() {
                const fits = WIDTHS.filter(width => width <= limit()), now = root.getBoundingClientRect().width;
                prefs.width = fits.find(width => width > now + 4) || fits[0] || limit();
                put(true); keep();
            }
            // —— 置顶：搬进浏览器的置顶小窗，切到别的软件、最小化浏览器都还在 ——
            function drawPin() {
                const node = act('pin'); if (!node) return;
                const text = pip ? L('放回网页', 'Back to the page') : desk ? L('浮在屏幕上，关掉主窗口也在', 'Keep on screen, even when the main window is closed') : L('浮在屏幕上，最小化浏览器也在', 'Keep on screen, even when the browser is minimized');
                node.innerHTML = pip ? ICON.unpin : ICON.pin; node.title = text; node.setAttribute('aria-label', text); node.classList.toggle('is-on', Boolean(pip));
            }
            /** 搬完接着放。旧一点的内核（桌面程序）会先报没有声音源，缓过来要再叫一次；实在不行就重新收这个台。 */
            function resume(tries = 0) {
                const mine = turn;
                media.play().catch(() => setTimeout(() => {
                    if (closed || mine !== turn || !media.paused || pausedByUser) return;
                    if (tries < 12) resume(tries + 1); else load(channel);
                }, 150));
            }
            /** 搬到另一个窗口里。声音画面接着放，只有搬的一瞬间会停一下。 */
            function moveTo(host) {
                const playing = !media.paused && !media.ended;
                root.classList.remove('is-gliding', 'is-moving', 'is-sliding'); root.classList.toggle('is-pinned', host !== window);
                pip = host === window ? null : host;
                host.document.body.append(root);
                if (pip) { root.removeAttribute('style'); root.classList.toggle('is-small', host.innerWidth < 330); } else put();
                face?.moved(); words?.moved(); drawPin();
                if (playing) resume();
            }
            /** 保持 16:9。浏览器不让锁死，也只许在小窗里点过之后改大小：拉完马上试一次，不行就等下一次点击。 */
            function keepShape(host) {
                let good = [host.innerWidth, host.innerHeight], timer = 0;
                const off = () => Math.abs(host.innerWidth - host.innerHeight * 16 / 9) > 3;
                const fix = () => {
                    if (pip !== host || !host.innerHeight) return;
                    const { innerWidth: wide, innerHeight: tall } = host, bar = host.outerHeight - tall, side = host.outerWidth - wide;
                    if (off()) {
                        const byHeight = Math.abs(tall / good[1] - 1) > Math.abs(wide / good[0] - 1);       // 拉的是哪边就以哪边为准
                        const width = Math.round(Math.max(MIN, Math.min(byHeight ? tall * 16 / 9 : wide, host.screen.availWidth * 0.8, (host.screen.availHeight * 0.8 - bar) * 16 / 9)));
                        try { host.resizeTo(width + side, Math.round(width * 9 / 16) + bar); } catch (_) { /* 还没点过 */ }
                    } else { good = [wide, tall]; prefs.pinWidth = wide; }
                    if (prefs.pinOff !== off()) prefs.pinOff = off();
                    keep();
                };
                on(host, 'resize', () => { root.classList.toggle('is-small', host.innerWidth < 330); clearTimeout(timer); timer = setTimeout(fix, 180); });
                for (const type of ['click', 'keyup']) on(host, type, () => { if (off()) setTimeout(fix, 0); }, { capture: true });
                timer = setTimeout(fix, 300);
            }
            /** auto：切走标签页时浏览器自己叫的，不算选了“一直置顶”。 */
            async function pin({ auto = false } = {}) {
                if (pip) { prefs.pin = false; keep(); return pip.close(); }
                if (!canPin || pinning || closed) return;
                pinning = true;
                try {
                    if (full()) await document.exitFullscreen();
                    const width = Math.round(prefs.pinWidth || Math.max(360, prefs.width));
                    // 浏览器会记住上次的位置和大小；上次是歪着关的就别用它记的
                    const host = desk ? window.open('about:blank', `dragon-float-${radio ? 'radio' : 'tv'}`) : await documentPictureInPicture.requestWindow({ width, height: Math.round(width * 9 / 16), ...(prefs.pinOff ? { preferInitialWindowPlacement: true } : {}) });
                    if (!host) throw new Error('no window');
                    if (closed) { host.close(); return; }
                    host.document.documentElement.lang = document.documentElement.lang; host.document.title = label();
                    const style = host.document.createElement('style');
                    style.textContent = [...document.styleSheets].filter(sheet => /home-tv\.css/.test(sheet.href || '')).flatMap(sheet => [...sheet.cssRules]).map(rule => rule.cssText).join('\n') + `\nhtml,body{margin:0;height:100%;overflow:hidden;background:${radio ? 'linear-gradient(#8a5632,#6d4024 12%,#53301a 75%,#361d0e)' : '#000'}}`;
                    host.document.head.append(style);
                    // 关掉置顶小窗：网页还看得见就回到网页，浏览器收着的话就真的停掉
                    host.addEventListener('pagehide', () => {
                        if (pip !== host) return;
                        moveTo(window);
                        setTimeout(() => { if (document.hidden && !pip) close({ focus: false }); }, 400);
                    });
                    if (desk) on(host, 'resize', () => root.classList.toggle('is-small', host.innerWidth < 330)); else keepShape(host);      // 桌面程序自己锁比例、记位置
                    moveTo(host); root.focus({ preventScroll: true });
                    if (!auto) { prefs.pin = true; keep(); }
                } catch (error) { if (!auto) console.warn('[tv] pin failed:', error.message); } finally { pinning = false; }
            }
            function close({ focus = true } = {}) {
                if (closed) return;
                closed = true; turn++;
                const host = pip; pip = null;
                try { if (canPin) navigator.mediaSession?.setActionHandler('enterpictureinpicture', null); } catch (_) { /* 旧浏览器没有 */ }
                if (full()) document.exitFullscreen();
                for (const timer of [tuneTimer, sendTimer, stateTimer, sleepTimer]) clearTimeout(timer);
                controller.abort(); clearTimeout(aimTimer); face?.stop(); words?.stop(); unload(); root.remove(); host?.close(); win = activeWindow = null;
                try { sessionStorage.removeItem(OPEN_KEY); } catch (_) { /* 没存过 */ }
                drawEntry(); if (focus) entry?.focus({ preventScroll: true }); check();
            }
            const ACTS = { close: () => close(), pin: () => pin(), size, mute, play: togglePlay, full: fullscreen, prev: () => step(-1), next: () => step(1), list: () => panel('list'), cost: () => { panel(''); panel('cost'); drawCost(); }, lang: () => { panel(''); drawLangs(); panel('lang'); $('[data-panel="lang"] .is-on')?.scrollIntoView({ block: 'center' }); }, notes: () => { if (!prefs.words) ACTS.words(); panel('notes'); }, words: () => { prefs.words = !prefs.words; keep(); panel(''); drawWords(); face?.update(); words.update(channel); }, remote: () => panel('remote'), back: () => panel(''), retry: () => { pausedByUser = false; load(channel); }, sync: () => { prefs.sync = !prefs.sync; keep(); asked = { id: '', until: 0 }; drawSync(); follow(); align?.again(); } };
            on(root, 'click', event => {
                const button = event.target.closest('button');
                if (button?.dataset.act) { ACTS[button.dataset.act](); wake(); } else if (button?.dataset.key) press(button.dataset.key);
                else if (button?.dataset.id) choose(button.dataset.id);
                else if (button && 'lang' in button.dataset) chooseLang(button.dataset.lang);
                else if (slid && event.timeStamp - slid < 300) slid = 0;
                else if (!event.target.closest('.tv-panel,input')) {
                    if ([...root.querySelectorAll('.tv-panel')].some(node => !node.hidden)) panel('');
                    else if (face && ($('.tv-mid').hidden || act('retry').hidden)) ({ prev: () => step(-1), next: () => step(1), words: () => { if (!words.touch()) panel('notes'); } })[face.hit(event)]?.();
                }
            });
            on(root, 'contextmenu', event => {                                      // 字幕按钮、✦ 和字幕那块玻璃上点右键：选翻译成什么语言
                const button = event.target.closest('button');
                if (!['words', 'notes'].includes(button?.dataset.act) && (button || event.target.closest('.tv-panel') || face?.hit(event) !== 'words')) return;
                event.preventDefault(); ACTS.lang();
            });
            if (!radio) on(root, 'dblclick', event => { if (!event.target.closest('button,input,.tv-panel')) fullscreen(); });
            on(root, 'pointerdown', event => {
                wake(); root.focus({ preventScroll: true });
                if (!event.target.closest('.radio-words')) words?.touch();
                if (event.target.closest('button,input,select,.tv-panel')) return;
                if (!event.target.dataset.grip && face?.hit(event) === 'knob') return turnKnob(event);
                if (!event.target.dataset.grip && face?.onDial(event) && ($('.tv-mid').hidden || act('retry').hidden)) return slide(event);
                drag(event, event.target.dataset.grip);
            });
            if (radio) { on(root, 'wheel', wheel, { passive: false }); on(root, 'pointermove', event => { const at = event.target.closest('button,input,.tv-panel') ? '' : face?.hit(event); root.dataset.over = at || (at !== '' || !face?.onDial(event) ? '' : 'dial'); }); }
            on(root, 'pointermove', wake); on(root, 'focusin', wake);
            on(root, 'change', event => { if (event.target.matches('select')) { picked = event.target.value; problem = ''; drawRemote(); drawSync(); follow(); } });
            on($('.tv-vol'), 'input', event => volume(event.target.value / 100));
            on(root, 'keydown', event => {
                if (event.target.matches('select') || event.ctrlKey || event.metaKey || event.altKey) return;
                const range = event.target.matches('input');
                const turn = by => !range && (() => step(by)), loud = by => !range && (() => volume((media.muted ? 0 : media.volume) + by));
                const work = { ...(radio ? { ArrowLeft: turn(-1), ArrowRight: turn(1), ArrowUp: loud(0.1), ArrowDown: loud(-0.1) }       // 收音机的刻度盘是横的
                    : { ArrowUp: turn(-1), ArrowDown: turn(1), ArrowLeft: loud(-0.1), ArrowRight: loud(0.1) }), f: !radio && fullscreen, m: mute, Escape: [...root.querySelectorAll('.tv-panel')].some(node => !node.hidden) && (() => panel('')) }[event.key.length === 1 ? event.key.toLowerCase() : event.key];
                if (!work) return;
                event.preventDefault(); event.stopPropagation(); work(); wake();
            });
            if (!radio) on(document, 'fullscreenchange', () => { const node = act('full'), text = full() ? L('退出全屏', 'Exit full screen') : L('全屏', 'Full screen'); node.innerHTML = full() ? ICON.unfull : ICON.full; node.title = text; node.setAttribute('aria-label', text); wake(); });
            on(window, 'resize', () => { clearTimeout(sizeAt); sizeAt = setTimeout(() => put(), 60); });

            document.body.append(root);
            media.volume = prefs.volume; media.muted = prefs.muted;
            if (radio) face = window.RadioFace.create($('canvas'), { read: radioState, label: power => (power === 'tuning' ? L('正在收台', 'Tuning') : '') });
            words = window.RadioWords.create({
                glass: $(radio ? '.radio-words' : '.tv-words'), box: $('[data-panel=notes] .rw-box'), L, esc, changed: drawWords,
                ask: (id, after) => api(`/words/${encodeURIComponent(id)}?after=${after}&lang=${langOf()}`),
                late: () => (hls?.latency > 0 ? hls.latency * 1000 : radio && !hls ? stored() * 1000 : 0), live: () => prefs.words && !media.paused
            });
            drawWords();
            put(); sound(); drawSync();
            drawPin();
            // 新版 Chrome 在放着声音时切到别的标签页，会自己叫这个（第一次要用户同意）
            try { if (canPin) navigator.mediaSession?.setActionHandler('enterpictureinpicture', () => pin({ auto: true })); } catch (_) { /* 旧浏览器没有 */ }
            win = activeWindow = { close, pin, isPaused: () => pausedByUser };
            write(sessionStorage, OPEN_KEY, true);
            const watching = (prefs.sync || (radio && !prefs.channel)) && current()?.watching;
            show([watching, prefs.channel, channels[0]?.id].find(id => nameOf(id)));
            if (!quiet) root.focus({ preventScroll: true });
            drawEntry(); look();
        }

        async function start() {
            await check();
            if (read(sessionStorage, OPEN_KEY) && cards.length && channels.length && !activeWindow) open({ quiet: true });      // 刷新页面后接着放
        }
        document.addEventListener('visibilitychange', () => { if (!document.hidden && !win) check(); });
        window.addEventListener('tools:languagechange', () => {
            drawEntry();
            if (win) { const paused = win.isPaused(); win.close({ focus: false }); open({ quiet: true, paused }); }
        });
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
    }

    install(false);
    install(true);
})();
