// 网页版卡片的界面：手机优先，屏幕占满，手指直接点；电脑上放宽成左边卡片、右边应用和管理。
// 两个入口：DragonClaw 的 /card/（index.html），和卡片自己的网页（固件仓库 main/web/index.html，管理功能由它提供，见 card 参数）。
import { createEngine, KEY } from './engine.js';
import { createScreen } from './draw.js';

const PASS = 'card:pass';
const el = (tag, className = '', text) => { const e = document.createElement(tag); if (className) e.className = className; if (text != null) e.textContent = text; return e; };
const ICONS = {
    home: 'M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z',
    type: 'M5 6h14v11H9l-4 3zM8.5 10h7M8.5 13h4.5',
    mic: 'M12 4a2.6 2.6 0 0 1 2.6 2.6v5a2.6 2.6 0 0 1-5.2 0v-5A2.6 2.6 0 0 1 12 4zM6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3',
    full: 'M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4',
    more: 'M5 7h9M18 7h1M5 12h2M11 12h8M5 17h7M16 17h3M16 5.4v3.2M9 10.4v3.2M14 15.4v3.2',
    turn: 'M18.5 12a6.5 6.5 0 1 1-2-4.7M17 3.5v4h-4',
    close: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
    send: 'M5 12h13M12.5 6.5 18 12l-5.5 5.5',
    sound: 'M5 10v4h3l4 3.5v-11L8 10zM15.5 9.5a4 4 0 0 1 0 5M17.8 7a7 7 0 0 1 0 10',
    up: 'M6 14.5l6-6 6 6', down: 'M6 9.5l6 6 6-6'
};
const icon = name => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', ICONS[name]); s.append(p); return s; };
const button = (name, label, className = '') => { const b = el('button', className); b.type = 'button'; b.append(icon(name), el('span', '', label)); return b; };
const saved = { get(key) { try { return localStorage.getItem(key); } catch { return null; } }, set(key, value) { try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* 无痕模式 */ } } };

/** 登录：拿到通行证，过期了自己换。card.sign 是请卡片签名；没有卡片时用网址里带来的、上次留下的，或者 DragonClaw 的登录。 */
function createPass({ base, card }) {
    let pass = null, asking = null;
    const post = async (path, body, headers = {}) => {
        const response = await fetch(base + path, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body || {}) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw Object.assign(new Error(data.error || `HTTP ${response.status}`), { status: response.status });
        return data;
    };
    const keep = data => { pass = data; if (!card) saved.set(PASS, JSON.stringify(data)); return data; };
    async function obtain(fresh) {
        if (card) {
            const { nonce } = await post('/api/device/web/challenge');
            return keep(await post('/api/device/web/open', { nonce, signature: await card.sign(nonce) }));
        }
        const id = new URLSearchParams(location.search).get('id');   // 从「硬件设备」里点开的那一台
        const given = /^#(dcw_\w+)$/.exec(location.hash)?.[1];
        if (location.hash) history.replaceState(null, '', location.pathname + location.search);
        const before = given ? { token: given } : id ? null : JSON.parse(saved.get(PASS) || 'null');
        if (before && !fresh) {
            try { return keep(await post('/api/device/web/renew', {}, { Authorization: `Bearer ${before.token}` })); } catch (error) { if (error.status !== 401) throw error; }
            saved.set(PASS, null);
        }
        const login = saved.get('tools_token');
        try { return keep(await post('/api/device-web', id ? { id } : {}, login ? { Authorization: `Bearer ${login}` } : {})); } catch (error) {
            if (error.status === 401 || error.status === 403) throw Object.assign(new Error('请在卡片上打开「网页」，再扫一次码。或者先登录 DragonClaw，再打开这里。'), { login: true });
            throw error;
        }
    }
    const get = fresh => asking ||= obtain(fresh).finally(() => { asking = null; });
    return {
        get, info: () => pass,
        async request(path, options = {}) {
            const send = () => fetch(base + path, { ...options, headers: { ...options.headers, Authorization: `Bearer ${pass.token}` } });
            if (!pass) await get();
            const response = await send();
            if (response.status !== 401) return response;
            await get(true);
            return send();
        }
    };
}

