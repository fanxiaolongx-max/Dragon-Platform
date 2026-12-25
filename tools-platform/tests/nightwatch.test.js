const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { normalizeSettings, phaseFor, macDisplayBlocker, windowsDisplayBlocker, shouldHost, DEFAULTS } = require('../desktop-pet/nightwatch/rules');
const { lockAddress, acquire, notify } = require('../desktop-pet/nightwatch/lock');
const Art = require('../desktop-pet/nightwatch/art');
const { Stage } = require('../desktop-pet/nightwatch/stage');

test('nightwatch is on by default and tolerates broken settings', () => {
    assert.equal(normalizeSettings(null).enabled, true);
    assert.equal(normalizeSettings({ enabled: false }).enabled, false);
    assert.equal(normalizeSettings({ patrolMinutes: 'x', deepExtraMinutes: -1 }).patrolMinutes, DEFAULTS.patrolMinutes);
    const s = normalizeSettings({});
    assert.deepEqual([299, 300, 11099, 11100].map(v => phaseFor(v, s)), ['off', 'patrol', 'patrol', 'deep']);
});

test('video and meetings keep nightwatch away, resident developer tools do not', () => {
    const line = (name, type) => `   pid 12(${name}): [0x0001] 00:00:18 ${type} named: "x"`;
    const ignored = DEFAULTS.ignoredApps;
    assert.equal(macDisplayBlocker(line('Antigravity', 'NoDisplaySleepAssertion'), ignored), null);
    assert.equal(macDisplayBlocker(line('Music', 'PreventUserIdleSystemSleep'), ignored), null);
    assert.equal(macDisplayBlocker([line('Claude', 'NoIdleSleepAssertion'), line('Google Chrome', 'PreventUserIdleDisplaySleep')].join('\n'), ignored), 'Google Chrome');
    assert.equal(windowsDisplayBlocker('5\r\n'), null);
    assert.equal(windowsDisplayBlocker('3\r\n'), 'fullscreen');
});

test('only a PM2 desktop source server hosts the child process', () => {
    assert.equal(shouldHost({ pm_id: '4' }, 'darwin'), true);
    assert.equal(shouldHost({ pm_id: '4', NODE_APP_INSTANCE: '0' }, 'win32'), true);
    assert.equal(shouldHost({ pm_id: '4', NODE_APP_INSTANCE: '1' }, 'win32'), false);
    assert.equal(shouldHost({ pm_id: '4' }, 'linux'), false);
    assert.equal(shouldHost({}, 'darwin'), false);
    assert.equal(shouldHost({ NIGHTWATCH: '1' }, 'darwin'), true);
    assert.equal(shouldHost({ pm_id: '4', NIGHTWATCH: '0' }, 'darwin'), false);
    assert.equal(shouldHost({ pm_id: '4', TOOLS_DESKTOP_RUNTIME: '1' }, 'win32'), false);
    assert.equal(shouldHost({ pm_id: '4' }, 'win32', '28.0.0'), false);
});

