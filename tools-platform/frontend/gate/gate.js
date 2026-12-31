// 传送门的网页：像手机浏览器一样用服务器里的那个浏览器。画面、操作、协议见 backend/models/device-gate*.js。
// 滚动在这里先动，画面随后跟上；点到网页的输入框时，在手指的那一下里就把键盘叫出来（iOS 只认这个时候）。
'use strict';
const $ = id => document.getElementById(id), body = document.body, view = $('view'), stage = $('stage'), url = $('url'), ctx = view.getContext('2d', { alpha: false });
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k !== null && k !== undefined && k !== false)); return e; };
const PATHS = { back: 'M15 4l-8 8 8 8', next: 'M9 4l8 8-8 8', again: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6', stop: 'M6 6l12 12M18 6L6 18', more: 'M4 7h16M4 12h10M4 17h13', star: 'M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z', start: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', plus: 'M12 5v14M5 12h14', kbd: 'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8', search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20 20l-4.8-4.8', globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1', screen: 'M3 5h18v11H3zM9 20h6', wifi: 'M4 10a12 12 0 0 1 16 0M7 13.5a7.5 7.5 0 0 1 10 0M12 18h.01' };
const icon = (name, fill) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', PATHS[name]); if (fill) p.setAttribute('fill', 'currentColor'); s.append(p); return s; };
for (const id of ['back', 'next', 'again', 'more', 'star', 'start', 'kbd']) $(id).replaceChildren(icon(id));

const SITES = [['必应', 'https://www.bing.com', 6], ['百度', 'https://www.baidu.com', 0], ['Google', 'https://www.google.com', 2], ['维基百科', 'https://zh.wikipedia.org', 7], ['哔哩哔哩', 'https://m.bilibili.com', 4], ['知乎', 'https://www.zhihu.com', 0], ['微博', 'https://m.weibo.cn', 1], ['YouTube', 'https://m.youtube.com', 1], ['GitHub', 'https://github.com', 7], ['BBC 中文', 'https://www.bbc.com/zhongwen/simp', 3], ['测网速', 'https://fast.com', 5]];
const ENGINES = [['bing', '必应'], ['google', 'Google'], ['baidu', '百度']];
const store = { get: key => { try { return localStorage.getItem(`gate.${key}`); } catch { return null; } }, set: (key, value) => { try { localStorage.setItem(`gate.${key}`, value); } catch { /* 无痕模式 */ } } };
// 二维码里的口令只能用一次，换来的通行证存在这台手机里；网址里不留，转发出去的打不开
const TOKEN = /^[\w-]{22}$/, scanned = TOKEN.test(location.hash.slice(1)) ? location.hash.slice(1) : '';
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
let token = scanned || store.get('pass') || '', ws, state = {}, page = {}, probe = null, home = { marks: [], news: [] }, ended = '', wait = 500, desktop = false, engine = store.get('engine') || 'bing';
const thumbs = new Map();

let sayTimer; const say = text => { $('say').textContent = text; $('say').classList.add('on'); clearTimeout(sayTimer); sayTimer = setTimeout(() => $('say').classList.remove('on'), 2600); };
const act = (a, more = {}) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ a, ...more })); };
const can = () => state.control || (say('现在只能看。要操作，请在卡片上打开「可操作」'), false);
const host = address => { try { return new URL(address).host.replace(/^www\./, ''); } catch { return address; } };
const open = (text, fresh) => { if (!can()) return; leave(); act(fresh ? 'newtab' : 'go', { url: text, engine }); };

