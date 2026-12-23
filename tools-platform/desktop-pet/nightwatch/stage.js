// 一块屏幕上的小伙伴、聚会与背景。只依赖 Canvas 2D；坐标 y 向上，绘制时翻转。
(function (host) {
    'use strict';
    const isNode = typeof module !== 'undefined' && module.exports;
    const Art = isNode ? require('./art') : host.NightwatchArt;
    const Talk = isNode ? require('./talk') : host.NightwatchTalk;
    const { mix, noise, mint, violet, gold, ember } = Art;
    const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace';
    const KINDS = ['chat', 'ball', 'fire', 'tea'];
    const rgb = (c, a = 1) => `rgba(${c.map(v => Math.round(Math.min(1, v) * 255)).join(',')},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
    const rand = (a, b) => a + Math.random() * (b - a);
    const pick = list => list[Math.floor(Math.random() * list.length)];
    const shuffled = list => list.map(v => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(v => v[1]);
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

    class Actor {
        constructor(species, id) {
            Object.assign(this, { species, id, act: 'assemble', time: 0, length: 1.3, x: 0, y: 0, facing: 1, targetX: 0,
                box: { x: 0, y: 0, w: 0, h: 0 }, gathering: null, arrival: null, restFacing: 1, hopUntil: 0,
                line: '', typed: 0, lineAge: 0, speech: '', speechAge: 0, speechLength: 0, spawn: 0,
                pose: 'stand', scatter: 0, lift: 0 });
            this.half = species.width * species.cell / 2;
            this.tall = species.height * species.cell;
        }
        begin(act, length = 0) { this.act = act; this.time = 0; this.length = length; }
        say(line) { this.line = line; this.typed = 0; this.lineAge = 0; }
        speak(text, seconds) { this.speech = text; this.speechAge = 0; this.speechLength = seconds; }
        // 溶解后在新位置重组，再走到目标点
        teleport(place) { this.arrival = place; this.box = place.box; this.say(''); this.speech = ''; this.begin('dissolve', 1); }
        appear(place) {
            this.x = place.x; this.y = place.y; this.targetX = place.target; this.box = place.box;
            this.facing = place.target >= place.x ? 1 : -1;
            this.begin('assemble', 1.3);
        }
        step(dt, stage) {
            this.time += dt; this.lineAge += dt; this.speechAge += dt;
            if (this.speechAge > this.speechLength) this.speech = '';
            const { species } = this, clock = stage.time, speed = (stage.deep ? 34 : 50) * species.cell / 6;
            const blinking = (clock + this.id * 1.37) % 4.3 < 0.15;
            this.pose = blinking ? 'blink' : 'stand'; this.scatter = 0; this.lift = 0;
            const distance = this.targetX - this.x;
            if (this.act === 'assemble') {
                this.scatter = 1 - Math.min(1, this.time / this.length);
                if (this.time >= this.length) this.begin('walk');
            } else if (this.act === 'walk') {
                if (Math.abs(distance) > 0.5) this.facing = Math.sign(distance);
                this.x += this.facing * Math.min(Math.abs(distance), speed * dt);
                if (!blinking) this.pose = 'walk' + Math.floor(this.time * speed / species.cell) % 4;
                if (species === Art.dragon) {   // 尾巴掉像素
                    this.spawn += dt * 7;
                    for (; this.spawn > 1; this.spawn--) stage.emit({ x: this.x - this.facing * rand(36, 58), y: this.y + rand(8, 60), vx: -this.facing * rand(6, 26), vy: rand(2, 22), life: rand(0.7, 1.6), size: 4, color: mix(mint, violet, rand(0, 0.4)) });
                }
                if (Math.abs(distance) <= 0.5) {
                    if (this.gathering) { this.facing = this.restFacing; this.say(''); this.begin('rest'); }
                    else if (Math.random() < 0.35) { this.begin('sleep', rand(9, 18)); this.say(`sleep(${Math.floor(this.length) * 1000});`); }
                    else this.teleport(stage.route(this));
                } else if (!this.gathering && this.time > 2 && Math.random() < dt / 7) this.begin('hop', 0.62);
            } else if (this.act === 'hop') {
                const t = Math.min(1, this.time / this.length);
                this.lift = 4 * t * (1 - t) * 52;
                this.x += Math.sign(distance) * Math.min(Math.abs(distance), speed * 1.4 * dt);
                if (t >= 1) this.begin('walk');
            } else if (this.act === 'sleep') {
                this.pose = 'sleep'; this.lift = this.time % 3.2 < 1.6 ? 0 : -2;
                this.spawn += dt * 0.9;
                for (; this.spawn > 1; this.spawn--) stage.emit({ x: this.x + this.facing * this.half * 0.5, y: this.y + this.tall + 4, vx: this.facing * 7, vy: 15, life: 2.6, size: 4, color: species.from });
                if (this.time >= this.length) this.teleport(stage.route(this));
            } else if (this.act === 'rest') {
                if (this.gathering && ['fire', 'tea'].includes(this.gathering.kind)) this.pose = blinking ? 'sleep' : 'sit';
                // 说话时一蹦一蹦，其余时间轻轻起伏
                this.lift = this.speech && this.speechAge < 1.2 ? Math.abs(Math.sin(this.speechAge * 9)) * 5 : (clock + this.id) % 2.4 < 1.2 ? 0 : 2;
                if (this.hopUntil > clock) this.lift += 14 * Math.sin((this.hopUntil - clock) / 0.3 * Math.PI);
            } else if (this.act === 'dissolve') {
                this.scatter = Math.min(1, this.time / this.length);
                if (this.scatter >= 1 && this.arrival) {
                    this.appear(this.arrival); this.arrival = null;
                    if (!this.gathering) this.say(pick(species.quips));
                }
            } else if (this.act === 'burst') this.scatter = Math.min(1, this.time / this.length);
            if (species.floats) this.lift += 8 + 5 * Math.sin(clock * 1.6 + this.id);
            if (this.act === 'walk' && !this.gathering && this.lineAge > 9) this.say(Math.random() < 0.25 ? stage.idleLine() : pick(species.quips.filter(q => q !== this.line)));
            this.typed = Math.min(this.line.length, this.typed + dt * 22);
        }
        draw(stage) {
            const { species, scatter, facing } = this, { ctx, level } = stage, { cell } = species;
            const bursting = this.act === 'burst', presence = 1 - scatter;
            // 位置按 2 点取整，保留像素步进的颗粒感
            const px = Math.round(this.x / 2) * 2, py = Math.round(this.y / 2) * 2, lift = Math.round(this.lift / 2) * 2;
            // 地面是世界坐标里固定的碎点，只在脚边可见
            for (let g = Math.ceil((px - 112) / 6); g * 6 < px + 112; g++) {
                if (noise(g, stage.index) >= 0.5) continue;
                const fade = Math.pow(1 - Math.abs(g * 6 - px) / 118, 1.5), dash = noise(g, stage.index + 50) < 0.75;
                stage.rect(g * 6, py - (dash ? 6 : 12), dash ? 5 : 2, 2, mix(species.from, species.to, noise(g, 3)), 0.42 * fade * level * presence);
            }
            const left = px - this.half, bottom = py + lift, pixels = species.pixels[this.pose];
            const shimmer = species === Art.dragon ? (stage.time * 9 + this.id * 13) % 70 - 10 : -99, sweeping = shimmer > -6 && shimmer < 44;
            if (scatter <= 0 && !sweeping) stage.sprite(`${species.name}|${this.pose}|${facing}`, pixels, species, facing, left, bottom);
            else for (const p of pixels) {
                const gx = (facing > 0 ? p.x : species.width - 1 - p.x) * cell, n = noise(p.x, p.y), m = noise(p.y, p.x + 99);
                // 自下而上依次溶解；每个像素有自己的起飞时刻
                const s = clamp(bursting ? scatter : (scatter - 0.45 * p.y / species.height - 0.15 * n) / 0.4, 0, 1);
                if (s >= 1) continue;
                const ease = 1 - (1 - s) ** 2, reach = (bursting ? 110 : 48) * ease, side = (cell - 1) * (1 - 0.6 * s);
                const band = sweeping ? Math.exp(-(((p.x + p.y - shimmer) / 2.2) ** 2)) : 0;
                stage.rect(left + gx + (n - 0.5) * 2 * reach * (bursting ? 1 : 0.7), bottom + p.y * cell + (bursting ? (m - 0.4) * 1.5 : m) * reach, side, side,
                    mix(p.color, [1, 1, 1], 0.5 * band), (0.9 + 0.1 * band) * (1 - s) * level);
            }
            if (this.line) {
                const line = this.line.startsWith('$ idle') ? stage.idleLine() : this.line;
                const cursor = stage.time % 1.06 < 0.55 || this.typed < this.line.length ? '▍' : '';
                stage.text(line.slice(0, Math.floor(this.typed)) + cursor, Math.min(left, stage.width - 260), py - 32, 12, [0.62, 0.68, 0.78], 0.75 * level * (this.act === 'dissolve' || bursting ? presence : 1));
            }
        }
        drawSpeech(stage) {
            if (!this.speech || this.act === 'burst') return;
            const half = stage.measure(this.speech, 13) / 2 + 12;
            stage.text(this.speech.slice(0, Math.floor(this.speechAge * 20)), clamp(this.x, half, stage.width - half) - half + 12, this.y + this.tall + (this.species.floats ? 26 : 14), 13,
                mix(this.species.from, [1, 1, 1], 0.45), stage.level * Math.min(1, (this.speechLength - this.speechAge) / 0.3));
        }
    }

    class Gathering {
        constructor(kind, x, y, box, members) {
            Object.assign(this, { kind, x, y, box, members, speakers: shuffled(members), script: [], cursor: 0, wait: 1.2, fade: 0, ending: false, spark: 0, ballFrom: 0, ballTime: 0 });
            this.rounds = { chat: 1, ball: 2, fire: 3, tea: 3 }[kind];
        }
        offset(i) { return (i % 2 ? 1 : -1) * ({ chat: 66, ball: 130 }[this.kind] || 112) + (i % 2 ? 1 : -1) * Math.floor(i / 2) * 114; }
        step(dt, stage) {
            this.fade = clamp(this.fade + (this.ending ? -dt : dt) / 1.2, 0, 1);
            const { x, y } = this;
            if (this.kind === 'fire') for (this.spark += dt * 5; this.spark > 1; this.spark--) stage.emit({ x: x + rand(-14, 14), y: y + 48, vx: rand(-8, 8), vy: rand(22, 48), life: rand(0.6, 1.6), size: 3, color: mix(gold, ember, Math.random()), strength: this.fade });
            if (this.kind === 'tea') for (this.spark += dt * 3; this.spark > 1; this.spark--) stage.emit({ x: x - 38 + rand(-3, 3), y: y + 46, vx: rand(-9, 2), vy: rand(12, 22), life: rand(1, 2.2), size: 4, color: [0.75, 0.82, 0.9], strength: 0.55 * this.fade });
            if (this.ending || !this.members.every(m => m.act === 'rest')) return;
            if (this.kind === 'ball') {
                this.ballTime += dt / 1.25;
                if (this.ballTime >= 1) { this.ballTime = 0; this.ballFrom = 1 - this.ballFrom; this.members[this.ballFrom].hopUntil = stage.time + 0.3; }
            }
            if ((this.wait -= dt) > 0) return;
            if (this.cursor >= this.script.length) {
                if (--this.rounds < 0) { stage.dismiss(this); return; }
                this.script = stage.freshScript(this.kind); this.speakers = shuffled(this.members); this.cursor = 0; this.wait = 1;
                return;
            }
            const [who, zh, en] = this.script[this.cursor++], text = stage.english ? en : zh;
            const seconds = 1.8 + text.length * (stage.english ? 0.06 : 0.11);
            this.speakers[who % this.speakers.length].speak(text, seconds);
            this.wait = seconds + (this.cursor === this.script.length ? 3.5 : 0.35);
        }
        draw(stage) {
            const { x, y, kind } = this, alpha = stage.level * this.fade;
            if (kind === 'fire' || kind === 'tea') {
                // 点阵火光：离中心越远越暗的一片碎点
                const flicker = kind === 'fire' ? 0.8 + 0.2 * noise(Math.floor(stage.time * 7), 5) : 0.45;
                for (let i = -19; i <= 19; i++) for (let j = -7; j <= 13; j++) {
                    const d = Math.hypot(i / 20, (j - 1) / 13);
                    if (d < 1) stage.rect(x + i * 12, y + j * 12, 2, 2, mix(gold, ember, d), 0.4 * (1 - d) ** 1.8 * alpha * flicker);
                }
            }
            if (kind === 'fire') stage.pixels(Art.fires[Math.floor(stage.time * 7) % Art.fires.length], x - 35, y - 2, 5, alpha);
            if (kind === 'tea') {
                stage.pixels(Art.kettle, x - 40, y - 2, 5, alpha);
                this.members.forEach((_, i) => stage.pixels(Art.cup, x + this.offset(i) * (i < 2 ? 0.54 : 0.76) - 7, y - 2, 3, alpha));
            }
            if (kind === 'ball') {
                const a = x + this.offset(this.ballFrom) * 0.6, b = x + this.offset(1 - this.ballFrom) * 0.6, t = this.ballTime;
                stage.pixels(Art.ball, Math.round((a + (b - a) * t) / 3) * 3 - 7, y + 30 + Math.round(4 * t * (1 - t) * 32) * 3, 3, alpha);
            }
        }
    }

    class Stage {
        constructor({ ctx, width, height, scale = 1, index = 0, english = false, growEvery = 120, createCanvas = null }) {
            Object.assign(this, { ctx, width, height, scale, index, english, growEvery, createCanvas, time: Math.random() * 1000, elapsed: 0, idle: 0,
                deep: false, dim: 0, level: 0, clockAlpha: 0, actors: [], gathering: null, retired: [], nextGathering: 12, particles: [],
                bursting: false, closing: 0, used: [], cache: new Map(), clockSlot: -1, clockBox: { x: 0, y: 0, w: 0, h: 0 } });
            this.waiting = shuffled(Art.guests);
            // 小屏少来几位，避免拥挤
            this.capacity = Math.min(Art.guests.length + 1, Math.max(3, Math.floor(width * height / 170000) + 1));
            this.join(Art.dragon);
        }
        join(species) {
            const actor = new Actor(species, this.actors.length + this.index * 10);
            this.actors.push(actor);
            actor.appear(this.route(actor));
            actor.say(species === Art.dragon ? species.quips[0] : `+ ${species.name} joined`);
        }
        idleLine() {
            const s = Math.floor(this.idle), pad = v => String(v).padStart(2, '0');
            return `$ idle  ${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
        }
        emit(p) { this.particles.push({ strength: 0.75, ...p, age: 0 }); if (this.particles.length > 90) this.particles.shift(); }
        // 随机找一块最不拥挤的区域
        spot(w, h, boxes) {
            let best = null, bestCost = Infinity;
            for (let i = 0; i < 40 && bestCost > 0; i++) {
                const r = { x: rand(24, Math.max(25, this.width - w - 24)), y: rand(24, Math.max(25, this.height - h - 24)), w, h };
                const cost = boxes.reduce((sum, b) => sum + overlap(r, b), 0);
                if (cost < bestCost) { best = r; bestCost = cost; }
            }
            return best;
        }
        occupied(except) {
            return this.actors.filter(a => a !== except && !a.gathering).map(a => a.box).concat(this.gathering ? [this.gathering.box] : [], this.retired.map(g => g.box), [this.clockBox]);
        }
        route(actor) {
            const box = this.spot(rand(0.12, 0.3) * this.width + actor.half * 2 + 20, actor.tall + 60, this.occupied(actor));
            const l = box.x + actor.half + 10, r = box.x + box.w - actor.half - 10, right = Math.random() < 0.5;
            return { x: right ? l : r, y: box.y + 42, target: right ? r : l, box };
        }
        freshScript(kind) {
            const fresh = Talk[kind].filter(s => !this.used.includes(s)), script = pick(fresh.length ? fresh : Talk[kind]);
            this.used.push(script);
            if (this.used.length > 9) this.used.shift();
            return script;
        }
        gather(kind = pick(KINDS)) {
            const free = shuffled(this.actors.filter(a => !a.gathering && ['walk', 'sleep'].includes(a.act)));
            if (this.gathering || free.length < 2) return false;
            const most = Math.min(free.length, kind === 'ball' ? 2 : kind === 'chat' ? 3 : this.width < 1200 ? 4 : 5);
            // 体型大的坐外侧，免得挡住别人
            const members = free.slice(0, 2 + Math.floor(Math.random() * (most - 1))).sort((a, b) => a.half - b.half);
            const width = Math.min(this.width - 60, members.length > 4 ? 860 : kind === 'chat' ? 480 : members.length > 2 ? 620 : 420);
            const others = this.actors.filter(a => !a.gathering && !members.includes(a)).map(a => a.box);
            const box = this.spot(width, 230, others.concat(this.retired.map(g => g.box), [this.clockBox]));
            const g = this.gathering = new Gathering(kind, Math.round(box.x + width / 2), box.y + 44, box, members);
            g.script = this.freshScript(kind);
            members.forEach((a, i) => {
                const dx = g.offset(i), side = Math.sign(dx);
                a.gathering = g; a.restFacing = -side;
                a.teleport({ x: g.x + dx + side * 34, y: g.y, target: g.x + dx, box });
            });
            return true;
        }
        dismiss(g) {
            g.ending = true; this.gathering = null; this.retired.push(g);
            this.nextGathering = this.elapsed + rand(14, 28);
            for (const a of g.members) a.gathering = null;
            for (const a of g.members) { a.teleport(this.route(a)); a.length = rand(0.9, 2.2); }
        }
        // 有人回来了：像素炸开，画面让位
        burst() {
            if (this.bursting) return;
            this.bursting = true; this.closing = 0;
            for (const a of this.actors) { a.begin('burst', 0.45); a.speech = ''; a.say(a.species === Art.dragon ? '^C' : ''); a.typed = 2; }
        }
        get finished() { return this.bursting && this.closing > 0.5; }

        step(dt) {
            this.time += dt; this.elapsed += dt; this.idle += dt; this.closing += dt;
            const goal = this.bursting ? 0 : this.deep ? 1 : 0.88;
            this.dim += clamp(goal - this.dim, -dt / 0.45, dt / 4);
            this.clockAlpha += clamp((this.deep && !this.bursting ? 0.42 : 0) - this.clockAlpha, -dt / 0.4, dt / 5);
            this.level = (this.deep ? 0.62 : 1) * Math.min(1, this.dim / 0.3);
            if (!this.bursting) {
                // 闲得越久，来的小伙伴越多
                if (this.actors.length < this.capacity && this.waiting.length && this.elapsed > (this.actors.length + this.index % 4 / 4) * this.growEvery) this.join(this.waiting.shift());
                if (!this.gathering && this.elapsed > this.nextGathering) this.gather();
            }
            for (const a of this.actors) a.step(dt, this);
            if (this.gathering) this.gathering.step(dt, this);
            for (const g of this.retired) g.step(dt, this);
            this.retired = this.retired.filter(g => g.fade > 0);
            for (const p of this.particles) p.age += dt;
            this.particles = this.particles.filter(p => p.age < p.life);
            // 点阵时钟：每 40 秒淡出换位置
            this.clockPhase = this.time / 40 + this.index * 0.33;
            if (Math.floor(this.clockPhase) !== this.clockSlot) {
                this.clockSlot = Math.floor(this.clockPhase);
                this.clockBox = { x: 0, y: 0, w: 0, h: 0 };
                this.clockBox = this.spot(170, 65, this.occupied());
            }
        }

        draw(now) {
            const { ctx, scale } = this;
            ctx.setTransform(scale, 0, 0, scale, 0, 0);
            ctx.clearRect(0, 0, this.width, this.height);
            ctx.fillStyle = `rgba(3,4,6,${this.dim.toFixed(3)})`;
            ctx.fillRect(0, 0, this.width, this.height);
            for (let i = 0; i < 34; i++) {
                // 每颗像素亮灭一轮后换位置
                const t = this.time / (5 + 7 * noise(i, this.index)) + noise(i, 31 + this.index), slot = Math.floor(t), k = Math.sin((t - slot) * Math.PI), size = i % 6 ? 2 : 3;
                this.rect(Math.round(noise(i * 71 + slot, this.index) * this.width / 6) * 6, Math.round(noise(i * 37 + slot, this.index + 9) * this.height / 6) * 6, size, size, mix(mint, violet, noise(i, 7)), 0.4 * k * k * this.level);
            }
            const f = this.clockPhase - this.clockSlot, clock = this.clockAlpha * Math.min(1, Math.min(f, 1 - f) * 20);
            if (clock > 0.01) {
                let left = 0;
                for (const ch of now) {
                    const glyph = Art.digits[ch];
                    glyph.forEach((row, r) => [...row].forEach((c, i) => { if (c === '#') this.rect(this.clockBox.x + 10 + (left + i) * 9, this.clockBox.y + 10 + (4 - r) * 9, 7, 7, mix(mint, violet, (left + i) / 17), clock); }));
                    left += glyph[0].length + 1;
                }
            }
            const gatherings = this.gathering ? this.retired.concat(this.gathering) : this.retired;
            for (const a of this.actors) a.draw(this);
            for (const g of gatherings) g.draw(this);
            for (const p of this.particles) this.rect(Math.round((p.x + p.vx * p.age) / 3) * 3, Math.round((p.y + p.vy * p.age) / 3) * 3, p.size, p.size, p.color, (1 - p.age / p.life) * p.strength * this.level);
            for (const a of this.actors) a.drawSpeech(this);
        }

        rect(x, y, w, h, color, alpha) {
            if (alpha <= 0.004) return;
            this.ctx.fillStyle = rgb(color, alpha);
            this.ctx.fillRect(x, this.height - y - h, w, h);
        }
        pixels(list, x, y, cell, alpha) { for (const p of list) this.rect(x + p.x * cell, y + p.y * cell, cell - 1, cell - 1, p.color, alpha); }
        // 静止姿态缓存成小图，避免每帧逐像素重画
        sprite(key, list, species, facing, x, y) {
            const { cell } = species, w = species.width * cell, h = species.height * cell;
            let image = this.cache.get(key);
            if (!image) {
                if (!this.createCanvas) return;
                image = this.createCanvas(w * this.scale, h * this.scale);
                const c = image.getContext('2d');
                c.scale(this.scale, this.scale);
                for (const p of list) { c.fillStyle = rgb(p.color, 0.9); c.fillRect((facing > 0 ? p.x : species.width - 1 - p.x) * cell, h - (p.y + 1) * cell + 1, cell - 1, cell - 1); }
                this.cache.set(key, image);
            }
            this.ctx.globalAlpha = this.level;
            this.ctx.drawImage(image, x, this.height - y - h, w, h);
            this.ctx.globalAlpha = 1;
        }
        text(text, x, y, size, color, alpha) {
            if (!text || alpha <= 0.004) return;
            this.ctx.font = `${size}px ${MONO}`;
            this.ctx.fillStyle = rgb(color, alpha);
            this.ctx.fillText(text, x, this.height - y);
        }
        measure(text, size) { this.ctx.font = `${size}px ${MONO}`; return this.ctx.measureText(text).width; }
    }

    const api = { Stage, KINDS };
    if (isNode) module.exports = api; else host.NightwatchStage = api;
})(typeof window !== 'undefined' ? window : null);