/** 主界面翻页：跟着手指走，松手后滑过去或弹回来。 */
function createTurner(screen, engine) {
    const WIDTH = 240;
    let now = null, frame = 0;
    const stop = () => { cancelAnimationFrame(frame); frame = 0; now = null; screen.slide(null); };
    const begin = () => { stop(); engine().peek(0); now = { from: screen.copy(), pages: {}, at: 0 }; };
    const page = way => {
        if (!(way in now.pages)) { now.pages[way] = engine().peek(way) ? screen.copy() : null; engine().peek(0); }
        return now.pages[way];
    };
    const show = at => { now.at = at; screen.slide({ from: now.from, to: at ? page(at < 0 ? 1 : -1) : null, at }); };
    const settle = (target, speed = 0) => {
        const start = now.at, far = Math.abs(target - start), began = performance.now();
        const lasts = Math.max(120, Math.min(300, speed > 0.2 ? far / speed * 2 : 300));
        const run = time => {
            const t = Math.max(0, Math.min(1, (time - began) / lasts));
            if (t >= 1 || !engine()?.view.home) { stop(); return; }
            show(start + (target - start) * (1 - (1 - t) ** 3) || 0);
            frame = requestAnimationFrame(run);
        };
        frame = requestAnimationFrame(run);
    };
    return {
        begin,
        move(dx) {
            if (!now) return;
            if (!engine().view.home) { stop(); return; }
            show(dx && !page(dx < 0 ? 1 : -1) ? Math.sign(dx) * WIDTH * 0.3 * (1 - 1 / (Math.abs(dx) / WIDTH + 1)) : Math.max(-WIDTH, Math.min(WIDTH, dx)));   // 到头了越拉越紧
        },
        /** speed：松手时每毫秒走多少，往左是负的。 */
        end(speed) {
            if (!now) return;
            const way = now.at < 0 ? 1 : -1, along = speed * -way;
            if (now.at && page(way) && (along > 0.25 || (Math.abs(now.at) > WIDTH / 4 && along > -0.1))) { engine().swipe(way > 0 ? 0 : 1); settle(-way * WIDTH, along); }
            else settle(0);
        },
        /** 一下翻一页：滚轮、键盘、上下滑。 */
        go(way) { begin(); if (page(way)) { engine().swipe(way > 0 ? 0 : 1); settle(-way * WIDTH, 1.2); } else stop(); }
    };
}

/** 松手时的速度：最后 90 毫秒里每毫秒走多少；停住了再松手就是 0。 */
const speedOf = (trail, time) => {
    const last = trail.at(-1), first = trail.find(point => last.time - point.time < 90) || last;
    return time - last.time > 80 || last === first ? 0 : (last.at - first.at) / (last.time - first.time);
};

/** 清单上下滚：跟着手指走，松手后慢慢停下，到头了拉得动一点、松手弹回来。和手机自己的列表一样的算法。 */
function createScroller(engine) {
    const TALL = 236, SLOW = 0.998, SPRING = 0.0125;    // 一屏多高；每毫秒慢下来多少；弹回来多快
    const stretch = over => (1 - 1 / (over * 0.55 / TALL + 1)) * TALL, unstretch = seen => (1 / (1 - Math.min(seen, TALL * 0.9) / TALL) - 1) * TALL / 0.55;
    let frame = 0, from = 0, rest = 0;
    const stop = () => { const was = frame; cancelAnimationFrame(frame); clearTimeout(rest); frame = 0; return Boolean(was); };
    const settle = at => { stop(); engine().scrollTo(at, true); };
    // place(过了多少毫秒, 能滚到哪里) → 位置，null = 到了
    const play = (place, after) => {
        const began = performance.now();
        const run = () => {
            const scroll = engine()?.scroll;
            if (!scroll) { stop(); return; }             // 换到别的画面了
            const at = place(performance.now() - began);
            if (at === null) { frame = 0; after(scroll); return; }
            engine().scrollTo(at, false);
            frame = requestAnimationFrame(run);
        };
        stop();
        frame = requestAnimationFrame(run);
    };
    const spring = (at, speed, goal) => {
        const off = at - goal, push = speed + SPRING * off;
        play(t => { const now = (off + push * t) * Math.exp(-SPRING * t); return t > 60 && Math.abs(now) < 0.3 ? null : goal + now; }, () => settle(goal));
    };
    return {
        stop,
        begin() {
            stop();
            const { at, max } = engine().scroll;
            from = at < 0 ? -unstretch(-at) : at > max ? max + unstretch(at - max) : at;
        },
        /** moved：手指从开始到现在走了多少，往上是负的。 */
        move(moved) {
            const scroll = engine().scroll, to = from - moved;
            if (scroll) engine().scrollTo(to < 0 ? -stretch(-to) : to > scroll.max ? scroll.max + stretch(to - scroll.max) : to, false);
        },
        /** 松手。speed：每毫秒滚多少，往后是正的。 */
        end(speed) {
            if (!engine().scroll) return;
            const { at, max } = engine().scroll, rate = Math.log(SLOW);
            if (at < 0 || at > max) { spring(at, speed * 0.3, at < 0 ? 0 : max); return; }
            if (Math.abs(speed) < 0.03) { settle(at); return; }
            let hit = null;
            play(t => {
                const now = speed * SLOW ** t, on = at + (now - speed) / rate;
                if (on < 0 || on > max) { hit = { goal: on < 0 ? 0 : max, now }; return null; }
                return Math.abs(now) < 0.012 ? null : on;
            }, scroll => { if (hit) spring(hit.goal, hit.now, hit.goal); else settle(scroll.at); });
        },
        /** 滚轮和触控板：系统已经带了惯性，照着走就行。 */
        wheel(by) {
            const { at, max } = engine().scroll;
            stop();
            engine().scrollTo(Math.max(0, Math.min(max, at + by)), false);
            rest = setTimeout(() => { const scroll = engine()?.scroll; if (scroll) settle(scroll.at); }, 150);
        }
    };
}

