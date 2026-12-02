// Run: node_modules/.bin/electron tests/shared-session-load-error-browser.cjs
// 验证共享对话打开失败、点击重试展示详细失败原因，以及手动展开查看原始请求/响应报错与复制功能。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-load-err-ui-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('Shared session error UI test timed out'); app.exit(1); }, 60000).unref();

const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const home = read('frontend/index.html');
const start = home.indexOf('<section class="dc"');
const section = home.slice(start, home.indexOf('</section>', start) + 10);

let win;
let server;
const evaluate = fn => win.webContents.executeJavaScript(`(${fn.toString()})()`, true);

app.whenReady().then(async () => {
    server = http.createServer((req, res) => {
        if (req.url.startsWith('/js/shared/pinyin-search.js')) {
            res.setHeader('Content-Type', 'text/javascript');
            return res.end(read('frontend/js/shared/pinyin-search.js'));
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<style>${read('frontend/css/dragon-claw.css')}body{margin:0;font-family:system-ui}.dc{--navbar-h:0px;margin:20px}</style>${section}`);
    }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));

    win = new BrowserWindow({
        show: false,
        width: 1080,
        height: 820,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
    });
    const rendererErrors = [];
    win.webContents.on('console-message', (_, level, message) => {
        if (level === 3) {
            rendererErrors.push(message);
            console.error('Renderer:', message);
        }
    });

    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    await win.webContents.executeJavaScript(`
        localStorage.setItem('tools_token', 't');
        localStorage.setItem('tools_user', 'bob');
        window.locale = 'zh-CN';
        window.ToolsI18n = { getLanguage: () => window.locale };
        window.HomeWorkspace = { getTools: () => [] };
        window.ToolsAIAssistant = { requestStreamingChat: async () => ({ reply: '' }) };
        window.copiedTexts = [];
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText: async text => { window.copiedTexts.push(text); } },
            configurable: true
        });
        window.scenario = 'sync-fail-empty';
        window.attempt = 0;
        const makeResp = (body, status = 200, headers = {}) => Promise.resolve(new Response(
            typeof body === 'string' ? body : JSON.stringify(body),
            { status, headers: { 'Content-Type': typeof body === 'string' ? 'text/html' : 'application/json', ...headers } }
        ));
        window.fetch = (url, options = {}) => {
            const u = String(url);
            if (u.endsWith('/api/shared-conversations/inbox')) return makeResp({ items: [], skillRequests: [] });
            if (u.endsWith('/api/shared-conversations/mine')) {
                return makeResp({
                    items: [{
                        sessionId: 'S_ERR', shareId: 'sh_err', status: 'active', title: '故障共享对话',
                        owner: 'alice', ownerName: 'ALICE', unread: 0,
                        members: [{ username: 'alice', name: 'ALICE', role: 'owner', status: 'accepted' }]
                    }]
                });
            }
            if (u.endsWith('/api/shared-conversations/session/S_ERR/sync')) {
                window.attempt++;
                if (window.scenario === 'sync-fail-empty') {
                    return makeResp({ error: 'Host unreachable via LAN tunnel', code: 'LAN_HOST_OFFLINE' }, 502, { 'X-Request-Id': 'req-sync-502' });
                }
                if (window.scenario === 'recover') {
                    return makeResp({ result: { shareId: 'sh_err', closed: false } }, 200, { 'X-Request-Id': 'req-sync-ok' });
                }
            }
            if (u.includes('/api/ai/sessions/S_ERR/messages')) {
                if (window.scenario === 'sync-fail-empty') {
                    return makeResp({ items: [], hasMore: false, total: 0, live: false }, 200, { 'X-Request-Id': 'req-msg-empty' });
                }
                if (window.scenario === 'http-500-retry') {
                    return makeResp({ code: 'SESSION_DB_ERR', error: 'SQLITE_BUSY: database is locked' }, 500, { 'X-Request-Id': 'req-msg-500' });
                }
                if (window.scenario === 'html-502') {
                    return makeResp('<html><script>window.__xss=1</script><body>502 Bad Gateway</body></html>', 502, { 'X-Request-Id': 'req-gw-502' });
                }
                if (window.scenario === 'recover') {
                    return makeResp({
                        items: [
                            { id: 'm1', role: 'user', content: '恢复成功问题', events: [], created_at: '2026-12-01T10:00:00Z' },
                            { id: 'm2', role: 'model', content: '恢复成功回答', events: [], created_at: '2026-12-01T10:00:02Z' }
                        ],
                        hasMore: false,
                        total: 2,
                        live: false
                    }, 200, { 'X-Request-Id': 'req-msg-ok' });
                }
            }
            if (u.endsWith('/api/lan-share/session/S_ERR/diagnose')) {
                return makeResp({
                    lan: true, shareId: 'sh_err', status: 'active', role: 'peer', memberStatus: 'accepted',
                    self: { peerId: 'pc_me', url: 'http://10.216.1.5:3030' }, host: { peerId: 'pc_host', url: 'http://10.216.9.9:3030', isSelf: false },
                    relay: { messages: 0, fromOthers: 0, lastSeq: 0, pulledHostSeq: 0 }, local: { pulledSeq: 0 },
                    node: { running: true, failures: 3, lastError: { at: '2026-12-02T07:00:00Z', code: 'TimeoutError', message: 'The operation was aborted due to timeout', status: 0 } },
                    probe: { ok: false, ms: 2500, code: 'TimeoutError', status: 0, message: 'timeout', cause: '' },
                    reason: '连接共享者电脑超时（http://10.216.9.9:3030）'
                });
            }
            if (u.endsWith('/api/shared-conversations/session/S_ERR/live')) {
                return makeResp({ error: 'skip live in test' }, 503);
            }
            return makeResp({ items: [], models: [] });
        };
        ${read('frontend/js/home/dragon-claw.js')}
        ${read('frontend/js/home/shared-conversations.js')}
        void 0;
    `);

    const waitFor = (expression, label = expression) => win.webContents.executeJavaScript(
        `new Promise((resolve, reject) => { let n = 0; const poll = () => { if (${expression}) resolve(); else if (++n > 300) reject(new Error(${JSON.stringify(label)})); else setTimeout(poll, 20); }; poll(); })`
    );

    await waitFor("window.HomeSharedConversations?.isShared?.('S_ERR')", 'share list loaded');

    // 1. 首次打开失败：/sync 报 502 + /messages 返回空数组 -> 初次仅显示失败提示与重试按钮，且详情默认折叠
    await evaluate(() => window.DragonClaw.openChat({ id: 'S_ERR', title: '故障共享对话' }));
    await waitFor("document.querySelector('[data-dc-session-retry]')", 'initial retry button');
    // 内网直连共享：再探测共享者电脑，把卡住的环节写成失败原因，并附在原始报错里
    await waitFor("document.querySelector('.dc-session-err-lan')?.textContent.includes('10.216.9.9')", 'LAN diagnosis reason');
    const lanView = await evaluate(() => document.querySelector('.dc-session-err-pre')?.textContent || '');
    assert.match(lanView, /Step 3 · LAN Direct Share/);
    assert.match(lanView, /Relay on this computer: 0 messages/);
    assert.match(lanView, /Last sync error: .*TimeoutError/);
    const firstView = await evaluate(() => ({
        reasonEl: Boolean(document.querySelector('.dc-session-err-reason:not(.dc-session-err-lan)')),
        detailsExists: Boolean(document.querySelector('.dc-session-err-details')),
        detailsOpen: Boolean(document.querySelector('.dc-session-err-details')?.open),
        preText: document.querySelector('.dc-session-err-pre')?.textContent || ''
    }));
    assert.equal(firstView.reasonEl, false, 'initial failure should not show retry banner yet');
    assert.equal(firstView.detailsExists, true, 'raw error details element should be present');
    assert.equal(firstView.detailsOpen, false, 'raw error details should be collapsed by default');
    assert.match(firstView.preText, /req-sync-502/);
    assert.match(firstView.preText, /LAN_HOST_OFFLINE/);

    // 2. 点击重试 -> 这次 /messages 也返回 500 -> 展示明确失败原因摘要，手动点击 <summary> 展开原始请求响应，并支持复制
    await evaluate(() => {
        window.scenario = 'http-500-retry';
        document.querySelector('[data-dc-session-retry]').click();
    });
    await waitFor("document.querySelector('.dc-session-err-reason')?.textContent.includes('SQLITE_BUSY')", 'retry reason visible');
    const retryView = await evaluate(() => {
        const details = document.querySelector('.dc-session-err-details');
        const reason = document.querySelector('.dc-session-err-reason')?.textContent || '';
        const wasOpen = details.open;
        details.querySelector('summary').click();
        const afterOpen = details.open;
        const pre = document.querySelector('.dc-session-err-pre')?.textContent || '';
        document.querySelector('[data-dc-session-copy]').click();
        return { reason, wasOpen, afterOpen, pre };
    });
    assert.match(retryView.reason, /^第 1 次重试失败：/);
    assert.match(retryView.reason, /HTTP 500/);
    assert.match(retryView.reason, /SESSION_DB_ERR/);
    assert.equal(retryView.wasOpen, false, 'details stays collapsed on retry until manually expanded');
    assert.equal(retryView.afterOpen, true, 'clicking summary manually expands details');
    assert.match(retryView.pre, /req-msg-500/);
    assert.match(retryView.pre, /SQLITE_BUSY: database is locked/);
    await waitFor('window.copiedTexts.length === 1', 'copy captured');
    const copied = await evaluate(() => window.copiedTexts[0]);
    assert.match(copied, /req-msg-500/);

    // 3. 非 JSON HTML 502 响应：安全转义（无 XSS 执行），并在二次重试原因中清晰体现
    await evaluate(() => {
        window.scenario = 'html-502';
        document.querySelector('[data-dc-session-retry]').click();
    });
    await waitFor("document.querySelector('.dc-session-err-reason')?.textContent.includes('第 2 次重试失败')", 'second retry reason');
    const htmlErrView = await evaluate(() => ({
        xssRan: Boolean(window.__xss),
        reason: document.querySelector('.dc-session-err-reason')?.textContent || '',
        pre: document.querySelector('.dc-session-err-pre')?.textContent || ''
    }));
    assert.equal(htmlErrView.xssRan, false, 'raw HTML error body must be escaped safely');
    assert.match(htmlErrView.reason, /502/);
    assert.match(htmlErrView.pre, /502 Bad Gateway/);
    assert.match(htmlErrView.pre, /req-gw-502/);

    // 4. 英文模式点击重试
    await evaluate(() => {
        window.locale = 'en-US';
        document.querySelector('[data-dc-session-retry]').click();
    });
    await waitFor("document.querySelector('.dc-session-err-reason')?.textContent.includes('Retry #3 failed')", 'en-US retry reason');
    const enSummary = await evaluate(() => document.querySelector('.dc-session-err-details summary')?.textContent || '');
    assert.equal(enSummary, 'View raw request & response error');

    // 5. 服务端恢复后点击重试 -> 成功渲染消息，清除报错卡片
    await evaluate(() => {
        window.locale = 'zh-CN';
        window.scenario = 'recover';
        document.querySelector('[data-dc-session-retry]').click();
    });
    await waitFor("document.querySelectorAll('#dcThread .dc-msg').length === 2", 'messages rendered after recovery');
    const recovered = await evaluate(() => ({
        errCard: Boolean(document.querySelector('.dc-session-err-card')),
        texts: [...document.querySelectorAll('#dcThread .dc-msg-body')].map(n => n.textContent.trim())
    }));
    assert.equal(recovered.errCard, false);
    assert.deepEqual(recovered.texts, ['恢复成功问题', '恢复成功回答']);
    assert.deepEqual(rendererErrors, []);
    console.log('shared session load error & retry UI ok');
}).catch(err => {
    console.error(err);
    app.exit(1);
}).finally(async () => {
    try { await win?.close?.(); } catch {}
    try { server?.close?.(); } catch {}
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(0);
});