// ---------------------------------------------------------------- 画面
let W = 1, H = 1, frames = [], top0 = 0, zoom = 1, ox = 0, oy = 0, lift = 0, drawing = false, lastScroll = 0, order = Promise.resolve();
const draw = () => { if (!drawing) { drawing = true; requestAnimationFrame(() => { drawing = false; paint(); }); } };
const k = () => W / (page.pw || W);                                 // 网页的一个像素在这里多宽
function paint() {
    const d = view.width / W, now = frames.at(-1);
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = probe?.bg && !/, 0\)$|transparent/.test(probe.bg) ? probe.bg : '#fff'; ctx.fillRect(0, 0, view.width, view.height);
    if (!now) return;
    ctx.setTransform(d * zoom, 0, 0, d * zoom, d * ox, d * (oy - lift));
    const ph = W * now.bmp.height / now.bmp.width, up = probe?.top || 0, foot = probe?.foot || 0;
    for (const f of frames) {
        const move = (f.y - top0) * k(), still = f === now && Math.abs(move) < .5, a = still ? 0 : up, b = still ? 0 : foot, bh = f.bmp.height, h = W * bh / f.bmp.width;
        if (f !== now && Math.abs(move) >= h) continue;
        ctx.drawImage(f.bmp, 0, a * bh, f.bmp.width, (1 - a - b) * bh, 0, move + a * h, W, (1 - a - b) * h);
        if (f === now && !still) {                                   // 固定在顶上和底下的条不跟着动
            if (up) ctx.drawImage(f.bmp, 0, 0, f.bmp.width, up * bh, 0, 0, W, up * h);
            if (foot) ctx.drawImage(f.bmp, 0, (1 - foot) * bh, f.bmp.width, foot * bh, 0, ph - foot * h, W, foot * h);
        }
    }
}
const wipe = () => { for (const f of frames) f.bmp.close(); frames = []; };
async function frame(data) {
    const n = new DataView(data).getUint32(0), head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, n)));
    let bmp; try { bmp = await createImageBitmap(new Blob([new Uint8Array(data, 4 + n)], { type: 'image/jpeg' })); } finally { act('f'); }
    if (head.tab !== page.tab) return bmp.close();
    const last = frames.at(-1);
    if (last && (last.tab !== head.tab || last.x !== head.x || Math.abs(last.bmp.width / last.bmp.height - bmp.width / bmp.height) > .01)) wipe();
    const same = frames.findIndex(f => Math.abs(f.y - head.y) < 2); if (same >= 0) frames.splice(same, 1)[0].bmp.close();
    frames.push({ ...head, bmp }); if (frames.length > 7) frames.shift().bmp.close();
    if (!moving()) settle();
    draw();
}
// 手指停了以后，以真正的位置为准，轻轻靠过去
const moving = () => finger || glide || performance.now() - lastScroll < 450;
function settle() {
    const now = frames.at(-1); if (!now || moving()) return;
    const gap = now.y - top0; top0 = Math.abs(gap) < 1 || Math.abs(gap) > H * 3 ? now.y : top0 + gap * .35;
    draw(); if (top0 !== now.y) requestAnimationFrame(settle);
}
let sizeTimer;
function layout() {
    const v = window.visualViewport, app = $('app');
    if (v) { app.style.height = `${v.height}px`; app.style.transform = `translateY(${v.offsetTop}px)`; }
    body.classList.toggle('wide', innerWidth >= 760);
    const r = stage.getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1);
    W = Math.max(1, r.width); H = Math.max(1, r.height); view.width = Math.round(W * d); view.height = Math.round(H * d);
    clampView(); reveal(); paint();
    clearTimeout(sizeTimer); sizeTimer = setTimeout(tellSize, 250);
}
function tellSize() {
    if (document.hidden) return;
    if (body.classList.contains('typing') || body.classList.contains('editing')) return;
    if (window.visualViewport && visualViewport.height < document.documentElement.clientHeight * .75 && matchMedia('(pointer:coarse)').matches) return;   // 键盘还没收完，收完会再来一次
    act('screen', { w: W, h: H, dpr: Math.min(3, devicePixelRatio || 1), mobile: innerWidth < 760 || matchMedia('(pointer:coarse)').matches, dark: matchMedia('(prefers-color-scheme:dark)').matches });
}
function clampView() { ox = Math.min(0, Math.max(W * (1 - zoom), ox)); oy = Math.min(0, Math.max(H * (1 - zoom), oy)); }
/** 键盘挡住了输入框就把画面往上抬。 */
function reveal() {
    const box = typing && (probe?.focus || typing.box); lift = 0; if (!box) return;
    const ph = page.ph ? page.ph * k() : H, bottom = (box[1] + Math.min(box[3], .2)) * ph * zoom + oy + 16;
    if (bottom > H) lift = Math.min(bottom - H, Math.max(0, ph * zoom + oy - H));
}
const at = (cx, cy) => { const r = view.getBoundingClientRect(), ph = page.ph ? page.ph * k() : H; return { x: (cx - r.left - ox) / zoom / W, y: (cy - r.top - oy + lift) / zoom / ph }; };
const inside = (p, b) => p.x >= b[0] && p.x <= b[0] + b[2] && p.y >= b[1] && p.y <= b[1] + b[3];

