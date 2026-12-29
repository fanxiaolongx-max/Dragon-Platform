// macOS WeChat desktop sender unit tests, driven by an in-memory fake driver
// and fake contact lookup. Never touches real WeChat or sends real messages.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sender = require('../backend/models/wechat-desktop-sender');
const chatHistoryRouter = require('../backend/routes/chat-history');

function makeInspection({ header = '', sendVisible = true, locked = false, width = 1346, height = 820, x = 357, y = 111 } = {}) {
    return {
        ok: true,
        previous: 'com.google.Chrome',
        windowFrame: { x, y, width, height },
        headerItems: [
            { text: 'Q 搜索', x: 182, y: 26, width: 48, height: 16, screenX: x + 206, screenY: y + 34 },
            ...(header ? [{ text: header, x: 378, y: 24, width: 140, height: 18, screenX: x + 448, screenY: y + 33 }] : [])
        ],
        composerItems: sendVisible
            ? [{ text: '发送', x: width - 65, y: height - 46, width: 44, height: 22, screenX: x + width - 43, screenY: y + height - 35 }]
            : [],
        locked
    };
}

function fakeDriver(overrides = {}) {
    const state = {
        calls: [],
        currentHeader: '其他聊天',
        searchPopup: { foundPopup: true, items: [] },
        clickResultHeader: null,
        sendVisible: true,
        locked: false,
        ...overrides
    };
    state.driver = {
        status: async () => ({
            ok: true,
            trusted: state.trusted ?? true,
            screenCapture: state.screenCapture ?? true,
            running: state.running ?? true
        }),
        prepare: async () => {
            state.calls.push('prepare');
            return makeInspection({ header: state.currentHeader, sendVisible: state.sendVisible, locked: state.locked });
        },
        search: async query => {
            state.calls.push(`search:${query}`);
            return typeof state.searchPopup === 'function' ? state.searchPopup(query) : state.searchPopup;
        },
        clickResult: async (sx, sy) => {
            state.calls.push(`click:${Math.round(sx)},${Math.round(sy)}`);
            const nextHeader = state.clickResultHeader ?? state.currentHeader;
            state.currentHeader = nextHeader;
            return makeInspection({ header: nextHeader, sendVisible: state.sendVisible, locked: state.locked });
        },
        cancelSearch: async () => {
            state.calls.push('cancel-search');
            return { ok: true };
        },
        pasteAndSend: async args => {
            state.calls.push({ cmd: 'paste-and-send', args });
            if (state.pasteError) throw state.pasteError;
            return { ok: true, composerCleared: true };
        },
        restore: async (previous, cancelSearch) => {
            state.calls.push(`restore:${previous}:${cancelSearch ? 'cancel' : 'keep'}`);
            return { ok: true };
        }
    };
    return state;
}

test('status reports platform, permissions, and WeChat running state accurately', async () => {
    assert.equal((await sender.status({ platform: 'linux', driver: fakeDriver().driver })).canSend, false);
    assert.match((await sender.status({ platform: 'darwin', driver: fakeDriver({ trusted: false }).driver })).reason, /辅助功能/);
    assert.match((await sender.status({ platform: 'darwin', driver: fakeDriver({ screenCapture: false }).driver })).reason, /录屏/);
    assert.match((await sender.status({ platform: 'darwin', driver: fakeDriver({ running: false }).driver })).reason, /未运行/);
    const ok = await sender.status({ platform: 'darwin', driver: fakeDriver().driver });
    assert.equal(ok.canSend, true);
    assert.equal(ok.running, true);
});

test('fast path skips search when target conversation is already open in WeChat', async () => {
    const conv = { id: 'c1', display_name: '小明', conversation_type: 'single', relative_path: 'wechat/wxid_abc123' };
    const f = fakeDriver({ currentHeader: '小明' });
    const res = await sender.sendToConversation(conv, '晚上吃什么', {
        platform: 'darwin',
        driver: f.driver,
        lookupContact: async () => ({
            username: 'wxid_abc123', alias: 'demo_alias', displayName: '小明',
            isGroup: false, memberCount: 0, duplicateCount: 1, sameCountDuplicates: 1
        })
    });
    assert.equal(res.ok, true);
    assert.equal(res.alreadyOpen, true);
    assert.equal(f.calls.some(c => typeof c === 'string' && c.startsWith('search:')), false);
    const sent = f.calls.find(c => typeof c === 'object' && c.cmd === 'paste-and-send');
    assert.ok(sent);
    assert.equal(sent.args.text, '晚上吃什么');
    assert.equal(sent.args.previous, 'com.google.Chrome');
});

