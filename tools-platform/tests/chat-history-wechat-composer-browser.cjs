// Electron browser test for the Chat History Center WeChat-style composer UI.
// Intercepts API calls locally so real macOS WeChat is never touched.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-wechat-composer-'));
app.setPath('userData', path.join(temp, 'profile'));

const toolDir = path.join(__dirname, '../backend/builtin-tools/chat-history-center');
const sharedJsDir = path.join(__dirname, '../frontend/js/shared');

let failNextSend = false;
let sendCalls = [];
let wechatLastSyncAt = '2026-12-29T15:10:00.000Z';
let convList = [
    {
        id: 'chat_01',
        display_name: '周末自驾群',
        conversation_type: 'group',
        last_message: '晚上吃火锅吗',
        last_message_time: '2026-12-29 17:10:00',
        message_count: 1,
        participant_count: 6,
        relative_path: 'wechat/10000000001@chatroom',
        pinned: 1,
        unread_count: 0
    },
    {
        id: 'chat_02',
        display_name: '小明',
        conversation_type: 'single',
        last_message: '好的',
        last_message_time: '2026-12-29 16:50:00',
        message_count: 10,
        participant_count: 2,
        relative_path: 'wechat/wxid_friend',
        pinned: 0,
        unread_count: 0
    }
];
let syncedMessages = [
    { id: 1, stable_key: 'wechat:message_0.db/Msg_abc:1', sender_id: 'wxid_friend', sender_name: '小明', message_time: '2026-12-29 17:10:00', content: '晚上吃火锅吗', favorite: 0 }
];

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const sendJson = (obj, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(obj));
    };
    const sendFile = (filePath, mime) => {
        if (!fs.existsSync(filePath)) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': mime });
        res.end(fs.readFileSync(filePath));
    };

    if (url.pathname === '/tools/chat-history-center/' || url.pathname === '/tools/chat-history-center/index.html') {
        return sendFile(path.join(toolDir, 'index.html'), 'text/html; charset=utf-8');
    }
    if (url.pathname.startsWith('/tools/chat-history-center/')) {
        const rel = url.pathname.replace('/tools/chat-history-center/', '');
        const mime = rel.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8';
        return sendFile(path.join(toolDir, rel), mime);
    }
    if (url.pathname === '/js/shared/api.js') {
        return sendFile(path.join(sharedJsDir, 'api.js'), 'application/javascript; charset=utf-8');
    }
    if (url.pathname === '/js/shared/xlsx.full.min.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        return res.end('window.XLSX = {};');
    }
    if (url.pathname === '/api/auth/me') {
        return sendJson({ username: 'admin', role: 'admin', tenantId: 'default' });
    }
    if (url.pathname === '/api/chat-history/status') {
        return sendJson({ ready: true });
    }
    if (url.pathname === '/api/chat-history/settings') {
        return sendJson({ mySenderId: 'anshanfan' });
    }
    if (url.pathname === '/api/chat-history/wechat/status') {
        return sendJson({ available: true, enabled: true, canManage: true, running: false, messages: 1200 + syncedMessages.length, conversations: convList.length, lastSyncAt: wechatLastSyncAt });
    }
    if (url.pathname === '/api/chat-history/wechat/send-status') {
        return sendJson({ canSend: true, enabled: true, running: true, trusted: true, screenCapture: true, reason: 'Mac 微信就绪：发送时将短暂切至微信并核验会话后自动切回' });
    }
    if (url.pathname === '/api/chat-history/conversations') {
        return sendJson({
            total: convList.length,
            mySenderId: 'anshanfan',
            items: convList
        });
    }
    if (url.pathname === '/api/chat-history/conversations/chat_01') {
        return sendJson({
            id: 'chat_01',
            display_name: '周末自驾群',
            conversation_type: 'group',
            last_message: syncedMessages[syncedMessages.length - 1].content,
            last_message_time: syncedMessages[syncedMessages.length - 1].message_time,
            message_count: syncedMessages.length,
            participant_count: 6,
            relative_path: 'wechat/10000000001@chatroom',
            pinned: 1,
            participants: []
        });
    }
    if (url.pathname === '/api/chat-history/conversations/chat_01/messages') {
        return sendJson({ items: syncedMessages, hasMore: false, nextBefore: null });
    }
    if (url.pathname === '/api/chat-history/conversations/chat_01/read') {
        return sendJson({ success: true });
    }
    if (/^\/api\/chat-history\/conversations\/(chat_0[12])\/pin$/.test(url.pathname) && req.method === 'PUT') {
        const cid = url.pathname.match(/(chat_0[12])/)[1];
        let raw = '';
        req.on('data', chunk => { raw += chunk; });
        req.on('end', () => {
            const body = JSON.parse(raw || '{}');
            const target = convList.find(c => c.id === cid);
            if (target) target.pinned = body.pinned ? 1 : 0;
            convList.sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.last_message_time).localeCompare(String(a.last_message_time)));
            return sendJson({ success: true, pinned: Boolean(body.pinned) });
        });
        return;
    }
    if (url.pathname === '/api/chat-history/conversations/chat_01/send' && req.method === 'POST') {
        let raw = '';
        req.on('data', chunk => { raw += chunk; });
        req.on('end', () => {
            const body = JSON.parse(raw || '{}');
            sendCalls.push({ dataset: url.searchParams.get('dataset'), text: body.text });
            if (failNextSend) {
                failNextSend = false;
                return sendJson({ error: 'Mac 微信当前会话输入框已有未发送的草稿', code: 'WECHAT_DRAFT' }, 409);
            }
            const sentAt = new Date().toISOString();
            syncedMessages.push({
                id: syncedMessages.length + 1,
                stable_key: `wechat:message_0.db/Msg_abc:${syncedMessages.length + 1}`,
                sender_id: 'anshanfan',
                sender_name: 'Dragon',
                message_time: '2026-12-29 17:15:00',
                content: body.text,
                favorite: 0
            });
            return sendJson({ success: true, ok: true, sentAt, composerCleared: true });
        });
        return;
    }
    if (url.pathname.startsWith('/api/chat-history/media/')) {
        res.writeHead(404);
        return res.end();
    }
    sendJson({});
});