// ---------------------------------------------------------------- 滚动、点、放大
let finger = null, glide = 0, owed = { x: .5, y: .5, dy: 0 }, scrollTimer = 0;
function roll(dy, p) {                                                // dy：网页像素
    const inner = probe?.inner.some(b => inside(p, b));
    if (!inner && probe) { const next = Math.min(probe.max, Math.max(0, top0 + dy)); if (next === top0 && Math.abs(dy) > .01) return false; dy = next - top0; top0 = next; draw(); }
    slim(dy); lastScroll = performance.now(); owed.x = p.x; owed.y = p.y; owed.dy += dy;
    if (!scrollTimer) scrollTimer = setTimeout(() => { scrollTimer = 0; const n = Math.round(owed.dy); if (n) { owed.dy -= n; act('scroll', { x: owed.x, y: owed.y, dy: n }); } setTimeout(settle, 500); }, 30);
    return true;
}
let slid = 0;
function slim(dy) { if (body.classList.contains('wide')) return; slid = Math.sign(dy) === Math.sign(slid) ? slid + dy : dy; const now = body.classList.contains('slim'); if ((slid > 60 && !now) || (slid < -40 && now)) { body.classList.toggle('slim', slid > 0); layout(); } }
function fling(v, p) {
    let last = performance.now();
    const step = now => { const dt = Math.min(40, now - last); last = now; v *= Math.exp(-dt / 325); if (Math.abs(v) < .02 || !roll(v * dt, p)) { glide = 0; setTimeout(settle, 460); return; } glide = requestAnimationFrame(step); };
    glide = requestAnimationFrame(step);
}
const halt = () => { cancelAnimationFrame(glide); glide = 0; };
// 点一下不能拦默认动作：iOS 只在它自己的 click 里准许弹键盘。滚动由 touch-action: none 关掉
let touched = 0, tapped = null;
view.addEventListener('touchstart', event => {
    touched = performance.now(); tapped = null; const was = glide; halt();
    if (event.touches.length === 2) { clearTimeout(finger?.hold); const [a, b] = event.touches; finger = { pinch: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), zoom, mode: 'pinch', mid: at((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2) }; return; }
    if (event.touches.length > 2) return;
    const t = event.touches[0], p = at(t.clientX, t.clientY);
    finger = { x: t.clientX, y: t.clientY, x0: t.clientX, y0: t.clientY, p, mode: was ? 'stop' : '', trail: [], hold: setTimeout(() => { if (finger && !finger.mode && state.control) { finger.mode = 'held'; act('hold', p); } }, 520) };
}, { passive: false });
view.addEventListener('touchmove', event => {
    event.preventDefault(); if (!finger) return;
    const r = view.getBoundingClientRect(), t = event.touches[0], now = performance.now();
    if (finger.mode === 'pinch') {
        if (event.touches.length < 2) return; const u = event.touches[1], x = (t.clientX + u.clientX) / 2 - r.left, y = (t.clientY + u.clientY) / 2 - r.top, ph = page.ph ? page.ph * k() : H;
        zoom = Math.min(5, Math.max(1, finger.zoom * Math.hypot(t.clientX - u.clientX, t.clientY - u.clientY) / finger.pinch)); ox = x - finger.mid.x * W * zoom; oy = y - finger.mid.y * ph * zoom; clampView(); return draw();
    }
    const dx = t.clientX - finger.x, dy = t.clientY - finger.y; finger.x = t.clientX; finger.y = t.clientY;
    if (!finger.mode || finger.mode === 'stop') { const mx = Math.abs(t.clientX - finger.x0), my = Math.abs(t.clientY - finger.y0); if (Math.max(mx, my) < 8) return; clearTimeout(finger.hold); finger.mode = zoom > 1.01 ? 'pan' : mx > my * 1.2 ? 'side' : 'scroll'; if (finger.mode === 'side' && state.control) act('drag', { ...finger.p, p: 'down' }); }
    if (finger.mode === 'held' || !can()) return;
    finger.trail.push([now, t.clientY]); while (finger.trail.length > 2 && now - finger.trail[0][0] > 90) finger.trail.shift();
    if (finger.mode === 'side') { if (now - (finger.sent || 0) > 30) { finger.sent = now; act('drag', { ...at(t.clientX, t.clientY), dx: -dx / k(), p: 'move' }); } return; }
    if (finger.mode === 'pan') { ox += dx; const want = oy + dy; oy = want; clampView(); draw(); if (Math.abs(want - oy) > .5) roll(-(want - oy) / zoom / k(), finger.p); return; }
    roll(-dy / k(), finger.p);
}, { passive: false });
const release = event => {
    touched = performance.now(); if (!finger) return; const f = finger; clearTimeout(f.hold);
    if (f.mode && event.cancelable) event.preventDefault();
    if (event.touches.length) { if (f.mode === 'pinch') finger = { mode: 'held' }; return; }
    finger = null;
    if (f.mode === 'side' && state.control) act('drag', { ...at(f.x, f.y), p: 'up' });
    else if (f.mode === 'scroll' && f.trail.length > 1) { const a = f.trail[0], b = f.trail.at(-1), v = (a[1] - b[1]) / Math.max(1, b[0] - a[0]) / k(); if (performance.now() - b[0] < 60 && Math.abs(v) > .15) fling(v, f.p); }
    else if (!f.mode && event.type === 'touchend') { tapped = f.p; setTimeout(() => clicked(), 350); }
    setTimeout(settle, 460);
};
view.addEventListener('touchend', release, { passive: false }); view.addEventListener('touchcancel', release, { passive: false });
const clicked = () => { const p = tapped; tapped = null; if (p) tap(p); };
view.addEventListener('click', clicked);
function tap(p) {
    if (body.classList.contains('slim')) { slid = 0; }
    if (!can() || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return;
    const field = probe?.fields.filter(b => inside(p, b)).sort((a, b) => a[2] * a[3] - b[2] * b[3])[0];
    if (field?.[4] === 'select') return act('options', { i: field[5] });
    if (field) type(field[4], field); else if (typing) quit();
    act('tap', p);
    if (field) setTimeout(() => { if (typing && !probe?.focus) quit(); }, 1800);   // 点到的其实不是输入框
}
// 鼠标
let held = false, hovered = 0, clicks = 0, clickedAt = 0;
view.onmousedown = event => { event.preventDefault(); if (performance.now() - touched < 900) return; if (!can() || event.button) return; const p = at(event.clientX, event.clientY), f = probe?.fields.find(b => inside(p, b)); clicks = performance.now() - clickedAt < 350 ? clicks % 3 + 1 : 1; clickedAt = performance.now(); if (f?.[4] === 'select') return act('options', { i: f[5] }); held = true; type(f?.[4] || 'text', f || null, true); act('down', { ...p, n: clicks }); };
addEventListener('mousemove', event => { if (performance.now() - touched < 900 || !state.control || (event.target !== view && !held)) return; const now = performance.now(); if (now - hovered > 45) { hovered = now; act('move', { ...at(event.clientX, event.clientY), held }); } });
addEventListener('mouseup', event => { if (held) { held = false; act('up', { ...at(event.clientX, event.clientY), n: clicks }); } });
view.oncontextmenu = event => { event.preventDefault(); if (state.control && performance.now() - touched > 900) act('hold', at(event.clientX, event.clientY)); };
view.addEventListener('wheel', event => { event.preventDefault(); if (!can()) return; const unit = event.deltaMode ? 24 : 1; if (event.ctrlKey) { const r = view.getBoundingClientRect(), x = event.clientX - r.left, y = event.clientY - r.top, old = zoom; zoom = Math.min(5, Math.max(1, zoom * Math.exp(-event.deltaY / 200))); ox = x - (x - ox) * zoom / old; oy = y - (y - oy) * zoom / old; clampView(); return draw(); } const p = at(event.clientX, event.clientY); if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) act('scroll', { ...p, dx: event.deltaX * unit }); else roll(event.deltaY * unit / k(), p); }, { passive: false });

