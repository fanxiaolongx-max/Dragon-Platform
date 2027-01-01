// 网页上的卡片怎么画。固件只说“在 240×320 的哪里放什么”（固件仓库 web-sim/sim_draw.c），这里按手机自己的清晰度画出来：
// 字用真正的字体，图标按形状画，小恐龙和书页用更清楚的图，电视直接放高清画面。
const W = 240, H = 320;
const VOICE = '"PingFang SC", "HarmonyOS Sans SC", "MiSans", "Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif';
const FACES = [VOICE, `"card-latin", ${VOICE}`, '"card-symbols"'];
const css = (rgb, opa = 255) => opa >= 255 ? `#${(rgb >>> 0).toString(16).padStart(6, '0')}` : `rgba(${rgb >> 16 & 255},${rgb >> 8 & 255},${rgb & 255},${opa / 255})`;
const from565 = c => (c >> 11) * 255 / 31 << 16 | (c >> 5 & 63) * 255 / 63 << 8 | (c & 31) * 255 / 31;
const sheet = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
export const fnv = data => { let h = 2166136261; for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 16777619); return h >>> 0; };

/** 圆角方块的轮廓。 */
function box(to, x, y, w, h, r) {
    if (r <= 0) { to.rect(x, y, w, h); return; }
    to.moveTo(x + r, y);
    to.arcTo(x + w, y, x + w, y + h, r); to.arcTo(x + w, y + h, x, y + h, r); to.arcTo(x, y + h, x, y, r); to.arcTo(x, y, x + w, y, r);
    to.closePath();
}

/** 图标的形状（固件仓库 tools/app_icons.py 里有每种的说明），画在 28×28 的格子里。 */
function drawShapes(to, shapes, size) {
    const deg = Math.PI / 180;
    to.save();
    to.scale(size / 28, size / 28);
    to.lineCap = to.lineJoin = 'round';
    to.fillStyle = to.strokeStyle = '#fff';
    for (const shape of shapes.split(';')) {
        const [name, ...rest] = shape.trim().split(/\s+/), kind = name.replace('-', ''), v = rest.map(Number);
        to.globalCompositeOperation = name.startsWith('-') ? 'destination-out' : 'source-over';
        to.beginPath();
        if (kind === 'R') { box(to, v[0], v[1], v[2], v[3], Math.min(v[4], v[2] / 2, v[3] / 2)); to.fill(); }
        else if (kind === 'B') { const t = v[5]; to.lineWidth = t; box(to, v[0] + t / 2, v[1] + t / 2, v[2] - t, v[3] - t, Math.max(0, v[4] - t / 2)); to.stroke(); }
        else if (kind === 'C') { to.arc(v[0], v[1], v[2], 0, 7); to.fill(); }
        else if (kind === 'O') { to.lineWidth = v[3]; to.arc(v[0], v[1], v[2] - v[3] / 2, 0, 7); to.stroke(); }
        else if (kind === 'A' && v[2] && v[3]) { to.lineCap = 'butt'; to.lineWidth = v[3]; to.arc(v[0], v[1], v[2] - v[3] / 2, v[4] * deg, v[5] * deg); to.stroke(); to.lineCap = 'round'; }
        else if (kind === 'P') { for (let i = 0; i < v.length; i += 2) to.lineTo(v[i], v[i + 1]); to.closePath(); to.fill(); }
        else if (kind === 'L') { to.lineWidth = v[0]; for (let i = 1; i < v.length; i += 2) to.lineTo(v[i], v[i + 1]); to.stroke(); }
    }
    to.restore();
}

