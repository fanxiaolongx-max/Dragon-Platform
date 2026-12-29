'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const agAx = require('../backend/models/desktop-agents/antigravity-ax');
const ID = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222';

function fake(initial = {}) {
    const state = { path: '/c/' + OTHER, composer: '', busy: '', trusted: true, running: true, sent: 0, deliver: true, rows: true, ...initial }, calls = [];
    const driver = {
        status: async () => ({ ok: true, trusted: state.trusted, running: state.running }),
        prepare: async () => { calls.push('prepare'); return { previous: 'com.google.Chrome' }; },
        snapshot: async () => ({ webPath: state.path, elements: [{ role: 'AXTextArea', value: state.composer }, ...(state.busy ? [{ role: 'AXButton', title: '', desc: state.busy }] : [])] }),
        openRoute: async route => { calls.push('open ' + route); if (state.rows) state.path = route; },
        paste: async text => { calls.push('paste'); state.composer = text; state.onPaste?.(state); },
        submit: async (route, text, previous) => { calls.push(['submit', route, text, previous]); if (state.deliver) state.sent++; state.composer = ''; },
        restore: async previous => { calls.push('restore ' + previous); },
        sent: async () => state.sent
    };
    return { state, calls, send: (text = '你好', options = {}) => agAx.send(ID, text, { driver, platform: 'darwin', wait: async () => {}, ...options }) };
}

test('opens the exact conversation by id, checks it, submits once and waits for the saved message', async () => {
    const f = fake();
    assert.deepEqual(await f.send(), { accepted: true, mode: 'ax' });
    assert.deepEqual(f.calls, ['prepare', 'open /c/' + ID, 'paste', ['submit', '/c/' + ID, '你好', 'com.google.Chrome']]);
    const open = fake({ path: '/c/' + ID });
    await open.send();
    assert.equal(open.calls.some(c => String(c).startsWith('open')), false, 'already open: no click');
});

test('never types over a draft, into a running or wrong conversation, and hands focus back', async () => {
    for (const [state, code] of [
        [{ composer: '写了一半' }, 'DESKTOP_DRAFT'],
        [{ path: '/c/' + ID, composer: '写了一半' }, 'DESKTOP_DRAFT'],
        [{ path: '/c/' + ID, busy: '停止' }, 'DESKTOP_BUSY'],
        [{ path: '/c/' + ID, busy: 'Stop execution' }, 'DESKTOP_BUSY'],
        [{ rows: false }, 'DESKTOP_TARGET_UNCONFIRMED']
    ]) {
        const f = fake(state);
        await assert.rejects(f.send(), { code });
        assert.equal(f.calls.includes('paste'), false);
        assert.equal(f.calls.at(-1), 'restore com.google.Chrome');
    }
    const moved = fake({ onPaste: state => { state.path = '/c/' + OTHER; } });
    await assert.rejects(moved.send(), { code: 'DESKTOP_TARGET_UNCONFIRMED' });
    assert.equal(moved.calls.some(Array.isArray), false, 'not submitted after the conversation changed');
});

test('an unsent copy of the same message is resumed, an unconfirmed one is not retried', async () => {
    const resumed = fake({ path: '/c/' + ID, composer: '你好' });
    await resumed.send();
    assert.equal(resumed.calls.includes('paste'), false);
    const lost = fake({ deliver: false });
    await assert.rejects(lost.send(), { code: 'DELIVERY_UNKNOWN' });
    assert.equal(lost.calls.filter(Array.isArray).length, 1);
});

test('refuses model changes, missing permission and other systems before touching the desktop', async () => {
    for (const [state, options, code] of [[{}, { model: 'Gemini' }, 'DESKTOP_MODEL_UNCONFIRMED'], [{ trusted: false }, {}, 'AX_PERMISSION'], [{ running: false }, {}, 'DESKTOP_UNAVAILABLE'], [{}, { platform: 'win32' }, 'DESKTOP_UNAVAILABLE']]) {
        const f = fake(state);
        await assert.rejects(f.send('你好', options), { code });
        assert.deepEqual(f.calls, []);
    }
});