// ---------------------------------------------------------------- 打字：看不见的输入框接住键盘，差了什么就送什么
const PAD = '\u00a0\u00a0\u00a0\u00a0', MODES = { email: 'email', url: 'url', tel: 'tel', numeric: 'numeric', decimal: 'decimal', search: 'search' };
let typing = null, sent = PAD, composing = false;
// 已经收起来时不能再设光标：iOS 会因此把键盘又弹出来
const blank = to => { to.value = sent = PAD; if (typing?.to === to) to.setSelectionRange(PAD.length, PAD.length); };
function type(kind, box, quiet) {
    const to = kind === 'password' ? $('secret') : $('keys');
    if (typing?.to === to && document.activeElement === to) { typing.box = box; return; }
    to.inputMode = MODES[kind] || 'text'; to.enterKeyHint = kind === 'area' ? 'enter' : 'go';
    // 平时不能有密码框：iPhone 会把选字那一行换成「密码」
    $('secret').type = to === $('secret') ? 'password' : 'text';
    composing = false; to.value = sent = PAD; typing = { to, box, quiet };
    if (!quiet || matchMedia('(pointer:coarse)').matches) body.classList.add('typing'); body.classList.remove('slim'); $('kbd').hidden = true;
    to.focus({ preventScroll: true }); to.setSelectionRange(PAD.length, PAD.length);
}
function quit() { const it = typing; if (!it) return; typing = null; body.classList.remove('typing'); it.to.blur(); $('secret').value = ''; $('secret').type = 'text'; lift = 0; layout(); }
function sync(to, end) {
    const now = to.value; let same = 0; while (same < now.length && same < sent.length && now[same] === sent[same]) same++;
    if (same && /[\ud800-\udbff]/.test(now[same - 1])) same--;
    const gone = [...sent.slice(same)].length, more = now.slice(same);
    if (composing && !end) { if (gone) act('erase', { n: gone }); sent = sent.slice(0, same); return act('compose', { text: more }); }
    if (gone) act('erase', { n: gone });
    more.split('\n').forEach((line, i) => { if (i) act('key', { key: 'Enter' }); if (line) act('text', { text: line }); });
    sent = now;
    if (sent.length < 2 || sent.length > 400 || more.includes('\n')) { blank(to); }
}
for (const to of [$('keys'), $('secret')]) {
    to.addEventListener('compositionstart', () => { composing = true; });
    to.addEventListener('compositionend', () => { composing = false; if (typing?.to !== to) return; if (to.value === sent) act('compose', { text: '' }); sync(to, true); });
    to.addEventListener('input', () => typing?.to === to && sync(to));
    to.addEventListener('keydown', event => {
        if (event.isComposing || event.keyCode === 229) return; const mod = event.metaKey || event.ctrlKey, key = event.key;
        if (mod && 'azy'.includes(key.toLowerCase())) { event.preventDefault(); act('key', { key: key.toLowerCase() === 'z' && event.shiftKey ? 'y' : key.toLowerCase(), mod: true }); }
        else if (mod && /^[cx]$/i.test(key)) { event.preventDefault(); act('copy'); if (key.toLowerCase() === 'x') act('key', { key: 'Delete' }); }
        else if (!mod && /^(Enter|Tab|Escape|Delete|Arrow\w+|Home|End|Page\w+)$/.test(key)) { event.preventDefault(); blank(to); act('key', { key, shift: event.shiftKey }); if (key === 'Enter' && to.enterKeyHint === 'go' && !typing?.quiet) setTimeout(() => { if (typing) quit(); }, 150); }
    });
    to.addEventListener('blur', () => { if (typing?.to === to) quit(); });
}
$('kbd').onclick = () => type(probe?.focus?.[4] || 'text', probe?.focus);
const checkKbd = () => { $('kbd').hidden = !(state.control && probe?.focus && !typing && matchMedia('(pointer:coarse)').matches); };

