const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('home More flyout does not toggle closed on hovered mouse click and auto-hides when leaving menu tree', () => {
    const js = fs.readFileSync(path.join(root, 'frontend/js/home/home-shell.js'), 'utf8');
    assert.match(js, /const isHoveringFlyout = \(\) =>/);
    assert.match(js, /function scheduleFlyoutClose\(/);
    assert.match(js, /if \(isFlyoutOpen\(anchor\)\) \{\s*if \(event\.detail === 0\) closePop\(\);\s*return;\s*\}/);
    assert.match(js, /if \(openPop\?\.pop === flyPop && !isHoveringFlyout\(\)\) closePop\(\);/);
});
