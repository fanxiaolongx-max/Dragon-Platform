// 广播小窗里的复古收音机：胡桃木壳、会滑的刻度盘、调谐眼、示波窗、VU 表和音量旋钮，和卡片上的收音机（固件 apps/radio.c）是一家。
// 只管画和认出点在哪，播放由 tv-window.js 管。画面按 320×180 排，随小窗放大。
// 起伏是按节目类型和真实的播放状态模拟的，不是真响度：多数电台不许网页读它的声音，而且 Electron 28 在 macOS 27 上一用网页音频接口就崩。
(function () {
    'use strict';
    const W = 320, H = 180, STEP = 44, PAST = 48, SAMPLE = 0.045;
    const PAPER = [246, 228, 184], INK = [62, 36, 16], NIGHT = [47, 35, 21], NIGHT_INK = [20, 15, 9];
    const DIAL = { x: 12, y: 12, w: 248, h: 62 }, EYE = { x: 288, y: 43, r: 19 }, METER = { x: 12, y: 84, w: 94, h: 84 }, NARROW = { x: 114, y: 84, w: 112, h: 84 }, WIDE = { x: 12, y: 84, w: 214, h: 84 }, KNOB = { x: 273, y: 126, r: 27 };
    const FONT = 'system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
    const mix = (a, b, k) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k))})`;
    const hash = text => { let h = 2166136261; for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
    const spot = n => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
    /** 平滑的随机起伏，0..1。 */
    const noise = t => { const i = Math.floor(t), f = t - i, k = f * f * (3 - 2 * f); return spot(i) * (1 - k) + spot(i + 1) * k; };

    /** 某一刻的响度 0..1。说话有停顿，流行和摇滚有拍子，古典慢慢涨落。 */
    function loudness(kind, seed, t) {
        t += seed * 500;
        if (kind === 'n') return noise(t * 0.55) < 0.24 ? 0.04 : clamp(0.16 + 0.8 * noise(t * 5.3) * (0.55 + 0.45 * noise(t * 12)));
        if (kind === 'c') return clamp(0.18 + 0.62 * noise(t * 0.5) + 0.16 * (noise(t * 3.1) - 0.5));
        const beat = t * ({ r: 126, j: 92 }[kind] || 104) / 60 * (0.9 + seed * 0.2), at = beat % 1, strong = Math.floor(beat) % 2 ? 0.75 : 1;
        const swing = kind === 'j' && at > 0.66 ? 0.5 * Math.exp(-(at - 0.66) * 9) : 0;
        return clamp(0.24 + strong * 0.5 * Math.exp(-at * 4.2) + swing + 0.26 * noise(t * 7));
    }

    function create(canvas, { read, label = () => '' }) {
        const ctx = canvas.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)'), past = new Array(PAST).fill(0);
        let view = window, cabinet = null, scale = 1, frame = 0, last = 0, clock = 0, due = 0, first = true, now = read(), stopped = false;
        let SCOPE = now.words ? WIDE : NARROW, pos = 0, speed = 0, light = 0.25, needle = 0, needleSpeed = 0, knob = now.volume, eye = 0;

        const box = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
        const shade = (c, x0, y0, x1, y1, ...stops) => { const g = c.createLinearGradient(x0, y0, x1, y1); stops.forEach(([at, color]) => g.addColorStop(at, color)); return g; };
        const BRASS = [[0, '#f3d79a'], [0.3, '#b98a45'], [0.55, '#e9c98a'], [1, '#7c5526']];
        /** 黄铜边框和里面凹进去的一块。 */
        function frameOf(c, { x, y, w, h }, r, fill) {
            c.save(); c.shadowColor = '#000a'; c.shadowBlur = 5 * scale; c.shadowOffsetY = 2 * scale;
            box(c, x - 3, y - 3, w + 6, h + 6, r + 3); c.fillStyle = shade(c, x, y, x + w * 0.4, y + h, ...BRASS); c.fill(); c.restore();
            box(c, x, y, w, h, r); c.fillStyle = fill; c.fill();
        }
        /** 不动的部分只画一次。 */
        function build() {
            cabinet = document.createElement('canvas'); cabinet.width = canvas.width; cabinet.height = canvas.height;
            const c = cabinet.getContext('2d'); c.scale(scale, scale);
            c.fillStyle = shade(c, 0, 0, 0, H, [0, '#8a5632'], [0.12, '#6d4024'], [0.75, '#53301a'], [1, '#361d0e']); c.fillRect(0, 0, W, H);
            for (let i = 0; i < 46; i++) {                                   // 木纹：几十条慢慢弯的细线
                const y = i * 4 + spot(i) * 4, bend = 2 + spot(i + 90) * 5;
                c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(90, y + bend, 190, y - bend, W, y + bend * 0.5);
                c.strokeStyle = i % 3 ? `rgba(28,12,4,${0.10 + spot(i + 7) * 0.22})` : `rgba(236,170,110,${0.05 + spot(i + 3) * 0.08})`; c.lineWidth = 0.5 + spot(i + 40) * 1.3; c.stroke();
            }
            c.fillStyle = shade(c, 0, 0, W, H, [0, '#ffe2b81f'], [0.45, '#ffffff00'], [1, '#0000004d']); c.fillRect(0, 0, W, H);
            box(c, 4.5, 4.5, W - 9, H - 9, 10); c.strokeStyle = '#d9b06a59'; c.lineWidth = 1; c.stroke();
            frameOf(c, DIAL, 8, '#2f2315'); if (SCOPE === NARROW) frameOf(c, METER, 7, '#2f2315'); frameOf(c, SCOPE, 7, '#06120e');
            // 调谐眼的座
            c.beginPath(); c.arc(EYE.x, EYE.y, EYE.r + 3, 0, 7); c.fillStyle = shade(c, EYE.x - 20, EYE.y - 20, EYE.x + 20, EYE.y + 20, ...BRASS); c.fill();
            c.beginPath(); c.arc(EYE.x, EYE.y, EYE.r, 0, 7); c.fillStyle = '#07110c'; c.fill();
            // 旋钮底座的影子
            c.save(); c.shadowColor = '#000c'; c.shadowBlur = 9 * scale; c.shadowOffsetY = 4 * scale; c.beginPath(); c.arc(KNOB.x, KNOB.y, KNOB.r, 0, 7); c.fillStyle = '#1a0f08'; c.fill(); c.restore();
        }
        const words = (text, x, y, size, color, weight = 600, max = 236) => { ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.fillText(text, x, y, max); };

        function dial() {
            const { x, y, w, h } = DIAL, ink = mix(NIGHT_INK, INK, light), mid = x + w / 2;
            ctx.save(); box(ctx, x, y, w, h, 8); ctx.clip();
            ctx.fillStyle = mix(NIGHT, PAPER, light); ctx.fillRect(x, y, w, h);
            const lamp = ctx.createRadialGradient(mid, y + h, 6, mid, y + h * 0.6, 130);   // 灯在盘子后面，中间亮四周暗
            lamp.addColorStop(0, `rgba(255,196,92,${0.55 * light})`); lamp.addColorStop(0.55, `rgba(255,190,90,${0.12 * light})`); lamp.addColorStop(1, `rgba(90,44,10,${0.42 * light})`);
            ctx.fillStyle = lamp; ctx.fillRect(x, y, w, h);
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            const from = Math.floor((pos - w / 2) / STEP), to = Math.ceil((pos + w / 2) / STEP);
            for (let i = from; i <= to; i++) for (let k = 0; k < 5; k++) {
                if (i < 0 || i >= now.count || (k && i === now.count - 1)) continue;
                const at = mid + i * STEP + k * STEP / 5 - pos;
                ctx.globalAlpha = clamp((w / 2 - Math.abs(at - mid)) / 24); ctx.fillStyle = ink;
                ctx.fillRect(at - (k ? 0.4 : 0.8), y + 3, k ? 0.8 : 1.6, k ? 5 : 9);
                if (!k) words(String(i + 1), at, y + 20, 10, ink);
            }
            ctx.globalAlpha = 1;
            ctx.fillStyle = `rgba(217,45,32,${0.22 * light})`; ctx.fillRect(mid - 4, y, 8, 27);
            ctx.fillStyle = mix([90, 26, 20], [224, 42, 28], light); ctx.fillRect(mid - 1, y, 2, 27);
            words(now.name, mid, y + 37.5, 15, ink, 700); words(now.place, mid, y + 53, 10, mix(NIGHT_INK, [132, 94, 48], light));
            ctx.fillStyle = shade(ctx, x, y, x, y + h, [0, '#0005'], [0.1, '#0000'], [0.101, '#ffffff38'], [0.42, '#ffffff0a'], [0.421, '#0000'], [1, '#0000002e']); ctx.fillRect(x, y, w, h);   // 玻璃反光
            ctx.restore();
        }
        /** 调谐眼：收准了两片绿光合拢，没收到时张开乱跳。 */
        function magic() {
            const { x, y, r } = EYE, open = (1 - eye) * 1.15 + 0.1, on = clamp((light - 0.25) / 0.75);
            ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.clip();
            if (on > 0.02) {
                const glow = ctx.createRadialGradient(x, y, r * 0.3, x, y, r); glow.addColorStop(0, `rgba(190,255,170,${on})`); glow.addColorStop(0.75, `rgba(50,220,110,${on})`); glow.addColorStop(1, `rgba(10,90,50,${on})`);
                ctx.fillStyle = glow; ctx.shadowColor = `rgba(80,255,140,${on})`; ctx.shadowBlur = 8 * scale;
                for (const side of [0, Math.PI]) { ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, side - Math.PI / 2 + open / 2, side + Math.PI / 2 - open / 2); ctx.fill(); }
                ctx.shadowBlur = 0;
            }
            ctx.beginPath(); ctx.arc(x, y, r * 0.36, 0, 7); ctx.fillStyle = '#0b0f0c'; ctx.fill();
            ctx.beginPath(); ctx.ellipse(x - 5, y - 9, 9, 5, -0.5, 0, 7); ctx.fillStyle = '#ffffff26'; ctx.fill();
            ctx.restore();
        }
        const level = i => { const at = i + due / SAMPLE, a = Math.floor(at); return past[clamp(a, 0, PAST - 1)] * (1 - at + a) + past[clamp(a + 1, 0, PAST - 1)] * (at - a); };
        function ribbon(turns, pace, shift, color, size) {
            const { x, y, w, h } = SCOPE; ctx.beginPath();
            for (let i = 0; i <= 56; i++) {
                const p = i / 56, v = past[Math.round(Math.abs(p - 0.5) * 30)], edge = Math.sin(p * Math.PI);
                ctx.lineTo(x + p * w, y + h / 2 - 6 + Math.sin(p * turns * 6.283 + clock * pace + shift) * v * edge * size * (0.75 + 0.25 * Math.sin(p * 31 + clock * 3)));
            }
            ctx.strokeStyle = color; ctx.shadowColor = color; ctx.lineWidth = 1.8; ctx.stroke();
        }
        function scope() {
            const { x, y, w, h } = SCOPE, k = w / NARROW.w, mid = y + h / 2 - 6, on = now.power === 'on';
            ctx.save(); box(ctx, x, y, w, h, 7); ctx.clip();
            ctx.fillStyle = '#123027'; for (let i = 1; i < w / 14; i++) ctx.fillRect(x + i * 14, y, 0.6, h); for (let i = 1; i < 6; i++) ctx.fillRect(x, y + i * 14, w, 0.6);
            ctx.lineJoin = ctx.lineCap = 'round'; ctx.shadowBlur = 7 * scale;
            if (on && SCOPE === WIDE) { ctx.translate(0, y + h * 0.64); ctx.scale(1, 0.36); ctx.translate(0, -y); }          // 上面要放字幕，波形压低到底下
            if (!on) {                                                        // 调台时一片雪花；关着是一条线
                ctx.shadowBlur = 0; ctx.fillStyle = '#7fa896';
                if (now.power === 'tuning') for (let i = 0; i < 90; i++) { const t = Math.floor(clock * 14) + i * 3.7; ctx.globalAlpha = 0.25 + spot(t + 2) * 0.6; ctx.fillRect(x + spot(t) * w, y + spot(t + 1) * h, 1.6, 1); }
                ctx.globalAlpha = now.power === 'off' ? 0.35 : 0.8; ctx.beginPath();
                for (let i = 0; i <= 56; i++) ctx.lineTo(x + i * 2 * k, mid + (spot(i + Math.floor(clock * 18) * 60) - 0.5) * 46 * past[Math.abs(28 - i)]);
                ctx.strokeStyle = '#7fa896'; ctx.lineWidth = 1.2; ctx.stroke(); ctx.globalAlpha = 1;
                if (now.power !== 'off') { const text = label(now.power); if (text) { ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `600 11px ${FONT}`; const tw = Math.min(w - 20, ctx.measureText(text).width + 16); box(ctx, x + w / 2 - tw / 2, mid - 10, tw, 20, 10); ctx.fillStyle = '#06120ee6'; ctx.fill(); words(text, x + w / 2, mid, 11, '#ffc766', 600, w - 24); } }
            } else if (now.kind === 'n') { ribbon(7, 9, 0, '#34d399', 34); } else if (now.kind === 'c') { ribbon(1.6, 2.4, 0, '#a78bfa', 27); ribbon(2.2, -1.8, 2, '#fbbf24', 23); }
            else if (now.kind === 'j') {                                      // 一格格的灯
                ctx.shadowBlur = 0;
                for (let i = 0; i < 11; i++) { const v = past[i % 4] * (0.72 + 0.3 * Math.sin(i * 1.9 + clock * 2.1)) * 11; for (let n = 0; n < 10; n++) { ctx.fillStyle = n >= v ? '#12301f' : n > 7 ? '#ff6b4a' : n > 5 ? '#ffc247' : '#3ddc84'; ctx.fillRect(x + 5 + i * 9.4 * k, y + h - 12 - n * 7, 7.4 * k, 4.6); } }
            } else if (now.kind === 'r') {                                    // 从中间往两边炸开
                for (let i = 0; i < 12; i++) { const s = 3 + level(i) * (h - 20) * (1 - i / 18); ctx.fillStyle = ctx.shadowColor = `hsl(${48 - i * 4} 96% 58%)`; for (const side of i ? [-1, 1] : [1]) { box(ctx, x + w / 2 - 1.6 + side * i * 4.6 * k, mid - s / 2, 3.2, s, 1.6); ctx.fill(); } }
            } else for (let i = 0; i < 24; i++) {                             // 从右往左流
                const s = 3 + level(i) * (h - 22); ctx.fillStyle = ctx.shadowColor = `hsl(${330 - i * 5} 86% 70%)`; ctx.globalAlpha = 1 - i / 34; box(ctx, x + w - 7 - (i + due / SAMPLE) * 4.6 * k, mid - s / 2, 3, s, 1.5); ctx.fill();
            }
            ctx.globalAlpha = 1; ctx.shadowBlur = 0;
            if (on && SCOPE === WIDE) { ctx.fillStyle = '#06120eb8'; ctx.fillRect(x, y, w, h); }
            ctx.fillStyle = shade(ctx, x, y, x + w * 0.5, y + h, [0, '#ffffff24'], [0.34, '#ffffff08'], [0.341, '#0000'], [1, '#0000']); ctx.fillRect(x, y, w, h);
            ctx.restore();
        }
        function meter() {
            const { x, y, w, h } = METER, ink = mix(NIGHT_INK, INK, light), cx = x + w / 2, cy = y + 76, arc = a => [Math.sin(a), -Math.cos(a)];
            ctx.save(); box(ctx, x, y, w, h, 7); ctx.clip();
            ctx.fillStyle = mix(NIGHT, PAPER, light); ctx.fillRect(x, y, w, h);
            const lamp = ctx.createRadialGradient(cx, y + h, 4, cx, y + h, 92); lamp.addColorStop(0, `rgba(255,190,84,${0.6 * light})`); lamp.addColorStop(1, `rgba(110,60,16,${0.3 * light})`); ctx.fillStyle = lamp; ctx.fillRect(x, y, w, h);
            ctx.lineCap = 'butt'; ctx.lineWidth = 2.4; ctx.strokeStyle = mix([80, 24, 18], [214, 44, 30], light); ctx.beginPath(); ctx.arc(cx, cy, 52, -Math.PI / 2 + 0.38, -Math.PI / 2 + 0.8); ctx.stroke();
            ctx.lineWidth = 0.9; ctx.strokeStyle = ink; ctx.beginPath(); ctx.arc(cx, cy, 52, -Math.PI / 2 - 0.8, -Math.PI / 2 + 0.38); ctx.stroke();
            for (let i = 0; i <= 10; i++) { const [sx, sy] = arc(-0.8 + i * 0.16), r = i % 5 ? 57 : 61; ctx.strokeStyle = i > 7 ? '#c6311f' : ink; ctx.lineWidth = i % 5 ? 0.9 : 1.6; ctx.beginPath(); ctx.moveTo(cx + sx * 52, cy + sy * 52); ctx.lineTo(cx + sx * r, cy + sy * r); ctx.stroke(); }
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; words('VU', cx, cy - 32, 11, ink, 700);
            const [sx, sy] = arc(-0.86 + clamp(needle, -0.03, 1.06) * 1.66);
            ctx.lineCap = 'round'; ctx.strokeStyle = '#0003'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(cx + 2, cy + 2); ctx.lineTo(cx + sx * 57 + 2, cy + sy * 57 + 2); ctx.stroke();
            ctx.strokeStyle = '#a3221a'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + sx * 58, cy + sy * 58); ctx.stroke();
            ctx.beginPath(); ctx.arc(cx, cy + 3, 11, 0, 7); ctx.fillStyle = shade(ctx, cx, cy - 8, cx, cy + 10, [0, '#5b3a20'], [1, '#1f1208']); ctx.fill();
            ctx.fillStyle = shade(ctx, x, y, x + w * 0.6, y + h, [0, '#ffffff4d'], [0.36, '#ffffff12'], [0.361, '#0000'], [1, '#0000']); ctx.fillRect(x, y, w, h);
            ctx.restore();
        }
        function dialKnob() {
            const { x, y, r } = KNOB, turn = -2.356 + knob * 4.712;
            for (let i = 0; i <= 10; i++) {                                   // 一圈小灯亮到现在的音量
                const a = -2.356 + i * 0.4712, lit = !now.muted && knob > 0.005 && knob >= i / 10 - 0.02, color = i > 8 ? '#ff6b4a' : '#ffd479';
                ctx.beginPath(); ctx.arc(x + Math.sin(a) * (r + 7), y - Math.cos(a) * (r + 7), lit ? 1.9 : 1.2, 0, 7); ctx.fillStyle = lit ? color : '#1d0f07'; ctx.shadowColor = color; ctx.shadowBlur = lit ? 6 * scale : 0; ctx.fill();
            }
            ctx.shadowBlur = 0;
            ctx.save(); ctx.translate(x, y);
            ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fillStyle = shade(ctx, -r, -r, r, r, ...BRASS); ctx.fill();
            ctx.rotate(turn); ctx.strokeStyle = '#4a2f1480'; ctx.lineWidth = 1;
            for (let i = 0; i < 40; i++) { ctx.rotate(Math.PI / 20); ctx.beginPath(); ctx.moveTo(0, -r + 0.6); ctx.lineTo(0, -r + 3.4); ctx.stroke(); }   // 滚花
            ctx.rotate(-turn);
            const metal = ctx.createConicGradient(0.6, 0, 0); [[0, '#6e4523'], [0.14, '#a97242'], [0.27, '#55331a'], [0.5, '#7a4e2a'], [0.64, '#ad7846'], [0.78, '#55331a'], [1, '#6e4523']].forEach(([at, color]) => metal.addColorStop(at, color));
            ctx.beginPath(); ctx.arc(0, 0, r - 4.5, 0, 7); ctx.fillStyle = metal; ctx.fill(); ctx.strokeStyle = '#1a0f08b3'; ctx.lineWidth = 1; ctx.stroke();
            ctx.rotate(turn); box(ctx, -1.5, -r + 6.5, 3, 9, 1.5); ctx.fillStyle = '#fff0cd'; ctx.fill();
            ctx.restore();
        }
        function draw() {
            ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(cabinet, 0, 0); ctx.setTransform(scale, 0, 0, scale, 0, 0);
            dial(); magic(); if (SCOPE === NARROW) meter(); scope(); dialKnob();
        }

        /** 往前走 dt 秒。返回还有没有在动。 */
        function step(dt) {
            const goal = now.at * STEP, on = now.power === 'on', tuning = now.power === 'tuning', lamp = now.power === 'off' ? 0.25 : 1;
            clock += dt; due += dt;
            while (due >= SAMPLE) { due -= SAMPLE; const want = on ? loudness(now.kind, now.seed, clock) : tuning ? 0.15 + Math.random() * 0.35 : 0; past.pop(); past.unshift(Math.max(want, past[0] * (on ? 0.72 : 0.84))); }
            if (Math.abs(goal - pos) > 400) pos = goal - Math.sign(goal - pos) * 400;   // 很远的台不用一路滑过来
            if (now.held) { pos = goal; speed = 0; }                                     // 手拿着刻度盘：紧跟着
            speed += ((goal - pos) * 130 - speed * 17) * dt; pos += speed * dt;          // 有一点惯性，过头再回来
            light += (lamp - light) * Math.min(1, dt * (lamp > light ? 3.2 : 5));        // 灯丝慢慢热起来
            const want = on ? past[0] * 0.92 : 0; needleSpeed += ((want - needle) * 190 - needleSpeed * 20) * dt; needle += needleSpeed * dt;
            knob += ((now.muted ? 0 : now.volume) - knob) * Math.min(1, dt * 16);
            eye += ((on ? 0.86 + past[0] * 0.14 : tuning ? 0.15 + noise(clock * 6) * 0.45 : 0) - eye) * Math.min(1, dt * 7);
            return on || tuning || past[0] > 0.01 || past[PAST - 1] > 0.01 || Math.abs(goal - pos) + Math.abs(speed) > 0.3 || Math.abs(lamp - light) > 0.005 || Math.abs(needle) + Math.abs(needleSpeed) > 0.01 || Math.abs((now.muted ? 0 : now.volume) - knob) > 0.002;
        }
        function settle() {                                                  // 系统设了减少动态效果：直接到位，不循环
            const on = now.power === 'on'; pos = now.at * STEP; speed = needleSpeed = due = 0; light = now.power === 'off' ? 0.25 : 1; knob = now.muted ? 0 : now.volume; eye = on ? 0.95 : 0.1; needle = on ? 0.5 : 0; clock = 1;
            for (let i = 0; i < PAST; i++) past[i] = on ? 0.3 + 0.45 * noise(i * 0.7) : 0;
        }
        function loop(at) {
            frame = 0;
            if (stopped || !cabinet) return;
            const dt = (at - last) / 1000;
            if (dt < 0.02) { frame = view.requestAnimationFrame(loop); return; }   // 一秒三四十张就够
            last = at;
            let more = false;
            for (let left = Math.min(dt, 0.12); left > 0.0001; left -= 0.016) more = step(Math.min(left, 0.016));
            draw();
            if (more) frame = view.requestAnimationFrame(loop);
        }
        /** 状态变了就叫一声；没东西在动时不画。 */
        function update() {
            if (stopped) return;
            now = read();
            if (first && now.count) { first = false; pos = Math.max(0, now.at - 3) * STEP; }
            const glass = now.words ? WIDE : NARROW;
            if (glass !== SCOPE) { SCOPE = glass; if (cabinet) { build(); draw(); } }
            if (!cabinet) return;
            if (still.matches) { settle(); draw(); return; }
            if (!frame) { last = performance.now() - 20; frame = view.requestAnimationFrame(loop); }
        }
        const resized = () => {
            const wide = canvas.clientWidth, ratio = Math.min(3, view.devicePixelRatio || 1);
            if (!wide || Math.round(wide * ratio) === canvas.width && cabinet) return;
            canvas.width = Math.round(wide * ratio); canvas.height = Math.round(wide * ratio * 9 / 16); scale = canvas.width / W;
            build(); draw(); update();
        };
        let sized = new ResizeObserver(resized);
        sized.observe(canvas); still.addEventListener('change', update);
        return {
            update,
            /** 搬到另一个窗口后叫一声：动画和量大小都得用那个窗口的，网页收起来时原来的会停。 */
            moved() {
                view.cancelAnimationFrame(frame); frame = 0; view = canvas.ownerDocument.defaultView;
                sized.disconnect(); sized = new view.ResizeObserver(resized); sized.observe(canvas); update();
            },
            /** 鼠标在旋钮中心的哪个方向（顺时针变大）、离中心多远（1 = 旋钮边上）；sweep = 从最小到最大一共转多少。 */
            around(event) {
                const at = canvas.getBoundingClientRect(), x = (event.clientX - at.left) * W / at.width - KNOB.x, y = (event.clientY - at.top) * W / at.width - KNOB.y;
                return { angle: Math.atan2(y, x), far: Math.hypot(x, y) / KNOB.r, sweep: 4.712 };
            },
            /** 两个台的刻度在屏幕上隔多远。 */
            gap: () => STEP * canvas.getBoundingClientRect().width / W,
            onDial(event) {
                const at = canvas.getBoundingClientRect(), x = (event.clientX - at.left) * W / at.width, y = (event.clientY - at.top) * W / at.width;
                return x >= DIAL.x && x <= DIAL.x + DIAL.w && y >= DIAL.y && y <= DIAL.y + DIAL.h;
            },
            /** 点在哪：knob 旋钮，words 字幕，prev / next 刻度盘的左右半边，其他为空。 */
            hit(event) {
                const at = canvas.getBoundingClientRect(), x = (event.clientX - at.left) * W / at.width, y = (event.clientY - at.top) * W / at.width;
                if (Math.hypot(x - KNOB.x, y - KNOB.y) < KNOB.r + 9) return 'knob';
                if (now.words && x > WIDE.x && x < WIDE.x + WIDE.w && y > WIDE.y && y < WIDE.y + WIDE.h) return 'words';
                if (x < DIAL.x || x > DIAL.x + DIAL.w || y < DIAL.y || y > DIAL.y + DIAL.h) return '';
                return Math.abs(x - DIAL.x - DIAL.w / 2) < 14 ? '' : x < DIAL.x + DIAL.w / 2 ? 'prev' : 'next';
            },
            stop() { stopped = true; view.cancelAnimationFrame(frame); sized.disconnect(); still.removeEventListener('change', update); }
        };
    }
    window.RadioFace = { create, hash };
})();
