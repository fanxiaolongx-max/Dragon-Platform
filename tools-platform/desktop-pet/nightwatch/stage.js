(() => {
    'use strict';
    const { themes, scenes } = typeof module !== 'undefined' ? require('./art') : window.NightwatchArt;
    const tau = 2 * Math.PI;
    const smooth = x => x * x * (3 - 2 * x);
    const bell = x => Math.exp(-x * x);
    const mix = (a, b, t) => a + (b - a) * t;

    // 周期噪声叠加成尘埃云。只在入场时计算一次，动画移动整层纹理。
    function clouds(random) {
        const grid = Float32Array.from({ length: 65536 }, () => random() - 0.5);
        function noise(x, y) {
            const i = Math.floor(x), j = Math.floor(y);
            const a = i & 255, b = (i + 1) & 255, c = (j & 255) << 8, d = ((j + 1) & 255) << 8;
            const t = smooth(x - i);
            return mix(mix(grid[c+a], grid[c+b], t), mix(grid[d+a], grid[d+b], t), smooth(y - j));
        }
        return (x, y) => {
            let n = 0, weight = 1;
            for (let i = 0; i < 8; i++) {
                n += weight * noise(x, y);
                [x, y] = [1.7*x - 1.2*y, 1.2*x + 1.7*y];
                weight *= 0.68;
            }
            return n;
        };
    }

    function glow(ctx, x, y, radius, color, intensity) {
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        for (const [at, alpha] of [[0, 1], [0.12, 0.48], [0.38, 0.13], [1, 0]]) {
            gradient.addColorStop(at, `rgba(${color},${alpha * intensity})`);
        }
        ctx.fillStyle = gradient;
        ctx.fillRect(x-radius, y-radius, radius*2, radius*2);
    }

    function skyLayer(stage, createCanvas, random) {
        const { width, height, theme, scene } = stage;
        const orbit = scene === 'orbit';
        // 预留平移区域，始终以物理像素 1:1 取景。
        const ratio = stage.scale * 1.08;
        const layer = createCanvas(width * ratio, height * ratio);
        const w = layer.width, h = layer.height, unit = Math.min(w, h);
        const ctx = layer.getContext('2d'), pixels = ctx.createImageData(w, h);
        const cloud = clouds(random);
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
            const x = i / w - 0.5, y = j / h - 0.5;
            const u = (i - w * 0.56) / unit;
            const v = (j - h * 0.48 + (i - w * 0.56) * 0.47) / unit;
            const n = Math.abs(v) < 0.85 ? cloud(u * 3, v * 5) : 0;
            const lane = v + 0.105*n + 0.025*Math.sin(9*u);
            const core = bell(u / 0.47) * bell(v / 0.14);
            const dust = bell(lane / 0.044) * (0.85 + 0.15*Math.sin(17*u));
            const density = Math.max(0, 1 + n * 1.25) * (1 - dust);
            let blue = (0.11 + 0.37*density) * bell(v / 0.29) * bell(u / 1.15);
            let gold = (0.23 + 0.84*density) * core + 0.22 * density * bell(v / 0.09);
            let white = 49 * core * density + random() * 3;
            if (orbit) {
                const horizon = 0.22 + 0.29*x*x - y;
                const sun = bell((x - 0.14)*5);
                blue = (0.28 + sun) * Math.exp(-Math.abs(horizon)*9) + 0.14*blue;
                gold = sun * Math.exp(-Math.abs(horizon)*31) * 1.7;
                white = (130 * bell(horizon/0.005) + 265 * bell(horizon*h/1.65)) * (0.26 + sun) + random()*2;
                if (horizon < 0) {
                    blue *= Math.exp(horizon * 160);
                    gold *= Math.exp(horizon * 140);
                    white *= 0.45;
                }
            }
            const offset = (j*w+i)*4;
            for (let k = 0; k < 3; k++) {
                const light = blue*theme.sky[k] + gold*theme.dust[k] + white;
                pixels.data[offset+k] = 2 + k*3 + 252*(1 - Math.exp(-light/252));
            }
            pixels.data[offset+3] = 255;
        }
        ctx.putImageData(pixels, 0, 0);
        ctx.globalCompositeOperation = 'lighter';
        if (orbit) {
            const x = w*0.64, y = h*(0.72 + 0.29*0.14**2);
            glow(ctx, x, y, unit*0.32, theme.dust, 0.8);
            glow(ctx, x, y, unit*0.065, [255,245,225], 1);
            ctx.save();
            ctx.translate(x,y);
            ctx.scale(1,0.018);
            glow(ctx, 0, 0, w*0.38, [255,226,195], 0.9);
            ctx.restore();
        }
        // 远处密集星团沿银盘分布。
        for (let i = 0; i < w*h*(orbit ? 0.005 : 0.085); i++) {
            const x = random()*w;
            const y = orbit || i%7 === 0 ? random()*h :
                0.48*h - (x - w*0.56)*0.47 + (random()+random()+random()-1.5)*unit*(0.12+random()*0.44);
            if (orbit && y > h*(0.72+0.29*(x/w-0.5)**2)) continue;
            ctx.fillStyle = i%3 ? '#badbff' : '#ffe2bd';
            ctx.globalAlpha = 0.08 + 0.65*random()**4;
            const size = 0.28 + random()**6;
            ctx.fillRect(x, y, size, size);
        }
        return layer;
    }

    function rainLayer(stage, createCanvas, random) {
        const { width, height, scale, theme } = stage;
        const glyphs = '0123456789ABCDEF<>/=+{}:';
        // 每档字号单独栅格化，字符在物理像素网格上移动，避免二次缩放。
        const streams = [];
        for (const size of [14, 20, 28]) {
            const cell = Math.round(size*scale);
            const atlas = createCanvas(cell*glyphs.length, cell*2);
            const pen = atlas.getContext('2d');
            pen.textAlign = 'center';
            pen.font = `500 ${Math.round(cell*0.76)}px Menlo, Consolas, monospace`;
            for (let i = 0; i < glyphs.length; i++) {
                const x = i*cell + Math.round(cell/2), y = Math.round(cell*0.78);
                pen.fillStyle = theme.rain;
                pen.fillText(glyphs[i], x, y);
                pen.fillStyle = '#edffff';
                pen.shadowBlur = cell*0.18;
                pen.shadowColor = theme.rain;
                pen.fillText(glyphs[i], x, y+cell);
                pen.shadowBlur = 0;
            }
            for (let x = random()*size; x < width; x += size*(1+random())) {
                const length = Math.ceil((0.18 + random()*0.66)*height/size);
                const period = height + size*length + random()*height;
                streams.push({ atlas, cell, x: Math.round(x*scale), size, length, period, offset: random()*period, speed: size*(3+random()*7),
                    codes: Array.from({length}, () => Math.floor(random()*glyphs.length)) });
            }
        }
        return (ctx, time) => {
            ctx.fillStyle = '#010609';
            ctx.fillRect(0,0,width,height);
            glow(ctx, width*(0.5+0.3*Math.sin(time/12)), height/2, width*0.7, theme.sky, 0.14);
            ctx.save();
            ctx.resetTransform();
            for (const { atlas, cell, x, length, period, offset, speed, codes, size } of streams) {
                const head = (offset + time*speed)%period;
                for (let j = 0; j < length; j++) {
                    const y = Math.round(head*scale) - cell*j;
                    if (y < -cell || y > height*scale) continue;
                    const glyph = (codes[j] + Math.floor(time*(0.3 + codes[j]%5)*0.7))%glyphs.length;
                    ctx.globalAlpha = (size/28)**1.65 * (1-j/length)**1.35;
                    ctx.drawImage(atlas, glyph*cell, j ? 0 : cell, cell, cell, x, y, cell, cell);
                }
            }
            ctx.restore();
        };
    }

    class Stage {
        constructor({ ctx, width, height, scale, index, theme, scene, createCanvas, overlay = false }) {
            this.width = width;
            this.height = height;
            this.scale = scale;
            this.ctx = ctx;
            this.theme = Object.hasOwn(themes, theme) ? themes[theme] : themes.ice;
            this.scene = Object.hasOwn(scenes, scene) ? scene : 'rain';
            this.time = 0;
            this.deep = false;
            this.dark = 0;
            ctx.scale(scale, scale);
            let seed = 7384 + index;
            const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
            // overlay：画面由 WebGL 层负责，这里只留调暗和时钟
            this.overlay = overlay;
            if (overlay) return;
            if (this.scene === 'rain' || this.scene === 'classic') this.rain = rainLayer(this, createCanvas, random);
            else {
                this.sky = skyLayer(this, createCanvas, random);
                // 亮星共用光晕，避免每帧重复创建径向渐变。
                const radius = Math.ceil(18*scale);
                this.halo = createCanvas(radius*2, radius*2);
                glow(this.halo.getContext('2d'), radius, radius, radius, this.theme.sky, 0.82);
                this.stars = Array.from({length: Math.min(1800, Math.ceil(width*height/1300))}, () => ({
                    x: random(), y: random(), phase: random()*tau, size: 0.35 + 1.55*random()**9
                }));
            }
        }

        drawSky() {
            const { ctx, width: w, height: h, time: t } = this;
            const sx = w*this.scale*(0.04+0.035*Math.sin(t/32));
            const sy = h*this.scale*(0.04+0.032*Math.sin(t/24));
            ctx.save();
            ctx.resetTransform();
            ctx.drawImage(this.sky, -sx, -sy);
            ctx.restore();
            ctx.fillStyle = '#effaff';
            for (const s of this.stars) {
                const x = (s.x*w + t*s.size*1.8)%w, y = s.y*h;
                if (this.scene === 'orbit' && y > h*0.66) continue;
                ctx.globalAlpha = 0.52 + 0.36*Math.sin(s.phase + t*(0.55+s.size));
                if (s.size > 1.5) {
                    const radius = s.size*9;
                    ctx.drawImage(this.halo, x-radius, y-radius, radius*2, radius*2);
                }
                ctx.beginPath();
                ctx.arc(x,y,s.size,0,tau);
                ctx.fill();
            }
            ctx.globalAlpha = 1;
        }

        draw(dt, clock) {
            this.time += dt;
            this.dark = Math.max(0, Math.min(1, this.dark + dt*(this.deep ? 1 : -1)));
            const { ctx, width, height, time } = this;
            if (this.overlay) ctx.clearRect(0, 0, width, height);
            else if (this.dark < 1) {
                if (this.rain) this.rain(ctx, time);
                else this.drawSky();
            }
            if (this.dark > 0) {
                ctx.globalAlpha = smooth(this.dark);
                ctx.fillStyle = '#000';
                ctx.fillRect(0,0,width,height);
                const size = Math.min(width/7, height/9, 88);
                ctx.font = `300 ${size}px system-ui, sans-serif`;
                ctx.fillStyle = '#41474e';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(clock, width*(0.5+0.24*Math.sin(time/35)), height*(0.5+0.32*Math.cos(time/43)));
                ctx.globalAlpha = 1;
            }
        }
    }
    if (typeof module !== 'undefined') module.exports = { Stage };
    else window.NightwatchStage = { Stage };
})();