async function run() {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}/tools/chat-history-center/index.html`;
    const win = new BrowserWindow({ show: false, width: 1280, height: 860, webPreferences: { contextIsolation: true } });
    const errors = [];
    win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
    win.webContents.on('page-title-updated', e => e.preventDefault());

    // 1. Verify team dataset keeps composer hidden
    await win.loadURL(base);
    await win.webContents.executeJavaScript(`localStorage.setItem('chat_history_dataset', 'team'); localStorage.setItem('tools_token', 'test-token');`);
    await win.loadURL(base);
    await new Promise(r => setTimeout(r, 500));
    const teamHidden = await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.conversation-item')?.click();
        return new Promise(resolve => setTimeout(() => resolve(document.getElementById('wechatComposer').hidden), 300));
    })()`);
    assert.equal(teamHidden, true, 'composer must stay hidden on team dataset');

    // 2. Switch to wechat dataset and verify full composer interaction
    await win.webContents.executeJavaScript(`localStorage.setItem('chat_history_dataset', 'wechat');`);
    await win.loadURL(base);
    await new Promise(r => setTimeout(r, 700));

    const opened = await win.webContents.executeJavaScript(`(() => {
        document.querySelector('.conversation-item')?.click();
        return new Promise(resolve => setTimeout(() => {
            const composer = document.getElementById('wechatComposer');
            const input = document.getElementById('wechatComposerInput');
            const badge = document.getElementById('wechatSendStatusBadge');
            const statusText = document.getElementById('wechatSendStatusText').textContent;
            resolve({
                composerHidden: composer.hidden,
                ready: badge.classList.contains('is-ready'),
                statusText,
                placeholder: input.placeholder,
                sendDisabledInitially: document.getElementById('wechatSendBtn').disabled
            });
        }, 400));
    })()`);
    assert.equal(opened.composerHidden, false, 'composer visible in wechat dataset');
    assert.equal(opened.ready, true, 'status pill shows ready');
    assert.equal(opened.statusText, 'Mac 微信就绪');
    assert.match(opened.placeholder, /周末自驾群/);
    assert.equal(opened.sendDisabledInitially, true, 'send button disabled when empty');

    // 3. Emoji picker inserts [微笑] and enables send button; IME composing Enter does not submit
    const afterEmoji = await win.webContents.executeJavaScript(`(() => {
        document.getElementById('wechatEmojiBtn').click();
        const pop = document.getElementById('wechatEmojiPopover');
        const popVisible = !pop.hidden && pop.children.length >= 20;
        pop.querySelector('.wechat-emoji-item').click();
        const input = document.getElementById('wechatComposerInput');
        input.value = '好的马上到 ' + input.value;
        input.dispatchEvent(new Event('input'));
        // IME composing Enter should be ignored
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
        return { popVisible, popClosedAfterPick: pop.hidden, value: input.value, sendDisabled: document.getElementById('wechatSendBtn').disabled };
    })()`);
    assert.equal(afterEmoji.popVisible, true);
    assert.equal(afterEmoji.popClosedAfterPick, true);
    assert.equal(afterEmoji.value, '好的马上到 [微笑]');
    assert.equal(afterEmoji.sendDisabled, false);
    assert.equal(sendCalls.length, 0, 'IME composing Enter must not send');

    // 4. Press Enter to send -> optimistic bubble + API POST with dataset=wechat + input cleared
    await win.webContents.executeJavaScript(`(() => {
        const input = document.getElementById('wechatComposerInput');
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    })()`);
    await new Promise(r => setTimeout(r, 350));
    assert.equal(sendCalls.length, 1);
    assert.deepEqual(sendCalls[0], { dataset: 'wechat', text: '好的马上到 [微笑]' });

    const afterSend = await win.webContents.executeJavaScript(`(() => ({
        inputValue: document.getElementById('wechatComposerInput').value,
        optimisticCount: document.querySelectorAll('.message-row.is-optimistic').length,
        sentBadge: document.querySelector('.optimistic-status.is-sent')?.textContent || '',
        sidebarPreview: document.querySelector('.conv-preview')?.textContent || ''
    }))()`);
    assert.equal(afterSend.inputValue, '');
    assert.equal(afterSend.optimisticCount, 1);
    assert.match(afterSend.sentBadge, /已发送/);
    assert.match(afterSend.sidebarPreview, /好的马上到/);

    // 5. Simulate send failure -> failed optimistic bubble with Retry button + draft restored
    failNextSend = true;
    await win.webContents.executeJavaScript(`(() => {
        const input = document.getElementById('wechatComposerInput');
        input.value = '失败重试测试';
        input.dispatchEvent(new Event('input'));
        document.getElementById('wechatSendBtn').click();
    })()`);
    await new Promise(r => setTimeout(r, 350));
    const afterFail = await win.webContents.executeJavaScript(`(() => ({
        restoredValue: document.getElementById('wechatComposerInput').value,
        hasRetryBtn: Boolean(document.querySelector('.optimistic-retry-btn')),
        feedbackError: document.getElementById('wechatComposerFeedback').classList.contains('is-error')
    }))()`);
    assert.equal(afterFail.restoredValue, '失败重试测试');
    assert.equal(afterFail.hasRetryBtn, true);
    assert.equal(afterFail.feedbackError, true);

    // 6. Verify incremental live sync does NOT recreate existing message rows or sidebar DOM/avatars
    await win.webContents.executeJavaScript(`(() => {
        const msg1 = document.querySelector('.message-row[data-message-id="1"]');
        const conv1 = document.querySelector('.conversation-item[data-id="chat_01"]');
        const conv2 = document.querySelector('.conversation-item[data-id="chat_02"]');
        const ava1 = conv1?.querySelector('.ava');
        window.__sentinels = { msg1, conv1, conv2, ava1 };
    })()`);

    // Simulate backend receiving 1 new incoming message in chat_01 + 1 new unread message in chat_02
    syncedMessages.push({
        id: 99,
        stable_key: 'wechat:message_0.db/Msg_abc:99',
        sender_id: 'wxid_other',
        sender_name: '老王',
        message_time: '2026-12-29 17:16:00',
        content: '我带了两瓶红酒过来',
        favorite: 0
    });
    convList[0] = { ...convList[0], last_message: '我带了两瓶红酒过来', last_message_time: '2026-12-29 17:16:00', message_count: syncedMessages.length };
    convList[1] = { ...convList[1], last_message: '到家了吗', last_message_time: '2026-12-29 17:16:05', unread_count: 2 };
    wechatLastSyncAt = '2026-12-29T15:16:10.000Z';

    // Wait for the 5s live poll (or post-send refresh) to pick up incremental messages
    await new Promise(r => setTimeout(r, 5600));

    const incResult = await win.webContents.executeJavaScript(`(() => {
        const s = window.__sentinels;
        const msg1Now = document.querySelector('.message-row[data-message-id="1"]');
        const msg99Now = document.querySelector('.message-row[data-message-id="99"]');
        const conv1Now = document.querySelector('.conversation-item[data-id="chat_01"]');
        const conv2Now = document.querySelector('.conversation-item[data-id="chat_02"]');
        const ava1Now = conv1Now?.querySelector('.ava');
        const allMySent = [...document.querySelectorAll('.message-row')].filter(el => el.textContent.includes('好的马上到'));
        return {
            sameMsg1Dom: s.msg1 === msg1Now,
            sameConv1Dom: s.conv1 === conv1Now,
            sameConv2Dom: s.conv2 === conv2Now,
            sameAvatarDom: s.ava1 === ava1Now,
            hasMsg99: Boolean(msg99Now && msg99Now.textContent.includes('我带了两瓶红酒过来')),
            sentDuplicateCount: allMySent.length,
            conv2Preview: conv2Now?.querySelector('.conv-preview')?.textContent || '',
            conv2Badge: conv2Now?.querySelector('.badge')?.textContent || ''
        };
    })()`);
    assert.equal(incResult.sameMsg1Dom, true, 'existing message DOM node must NEVER be recreated on live sync');
    assert.equal(incResult.sameConv1Dom, true, 'existing sidebar row DOM node must NEVER be recreated on live sync');
    assert.equal(incResult.sameConv2Dom, true, 'other sidebar row DOM node must NEVER be recreated on live sync');
    assert.equal(incResult.sameAvatarDom, true, 'existing sidebar avatar DOM node must NEVER reload on live sync');
    assert.equal(incResult.hasMsg99, true, 'newly synced incoming message appended cleanly');
    assert.equal(incResult.sentDuplicateCount, 1, 'sent optimistic bubble seamlessly morphed into real row with zero duplicates');
    assert.equal(incResult.conv2Preview, '到家了吗');
    assert.equal(incResult.conv2Badge, '2');

    // 7. Right-click context menu on conversation row -> pin & unpin cleanly without recreating DOM
    const ctxResult = await win.webContents.executeJavaScript(`(async () => {
        const conv2 = document.querySelector('.conversation-item[data-id="chat_02"]');
        conv2.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 200 }));
        const menu = document.getElementById('convContextMenu');
        const menuOpen = !menu.hidden;
        const firstLabel = menu.querySelector('.conv-ctx-item')?.textContent || '';
        menu.querySelector('.conv-ctx-item')?.click();
        await new Promise(r => setTimeout(r, 250));
        const conv2After = document.querySelector('.conversation-item[data-id="chat_02"]');
        return {
            menuOpen,
            menuClosedAfterClick: menu.hidden,
            firstLabel,
            sameDomAfterPin: conv2After === conv2,
            pinnedText: conv2After?.querySelector('.conv-name')?.textContent || ''
        };
    })()`);
    assert.equal(ctxResult.menuOpen, true, 'right-click opens conversation context menu');
    assert.equal(ctxResult.menuClosedAfterClick, true, 'clicking menu item closes menu');
    assert.match(ctxResult.firstLabel, /置顶会话/);
    assert.equal(ctxResult.sameDomAfterPin, true, 'pinning reorders via incremental patch without recreating row');
    assert.match(ctxResult.pinnedText, /^📌 小明$/);

    assert.deepEqual(errors, [], 'no console errors in page');
    console.log('ALL WECHAT COMPOSER + INCREMENTAL LIVE SYNC + RIGHT-CLICK PIN CHECKS PASSED');
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
    app.quit();
}

app.whenReady().then(run).catch(err => {
    console.error(err);
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
    process.exit(1);
});