/** 手指和鼠标在屏幕上的动作。 */
function listenPointer(canvas, screen, engine, { onVolume }) {
    const HOLD_MS = 480, STEP = 34;
    let touch = null;
    const turner = createTurner(screen, engine), scroller = createScroller(engine), swipe = way => { if (engine().view.home) turner.go(way === 0 || way === 2 ? 1 : -1); else engine().swipe(way); };
    const direction = (dx, dy) => Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 0 : 1) : (dy < 0 ? 2 : 3);
    const finish = event => {
        if (!touch || touch.id !== event.pointerId) return;
        const t = touch;
        touch = null;
        clearTimeout(t.timer);
        if (t.key >= 0) engine().key(t.key, false);
        else if (t.dragging) engine().drop();
        else if (t.trail) {
            const speed = speedOf(t.trail, event.timeStamp);
            if (t.list) scroller.end(-speed); else turner.end(speed);
        }
        else if (t.caught) scroller.end(0);
        else if (!t.used && event.type === 'pointerup') engine().tap(t.x, t.y);
    };
    canvas.addEventListener('pointerdown', event => {
        if (!engine() || touch || event.button) return;
        event.preventDefault();
        canvas.setPointerCapture(event.pointerId);
        const caught = scroller.stop();      // 正在滚：按住就停，这一下不算点
        const { x, y } = screen.at(event), key = engine().zone(x, y), t = touch = { id: event.pointerId, x, y, fromX: x, fromY: y, key, used: false, dragging: false, axis: -1, caught };
        if (caught) return;
        if (key >= 0) { engine().key(key, true); return; }
        t.dragging = engine().drag(x, y);
        if (t.dragging) { t.used = true; return; }
        t.timer = setTimeout(() => {
            if (touch !== t || t.used) return;
            t.used = true;
            navigator.vibrate?.(12);
            if (!engine().hold(t.x, t.y)) { t.key = KEY.ok; engine().key(KEY.ok, true); }
        }, HOLD_MS);
    });
    canvas.addEventListener('pointermove', event => {
        const t = touch;
        if (!t || t.id !== event.pointerId || t.key >= 0) return;
        const { x, y } = screen.at(event);
        if (t.dragging) { for (const step of event.getCoalescedEvents?.().slice(-4, -1) || []) { const on = screen.at(step); engine().drag(on.x, on.y); } engine().drag(x, y); return; }
        const dx = x - t.fromX, dy = y - t.fromY;
        if (!t.used && Math.abs(dx) > 7 && Math.abs(dx) > Math.abs(dy) && engine().view.home) {
            clearTimeout(t.timer);
            t.used = true; t.trail = []; t.fromX = x;
            turner.begin();
        }
        if (!t.used && Math.max(Math.abs(dx), Math.abs(dy)) > (t.caught ? 2 : 6) && engine().scroll) {
            clearTimeout(t.timer);
            t.used = true;
            if (Math.abs(dx) > Math.abs(dy) && !t.caught) { t.idle = true; return; }        // 清单里横着滑没有用处
            t.trail = []; t.list = true;
            scroller.begin();
        }
        if (t.idle) return;
        if (t.trail) {
            // 位置要带小数，不然慢慢拖时一格一格地跳
            const rect = canvas.getBoundingClientRect(), at = t.list ? event.clientY / rect.height * 320 : event.clientX / rect.width * 240;
            t.start ??= at;
            t.trail.push({ at, time: event.timeStamp });
            if (t.trail.length > 20) t.trail.shift();
            (t.list ? scroller : turner).move(at - t.start);
            return;
        }
        if (Math.max(Math.abs(dx), Math.abs(dy)) < (t.used ? STEP : 20)) return;
        const way = direction(dx, dy), first = !t.used, view = t.view ||= engine().view;   // 滑到一半换了台、开了别的，也按开始时的算
        clearTimeout(t.timer);
        t.used = true;
        // 翻页一次只翻一页；游戏一路滑一路算；列表跟着手指走
        const free = view.touch && !view.tv;
        if (!first && view.tv && (way > 1 || t.axis > 1)) return;                    // 电视：一次只换一个台，音量跟着手指走
        if (!first && !free && !view.tv && (way < 2 || t.axis < 2)) return;
        if (!free && !view.tv && !first && Math.abs(dy) < 90) return;
        t.fromX = x; t.fromY = y;
        if (first) t.axis = way;
        if (view.tv && way < 2) onVolume(way === 1 ? 6 : -6);   // 电视正着看时，上下滑是音量
        else swipe(way);
    });
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    let turned = 0, quiet = 0;
    canvas.addEventListener('wheel', event => {
        event.preventDefault();
        if (!engine()) return;
        if (engine().scroll) {
            if (!touch) scroller.wheel(event.deltaY * (event.deltaMode ? 16 : 1) / canvas.getBoundingClientRect().height * 320);
            return;
        }
        const now = performance.now(), d = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY, across = d === event.deltaX && d;
        if (now - quiet > 250) turned = 0;
        quiet = now;
        turned += d;
        if (Math.abs(turned) < 60) return;
        const next = turned > 0;
        turned = 0;
        swipe(across ? (next ? 0 : 1) : (next ? 2 : 3));
    }, { passive: false });
    return { swipe };
}