/** 卡片里的图（LVGL 的几种格式）→ 一张画布。 */
const A8 = 0x0E, I1 = 0x07, I8 = 0x0A, RGB565 = 0x12, RGB565A8 = 0x14, ARGB8888 = 0x10;
function decode(format, data, stride, w, h, rgb) {
    const made = sheet(w, h), to = made.getContext('2d'), image = to.createImageData(w, h), out = image.data;
    const put = (i, r, g, b, a) => { out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = a; };
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const row = y * stride;
        if (format === A8) put(i, rgb >> 16, rgb >> 8 & 255, rgb & 255, data[row + x]);
        else if (format === ARGB8888) { const at = row + x * 4; put(i, data[at + 2], data[at + 1], data[at], data[at + 3]); }
        else if (format === I8) { const at = data[1024 + row + x] * 4; put(i, data[at + 2], data[at + 1], data[at], data[at + 3]); }
        else if (format === I1) { const at = (data[8 + row + (x >> 3)] >> (7 - (x & 7)) & 1) * 4; put(i, data[at + 2], data[at + 1], data[at], data[at + 3]); }
        else if (format === RGB565 || format === RGB565A8) {
            const c = from565(data[row + x * 2] | data[row + x * 2 + 1] << 8);
            put(i, c >> 16, c >> 8 & 255, c & 255, format === RGB565 ? 255 : data[h * stride + y * (stride >> 1) + x]);
        }
    }
    to.putImageData(image, 0, 0);
    return made;
}

/** 电视画面：提前解开，到了时间换上最新的一张。 */
function createPictures(changed) {
    let ready = new Map(), wanted = -1, run = 0, current = null;
    const drop = () => { run++; for (const picture of ready.values()) picture.close(); ready = new Map(); wanted = -1; };
    const take = () => {
        const due = [...ready.keys()].filter(ms => ms <= wanted).sort((a, b) => a - b), last = due.pop();
        for (const ms of due) { ready.get(ms).close(); ready.delete(ms); }
        if (last === undefined) return;
        current?.close();
        current = ready.get(last);
        ready.delete(last);
        changed();
    };
    return {
        get current() { return current; },
        decode(ms, jpeg) {
            if (ms < wanted - 1000) drop();      // 换台了，时间从头算
            const mine = run;
            createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' })).then(picture => {
                if (mine !== run || ready.has(ms)) { picture.close(); return; }
                ready.set(ms, picture);
                if (wanted >= ms) take();
            }, () => {});
        },
        show(ms) { if (ms < wanted) wanted = -1; wanted = ms; take(); },
        clear() { drop(); current?.close(); current = null; }
    };
}