test('single chat with alias searches by unique alias, ignores group mentions, and verifies opened header', async () => {
    const conv = { id: 'c2', display_name: '李小雨', conversation_type: 'single', relative_path: 'wechat/demo_contact_two' };
    const f = fakeDriver({
        currentHeader: '亚亚（Alia）',
        searchPopup: {
            foundPopup: true,
            items: [
                { text: '联系人', x: 34, y: 20, width: 44, height: 16, screenX: 509, screenY: 180 },
                { text: '李小雨', x: 86, y: 58, width: 50, height: 18, screenX: 564, screenY: 219 },
                { text: '微信号：demo_alias_two', x: 86, y: 84, width: 122, height: 16, screenX: 600, screenY: 244 },
                { text: '群聊', x: 34, y: 126, width: 30, height: 16, screenX: 502, screenY: 286 },
                { text: '测试租房群', x: 84, y: 162, width: 114, height: 20, screenX: 594, screenY: 324 },
                { text: '包含：李小雨（微信号：demo_alias_two）', x: 86, y: 192, width: 204, height: 14, screenX: 641, screenY: 351 }
            ]
        },
        clickResultHeader: '李小雨'
    });
    const res = await sender.sendToConversation(conv, '明天见', {
        platform: 'darwin',
        driver: f.driver,
        lookupContact: async () => ({
            username: 'demo_contact_two', alias: 'demo_alias_two', displayName: '李小雨',
            isGroup: false, memberCount: 0, duplicateCount: 2, sameCountDuplicates: 2
        })
    });
    assert.equal(res.ok, true);
    assert.equal(res.alreadyOpen, false);
    assert.equal(res.verifiedByAlias, true);
    assert.equal(f.calls.includes('search:demo_alias_two'), true);
    assert.equal(f.calls.includes('click:600,234'), true, 'clicks contact row, never group row');
});

test('group chat picks only 群聊 section and validates trailing member count', async () => {
    const conv = { id: 'g1', display_name: '周末自驾群', conversation_type: 'group', relative_path: 'wechat/10000000001@chatroom' };
    const popup = {
        foundPopup: true,
        items: [
            { text: '群聊', x: 34, y: 20, width: 30, height: 16, screenX: 502, screenY: 180 },
            { text: '周末自驾群', x: 84, y: 70, width: 114, height: 20, screenX: 594, screenY: 232 },
            { text: '聊天记录', x: 34, y: 120, width: 58, height: 16, screenX: 516, screenY: 280 },
            { text: '周末自驾群', x: 84, y: 156, width: 114, height: 20, screenX: 594, screenY: 318 }
        ]
    };
    const contactLookup = async () => ({
        username: '10000000001@chatroom', alias: '', displayName: '周末自驾群',
        isGroup: true, memberCount: 6, duplicateCount: 1, sameCountDuplicates: 1
    });

    const okDriver = fakeDriver({ searchPopup: popup, clickResultHeader: '周末自驾群 (6)' });
    const res = await sender.sendToConversation(conv, '几点出发？', { platform: 'darwin', driver: okDriver.driver, lookupContact: contactLookup });
    assert.equal(res.ok, true);
    assert.equal(okDriver.calls.includes('click:594,232'), true);

    // Wrong member count in opened header must refuse without pasting!
    const mismatchDriver = fakeDriver({ searchPopup: popup, clickResultHeader: '周末自驾群 (19)' });
    await assert.rejects(
        sender.sendToConversation(conv, '几点出发？', { platform: 'darwin', driver: mismatchDriver.driver, lookupContact: contactLookup }),
        { code: 'WECHAT_TARGET_UNCONFIRMED' }
    );
    assert.equal(mismatchDriver.calls.some(c => typeof c === 'object' && c.cmd === 'paste-and-send'), false);
    assert.equal(mismatchDriver.calls.at(-1), 'restore:com.google.Chrome:keep');
});

