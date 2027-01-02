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
        close: svg('<path d="M6 6l12 12M18 6 6 18"/>'), up: svg('<path d="m6 15 6-6 6 6"/>'), down: svg('<path d="m6 9 6 6 6-6"/>'),
        list: svg('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'),
        full: svg('<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>'),
        unfull: svg('<path d="M9 4v4a1 1 0 0 1-1 1H4M20 9h-4a1 1 0 0 1-1-1V4M15 20v-4a1 1 0 0 1 1-1h4M4 15h4a1 1 0 0 1 1 1v4"/>'),
        sound: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>'), mute: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>'),
        less: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 12h5"/>'), more: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 12h5M18.5 9.5v5"/>')
    };
    const WIDTHS = [320, 480, 720], MIN = 240, EDGE = 12;
    const STATE_MS = 1500, CHECK_MS = 60 * 1000, NONE_MS = 10 * 60 * 1000, AWAKE_MS = 2600, TUNE_MS = 350;
    const read = (store, key) => { try { return JSON.parse(store.getItem(key)); } catch (_) { return null; } };
    const write = (store, key, value) => { try { store.setItem(key, JSON.stringify(value)); } catch (_) { /* 存不了就只管这一次 */ } };
    const token = () => localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
    const library = () => (window.Hls ? Promise.resolve(window.Hls) : (library.work ||= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = './tp-static/frontend/js/vendor/hls.min.js'; script.onload = () => resolve(window.Hls);
        script.onerror = () => { library.work = null; reject(new Error('hls')); };
        document.head.append(script);
    })));
    let activeWindow = null;

    function install(radio) {
        const KEY = radio ? 'dragon_radio_window_v1' : 'dragon_tv_window_v1', OPEN_KEY = radio ? 'dragon_radio_open' : 'dragon_tv_open';
        const endpoint = radio ? '/api/device-tv/radio' : '/api/device-tv';
        const label = () => radio ? L('广播', 'Radio') : L('电视', 'TV');
        const prefs = { x: 1, y: 1, width: radio ? 320 : 380, channel: '', sync: !radio, words: false, nudge: 0, volume: 0.8, muted: false, ...(read(localStorage, KEY) || {}) };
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
                entry.addEventListener('click', () => (win ? win.close() : open()));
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
            root.innerHTML = `${radio ? '<audio></audio><canvas class="radio-face" aria-hidden="true"></canvas><div class="radio-words" hidden></div>' : '<video playsinline webkit-playsinline></video>'}
                <div class="tv-mid" hidden><span class="tv-spin"></span><span data-say role="status"></span><button type="button" data-act="retry" hidden></button></div>
                <div class="tv-top"><div class="tv-title"><b aria-live="polite"></b><i hidden></i></div>${button('sync', 'sync', '')}${radio ? '' : button('remote', 'remote', L('遥控卡片', 'Control the card'))}${button('size', 'size', L('换个大小', 'Change size'))}${button('close', 'close', L('关闭', 'Close'))}</div>
                <div class="tv-foot">${radio ? button('play', 'play', L('播放', 'Play')) : ''}${button('mute', 'sound', L('静音', 'Mute'))}<input class="tv-vol" type="range" min="0" max="100" aria-label="${esc(L('音量', 'Volume'))}"><span class="tv-gap"></span>${radio ? button('notes', 'notes', L('摘要和全文', 'Summary and transcript'), 'hidden') + button('words', 'words', '') : ''}${button('prev', 'up', L('上一个台', 'Previous channel'))}${button('next', 'down', L('下一个台', 'Next channel'))}${button('list', 'list', L('频道', 'Channels'))}${radio ? '' : button('full', 'full', L('全屏', 'Full screen'))}</div>
                <div class="tv-panel" data-panel="list" hidden><header>${esc(L('频道', 'Channels'))}${button('back', 'close', L('收起', 'Hide'))}</header><div class="tv-list"></div></div>
                <div class="tv-panel" data-panel="remote" hidden><header>${esc(L('遥控卡片', 'Control the card'))}${button('back', 'close', L('收起', 'Hide'))}</header><div class="tv-remote"></div></div>
                ${radio ? `<div class="tv-panel" data-panel="notes" hidden><header>${esc(L('摘要和全文', 'Summary and transcript'))}${button('back', 'close', L('收起', 'Hide'))}</header><div class="rw-box"></div></div>` : ''}
                ${['nw', 'ne', 'sw', 'se'].map(corner => `<span class="tv-grip" data-grip="${corner}"></span>`).join('')}`;
            const $ = selector => root.querySelector(selector), media = $(radio ? 'audio' : 'video'), act = name => $(`[data-act="${name}"]`);
            const controller = new AbortController(), on = (node, type, work, options = {}) => node.addEventListener(type, work, { signal: controller.signal, ...options });
            let hls = null, channel = '', turn = 0, tuneTimer = 0, stateTimer = 0, sleepTimer = 0, retryTimer = 0, sizeAt = null, closed = false;
            let picked = '', problem = '', asked = { id: '', until: 0 }, align = null, aligned = '', pausedByUser = paused, face = null, words = null;

            // —— 位置和大小：记的是在可用范围里的比例，窗口变大变小都贴着原来的角 ——
            const full = () => document.fullscreenElement === root;
            const limit = () => Math.max(MIN, Math.min(innerWidth - EDGE * 2, (innerHeight - EDGE * 2) * 16 / 9));
            const top = () => (document.documentElement.classList.contains('desktop-win') ? 44 : EDGE);
            const room = width => ({ x: Math.max(0, innerWidth - width - EDGE * 2), y: Math.max(0, innerHeight - width * 9 / 16 - top() - EDGE) });
            function put(glide = false) {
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
                    for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) removeEventListener(type, work);
                    if (!moved) return;
                    root.classList.remove('is-moving');
                    remember(root.getBoundingClientRect());
                    prefs.x = snap(prefs.x); prefs.y = snap(prefs.y);
                    put(true); keep();
                    addEventListener('click', stopClick, { capture: true, once: true }); setTimeout(() => removeEventListener('click', stopClick, true), 0);
                };
                for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) on(window, type, work);
            }
            const stopClick = event => event.stopPropagation();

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
                    media.src = url;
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
                            if (!prefs.sync || document.hidden || card?.watching !== id) return null;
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
                if (!document.hidden) {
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
                const focus = box.contains(document.activeElement) && document.activeElement.dataset.key;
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
                const box = $('.tv-list'), card = current();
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
                const from = media.muted ? 0 : media.volume, x0 = event.clientX, y0 = event.clientY, long = root.clientWidth * 0.45;
                root.setPointerCapture(event.pointerId);
                const move = now => { const by = (now.clientX - x0 - (now.clientY - y0)) / long; if (now.pointerId === event.pointerId && Math.abs(by) > 0.01) volume(from + by); };
                const stop = now => { if (now.pointerId === event.pointerId) for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) removeEventListener(type, work); };
                for (const [type, work] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) on(window, type, work);
            }
            let rolled = 0, rolledAt = 0;
            function wheel(event) {
                if (event.target.closest('.tv-panel')) return;
                event.preventDefault(); wake();
                const at = face?.hit(event), by = event.deltaMode ? event.deltaY * 20 : event.deltaY || event.deltaX;
                if (at === 'knob') return volume(media.volume - by / 600);
                if (at !== 'prev' && at !== 'next') return;
                if (event.timeStamp - rolledAt > 300) rolled = 0;
                rolled += by; rolledAt = event.timeStamp;
                if (Math.abs(rolled) > 60) { step(Math.sign(rolled)); rolled = 0; }
            }
            function radioState() {
                const at = Math.max(0, channels.findIndex(item => item.id === channel)), item = channels[at] || {};
                const power = !$('.tv-mid').hidden ? (act('retry').hidden ? 'tuning' : 'failed') : media.paused ? 'off' : 'on';
                return { count: channels.length, at, name: item.name || '', place: item.place || '', kind: item.kind || 'm', seed: window.RadioFace.hash(item.id), power, volume: media.volume, muted: media.muted, words: prefs.words };
            }
            // —— 字幕和摘要 ——
            function drawWords() {
                const node = act('words'), text = prefs.words ? L('字幕和翻译：开', 'Captions and translation: on') : L('字幕和翻译：关。打开后由 AI 听写', 'Captions and translation: off. AI transcribes when on');
                node.classList.toggle('is-on', prefs.words); node.setAttribute('aria-pressed', String(prefs.words)); node.title = text; node.setAttribute('aria-label', text);
                $('.radio-words').hidden = act('notes').hidden = !prefs.words;
                act('notes').classList.toggle('is-new', Boolean(words?.fresh()));
            }
            function fullscreen() {
                if (full()) return document.exitFullscreen();
                if (root.requestFullscreen) return root.requestFullscreen().catch(() => {});
                media.webkitEnterFullscreen?.();                              // iPhone 只能让画面自己全屏
            }
            function size() {
                const fits = WIDTHS.filter(width => width <= limit()), now = root.getBoundingClientRect().width;
                prefs.width = fits.find(width => width > now + 4) || fits[0] || limit();
                put(true); keep();
            }
            function close({ focus = true } = {}) {
                if (closed) return;
                closed = true; turn++;
                if (full()) document.exitFullscreen();
                for (const timer of [tuneTimer, sendTimer, stateTimer, sleepTimer]) clearTimeout(timer);
                controller.abort(); face?.stop(); words?.stop(); unload(); root.remove(); win = activeWindow = null;
                try { sessionStorage.removeItem(OPEN_KEY); } catch (_) { /* 没存过 */ }
                drawEntry(); if (focus) entry?.focus({ preventScroll: true }); check();
            }
            const ACTS = { close, size, mute, play: togglePlay, full: fullscreen, prev: () => step(-1), next: () => step(1), list: () => panel('list'), notes: () => panel('notes'), words: () => { prefs.words = !prefs.words; keep(); panel(''); drawWords(); face.update(); words.update(channel); }, remote: () => panel('remote'), back: () => panel(''), retry: () => { pausedByUser = false; load(channel); }, sync: () => { prefs.sync = !prefs.sync; keep(); asked = { id: '', until: 0 }; drawSync(); follow(); align?.again(); } };
            on(root, 'click', event => {
                const button = event.target.closest('button');
                if (button?.dataset.act) { ACTS[button.dataset.act](); wake(); } else if (button?.dataset.key) press(button.dataset.key);
                else if (button?.dataset.id) choose(button.dataset.id);
                else if (!event.target.closest('.tv-panel,input')) {
                    if ([...root.querySelectorAll('.tv-panel')].some(node => !node.hidden)) panel('');
                    else if (face && ($('.tv-mid').hidden || act('retry').hidden)) ({ prev: () => step(-1), next: () => step(1), words: () => { if (!words.touch()) panel('notes'); } })[face.hit(event)]?.();
                }
            });
            if (!radio) on(root, 'dblclick', event => { if (!event.target.closest('button,input,.tv-panel')) fullscreen(); });
            on(root, 'pointerdown', event => {
                wake(); root.focus({ preventScroll: true });
                if (!event.target.closest('.radio-words')) words?.touch();
                if (event.target.closest('button,input,select,.tv-panel')) return;
                if (!event.target.dataset.grip && face?.hit(event) === 'knob') return turnKnob(event);
                drag(event, event.target.dataset.grip);
            });
            if (radio) { on(root, 'wheel', wheel, { passive: false }); on(root, 'pointermove', event => { const at = event.target.closest('button,input,.tv-panel') ? '' : face?.hit(event); root.dataset.over = at || ''; }); }
            on(root, 'pointermove', wake); on(root, 'focusin', wake);
            on(root, 'change', event => { if (event.target.matches('select')) { picked = event.target.value; problem = ''; drawRemote(); drawSync(); follow(); } });
            on($('.tv-vol'), 'input', event => volume(event.target.value / 100));
            on(root, 'keydown', event => {
                if (event.target.matches('select') || event.ctrlKey || event.metaKey || event.altKey) return;
                const range = event.target.matches('input');
                const work = { ArrowUp: !range && (() => step(-1)), ArrowDown: !range && (() => step(1)), ArrowLeft: !range && (() => volume(media.volume - 0.1)), ArrowRight: !range && (() => volume(media.volume + 0.1)), f: !radio && fullscreen, m: mute, Escape: [...root.querySelectorAll('.tv-panel')].some(node => !node.hidden) && (() => panel('')) }[event.key.length === 1 ? event.key.toLowerCase() : event.key];
                if (!work) return;
                event.preventDefault(); event.stopPropagation(); work(); wake();
            });
            if (!radio) on(document, 'fullscreenchange', () => { const node = act('full'), text = full() ? L('退出全屏', 'Exit full screen') : L('全屏', 'Full screen'); node.innerHTML = full() ? ICON.unfull : ICON.full; node.title = text; node.setAttribute('aria-label', text); wake(); });
            on(window, 'resize', () => { clearTimeout(sizeAt); sizeAt = setTimeout(() => put(), 60); });

            document.body.append(root);
            media.volume = prefs.volume; media.muted = prefs.muted;
            if (radio) face = window.RadioFace.create($('canvas'), { read: radioState, label: power => (power === 'tuning' ? L('正在收台', 'Tuning') : '') });
            if (radio) {
                words = window.RadioWords.create({
                    glass: $('.radio-words'), box: $('.rw-box'), L, esc, changed: drawWords,
                    ask: (id, after) => api(`/words/${encodeURIComponent(id)}?after=${after}&lang=${L('zh', 'en')}`),
                    late: () => (hls?.latency > 0 ? hls.latency * 1000 : 0), live: () => prefs.words && !media.paused
                });
                drawWords();
            }
            put(); sound(); drawSync();
            win = activeWindow = { close, isPaused: () => pausedByUser };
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
