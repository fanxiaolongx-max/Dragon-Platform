// Run: node_modules/.bin/electron tests/chat-history-confirm-dialog-browser.cjs
// 验证聊天记录中心开启「我的微信」、清空测试数据、删除排除规则均弹出符合主题的美观弹窗，不触发浏览器原生 confirm/alert/prompt。
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const root = path.join(__dirname, '..');
const toolDir = path.join(root, 'backend/builtin-tools/chat-history-center');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-confirm-dlg-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('chat-history-confirm-dialog-browser timed out'); app.exit(1); }, 60000).unref();

const read = abs => fs.readFileSync(abs, 'utf8');
let win;
let server;

app.whenReady().then(async () => {
    const apiCalls = { enableWechat: 0, clearTestData: 0, deleteRule: 0 };
    let wechatEnabled = false;

    server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        const pathname = url.pathname;
        const toolTheme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light';

        if (pathname === '/' || pathname === '/index.html') {
            let html = read(path.join(toolDir, 'index.html'));
            const spyScript = `<script>
                window.__nativeDialogCalls = 0;
                window.confirm = () => { window.__nativeDialogCalls++; return false; };
                window.alert = () => { window.__nativeDialogCalls++; };
                window.prompt = () => { window.__nativeDialogCalls++; return null; };
            </script>`;
            html = html.replace('<head>', `<head><script src="/js/shared/platform-theme.js" data-tool-theme="${toolTheme}"></script>${spyScript}`);
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(html);
        }
        if (pathname === '/chat-viewer.css') {
            res.setHeader('Content-Type', 'text/css; charset=utf-8');
            return res.end(read(path.join(toolDir, 'chat-viewer.css')));
        }
        if (pathname === '/chat-viewer.js') {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            return res.end(read(path.join(toolDir, 'chat-viewer.js')));
        }
        if (pathname === '/chat-test-data.js') {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            return res.end(read(path.join(toolDir, 'chat-test-data.js')));
        }
        if (pathname === '/js/shared/platform-theme.js') {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            return res.end(read(path.join(root, 'frontend/js/shared/platform-theme.js')));
        }
        if (pathname === '/js/shared/api.js') {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            return res.end(`window.API = {
                async get(p) { const r = await fetch(p); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); },
                async post(p, b) { const r = await fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); },
                async put(p, b) { const r = await fetch(p, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); },
                async delete(p) { const r = await fetch(p, { method: 'DELETE' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
            };`);
        }
        if (pathname === '/js/shared/xlsx.full.min.js') {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            return res.end('window.XLSX = {};');
        }

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (pathname === '/api/auth/me') return res.end(JSON.stringify({ username: 'admin', role: 'admin' }));
        if (pathname === '/api/chat-history/wechat/status') {
            return res.end(JSON.stringify({ canManage: true, available: true, enabled: wechatEnabled, running: false, messages: 0 }));
        }
        if (pathname === '/api/chat-history/wechat/enable' && req.method === 'POST') {
            apiCalls.enableWechat += 1;
            wechatEnabled = true;
            return res.end(JSON.stringify({ ok: true }));
        }
        if (pathname === '/api/chat-history/status') {
            return res.end(JSON.stringify({ ready: true }));
        }
        if (pathname === '/api/chat-history/settings') {
            return res.end(JSON.stringify({ mySenderId: 'f84300033' }));
        }
        if (pathname === '/api/chat-history/conversations') {
            return res.end(JSON.stringify({ items: [], total: 0 }));
        }
        if (pathname === '/api/chat-history/sources') {
            return res.end(JSON.stringify({ items: [], total: 0, totalPages: 1 }));
        }
        if (pathname === '/api/chat-history/sources/clear-test-data' && req.method === 'POST') {
            apiCalls.clearTestData += 1;
            return res.end(JSON.stringify({ deletedCount: 2 }));
        }
        if (pathname === '/api/chat-history/parser-rules' && req.method === 'GET') {
            return res.end(JSON.stringify({
                items: [{ id: 7, name: '网管设备标记', match_type: 'contains', pattern: 'MENAME:', enabled: 1 }]
            }));
        }
        if (pathname === '/api/chat-history/parser-rules/7' && req.method === 'DELETE') {
            apiCalls.deleteRule += 1;
            return res.end(JSON.stringify({ ok: true }));
        }
        return res.end(JSON.stringify({}));
    }).listen(0, '127.0.0.1');

    await new Promise(resolve => server.once('listening', resolve));
    const port = server.address().port;

    win = new BrowserWindow({
        show: false,
        width: 1120,
        height: 760,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
    });
    await win.loadURL(`http://127.0.0.1:${port}/`);
    const evalJs = code => win.webContents.executeJavaScript(`(() => (${code}))()`, true);
    const until = (code, label = code) => win.webContents.executeJavaScript(
        `new Promise((resolve, reject) => { let n = 0; const poll = () => { if (${code}) resolve(); else if (++n > 200) reject(new Error(${JSON.stringify(label)})); else setTimeout(poll, 20); }; poll(); })`
    );

    await until(`!document.querySelector('#datasetSwitch').hidden`, 'dataset switch visible');

    // 1. 点击「🔒 我的微信」-> 打开美观的微信主题弹窗
    await evalJs(`(document.querySelector('[data-dataset="wechat"]').click(), true)`);
    await until(`document.getElementById('appConfirmDialog')?.open === true`, 'wechat confirm dialog opened');

    const wechatDlg = await evalJs(`({
        nativeCalls: window.__nativeDialogCalls,
        tone: document.getElementById('appConfirmDialog').dataset.tone,
        title: document.getElementById('appConfirmTitle').textContent,
        badge: document.getElementById('appConfirmBadge').textContent,
        lead: document.getElementById('appConfirmLead').textContent,
        pointCount: document.querySelectorAll('#appConfirmPoints .app-confirm-point').length,
        okText: document.getElementById('okAppConfirmBtn').textContent,
        cancelText: document.getElementById('cancelAppConfirmBtn').textContent,
        okBg: getComputedStyle(document.getElementById('okAppConfirmBtn')).backgroundImage
    })`);
    assert.equal(wechatDlg.nativeCalls, 0);
    assert.equal(wechatDlg.tone, 'wechat');
    assert.equal(wechatDlg.title, '开启「我的微信」');
    assert.equal(wechatDlg.badge, '私有库 · 仅本人可见');
    assert.equal(wechatDlg.pointCount, 3);
    assert.equal(wechatDlg.okText, '立即开启');
    assert.equal(wechatDlg.cancelText, '取消');
    assert.match(wechatDlg.okBg, /linear-gradient/);

    const shotDir = process.env.CAPTURE_SCREENSHOT_DIR;
    if (shotDir) {
        fs.mkdirSync(shotDir, { recursive: true });
        await new Promise(r => setTimeout(r, 220));
        const imgLight = await win.webContents.capturePage();
        fs.writeFileSync(path.join(shotDir, 'wechat-confirm-light.png'), imgLight.toPNG());
    }

    // Escape 关闭不应触发开启接口
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await until(`!document.getElementById('appConfirmDialog').open`, 'closed on Escape');
    assert.equal(apiCalls.enableWechat, 0);

    // 取消按钮关闭不应触发开启接口
    await evalJs(`(document.querySelector('[data-dataset="wechat"]').click(), true)`);
    await until(`document.getElementById('appConfirmDialog').open`, 'reopened for cancel');
    await evalJs(`(document.getElementById('cancelAppConfirmBtn').click(), true)`);
    await until(`!document.getElementById('appConfirmDialog').open`, 'closed on cancel');
    assert.equal(apiCalls.enableWechat, 0);

    // 点击遮罩关闭不应触发开启接口
    await evalJs(`(document.querySelector('[data-dataset="wechat"]').click(), true)`);
    await until(`document.getElementById('appConfirmDialog').open`, 'reopened for backdrop');
    await evalJs(`(() => {
        const d = document.getElementById('appConfirmDialog');
        d.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        d.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return true;
    })()`);
    await until(`!document.getElementById('appConfirmDialog').open`, 'closed on backdrop click');
    assert.equal(apiCalls.enableWechat, 0);

    // 2. 切到「数据管理」测试清空测试数据弹窗 & 删除排除规则弹窗
    await evalJs(`(document.querySelector('.top-tab[data-view="manage"]').click(), true)`);
    await until(`document.querySelectorAll('#parserRuleList .rule-item').length === 1`, 'parser rule rendered');

    await evalJs(`(document.getElementById('clearTestDataBtn').click(), true)`);
    await until(`document.getElementById('appConfirmDialog').open`, 'clearTestData dialog opened');
    const clearDlg = await evalJs(`({
        tone: document.getElementById('appConfirmDialog').dataset.tone,
        title: document.getElementById('appConfirmTitle').textContent,
        pointCount: document.querySelectorAll('#appConfirmPoints .app-confirm-point').length,
        okClass: document.getElementById('okAppConfirmBtn').className,
        focusedId: document.activeElement?.id
    })`);
    assert.equal(clearDlg.tone, 'danger');
    assert.equal(clearDlg.title, '清空测试聊天数据');
    assert.equal(clearDlg.pointCount, 3);
    assert.match(clearDlg.okClass, /btn-danger/);
    assert.equal(clearDlg.focusedId, 'cancelAppConfirmBtn', 'danger dialog defaults focus to cancel');

    await evalJs(`(document.getElementById('okAppConfirmBtn').click(), true)`);
    await until(`!document.getElementById('appConfirmDialog').open && document.getElementById('toast').textContent.includes('已成功清空')`, 'clearTestData dialog closed and toast shown');
    assert.equal(apiCalls.clearTestData, 1);

    // 删除排除规则弹窗：带预览卡片
    await evalJs(`(document.querySelector('#parserRuleList .danger-btn').click(), true)`);
    await until(`document.getElementById('appConfirmDialog').open`, 'delete rule dialog opened');
    const ruleDlg = await evalJs(`({
        tone: document.getElementById('appConfirmDialog').dataset.tone,
        title: document.getElementById('appConfirmTitle').textContent,
        previewHidden: document.getElementById('appConfirmPreview').hidden,
        previewTag: document.getElementById('appConfirmPreviewTag').textContent,
        previewTitle: document.getElementById('appConfirmPreviewTitle').textContent,
        previewCode: document.querySelector('#appConfirmPreviewMeta code')?.textContent || '',
        note: document.getElementById('appConfirmNote').textContent
    })`);
    assert.equal(ruleDlg.tone, 'danger');
    assert.equal(ruleDlg.title, '确认删除排除规则');
    assert.equal(ruleDlg.previewHidden, false);
    assert.equal(ruleDlg.previewTag, '包含');
    assert.equal(ruleDlg.previewTitle, '网管设备标记');
    assert.equal(ruleDlg.previewCode, 'MENAME:');
    assert.match(ruleDlg.note, /重新选择原聊天目录/);

    await evalJs(`(document.getElementById('okAppConfirmBtn').click(), true)`);
    await until(`!document.getElementById('appConfirmDialog').open && document.getElementById('toast').textContent.includes('规则已删除')`, 'delete rule dialog closed and toast shown');
    assert.equal(apiCalls.deleteRule, 1);

    // 3. 验证深色模式样式与最终确认开启「我的微信」
    await win.loadURL(`http://127.0.0.1:${port}/?theme=dark`);
    await until(`!document.querySelector('#datasetSwitch').hidden`, 'dark mode dataset switch visible');
    await evalJs(`(document.querySelector('[data-dataset="wechat"]').click(), true)`);
    await until(`document.getElementById('appConfirmDialog').open`, 'dark mode wechat dialog opened');
    const darkDlg = await evalJs(`({
        dlgBg: getComputedStyle(document.getElementById('appConfirmDialog')).backgroundColor,
        okBg: getComputedStyle(document.getElementById('okAppConfirmBtn')).backgroundImage
    })`);
    assert.equal(darkDlg.dlgBg, 'rgb(24, 33, 40)');
    assert.match(darkDlg.okBg, /linear-gradient/);

    if (shotDir) {
        await new Promise(r => setTimeout(r, 220));
        const imgDark = await win.webContents.capturePage();
        fs.writeFileSync(path.join(shotDir, 'wechat-confirm-dark.png'), imgDark.toPNG());
    }

    const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    await evalJs(`(document.getElementById('okAppConfirmBtn').click(), true)`);
    await reloaded;
    await until(`!document.querySelector('#datasetSwitch').hidden`, 'reloaded after enable');
    assert.equal(apiCalls.enableWechat, 1);
    assert.equal(await evalJs(`window.localStorage.getItem('chat_history_dataset')`), 'wechat');
    assert.equal(await evalJs(`document.querySelector('[data-dataset="wechat"]').classList.contains('active')`), true);
    assert.equal(await evalJs(`window.__nativeDialogCalls`), 0, 'never invoked native browser alert/confirm/prompt');

    console.log('chat-history-center themed confirm dialogs ok');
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
