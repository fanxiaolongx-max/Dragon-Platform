// 一块屏幕上的小伙伴、聚会与背景。只依赖 Canvas 2D；坐标 y 向上，绘制时翻转。
(function (host) {
    'use strict';
    const isNode = typeof module !== 'undefined' && module.exports;
    const Art = isNode ? require('./art') : host.NightwatchArt;
    const Talk = isNode ? require('./talk') : host.NightwatchTalk;
    const { noise, CELL } = Art;
    const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace';
    const KINDS = ['chat', 'ball', 'fire', 'tea'];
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
            const { species } = this, clock = stage.time, speed = stage.deep ? 30 : 44;
            const blinking = (clock + this.id * 1.37) % 4.3 < 0.15;
            this.pose = blinking ? 'blink' : 'stand'; this.scatter = 0; this.lift = 0;
            const distance = this.targetX - this.x;
            if (this.act === 'assemble') {
                this.scatter = 1 - Math.min(1, this.time / this.length);
                if (this.time >= this.length) this.begin('walk');
            } else if (this.act === 'walk') {
                if (Math.abs(distance) > 0.5) this.facing = Math.sign(distance);
                this.x += this.facing * Math.min(Math.abs(distance), speed * dt);
                if (!blinking) this.pose = 'walk' + Math.floor(this.time * speed / 9) % 4;
                if (species === Art.dragon) {   // 尾巴掉像素
                    this.spawn += dt * 12;
                    for (; this.spawn > 1; this.spawn--) stage.emit({ x: this.x - this.facing * rand(50, 78), y: this.y + rand(10, 110), vx: -this.facing * rand(6, 26), vy: rand(2, 22), life: rand(0.7, 1.6), size: pick([2, 2, 3]), light: rand(0.3, 0.8) });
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
                for (; this.spawn > 1; this.spawn--) stage.emit({ x: this.x + this.facing * this.half * 0.5, y: this.y + this.tall + 4, vx: this.facing * 7, vy: 15, life: 2.6, size: 4, light: 0.8 });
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
            for (let g = Math.ceil((px - 126) / 3); g * 3 < px + 126; g++) {
                if (noise(g, stage.index) >= 0.42) continue;
                stage.rect(g * 3, py - 5 - Math.floor(noise(g, stage.index + 50) ** 3 * 4) * 3, 2, 2, 0.35 + 0.3 * noise(g, 3), (1 - Math.abs(g * 3 - px) / 126) ** 1.4 * level * presence);
            }
            const left = px - this.half, bottom = py + lift, pixels = species.pixels(this.pose);
            if (scatter <= 0) {
                stage.sprite(`${species.name}|${this.pose}|${facing}`, pixels, species, facing, left, bottom);
                // 偶尔有一道扫描光从脚到头掠过
                const scan = (stage.time * 22 + this.id * 37) % 190;
                if (scan < species.height + 4) for (const p of pixels) {
                    const d = Math.abs(p.y - scan);
                    if (d < 2) stage.rect(left + (facing > 0 ? p.x : species.width - 1 - p.x) * cell, bottom + p.y * cell, 2, 2, 1, (1 - d / 2) * 0.7 * level);
                }
            } else for (const p of pixels) {
                const n = noise(p.x, p.y), m = noise(p.y, p.x + 99);
                // 自下而上依次溶解；每个点有自己的起飞时刻
                const s = clamp(bursting ? scatter : (scatter - 0.45 * p.y / species.height - 0.15 * n) / 0.4, 0, 1);
                if (s >= 1) continue;
                const reach = (bursting ? 130 : 56) * (1 - (1 - s) ** 2);
                stage.rect(left + (facing > 0 ? p.x : species.width - 1 - p.x) * cell + (n - 0.5) * 2 * reach * (bursting ? 1 : 0.7),
                    bottom + p.y * cell + (bursting ? (m - 0.4) * 1.5 : m) * reach, 2, 2, Math.min(1, p.light + 0.3 * s), (1 - s) * level);
            }
            if (this.line) {
                const line = this.line.startsWith('$ idle') ? stage.idleLine() : this.line;
                const cursor = stage.time % 1.06 < 0.55 || this.typed < this.line.length ? '▍' : '';
                stage.text(line.slice(0, Math.floor(this.typed)) + cursor, Math.min(left, stage.width - 260), py - 32, 12, 0.62, 0.85 * level * (this.act === 'dissolve' || bursting ? presence : 1));
            }
        }
        drawSpeech(stage) {
            if (!this.speech || this.act === 'burst') return;
            stage.bubble(this.speech, this.x, this.y + this.tall + (this.species.floats ? 22 : 10), this.speechAge * 20, Math.min(1, this.speechAge / 0.15, (this.speechLength - this.speechAge) / 0.3));
        }
    }

    class Gathering {
        constructor(kind, x, y, box, members) {
            Object.assign(this, { kind, x, y, box, members, speakers: shuffled(members), script: [], cursor: 0, wait: 1.2, fade: 0, ending: false, spark: 0, ballFrom: 0, ballTime: 0 });
            this.rounds = { chat: 1, ball: 2, fire: 3, tea: 3 }[kind];
        }
        offset(i) { return (i % 2 ? 1 : -1) * ({ chat: 86, ball: 150 }[this.kind] || 142) + (i % 2 ? 1 : -1) * Math.floor(i / 2) * 156; }
        step(dt, stage) {
            this.fade = clamp(this.fade + (this.ending ? -dt : dt) / 1.2, 0, 1);
            const { x, y } = this;
            if (this.kind === 'fire') for (this.spark += dt * 9; this.spark > 1; this.spark--) stage.emit({ x: x + rand(-14, 14), y: y + 80, vx: rand(-9, 9), vy: rand(24, 56), life: rand(0.7, 2), size: 2, light: rand(0.5, 1), strength: this.fade });
            if (this.kind === 'tea') for (this.spark += dt * 7; this.spark > 1; this.spark--) stage.emit({ x: x - 58 + rand(-3, 3), y: y + 88, vx: rand(-9, 3), vy: rand(12, 24), life: rand(1, 2.6), size: pick([2, 3]), light: rand(0.6, 1), strength: 0.55 * this.fade });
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
            const seconds = 2 + text.length * (stage.english ? 0.06 : 0.13);
            this.speakers[who % this.speakers.length].speak(text, seconds);
            this.wait = seconds + (this.cursor === this.script.length ? 3.5 : 0.35);
        }
        draw(stage) {
            const { x, y, kind } = this, alpha = stage.level * this.fade;
            if (kind === 'fire' || kind === 'tea') {
                // 点阵火光：离中心越远越暗的一片碎点
                const flicker = kind === 'fire' ? 0.8 + 0.2 * noise(Math.floor(stage.time * 7), 5) : 0.45;
                for (let i = -30; i <= 30; i++) for (let j = -9; j <= 20; j++) {
                    const d = Math.hypot(i / 31, (j - 3) / 18);
                    if (d < 1) stage.rect(x + i * 9, y + j * 9, 2, 2, 0.55 - 0.3 * d, 0.55 * (1 - d) ** 1.8 * alpha * flicker);
                }
            }
            if (kind === 'fire') stage.prop(Art.fires[Math.floor(stage.time * 10) % Art.fires.length], x, y - 3, alpha);
            if (kind === 'tea') {
                stage.prop(Art.kettle, x, y - 3, alpha);
                this.members.forEach((_, i) => stage.prop(Art.cup, x + this.offset(i) * (i < 2 ? 0.52 : 0.74), y - 3, alpha));
            }
            if (kind === 'ball') {
                const a = x + this.offset(this.ballFrom) * 0.6, b = x + this.offset(1 - this.ballFrom) * 0.6, t = this.ballTime;
                stage.prop(Art.ball, a + (b - a) * t, y + 45 + Math.round(4 * t * (1 - t) * 34) * 3, alpha);
            }
        }
    }

    class Stage {
        constructor({ ctx, width, height, scale = 1, index = 0, english = false, growEvery = 45, theme = 'ice', createCanvas = null }) {
            Object.assign(this, { ctx, width, height, scale, index, english, growEvery, createCanvas, time: Math.random() * 1000, elapsed: 0, idle: 0,
                deep: false, dim: 0, level: 0, clockAlpha: 0, actors: [], gatherings: [], nextGathering: 9, particles: [],
                bursting: false, closing: 0, used: [], cache: new Map(), clockSlot: -1, clockBox: { x: 0, y: 0, w: 0, h: 0 } });
            // 主题色阶预先算成 48 档，逐点绘制时只查表
            const { ramp } = Art.themes[theme] || Art.themes.ice;
            this.palette = Array.from({ length: 48 }, (_, i) => {
                const k = i / 47 * 2, low = Math.min(1, Math.floor(k));
                return `rgb(${ramp[low].map((v, c) => Math.round(v + (ramp[low + 1][c] - v) * (k - low))).join(',')})`;
            });
            this.waiting = shuffled(Art.guests);
            // 小屏少来几位，避免拥挤
            this.capacity = Math.min(Art.guests.length + 1, Math.max(4, Math.floor(width * height / 170000) + 1));
            // 开场就有半数在场，并且直接开一局茶会或篝火
            this.join(Art.dragon);
            while (this.actors.length < Math.ceil(this.capacity * 0.6)) this.join(this.waiting.shift());
            this.opening = this.actors.length;
            this.gather(index % 2 ? 'fire' : 'tea', true);
        }
        join(species) {
            const actor = new Actor(species, this.actors.length + this.index * 10);
            this.actors.push(actor);
            actor.appear(this.route(actor));
            actor.length += (this.actors.length - 1) * 0.25;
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
            for (let i = 0; i < 120 && bestCost > 0; i++) {
                const r = { x: rand(24, Math.max(25, this.width - w - 24)), y: rand(24, Math.max(25, this.height - h - 24)), w, h };
                const cost = boxes.reduce((sum, b) => sum + overlap(r, b), 0);
                if (cost < bestCost) { best = r; bestCost = cost; }
            }
            return best;
        }
        occupied(except) {
            return this.actors.filter(a => a !== except && !a.gathering).map(a => a.box).concat(this.gatherings.map(g => g.box), [this.clockBox]);
        }
        route(actor) {
            const box = this.spot(rand(0.12, 0.3) * this.width + actor.half * 2 + 20, actor.tall + 60, this.occupied(actor));
            const l = box.x + actor.half + 10, r = box.x + box.w - actor.half - 10, right = Math.random() < 0.5;
            return { x: right ? l : r, y: box.y + 42, target: right ? r : l, box };
        }
        freshScript(kind) {
            const fresh = Talk[kind].filter(s => !this.used.includes(s)), script = pick(fresh.length ? fresh : Talk[kind]);
            this.used.push(script);
            if (this.used.length > 20) this.used.shift();
            return script;
        }
        gather(kind = pick(KINDS), opening = false) {
            const free = shuffled(this.actors.filter(a => !a.gathering && (opening || ['walk', 'sleep'].includes(a.act))));
            const running = this.gatherings.filter(g => !g.ending);
            // 大屏人多时可以同时有两摊，但不重样
            if (running.length >= (this.capacity >= 8 ? 2 : 1) || running.some(g => g.kind === kind) || free.length < 2) return false;
            const most = Math.min(free.length, kind === 'ball' ? 2 : kind === 'chat' ? 3 : 4), least = Math.min(most, opening ? 3 : 2);
            // 体型大的坐外侧，免得挡住别人
            const members = free.slice(0, least + Math.floor(Math.random() * (most - least + 1))).sort((a, b) => a.half - b.half);
            const width = Math.min(this.width - 60, { chat: members.length > 2 ? 620 : 380, ball: 480 }[kind] || (members.length > 2 ? 760 : 460));
            const others = this.actors.filter(a => !a.gathering && !members.includes(a)).map(a => a.box);
            const box = this.spot(width, 280, others.concat(this.gatherings.map(g => g.box), [this.clockBox]));
            const g = new Gathering(kind, Math.round(box.x + width / 2), box.y + 44, box, members);
            this.gatherings.push(g);
            g.script = this.freshScript(kind);
            members.forEach((a, i) => {
                const dx = g.offset(i), side = Math.sign(dx), place = { x: g.x + dx + side * (opening ? 3 : 34), y: g.y, target: g.x + dx, box };
                a.gathering = g; a.restFacing = -side;
                if (opening) { a.appear(place); a.length += i * 0.25; a.say(''); } else a.teleport(place);
            });
            return true;
        }
        dismiss(g) {
            g.ending = true;
            this.nextGathering = this.elapsed + rand(6, 14);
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
                if (this.actors.length < this.capacity && this.waiting.length && this.elapsed > (this.actors.length - this.opening + 1 + this.index % 4 / 4) * this.growEvery) this.join(this.waiting.shift());
                if (this.elapsed > this.nextGathering) { this.gather(); this.nextGathering = this.elapsed + rand(6, 14); }
            }
            for (const a of this.actors) a.step(dt, this);
            for (const g of this.gatherings) g.step(dt, this);
            this.gatherings = this.gatherings.filter(g => !g.ending || g.fade > 0);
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
                this.rect(Math.round(noise(i * 71 + slot, this.index) * this.width / 6) * 6, Math.round(noise(i * 37 + slot, this.index + 9) * this.height / 6) * 6, size, size, 0.4 + 0.5 * noise(i, 7), 0.6 * k * k * this.level);
            }
            const f = this.clockPhase - this.clockSlot, clock = this.clockAlpha * Math.min(1, Math.min(f, 1 - f) * 20);
            if (clock > 0.01) {
                let left = 0;
                for (const ch of now) {
                    const glyph = Art.digits[ch];
                    // 每个笔画格由 3×3 小点组成，与角色同一密度
                    glyph.forEach((row, r) => [...row].forEach((c, i) => {
                        if (c === '#') for (let q = 0; q < 9; q++) this.rect(this.clockBox.x + 10 + (left + i) * 9 + q % 3 * 3, this.clockBox.y + 10 + (4 - r) * 9 + Math.floor(q / 3) * 3, 2, 2, 0.45 + 0.1 * (4 - r) + 0.05 * Math.floor(q / 3), clock);
                    }));
                    left += glyph[0].length + 1;
                }
            }
            for (const a of this.actors) a.draw(this);
            for (const g of this.gatherings) g.draw(this);
            for (const p of this.particles) this.rect(Math.round((p.x + p.vx * p.age) / 3) * 3, Math.round((p.y + p.vy * p.age) / 3) * 3, p.size, p.size, p.light, (1 - p.age / p.life) * p.strength * this.level);
            for (const a of this.actors) a.drawSpeech(this);
        }

        rect(x, y, w, h, light, alpha) {
            if (alpha <= 0.004) return;
            this.ctx.globalAlpha = Math.min(1, alpha);
            this.ctx.fillStyle = this.palette[Math.max(0, Math.min(47, Math.round(light * 47)))];
            this.ctx.fillRect(x, this.height - y - h, w, h);
            this.ctx.globalAlpha = 1;
        }
        // 静止画面缓存成小图，避免每帧逐点重画
        cached(key, width, height, paint) {
            let image = this.cache.get(key);
            if (!image && this.createCanvas) {
                image = this.createCanvas(width * this.scale, height * this.scale);
                const c = image.getContext('2d');
                c.scale(this.scale, this.scale);
                paint(c);
                this.cache.set(key, image);
            }
            return image;
        }
        blit(image, x, y, w, h, alpha) {
            if (!image || alpha <= 0.004) return;
            this.ctx.globalAlpha = Math.min(1, alpha);
            this.ctx.drawImage(image, x, this.height - y - h, w, h);
            this.ctx.globalAlpha = 1;
        }
        sprite(key, list, { width, height }, facing, x, y, alpha = this.level) {
            const w = width * CELL, h = height * CELL;
            this.blit(this.cached(key, w, h, c => {
                for (const p of list) { c.fillStyle = this.palette[Math.round(p.light * 47)]; c.fillRect((facing > 0 ? p.x : width - 1 - p.x) * CELL, h - (p.y + 1) * CELL + 1, 2, 2); }
            }), x, y, w, h, alpha);
        }
        prop(item, x, y, alpha) {
            const height = item.height ||= 1 + Math.max(...item.pixels.map(p => p.y)), key = item.key ||= `prop${Math.random()}`;
            this.sprite(key, item.pixels, { width: item.width, height }, 1, Math.round(x - item.width * CELL / 2), y, alpha);
        }

        // 把文字栅格化成点阵：小字号绘制后二值化，每个点画成 2×2
        glyphs(text) {
            const key = `text|${text}`;
            if (this.cache.has(key)) return this.cache.get(key);
            const size = this.english ? 11 : 13, limit = this.english ? 24 : 11, lines = [];
            if (this.english) for (const word of text.split(' ')) { const last = lines.length - 1; if (last >= 0 && lines[last].length + word.length < limit) lines[last] += ` ${word}`; else lines.push(word); }
            else for (let rest = text; rest;) {
                // 末行会只剩一两个字时均分，避免孤字
                const take = rest.length > limit && rest.length < limit + 3 ? Math.ceil(rest.length / 2) : limit;
                lines.push(rest.slice(0, take)); rest = rest.slice(take);
            }
            const result = { width: 0, height: lines.length * (size + 3), dots: [], count: text.length };
            if (this.createCanvas) {
                const probe = this.createCanvas(400, result.height + 4), c = probe.getContext('2d', { willReadFrequently: true });
                c.font = `600 ${size}px ${MONO}`; c.textBaseline = 'top'; c.fillStyle = '#fff';
                let seen = 0;
                lines.forEach((line, row) => {
                    const width = Math.ceil(c.measureText(line).width);
                    result.width = Math.max(result.width, width);
                    c.fillText(line, 0, row * (size + 3) + 1);
                    const data = c.getImageData(0, row * (size + 3), Math.max(1, width), size + 3).data;
                    for (let i = 3; i < data.length; i += 4) if (data[i] > 120) {
                        const x = (i >> 2) % Math.max(1, width), y = Math.floor((i >> 2) / Math.max(1, width));
                        result.dots.push([x, y + row * (size + 3), seen + x / width * line.length]);
                    }
                    seen += line.length;
                });
            }
            this.cache.set(key, result);
            return result;
        }
        // 像素气泡：阶梯圆角、双层描边、台阶状尾巴
        bubble(text, x, y, typed, alpha) {
            const U = 2, g = this.glyphs(text), w = g.width + 16, h = g.height + 9, strength = alpha * Math.min(1, this.level * 1.25);
            const left = Math.round(clamp(x - w * U / 2, 8, Math.max(8, this.width - w * U - 8)) / U) * U, bottom = Math.round(Math.min(y + 10, this.height - h * U - 8) / U) * U;
            const tail = clamp(Math.round((x - left) / U), 10, w - 12), box = (bx, by, bw, bh, light, a = 1) => this.rect(left + bx * U, bottom + by * U, bw * U, bh * U, light, a * strength);
            this.ctx.fillStyle = '#04070a'; this.ctx.globalAlpha = 0.94 * strength;
            this.ctx.fillRect(left + U, this.height - bottom - h * U + U, (w - 2) * U, (h - 2) * U);
            this.ctx.globalAlpha = 1;
            box(4, h - 1, w - 8, 1, 0.95); box(4, 0, tail - 4, 1, 0.6); box(tail + 6, 0, w - 10 - tail, 1, 0.6);
            box(0, 4, 1, h - 8, 0.8); box(w - 1, 4, 1, h - 8, 0.7);
            for (const [cx, sx] of [[0, 1], [w - 1, -1]]) for (const [cy, sy, light] of [[0, 1, 0.6], [h - 1, -1, 0.95]]) { box(cx + sx, cy + sy * 2, 1, 2, light); box(cx + sx * (sx > 0 ? 2 : 3), cy + sy, 2, 1, light); }
            for (let i = 0; i < 3; i++) { box(tail + i, -1 - i, 1, 1, 0.7); box(tail + 5 - i, -1 - i, 1, 1, 0.7); }
            box(4, 2, w - 8, 1, 0.3, 0.5);   // 底部内阴影
            for (const [dx, dy, order] of g.dots) if (order < typed) box(8 + dx, h - 5 - dy, 1, 1, 0.98 - 0.25 * dy / g.height);
        }
        text(text, x, y, size, light, alpha) {
            if (!text || alpha <= 0.004) return;
            this.ctx.font = `${size}px ${MONO}`;
            this.ctx.globalAlpha = Math.min(1, alpha);
            this.ctx.fillStyle = this.palette[Math.round(light * 47)];
            this.ctx.fillText(text, x, this.height - y);
            this.ctx.globalAlpha = 1;
        }
    }

    const api = { Stage, KINDS };
    if (isNode) module.exports = api; else host.NightwatchStage = api;
})(typeof window !== 'undefined' ? window : null);
