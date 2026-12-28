// 数字雨幻化的形态库：每个形态生成字符粒子、光丝和实体方块，全部为纯计算，参数随机，每次出场都不同。
(() => {
    'use strict';
    const TAU = Math.PI * 2;
    const { sin, cos, abs, min, max, sqrt, floor, exp, PI } = Math;
    const mix = (a, b, t) => a + (b - a) * t;
    const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
    const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
    const norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
    const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];

    // 特殊字形：随机闪变的字符、光点、星芒。其余非负数为字符集下标。
    const RANDOM = -1, DOT = -2, FLARE = -3;
    // 相位的特殊值：RAW 跳过形变，RING 始终正对镜头
    const RAW = -99, RING = -50;
    // 顶点着色器里的形变方式
    const MODE = { still: 0, rain: 1, dragon: 2, wave: 3, jelly: 4, petal: 5, hole: 6, eye: 7, city: 8 };
    const code = char => char.charCodeAt(0) - 32;

    /** 粒子：位置+次序、字形/大小/亮度/色调、走向+相位；光丝：两端位置+次序、宽度/亮度/色调/相位。 */
    class Builder {
        constructor(points, lines, random) {
            this.limit = points; this.lineLimit = lines; this.random = random;
            this.points = new Float32Array(points * 12); this.lines = new Float32Array(lines * 12);
            this.boxes = []; this.count = 0; this.lineCount = 0;
        }
        gauss() { return (this.random() + this.random() + this.random() + this.random() - 2) * 0.87; }
        between(a, b) { return a + (b - a) * this.random(); }
        pick(list) { return list[floor(this.random() * list.length)]; }
        point(x, y, z, u, glyph, size, light, tint = 0, dx = 0, dy = 0, dz = 0, phase = u) {
            if (this.count >= this.limit) return;
            const o = this.count++ * 12, p = this.points;
            p[o] = x; p[o+1] = y; p[o+2] = z; p[o+3] = u; p[o+4] = glyph; p[o+5] = size; p[o+6] = light; p[o+7] = tint;
            p[o+8] = dx; p[o+9] = dy; p[o+10] = dz; p[o+11] = phase;
        }
        line(a, b, ua, ub, width, light, tint = 0, phase = 0) {
            if (this.lineCount >= this.lineLimit) return;
            const o = this.lineCount++ * 12, p = this.lines;
            p[o] = a[0]; p[o+1] = a[1]; p[o+2] = a[2]; p[o+3] = ua; p[o+4] = b[0]; p[o+5] = b[1]; p[o+6] = b[2]; p[o+7] = ub;
            p[o+8] = width; p[o+9] = light; p[o+10] = tint; p[o+11] = phase;
        }
        path(points, u0, u1, width, light, tint, phase) {
            const n = points.length - 1;
            for (let i = 0; i < n; i++) this.line(points[i], points[i+1], mix(u0, u1, i/n), mix(u0, u1, (i+1)/n), width, light, tint, phase);
        }
        /** 点数不足时均匀铺开，多出的粒子重叠在原位且不发光，下次变形时再亮起。 */
        finish() {
            const { count, limit, points } = this;
            if (count && count < limit) for (let i = limit - 1; i >= 0; i--) {
                const from = floor(i * count / limit), extra = i > 0 && floor((i-1) * count / limit) === from;
                points.copyWithin(i*12, from*12, from*12 + 12);
                if (extra) points[i*12+6] = 0;
            }
            return { points, lines: this.lines.subarray(0, this.lineCount * 12), boxes: new Float32Array(this.boxes) };
        }
    }

    const orbit = (radius, height, speed, start = 0, wobble = 0.1) => t => ({
        eye: [sin(start + t*speed) * radius, height + wobble * sin(t*0.21), cos(start + t*speed) * radius], at: [0, 0, 0]
    });

    const forms = {
        // 三维数字雨：镜头在雨幕里缓缓前移
        rain(b, { aspect, backdrop }) {
            const cells = 96, columns = floor(b.limit / (cells + 1)), H = 2.6;
            for (let c = 0; c < columns; c++) {
                const near = c / columns, z = mix(-5.5, backdrop ? 0.5 : 1.7, near**0.8), wide = (3.2 - z) * 0.50 * max(aspect, 0.7) + 0.2;
                const x = b.between(-wide, wide), phase = b.random()*7, speed = b.between(0.10, 0.26), light = b.between(0.35, 1.15), size = b.between(0.046, 0.070);
                for (let i = 0; i < cells; i++) b.point(x, H - 2*H*(i+0.5)/cells, z, b.random(), RANDOM, size, light, 0, speed, 0, 0, phase);
                b.point(x, 0, z, b.random(), FLARE, 0.08, c % 3 ? 0 : light, 0, speed, 1, 0, phase);
            }
            const side = b.pick([-1, 1]);
            return { mode: MODE.rain, hold: 24, haze: 0.10, fog: 0.17, focus: 2.6, blur: 1.0, ambient: 0,
                camera: t => ({ eye: [side*0.35*sin(t*0.07), 0.12*sin(t*0.09), 3.1 - 0.5*(1 - cos(t*0.08))], at: [side*0.1*sin(t*0.05), 0, -1], roll: side*0.05*sin(t*0.06) }) };
        },

        // 代码之墙：悬浮的源码平面，正是绘制这幅画面的程序
        code(b, { aspect, source }) {
            const rows = source.split('\n').map(row => row.replace(/\t/g, '  ').trimEnd()).filter(row => row.trim().length > 3);
            const panes = 17, tilt = b.between(-0.3, 0.3);
            for (let k = 0; k < panes; k++) {
                const z = mix(-4.2, 1.5, k/(panes-1)), wide = (3.3 - z)*0.36*aspect, yaw = b.between(-0.55, 0.55), pitch = b.between(-0.2, 0.2), roll = tilt + b.between(-0.12, 0.12);
                const right = norm([cos(yaw)*cos(roll), sin(roll), sin(yaw)]), down = norm([sin(roll)*0.9, -cos(roll), sin(pitch)]);
                const step = b.between(0.032, 0.052), x0 = b.between(-wide*1.1, wide*0.7), y0 = b.between(-0.2, 1.25)*(3.3-z)*0.36;
                const start = floor(b.random()*rows.length), lines = floor(b.between(22, 46)), light = b.between(0.45, 1);
                for (let r = 0; r < lines; r++) {
                    const row = rows[(start + r) % rows.length], bright = light * (b.random() < 0.09 ? 1.9 : b.between(0.5, 0.9));
                    const tint = b.random() < 0.02 ? 1 : 0;
                    for (let i = 0; i < min(row.length, 92); i++) {
                        if (row[i] === ' ' || row.charCodeAt(i) > 126) continue;
                        const p = [0, 1, 2].map(n => [x0, y0, z][n] + right[n]*i*step + down[n]*r*step*1.9);
                        b.point(...p, clamp((r + i/92)/lines), code(row[i]), step*1.75, bright, tint, ...right, r*0.13 + i*0.012 + k*0.37);
                    }
                    if (b.random() < 0.05) b.point(...[0, 1, 2].map(n => [x0, y0, z][n] + right[n]*min(row.length, 92)*step + down[n]*r*step*1.9), b.random(), FLARE, 0.2, 0.8);
                }
            }
            const side = b.pick([-1, 1]);
            return { mode: MODE.still, haze: 0.08, fog: 0.13, focus: 2.7, blur: 2.6, pulse: [0.55, 1.1, 0.16, 5], ambient: 0.5,
                camera: t => ({ eye: [side*(0.7 - t*0.045), 0.25*sin(t*0.08), 3.3 - t*0.03], at: [side*(0.15 - t*0.012), 0, -1], roll: side*(0.10 - t*0.006) }) };
        },

        // 双螺旋：碱基字符排成横档，外侧是缓慢缠绕的轨道
        dna(b, { aspect }) {
            const length = 2.2 + aspect*1.7, turns = b.between(1.1, 1.45)*length/2.6, radius = b.between(0.5, 0.6), rungs = floor(length*11), hand = b.pick([-1, 1]);
            const at = (s, strand, r = radius) => { const a = hand*s*turns*TAU + strand*PI*0.86; return [cos(a)*r, (s-0.5)*length, sin(a)*r]; };
            const budget = b.limit - rungs*18 - 300;
            for (let i = 0; i < budget; i++) {
                const s = b.random(), strand = i & 1, p = at(s, strand), spread = 0.040 + 0.060*b.random()**2;
                const kind = b.random() < 0.40 ? RANDOM : DOT;
                b.point(p[0]+b.gauss()*spread, p[1]+b.gauss()*spread*1.5, p[2]+b.gauss()*spread, s, kind, kind === DOT ? 0.0085 : b.between(0.026, 0.056), (kind === DOT ? 0.30 : 0.42)*b.between(0.15, 1.2)**2, b.random() < 0.004 ? 1 : 0, 0, 0, 0, s*2 + strand*0.5);
            }
            for (let r = 0; r < rungs; r++) {
                const s = (r+0.5)/rungs, p = at(s, 0, radius*0.94), q = at(s, 1, radius*0.94), d = norm([q[0]-p[0], q[1]-p[1], q[2]-p[2]]), text = 'ACGT01', off = floor(b.random()*6);
                b.line(p, q, s, s, 0.8, 0.22);
                for (let i = 0; i < 16; i++) { const t = (i+0.5)/16; b.point(mix(p[0],q[0],t), mix(p[1],q[1],t), mix(p[2],q[2],t), s, code(text[(i+off)%6]), 0.075, 0.95, r%13 === 4 ? 1 : 0, ...d, s*2 + t*0.5); }
                if (r % 5 === 0) b.point(...at(s, r%2), s, FLARE, 0.34, 1.0);
            }
            for (let k = 0; k < 5; k++) for (const strand of [0, 1]) {
                const r = radius*(1.12 + k*0.075), lag = b.between(-0.05, 0.05), path = [];
                for (let i = 0; i <= 180; i++) path.push(at(i/180, strand + lag*k, r + 0.03*sin(i*0.09 + k)));
                b.path(path, 0, 1, 0.8, 0.42 - k*0.055);
            }
            const lean = b.pick([-1, 1])*(aspect > 1 ? b.between(0.9, 1.2) : b.between(0.35, 0.6));
            return { mode: MODE.still, haze: 0.10, fog: 0.20, focus: 2.7, blur: 1.6, pulse: [0.75, 0.9, 0.22, 7], ambient: 0.45, spin: t => t*0.28*hand, lean,
                camera: t => ({ eye: [0.3*sin(t*0.11), 0.2*sin(t*0.13), 3.3 - 1.05*smooth(0, 24, t)], at: [0, 0, 0] }) };
        },

        // 神经元：从胞体长出枝突，信号沿枝条传递
        neuron(b, { aspect }) {
            const nodes = [[0, 0, 0]], spread = max(aspect, 1);
            while (nodes.length < 9) nodes.push([b.between(-1.7, 1.7)*spread, b.between(-1.3, 1.3), b.between(-2.4, 0.9)]);
            const grow = (from, dir, length, depth, u, light, phase) => {
                const steps = 14, path = [from]; let p = from, d = dir, bend = [b.gauss(), b.gauss(), b.gauss()];
                for (let i = 0; i < steps; i++) {
                    bend = bend.map(v => v*0.72 + b.gauss()*0.34); d = norm(d.map((v, n) => v + bend[n]*0.34));
                    p = p.map((v, n) => v + d[n]*length/steps); path.push(p);
                    if (depth < 4 && i > 1 && b.random() < 0.15) grow(p, norm(d.map(v => v + b.gauss()*1.1)), length*b.between(0.45, 0.8), depth+1, u + (i+1)/steps*0.24, light*0.8, phase);
                }
                const end = min(1, u + 0.24);
                b.path(path, u, end, [2.2, 1.4, 1, 0.8, 0.8][depth], light*0.95, 0, phase);
                for (let i = 0; i < steps; i++) for (let j = 0; j < 3; j++) {
                    const t = b.random(), v = mix(u, end, (i+t)/steps), glyph = b.random() < 0.3, q = path[i].map((x, n) => mix(x, path[i+1][n], t) + b.gauss()*(glyph ? 0.03 : 0.004));
                    b.point(...q, v, glyph ? RANDOM : DOT, glyph ? 0.034 : 0.011, light*b.between(0.3, 0.9), 0, 0, 0, 0, v*1.6 + phase);
                }
                if (depth < 3 && b.random() < 0.55) b.point(...p, end, FLARE, b.between(0.20, 0.42), light*0.8);
            };
            nodes.forEach((node, k) => {
                const light = k ? 0.65 : 1, phase = b.random(), arms = k ? 9 : 18;
                for (let i = 0; i < arms; i++) grow(node, norm([b.gauss(), b.gauss(), b.gauss()]), b.between(1.0, 2.1)*(k ? 0.75 : 1), 0, k ? 0.3 : 0, light, phase);
                for (let i = 0; i < (k ? 260 : 1100); i++) { const d = norm([b.gauss(), b.gauss(), b.gauss()]), r = (k ? 0.045 : 0.075)*b.random()**0.4; b.point(...node.map((v, n) => v + d[n]*r), k ? 0.3 : 0, DOT, 0.012, light*0.42, 0, 0, 0, 0, phase); }
                b.point(...node, 0, FLARE, k ? 0.6 : 1.1, light*1.2, k % 4 === 3 ? 1 : 0, 0, 0, 0, phase);
            });
            return { mode: MODE.still, haze: 0.16, fog: 0.20, focus: 2.7, blur: 1.8, pulse: [0.55, 2.4, 0.30, 7], ambient: 0.35, slow: true, camera: t => ({ eye: [sin(t*0.055)*3.1, 0.35*sin(t*0.09), cos(t*0.055)*(3.4 - 1.2*smooth(0, 40, t))], at: [0, 0, 0] }) };
        },

        // 觉醒之眼：虹膜由字符织成，会转动和眨眼
        eye(b) {
            const X = 1.42, lid = x => 0.66*max(0, 1 - (x/X)**2)**0.82, fibres = 520, seeds = Array.from({ length: fibres }, () => b.random());
            const iris = floor(b.limit*0.62);
            for (let i = 0; i < iris; i++) {
                const f = floor(b.random()*fibres), a = f/fibres*TAU, r = 0.215 + 0.345*b.random()**0.85, n = seeds[f], w = a + 0.05*sin(r*26 + n*9);
                const ring = 0.55 + 0.45*sin(r*95), rim = smooth(0.6, 0.53, r)*(1 + 1.7*exp(-(((r-0.255)/0.022)**2)) + 0.9*exp(-(((r-0.52)/0.02)**2)));
                const glyph = b.random() < 0.5;
                b.point(cos(w)*r, sin(w)*r, 0.10 - r*r*0.35, r, glyph ? RANDOM : DOT, glyph ? b.between(0.016, 0.032) : 0.011, (0.18 + 0.6*n*ring)*rim, n > 0.985 ? 1 : 0, 0, 0, 0, r*2.2 + n*0.5);
            }
            for (let k = 0; k < 7; k++) { const path = [], r = [0.205, 0.215, 0.235, 0.36, 0.47, 0.545, 0.565][k]; for (let i = 0; i <= 120; i++) path.push([cos(i/120*TAU)*r, sin(i/120*TAU)*r, 0.1 - r*r*0.35]); b.path(path, 0, 1, k < 2 ? 2 : 0.8, [2.3, 1.2, 0.4, 0.18, 0.18, 0.5, 0.25][k]); }
            b.point(0.075, 0.09, 0.13, 0.2, FLARE, 0.62, 1.3);
            // 眼睑外的皮肤：沿眼形一圈圈展开的字符
            const left = b.limit - b.count - 4;
            for (let i = 0; i < left; i++) {
                const upper = b.random() < 0.55 ? 1 : -1, ring = floor(34*b.random()**1.25), x = b.between(-1, 1)*(ring ? 1.55*(X + ring*0.05) : X), k = ring*0.052 + 0.03;
                const base = 0.70*max(0, 1 - (x/(X + ring*0.05))**2)**0.8, y = upper*(base*(1 + ring*0.02) + k);
                const crease = ring === 0 ? 1.5 : ring === 3 && upper > 0 ? 1.2 : 0.62*exp(-ring*0.075);
                b.point(x, y, -0.05 - ring*0.012, clamp(0.4 + ring/60), ring ? RANDOM : DOT, ring ? b.between(0.026, 0.044) : 0.013, crease*b.between(0.3, 1), 0, 0, 0, 0, RAW + 40 + (ring*0.09 + b.random()*0.05));
            }
            for (const s of [1, -1]) for (const off of [0, 0.012]) { const path = []; for (let i = 0; i <= 160; i++) { const x = mix(-X, X, i/160); path.push([x, s*(lid(x) + off), 0.02]); } b.path(path, 0, 1, 1.4, 1.0 - off*40, 0, 2); }
            const drift = b.pick([-1, 1]);
            return { mode: MODE.eye, haze: 0.10, fog: 0.10, focus: 2.9, blur: 0.8, pulse: [0.6, 1.2, 0.22, 5], ambient: 0.55, camera: t => ({ eye: [drift*0.55*sin(t*0.09), 0.18*sin(t*0.07), 3.35 - 1.2*smooth(1, 25, t)], at: [0, 0, 0], roll: drift*0.12*sin(t*0.06) }) };
        },

        // 面孔：雨丝在看不见的面庞上流过，勾出五官
        face(b) {
            const g = (x, w) => exp(-((x/w)**2));
            const wide = y => 0.66*max(0, 1 - abs(y)**4.6)**0.5*(1 - 0.40*smooth(0.12, -1.0, y));
            const relief = (x, y) => {
                const a = abs(x), w = wide(y); if (a >= w) return null;
                let z = 0.62*(1 - (a/w)**2.4)**0.5*max(0, 1 - abs(y)**3.2)**0.5;
                z += 0.20*smooth(0.30, -0.13, y)*smooth(-0.22, -0.13, y)*g(x, 0.050 + 0.045*smooth(0.1, -0.13, y)) + 0.05*g(a - 0.072, 0.032)*g(y + 0.135, 0.045);
                z += 0.055*g(y - 0.30 + a*a*0.5, 0.055)*smooth(0.46, 0.30, a) - 0.120*g(a - 0.215, 0.115)*g(y - 0.165, 0.070) + 0.070*g(a - 0.215, 0.080)*g(y - 0.150, 0.036) - 0.022*g(a - 0.215, 0.085)*g(y - 0.128, 0.008);
                z += 0.045*g(a - 0.33, 0.12)*g(y + 0.06, 0.13) - 0.035*g(a - 0.34, 0.10)*g(y + 0.34, 0.16);
                z += 0.055*g(y + 0.345, 0.030)*smooth(0.17, 0.05, a) + 0.065*g(y + 0.415, 0.036)*smooth(0.15, 0.04, a) - 0.035*g(y + 0.378, 0.010)*smooth(0.17, 0.11, a) - 0.02*g(x, 0.02)*g(y + 0.27, 0.05) + 0.06*g(x, 0.13)*g(y + 0.66, 0.10) - 0.025*g(x, 0.12)*g(y + 0.50, 0.035);
                return z;
            };
            const key = norm([-0.55, 0.62, 0.62]), side = b.pick([-1, 1]), columns = 118, skin = floor(b.limit*0.97), phases = Array.from({ length: columns }, () => b.random()*3);
            for (let i = 0; i < skin; i++) {
                const c = floor(b.random()*columns), y = b.between(-1.0, 1.0), x = ((c + 0.5)/columns*2 - 1)*0.66, z = relief(x, y);
                if (z === null) { if (b.random() < 0.8) i--; continue; }
                const e = 0.006, zx = relief(x + e, y) ?? z, zy = relief(x, y + e) ?? z, n = norm([-(zx - z)/e, -(zy - z)/e, 1]);
                const lit = max(0, n[0]*key[0]*side + n[1]*key[1] + n[2]*key[2])**2.2, rim = (1 - n[2])**2*0.45, glyph = b.random() < 0.5;
                b.point(x, y, z - 0.3, (1 - y)/2, glyph ? RANDOM : DOT, glyph ? b.between(0.018, 0.030) : 0.0095, (0.03 + 1.05*lit + rim)*b.between(0.4, 1), 0, 0, 0, 0, phases[c] - (1 - y)*0.55);
            }
            for (const s of [-1, 1]) { b.point(s*0.215, 0.135, relief(0.215, 0.135) - 0.27, 0.4, FLARE, 0.42, 0.95, 0, 0, 0, 0, RAW); }
            b.point(0, 0.47, relief(0, 0.47) - 0.28, 0.4, FLARE, 0.22, 0.9, 1, 0, 0, 0, RAW);
            return { mode: MODE.still, haze: 0.12, fog: 0.12, focus: 2.8, blur: 1.0, pulse: [0.55, 1.5, 0.20, 5], ambient: 0.7, camera: t => { const a = side*0.62*cos(t*0.12), r = 3.5 - 0.7*smooth(2, 24, t); return { eye: [sin(a)*r, 0.10*sin(t*0.12), cos(a)*r], at: [0, 0.0, 0] }; } };
        },

        // 光之树：光丝自根部收束成树干，再向上舒展、垂落
        tree(b, { aspect }) {
            const strands = 210, spreadX = clamp(aspect, 0.8, 1.55), twist = b.pick([-1, 1])*b.between(1.5, 2.8), each = floor((b.limit - strands)/strands);
            for (let k = 0; k < strands; k++) {
                const a = k*2.39996, layer = b.random(), root = b.between(0.25, 1.15), crown = b.between(0.45, 1.55), droop = b.between(0.2, 1.15), top = b.between(0.35, 1.05), kink = b.random()*TAU;
                const at = s => {
                    const foot = max(0, 1 - s/0.30)**2.1, head = max(0, (s - 0.46)/0.54), r = 0.045 + 0.055*layer + root*foot + crown*head**1.45;
                    const turn = a + twist*s + 0.35*sin(s*7 + kink)*head;
                    return [cos(turn)*r*spreadX, -1.06 + 1.45*min(s/0.6, 1) - 0.1*foot*root + top*sin(head*PI*0.62) - droop*head**3.2 + 0.02*sin(s*22 + kink), sin(turn)*r];
                };
                const path = []; for (let i = 0; i <= 34; i++) path.push(at(i/34)); b.path(path, 0, 1, 0.8, 0.26 + layer*0.14, 0, layer);
                const light = 0.30 + 0.70*layer;
                for (let i = 0; i < each; i++) {
                    const s = (i + b.random())/each, p = at(s), loose = s > 0.5 ? 0.006 + 0.014*s : 0.008, kind = s > 0.35 && b.random() < 0.42 ? RANDOM : DOT;
                    b.point(p[0]+b.gauss()*loose, p[1]+b.gauss()*loose, p[2]+b.gauss()*loose, s, kind, kind === DOT ? 0.012 : b.between(0.022, 0.042), light*b.between(0.3, 1)*(0.42 + 0.8*smooth(0.42, 0.75, s) + 0.25*smooth(0.25, 0, s)), 0, 0, 0, 0, s*1.3 + layer);
                }
                b.point(...at(1), 1, FLARE, b.between(0.16, 0.42), 0.95, k % 23 === 0 ? 1 : 0);
            }
            return { mode: MODE.still, haze: 0.13, fog: 0.22, focus: 2.9, blur: 1.5, pulse: [0.5, 1.7, 0.20, 6], ambient: 0.5, slow: true, spin: t => t*0.10, camera: t => ({ eye: [0, 0.25*sin(t*0.1) - 0.05, 4.0 - 0.65*smooth(2, 24, t)], at: [0, 0.16, 0] }) };
        },

        // 数字之城：一段连续飞行。高空盘旋、俯冲入街、转进横街、拉升俯瞰、贴地仰望、远眺收尾
        city(b, { reach = 0 } = {}) {
            const towers = [], step = 0.62, avenue = r => r % 11 === 10;
            for (let r = 0; r < 68; r++) if (!avenue(r)) for (const side of [-1, 1]) for (let c = 0; c < (reach || r > 13 && r < 32 ? 14 : 7); c++) {   // 镜头转入横街的一带和跨屏时铺得更宽
                if (b.random() < 0.10) continue;
                const near = exp(-(c < 7 ? c*0.33 : 1.6)), w = b.between(0.24, 0.46), d = b.between(0.24, 0.46), h = 0.16 + (b.random()**2.1)*(0.55 + 2.3*near);
                towers.push({ x: side*(0.60 + c*step + b.between(-0.05, 0.05) + (c ? 0 : 0.05)), z: 2.6 - r*step, w, d, h, hot: b.random() < 0.035, near });
            }
            const area = towers.reduce((sum, t) => sum + (t.h*(t.w + t.d) + 0.05)*(0.25 + t.near), 0), budget = b.limit - 5000;
            for (const t of towers) {
                const { x, z, w, d, h } = t, u = clamp((2.6 - z)/42), tint = t.hot ? 1 : 0, light = t.hot ? 1.5 : 1.05;
                b.boxes.push(x, z, w, d, h, u, tint, 0);
                const corner = (i, y) => [x + (i === 0 || i === 3 ? -w/2 : w/2), y, z + (i < 2 ? d/2 : -d/2)];
                for (let i = 0; i < 4; i++) { b.line(corner(i, 0), corner(i, h), u, u, 1, light, tint, t.near); b.line(corner(i, h), corner((i+1)%4, h), u, u, 1, light, tint, t.near); }
                if (h > 1.15 || t.hot) { const top = h + b.between(0.12, 0.4); b.line([x, h, z], [x, top, z], u, u, 1, light, tint); b.point(x, top, z, u, FLARE, 0.34, 1.1, b.random() < 0.3 ? 1 : tint, 0, 0, 0, b.random()); }
                // 临街和朝向镜头的两面排满竖向字符
                let left = floor(budget*(h*(w + d) + 0.05)*(0.25 + t.near)/area);
                while (left > 0) {
                    const front = b.random() < w/(w + d), size = b.between(0.026, 0.044), run = min(left, floor(b.between(5, h/size))), across = (floor(b.random()*7) + 0.5)/7 - 0.5, y0 = b.between(0, max(0, h - run*size)), phase = b.random();
                    const back = b.random() < 0.25 ? -1 : 1, px = front ? x + across*w : x - Math.sign(x)*back*(w/2 + 0.004), pz = front ? z + back*(d/2 + 0.004) : z + across*d, dir = front ? [1, 0, 0] : [0, 0, 1];
                    for (let i = 0; i < max(run, 1); i++) b.point(px, y0 + i*size, pz, u, RANDOM, size*1.25, light*b.between(0.35, 1.0), tint, ...dir, phase - i*0.03);
                    left -= max(run, 1);
                }
            }
            for (let i = 0; i < 2560; i++) { const lane = i % 5, z = 3 - (floor(i/5)/512)*43; b.point([-0.17, -0.10, 0, 0.10, 0.17][lane], 0.004, z, clamp((2.6 - z)/42), DOT, 0.013, lane === 2 ? 1.5 : 0.75, lane === 2 ? 1 : 0, 0, 0, 0, z*0.5 + (lane === 2 ? 0.5 : 0)); }
            for (let i = 0; i < 2100; i++) { const z = 2.6 - (floor(i/350)*11 + 10)*step, lane = i % 3 - 1; b.point((floor(i/3)%117/58 - 1)*8, 0.004, z + lane*0.11, clamp((2.6 - z)/42), DOT, 0.011, lane ? 0.6 : 1.1, lane ? 0 : 1, 0, 0, 0, i*0.004); }
            // 机位关键帧：时刻、镜头位置、注视点、侧倾；左右随机镜像
            const s = b.pick([-1, 1]), keys = [
                [0, 2.7, 4.0, 4.3, 0.5, 0.2, 0.8, 0.14], [6, 1.7, 3.9, 3.1, 0.1, 0.2, -0.2, 0.08], [12, 0, 3.4, 1.3, 0, 0.2, -2.0, 0], [18, 0, 1.3, -0.6, 0, 0.5, -3.2, 0],
                [23, 0, 0.5, -3.0, 0, 0.55, -6.0, 0], [29, 0.04, 0.32, -6.4, 0, 0.75, -9.8, 0], [33.5, 0, 0.42, -9.2, 0.9, 0.55, -11.2, -0.12], [37, 0.24, 0.5, -10.34, 2.6, 0.6, -10.6, -0.2],
                [42, 1.5, 0.6, -10.42, 4.2, 0.8, -10.5, -0.05], [47, 2.8, 1.7, -10.5, 3.2, 0.4, -12.6, 0.12], [52, 2.5, 3.5, -11.6, 0.7, 0.2, -13.8, 0.16], [57, 1.0, 3.7, -13.1, 0.1, 0, -14.7, 0.08],
                [62, 0, 3.2, -14.4, 0, 0, -16.0, 0], [68, 0, 0.9, -16.8, 0, 0.6, -19.6, 0], [74, -0.04, 0.16, -19.6, 0, 1.0, -22.0, 0], [80, 0, 0.55, -22.8, 0, 1.6, -25.2, 0.05],
                [86, 0, 2.7, -24.8, -0.7, 0.7, -27.2, 0.10], [93, -1.9, 4.4, -25.4, -0.2, 0, -28.6, -0.08], [104, -2.6, 5.2, -26.6, 0.4, 0, -30.2, -0.12]
            ];
            const slope = (i, n) => { const a = keys[max(0, i - 1)], c = keys[min(keys.length - 1, i + 1)]; return (c[n] - a[n])/(c[0] - a[0]); };
            const track = (t, n) => { let i = 0; while (i < keys.length - 2 && t > keys[i+1][0]) i++; const a = keys[i], c = keys[i+1], span = c[0] - a[0], x = clamp((t - a[0])/span), y = 1 - x; return y*y*(1 + 2*x)*a[n] + x*y*y*span*slope(i, n) + x*x*(1 + 2*y)*c[n] - x*x*y*span*slope(i + 1, n); };
            return { mode: MODE.city, hold: 92, haze: 0.62, fog: 0.11, focus: 3, blur: 0.4, pulse: [0.62, 0.9, 0.34, 4], ambient: 0.35, solid: true, camera: t => ({ eye: [s*track(t, 1), track(t, 2), track(t, 3)], at: [s*track(t, 4), track(t, 5), track(t, 6)], roll: s*track(t, 7) }) };
        },

        // 数据之花：花瓣逐层绽放，花心是黄金角球
        flower(b) {
            const layers = [0, 1, 2, 3].map(i => ({ n: b.pick([9, 11, 13, 8]) + i, len: 0.62 + i*0.24, wide: b.between(0.21, 0.28)*(0.75 + i*0.18) }));
            const heart = 1500, total = layers.reduce((s, l) => s + l.n*l.len*l.wide, 0), budget = b.limit - heart - 300;
            const outline = r => sqrt(max(0, sin(PI*min(1, r)**1.25)));
            layers.forEach((layer, k) => {
                const each = floor(budget*layer.len*layer.wide/total);
                for (let p = 0; p < layer.n; p++) {
                    const angle = (p + (k%2)*0.5)/layer.n*TAU + k*0.21 + 10*k, hot = b.random() < 0.10 ? 1 : 0, shift = b.random();
                    const at = (r, v) => [r*layer.len, v*outline(r)*layer.wide, angle];
                    for (let i = 0; i < each; i++) {
                        const vein = b.random() < 0.62, r = b.random()**0.8, v = vein ? (floor(b.random()*13)/6 - 1)*0.94 : b.between(-1, 1), glyph = b.random() < 0.38;
                        b.point(...at(r, v), r, glyph ? RANDOM : DOT, glyph ? b.between(0.020, 0.036) : 0.010, (vein ? 0.85 : 0.5)*b.between(0.35, 1)*(1.15 - 0.5*r), 0, 0, 0, 0, r + shift);
                    }
                    for (const v of [-1, 1]) { const path = []; for (let i = 0; i <= 26; i++) path.push(at(0.04 + 0.96*i/26, v)); b.path(path, 0, 1, 1, 0.95, hot, shift); }
                    for (const v of [-0.45, 0, 0.45]) { const path = []; for (let i = 0; i <= 10; i++) path.push(at(0.04 + 0.95*i/10, v)); b.path(path, 0, 1, 0.8, v ? 0.26 : 0.62, 0, shift); }
                    b.point(...at(1, 0), 1, FLARE, 0.40, 1.1, hot, 0, 0, 0, shift + 1);
                }
            });
            for (let i = 0; i < heart; i++) { const y = 1 - 2*(i + 0.5)/heart, r = sqrt(1 - y*y), a = i*2.39996; b.point(cos(a)*r*0.225, 0.16 + y*0.2, sin(a)*r*0.225, 0, DOT, 0.0155, 0.42 + 0.3*max(0, y), 0, 0, 0, 0, RAW); }
            const side = b.random()*TAU;
            return { mode: MODE.petal, flat: (x, y, z, phase) => phase < -40 ? [x, y, z] : [cos(z)*x, y*0, sin(z)*x], haze: 0.13, fog: 0.16, focus: 2.9, blur: 1.1, pulse: [0.55, 1.5, 0.20, 6], ambient: 0.45, camera: t => { const e = 1.02 + 0.22*sin(t*0.12), r = 3.35 - 0.95*smooth(5, 25, t), a = side + t*0.09; return { eye: [cos(a)*cos(e)*r, sin(e)*r, sin(a)*cos(e)*r], at: [0, 0.08, 0] }; } };
        },

        // 视界：吸积盘按真实透镜公式弯折，盘后方的光绕到黑洞上下
        hole(b) {
            const disk = floor(b.limit*0.93);
            for (let i = 0; i < disk; i++) {
                const r = 0.60 + 1.75*b.random()**1.55, band = 0.5 + 0.5*sin(r*31 + 2*sin(r*13)), glyph = b.random() < 0.36;
                b.point(r, b.random()*TAU, b.gauss()*0.018*(0.4 + r), clamp((r - 0.6)/1.8), glyph ? RANDOM : DOT, glyph ? b.between(0.018, 0.036) : 0.0095, (0.10 + 0.9*band**2)*(1.7*exp(-(r - 0.6)*1.5) + 0.10), b.random() < 0.003 ? 1 : 0, 0, 0, 0, r*1.4 + b.random()*0.1);
            }
            for (let i = 0; i < b.limit - disk; i++) { const a = b.random()*PI, r = 0.505 + 0.006*b.gauss() + 0.02*b.random()**6; b.point(cos(a)*r, sin(a)*r, 0, 0, DOT, 0.009, 0.45, 0, 0, 0, 0, RING); }
            const tilt = b.pick([-1, 1])*b.between(0.12, 0.3);
            return { mode: MODE.hole, flat: (x, y, z, phase) => phase < -40 ? [x, y, 0] : [cos(y)*x, 0, sin(y)*x], haze: 0.07, fog: 0.10, focus: 3.2, blur: 1.0, pulse: [0.75, 0.7, 0.18, 6], ambient: 0.25, camera: t => { const e = 0.09 + 0.26*(0.5 - 0.5*cos(t*0.13)), r = 3.9 - 0.75*smooth(3, 25, t); return { eye: [0, sin(e)*r, cos(e)*r], at: [0, 0, 0], roll: tilt }; } };
        },

        // 游龙：龙身沿首部走过的轨迹蜿蜒前行
        dragon(b, { aspect, reach = 0 }) {
            // reach：跨屏时横向能游到的范围。路线拉长，龙身比例不变
            const wide = max(clamp(aspect, 0.62, 1.35), reach), SPAN = 4.3*min(1, 1.35/wide), LEN = 6.2, girth = s => 0.088*smooth(-0.02, 0.10, s)**0.5*(0.72 + 0.5*sin(PI*min(1, s*1.15)**0.8))*(1 - smooth(0.55, 1.0, s)*0.93);
            const body = floor(b.limit*0.66), rings = 330, around = floor(body/rings);
            for (let i = 0; i < rings; i++) for (let j = 0; j < around; j++) {
                const s = (i + (j%2)*0.5)/rings, a = (j + b.random()*0.3)/around*TAU, r = girth(s), belly = sin(a) < -0.55, scale = b.random() < 0.55;
                b.point(s, cos(a)*r, sin(a)*r, 0.12 + s*0.88, scale ? RANDOM : DOT, scale ? 0.016 + r*0.24 : 0.009, (belly ? 0.35 : 0.75)*b.between(0.35, 1.1)*(0.75 + 0.25*sin(s*330*PI/3)), 0, 0, 0, 0, s*3);
            }
            const head = (f, side, up) => [-f/LEN, side, up], spray = (path, n, w, light, tint = 0, u = 0.05) => { for (let i = 0; i < n; i++) { const t = b.random()*(path.length - 1), k = floor(t), p = path[k], q = path[min(k+1, path.length-1)], v = t - k; b.point(...[0, 1, 2].map(m => mix(p[m], q[m], v) + b.gauss()*w*(m ? 1 : 1/LEN)*(1 - t/path.length*0.7)), u, DOT, 0.010, light*b.between(0.4, 1), tint, 0, 0, 0, u*3); } };
            const curve = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i/n));
            // 头：颅骨、眉弓、长吻、下颌
            const skull = [[0.02, 0, 0.03, 0.12, 0.092, 0.085, 1500], [0.17, 0, 0.012, 0.13, 0.058, 0.044, 1300], [0.285, 0, 0.020, 0.045, 0.052, 0.036, 700], [0.13, 0, -0.072, 0.13, 0.042, 0.017, 650]];
            for (const [f, s, h, a, c, d, n] of skull) for (let i = 0; i < n; i++) { const v = norm([b.gauss(), b.gauss(), b.gauss()]); b.point(...head(f + v[0]*a, s + v[1]*c, h + v[2]*d), 0.02, DOT, 0.0105, b.between(0.35, 0.95)*(0.55 + 0.45*max(0, v[2])), 0, 0, 0, 0, b.random()); }
            for (const side of [-1, 1]) {
                b.point(...head(0.095, side*0.066, 0.072), 0, FLARE, 0.17, 1.6, 1, 0, 0, 0, RAW + 40);
                const brow = curve(8, t => head(0.15 - t*0.16, side*(0.05 + 0.04*t), 0.085 + 0.035*sin(t*PI)));
                b.path(brow, 0, 0.1, 1.4, 0.9); spray(brow, 160, 0.006, 0.9);
                // 角分叉，向后扬起
                const horn = curve(16, t => head(-0.02 - 0.42*t, side*(0.055 + 0.13*t - 0.05*t*t), 0.10 + 0.20*t + 0.09*sin(t*PI))), tine = curve(8, t => head(-0.20 - 0.13*t, side*(0.107 + 0.09*t), 0.262 + 0.13*t));
                b.path(horn, 0, 0.15, 1.6, 0.95); spray(horn, 420, 0.013, 0.95); b.path(tine, 0.08, 0.15, 1.3, 0.85); spray(tine, 170, 0.009, 0.9);
                // 长须飘动由次序参数控制的相位带起
                for (let k = 0; k < 2; k++) { const w = curve(36, t => head(0.30 - 0.05*k + 0.10*sin(t*PI*0.8) - 0.85*t*t, side*(0.045 + 0.34*t + 0.05*sin(t*9 + k*2)), -0.005 - 0.03*k + 0.17*sin(t*4.4 + side*0.4 + k)*t)); b.path(w, 0, 0.3, 1.1, 0.85 - 0.3*k, 0, 0.5*k); spray(w, 150, 0.004, 0.8); }
                for (let k = 0; k < 26; k++) { const a = b.between(-0.7, 1.25), l = b.between(0.16, 0.42), w = curve(9, t => head(-0.05 - l*t, side*cos(a)*(0.085 + 0.13*t*l*3), 0.02 + sin(a)*(0.085 + 0.10*t) + 0.025*sin(t*6 + k))); b.path(w, 0.02, 0.2, 0.8, 0.42); spray(w, 60, 0.004, 0.75); }
                // 四足与爪
                for (const s of [0.24, 0.60]) {
                    const r = girth(s), joints = [[0, side*r*0.7, -r*0.5], [-0.020, side*(r + 0.12), -r - 0.07], [0.022, side*(r + 0.15), -r - 0.20]].map(([f, q, h]) => [s - f, q, h]);
                    b.path(joints, s, s + 0.1, 1.6, 0.8); spray(joints, 460, 0.022, 0.75, 0, s);
                    for (let c = 0; c < 4; c++) { const claw = curve(6, t => [joints[2][0] - 0.022*t*(c < 3 ? 1 : -0.7), joints[2][1] + side*0.0 + (c - 1)*0.035*t, joints[2][2] - 0.03*sin(t*PI) - 0.022*t]); b.path(claw, s, s + 0.1, 1.2, 1.0); }
                }
            }
            for (let i = 0; i < 150; i++) { const s = 0.02 + 0.95*i/150, r = girth(s), h = 0.030 + r*0.75*(0.75 + 0.25*sin(i*0.9)); const fin = [[s, 0, r], [s + 0.010, 0, r + h*0.65], [s + 0.021, 0, r + h]]; b.path(fin, s, s, 1.1, 0.75); if (i % 12 === 0) b.point(...fin[2], s, FLARE, 0.12, 0.7); }
            for (let k = 0; k < 44; k++) { const a = b.between(-1.2, 1.2), l = b.between(0.03, 0.085), w = curve(9, t => [0.985 + l*t, sin(a)*0.13*t**0.8, cos(a)*0.13*t**0.8*0.8]); b.path(w, 0.95, 1, 0.8, 0.55); spray(w, 60, 0.004, 0.75, 0, 0.97); }
            // 护身祥云与龙珠
            const spare = b.limit - b.count - 700;
            for (let i = 0; i < 640; i++) { const v = norm([b.gauss(), b.gauss(), b.gauss()]); b.point(...head(0.66 + v[0]*0.052, v[1]*0.052, 0.02 + v[2]*0.052), 0, DOT, 0.011, 0.9, 1, 0, 0, 0, RAW + 40); }
            b.point(...head(0.66, 0, 0.02), 0, FLARE, 0.42, 1.0, 1, 0, 0, 0, RAW + 40);
            for (let i = 0; i < spare; i++) { const s = b.random()*1.05, a = b.random()*TAU, r = girth(min(s, 0.99)) + 0.03 + 0.32*b.random()**2.6; b.point(s, cos(a)*r, sin(a)*r, 1, b.random() < 0.3 ? RANDOM : DOT, b.random() < 0.3 ? 0.028 : 0.009, 0.22*b.random(), 0, 0, 0, 0, b.random()); }
            const start = b.random()*TAU;
            return { mode: MODE.dragon, flat: x => { const q = start - x*SPAN; return [1.5*wide*sin(q), 0.46*sin(q*2 + 0.7), 0.95*cos(q)]; }, param: [start, 0.34*min(1, 1.35/wide)**0.5, SPAN, wide], hold: 36, haze: 0.11, fog: 0.15, focus: 3.1, blur: 1.1, pulse: [0.7, 1.0, 0.45, 5], ambient: reach ? 1.15 : 0.6, camera: t => ({ eye: [0.5*sin(t*0.08), 0.35 + 0.3*sin(t*0.1), 4.7 - 0.5*sin(t*0.12)], at: [0, 0, 0], roll: 0.04*sin(t*0.09) }) };
        },

        // 夜海月升：字符织成的海面与一轮明月
        ocean(b, { aspect }) {
            const moon = floor(b.limit*0.10), wide = 2.6*max(aspect, 0.8) + 0.9, rows = 210, columns = floor((b.limit - moon - 40)/rows);
            for (let r = 0; r < rows; r++) { const n = r/rows, z = mix(2.75, -7.2, n**1.15); for (let c = 0; c < columns; c++) { const x = ((c + 0.5 + (r%2)*0.5)/columns*2 - 1)*wide*(0.42 + n), glitter = exp(-((x/(0.34 + 0.5*n))**2)); const glyph = n > 0.12 && n < 0.45 && (c + r) % 3 === 0; b.point(x, 0, z, n, glyph ? RANDOM : DOT, glyph ? 0.036 : 0.012 + n*0.006, (0.34 + 1.5*glitter)*smooth(-0.05, 0.22, n), 0, 0, 0, 0, n*3 + b.random()*0.25); } }
            for (let r = 0; r < 46; r++) { const n = r/46, z = mix(1.8, -7, n**1.25), path = []; for (let i = 0; i <= 64; i++) path.push([(i/32 - 1)*wide*(0.42 + n), 0, z]); b.path(path, n, n, 0.8, 0.20); }
            for (let i = 0; i < moon; i++) { const q = sqrt((i + 0.5)/moon), a = i*2.39996, x = cos(a)*q, y = sin(a)*q, sea = 0.62 + 0.22*sin(x*4.1 + 1.7*sin(y*3.3 + 1)) + 0.16*sin(y*7.3 + 2.1*sin(x*5.7)) + 0.10*sin(x*17 + 3*sin(y*13))*cos(y*19); b.point(x*1.25, 1.75 + y*1.25, -7.4, 0.9 + 0.1*q, DOT, 0.030, 2.6*sea*(0.55 + 0.9*q**6), 0, 0, 0, 0, RAW); }
            for (let k = 0; k < 3; k++) { const path = []; for (let i = 0; i <= 120; i++) { const a = i/120*TAU, r = 1.27 + k*0.05; path.push([cos(a)*r, 1.75 + sin(a)*r, -7.4]); } b.path(path, 0.8, 1, 1, [4, 1, 0.5][k], 0, RAW); }
            const side = b.pick([-1, 1]);
            return { mode: MODE.wave, param: [b.random()*20, b.between(0.75, 1.25), side, 0], haze: 0.20, fog: 0.09, focus: 3.4, blur: 0.9, pulse: [0.85, 0.5, 0.16, 5], ambient: 0.25, camera: t => ({ eye: [side*(0.5 - 0.04*t), 0.42 + 0.07*sin(t*0.3), 3.0 - 0.05*t], at: [0, 0.42, -3], roll: 0.03*sin(t*0.25) }) };
        },

        // 水母：伞盖一张一缩，触须拖着数据
        jelly(b, { aspect }) {
            const family = [[0, 0.32, 0, 0.62], [-0.95*max(aspect, 0.8), 0.02, -1.5, 0.42], [1.05*max(aspect, 0.8), 0.62, -2.0, 0.44], [0.72*max(aspect, 0.9), -0.45, -0.7, 0.2]], weight = family.reduce((s, f) => s + f[3]**1.3, 0);
            family.forEach(([ox, oy, oz, size], k) => {
                const n = floor(b.limit*size**1.3/weight), phase = b.random(), dim = k ? 0.9 : 1.45;
                const bell = (v, a, inner = 1) => { const q = v*PI*0.56, scallop = 1 + 0.035*sin(a*16)*v**4; return [sin(q)*size*inner*scallop*cos(a), cos(q)*size*0.82*inner, sin(q)*size*inner*scallop*sin(a)]; };
                const put = (p, u, kind, s, l, tint, ph) => b.point(...p, u, kind, s, l*dim, tint, ox, oy, oz, ph);
                for (let i = 0; i < n*0.52; i++) { const v = sqrt(b.random()), a = b.random() < 0.55 ? floor(b.random()*32)/32*TAU + b.gauss()*0.012 : b.random()*TAU, glyph = b.random() < 0.3; put(bell(v, a, b.random() < 0.25 ? 0.72 : 1), v*0.4, glyph ? RANDOM : DOT, (glyph ? b.between(0.020, 0.034) : 0.0105)*sqrt(size/0.62), b.between(0.2, 0.75)*(0.45 + 0.9*v**5), 0, v*0.8 + phase); }
                const arms = k ? 20 : 34;
                for (let j = 0; j < arms; j++) {
                    const inner = j % 3 === 0, a = j/arms*TAU, r = size*(inner ? 0.26 : 0.94), length = size*b.between(1.5, 3.1)*(inner ? 0.75 : 1), wave = b.random()*TAU, y0 = size*(inner ? 0.18 : -0.13);
                    const at = s => [cos(a + 0.4*s*sin(wave))*r*(1 - 0.35*s) + size*0.09*sin(s*9 + wave)*s, y0 - s*length, sin(a + 0.4*s*cos(wave))*r*(1 - 0.35*s) + size*0.09*cos(s*8 + wave)*s];
                    const each = floor(n*0.47/arms);
                    for (let i = 0; i < each; i++) { const s = b.random()**0.9, p = at(s), wob = inner ? size*0.045*(1 - s) : 0.006, glyph = inner && b.random() < 0.5; put(p.map(v => v + b.gauss()*wob), 0.4 + s*0.6, glyph ? RANDOM : DOT, glyph ? 0.030*sqrt(size/0.62) : 0.0095, b.between(0.3, 0.9)*(1 - 0.7*s), 0, 0.8 + s*1.6 + phase); }
                    if (j % 4 === 0) put(at(1), 1, FLARE, 0.13, 0.7, j % 16 === 0 ? 1 : 0, 0.5);
                }
            });
            return { mode: MODE.jelly, haze: 0.18, fog: 0.22, focus: 3.1, blur: 1.6, pulse: [0.6, 1.5, 0.24, 6], ambient: 0.3, camera: t => ({ eye: [sin(t*0.06)*0.9, -0.25 + 0.012*t, 3.45 - 0.02*t], at: [0, -0.18 + 0.006*t, -0.2], roll: 0.05*sin(t*0.11) }) };
        },

        // 数字星球：字符大陆、环带与城市间的弧光
        planet(b) {
            const f = Array.from({ length: 9 }, () => [b.gauss()*3.4, b.gauss()*3.4, b.gauss()*3.4, b.random()*TAU, b.between(0.5, 1)]);
            const land = p => f.reduce((s, [x, y, z, o, a]) => { const w = p[0]*x + p[1]*y + p[2]*z + o; return s + a*(sin(w) + 0.45*sin(w*2.7 + p[1]*5) + 0.25*sin(w*6.1 + p[0]*9)); }, 0), R = 0.82, globe = floor(b.limit*0.66), cities = [];
            for (let i = 0; i < globe; i++) { const y = 1 - 2*(i + 0.5)/globe, r = sqrt(1 - y*y), a = i*2.39996, p = [cos(a)*r, y, sin(a)*r], h = land(p), isle = h > 0.45, coast = exp(-(((h - 0.45)/0.16)**2)); if (isle && b.random() < 0.004) cities.push(p); const glyph = isle && b.random() < 0.45; b.point(...p.map(v => v*R*(isle ? 1.012 : 1)), (y + 1)/2, glyph ? RANDOM : DOT, glyph ? 0.024 : 0.0095, isle ? b.between(0.4, 0.85) + coast*0.6 : 0.07 + coast*0.6, 0, 0, 0, 0, h*0.25 + 2); }
            for (let i = 0; i < b.limit - globe - 200; i++) { const q = b.random(), r = 1.13 + 0.72*q, gap = q > 0.55 && q < 0.63 ? 0.05 : 1, a = b.random()*TAU, glyph = b.random() < 0.3; b.point(cos(a)*r, b.gauss()*0.006, sin(a)*r, 0.6 + q*0.4, glyph ? RANDOM : DOT, glyph ? 0.022 : 0.0095, gap*(0.18 + 0.5*(0.5 + 0.5*sin(q*47 + 3*sin(q*17))))*b.between(0.5, 1), 0, 0, 0, 0, a/TAU + q); }
            for (let k = 0; k < 64 && cities.length > 3; k++) { const p = b.pick(cities), q = b.pick(cities), d = p[0]*q[0] + p[1]*q[1] + p[2]*q[2]; if (d > 0.96 || d < 0.05) continue; const lift = 0.05 + 0.20*(1 - d), path = []; for (let i = 0; i <= 26; i++) { const t = i/26; path.push(norm(p.map((v, n) => mix(v, q[n], t))).map(v => v*R*(1.015 + lift*sin(PI*t)))); } b.path(path, 0, 1, 1.1, 0.8, k % 7 === 0 ? 1 : 0, b.random()); b.point(...p.map(v => v*R*1.015), 0.3, FLARE, 0.12, 0.8); }
            return { mode: MODE.still, solidSphere: R*0.985, haze: 0.13, fog: 0.20, focus: 2.6, blur: 0.9, pulse: [0.7, 1.2, 0.26, 6], ambient: 0.35, spin: t => t*0.11, lean: b.pick([-1, 1])*b.between(0.25, 0.5), camera: t => ({ eye: [0.4*sin(t*0.07), 0.55 + 0.35*sin(t*0.09), 3.6 - 0.8*smooth(3, 25, t)], at: [0, 0, 0] }) };
        },

        // 混沌：随机挑选奇异吸引子和参数，轨迹永不重复
        chaos(b) {
            const v = b.random(), systems = [
                [0.012, ([x, y, z]) => [(z - 0.7)*x - 3.5*y, 3.5*x + (z - 0.7)*y, 0.6 + (0.9 + 0.1*v)*z - z*z*z/3 - (x*x + y*y)*(1 + 0.25*z) + 0.1*z*x*x*x]],
                [0.05, ([x, y, z]) => { const k = 0.17 + 0.035*v; return [sin(y) - k*x, sin(z) - k*y, sin(x) - k*z]; }],
                [0.005, ([x, y, z]) => { const k = 1.4 + 0.45*v; return [-k*x - 4*y - 4*z - y*y, -k*y - 4*z - 4*x - z*z, -k*z - 4*x - 4*y - x*x]; }],
                [0.006, ([x, y, z]) => [10*(y - x), x*(26 + 8*v - z) - y, x*y - 8/3*z]],
                [0.012, ([x, y, z]) => [y - 3*x + 2.7*y*z, 1.7*y - x*z + z, 2*x*y - 9*z]]
            ];
            const [dt, flow] = b.pick(systems), trails = 150, each = floor(b.limit/trails), all = [];
            for (let k = 0; k < trails; k++) { let p = [0.1 + b.gauss()*0.4, b.gauss()*0.4, 0.2 + b.gauss()*0.4]; for (let i = -160; i < each; i++) { const d = flow(p), q = flow(p.map((x, n) => x + d[n]*dt/2)); p = p.map((x, n) => x + q[n]*dt); if (!p.every(x => abs(x) < 200)) p = [0.1 + b.gauss()*0.3, 0.1, 0.2]; if (i >= 0) all.push(p); } }
            const low = [0, 1, 2].map(n => min(...sample(all).map(p => p[n]))), high = [0, 1, 2].map(n => max(...sample(all).map(p => p[n]))), size = max(...high.map((h, n) => h - low[n])) || 1;
            const place = p => p.map((x, n) => (x - (low[n] + high[n])/2)/size*2.7);
            all.forEach((p, i) => { const s = (i % each)/each, glyph = b.random() < 0.34; b.point(...place(p).map(x => x + b.gauss()*0.004), s, glyph ? RANDOM : DOT, glyph ? b.between(0.018, 0.034) : 0.0085, b.between(0.15, 0.75), b.random() < 0.004 ? 1 : 0, 0, 0, 0, s*1.8 + floor(i/each)*0.38); });
            for (let i = 0; i + 1 < all.length; i++) if ((i + 1) % each && i % each < 199) b.line(place(all[i]), place(all[i+1]), (i % each)/200, (i % each + 1)/200, 0.8, 0.15, floor(i/each) % 50 === 7 ? 1 : 0, floor(i/each)*0.38);
            for (let k = 0; k < 40; k++) b.point(...place(b.pick(all)), b.random(), FLARE, 0.28, 0.9);
            return { mode: MODE.still, haze: 0.13, fog: 0.20, focus: 2.9, blur: 1.6, pulse: [0.5, 2.0, 0.22, 9], ambient: 0.35, lean: b.between(-1.4, 1.4), camera: orbit(b.between(2.9, 3.2), 0.4, b.pick([-1, 1])*0.12, b.random()*TAU, 0.4) };
        },

        // 流光结：环面纽结与谐波曲面随机组合，丝带缠绕成器
        knot(b) {
            const [p, q] = b.pick([[2, 3], [3, 2], [3, 4], [2, 5], [3, 5], [5, 2], [4, 3], [1, 4]]), fat = b.between(0.30, 0.42), wave = floor(b.between(3, 8)), swell = b.between(0.15, 0.5), ribbons = 72;
            const core = s => { const a = s*TAU, r = 0.74*(1 + fat*cos(q*a)); return [cos(p*a)*r, sin(p*a)*r, fat*1.05*sin(q*a)]; };
            const at = (s, w) => { const c = core(s), n = core(s + 0.002), t = norm(n.map((x, i) => x - c[i])), side = norm(cross(t, [0.13, 0.21, 1])), up = cross(side, t), a = w*TAU + s*TAU*3, r = 0.135*(1 + swell*sin(wave*a + s*TAU*2)); return c.map((x, i) => x + (side[i]*cos(a) + up[i]*sin(a))*r); };
            for (let k = 0; k < ribbons; k++) { const path = []; for (let i = 0; i <= 220; i++) path.push(at(i/220, k/ribbons)); if (k % 2 === 0) b.path(path, 0, 1, 0.8, k % 12 === 0 ? 0.42 : 0.13, k === 24 ? 1 : 0, k/ribbons); }
            const n = b.limit - 60;
            for (let i = 0; i < n; i++) { const s = b.random(), w = floor(b.random()*ribbons)/ribbons, glyph = b.random() < 0.36, c = at(s, w); b.point(...c.map(x => x + b.gauss()*0.004), s, glyph ? RANDOM : DOT, glyph ? b.between(0.017, 0.032) : 0.0095, b.between(0.25, 0.95)*(0.55 + 0.45*sin(w*TAU*3)), 0, 0, 0, 0, s*3 + w*0.6); }
            for (let k = 0; k < 40; k++) b.point(...at(b.random(), b.random()), b.random(), FLARE, 0.26, 0.9);
            return { mode: MODE.still, haze: 0.13, fog: 0.24, focus: 2.8, blur: 1.5, pulse: [0.55, 1.7, 0.28, 6], ambient: 0.35, spin: t => t*0.06, lean: b.between(-0.8, 0.8), camera: t => ({ eye: [sin(t*0.13)*1.6, 0.6*sin(t*0.10), sqrt(max(1, 9.6 - (sin(t*0.13)*1.6)**2))], at: [0, 0, 0] }) };
        }
    };
    const sample = list => list.filter((_, i) => i % 37 === 0);

    const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
    /** 观察矩阵（列优先），先绕自身轴自转、再倾斜。 */
    function viewOf(form, t) {
        const { eye, at, roll = 0 } = form.camera(t), z = norm(sub(eye, at)), x0 = norm(cross([0, 1, 0], z)), y0 = cross(z, x0);
        const c = Math.cos(roll), s = Math.sin(roll), x = x0.map((v, i) => v*c + y0[i]*s), y = y0.map((v, i) => v*c - x0[i]*s);
        const a = form.spin ? form.spin(t) : 0, b = form.lean || 0, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
        const axes = [[cb*ca, sb*ca, -sa], [-sb, cb, 0], [cb*sa, sb*sa, ca]], out = [];
        for (const m of axes) out.push(dot(x, m), dot(y, m), dot(z, m), 0);
        out.push(-dot(x, eye), -dot(y, eye), -dot(z, eye), 1);
        return out;
    }
    /**
     * 按画面位置给粒子排序：先按横向分成等量的竖条，条内再按纵向排。
     * 两个形态都这样排好后，同一序号的粒子位置相近，变形时整片流动而不是炸开。
     */
    function arrange(points, view, flat) {
        const n = points.length/12, xs = new Float32Array(n), ys = new Float32Array(n), order = new Float64Array(n), out = new Float32Array(points.length);
        for (let i = 0; i < n; i++) {
            let x = points[i*12], y = points[i*12+1], z = points[i*12+2];
            if (flat) [x, y, z] = flat(x, y, z, points[i*12+11]);
            const depth = max(0.3, -(view[2]*x + view[6]*y + view[10]*z + view[14]));
            xs[i] = clamp((view[0]*x + view[4]*y + view[8]*z + view[12])/depth, -4, 4); ys[i] = clamp((view[1]*x + view[5]*y + view[9]*z + view[13])/depth, -4, 4);
        }
        // 键的整数部分是位置，低位是原序号，用数值排序代替比较函数
        const sort = (list, keys) => { for (let i = 0; i < list.length; i++) list[i] = floor((keys[list[i]] + 4)*4e5)*131072 + list[i]; list.sort(); for (let i = 0; i < list.length; i++) list[i] %= 131072; };
        for (let i = 0; i < n; i++) order[i] = i;
        sort(order, xs);
        const strip = Math.ceil(sqrt(n));
        for (let i = 0; i < n; i += strip) sort(order.subarray(i, i + strip), ys);
        for (let i = 0; i < n; i++) out.set(points.subarray(order[i]*12, order[i]*12 + 12), i*12);
        return out;
    }

    /** 生成一个形态。points、lines 为上限，source 是代码墙显示的文本。 */
    function build(name, { points, lines = 30000, aspect = 1.6, source = 'for (;;) dream();', backdrop = false, reach = 0, random = Math.random }) {
        const builder = new Builder(points, lines, random), traits = forms[name](builder, { aspect, source, backdrop, reach });
        const form = { name, hold: 32, fog: 0.15, haze: 0.1, focus: 3, blur: 1, pulse: [1, 0, 0, 1], ambient: 0.3, param: [0, 0, 0, 0], ...traits, ...builder.finish() };
        return form;
    }

    /** 排好粒子次序。与 build 分开，便于渲染器把备料摊到几帧里。 */
    function settle(form) { form.points = arrange(form.points, viewOf(form, 2.5), form.flat); return form; }

    /** 出场次序：以数字雨开场，其余形态洗牌后全部出现一遍才会重复，每隔四个回到雨中。 */
    class Playlist {
        constructor(random = Math.random) { this.random = random; this.bag = []; this.since = 4; this.last = null; }
        next() {
            if (this.since >= 4) { this.since = 0; return 'rain'; }
            if (!this.bag.length) {
                this.bag = Object.keys(forms).filter(name => name !== 'rain');
                for (let i = this.bag.length - 1; i > 0; i--) { const j = floor(this.random()*(i + 1)); [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]]; }
                if (this.bag.at(-1) === this.last) this.bag.reverse();
            }
            this.since++;
            return this.last = this.bag.pop();
        }
    }

    const api = { build, settle, Playlist, names: Object.keys(forms), MODE, viewOf };
    if (typeof module !== 'undefined') module.exports = api;
    else window.NightwatchForms = api;
})();
