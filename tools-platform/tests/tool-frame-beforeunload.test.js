'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('tool-frame.js swaps iframe DOM element on navigation so nested sandbox beforeunload cannot lock Electron or desync Web', () => {
    const src = fs.readFileSync(path.join(root, 'frontend/js/home/tool-frame.js'), 'utf8');
    assert.match(src, /function createFrame\(/);
    assert.match(src, /frame\.replaceWith\(fresh\)/);
    assert.match(src, /loadedFrame !== frame/);
    assert.doesNotMatch(src, /win\.location\.replace\(target\)/, 'must not reuse the same iframe via location.replace');
});

test('custom-tool.html standalone refresh re-mounts iframe via loadCustomTool instead of mutating frame.src in place', () => {
    const html = fs.readFileSync(path.join(root, 'frontend/pages/custom-tool.html'), 'utf8');
    assert.match(html, /refreshToolButton[\s\S]{0,220}loadCustomTool\(\)/);
});

test('desktop-main-window.js handles Electron will-prevent-unload so standalone windows and app quit are never silently blocked', () => {
    const src = fs.readFileSync(path.join(root, 'desktop-main-window.js'), 'utf8');
    assert.match(src, /contents\.on\('will-prevent-unload'/);
    assert.match(src, /if\s*\(\s*isQuitting\(\)\s*\)\s*\{\s*event\.preventDefault\(\)/);
});
