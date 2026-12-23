// 小龙守夜的点阵素材：原创角色由几何体加光照生成，再抖动成单色亮度点。
// 只存亮度（0...1），颜色由主题决定。造型坐标 y 向下，输出的点 y 向上、0 为脚底。
(function (host) {
    'use strict';
    const CELL = 3;   // 点距，点本身 2，缝隙 1
    const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

    // 主题：暗部、中间、高光，同一色系
    const themes = {
        ice: { zh: '冰青', en: 'Ice', ramp: [[5, 38, 48], [38, 176, 186], [226, 255, 252]] },
        moon: { zh: '月白', en: 'Moonlight', ramp: [[30, 34, 44], [138, 148, 170], [250, 251, 255]] },
        violet: { zh: '暗紫', en: 'Violet', ramp: [[32, 20, 66], [132, 104, 240], [240, 234, 255]] },
        amber: { zh: '琥珀', en: 'Amber', ramp: [[52, 24, 4], [222, 130, 30], [255, 242, 212]] }
    };

    // 稳定的伪随机数，同一输入永远得到同一值
    function noise(a, b = 0) {
        let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + 1274126177 | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h = Math.imul(h ^ (h >>> 16), 2246822519);
        return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
    }

    // ── 几何体：hit(x, y) 命中返回表面法线 [nx, ny]，否则 null ──
    // e：（超）椭圆，n 越大越方；gain 调亮度；kind: eye 发光、hole 挖空、dark 暗面
    function e(cx, cy, rx, ry, { n = 2, rot = 0, gain = 1, kind = '', clip = null } = {}) {
        const c = Math.cos(rot), s = Math.sin(rot);
        return { gain, kind, hit(x, y) {
            if (clip && !clip(x, y)) return null;
            const u = ((x - cx) * c + (y - cy) * s) / rx, v = ((y - cy) * c - (x - cx) * s) / ry;
            const r = (Math.abs(u) ** n + Math.abs(v) ** n) ** (1 / n);
            if (r >= 1) return null;
            const k = r ** (n - 1) / (Math.hypot(u, v) || 1);
            return [(u * c - v * s) * k, (u * s + v * c) * k];
        } };
    }
    const eye = (x, y, rx, ry = rx) => e(x, y, rx, ry, { kind: 'eye' });
    const hole = (x, y, rx, ry = rx, options = {}) => e(x, y, rx, ry, { kind: 'hole', ...options });
    // limb：沿路径渐变粗细的一条，points 为 [x, y, 半径]
    function limb(points, gain = 1) {
        const circles = [];
        for (let i = 1; i < points.length; i++) for (let t = 0; t <= 1; t += 0.08) circles.push(points[i].map((v, j) => points[i - 1][j] + (v - points[i - 1][j]) * t));
        return { gain, kind: '', hit(x, y) {
            let best = 1, normal = null;
            for (const [cx, cy, radius] of circles) { const d = Math.hypot(x - cx, y - cy) / radius; if (d < best) { best = d; normal = [(x - cx) / radius, (y - cy) / radius]; } }
            return normal;
        } };
    }
    const smile = (x, y, w, depth = 2) => ({ gain: 1, kind: 'hole', hit: (px, py) => Math.abs(px - x) < w && Math.abs(py - (y + depth * (1 - ((px - x) / w) ** 2))) < 0.7 ? [0, 0] : null });
    // 闭眼是一道下弯的细线
    const eyes = (shut, list) => list.flatMap(([x, y, rx, ry]) => shut ? [smile(x, y, rx + 0.8, 1.4)] : [eye(x, y, rx, ry), hole(x + rx * 0.25, y + ry * 0.15, rx * 0.5, ry * 0.55)]);
    const dots = (shut, list) => list.flatMap(([x, y, rx, ry]) => shut ? [smile(x, y, rx + 0.8, 1.4)] : [hole(x, y, rx, ry), eye(x - rx * 0.3, y - ry * 0.4, Math.max(0.75, rx * 0.36))]);

    function rasterize(shapes, width, height) {
        const grid = Array.from({ length: height }, () => new Array(width).fill(null));
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            let cell = null;
            for (const shape of shapes) {
                const normal = shape.hit(x + 0.5, y + 0.5);
                if (!normal || (shape.kind === 'hole' && !cell)) continue;
                const r = Math.hypot(...normal), z = Math.sqrt(Math.max(0, 1 - r * r));
                let light = shape.kind === 'eye' ? 1.2 : shape.kind === 'dark' ? 0.06
                    : (0.1 + 0.78 * Math.max(0, -0.42 * normal[0] - 0.62 * normal[1] + 0.66 * z)) * shape.gain;
                if (cell && !cell.hole && !shape.kind && r > 0.9) light *= 0.3;   // 前后物体之间留暗线
                cell = { light, hole: shape.kind === 'hole', solid: shape.kind === 'eye' };
            }
            grid[y][x] = cell;
        }
        const pixels = [];
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const cell = grid[y][x];
            if (!cell || cell.hole) continue;
            const empty = (dx, dy) => !grid[y + dy]?.[x + dx];
            let light = cell.light + 0.1 * (1 - y / height);
            // 轮廓光：上沿亮，下沿收住
            if (!cell.solid) { if (empty(0, -1) || empty(-1, 0)) light += 0.42; else if (empty(1, 0)) light += 0.24; else if (empty(0, 1)) light += 0.1; }
            const level = cell.solid ? 1 : Math.floor(Math.min(1, light) * 6 + (BAYER[(y % 4) * 4 + x % 4] + 0.5) / 16) / 6;
            pixels.push({ x, y: height - 1 - y, light: Math.max(0.05, Math.min(1, level)) });
        }
        return pixels;
    }

    // ── 角色 ──
    // draw({ shut, step, sit }) 返回由后到前的几何体；step 是迈步相位 -1 / 0 / 1
    const cache = new Map();
    const POSES = { stand: {}, blink: { shut: true }, sit: { sit: true }, sleep: { shut: true, sit: true }, walk0: { step: 1 }, walk1: {}, walk2: { step: -1 }, walk3: {} };
    function character(name, width, height, draw, quips, floats = false) {
        return { name, width, height, cell: CELL, quips, floats, pixels(pose) {
            const key = `${name}|${pose}`;
            if (!cache.has(key)) cache.set(key, rasterize(draw({ shut: false, step: 0, sit: false, ...POSES[pose] }), width, height));
            return cache.get(key);
        } };
    }
    // 一对脚：迈步时一只抬起前移，坐下时向前伸
    const feet = (list, { step, sit }, rx = 4.5, ry = 2.8) => list.map(([x, y], i) => { const lift = (i % 2 ? -step : step) > 0; return e(x + (lift ? 2.5 : 0) + (sit ? 2 : 0), y - (lift ? 2.4 : 0), rx + (sit ? 0.8 : 0), ry); });

    const dragon = character('dragon', 50, 54, p => [
        limb([[15, 43, 5.5], [7, 43, 3.6], [3.5, 36, 2.4], [6, 30, 1.6]], 0.85), limb([[6, 30, 1.6], [7.5, 27.5, 2.6], [8, 24.5, 0.8]]),
        limb([[17, 33, 2.4], [9, 21, 1.8], [4, 15, 0.8]], 0.8), limb([[14, 30, 4], [8, 25, 2.6], [3, 22, 0.8]], 0.55), limb([[16, 34, 3.6], [9, 31, 1.8], [5, 29, 0.7]], 0.4),
        limb([[17, 9, 2.6], [13.5, 4, 1.8], [14.5, 0.8, 0.8]], 1.2), limb([[29, 8, 2.6], [29.5, 3.5, 1.8], [32.5, 0.8, 0.8]], 1.2),
        ...feet([[18, 50.6], [30, 50.6]], p, 5.4, 3.2),
        e(23, 39, 11.5, 11.5), e(27, 40.5, 7.2, 9, { gain: 1.45 }), ...[35.5, 39.5, 43.5].map(y => smile(27, y, 5.6, 1)),
        limb([[17, 35, 2.8], [20, 39.5, 2.4]]), limb([[32, 34.5, 2.6], [36.5, 37, 2.3]]),
        e(24, 19, 15, 12, { n: 2.3 }), e(37, 23.5, 9, 6.4, { n: 2.3 }), hole(42.5, 20.8, 1, 0.9), smile(37, 25.2, 7, 1.8),
        ...eyes(p.shut, [[23.5, 17, 3.7, 4.7], [34, 15.6, 3, 4.2]])
    ], ['while (idle) { walk(); }', 'await human.return()', 'pixels.shuffle()', '$ tail -f /dev/null', 'O(1) memory, O(∞) patience', 'rm -rf ./deadline']);

    const guests = [
        character('kapi', 50, 40, p => [
            ...feet([[9, 36.6], [17, 37], [27, 36.6], [35, 37]], p, 3.2, 2.8),
            e(20, 26, 18.5, 11, { n: 2.4 }), e(37, 18.5, 10.5, 9.5, { n: 2.8 }), e(27.6, 11, 2.6, 2.6),
            e(43.5, 21, 5.4, 6.4, { n: 2.8, gain: 0.7 }), hole(46.3, 18, 0.9), smile(44, 23.5, 3.4, 1),
            e(33, 5.4, 4.6, 4.4, { gain: 1.5 }), limb([[33, 1.6, 0.9], [37, 0.8, 1]], 1.6),
            ...(p.shut ? [smile(36, 14.6, 2.6, 1.2)] : [hole(36, 15.6, 2.3, 1.2), e(35.4, 14.4, 2.8, 0.8, { gain: 1.3 })])
        ], ['情绪稳定.service: active', '// 不急，先泡会儿', 'nice -n 19 kapi', '卷？我是圆的']),

        character('null', 38, 42, p => [
            { gain: 0.95, kind: '', hit(x, y) {   // 圆顶加波浪裙边
                const u = (x - 19) / 15.5, v = y < 17 ? (y - 17) / 15.5 : 0;
                return u * u + v * v < 1 && y < 38 + 2.6 * Math.sin(x * 0.82 + p.step * 1.6) ? [u, v] : null;
            } },
            limb([[5, 25, 2.6], [1.8, 21, 1.6]]), limb([[33, 25, 2.6], [36.2, 21, 1.6]]),
            ...(p.shut ? [smile(13.5, 17, 3.4, 1.6), smile(25.5, 17, 3.4, 1.6)] : [hole(13.5, 17, 3, 4.6), hole(25.5, 17, 3, 4.6), eye(12.6, 15.2, 1.1), eye(24.6, 15.2, 1.1)]),
            hole(19.5, 25, 1.7, p.shut ? 1 : 2.1)
        ], ['typeof null // object', '我不存在，但我加班', 'boo?.()', '上一任也叫 null'], true),

        character('bit', 40, 44, p => [
            limb([[20, 8, 1], [20, 3.6, 1]]), eye(20, 2.4, 2.2),
            ...feet([[14.5, 41], [25.5, 41]], p, 4.4, 2.6),
            limb([[10, 29, 2.2], [5.5, 34, 2]], 0.8), limb([[30, 29, 2.2], [34.5, 34, 2]], 0.8),
            e(20, 32, 9.5, 8, { n: 4 }), eye(17, 30.5, 1), eye(20.4, 30.5, 1), e(23.6, 30.5, 1, 1, { kind: 'dark' }), smile(20, 35, 5.4, 0),
            e(20, 16, 16.5, 10.5, { n: 4.5 }), e(3, 16, 2.4, 4.4, { n: 3 }), e(37, 16, 2.4, 4.4, { n: 3 }), e(20, 16, 13, 7.4, { n: 5, kind: 'dark' }),
            ...(p.shut ? [e(14, 16.5, 3, 0.8, { kind: 'eye' }), e(26, 16.5, 3, 0.8, { kind: 'eye' })] : [e(14, 15.5, 2.2, 3.2, { n: 4, kind: 'eye' }), e(26, 15.5, 2.2, 3.2, { n: 4, kind: 'eye' })])
        ], ['beep. 心跳正常', '保修期：昨天', 'ping: 0.3 ms', '我没有感情，只有日志']),

        character('axo', 50, 42, p => [
            ...[[5, 7], [1.8, 15], [5, 23]].flatMap(([x, y]) => [limb([[14, 15, 1.7], [x + 1.5, y, 1.2]], 0.75), e(x, y, 2.6, 2.6, { gain: 1.4 })]),
            ...[[45, 7], [48.2, 15], [45, 23]].flatMap(([x, y]) => [limb([[36, 15, 1.7], [x - 1.5, y, 1.2]], 0.75), e(x, y, 2.6, 2.6, { gain: 1.4 })]),
            limb([[18, 34, 4], [11, 36, 2.6], [6, 33, 1.2]], 0.7), ...feet([[20, 38.8], [31, 38.8]], p, 4, 2.6),
            e(25.5, 31, 9, 8.5), e(26.5, 32.5, 5.6, 5.8, { gain: 1.4 }), limb([[17.5, 28, 2], [14.5, 32, 1.7]]), limb([[33.5, 28, 2], [36.5, 32, 1.7]]),
            e(25, 15, 15.5, 11.5, { n: 2.4 }), ...dots(p.shut, [[15.5, 15.5, 2.2, 2.8], [34.5, 15.5, 2.2, 2.8]]), smile(25, 18, 4.6, 2.2)
        ], ['regenerate(tail)', '// 掉线重连中', '断了，还能长', '头发不行']),

        character('momo', 44, 42, p => [
            ...feet([[17, 39], [27, 39]], p, 4, 2.4),
            e(22, 29, 10.5, 10.5, { n: 2.8, gain: 1.15 }),
            e(22, 21.5, 19, 3.8, { kind: 'dark' }), e(22, 20, 21, 18.5, { n: 2.2, gain: 0.85, clip: (x, y) => y < 20.5 }),
            e(13, 11, 4, 3.6, { gain: 1.8 }), e(26, 7, 4.8, 3.4, { gain: 1.8 }), e(35.5, 15, 3, 3, { gain: 1.8 }), e(22, 16.5, 2.2, 1.9, { gain: 1.8 }),
            ...dots(p.shut, [[17.5, 28.5, 1.8, 2.6], [26.5, 28.5, 1.8, 2.6]]), smile(22, 32, 2.4, 1.2)
        ], ['spawn(spores)', '// 吃我一次管一辈子', 'grow().then(nap)', '阴暗是我的运行环境']),

        character('ribbit', 48, 38, p => [
            limb([[8, 30, 5.5], [5, 34, 3.4]], 0.8), limb([[40, 30, 5.5], [43, 34, 3.4]], 0.8), ...feet([[11, 35.4], [37, 35.4]], p, 6, 2.2),
            e(24, 23, 17.5, 12, { n: 2.3 }), e(24, 29, 10.5, 6.6, { gain: 1.4 }),
            e(12.5, 9, 7, 7), e(35.5, 9, 7, 7), ...eyes(p.shut, [[13, 8.6, 4.4, 4.4], [35, 8.6, 4.4, 4.4]]), smile(24, 17.2, 12, 3),
            limb([[19, 31, 2], [18, 35, 2]]), limb([[29, 31, 2], [30, 35, 2]])
        ], ['呱.repeat(3)', '水温正好，再加点', '// 等一场雨', 'git commit -m 呱']),

        character('fork', 48, 42, p => [
            ...[6, 14, 34, 42].map((x, i) => limb([[24 + (x - 24) * 0.45, 25, 4], [x, 34 + (i % 2) * 2, 2.7], [x + (x < 24 ? -3.4 : 3.4), 37 - (p.step * (i % 2 ? 1 : -1)) * 2, 1.5]], 0.75)),
            ...[20, 28].map((x, i) => limb([[x, 26, 4], [x, 36, 2.8], [x + (i ? 3 : -3), 39 - p.step * (i ? 1 : -1), 1.7]], 1)),
            e(24, 15, 15, 14.5, { n: 2.2 }), ...eyes(p.shut, [[18, 17, 3.4, 4], [30, 17, 3.4, 4]]), hole(24, 24, 1.5, 1.7), e(15, 7, 2.6, 1.6, { rot: -0.6, gain: 1.9 })
        ], ['fork() 出八只手', '八个需求并行', '// 手多，锅也多', 'nproc: 8']),

        character('cron', 48, 44, p => [
            limb([[12, 37, 3], [4, 36, 2.6], [2.8, 27, 2.2], [6.5, 22, 1.7]], 0.85),
            ...feet([[19, 41], [30, 41]], p, 4.2, 2.4), e(23, 33, 11.5, 9.5), e(27, 34, 5.6, 6.6, { gain: 1.4 }),
            limb([[15, 11, 5], [12.5, 2, 0.9]]), limb([[35, 11, 5], [37.5, 2, 0.9]]), limb([[15.4, 11, 2.4], [13.6, 5, 0.6]], 0.4), limb([[34.6, 11, 2.4], [36.4, 5, 0.6]], 0.4),
            e(25, 17, 15.5, 11.5, { n: 2.3 }),
            ...(p.shut ? [smile(18, 16, 3.6, 1.5), smile(32, 16, 3.6, 1.5)] : [eye(18, 16, 3.5, 3.9), eye(32, 16, 3.5, 3.9), hole(18.3, 16, 0.9, 3), hole(32.3, 16, 0.9, 3)]),
            hole(25, 20.4, 1.3, 0.9), smile(23.3, 21.6, 1.9, 1), smile(26.7, 21.6, 1.9, 1)
        ], ['0 3 * * * 踩键盘', '// 睡 20 小时，待命 4 小时', '桌上的杯子已回收', '你的椅子已被 lock']),

        character('lag', 50, 40, p => [
            e(24, 35.6, 21 + p.step, 3.8, { n: 2.6 }), limb([[36, 34, 4.6], [40, 25, 4.4], [40.5, 19, 4.6]]),
            limb([[38, 16, 1.2], [35.5, 7, 1.1]]), limb([[42.5, 16, 1.2], [45.5, 7, 1.1]]), ...eyes(p.shut, [[35, 5, 3, 3], [45.6, 5, 3, 3]]), smile(41.5, 21, 2.6, 1.4),
            e(20, 19.5, 15.5, 14.5), { gain: 1, kind: 'hole', hit(x, y) {   // 螺旋壳
                const dx = x - 20, dy = y - 19.5, r = Math.hypot(dx, dy), turn = (r / 5.1 - Math.atan2(dy, dx) / (2 * Math.PI)) % 1;
                return r > 1.5 && r < 13.6 && (turn + 1) % 1 < 0.2 ? [0, 0] : null;
            } }
        ], ['loading… 1%', '不是卡，是在思考', '// 已自带房产，无贷', 'ETA: 永远'])
    ];

    // ── 道具 ──
    function flameFrame(frame) {
        const width = 34, height = 38, pixels = [];
        const logs = rasterize([limb([[3, 35, 2.4], [30, 31, 2.4]], 0.6), limb([[4, 31, 2.4], [31, 35, 2.4]], 0.75), e(17, 34, 6, 2, { gain: 1.4 })], width, height);
        for (let y = 5; y < height; y++) for (let x = 0; x < width; x++) {
            // 三股火舌：中间高、两侧矮，各自摇摆；h 从根部 0 到尖端 1，肚子鼓、尖端收
            let heat = 0;
            for (const [cx, tall, wide, phase] of [[17, 33, 6.4, 0], [8.5, 19, 4, 2], [25.5, 23, 4.2, 4]]) {
                const h = (height - 3 - y) / tall;
                if (h < 0 || h >= 1) continue;
                const sway = (Math.sin(h * 5 + phase - frame * Math.PI / 6) * 3.2 + Math.sin(h * 9 + phase + frame * Math.PI / 3) * 1.2) * h;
                const half = wide * Math.sqrt(Math.sin(Math.PI * Math.pow(h * 0.86 + 0.12, 0.72))), d = Math.abs(x + 0.5 - cx - sway) / (half || 1);
                if (d < 1) heat = Math.max(heat, (1 - d) ** 0.8 * 1.35 * (1 - h * 0.7) + 0.16);
            }
            if (!heat) continue;
            // 越往火苗尖越稀疏
            if (heat * 1.9 < (BAYER[((y + frame * 2) % 4) * 4 + x % 4] + 0.5) / 16) continue;
            pixels.push({ x, y: height - 1 - y, light: Math.min(1, Math.max(0.2, Math.round(heat * 7) / 7)) });
        }
        return pixels.concat(logs);
    }
    const props = {
        fires: Array.from({ length: 12 }, (_, i) => ({ width: 34, pixels: flameFrame(i) })),
        kettle: { width: 42, pixels: rasterize([
            limb([[10, 11, 1.2], [12, 3, 1.2], [26, 3, 1.2], [28, 11, 1.2]], 0.9),
            limb([[8, 18, 2.4], [3, 14, 1.8], [1.5, 9, 1.3]]), e(19, 17, 12.5, 7.6, { n: 2.4 }), e(19, 10, 7, 2), e(19, 7.6, 1.8, 1.8, { gain: 1.4 }),
            e(19, 31, 14.5, 6.6, { n: 4, gain: 0.7 }), e(19, 31.5, 9.5, 3.4, { n: 4, kind: 'dark' }), eye(14, 32, 2, 1.3), eye(19.5, 31.2, 2.4, 1.5), eye(25, 32, 2, 1.3), e(19, 25, 15.5, 1.7, { n: 4 })
        ], 42, 38) },
        cup: { width: 11, pixels: rasterize([e(8.6, 4, 2, 2.2), hole(8.6, 4, 0.9, 1), e(4.6, 4.4, 4, 4, { n: 3, gain: 1.2 })], 11, 8) },
        ball: { width: 11, pixels: rasterize([e(5.5, 5.5, 5.5, 5.5, { gain: 1.3 }), smile(5.5, 5, 5, 1.6)], 11, 11) }
    };

    const digits = {
        0: ['###', '#.#', '#.#', '#.#', '###'], 1: ['#', '#', '#', '#', '#'], 2: ['###', '..#', '###', '#..', '###'], 3: ['###', '..#', '###', '..#', '###'],
        4: ['#.#', '#.#', '###', '..#', '..#'], 5: ['###', '#..', '###', '..#', '###'], 6: ['###', '#..', '###', '#.#', '###'], 7: ['###', '..#', '..#', '..#', '..#'],
        8: ['###', '#.#', '###', '#.#', '###'], 9: ['###', '#.#', '###', '..#', '###'], ':': ['.', '#', '.', '#', '.']
    };
    const api = { CELL, POSES: Object.keys(POSES), themes, noise, dragon, guests, ...props, digits };
    if (typeof module !== 'undefined' && module.exports) module.exports = api; else host.NightwatchArt = api;
})(typeof window !== 'undefined' ? window : null);
