const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const controllerPath = path.join(
    __dirname,
    '..',
    'frontend',
    'js',
    'shared',
    'platform-settings-controller.js'
);

function loadConsumeHelper({ search, role = 'admin' }) {
    const source = fs.readFileSync(controllerPath, 'utf8');
    const fnMatch = source.match(/function consumeOpenSettingsQueryParam\(\)[\s\S]*?\n\}/);
    assert.ok(fnMatch, 'consumeOpenSettingsQueryParam must exist in platform-settings-controller.js');

    const calls = { opened: 0, switchedTo: [], replacedUrl: null };
    const navState = { settingsTab: 'primary' };
    const sandbox = {
        URLSearchParams,
        navState,
        localStorage: {
            getItem: (key) => (key === 'tools_role' ? role : null)
        },
        openNavSettingsModal: () => { calls.opened += 1; },
        window: {
            location: { pathname: '/', search, hash: '' },
            history: {
                replaceState: (_s, _t, url) => { calls.replacedUrl = url; }
            },
            switchNavSettingsTab: (tab) => { calls.switchedTo.push(tab); }
        }
    };
    vm.runInNewContext(`${fnMatch[0]}\nthis.__consume = consumeOpenSettingsQueryParam;`, sandbox);
    return { consume: sandbox.__consume, calls, navState };
}

test('?openSettings=1 opens settings modal and strips query param while preserving other params', () => {
    const { consume, calls, navState } = loadConsumeHelper({
        search: '?openSettings=1&standalone=1&tools_mobile=1',
        role: 'admin'
    });
    const handled = consume();
    assert.equal(handled, true);
    assert.equal(calls.opened, 1);
    assert.deepEqual(calls.switchedTo, []);
    assert.equal(navState.settingsTab, 'primary');
    assert.equal(calls.replacedUrl, '/?standalone=1&tools_mobile=1');
});

test('?openSettings=channels opens modal and switches directly to requested tab', () => {
    const { consume, calls, navState } = loadConsumeHelper({
        search: '?openSettings=channels',
        role: 'admin'
    });
    const handled = consume();
    assert.equal(handled, true);
    assert.equal(calls.opened, 1);
    assert.deepEqual(calls.switchedTo, ['channels']);
    assert.equal(navState.settingsTab, 'channels');
    assert.equal(calls.replacedUrl, '/');
});

test('?openSettings=1 does nothing when user role is not hydrated yet', () => {
    const { consume, calls } = loadConsumeHelper({
        search: '?openSettings=1',
        role: null
    });
    const handled = consume();
    assert.equal(handled, false);
    assert.equal(calls.opened, 0);
    assert.equal(calls.replacedUrl, null);
});
