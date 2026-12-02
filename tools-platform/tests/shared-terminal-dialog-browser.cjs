// Run: node_modules/.bin/electron tests/shared-terminal-dialog-browser.cjs
// 验证共享终端点击「停止共享」时弹出统一美观的平台模态弹窗，不再弹出系统原生 confirm。
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const root = path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-term-dlg-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('shared-terminal-dialog-browser timed out'); app.exit(1); }, 60000).unref();

const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
let win;
let server;

app.whenReady().then(async () => {
    server = http.createServer((req, res) => {
        if (req.url === '/js/shared/app-dialog.js') {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            return res.end(read('frontend/js/shared/app-dialog.js'));
        }
        if (req.url === '/js/home/shared-terminal.js') {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            return res.end(read('frontend/js/home/shared-terminal.js'));
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<!doctype html><html><head><meta charset="utf-8"></head><body>
            <div id="termActions"></div>
            <div id="termBannerHost"></div>
            <script>
                localStorage.setItem('tools_token', 't');
                localStorage.setItem('tools_lang', 'zh-CN');
                window.__nativeConfirmCalls = 0;
                window.__closeCalls = 0;
                window.__openCalls = 0;
                window.__sharedState = false;
                window.__resolveOpen = null;
                window.confirm = () => { window.__nativeConfirmCalls++; return true; };
                window.DragonClaw = { isExternal: () => false, currentSessionId: () => 'S_TERM' };
                window.HomeSharedConversations = { isShared: sid => sid === 'S_TERM' };
                window.DragonTerminalSidebar = {
                    isOpen: () => true,
                    ext: {
                        activeId: () => 'T1',
                        actionsNode: () => document.getElementById('termActions'),
                        tab: () => ({ id: 'T1', kind: 'shell', interactiveCommand: false, exited: false }),
                        banner: (_id, node) => {
                            const host = document.getElementById('termBannerHost');
                            host.innerHTML = '';
                            if (node) host.appendChild(node);
                        },
                        markShared: () => {},
                        flash: () => {}
                    }
                };
                window.fetch = (url, opts = {}) => {
                    const u = String(url);
                    if (u.endsWith('/api/shared-terminal/session/S_TERM/owner') && (!opts.method || opts.method === 'GET')) {
                        return Promise.resolve(new Response(JSON.stringify({
                            owner: true, shared: window.__sharedState, terminalId: 'T1', viewers: [], controller: null, requests: [], focused: true
                        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                    }
                    if (u.endsWith('/api/shared-terminal/session/S_TERM/owner/open')) {
                        window.__openCalls++;
                        return new Promise(resolve => {
                            window.__resolveOpen = () => {
                                window.__sharedState = true;
                                resolve(new Response(JSON.stringify({
                                    owner: true, shared: true, terminalId: 'T1', viewers: [], controller: null, requests: [], focused: true
                                }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                            };
                        });
                    }
                    if (u.endsWith('/api/shared-terminal/session/S_TERM/owner/heartbeat')) {
                        return Promise.resolve(new Response(JSON.stringify({
                            owner: true, shared: window.__sharedState, terminalId: 'T1', viewers: [], controller: null, requests: [], focused: true
                        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                    }
                    if (u.endsWith('/api/shared-terminal/session/S_TERM/owner/close')) {
                        window.__closeCalls++;
                        window.__sharedState = false;
                        return Promise.resolve(new Response(JSON.stringify({ shared: false }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                    }
                    return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
                };
            </script>
            <script src="/js/shared/app-dialog.js"></script>
            <script src="/js/home/shared-terminal.js"></script>
        </body></html>`);
    }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));

    win = new BrowserWindow({
        show: false, width: 900, height: 640,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
    });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    const evalJs = code => win.webContents.executeJavaScript(`(() => (${code}))()`, true);
    const until = (code, label = code) => win.webContents.executeJavaScript(
        `new Promise((resolve, reject) => { let n = 0; const poll = () => { if (${code}) resolve(); else if (++n > 200) reject(new Error(${JSON.stringify(label)})); else setTimeout(poll, 20); }; poll(); })`
    );

    await until(`!!document.querySelector('.dst-share:not([hidden])')`, 'share button visible');
    const preClick = await evalJs(`({ on: document.querySelector('.dst-share').classList.contains('is-on'), busy: document.querySelector('.dst-share').classList.contains('is-busy') })`);
    assert.deepEqual(preClick, { on: false, busy: false });

    // 点击分享按钮 -> 立即进入转圈加载状态，未成功前不点亮 is-on 且拦截重复点击
    await evalJs(`(document.querySelector('.dst-share').click(), document.querySelector('.dst-share').click(), true)`);
    await until(`document.querySelector('.dst-share.is-busy')`, 'spinner active while opening');
    const busyState = await evalJs(`({
        openCalls: window.__openCalls,
        disabled: document.querySelector('.dst-share').disabled,
        ariaBusy: document.querySelector('.dst-share').getAttribute('aria-busy'),
        isOn: document.querySelector('.dst-share').classList.contains('is-on'),
        title: document.querySelector('.dst-share').title
    })`);
    assert.deepEqual(busyState, { openCalls: 1, disabled: true, ariaBusy: 'true', isOn: false, title: '正在开启共享…' });

    // 服务端返回成功后 -> 停止转圈，点亮 .is-on 并挂载共享状态栏
    await evalJs(`(window.__resolveOpen(), true)`);
    await until(`!!document.querySelector('.dst-share.is-on') && !!document.querySelector('[data-dst="stop"]')`, 'share active and stop button mounted');
    assert.equal(await evalJs(`document.querySelector('.dst-share').classList.contains('is-busy')`), false);
    assert.equal(await evalJs(`document.querySelector('.dst-share').disabled`), false);

    await evalJs(`(document.querySelector('[data-dst="stop"]').click(), true)`);
    await until(`!!document.querySelector('.app-dialog.open')`, 'modal dialog opened');

    const dlg = await evalJs(`({
        nativeCalls: window.__nativeConfirmCalls,
        title: document.querySelector('.app-dialog-title')?.textContent || '',
        message: document.querySelector('.app-dialog-message')?.textContent || '',
        tone: document.querySelector('.app-dialog')?.dataset.tone || '',
        okText: document.querySelector('[data-dialog="ok"]')?.textContent || '',
        cancelText: document.querySelector('[data-dialog="cancel"]')?.textContent || ''
    })`);
    assert.equal(dlg.nativeCalls, 0, 'must not trigger native window.confirm');
    assert.equal(dlg.title, '停止共享终端');
    assert.match(dlg.message, /立即断开连接/);
    assert.equal(dlg.tone, 'danger');
    assert.equal(dlg.okText, '停止共享');
    assert.equal(dlg.cancelText, '继续共享');

    // 点击「继续共享」不停止
    await evalJs(`(document.querySelector('.app-dialog.open [data-dialog="cancel"]').click(), true)`);
    await until(`document.querySelectorAll('.app-dialog').length === 0`, 'modal closed after cancel');
    assert.equal(await evalJs(`window.__closeCalls`), 0);

    // 再次点击「停止共享」并确认 -> 调用 /owner/close
    await evalJs(`(document.querySelector('[data-dst="stop"]').click(), true)`);
    await until(`!!document.querySelector('.app-dialog.open')`, 'modal opened second time');
    await evalJs(`(document.querySelector('.app-dialog.open [data-dialog="ok"]').click(), true)`);
    await until(`window.__closeCalls === 1`, 'owner/close called after confirm');

    console.log('shared terminal stop-share modal dialog ok');
    win.destroy();
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(0);
}).catch(err => {
    console.error(err);
    win?.destroy?.();
    server?.close?.();
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(1);
});