test('ambiguous contacts, unnamed groups, blocked accounts, locked WeChat, and wrong headers never paste', async () => {
    // Duplicate single contact without unique alias -> refused before even calling prepare()
    const dupSingle = fakeDriver();
    await assert.rejects(
        sender.sendToConversation(
            { id: 'c3', display_name: '重名联系人', conversation_type: 'single', relative_path: 'wechat/wxid_dup1' },
            '你好',
            {
                platform: 'darwin',
                driver: dupSingle.driver,
                lookupContact: async () => ({ username: 'wxid_dup1', alias: '', displayName: '重名联系人', isGroup: false, memberCount: 0, duplicateCount: 2, sameCountDuplicates: 2 })
            }
        ),
        { code: 'WECHAT_TARGET_AMBIGUOUS' }
    );
    assert.equal(dupSingle.calls.length, 0);

    // Duplicate group with identical member count -> refused before prepare()
    const dupGroup = fakeDriver();
    await assert.rejects(
        sender.sendToConversation(
            { id: 'g2', display_name: '测试同名群', conversation_type: 'group', relative_path: 'wechat/111@chatroom' },
            '收到',
            {
                platform: 'darwin',
                driver: dupGroup.driver,
                lookupContact: async () => ({ username: '111@chatroom', alias: '', displayName: '测试同名群', isGroup: true, memberCount: 5, duplicateCount: 3, sameCountDuplicates: 2 })
            }
        ),
        { code: 'WECHAT_TARGET_AMBIGUOUS' }
    );
    assert.equal(dupGroup.calls.length, 0);

    // Official account / system account -> refused
    await assert.rejects(
        sender.sendToConversation({ id: 'o1', display_name: '微信团队', conversation_type: 'single', relative_path: 'wechat/gh_12345' }, 'hi', { platform: 'darwin', driver: fakeDriver().driver, lookupContact: async () => null }),
        { code: 'WECHAT_TARGET_UNSUPPORTED' }
    );

    // Unnamed group -> refused
    await assert.rejects(
        sender.sendToConversation({ id: 'g3', display_name: '999@chatroom', conversation_type: 'group', relative_path: 'wechat/999@chatroom' }, 'hi', { platform: 'darwin', driver: fakeDriver().driver, lookupContact: async () => null }),
        { code: 'WECHAT_TARGET_UNNAMED' }
    );

    // Empty & overlong messages -> refused before touching WeChat
    const emptyDriver = fakeDriver();
    await assert.rejects(sender.sendToConversation({ id: 'c1', display_name: '测试', relative_path: 'wechat/wxid_1' }, '   ', { platform: 'darwin', driver: emptyDriver.driver, lookupContact: async () => null }), { code: 'WECHAT_EMPTY' });
    await assert.rejects(sender.sendToConversation({ id: 'c1', display_name: '测试', relative_path: 'wechat/wxid_1' }, 'a'.repeat(4001), { platform: 'darwin', driver: emptyDriver.driver, lookupContact: async () => null }), { code: 'WECHAT_TOO_LONG' });
    assert.equal(emptyDriver.calls.length, 0);

    // Locked WeChat screen -> refuses and restores focus
    const locked = fakeDriver({ locked: true });
    await assert.rejects(
        sender.sendToConversation({ id: 'c1', display_name: '测试', relative_path: 'wechat/wxid_1' }, 'hi', { platform: 'darwin', driver: locked.driver, lookupContact: async () => null }),
        { code: 'WECHAT_LOCKED' }
    );
    assert.equal(locked.calls.at(-1), 'restore:com.google.Chrome:keep');

    // Popup has match only under 聊天记录 (not 联系人/群聊) -> refuses and cancels search + restores focus
    const historyOnly = fakeDriver({
        searchPopup: {
            foundPopup: true,
            items: [
                { text: '聊天记录', x: 34, y: 20, width: 58, height: 16, screenX: 516, screenY: 180 },
                { text: '测试联系人', x: 84, y: 60, width: 90, height: 18, screenX: 580, screenY: 220 }
            ]
        }
    });
    await assert.rejects(
        sender.sendToConversation({ id: 'c1', display_name: '测试联系人', conversation_type: 'single', relative_path: 'wechat/wxid_1' }, 'hi', { platform: 'darwin', driver: historyOnly.driver, lookupContact: async () => null }),
        { code: 'WECHAT_TARGET_NOT_FOUND' }
    );
    assert.equal(historyOnly.calls.at(-1), 'restore:com.google.Chrome:cancel');
});

test('chat-history send route is strictly gated to super-admin + private WeChat dataset and UI ships composer', () => {
    const sendLayer = chatHistoryRouter.stack.find(l => l.route && l.route.path === '/conversations/:conversationId/send' && l.route.methods.post);
    const statusLayer = chatHistoryRouter.stack.find(l => l.route && l.route.path === '/wechat/send-status' && l.route.methods.get);
    assert.ok(sendLayer, 'POST /conversations/:conversationId/send route exists');
    assert.ok(statusLayer, 'GET /wechat/send-status route exists');
    const middlewareNames = sendLayer.route.stack.map(l => l.handle.name);
    assert.equal(middlewareNames.includes('requireSuperAdmin'), true, 'requires super-admin');
    assert.equal(middlewareNames.includes('requireWechatDataset'), true, 'requires private WeChat dataset');

    const toolDir = path.join(__dirname, '../backend/builtin-tools/chat-history-center');
    const html = fs.readFileSync(path.join(toolDir, 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(toolDir, 'chat-viewer-v2.css'), 'utf8');
    const js = fs.readFileSync(path.join(toolDir, 'chat-viewer.js'), 'utf8');
    assert.match(html, /id="wechatComposer"/);
    assert.match(html, /id="wechatComposerInput"/);
    assert.match(html, /id="wechatSendBtn"/);
    assert.match(css, /\.wechat-composer/);
    assert.match(css, /\.wechat-emoji-popover/);
    assert.match(js, /\/api\/chat-history\/wechat\/send-status/);
    assert.match(js, /sendWechatMessage/);
    assert.match(js, /isComposing/);
});
