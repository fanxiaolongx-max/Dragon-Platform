const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('shared-terminal and expedite-welink-send use platform modal confirm instead of bare native confirm', () => {
    const st = read('frontend/js/home/shared-terminal.js');
    assert.match(st, /async function askConfirm\(/);
    assert.match(st, /window\.AppDialog\?\.confirm/);
    assert.match(st, /typeof window\.showPlatformConfirm === 'function'/);
    assert.doesNotMatch(st, /if\s*\(\s*confirmText\s*&&\s*!window\.confirm/);
    assert.doesNotMatch(st, /&&\s*!window\.confirm\(/);
    assert.match(st, /dst-share\.is-busy/);
    assert.match(st, /@keyframes dst-spin/);
    assert.match(st, /正在开启共享…/);

    const expedite = read('frontend/js/expedite-welink-send.js');
    assert.match(expedite, /async function confirmStopSending\(/);
    assert.match(expedite, /window\.AppDialog\?\.confirm/);
});

test('Electron app display name and legacy status/cinema titles use Dragon branding while preserving userDataPath', () => {
    const electronMain = read('electron-main.js');
    assert.match(electronMain, /const smokeProfile = process\.env\.DRAGON_SMOKE_PROFILE;/);
    assert.match(electronMain, /const userDataPath = smokeProfile \|\| app\.getPath\('userData'\);/);
    assert.match(electronMain, /app\.setPath\('userData', userDataPath\);[\s\S]*?app\.setName\('Dragon Claw'\);/);

    const services = read('frontend/js/shared/platform-services.js');
    assert.match(services, /DRAGON CLAW STATUS/);
    assert.doesNotMatch(services, /TOOLS PLATFORM STATUS/);

    const cinema = read('frontend/pages/cinema.html');
    assert.match(cinema, /Dragon Cinema/);
    assert.doesNotMatch(cinema, /Tools Cinema/);
});
