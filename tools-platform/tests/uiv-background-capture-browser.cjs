/* node_modules/.bin/electron tests/uiv-background-capture-browser.cjs
 * 普通浏览器发起批脚本：客户端窗口不弹出，网页右下角看到真实进度与预览；
 * 点预览才显示客户端浏览器；抓完由网页打开导入页。只用本机测试页。 */
const { app, BrowserWindow, dialog } = require('electron');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'uiv-background-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_DESKTOP_RUNTIME = '1';
app.setPath('userData', path.join(temp, 'profile'));
app.on('window-all-closed', () => {});
const watchdog = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 60000);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (fn, label) => { for (let i = 0; i < 300; i++) { const value = await fn(); if (value) return value; await wait(50); } throw new Error('Timeout: ' + label); };
let server, siteServer, stack, web, failed = false;

app.whenReady().then(async () => {
    dialog.showMessageBox = async () => { throw new Error('no desktop dialog for a background run'); };
    const frontend = path.join(__dirname, '../frontend');
    const service = express();
    service.use(express.json({ limit: '20mb' }));
    service.use((req, res, next) => { res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type' }); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); });
    service.use((req, _res, next) => { req.user = { username: 'fixture', role: 'user' }; next(); });
    const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><link rel="stylesheet" href="/css/shared.css"><link rel="stylesheet" href="/css/uivf12.css"></head><body id="uiv-page" class="uiv-light-theme">
        <script>window.UIVT=key=>key;window.showToast=()=>{};window.AppDialog={alert(){}};</script>
        <script src="/js/shared/api.js"></script><script src="/js/uivf12/capture-monitor.js"></script><script src="/copy-fixture.js"></script></body></html>`;
    service.get('/', (_req, res) => res.send(page));
    service.get('/copy-fixture.js', (_req, res) => {
        const source = fs.readFileSync(path.join(frontend, 'js/uivf12/copy.js'), 'utf8');
        res.type('js').send(source.slice(0, source.lastIndexOf("document.addEventListener('DOMContentLoaded'")) + ';window.launchFixture=openLocalUivRunner;');
    });
    const capture = express();
    capture.get('/', (_req, res) => res.send('<!doctype html><title>Capture site</title><body style="background:#0a7;color:#fff;font:40px sans-serif"><h1>Capture site</h1></body>'));
    service.get('/sla', (_req, res) => res.send('<!doctype html><title>Import page</title>import'));
    service.use('/api/uiv', require('../backend/routes/uiv'));
    service.use('/api/platform-promotions', require('../backend/routes/platform-promotions'));
    service.use('/api/uiv-auto-import', require('../backend/routes/uiv-auto-import'));
    service.use(express.static(frontend));
    server = await new Promise(resolve => { const value = service.listen(0, '127.0.0.1', () => resolve(value)); });
    siteServer = await new Promise(resolve => { const value = capture.listen(0, '127.0.0.1', () => resolve(value)); });
    const siteOrigin = 'http://127.0.0.1:' + siteServer.address().port + '/';
    const origin = 'http://127.0.0.1:' + server.address().port;
    stack = require('../desktop-promo/promo-stack').createPromoStack({ statePath: path.join(temp, 'state.json'), getAppBaseUrl: () => origin });
    require('../backend/models/platform-promotions-desktop').configureDesktopPromotions(stack);

    web = new BrowserWindow({ show: false, width: 1100, height: 760, webPreferences: { contextIsolation: true, nodeIntegration: false, partition: 'web' } });
    web.webContents.setUserAgent('Mozilla/5.0 Chrome/140 Safari/537.36');
    const run = code => web.webContents.executeJavaScript(code, true);
    const visible = () => BrowserWindow.getAllWindows().filter(window => window !== web && window.isVisible()).length;
    const shot = async name => { if (process.env.SHOT_DIR) fs.writeFileSync(path.join(process.env.SHOT_DIR, name + '.png'), (await web.webContents.capturePage()).toPNG()); };
    await web.loadURL(origin);

    const launch = (gate, body) => run(`(async () => {
        const session = '${'a'.repeat(31)}${gate}', token = '${'b'.repeat(32)}';
        const code = ${JSON.stringify(body)};
        const macro = UIVCopy.buildUivBatchMacro([1, 2].map(i => ({ id: String(i), name: '脚本 ' + i, url: '${siteOrigin}', code })), 'Fixture', { speed: 4, autoImportSessionId: session, autoImportToken: token });
        for (const c of macro.Commands) {
            if (/^uivLoginOk_site_/.test(c.Value)) c.Target = 'return JSON.stringify({ok: window.__signedIn === true});';
            if (c.Command === 'pause') c.Target = String(Math.min(400, Number(c.Target)));
        }
        return launchFixture(macro, { autoImport: { sessionId: session, token } });
    })()`);
    const text = selector => run(`document.querySelector('.uiv-monitor ${selector}')?.textContent`);
    const sites = () => require('electron').webContents.getAllWebContents().filter(item => !item.isDestroyed() && item.getURL() === siteOrigin);
    const site = () => require('electron').webContents.getAllWebContents().find(item => !item.isDestroyed() && item.getURL() === siteOrigin);

    assert.equal(await launch('1', `await new Promise(r=>setTimeout(r,1500)); const rows=[{task_id:"1"}]; await fetch("${origin}/api/uiv-auto-import/${'a'.repeat(31)}1/datasets?token=${'b'.repeat(32)}",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:"x"+Math.random()+".csv",rows})}); const bag=JSON.parse(window.name||"{}"); bag.uivf12AutoImportDatasets=["x.csv"]; window.name=JSON.stringify(bag); return "ok";`), 'desktop-native');
    await until(async () => await run(`document.querySelector('.uiv-monitor')?.dataset.state`) === 'login', 'login state');
    assert.equal(visible(), 0, 'nothing pops up on the desktop, even while sign-in is needed');
    await until(() => run(`(() => { const i = document.querySelector('.uiv-monitor img'); return i && !i.hidden && i.naturalWidth > 100; })()`), 'preview image');
    await shot('monitor-login');
    // 预览确实是抓取页的画面（绿色背景）
    const pixel = await run(`(() => { const i = document.querySelector('.uiv-monitor img'), c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return [...x.getImageData(5, c.height - 5, 1, 1).data]; })()`);
    assert.ok(pixel[1] > pixel[0] + 60, 'preview shows the captured page: ' + pixel);
    assert.equal(await site().executeJavaScript('document.visibilityState'), 'visible', 'the hidden page is not throttled');

    await run(`document.querySelector('.uiv-monitor [data-act="reveal"]').click()`);
    await until(() => visible() === 1, 'client browser shown on click');
    await site().executeJavaScript('window.__signedIn = true');
    await until(async () => /1 \/ 2/.test(await text('strong')), 'measured progress');
    assert.match(await text('.uiv-monitor-status'), /脚本 2/);
    await shot('monitor-running');
    // 刷新网页后接着看同一次抓取
    await web.loadURL(origin);
    await until(() => run(`Boolean(document.querySelector('.uiv-monitor:not([hidden])'))`), 'resume after refresh');
    await until(() => run(`Boolean(document.querySelector('.uiv-monitor [data-act="import"]:not([hidden])'))`), 'import offered').catch(async error => { console.error(await run(`document.querySelector('.uiv-monitor')?.innerText + JSON.stringify(localStorage)`), site()?.getURL(), require('electron').webContents.getAllWebContents().filter(w => !w.isDestroyed()).map(w => w.getURL().slice(0, 160))); throw error; });
    await shot('monitor-done');
    await until(() => web.webContents.getURL().includes('uivImportSession='), 'web page opens the import itself');
    assert.match(web.webContents.getURL(), new RegExp('uivImportSession=' + 'a'.repeat(31) + '1'));

    // 停止 + 未知编号
    await web.loadURL(origin);
    await launch('2', 'await new Promise(r=>setTimeout(r,600)); return "ok";');
    await until(async () => await run(`document.querySelector('.uiv-monitor')?.dataset.state`) === 'login', 'second run');
    await run(`document.querySelector('.uiv-monitor [data-act="stop"]').click()`);
    await until(async () => await run(`document.querySelector('.uiv-monitor')?.dataset.state`) === 'stopped', 'stopped');
    assert.equal((await fetch(`${origin}/api/platform-promotions/desktop/uiv-runs/${'0'.repeat(32)}`)).status, 404);
    assert.equal(sites().length, 2);
    web.setSize(390, 700); await wait(700);
    assert.equal(await run('document.querySelector(".uiv-monitor").getBoundingClientRect().left >= 0 && document.documentElement.scrollWidth <= innerWidth'), true);
    await run(`document.querySelector('.uiv-monitor [data-act="hide"]').click()`);
    // 第一次抓取的页面用户点开过，按约定保留；只收掉第二次的隐藏页面
    await until(() => sites().length === 1, 'dismissing a finished run closes its hidden page');
    console.log('PASS: background capture stays hidden, previews live, reveals on click, resumes after refresh, and imports in the web page.');
}).catch(error => { console.error(error); failed = true; }).finally(async () => {
    clearTimeout(watchdog);
    stack?.destroy(); if (web && !web.isDestroyed()) web.destroy();
    for (const item of [server, siteServer]) { item?.closeAllConnections(); item?.close(); }
    await wait(300);
    app.exit(failed ? 1 : 0);
});