// ---------------------------------------------------------------- 地址栏
function edit() { if (!can()) return; body.classList.remove('slim'); body.classList.add('editing'); url.value = page.url || ''; url.focus(); url.select(); suggest(); }
function leave() { if (!body.classList.contains('editing')) return; body.classList.remove('editing'); url.blur(); drawHome(); layout(); }
$('where').onclick = () => { if (body.classList.contains('slim')) { body.classList.remove('slim'); slid = 0; return layout(); } edit(); };
$('cancel').onclick = leave; url.oninput = () => suggest();
$('pill').onsubmit = event => { event.preventDefault(); if (url.value.trim()) open(url.value); };
url.onkeydown = event => { if (event.key === 'Escape') leave(); };
$('again').onclick = () => { if (body.classList.contains('editing')) { url.value = ''; url.focus(); return suggest(); } if (can()) act(page.loading ? 'stop' : 'reload'); };
$('back').onclick = () => can() && act('back'); $('next').onclick = () => can() && act('forward');
$('start').onclick = () => { if (!can() || !page.url) return; const blank = page.tabs.find(t => !t.url); act(blank ? 'tab' : 'newtab', blank ? { id: blank.id } : {}); };
$('star').onclick = () => { if (!can()) return; if (!page.url) return addSheet(); const has = home.marks.some(m => m.url === page.url); act('mark', { url: page.url, title: page.title, on: !has }); say(has ? '已取消收藏' : '已加到首页的收藏'); };

