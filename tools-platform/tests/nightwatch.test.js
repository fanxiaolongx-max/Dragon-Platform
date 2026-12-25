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
    assert.deepEqual([299, 300, 899, 900].map(v => phaseFor(v, s)), ['off', 'patrol', 'patrol', 'deep']);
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

test('legacy palettes are preserved and unknown scenes use the default galaxy', () => {
    assert.deepEqual(Object.keys(Art.scenes), ['galaxy', 'orbit', 'rain']);
    for (const theme of ['ice', 'moon', 'violet', 'amber']) {
        const config = normalizeSettings({ theme });
        assert.equal(config.theme, theme);
        assert.equal(config.scene, 'galaxy');
    }
    for (const scene of Object.keys(Art.scenes)) {
        assert.equal(normalizeSettings({ scene }).scene, scene);
        assert.ok(Art.scenes[scene].zh && Art.scenes[scene].en);
    }
    assert.equal(normalizeSettings({ scene: 'constructor' }).scene, 'galaxy');
    assert.equal(normalizeSettings({ theme: 'nope' }).theme, 'ice');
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
        assert.equal(allocations, scene === 'rain' ? 3 : 2);
        if (scene === 'rain') {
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