export function createScreen() {
    const canvas = document.createElement('canvas'), front = canvas.getContext('2d', { alpha: false });
    canvas.className = 'cw-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '卡片屏幕');
    const page = sheet(W, H), to = page.getContext('2d', { alpha: false }), halo = sheet(W, H);
    let shift = { up: 0, top: 0, bottom: 0 };                         // 清单滚到半个点上：见 clip
    let scale = 1, dirty = false, lit = false, redraw = () => {}, clip = '';
    let turned = false, wide = false, over = false, shape = '';                     // 电视：正着给人看；占满整个屏幕，不是 4:3 的
    const art = { icons: {}, images: {}, pictures: {} }, cache = new Map(), sharp = new Map();
    const pictures = createPictures(() => { dirty = true; });
    let tv = null, shownAt = 0, missing = () => {}, slide = null;

    /** 画过的图记着，免得每次重算。 */
    const kept = (key, make) => {
        let made = cache.get(key);
        if (made) cache.delete(key); else made = make();
        cache.set(key, made);
        if (cache.size > 160) cache.delete(cache.keys().next().value);
        return made;
    };
    const px = v => v * scale;
    const path = (x, y, w, h, r) => { to.beginPath(); box(to, px(x), px(y), px(w), px(h), px(r)); };

    // 换了大小：底下的画布重新开，请固件整屏再说一遍
    const resize = next => {
        if (next === scale && page.width === W * next) return;
        scale = next;
        page.width = W * scale; page.height = H * scale;
        clip = '';
        cache.clear();
        to.save();
        redraw();
    };

    /** 按 28×28 的图案画一个图标，size 是边长（像素）。 */
    const icon = (glyph, size, color = 0xFFFFFF, key = fnv(glyph)) => kept(`${key}:${color}:${size}`, () => {
        const made = sheet(size, size), on = made.getContext('2d');
        if (art.icons[key]) {
            drawShapes(on, art.icons[key], size);
            on.globalCompositeOperation = 'source-in';
            on.fillStyle = css(color);
            on.fillRect(0, 0, size, size);
        } else { on.imageSmoothingQuality = 'high'; on.drawImage(decode(A8, glyph, 28, 28, 28, color), 0, 0, size, size); }
        return made;
    });

    // —— 固件要画的 ——
    const drawing = {
        shift(up, top, bottom) { shift = { up, top, bottom }; },
        clip(x, y, w, h) {
            const { up, top, bottom } = shift, next = `${x},${y},${w},${h},${up}`;
            dirty = true;
            if (next === clip) return;
            clip = next;
            to.restore(); to.save();
            const from = up && y !== top ? y - up : y, until = up && y + h - 1 !== bottom ? y + h - up : y + h;
            to.beginPath(); to.rect(px(x), px(from), px(w), px(until - from)); to.clip();
            if (up) to.translate(0, -px(up));
        },
        fill(x, y, w, h, r, rgb, opa) {
            to.fillStyle = css(rgb, opa);
            if (r <= 0) to.fillRect(px(x), px(y), px(w), px(h)); else { path(x, y, w, h, r); to.fill(); }
        },
        shade(x, y, w, h, r, from, until, across, opa) {
            const g = across ? to.createLinearGradient(px(x), 0, px(x + w), 0) : to.createLinearGradient(0, px(y), 0, px(y + h));
            g.addColorStop(0, css(from, opa)); g.addColorStop(1, css(until, opa));
            to.fillStyle = g;
            path(x, y, w, h, r); to.fill();
        },
        border(x, y, w, h, r, width, rgb, opa, sides) {
            to.fillStyle = css(rgb, opa);
            if ((sides & 15) !== 15) {
                if (sides & 1) to.fillRect(px(x), px(y + h - width), px(w), px(width));
                if (sides & 2) to.fillRect(px(x), px(y), px(w), px(width));
                if (sides & 4) to.fillRect(px(x), px(y), px(width), px(h));
                if (sides & 8) to.fillRect(px(x + w - width), px(y), px(width), px(h));
                return;
            }
            path(x, y, w, h, r);
            box(to, px(x + width), px(y + width), px(w - 2 * width), px(h - 2 * width), px(Math.max(0, r - width)));
            to.fill('evenodd');
        },
        arc(x, y, r, width, from, until, rgb, opa, round) {
            const thick = Math.min(width, r), deg = Math.PI / 180;
            if (until < from) until += 360;
            to.strokeStyle = css(rgb, opa); to.lineWidth = px(thick); to.lineCap = round ? 'round' : 'butt';
            const end = Math.min(until, from + 360), half = (from + end) / 2;
            // 分两段：iPhone 上只描一段圆弧时不管裁剪，会画到外面去
            to.beginPath(); to.arc(px(x), px(y), px(r - thick / 2), from * deg, half * deg); to.arc(px(x), px(y), px(r - thick / 2), half * deg, end * deg); to.stroke();
        },
        line(x0, y0, x1, y1, width, rgb, opa, round) {
            const mid = width % 2 / 2 + (width === 1 ? 0 : 0);
            to.strokeStyle = css(rgb, opa); to.lineWidth = px(width); to.lineCap = round ? 'round' : 'butt';
            to.beginPath(); to.moveTo(px(x0 + mid), px(y0 + mid)); to.lineTo(px(x1 + mid), px(y1 + mid)); to.stroke();
        },
        triangle(x0, y0, x1, y1, x2, y2, rgb, opa) {
            to.fillStyle = css(rgb, opa);
            to.beginPath(); to.moveTo(px(x0), px(y0)); to.lineTo(px(x1), px(y1)); to.lineTo(px(x2), px(y2)); to.fill();
        },
        /** 一段字：该占多宽由固件定，这里的字体差一点就稍微拉一拉。 */
        text(text, font, x, base, width, rgb, opa) {
            to.font = `${px(font & 255)}px ${FACES[font >> 8]}`;
            to.fillStyle = css(rgb, opa); to.textBaseline = 'alphabetic'; to.textAlign = 'left';
            if (/[\u0590-\u08FF\uFB1D-\uFEFC]/.test(text)) text = `\u202D${text}\u202C`;      // 从右往左的，固件已经排好了顺序
            const natural = to.measureText(text).width, room = px(width), k = natural ? Math.max(0.84, Math.min(1.14, room / natural)) : 1;
            to.save();
            to.translate(px(x) + (room - natural * k) / 2, px(base));
            to.scale(k, 1);
            to.fillText(text, 0, 0);
            to.restore();
        },
        image(key, format, data, stride, w, h, x, y, zoom, rgb, opa) {
            const k = zoom / 256, dw = px(w * k), dh = px(h * k);
            let source = art.pictures[art.images[key]];
            if (!source && format === A8 && w === 28 && h === 28) source = icon(data(), Math.round(dw), rgb, key);
            source ||= kept(`${key}:${rgb}`, () => decode(format, data(), stride, w, h, rgb));
            to.globalAlpha = opa / 255;
            to.imageSmoothingEnabled = format !== I1;                 // 二维码要棱角分明
            to.imageSmoothingQuality = 'high';
            to.drawImage(source, px(x), px(y), dw, dh);
            to.globalAlpha = 1; to.imageSmoothingEnabled = true;
        },
        /** 书的一页：有清楚的就用它，没有就先用卡片那份，清楚的到了再换。 */
        page(key, at, bits, inks) {
            const [paper, , , ink] = Array.from(inks, from565), clear = sharp.get(key);
            if (!clear) missing(key, at);
            const source = kept(`page:${key}:${ink}:${paper}:${clear ? 1 : 0}`, () => {
                const made = sheet(clear ? clear.width : W, clear ? clear.height : H), on = made.getContext('2d');
                if (clear) on.drawImage(clear, 0, 0);
                else {
                    const all = bits(), image = on.createImageData(W, H);
                    for (let i = 0; i < W * H; i++) image.data[i * 4 + 3] = (all[i >> 2] >> (6 - (i & 3) * 2) & 3) * 85;
                    on.putImageData(image, 0, 0);
                }
                on.globalCompositeOperation = 'source-in'; on.fillStyle = css(ink); on.fillRect(0, 0, made.width, made.height);
                on.globalCompositeOperation = 'destination-over'; on.fillStyle = css(paper); on.fillRect(0, 0, made.width, made.height);
                return made;
            });
            to.imageSmoothingQuality = 'high';
            to.drawImage(source, 0, 0, px(W), px(H));
        },
        glow(rgba) { halo.getContext('2d').putImageData(new ImageData(rgba, W, H), 0, 0); lit = dirty = true; },
        tv(flags, text, socColor, netColor, how, volume) {
            const [name, before, after, status, clock, soc, bolt, note = '', warn = ''] = text.split('\n'), on = Boolean(flags & 1);
            if (!on || status) pictures.clear();
            const told = `${name}${status}${volume}`;
            if (tv?.told !== told) shownAt = performance.now();
            tv = on ? { name, before, after, status, clock, soc, bolt, note, warn, socColor, netColor, full: flags & 4 ? how : 0, volume, told } : null;
            dirty = true;
        },
        tvDecode: (ms, jpeg) => pictures.decode(ms, jpeg),
        tvShow: ms => pictures.show(ms)
    };

    // —— 电视：横着的 320×240，或者整个屏幕 ——
    function paintTv() {
        const upright = turned, wide_ = upright ? canvas.width : canvas.height, high = upright ? canvas.height : canvas.width;
        const u = Math.min(wide_ / 320, high / 240), on = front;
        on.setTransform(1, 0, 0, 1, 0, 0);
        on.fillStyle = '#000'; on.fillRect(0, 0, canvas.width, canvas.height);
        if (!upright) over ? on.setTransform(0, -1, 1, 0, 0, canvas.height) : on.setTransform(0, 1, -1, 0, canvas.width, 0);  // 卡片横着拿时顶在左边；over 是另一边
        const picture = pictures.current, filled = wide || tv.full, top = filled ? 0 : 30 * u, tall = filled ? high : 180 * u;
        if (tv.status) {
            ['#e5e7eb', '#eab308', '#22d3ee', '#22c55e', '#d946ef', '#ef4444', '#2563eb'].forEach((color, i, all) => { on.fillStyle = color; on.fillRect(Math.floor(i * wide_ / all.length), top, Math.ceil(wide_ / all.length), tall); });
        } else if (picture) {
            let k = Math.min(wide_ / picture.width, tall / picture.height), w = picture.width * k, h = picture.height * k;
            const narrow = picture.width / picture.height < 1.46;
            if (!wide && tv.full && tv.full < 4 && !narrow) {         // 铺满的三种放法，和卡片一样（固件的 main/tv_fit.h）
                h = high; w = tv.full === 1 ? wide_ * 1.125 : tv.full === 2 ? wide_ : high * picture.width / picture.height;
            }
            on.imageSmoothingQuality = 'high';
            on.drawImage(picture, (wide_ - w) / 2, top + (tall - h) / 2, w, h);
        }
        const say = (text, size, x, y, color, align) => { on.font = `${size * u}px ${VOICE}, "card-symbols"`; on.fillStyle = color; on.textAlign = align; on.textBaseline = 'middle'; on.fillText(text, x, y); };
        if (tv.status) {
            on.font = `${17 * u}px ${VOICE}`;
            const w = on.measureText(tv.status).width + 28 * u;
            on.fillStyle = '#000'; on.fillRect((wide_ - w) / 2, high / 2 - 18 * u, w, 36 * u);
            say(tv.status, 17, wide_ / 2, high / 2, '#fff', 'center');
        }
        const brief = wide && !tv.status && tv.volume < 0 && performance.now() - shownAt > 4000;   // 占满屏幕时，字过几秒就收起来
        if (tv.full && tv.volume < 0 || brief) return;
        if (wide) {
            for (const [from, until, a, b] of [[0, 34 * u, 0.6, 0], [high - 44 * u, high, 0, 0.7]]) {
                const g = on.createLinearGradient(0, from, 0, until);
                g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, `rgba(0,0,0,${b})`);
                on.fillStyle = g; on.fillRect(0, from, wide_, until - from);
            }
        }
        const side = 20 * u, foot = wide ? high - 20 * u : 224 * u, faint = '#8a94a6';
        say(tv.clock, 13, side, 16 * u, faint, 'left');
        say(tv.note, 11.5, wide_ / 2, 16 * u, tv.warn ? '#f5a524' : '#6b7788', 'center');
        if (!wide) {
            say(tv.soc, 13, wide_ - side - (tv.bolt ? 11 * u : 0), 16 * u, css(tv.socColor), 'right');
            if (tv.bolt) say('\uF0E7', 12, wide_ - side, 16 * u, css(Number(tv.bolt)), 'right');
            on.fillStyle = css(tv.netColor); on.beginPath(); on.arc(wide_ - side - 50 * u, 16 * u, 4 * u, 0, 7); on.fill();
        }
        if (tv.volume >= 0) {
            say('音量', 15, wide_ / 2 - 64 * u, foot, '#fff', 'right');
            say(String(tv.volume), 15, wide_ / 2 + 66 * u, foot, '#fff', 'left');
            for (const [part, color] of [[1, '#334155'], [tv.volume / 100, '#3b82f6']]) { on.fillStyle = color; on.beginPath(); box(on, wide_ / 2 - 54 * u, foot - 4 * u, Math.max(8 * u, 110 * u * part), 8 * u, 4 * u); on.fill(); }
            return;
        }
        say(tv.name, 16, wide_ / 2, foot, '#fff', 'center');
        // 两边的台名：放不下先缩小一点，还不行就截短，不能整个不见
        const room = wide_ / 2 - side - on.measureText(tv.name).width / 2 - 9 * u;
        const beside = (name, x, align) => {
            const dress = text => align === 'left' ? `‹ ${text}` : `${text} ›`, wideAs = (text, size) => { on.font = `${size * u}px ${VOICE}`; return on.measureText(dress(text)).width; };
            const size = Math.max(10.5, Math.min(12.5, 12.5 * room / wideAs(name, 12.5)));
            let letters = [...name], text = name;
            while (letters.length > 1 && wideAs(text, size) > room) text = `${(letters = letters.slice(0, -1)).join('').trimEnd()}…`;
            if (wideAs(text, size) <= room) say(dress(text), size, x, foot, faint, align);
        };
        if (tv.before) beside(tv.before, side, 'left');
        if (tv.after) beside(tv.after, wide_ - side, 'right');
    }

    // —— 主界面翻页：图标那一块跟着手指走，顶栏和底部不动 ——
    const GRID_TOP = 30, GRID_END = 226;
    function paintSlide() {
        const { from, to: next, at } = slide, w = canvas.width, k = canvas.height / H, y = GRID_TOP * k, h = (GRID_END - GRID_TOP) * k, s = from.height / H;
        const strip = (picture, x) => front.drawImage(picture, 0, GRID_TOP * s, picture.width, (GRID_END - GRID_TOP) * s, x, y, w, h);
        const x = at / W * w;
        // 到头了再拉：露出来的地方接着铺背景（背景只有上下的变化，拿最边上的一条铺开就行）
        if (!next) front.drawImage(from, at > 0 ? s : from.width - 2 * s, GRID_TOP * s, 1, (GRID_END - GRID_TOP) * s, 0, y, w, h);
        strip(from, x);
        if (next) strip(next, x + (at > 0 ? -w : w));
    }

    return {
        canvas, drawing, icon,
        /** 现在这一屏的样子，留着翻页时用。 */
        copy() { const made = sheet(page.width, page.height); made.getContext('2d').drawImage(page, 0, 0); return made; },
        /** 翻到一半：{ from, to, at }，at 是移动了多少（240 是一整页，往左是负的），to 为空 = 到头了；null = 不在翻。 */
        slide(state) { slide = state; dirty = true; },
        /** 有变化才画。 */
        present() {
            if (tv && wide && performance.now() - shownAt < 4300) dirty = true;
            if (!dirty) return;
            dirty = false;
            front.setTransform(1, 0, 0, 1, 0, 0);
            if (tv) { paintTv(); return; }
            front.imageSmoothingQuality = 'high';
            front.drawImage(page, 0, 0, canvas.width, canvas.height);
            if (slide) paintSlide();
            if (lit) front.drawImage(halo, 0, 0, canvas.width, canvas.height);
        },
        /** 按显示出来的大小准备画布。turn = 电视正着给人看；fill = 电视占满屏幕；flip = 横着时顶在另一边。 */
        fit(turn, fill, flip = false) {
            const at = canvas.getBoundingClientRect(), dpr = Math.min(4, devicePixelRatio || 1);
            const w = Math.max(1, Math.round((at.width || W) * dpr)), h = Math.max(1, Math.round((at.height || H) * dpr)), next = `${w}x${h}:${turn}:${fill}:${flip}`;
            if (next === shape) return;
            shape = next; turned = turn; wide = fill; over = flip;
            canvas.width = w; canvas.height = h;
            shownAt = performance.now();
            if (!turn && !fill) resize(Math.max(1, Math.min(6, Math.ceil(w / W - 0.12))));   // 整数倍才不会有接缝
            dirty = true;
        },
        wake() { shownAt = performance.now(); dirty = true; },
        /** 网页上的位置 → 卡片屏幕上的点。 */
        at(event) {
            const rect = canvas.getBoundingClientRect(), x = (event.clientX - rect.left) / rect.width, y = (event.clientY - rect.top) / rect.height;
            const on = turned ? [(1 - y) * W, x * H] : over ? [(1 - x) * W, (1 - y) * H] : [x * W, y * H];
            return { x: Math.max(0, Math.min(W - 1, Math.round(on[0]))), y: Math.max(0, Math.min(H - 1, Math.round(on[1]))) };
        },
        onRedraw(ask) { redraw = ask; },
        onMissingPage(ask) { missing = ask; },
        /** 书页的清楚版（PNG，只有透明度），key 是卡片那份内容的编号。 */
        async sharpPage(key, png) {
            sharp.set(key, await createImageBitmap(new Blob([png], { type: 'image/png' })));
            if (sharp.size > 8) sharp.delete(sharp.keys().next().value);
            redraw();
        },
        /** 图标的形状、清楚的图和字体。 */
        async load({ icons, images, files, fonts }) {
            const bytes = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
            await Promise.all([
                ...Object.entries(files).map(async ([name, data]) => { art.pictures[name] = await createImageBitmap(new Blob([bytes(data)], { type: 'image/webp' })); }),
                ...Object.entries(fonts).map(async ([name, data]) => { const face = new FontFace(`card-${name}`, bytes(data).buffer); await face.load(); document.fonts.add(face); })
            ].map(work => work.catch(error => console.warn('[card]', error))));
            Object.assign(art, { icons, images });
            cache.clear();
            redraw();
        }
    };
}