const KEYS = { ArrowUp: KEY.up, ArrowDown: KEY.down, Enter: KEY.ok, ' ': KEY.ok };
function listenKeyboard(engine, swipe) {
    const editing = target => target.closest?.('input,textarea,select,button,a,[contenteditable]');
    addEventListener('keydown', event => {
        if (!engine() || event.metaKey || event.ctrlKey || event.altKey || editing(event.target)) return;
        const arrows = { ArrowLeft: 1, ArrowRight: 0, ArrowUp: 3, ArrowDown: 2 };
        if (event.key === 'Escape' || event.key === 'Backspace') engine().home();
        else if (event.key in arrows && engine().view.arrows) engine().swipe({ ArrowLeft: 0, ArrowRight: 1, ArrowUp: 2, ArrowDown: 3 }[event.key]);
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { if (engine().view.tv) engine().swipe(event.key === 'ArrowRight' ? 2 : 3); else swipe(arrows[event.key]); }
        else if (event.key in KEYS) { if (!event.repeat) engine().key(KEYS[event.key], true); }
        else return;
        event.preventDefault();
    });
    addEventListener('keyup', event => { if (engine() && event.key in KEYS) engine().key(KEYS[event.key], false); });
    addEventListener('blur', () => { if (engine()) for (const key of Object.values(KEY)) engine().key(key, false); });
}

/** 图标：颜色底加白色图案，和卡片桌面上的一样。 */
function drawIcon(item, screen) {
    const box = el('span', 'cw-app-icon');
    box.style.background = item.color;
    if (!item.glyph) { box.append(icon('type')); return box; }
    const from = screen.icon(item.glyph, Math.round(30 * Math.min(4, devicePixelRatio || 1))), canvas = el('canvas');
    canvas.width = canvas.height = from.width;
    canvas.getContext('2d').drawImage(from, 0, 0);
    box.append(canvas);
    return box;
}

/**
 * base：DragonClaw 的地址（同一个网站时是空的）。
 * card：在卡片自己的网页里时给：{ sign(nonce), panel（管理功能的元素）, show(on)（管理功能露出来、收起来） }。
 */
