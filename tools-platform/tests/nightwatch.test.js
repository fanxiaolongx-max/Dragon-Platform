const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { normalizeSettings, phaseFor, macDisplayBlocker, windowsDisplayBlocker, shouldHost, DEFAULTS } = require('../desktop-pet/nightwatch/rules');
const { lockAddress, acquire, notify } = require('../desktop-pet/nightwatch/lock');
const Art = require('../desktop-pet/nightwatch/art');
const Talk = require('../desktop-pet/nightwatch/talk');
const { Stage, KINDS } = require('../desktop-pet/nightwatch/stage');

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

test('sprites are dense single-color dots and conversations are bilingual', () => {
    for (const species of [Art.dragon, ...Art.guests]) for (const pose of Art.POSES) {
        const pixels = species.pixels(pose);
        assert.ok(pixels.length > 700, `${species.name} ${pose}: ${pixels.length}`);
        assert.ok(pixels.every(p => p.x >= 0 && p.x < species.width && p.y >= 0 && p.y < species.height && p.light > 0 && p.light <= 1 && !p.color), `${species.name} ${pose}`);
    }
    assert.equal(new Set([Art.dragon, ...Art.guests].map(s => s.name)).size, 10);
    assert.equal(normalizeSettings({ theme: 'amber' }).theme, 'amber');
    assert.equal(normalizeSettings({ theme: 'nope' }).theme, 'ice');
    // 火苗应当下宽上窄
    for (const { pixels } of Art.fires) {
        const width = (low, high) => { const xs = pixels.filter(p => p.y >= low && p.y < high).map(p => p.x); return Math.max(...xs) - Math.min(...xs); };
        assert.ok(width(10, 14) > width(27, 31));
    }
    for (const kind of KINDS) for (const script of Talk[kind]) for (const [who, zh, en] of script) {
        assert.ok(Number.isInteger(who) && zh && en);
        assert.doesNotMatch(en, /[\u4e00-\u9fff]/);
    }
});

test('friends join over time, stay on screen, gather, and leave on burst', () => {
    const ctx = new Proxy({}, { get: (t, k) => k === 'measureText' ? s => ({ width: s.length * 8 }) : k in t ? t[k] : () => {}, set: (t, k, v) => { t[k] = v; return true; } });
    for (const [width, height] of [[1920, 1080], [1080, 720], [800, 600]]) {
        const stage = new Stage({ ctx, width, height, growEvery: 60 }), kinds = new Set();
        const counts = [stage.actors.length];
        assert.ok(counts[0] >= 3 && counts[0] < stage.capacity, 'several friends are there from the start');
        assert.ok(['tea', 'fire'].includes(stage.gatherings[0].kind) && stage.gatherings[0].members.length >= 2, 'opens with tea or a campfire');
        for (let i = 0; i < 25 * 60 * 15; i++) {
            stage.deep = i > 4500;
            stage.step(1 / 15);
            if (i % 15 === 0) stage.draw('21:07');
            if (i === 1200) counts.push(stage.actors.length);
            for (const g of stage.gatherings) kinds.add(g.kind);
            for (const a of stage.actors) assert.ok(a.x >= 0 && a.x <= width && a.y >= 0 && a.y + a.tall <= height, `${a.species.name} ${a.x},${a.y}`);
        }
        counts.push(stage.actors.length);
        assert.ok(counts[1] >= counts[0] && counts[2] === stage.capacity, counts.join());
        assert.ok(kinds.size >= 2);
        stage.burst();
        for (let i = 0; i < 20; i++) stage.step(1 / 30);
        assert.ok(stage.finished && stage.dim === 0);
    }
});