// ---------------------------------------------------------------- 首页
let editingMarks = false;
const color = text => [...text].reduce((n, c) => n + c.codePointAt(0), 0) % 8;
const tile = (name, to, c, remove) => el('button', { type: 'button', className: 'site', onclick: () => remove ? remove() : open(to) }, el('b', { className: `c${c ?? color(name)}` }, [...name][0]?.toUpperCase() || '?'), el('span', {}, name), remove && el('em', { ariaLabel: '删除' }, '−'));
const ago = at => { const m = Math.round((Date.now() - at) / 60000); return !at ? '' : m < 1 ? '刚刚' : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.round(m / 60)} 小时前` : `${Math.round(m / 1440)} 天前`; };
function drawHome() {
    const box = $('home'), keep = box.scrollTop, out = [];
    out.push(el('div', { className: `net${state.online ? '' : ' off'}` }, el('i'), ended || (state.online ? `正在用「${state.ssid || '卡片的 Wi-Fi'}」上网` : ws ? '正在连接…' : '')));
    if (ended) out.push(el('div', { className: 'tip' }, ended));
    else if (state.t && !state.control) out.push(el('div', { className: 'tip' }, '现在只能看。要自己操作，请在卡片上按 OK，打开「可操作」。'));
    if (state.control && !ended) {
        out.push(el('h2', {}, '收藏', home.marks.length ? el('button', { type: 'button', onclick: () => { editingMarks = !editingMarks; drawHome(); } }, editingMarks ? '完成' : '编辑') : null));
        out.push(el('div', { className: 'grid' }, ...home.marks.map(m => tile(m.title, m.url, undefined, editingMarks && (() => act('mark', { url: m.url, on: false })))), el('button', { type: 'button', className: 'site', onclick: addSheet }, el('b', { className: 'add' }, '+'), el('span', {}, '添加'))));
        out.push(el('h2', {}, '常用网址'), el('div', { className: 'grid' }, state.gateway ? tile('路由器', state.gateway, 6) : null, ...SITES.map(([name, to, c]) => tile(name, to, c))));
    }
    if (home.quote) out.push(el('h2', {}, '每日一句'), el('div', { className: 'words' }, home.quote.text, el('small', {}, `— ${home.quote.from}`)));
    if (home.news.length) out.push(el('h2', {}, '新闻'), el('div', { className: 'list' }, ...home.news.map(n => el('button', { type: 'button', onclick: () => open(n.url) }, el('span', {}, n.title, el('small', {}, [n.from, ago(n.at)].filter(Boolean).join(' · ')))))));
    box.replaceChildren(...out.filter(Boolean)); box.scrollTop = keep;
}
function suggest() {
    const text = url.value.trim(), all = [...home.marks.map(m => [m.title, m.url]), ...SITES];
    $('again').replaceChildren(icon('stop')); if (!text || text === page.url) return drawHome();
    const hits = all.filter(([name, to], i) => (name + to).toLowerCase().includes(text.toLowerCase()) && all.findIndex(o => o[1] === to) === i).slice(0, 5);
    const row = (name, small, go, i) => el('button', { type: 'button', onclick: go }, icon(i), el('span', {}, name, el('small', {}, small)));
    $('home').replaceChildren(el('div', { className: 'list' }, row(text, '打开或搜索', () => open(text), 'search'), ...hits.map(([name, to]) => row(name, host(to), () => open(to), 'globe'))));
}

// ---------------------------------------------------------------- 弹层
const shut = () => { $('sheet').hidden = true; $('sheet').replaceChildren(); $('sheet').onclick = null; };
function sheet(...kids) { const panel = el('div', { className: 'panel', role: 'dialog' }, ...kids); $('sheet').replaceChildren(panel); $('sheet').hidden = false; $('sheet').onclick = event => { if (event.target === $('sheet')) shut(); }; return panel; }
const row = (name, value, go, i, red) => el('button', { type: 'button', onclick: () => { shut(); go?.(); }, disabled: !go && !value }, i ? icon(i) : null, el('span', { className: red ? 'red' : '' }, name), value ? el('em', {}, value) : null);
const copy = async text => { try { await navigator.clipboard.writeText(text); say('已复制'); } catch { sheet(el('h3', {}, '长按复制'), el('p', { className: 'pick' }, text)); } };
const speed = n => n >= 1024 ? `${Math.round(n / 1024)} KB/秒` : '';
$('more').onclick = () => {
    const left = Math.max(0, Math.ceil((state.endsAt - Date.now()) / 60000)), total = (state.total || 0) / 1048576;
    sheet(el('h3', {}, page.url ? page.title || host(page.url) : '传送门'),
        state.control && page.url ? el('div', { className: 'list' }, row('拷贝网址', '', () => copy(page.url), 'link'), row(desktop ? '改用手机版网页' : '改用电脑版网页', '', () => { desktop = !desktop; zoom = 1; ox = oy = 0; act('desktop', { on: desktop }); }, 'screen')) : null,
        state.control ? el('div', { className: 'list' }, row('搜索引擎', ENGINES.find(e => e[0] === engine)[1], pickEngine, 'search')) : null,
        el('div', { className: 'list' }, row(state.ssid || '卡片的 Wi-Fi', state.online ? '已连上' : '断开了', () => {}, 'wifi'), row('用了多少流量', `${total.toFixed(1)} MB`, () => {}), row('还能用', `${left} 分钟`, () => {}), row('正在看的人', `${state.viewers || 0}`, () => {})));
};
function pickEngine() { sheet(el('h3', {}, '搜索引擎'), el('div', { className: 'list' }, ...ENGINES.map(([id, name]) => row(name, id === engine ? '✓' : '', () => { engine = id; store.set('engine', id); })))); }
function ask({ title, text = '', value, ok = '好', cancel = '取消', done }) {
    const input = value === undefined ? null : el('input', { value, autocapitalize: 'off' }), end = yes => { shut(); done(yes, input?.value); };
    sheet(title ? el('h3', {}, title) : null, text ? el('p', {}, text) : null, input, el('div', { className: 'row' }, cancel ? el('button', { type: 'button', onclick: () => end(false) }, cancel) : null, el('button', { type: 'button', className: 'go', onclick: () => end(true) }, ok)));
    $('sheet').onclick = null; if (input) { input.onkeydown = event => event.key === 'Enter' && end(true); input.focus(); }
}
function addSheet() { ask({ title: '添加收藏', value: '', text: '输入网址，例如 192.168.1.1', ok: '添加', done: (yes, text) => { if (!yes || !text.trim()) return; const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(text.trim()) ? text.trim() : `http://${text.trim()}`; act('mark', { url: full, title: host(full), on: true }); } }); }
function dialog(m) { if (!m.type) { if ($('sheet').dataset.dialog) { delete $('sheet').dataset.dialog; shut(); } return; } $('sheet').dataset.dialog = '1'; if (state.control) ask({ title: host(page.url || ''), text: m.message, value: m.type === 'prompt' ? m.text : undefined, cancel: m.type === 'alert' ? '' : '取消', done: (ok, text) => { delete $('sheet').dataset.dialog; act('answer', { ok, text }); } }); }
function options(m) { const panel = sheet(el('h3', {}, '请选择'), el('div', { className: 'list' }, ...m.list.map(([n, text, on, off]) => Object.assign(row(text || '（空）', on ? '✓' : '', () => act('choose', { i: m.i, n })), { disabled: off })))); panel.querySelectorAll('.list button').forEach((b, i) => { if (m.list[i][2]) b.scrollIntoView({ block: 'center' }); }); }
function heldAt(m) { if (!m.url && !m.text) return; sheet(m.url ? el('p', {}, m.url) : null, el('div', { className: 'list' }, m.url ? row('打开', '', () => open(m.url), 'globe') : null, m.url ? row('在新标签页打开', '', () => open(m.url, true), 'plus') : null, m.url ? row('拷贝网址', '', () => copy(m.url), 'link') : null, m.text ? row('拷贝文字', '', () => copy(m.text), 'link') : null)); }
const keepThumb = () => new Promise(done => { if (!frames.length || !page.url) return done(); const id = page.tab, c = el('canvas', { width: 300, height: Math.round(300 * H / W) }); c.getContext('2d').drawImage(view, 0, 0, c.width, c.height); c.toBlob(b => { if (b) { const old = thumbs.get(id); if (old) URL.revokeObjectURL(old); thumbs.set(id, URL.createObjectURL(b)); } done(); }, 'image/jpeg', .7); });
$('tabs').onclick = async () => { if (!can()) return; await keepThumb(); allTabs(); };
function allTabs() {
    $('sheet').onclick = null; $('sheet').hidden = false;
    const card = t => el('div', { className: `tab${t.id === page.tab ? ' on' : ''}` }, el('button', { type: 'button', className: 'pic', ariaLabel: t.title || '首页', onclick: () => { shut(); if (t.id !== page.tab) act('tab', { id: t.id }); } }, thumbs.has(t.id) && t.url ? el('img', { src: thumbs.get(t.id), alt: '' }) : el('b', {}, t.url ? host(t.url)[0]?.toUpperCase() : icon('start'))), el('span', {}, t.url ? t.title || host(t.url) : '首页'), el('button', { type: 'button', className: 'x', ariaLabel: '关闭', onclick: () => act('closetab', { id: t.id }) }, '×'));
    $('sheet').replaceChildren(el('div', { className: 'all', role: 'dialog', ariaLabel: '标签页' }, el('div', { className: 'cards' }, ...(page.tabs || []).map(card)), el('div', { className: 'foot' }, el('button', { type: 'button', ariaLabel: '新标签页', onclick: () => { shut(); act('newtab'); } }, icon('plus')), el('span', {}, `${page.tabs?.length || 0} 个标签页`), el('button', { type: 'button', onclick: shut }, '完成'))));
}

