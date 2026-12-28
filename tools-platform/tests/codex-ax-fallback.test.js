'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const codexAx = require('../backend/models/desktop-agents/codex-ax');

const THREAD_ID = '01a2bc28-26bf-7232-ae33-aca09845e4c0';

function makeDriver(initial = {}) {
    const calls = [];
    const state = {
        trusted: true,
        running: true,
        webTitle: '旧对话',
        windowTitle: 'ChatGPT',
        composer: '',
        busy: false,
        model: 'GPT-6.2 Sol 中',
        switchTo: '制作今年的杂志风格Magazine',
        ...initial
    };
    const snapshot = () => ({
        ok: true,
        frontmost: true,
        windowTitle: state.windowTitle,
        webTitle: state.webTitle,
        elements: [
            { role: 'AXTextArea', title: '和 Codex 一起工作', desc: '和 Codex 一起工作', value: state.composer },
            { role: 'AXPopUpButton', title: state.model, desc: '' },
            ...(state.busy ? [{ role: 'AXButton', title: '停止生成', desc: '停止生成' }] : [])
        ]
    });
    const driver = {
        status: async () => { calls.push(['status']); return { ok: true, trusted: state.trusted, running: state.running }; },
        prepare: async () => { calls.push(['prepare']); return { ok: true, previous: 'com.google.Chrome' }; },
        openThread: async id => {
            calls.push(['openThread', id]);
            if (state.switchTo !== null) state.webTitle = state.switchTo;
        },
        snapshot: async () => { calls.push(['snapshot']); return snapshot(); },
        paste: async text => {
            calls.push(['paste', text]);
            state.composer = text;
            return { ok: true, previous: 'com.google.Chrome' };
        },
        clear: async args => {
            calls.push(['clear', args]);
            state.composer = '';
            return { ok: true };
        },
        submit: async previous => { calls.push(['submit', previous]); return { ok: true }; },
        restore: async previous => { calls.push(['restore', previous]); return { ok: true }; }
    };
    return { driver, calls, state };
}

test('codex-ax opens exact thread by UUID, confirms WebArea title, pastes, verifies readback, submits, and restores focus', async () => {
    const { driver, calls } = makeDriver();
    const res = await codexAx.send(
        { id: THREAD_ID, title: '制作今年的杂志风格Magazine' },
        '你好，帮我确认一下记忆机制',
        { driver, platform: 'darwin', wait: async () => {} }
    );
    assert.deepEqual(res, { mode: 'ax' });
    assert.deepEqual(calls.filter(c => c[0] !== 'snapshot'), [
        ['status'],
        ['prepare'],
        ['openThread', THREAD_ID],
        ['paste', '你好，帮我确认一下记忆机制'],
        ['submit', 'com.google.Chrome']
    ]);
});

test('codex-ax refuses unsent draft, busy turn in send mode, wrong target title, and restores focus', async () => {
    const draft = makeDriver({ composer: '用户没发完的话' });
    await assert.rejects(
        codexAx.send({ id: THREAD_ID, title: '制作今年的杂志风格Magazine' }, '新消息', { driver: draft.driver, platform: 'darwin', wait: async () => {} }),
        { code: 'DESKTOP_DRAFT' }
    );
    assert.ok(draft.calls.some(c => c[0] === 'restore' && c[1] === 'com.google.Chrome'));
    assert.ok(!draft.calls.some(c => c[0] === 'paste' || c[0] === 'submit'));

    const busy = makeDriver({ busy: true });
    await assert.rejects(
        codexAx.send({ id: THREAD_ID, title: '制作今年的杂志风格Magazine' }, '新消息', { driver: busy.driver, platform: 'darwin', wait: async () => {} }),
        { code: 'DESKTOP_BUSY' }
    );
    assert.ok(busy.calls.some(c => c[0] === 'restore'));

    const wrong = makeDriver({ switchTo: '另一个不相关的对话' });
    await assert.rejects(
        codexAx.send({ id: THREAD_ID, title: '制作今年的杂志风格Magazine' }, '新消息', { driver: wrong.driver, platform: 'darwin', wait: async () => {} }),
        { code: 'DESKTOP_TARGET_UNCONFIRMED' }
    );
    assert.ok(wrong.calls.some(c => c[0] === 'restore'));
    assert.ok(!wrong.calls.some(c => c[0] === 'paste'));
});

test('codex-ax allows steer only while busy and rejects steer when idle', async () => {
    const busy = makeDriver({ busy: true });
    const res = await codexAx.send({ id: THREAD_ID, title: '制作今年的杂志风格Magazine' }, '顺便看下日志', { mode: 'steer', driver: busy.driver, platform: 'darwin', wait: async () => {} });
    assert.deepEqual(res, { mode: 'ax' });

    const idle = makeDriver({ busy: false });
    await assert.rejects(
        codexAx.send({ id: THREAD_ID, title: '制作今年的杂志风格Magazine' }, '顺便看下日志', { mode: 'steer', driver: idle.driver, platform: 'darwin', wait: async () => {} }),
        { code: 'DESKTOP_IDLE' }
    );
});

test('codex-ax rejects model change when current desktop model differs, allows when matching', async () => {
    const mismatch = makeDriver({ model: 'GPT-6.2 Sol 中' });
    await assert.rejects(
        codexAx.send({ id: THREAD_ID, title: '制作今年的杂志风格Magazine' }, 'hi', { model: 'gpt-5.4-mini', driver: mismatch.driver, platform: 'darwin', wait: async () => {} }),
        { code: 'DESKTOP_MODEL_UNCONFIRMED' }
    );
    const match = makeDriver({ model: 'GPT-6.2 Sol 中' });
    assert.deepEqual(await codexAx.send({ id: THREAD_ID, title: '制作今年的杂志风格Magazine' }, 'hi', { model: 'gpt-6.2-sol', driver: match.driver, platform: 'darwin', wait: async () => {} }), { mode: 'ax' });
});