export async function start({ base, card = null }) {
    const pass = createPass({ base, card }), screen = createScreen();
    let engine = null, theater = false, starting = false;
    const root = el('div', 'cw');
    root.classList.toggle('has-card', Boolean(card));

    // —— 卡片 ——
    const stage = el('main', 'cw-stage'), frame = el('div', 'cw-screen'), cover = el('div', 'cw-cover');
    const cry = el('p'), bar = el('div', 'cw-bar'), fill = el('i'), again = el('button', 'cw-button', '再试一次');
    bar.append(fill);
    again.type = 'button';
    cover.append(cry, bar, again);
    const leave = button('close', '退出全屏', 'cw-leave');
    const spin = button('turn', '旋转画面', 'cw-leave cw-spin');
    frame.append(screen.canvas, cover, leave, spin);
    const cue = el('div', 'cw-cue');
    cue.setAttribute('role', 'status');
    const say = (text, action) => {
        clearTimeout(say.timer);
        cue.replaceChildren(text ? el('span', '', text) : '');
        if (action) cue.append(action);
        cue.classList.toggle('on', Boolean(text));
        if (text) say.timer = setTimeout(() => say(''), action ? 9000 : 3200);
    };

    // —— 按钮 ——
    const dock = el('div', 'cw-dock');
    const home = button('home', '主页'), type = button('type', '打字'), talk = button('mic', '按住说话', 'cw-talk'), full = button('full', '全屏'), more = button('more', card ? '管理' : '更多', 'cw-more');
    dock.append(home, type, talk, full, more);
    const ask = el('form', 'cw-ask'), question = el('input'), send = button('send', '发送');
    question.placeholder = '问点什么…';
    question.maxLength = 180;
    question.enterKeyHint = 'send';
    question.setAttribute('aria-label', '打字提问');
    send.type = 'submit';
    ask.append(question, send);
    ask.hidden = true;
    const keys = el('div', 'cw-keys');
    for (const [name, label, key] of [['up', '上键', KEY.up], ['', 'OK', KEY.ok], ['down', '下键', KEY.down]]) {
        const b = name ? button(name, label) : el('button', 'cw-ok', 'OK');
        b.type = 'button';
        const press = on => event => { event.preventDefault(); engine?.key(key, on); };
        b.addEventListener('pointerdown', event => { b.setPointerCapture(event.pointerId); press(true)(event); });
        b.addEventListener('pointerup', press(false));
        b.addEventListener('pointercancel', press(false));
        b.addEventListener('contextmenu', event => event.preventDefault());
        keys.append(b);
    }
    stage.append(frame, cue, ask, keys, dock);

    // —— 右边（手机上从下面滑出来）——
    const side = el('aside', 'cw-side'), head = el('div', 'cw-tabs'), done = button('close', '收起', 'cw-done');
    const tabs = {}, panels = {};
    const addTab = (id, label, panel) => {
        const b = el('button', '', label);
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.addEventListener('click', () => pick(id));
        tabs[id] = b; panels[id] = panel;
        head.append(b); side.append(panel);
    };
    head.setAttribute('role', 'tablist');
    side.append(head);
    const apps = el('div', 'cw-apps'), options = el('div', 'cw-options');
    let picked = '';
    const wide = matchMedia('(min-width:900px)');
    const shown = () => wide.matches || root.classList.contains('open');
    const update = () => card?.show(shown() && picked === 'manage');
    function pick(id) {
        picked = id;
        for (const name in tabs) { tabs[name].setAttribute('aria-selected', name === id); panels[name].hidden = name !== id; }
        update();
    }
    const open = on => { root.classList.toggle('open', on); update(); };
    addTab('apps', '应用', apps);
    if (card) { card.panel.classList.add('cw-manage'); addTab('manage', '管理', card.panel); }
    addTab('options', '网页', options);
    head.append(done);
    done.addEventListener('click', () => open(false));
    wide.addEventListener('change', update);

    // —— 网页自己的设置 ——
    const row = (label, control, note) => { const r = el('label', 'cw-row'); r.append(el('span', '', label), control); if (note) r.append(el('small', '', note)); options.append(r); return r; };
    const volume = el('input');
    volume.type = 'range'; volume.max = 100; volume.step = 5;
    row('音量', volume, '只管这个网页，不影响卡片。');
    const showKeys = el('input');
    showKeys.type = 'checkbox';
    showKeys.checked = saved.get('card:keys') === '1';
    const placeKeys = () => { root.classList.toggle('keys', showKeys.checked); saved.set('card:keys', showKeys.checked ? '1' : null); fit(); };
    row('显示上、OK、下三个键', showKeys, '和卡片上的按键一样，可以按住。');
    const about = el('p', 'cw-about', '点图标打开，左右滑翻页，按住屏幕等于按住 OK。电脑上还可以用方向键、回车和 Esc（回主页）。');
    const version = el('p', 'cw-about');
    const canTalk = el('button', 'cw-button', '打开能说话的网址');
    canTalk.type = 'button';
    canTalk.hidden = true;
    options.append(canTalk, about, version);
    const secure = () => { const { publicUrl, token } = pass.info() || {}; if (publicUrl?.startsWith('https://')) window.open(`${publicUrl}/card/#${token}`, '_blank'); };
    canTalk.addEventListener('click', secure);

    root.append(stage, side);
    document.body.append(root);

    // —— 大小和方向 ——
    // 竖着的手机全屏看电视：0 往一边横，1 往另一边横，2 正着。记在这台手机上。手机自己横过来时总是正的
    let tv = false, lie = Number(saved.get('card:tv-turn')) % 3 || 0;
    function fit() {
        const turn = tv && (!theater || innerWidth > innerHeight || lie === 2);
        root.classList.toggle('turned', turn);
        root.classList.toggle('tv', tv);
        root.classList.toggle('theater', theater);
        screen.fit(turn, tv && theater, tv && !turn && lie === 1);
    }
    new ResizeObserver(fit).observe(frame);
    const setTheater = on => {
        theater = on;
        if (on) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
        else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        fit();
        if (on && tv && innerWidth < innerHeight && lie !== 2) say('把手机横过来看，方向不对点旋转');
    };
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && theater) { theater = false; fit(); } });

    // —— 接上 ——
    let volumeAt = -1;
    const setVolume = percent => { if (engine) { engine.volume = Math.max(0, Math.min(100, percent)); volume.value = engine.volume; } };
    const nudge = by => { setVolume(engine.volume + by); say(`音量 ${engine.volume}%`); };
    const { swipe } = listenPointer(screen.canvas, screen, () => engine, { onVolume: nudge });
    listenKeyboard(() => engine, swipe);
    volume.addEventListener('input', () => setVolume(Number(volume.value)));
    showKeys.addEventListener('change', placeKeys);
    placeKeys();
    home.addEventListener('click', () => { engine?.home(); open(false); });
    full.addEventListener('click', () => setTheater(true));
    leave.addEventListener('click', () => setTheater(false));
    spin.addEventListener('click', () => { lie = (lie + 1) % 3; saved.set('card:tv-turn', lie ? String(lie) : null); fit(); });
    more.addEventListener('click', () => { if (!root.classList.contains('open')) pick(card ? 'manage' : 'apps'); open(!root.classList.contains('open')); });
    type.addEventListener('click', () => { ask.hidden = !ask.hidden; root.classList.toggle('asking', !ask.hidden); if (!ask.hidden) question.focus(); });
    ask.addEventListener('submit', event => {
        event.preventDefault();
        const text = question.value.trim();
        if (!text || !engine) return;
        engine.unlock();
        engine.ask(text);
        question.value = '';
        if (!wide.matches) { ask.hidden = true; root.classList.remove('asking'); question.blur(); }
    });
    const louder = () => { const b = el('button', 'cw-button', '调到 60%'); b.type = 'button'; b.addEventListener('click', () => { setVolume(60); say(''); }); return b; };
    const noMic = () => {
        const go = el('button', 'cw-button', '打开能说话的网址');
        go.type = 'button';
        go.addEventListener('click', secure);
        const possible = !isSecureContext && pass.info()?.publicUrl;
        say(isSecureContext ? '这个浏览器不能用麦克风，请打字问。' : possible ? '录音和说话要用加密网址，浏览器才给用麦克风。' : '这个网址不能用麦克风，请打字问。', possible ? go : null);
    };
    talk.addEventListener('pointerdown', event => {
        event.preventDefault();
        if (!engine) return;
        if (!engine.micPossible) { noMic(); return; }
        talk.setPointerCapture(event.pointerId);
        engine.unlock();
        open(false);
        talk.classList.add('on');
        engine.talk(true);
    });
    const letGo = () => { if (talk.classList.contains('on')) { talk.classList.remove('on'); engine?.talk(false); } };
    talk.addEventListener('pointerup', letGo);
    talk.addEventListener('pointercancel', letGo);
    talk.addEventListener('contextmenu', event => event.preventDefault());
    for (const kind of ['pointerdown', 'pointerup', 'keydown']) addEventListener(kind, () => engine?.unlock(), { capture: true, passive: true });

    const showApps = () => apps.replaceChildren(...engine.desk().map(item => {
        const b = el('button');
        b.type = 'button';
        b.append(drawIcon(item, screen), el('span', '', item.name));
        b.addEventListener('click', () => { engine.open(item.id); open(false); });
        return b;
    }));

    const fail = (text, retry = true) => { cry.textContent = text; bar.hidden = true; again.hidden = !retry; cover.hidden = false; };
    again.addEventListener('click', () => run());
    async function run() {
        if (starting) return;
        starting = true;
        cry.textContent = '正在打开卡片…';
        bar.hidden = cover.hidden = false;
        again.hidden = true;
        fill.style.width = '4%';
        try {
            await pass.get();
            engine?.close();
            engine = await createEngine({
                request: pass.request,
                screen,
                onProgress: part => { fill.style.width = `${4 + part * 96}%`; },
                onBacklight: percent => { screen.canvas.style.opacity = percent ? '' : '0'; },   // 亮度归手机管，只认关屏
                onRestart: () => { engine = null; run(); },
                onNoMic: () => noMic(),
                onQuiet: () => say('这个网页的音量是 0，听不到声音。', louder()),
                onCrash: () => { engine = null; fail('卡片停下来了。'); }
            });
            cover.hidden = true;
            version.textContent = `程序 ${engine.version}，直接连 DragonClaw，不经过卡片。`;
            canTalk.hidden = isSecureContext || !pass.info()?.publicUrl;
            volume.value = engine.volume;
            engine.onDesk(showApps);
            setTimeout(() => engine?.prefetch(), 2500);
        } catch (error) {
            console.error('[card]', error);
            fail(error instanceof TypeError ? '连不上 DragonClaw，请检查网络。' : error.message, true);
        }
        starting = false;
        root.dispatchEvent(new CustomEvent('card-ready'));
    }
    // 画面换了方向、音量被卡片里的按键改了：跟上
    setInterval(() => {
        if (!engine || document.hidden) return;
        const now = engine.view.tv, level = engine.volume;
        if (now !== tv) { tv = now; fit(); }
        root.classList.toggle('silent', engine.soundLocked());
        if (level !== volumeAt && document.activeElement !== volume) volume.value = volumeAt = level;
    }, 120);

    // 发布了新固件，这里也跟着换：停在主页、没在用的时候重新打开一次
    let touched = 0, checked = Date.now();
    addEventListener('pointerdown', () => { touched = Date.now(); }, { capture: true, passive: true });
    async function renew() {
        const quiet = () => engine && engine.view.home && !engine.view.busy && !shownOnPhone() && Date.now() - touched > 20000;
        if (document.hidden || Date.now() - checked < 5 * 60000 || !quiet()) return;
        checked = Date.now();
        if (await engine.outdated() && quiet()) location.reload();       // 网页自己也可能换了，整个重开
    }
    const shownOnPhone = () => root.classList.contains('open');
    setInterval(renew, 15000);

    // 电量和倾斜用这台手机的；苹果要先问人，就不用了
    navigator.getBattery?.().then(battery => { const tell = () => engine?.battery(Math.round(battery.level * 100), battery.charging); battery.addEventListener('levelchange', tell); battery.addEventListener('chargingchange', tell); setInterval(tell, 30000); setTimeout(tell, 3000); }).catch(() => {});
    if (typeof DeviceMotionEvent !== 'undefined' && !DeviceMotionEvent.requestPermission) {
        addEventListener('devicemotion', ({ accelerationIncludingGravity: g }) => { if (g?.x != null) engine?.tilt(g.x * -102, g.y * -102, g.z * -102); });
    }
    navigator.wakeLock && document.addEventListener('visibilitychange', () => keepAwake());
    async function keepAwake() { try { if (!document.hidden) await navigator.wakeLock?.request('screen'); } catch { /* 不给就算了 */ } }
    keepAwake();

    pick(card && !wide.matches ? 'manage' : 'apps');
    await run();
    return { root, ok: Boolean(engine), debug: () => engine };
}
