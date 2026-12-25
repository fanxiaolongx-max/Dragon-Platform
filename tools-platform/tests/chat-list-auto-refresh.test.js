'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const dcJs = fs.readFileSync(path.join(ROOT, 'frontend/js/home/dragon-claw.js'), 'utf8');

function extractBlock(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `Expected block from ${startMarker} to ${endMarker}`);
    return source.slice(start, end);
}

test('dragon-claw sidebar sync merges finished new device chats, title updates, reordering, and preserves paginated tail', async () => {
    const syncBlock = extractBlock(
        dcJs,
        'function chatListRowsDiffer(prev, next)',
        'setInterval(() => { syncChatList(); }, 3000);'
    );

    let renderCount = 0;
    const toasts = [];
    let serverResponse = { items: [] };
    let fetchCount = 0;

    const chatList = {
        identity: 'admin:default',
        loaded: true,
        loading: false,
        query: '',
        archivedView: false,
        seq: 1,
        serverCount: 2,
        hasMore: false,
        deleting: new Set(),
        cached: [],
        items: [
            { id: 'S1', title: '查询今日天气', origin: 'device', busy: false, updatedAt: '2026-12-25T10:00:00Z' },
            { id: 'S2', title: '旧对话', origin: '', busy: false, updatedAt: '2026-12-25T09:00:00Z' }
        ]
    };

    const sandbox = {
        Date,
        Map,
        Set,
        Math,
        Array,
        Boolean,
        String,
        CHAT_PAGE: 40,
        IDLE_SYNC_MS: 10000,
        busyPollAt: 0,
        busyPollInflight: false,
        chatList,
        state: { sessionId: 'S1' },
        document: { visibilityState: 'visible' },
        window: { HomeToolFrame: { isOpen: () => false } },
        chatIdentity: () => 'admin:default',
        resetChatListForIdentity: () => {},
        loadChatList: () => {},
        authHeaders: () => ({}),
        sidebarChatDate: item => item.updatedAt || '',
        renderChatList: () => { renderCount++; },
        showToast: msg => toasts.push(msg),
        tx: (k, p) => `${k}:${p?.title || ''}`,
        fetch: async () => {
            fetchCount++;
            return { ok: true, json: async () => serverResponse };
        }
    };

    const { syncChatList } = vm.runInNewContext(`${syncBlock}\n;({ syncChatList });`, sandbox);

    // 1. Fast-finished new device chat (busy: false) must appear automatically!
    serverResponse = {
        items: [
            { id: 'S_DEV_NEW', title: '计算999乘以666', origin: 'device', busy: false, updatedAt: '2026-12-25T10:05:00Z' },
            { id: 'S1', title: '查询今日天气', origin: 'device', busy: false, updatedAt: '2026-12-25T10:00:00Z' },
            { id: 'S2', title: '旧对话', origin: '', busy: false, updatedAt: '2026-12-25T09:00:00Z' }
        ]
    };
    await syncChatList({ force: true });
    assert.equal(fetchCount, 1);
    assert.equal(renderCount, 1);
    assert.equal(chatList.items[0].id, 'S_DEV_NEW');
    assert.equal(chatList.items.length, 3);
    assert.equal(chatList.cached[0].id, 'S_DEV_NEW');

    // 2. Identical response on next poll causes ZERO redundant re-render
    await syncChatList({ force: true });
    assert.equal(fetchCount, 2);
    assert.equal(renderCount, 1);

    // 3. AI title refinement on existing item triggers re-render
    serverResponse = {
        items: [
            { id: 'S_DEV_NEW', title: '乘法口算结果', origin: 'device', busy: false, updatedAt: '2026-12-25T10:05:00Z' },
            { id: 'S1', title: '查询今日天气', origin: 'device', busy: false, updatedAt: '2026-12-25T10:00:00Z' },
            { id: 'S2', title: '旧对话', origin: '', busy: false, updatedAt: '2026-12-25T09:00:00Z' }
        ]
    };
    await syncChatList({ force: true });
    assert.equal(renderCount, 2);
    assert.equal(chatList.items[0].title, '乘法口算结果');

    // 4. Background busy session finishing shows toast and updates list
    chatList.items[2].busy = true;
    serverResponse = {
        items: [
            { id: 'S2', title: '旧对话（已回复）', origin: '', busy: false, updatedAt: '2026-12-25T10:06:00Z' },
            { id: 'S_DEV_NEW', title: '乘法口算结果', origin: 'device', busy: false, updatedAt: '2026-12-25T10:05:00Z' },
            { id: 'S1', title: '查询今日天气', origin: 'device', busy: false, updatedAt: '2026-12-25T10:00:00Z' }
        ]
    };
    await syncChatList({ force: true });
    assert.equal(renderCount, 3);
    assert.equal(chatList.items[0].id, 'S2');
    assert.equal(toasts.length, 1);
    assert.match(toasts[0], /旧对话（已回复）/);
});

test('dragon-claw wires device-runs finished session detection and visibility/focus auto-sync', () => {
    assert.match(dcJs, /return runs\.map\(run => \(\{ sessionId: run\.sessionId, done: Boolean\(run\.done\) \}\)\)/);
    assert.match(dcJs, /document\.addEventListener\('visibilitychange', syncOnReturn\)/);
    assert.match(dcJs, /window\.addEventListener\('focus', syncOnReturn\)/);
    assert.match(dcJs, /syncChatList\(\{ force: true \}\)/);
});
