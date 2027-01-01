// 键鼠遥控的网页：手机当触控板和键盘，电脑上点一下就把这台的键盘鼠标借过去。协议见 backend/models/device-hid.js。
'use strict';
const $ = id => document.getElementById(id), app = $('app'), pad = $('pad'), field = $('keys'), ghost = $('ghost');
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e; };
const store = { get: key => { try { return localStorage.getItem(`hid.${key}`); } catch { return null; } }, set: (key, value) => { try { localStorage.setItem(`hid.${key}`, value); } catch { /* 无痕模式 */ } } };
const svg = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d); s.append(p); return s; };
$('gear').append(svg('M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5'));
const mouse = matchMedia('(hover:hover) and (pointer:fine)').matches;

let sayTimer; const say = text => { $('say').textContent = text; $('say').classList.add('on'); clearTimeout(sayTimer); sayTimer = setTimeout(() => $('say').classList.remove('on'), 3200); };
const prefs = { mac: (store.get('mac') ?? '1') === '1', speed: Number(store.get('speed')) || 2, flip: (store.get('flip') ?? '0') === '1' };

// ---------------------------------------------------------------- 送出去
let ws, state = {}, wait = 500;
const ready = () => state.online && state.ble === 'ready' && !state.paused && ws?.readyState === 1;
const send = m => { if (ready()) ws.send(JSON.stringify(m)); };
const CTRL = 1, SHIFT = 2, ALT = 4, CMD = 8;
const sticky = new Map(), held = new Map();   // 点亮的修饰键 → 1 用一次 / 2 锁住；正按着的键 → 它的修饰键
let real = 0, buttons = 0, media = 0, sentKeys = '';
const mods = () => [...sticky.keys()].reduce((a, b) => a | b, real);
function keys(force) {
    let m = mods(); const list = [...held.keys()].slice(0, 6);
    for (const extra of held.values()) m |= extra;
    const text = `${m},${list}`;
    if (!force && text === sentKeys) return;
    sentKeys = text; send({ a: 'k', m, k: list });
}
const once = () => { let spent = false; for (const [bit, how] of sticky) if (how === 1) { sticky.delete(bit); spent = true; } if (spent) drawMods(); };
const down = (key, extra = 0) => { held.set(key, extra); keys(); };
const up = key => { if (!held.delete(key)) return; if (!held.size) once(); keys(); };
const tap = (key, extra) => { down(key, extra); up(key); };
let mx = 0, my = 0, sx = 0, sy = 0, queued = false;
function flush() {
    queued = false;
    const x = Math.trunc(mx), y = Math.trunc(my), w = Math.trunc(sy), h = Math.trunc(sx);
    if (!(x || y || w || h)) return;
    mx -= x; my -= y; sy -= w; sx -= h;
    send({ a: 'm', b: buttons, x, y, w, h });
}
const soon = () => { if (!queued) { queued = true; requestAnimationFrame(flush); } };
const press = bits => { flush(); buttons = bits; send({ a: 'm', b: bits }); };
const click = bit => { press(buttons | bit); press(buttons & ~bit); once(); keys(); };
const letGo = () => { real = buttons = media = 0; held.clear(); sentKeys = ''; send({ a: 'x' }); };
// 按着不放时不断告诉卡片还按着；断了它会自己松开
setInterval(() => { if (held.size || real) keys(true); if (buttons) send({ a: 'm', b: buttons }); if (media) send({ a: 'c', u: media }); }, 400);