// ---------------------------------------------------------------- 状态
let bar = 0, warned = false, homeKey = '';
function update(m) {
    if (m.page?.tab !== page.tab) void keepThumb();
    const before = page; state = m; page = m.page || {}; desktop = Boolean(page.wide);
    if (before.tab !== page.tab || before.url !== page.url) { if (before.tab !== page.tab || !page.url) { wipe(); probe = null; } if (typing && !typing.quiet) quit(); top0 = 0; halt(); zoom = 1; ox = oy = 0; body.classList.remove('slim'); slid = 0; draw(); layout(); }
    if (page.failed && !before.failed) wipe();
    body.classList.toggle('look', !m.control); body.classList.toggle('athome', !page.url); body.classList.toggle('loading', Boolean(page.loading));
    if (page.loading && !before.loading) bar = .12; bar = page.loading ? Math.min(.92, bar + (1 - bar) * .06) : 1; $('load').firstChild.style.transform = `scaleX(${bar})`;
    const [name, small] = $('where').children;
    name.textContent = page.url ? host(page.url) : m.control ? '搜索或输入网址' : '传送门';
    small.textContent = m.error || (!m.ready ? '浏览器正在启动…' : !m.online ? '卡片断开了，正在等它回来…' : page.loading ? ['正在打开', speed(m.down + m.up)].filter(Boolean).join(' · ') : '');
    if (!body.classList.contains('editing')) $('again').replaceChildren(icon(page.loading ? 'stop' : 'again')); $('again').style.visibility = page.url || body.classList.contains('editing') ? '' : 'hidden';
    $('back').disabled = !page.back && !(page.tabs?.length > 1 && page.url); $('next').disabled = !page.forward; $('start').disabled = !page.url;
    $('star').replaceChildren(icon('star', page.url && home.marks.some(x => x.url === page.url))); $('tabs').firstChild.textContent = page.tabs?.length || 1;
    document.title = page.title ? `${page.title} · 传送门` : '传送门';
    const bad = page.url && !page.loading && (page.failed || page.why) && (page.cert || !/证书/.test(page.why || '')); $('fail').hidden = !bad;
    if (bad) {
        const text = `${host(page.url)}\n${page.why || m.why || '没有连上'}`, key = text + page.cert;
        if ($('fail').dataset.text !== key) {
            $('fail').dataset.text = key;
            const button = (name, className, a) => el('button', { type: 'button', className, onclick: () => can() && act(a) }, name), retry = button('再试一次', 'blue', 'reload');
            if (page.cert === 'ask') $('fail').replaceChildren(el('h3', {}, '连接不是私密的'), el('p', {}, `${text}\n\n路由器和内网设备常会这样，可以继续。\n如果是外面的网站，可能有人在偷看，不要输入密码。`), button('继续访问', 'blue', 'trust'), button('再试一次', 'plain', 'reload'));
            else if (page.cert === 'no') $('fail').replaceChildren(el('h3', {}, '连接不是私密的'), el('p', {}, `${text}\n\n这个网站不允许跳过检查。\n如果 Wi-Fi 要先登录，登录后再试。`), retry);
            else $('fail').replaceChildren(el('h3', {}, '打不开这个网页'), el('p', {}, text), retry);
        }
    }
    const key = [m.online, m.control, m.ssid, m.gateway, page.url ? 1 : 0].join(); if (key !== homeKey) { homeKey = key; drawHome(); }
    if (!$('sheet').hidden && $('sheet').querySelector('.all') && JSON.stringify(before.tabs) !== JSON.stringify(page.tabs)) allTabs();
    const left = m.endsAt - Date.now(); if (left < 120000 && !warned && left > 0) { warned = true; say('还剩 2 分钟，到时间要在卡片上重新打开'); }
    checkKbd();
}
function connect() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/gate/view`); ws.binaryType = 'arraybuffer';
    ws.onopen = () => { ws.send(JSON.stringify({ t: 'auth', token })); tellSize(); };
    ws.onmessage = ({ data }) => {
        wait = 500;
        if (typeof data !== 'string') { order = order.then(() => frame(data)).catch(() => {}); return; }
        const m = JSON.parse(data);
        if (m.t === 'pass') { token = m.pass; return store.set('pass', token); }
        if (m.t === 'state') { if (!state.t) setTimeout(tellSize, 0); update(m); }
        else if (m.t === 'probe') { if (m.tab === page.tab) { probe = m; reveal(); checkKbd(); draw(); } }
        else if (m.t === 'home') { home = m; if (!m.marks.length) editingMarks = false; drawHome(); if (state.t) update(state); }
        else if (m.t === 'say') say(m.text); else if (m.t === 'dialog') dialog(m); else if (m.t === 'options') options(m); else if (m.t === 'held') heldAt(m); else if (m.t === 'copied') m.text && copy(m.text);
    };
    ws.onclose = ({ code, reason }) => {
        state.online = false;
        // 扫过的码再打开（微信里刷新）：换用这台手机上存着的通行证；都不行再看是不是登录了的主人
        if (code === 4401) {
            const kept = store.get('pass');
            if (kept && kept !== token) { token = kept; return connect(); }
            store.set('pass', ''); token = '';
            if (!owner) { refused = reason; return find(); }
        }
        if (code >= 4400) return over(reason || '传送门已经关了');
        $('where').lastChild.textContent = '连接断了，正在重连…'; setTimeout(connect, wait); wait = Math.min(8000, wait * 2);
    };
}
/** 登录了 DragonClaw 的主人不用扫码：问一下自己的卡片有没有开着。 */
async function find() {
    const pass = (() => { try { return localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token'); } catch { return ''; } })();
    try {
        const r = await fetch('/api/device-gate', { credentials: 'same-origin', cache: 'no-store', headers: pass ? { Authorization: `Bearer ${pass}` } : {} });
        if (r.status === 401) { owner = false; return over(refused || '请扫卡片上的二维码。'); }
        const it = (await r.json()).gates?.[0]; if (it) { refused = ''; token = it.token; ended = ''; owner = true; $('fail').hidden = true; return connect(); }
    } catch { /* 过会儿再问 */ }
    owner = true;
    ended = '传送门还没有打开。\n在卡片上打开「传送门」，这里会自动连上。'; body.className = `${body.classList.contains('wide') ? 'wide ' : ''}look`; stop(ended); setTimeout(find, 4000);
}
let owner = !token, refused = '';
function stop(text) { $('fail').hidden = false; $('fail').replaceChildren(el('h3', {}, '传送门'), el('p', {}, text)); $('where').firstChild.textContent = '传送门'; $('where').lastChild.textContent = ''; }
function over(text) { ended = text; state = {}; page = {}; probe = null; wipe(); shut(); quit(); leave(); body.classList.remove('loading', 'slim', 'athome'); body.classList.add('look'); stop(text); if (owner) setTimeout(find, 4000); }
visualViewport?.addEventListener('resize', layout); visualViewport?.addEventListener('scroll', layout); addEventListener('resize', layout);
document.addEventListener('visibilitychange', () => document.hidden ? act('away') : tellSize());
matchMedia('(prefers-color-scheme:dark)').addEventListener?.('change', tellSize);
document.addEventListener('gesturestart', event => event.preventDefault());
new ResizeObserver(() => { const r = stage.getBoundingClientRect(); if (Math.abs(r.width - W) > .5 || Math.abs(r.height - H) > .5) layout(); }).observe(stage);
layout(); drawHome();
if (owner) find(); else connect();
