const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// 一直循环的动画只能动位移/缩放/透明度（由显卡合成）。动 box-shadow、background-position、
// left 等会让页面每一帧都重画，和滚动、打字、画中画抢资源。
const root = path.join(__dirname, '../frontend');
const COMPOSITED = new Set(['transform', 'opacity', 'filter', 'backdrop-filter', 'translate', 'scale', 'rotate', 'animation-timing-function']);
// 只在很短或很少出现的状态里运行，改写会明显改变外观
const ALLOWED = new Set(['air-field-busy', 'dupPulse', 'fileNameBorderFlow', 'ha-ide-dash', 'nrv-pulse', 'rdFocusPulse', 'stat-live-pulse', 'unsavedPulse', 'urgent-border-pulse']);

function files(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return /vendor|assets/.test(entry.name) ? [] : files(full);
        return /\.(css|js|html)$/.test(entry.name) && !/\.min\./.test(entry.name) ? [full] : [];
    });
}

test('looping animations only move, scale or fade, so the page does not repaint every frame', () => {
    const sources = files(root).map(file => [path.relative(root, file), fs.readFileSync(file, 'utf8')]);
    const looping = new Set();
    for (const [, source] of sources) for (const [, value] of source.matchAll(/animation\s*:\s*([^;}"'`]{1,300})/g)) {
        for (const part of value.split(/,(?![^(]*\))/)) if (/\binfinite\b/.test(part)) part.split(/\s+/).forEach(word => looping.add(word));
    }
    const bad = [];
    let checked = 0;
    for (const [file, source] of sources) for (const match of source.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]{0,80}\{[^{}]*\})*)/g)) {
        if (!looping.has(match[1])) continue;
        checked += 1;
        const slow = [...new Set([...match[2].matchAll(/[{;]\s*([a-z-]+)\s*:/g)].map(item => item[1]))].filter(name => !COMPOSITED.has(name));
        if (slow.length && !ALLOWED.has(match[1])) bad.push(`${file} ${match[1]}: ${slow.join(', ')}`);
    }
    assert.ok(checked > 40, `only ${checked} looping animations found`);
    assert.deepEqual(bad, []);
});