// ---------------------------------------------------------------- 触控板
const fingers = new Map(); let most = 0, moved = 0, began = 0, lastTap = 0, dragging = false, holdTimer;
const SPEED = [0, .9, 1.5, 2.4];
/** 慢的时候准，快的时候走得远。 */
function glide(dx, dy, dt) { const v = Math.hypot(dx, dy) / Math.max(dt, 4), gain = SPEED[prefs.speed] * (.7 + Math.min(2.4, v * 1.3)); mx += dx * gain; my += dy * gain; soon(); }
// 内容跟着手指走：手指往下 = 往上看 = 正数。苹果默认开着"自然滚动"，会把滚轮反过来，所以先反一次
function roll(dx, dy) { const sign = (prefs.mac ? -1 : 1) * (prefs.flip ? -1 : 1); sy += dy / 9 * sign; sx -= dx / 9 * sign; soon(); }
pad.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse') return;
    event.preventDefault(); pad.setPointerCapture(event.pointerId); app.classList.add('touched');
    const now = event.timeStamp;
    if (!fingers.size) { most = moved = 0; began = now; if (now - lastTap < 280) { dragging = true; press(buttons | 1); } else holdTimer = setTimeout(() => { if (fingers.size === 1 && moved < 8 && !dragging) { dragging = true; press(buttons | 1); navigator.vibrate?.(15); } }, 550); }
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY, t: now }); most = Math.max(most, fingers.size);
    if (fingers.size > 1) clearTimeout(holdTimer);
});
pad.addEventListener('pointermove', event => {
    const f = fingers.get(event.pointerId); if (!f) return;
    const dx = event.clientX - f.x, dy = event.clientY - f.y, dt = event.timeStamp - f.t;
    Object.assign(f, { x: event.clientX, y: event.clientY, t: event.timeStamp }); moved += Math.hypot(dx, dy);
    if (fingers.size === 1 && most === 1) { if (moved > 3 || dragging) glide(dx, dy, dt); }
    else if (fingers.size === 2) roll(dx / 2, dy / 2);
});
const lift = event => {
    if (!fingers.delete(event.pointerId) || fingers.size) return;
    clearTimeout(holdTimer);
    const quick = event.type === 'pointerup' && event.timeStamp - began < 260 && moved < 10;
    if (dragging) { dragging = false; press(buttons & ~1); if (quick) { lastTap = 0; } return; }
    if (!quick) return;
    if (most === 1) { lastTap = event.timeStamp; click(1); } else if (most === 2) click(2); else if (most === 3) click(4);
};
pad.addEventListener('pointerup', lift); pad.addEventListener('pointercancel', lift);
for (const b of $('clicks').children) {
    const bit = Number(b.dataset.button), off = () => { if (!b.classList.contains('down')) return; b.classList.remove('down'); press(buttons & ~bit); once(); keys(); };
    b.addEventListener('pointerdown', event => { event.preventDefault(); b.setPointerCapture(event.pointerId); b.classList.add('down'); press(buttons | bit); });
    b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off);
    b.addEventListener('click', event => { if (event.detail === 0) click(bit); });   // 键盘和读屏
}