test('desktop app and PM2 service never show at the same time', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-')), address = lockAddress(dir);
    try {
        let message = null;
        const first = await acquire(address, value => { message = value; });
        assert.ok(first);
        assert.equal(await acquire(address, () => {}), null);
        notify(address, 'now');
        for (let i = 0; i < 50 && !message; i++) await new Promise(r => setTimeout(r, 20));
        assert.equal(message, 'now');
        await new Promise(r => first.close(r));
        const second = await acquire(address, () => {});
        assert.ok(second, 'the waiting side takes over');
        await new Promise(r => second.close(r));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('legacy palettes are preserved and unknown scenes use the default rain', () => {
    assert.deepEqual(Object.keys(Art.scenes), ['galaxy', 'orbit', 'rain', 'classic']);
    for (const theme of ['ice', 'moon', 'violet', 'amber']) {
        const config = normalizeSettings({ theme });
        assert.equal(config.theme, theme);
        assert.equal(config.scene, 'rain');
    }
    for (const scene of Object.keys(Art.scenes)) {
        assert.equal(normalizeSettings({ scene }).scene, scene);
        assert.ok(Art.scenes[scene].zh && Art.scenes[scene].en);
    }
    assert.equal(normalizeSettings({ scene: 'constructor' }).scene, 'rain');
    assert.equal(normalizeSettings({ theme: 'nope' }).theme, 'ice');
});

test('corner text shows time, date, version and only agents with quota data', () => {
    const { content } = require('../desktop-pet/nightwatch/corner');
    const now = new Date(2026, 11, 25, 9, 5), agents = [{ name: 'Codex', five: 99, week: 27 }, { name: 'Claude', five: -1, week: 0 }, { name: 'Gemini', five: -1, week: -1 }];
    const zh = content({ now, version: '1.2.3', agents });
    assert.deepEqual([zh.time, zh.date, zh.product], ['09:05', '12月25日 周五', 'Dragon Claw v1.2.3']);
    assert.deepEqual(zh.agents.map(row => [row.name, ...row.cells]), [['Codex', 99, 27], ['Claude', null, 0]]);
    assert.equal(content({ now, lang: 'en' }).date, 'Fri, Dec 25');
    assert.deepEqual([zh.columns, content({ now, lang: 'en' }).columns], [['5小时', '本周'], ['5h', 'Week']]);
    assert.deepEqual(content({ now, agents: null }).agents, []);
    assert.equal(normalizeSettings({}).cornerInfo, true);
    assert.equal(normalizeSettings({ cornerInfo: false }).cornerInfo, false);
});

test('corner quota labels appear once, above the numbers', () => {
    const { Corner, content, STAY } = require('../desktop-pet/nightwatch/corner');
    const texts = [], corner = new Corner({ width: 1920, height: 1080 });
    const ctx = { save() {}, restore() {}, beginPath() {}, fill() {}, roundRect() {}, fillText: text => texts.push(text), measureText: text => ({ width: text.length*9 }) };
    const draw = agents => { texts.length = 0; corner.info = content({ now: new Date(), version: '1.0.0', agents }); corner.time = STAY/2; corner.draw(ctx, 0, 1); return texts; };
    draw([{ name: 'Codex', five: 99, week: 26 }, { name: 'Claude', five: 92, week: 91 }]);
    assert.deepEqual(['5小时', '本周'].map(label => texts.filter(text => text === label).length), [1, 1]);
    assert.ok(['99%', '26%', '92%', '91%'].every(value => texts.includes(value)));
    draw([{ name: 'Codex', five: -1, week: 26 }]);
    assert.ok(!texts.includes('5小时') && texts.includes('本周'));
    draw([]);
    assert.ok(!texts.includes('本周'));
});

test('corner block stays on screen, fades and always moves to a different corner', () => {
    const { Corner, content, STAY } = require('../desktop-pet/nightwatch/corner');
    for (const [width, height] of [[1920, 1080], [1080, 1920], [1280, 720]]) {
        const boxes = [], alphas = [], corner = new Corner({ width, height });
        const ctx = { save() {}, restore() {}, beginPath() {}, fill() { alphas.push(this.globalAlpha); }, fillText() {}, measureText: text => ({ width: text.length*9 }), roundRect: (...box) => boxes.push(box) };
        corner.draw(ctx, 5, 1);
        assert.equal(boxes.length, 0, 'nothing without data');
        corner.info = content({ now: new Date(), version: '1.0.0', agents: Array.from({ length: 4 }, () => ({ name: 'AG Claude', five: 50, week: 100 })) });
        const seen = new Set();
        for (let i = 0; i < 80; i++) {
            const before = corner.corner;
            corner.move();
            assert.notEqual(corner.corner, before);
            seen.add(corner.corner);
            corner.draw(ctx, STAY/2, 1);
            assert.equal(alphas.at(-1), 0.72);
            const [x, y, w, h] = boxes.at(-1);
            assert.ok(x > 0 && y > 0 && x+w < width && y+h < height);
            assert.equal(corner.corner % 2 === 1, x+w/2 > width/2);
            assert.equal(corner.corner > 1, y+h/2 > height/2);
        }
        assert.equal(seen.size, 4);
        const drawn = boxes.length;
        corner.draw(ctx, 0.1, 0);
        assert.equal(boxes.length, drawn, 'hidden when dimmed');
    }
});

test('all scenes animate, reuse textures, and suspend animation while dimmed', () => {
    for (const scene of Object.keys(Art.scenes)) {
        const images = [], clocks = [];
        const ctx = {
            createImageData: (w, h) => ({ data: new Uint8ClampedArray(w*h*4) }),
            createRadialGradient: () => ({ addColorStop() {} }),
            putImageData() {}, fillRect() {}, scale() {}, save() {}, restore() {}, resetTransform() {}, translate() {},
            beginPath() {}, arc() {}, fill() {},
            drawImage: (...args) => images.push(args),
            fillText: (...args) => clocks.push(args)
        };
        let allocations = 0;
        const createCanvas = (width, height) => {
            allocations++;
            return { width: Math.ceil(width), height: Math.ceil(height), getContext: () => ctx };
        };
        const stage = new Stage({ ctx, width: 180, height: 320, scale: 2, index: 1, scene, createCanvas });
        stage.draw(0.04, '21:07');
        const first = images.splice(0);
        stage.draw(0.04, '21:07');
        assert.ok(images.length && first.length);
        assert.notDeepEqual(first, images);
        const second = images.slice();
        stage.deep = true;
        stage.draw(1, '21:07');
        images.length = 0;
        stage.draw(1, '21:08');
        assert.equal(images.length, 0);
        assert.equal(clocks.at(-1)[0], '21:08');
        assert.notEqual(clocks.at(-1)[1], clocks.at(-2)[1]);
        stage.deep = false;
        stage.draw(1, '21:08');
        assert.ok(images.length);
        const rain = scene === 'rain' || scene === 'classic';
        assert.equal(allocations, rain ? 3 : 2);
        if (rain) {
            for (const [, , , sw, sh, x, y, dw, dh] of images) {
                assert.equal(sw, dw);
                assert.equal(sh, dh);
                assert.ok(Number.isInteger(x) && Number.isInteger(y));
            }
        } else {
            assert.ok(stage.sky.width >= 180*2 && stage.sky.height >= 320*2);
            const background = second.find(args => args[0] === stage.sky);
            assert.equal(background.length, 3, 'native texture is never resized');
            const drift = Math.abs(first[0][1] - background[1]);
            assert.ok(drift > 0 && drift < 1, 'slow pans advance by fractional pixels');
        }
    }
});

test('every morphing form is finite, fills the particle budget and pairs particles by screen position', () => {
    const { build, settle, names } = require('../desktop-pet/nightwatch/forms');
    let seed = 5;
    const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296), points = 12000;
    assert.ok(names.length >= 15 && names.includes('rain'));
    for (const name of names) for (const aspect of [16/9, 9/16]) {
        const draft = build(name, { points, aspect, random }), size = draft.points.length;
        const sum = list => list.reduce((total, value) => total + value, 0), before = sum(draft.points), form = settle(draft);
        assert.equal(form.points.length, points*12); assert.equal(size, points*12);
        assert.ok([form.points, form.lines, form.boxes].every(list => list.every(Number.isFinite)), name);
        assert.ok(Math.abs(sum(form.points) - before) < Math.abs(before)*1e-3 + 1, `${name} keeps all particles`);
        assert.ok(form.lines.length <= 30000*12);
        for (let t = 0; t <= form.hold + 7; t += 3) { const { eye, at } = form.camera(t); assert.ok([...eye, ...at].every(Number.isFinite)); }
    }
    // 雨的横向位置应随序号递增：同序号的粒子在画面上相近
    const rain = settle(build('rain', { points, random })), mean = from => { let total = 0; for (let i = from; i < from + 1000; i++) total += rain.points[i*12]; return total/1000; };
    assert.ok(mean(0) < mean(5500) && mean(5500) < mean(11000));
});

test('the playlist opens with rain and shows every form before repeating', () => {
    const { Playlist, names } = require('../desktop-pet/nightwatch/forms');
    const list = new Playlist(), order = Array.from({ length: 200 }, () => list.next()), rest = order.filter(name => name !== 'rain');
    assert.equal(order[0], 'rain');
    for (let i = 1; i < order.length; i++) assert.notEqual(order[i], order[i-1]);
    assert.equal(new Set(rest.slice(0, names.length - 1)).size, names.length - 1);
});

test('the city camera never flies through a building', () => {
    const { build } = require('../desktop-pet/nightwatch/forms');
    for (let seed = 1; seed < 9; seed++) {
        let value = seed*7919;
        const random = () => ((value = Math.imul(value, 1664525) + 1013904223 >>> 0) / 4294967296), city = build('city', { points: 4000, random });
        for (let t = 0; t <= city.hold + 7; t += 0.2) {
            const [x, y, z] = city.camera(t).eye;
            for (let i = 0; i < city.boxes.length; i += 8) {
                const [bx, bz, w, d, h] = city.boxes.subarray(i, i + 5);
                assert.ok(y > h || Math.abs(x - bx) > w/2 + 0.05 || Math.abs(z - bz) > d/2 + 0.05, `inside a building at ${t.toFixed(1)}s`);
            }
        }
    }
});