// ---------------------------------------------------------------- 借用这台电脑的键盘鼠标
const CODES = { Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48, Backslash: 49, Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56, CapsLock: 57, PrintScreen: 70, Insert: 73, Home: 74, PageUp: 75, Delete: 76, End: 77, PageDown: 78, ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82, NumpadEnter: 88, IntlBackslash: 100, ContextMenu: 101 };
for (let i = 0; i < 26; i++) CODES[`Key${String.fromCharCode(65 + i)}`] = 4 + i;
for (let i = 1; i <= 10; i++) { CODES[`Digit${i % 10}`] = 29 + i; CODES[`Numpad${i % 10}`] = 88 + i; }
for (let i = 1; i <= 12; i++) CODES[`F${i}`] = 57 + i;
const SIDES = { ControlLeft: 1, ShiftLeft: 2, AltLeft: 4, MetaLeft: 8, ControlRight: 16, ShiftRight: 32, AltRight: 64, MetaRight: 128 };
const grabbed = () => document.pointerLockElement === pad;
if (mouse) {
    pad.addEventListener('mousedown', event => {
        event.preventDefault(); pad.focus();
        if (!grabbed()) { if (ready()) pad.requestPointerLock?.()?.catch?.(() => {}); else say(statusText()); return; }
        press(buttons | [1, 4, 2, 8, 16][event.button]);
    });
    addEventListener('mouseup', event => { const bit = [1, 4, 2, 8, 16][event.button]; if (grabbed() && buttons & bit) press(buttons & ~bit); });
    pad.addEventListener('mousemove', event => { if (!grabbed()) return; mx += event.movementX * SPEED[prefs.speed] * .7; my += event.movementY * SPEED[prefs.speed] * .7; soon(); });
    pad.addEventListener('wheel', event => { event.preventDefault(); if (!grabbed()) return; const unit = event.deltaMode ? 1 : 1 / 30, sign = (prefs.mac ? 1 : -1) * (prefs.flip ? -1 : 1); sy += event.deltaY * unit * sign; sx -= event.deltaX * unit * sign; soon(); }, { passive: false });
    pad.addEventListener('contextmenu', event => event.preventDefault());
    document.addEventListener('pointerlockchange', () => { app.classList.toggle('grab', grabbed()); if (!grabbed()) letGo(); tip(); });
    document.addEventListener('pointerlockerror', () => say('这个窗口借不走鼠标，请用 Chrome 或 Edge 打开本页'));
    document.addEventListener('keydown', event => {
        if (!grabbed()) return;
        event.preventDefault();
        if (SIDES[event.code]) { real |= SIDES[event.code]; return keys(); }
        const key = CODES[event.code]; if (!key || event.repeat) return;
        // 苹果电脑按着 ⌘ 时收不到别的键松开，所以当场松开
        if (event.metaKey) tap(key); else down(key);
    });
    document.addEventListener('keyup', event => { if (!grabbed()) return; event.preventDefault(); if (SIDES[event.code]) { real &= ~SIDES[event.code]; keys(); } else if (CODES[event.code]) up(CODES[event.code]); });
}
addEventListener('blur', () => { if (held.size || real || buttons || media) letGo(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });

// ---------------------------------------------------------------- 打字：框里总留两个看不见的字，这样手机才肯报告"删除"
const REST = '\u200b\u200b'; let composing = false, echo = '';
const rest = () => { field.value = REST; field.setSelectionRange(2, 2); };
const show = text => { echo = text === null ? '' : (echo + text).replace(/\s+/g, ' ').slice(-24); ghost.textContent = echo || (mouse ? '在这里打字或粘贴，直接送到电脑' : '点这里打字，直接送到电脑'); ghost.classList.toggle('live', Boolean(echo)); };
function write(text) {
    if (!text) return;
    if (!ready()) return say(statusText());
    const m = mods(), key = text.length === 1 ? CODES[/[a-z]/i.test(text) ? `Key${text.toUpperCase()}` : `Digit${text}`] : 0;
    if (m && key) return tap(key);                                   // 点亮了 ⌘ 再打 c = ⌘C
    send({ a: 't', s: text }); show(text); once();
}
field.addEventListener('compositionstart', () => { composing = true; });
field.addEventListener('compositionend', () => { composing = false; const text = field.value.replace(/\u200b/g, ''); rest(); write(text); });
field.addEventListener('input', () => {
    if (composing) return;
    const value = field.value;
    if (value.length < REST.length) { rest(); tap(42); echo = echo.slice(0, -1); return show(''); }
    const text = value.replace(/\u200b/g, ''); rest(); write(text);
});
field.addEventListener('keydown', event => {
    if (composing || event.isComposing) return;
    const key = { Enter: 40, Tab: 43, Escape: 41, ArrowUp: 82, ArrowDown: 81, ArrowLeft: 80, ArrowRight: 79, Delete: 76 }[event.key];
    if (key) { event.preventDefault(); if (event.key === 'Enter') show(null); return tap(key, (event.shiftKey ? SHIFT : 0) | (event.altKey ? ALT : 0)); }
});
field.addEventListener('focus', () => { rest(); app.classList.toggle('typing', !mouse); });
field.addEventListener('blur', () => { app.classList.remove('typing'); show(null); });
document.addEventListener('selectionchange', () => { if (document.activeElement === field && !composing && field.selectionStart !== field.value.length) field.setSelectionRange(field.value.length, field.value.length); });
$('stop').addEventListener('click', letGo);

// ---------------------------------------------------------------- 按键
const MEDIA = { mute: 0xE2, quieter: 0xEA, louder: 0xE9, play: 0xCD, before: 0xB6, after: 0xB5, darker: 0x70, lighter: 0x6F };
const main = () => (prefs.mac ? CMD : CTRL);
// [名字, 键, 修饰键, 样子]；键是字符串时是媒体键
const BOARDS = {
    常用: () => [['Esc', 41], ['Tab', 43], ['Home', 74], ['↑', 82], ['End', 77], ['⌫', 42, 0, '', '退格'],
        ['空格', 44], ['Del', 76], ['←', 80, 0, '', '左'], ['↓', 81, 0, '', '下'], ['→', 79, 0, '', '右'], ['⏎', 40, 0, '', '回车']],
    快捷: () => { const c = main(); return [['复制', 6, c, 'wide'], ['粘贴', 25, c, 'wide'], ['撤销', 29, c, 'wide'], ['全选', 4, c, 'wide'],
        ['切换程序', 43, prefs.mac ? CMD : ALT, 'wide'], prefs.mac ? ['搜索', 44, CMD, 'wide'] : ['搜索', 22, CMD, 'wide'],
        prefs.mac ? ['截屏', 34, CMD | SHIFT, 'wide'] : ['截屏', 22, CMD | SHIFT, 'wide'], prefs.mac ? ['锁屏', 20, CTRL | CMD, 'wide'] : ['锁屏', 15, CMD, 'wide'], prefs.mac ? ['关窗口', 26, CMD, 'wide'] : ['关窗口', 61, ALT, 'wide']]; },
    功能键: () => Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, 58 + i]),
    媒体: () => [['上一首', 'before', 0, 'wide'], ['播放 / 暂停', 'play', 0, 'wide'], ['下一首', 'after', 0, 'wide'], ['静音', 'mute', 0, 'wide'], ['音量 −', 'quieter', 0, 'wide'], ['音量 +', 'louder', 0, 'wide'], ['变暗', 'darker', 0, 'half'], ['变亮', 'lighter', 0, 'half']]
};
function keycap([name, key, extra = 0, look = '', spoken = '']) {
    const b = el('button', { type: 'button', className: `key ${look}`, textContent: name }); if (spoken) b.setAttribute('aria-label', spoken);
    const on = () => { b.classList.add('down'); navigator.vibrate?.(8); if (!ready()) return say(statusText()); if (typeof key === 'string') { media = MEDIA[key]; send({ a: 'c', u: media }); } else down(key, extra); };
    const off = () => { if (!b.classList.contains('down')) return; b.classList.remove('down'); if (typeof key === 'string') { media = 0; send({ a: 'c', u: 0 }); } else up(key); };
    b.addEventListener('pointerdown', event => { event.preventDefault(); b.setPointerCapture(event.pointerId); on(); });
    b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off);
    b.addEventListener('click', event => { if (event.detail === 0) { on(); off(); } });
    return b;
}
let tab = Object.keys(BOARDS).includes(store.get('tab')) ? store.get('tab') : '常用';
function drawBoard() {
    $('board').replaceChildren(...BOARDS[tab]().map(keycap));
    $('tabs').replaceChildren(...Object.keys(BOARDS).map(name => { const b = el('button', { type: 'button', textContent: name, onclick: () => { tab = name; store.set('tab', name); drawBoard(); } }); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', name === tab); return b; }));
}
function drawMods() {
    const names = prefs.mac ? [['⌃ ctrl', CTRL], ['⌥ opt', ALT], ['⌘ cmd', CMD], ['⇧ shift', SHIFT]] : [['Ctrl', CTRL], ['Alt', ALT], ['Win', CMD], ['Shift', SHIFT]];
    $('mods').replaceChildren(...names.map(([name, bit]) => {
        const how = sticky.get(bit), b = el('button', { type: 'button', className: `key${how ? ' on' : ''}${how === 2 ? ' lock' : ''}`, textContent: name });
        b.setAttribute('aria-pressed', Boolean(how));
        // 点一下用一次，再点锁住，第三下松开。按下时不抢输入框的焦点，手机键盘才不会收起
        b.addEventListener('pointerdown', event => event.preventDefault());
        b.addEventListener('mousedown', event => event.preventDefault());
        b.addEventListener('click', () => { if (!how) sticky.set(bit, 1); else if (how === 1) sticky.set(bit, 2); else sticky.delete(bit); drawMods(); keys(); });
        return b;
    }));
}

// ---------------------------------------------------------------- 设置和状态
function pick(name, note, options, now, choose) {
    const group = el('div', { className: 'pick' }, ...options.map(([value, text]) => { const b = el('button', { type: 'button', textContent: text, onclick: () => { choose(value); drawMods(); drawBoard(); settings(); } }); b.setAttribute('aria-pressed', value === now); return b; }));
    return el('div', { className: 'row' }, el('span', {}, name, el('small', { textContent: note })), group);
}
const keep = (key, value) => { prefs[key] = value; store.set(key, key === 'speed' ? value : value ? '1' : '0'); };
function settings() {
    const shut = () => { $('sheet').hidden = true; $('gear').focus(); };
    $('sheet').hidden = false;
    const panel = el('div', { className: 'panel' }, el('h2', { textContent: '设置' }),
        pick('被控制的是', '决定修饰键和快捷键', [[true, 'Mac'], [false, 'Windows']], prefs.mac, v => { sticky.clear(); keep('mac', v); }),
        pick('指针速度', '', [[1, '慢'], [2, '中'], [3, '快']], prefs.speed, v => keep('speed', v)),
        pick('滚动方向', '滚反了就换一下', [[false, '正常'], [true, '反过来']], prefs.flip, v => keep('flip', v)),
        el('button', { type: 'button', className: 'done', textContent: '好了', onclick: shut }));
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '设置');
    $('sheet').replaceChildren(panel); $('sheet').onclick = event => { if (event.target === $('sheet')) shut(); }; $('sheet').onkeydown = event => { if (event.key === 'Escape') shut(); };
}
$('gear').addEventListener('click', settings);
function statusText() {
    if (!state.t) return '正在连接…';
    if (!state.online) return '卡片断开了，正在等它回来';
    if (state.paused) return '卡片上按了暂停，按 OK 继续';
    return { ready: '已连上电脑，可以操作', waiting: '在电脑的蓝牙里选 DragonClaw Remote', pairing: '正在连接电脑…', starting: '卡片正在打开蓝牙…', failed: '卡片的蓝牙没有打开' }[state.ble];
}
const tip = () => { $('tip').textContent = grabbed() ? '这台电脑的键盘鼠标借给那边了\n按 Esc 拿回来（要给那边按 Esc，用下面的按键）' : mouse ? '点一下这里，把这台电脑的键盘鼠标借过去' : '滑动移指针，点一下是左键\n两指点是右键，两指滑是滚动\n点两下按住，或长按，再滑是拖动'; };
function draw() {
    app.classList.toggle('ready', Boolean(ready()));
    $('status').textContent = state.left ? `正在打字，还剩 ${state.left} 个` : statusText();
    $('stop').hidden = !state.left;
}

// ---------------------------------------------------------------- 连接。二维码里的口令只能用一次，换来的通行证存在这台手机里
const TOKEN = /^[\w-]{22}$/, scanned = TOKEN.test(location.hash.slice(1)) ? location.hash.slice(1) : '';
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
let token = scanned || store.get('pass') || '', owner = !token, refused = '';
function over(text) { $('over').hidden = false; $('over').replaceChildren(el('h1', { textContent: '键鼠遥控' }), el('p', { textContent: text })); document.exitPointerLock?.(); }
function connect() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/hid/view`);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token }));
    ws.onmessage = ({ data }) => {
        const m = JSON.parse(data); wait = 500;
        if (m.t === 'pass') { token = m.pass; store.set('pass', token); }
        else if (m.t === 'say') say(m.text);
        else if (m.t === 'state') { const was = ready(); state = m; $('over').hidden = true; if (was && !ready()) { held.clear(); real = buttons = media = 0; sentKeys = ''; if (grabbed()) document.exitPointerLock(); } draw(); }
    };
    ws.onclose = ({ code, reason }) => {
        state = {}; draw();
        if (code === 4401) {
            const kept = store.get('pass');
            if (kept && kept !== token) { token = kept; return connect(); }
            store.set('pass', ''); token = ''; refused = reason; return find();
        }
        if (code >= 4400) { over(`${reason || '键鼠遥控已经关了'}\n\n要再用，在卡片上打开「键鼠」。`); if (owner) setTimeout(find, 4000); return; }
        setTimeout(connect, wait); wait = Math.min(8000, wait * 2);
    };
}
/** 登录了 DragonClaw 的主人不用扫码。 */
async function find() {
    const pass = (() => { try { return localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token'); } catch { return ''; } })();
    try {
        const r = await fetch('/api/device-gate', { credentials: 'same-origin', cache: 'no-store', headers: pass ? { Authorization: `Bearer ${pass}` } : {} });
        if (r.status === 401) { owner = false; return over(refused || '请扫卡片上的二维码。'); }
        const it = (await r.json()).hids?.[0]; if (it) { refused = ''; token = it.token; owner = true; return connect(); }
    } catch { /* 过会儿再问 */ }
    owner = true;
    over('还没有打开。\n在卡片上打开「键鼠」，这里会自动连上。'); setTimeout(find, 4000);
}
// iPhone 弹出键盘时页面不会变矮，只是看得见的部分变小了
const fit = () => { const v = window.visualViewport; if (!v || v.scale > 1.01) return; app.style.height = `${v.height}px`; app.style.transform = v.offsetTop ? `translateY(${v.offsetTop}px)` : ''; };
window.visualViewport?.addEventListener('resize', fit); window.visualViewport?.addEventListener('scroll', fit);
document.addEventListener('gesturestart', event => event.preventDefault());
rest(); show(null); tip(); drawMods(); drawBoard(); draw();
if (owner) find(); else connect();
