/* node_modules/.bin/electron tests/browser-pip-browser.cjs
 * 工具打开时再打开 Dragon 浏览器：浏览器铺满，工具缩成可拖动小窗，点击互换。
 * 网页端与桌面端（原生 BrowserView）都验证；只用本机测试页。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const root = path.resolve(__dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-pip-'));
app.setPath('userData', path.join(temp, 'profile'));
app.on('window-all-closed', () => {});
const watchdog = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 60000);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (fn, label) => { for (let i = 0; i < 160; i++) { if (await fn()) return; await wait(40); } throw new Error('Timeout: ' + label); };
let server, stack, host, failed = false;

app.whenReady().then(async () => {
    const web = express();
    web.use(express.json());
    web.get('/', (_req, res) => {
        const html = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace('<html ', '<html data-ui="v2" data-theme="light" ');
        res.send(html.replace('</body>', '<script>document.documentElement.classList.add("platform-home");document.body.classList.add("home-mode-chat");document.body.insertAdjacentHTML("beforeend",`<div class="v2-side-float"><button class="v2-icon-btn"></button><button class="v2-icon-btn" data-v2-float="newChat"></button></div>`);</script>' +
            ['shared/sidebar-resize', 'home/workspace-panel', 'home/browser-pip', 'home/browser-sidebar', 'shared/tool-navigation', 'home/tool-frame'].map(name => `<script src="/js/${name}.js"></script>`).join('') + '</body>'));
    });
    const frame = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800"><rect width="1280" height="800" fill="#13a"/></svg>');
    web.get('/api/agent-workspace/browser/view', (_req, res) => res.json({ available: true, tabs: [{ id: 't', title: 'Shared page', url: 'https://example.com/' }], activeId: 't', title: 'Shared page', url: 'https://example.com/', frameId: 'f', viewport: { width: 1280, height: 800 }, image: frame, downloads: [] }));
    web.get('/tools/fixture', (_req, res) => res.send('<!doctype html><title>Import tool</title><body style="margin:0;background:#fd6"><input id="value" style="margin:40px"><script>window.widths=[];addEventListener("resize",()=>widths.push(innerWidth))</script></body>'));
    web.get('/tools/second', (_req, res) => res.send('<!doctype html><title>Second tool</title><body style="background:#6df">'));
    web.get('/page', (_req, res) => res.send('<!doctype html><title>Native page</title><body style="margin:0;background:#0a7"><script>window.widths=[];addEventListener("resize",()=>widths.push(innerWidth))</script></body>'));
    web.use('/api', (_req, res) => res.json({}));
    web.use(express.static(path.join(root, 'frontend')));
    server = await new Promise(resolve => { const value = web.listen(0, '127.0.0.1', () => resolve(value)); });
    const base = 'http://127.0.0.1:' + server.address().port;
    const run = code => host.webContents.executeJavaScript(code, true).catch(error => { throw new Error(error.message + '\n' + code); });
    const shot = async name => { if (process.env.SHOT_DIR) fs.writeFileSync(path.join(process.env.SHOT_DIR, name + '.png'), (await host.webContents.capturePage()).toPNG()); };
    const open = async (desktop) => {
        host = new BrowserWindow({ show: false, width: 1500, height: 900, webPreferences: { partition: desktop ? 'pip-desktop' : 'pip-web', contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, ...(desktop ? { preload: path.join(root, 'electron-preload.js') } : {}) } });
        // 原生视图只有在窗口显示时才能截图；全透明显示，不打扰正在用电脑的人
        if (desktop) { host.setOpacity(0); host.setIgnoreMouseEvents(true); host.showInactive(); }
        await host.loadURL(base);
        await until(() => run('Boolean(window.DragonBrowserSidebar && window.HomeToolFrame)'), 'home ready');
        await run(`HomeToolFrame.open('/tools/fixture');void 0`);
        await until(() => run(`Boolean(document.querySelector('#v2ToolFrame iframe').contentDocument?.querySelector('#value'))`), 'tool ready');
        await run(`document.querySelector('#v2ToolFrame iframe').contentDocument.querySelector('#value').value='kept'`);
        assert.equal(await run(`document.querySelector('[data-frame-act=browser]').hidden`), false, 'the tool bar offers the browser');
    };
    const box = selector => run(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const docked = () => run(`(() => { const c = document.querySelector('.dc-pip-card'); return !c.hidden && !document.getAnimations().some(a => a.playState === 'running' && a.effect.target?.matches?.('.home-main,.dc-browser-panel,.dc-pip-card')); })()`);
    const kept = async message => {
        assert.equal(await run(`document.querySelector('#v2ToolFrame iframe').contentDocument.querySelector('#value').value`), 'kept', message);
        // 左侧菜单收起时会变宽一次，但绝不能变窄
        const widths = await run(`document.querySelector('#v2ToolFrame iframe').contentWindow.widths`);
        assert.ok(widths.every(width => width >= 1200), 'the tool is scaled, never squeezed: ' + widths);
    };

    // ── 网页端 ──
    await open(false);
    await run(`document.querySelector('[data-frame-act=browser]').click()`);
    await until(docked, 'web pip docked');
    let main = await box('.home-main'), panel = await box('.dc-browser-panel');
    assert.ok(panel.w >= 1490 && main.w < 430, 'browser fills the window, the tool is a small card: ' + JSON.stringify([main, panel]));
    await kept('entering keeps the tool page');
    // 左上角浮动按钮：不压标题，并与当前标题栏同一中线
    const aligned = async (title, label) => {
        const float = await box('.v2-side-float'), text = await box(title);
        assert.ok(float.x + float.w <= text.x, label + ': the buttons do not cover the title ' + JSON.stringify([float, text]));
        assert.ok(Math.abs(float.y + float.h / 2 - text.y - text.h / 2) <= 1.5, label + ': same centre line ' + JSON.stringify([float, text]));
    };
    await aligned('.dc-browser-head strong', 'browser');
    // Mac 桌面版按钮要跟窗口红绿灯对齐，标题栏随之下移
    const onMac = async (title, label) => {
        await run(`document.documentElement.classList.add('is-desktop-app','desktop-mac');void 0`);
        await aligned(title, label);
        await run(`document.documentElement.classList.remove('is-desktop-app','desktop-mac');void 0`);
    };
    await onMac('.dc-browser-head strong', 'browser on Mac');
    await shot('pip-web-browser');
    // 拖动后不触发切换，位置被记住
    const drag = (dx, dy) => run(`(() => { const c = document.querySelector('.dc-pip-card'), r = c.getBoundingClientRect(), at = (type, x, y) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: x, clientY: y })); c.setPointerCapture = () => {}; const x = r.x + 60, y = r.y + 60; at('pointerdown', x, y); at('pointermove', x + ${dx} / 2, y + ${dy} / 2); at('pointermove', x + ${dx}, y + ${dy}); at('pointerup', x + ${dx}, y + ${dy}); })()`);
    const before = await box('.dc-pip-card');
    await drag(-400, -200);
    const after = await box('.dc-pip-card');
    assert.ok(Math.abs(after.x - before.x + 400) <= 2 && Math.abs(after.y - before.y + 200) <= 2, 'card follows the pointer');
    assert.equal(await run(`document.querySelector('.home-main').classList.contains('is-pip')`), true, 'dragging does not swap');
    await drag(0, 0);
    await until(async () => await docked() && await run(`document.querySelector('.dc-browser-panel').classList.contains('is-pip')`), 'swap to the tool');
    main = await box('.home-main'); panel = await box('.dc-browser-panel');
    assert.ok(main.w >= 1490 && panel.w < 430);
    await aligned('.v2-tool-frame-title', 'tool');
    await onMac('.v2-tool-frame-title', 'tool on Mac');
    await shot('pip-web-tool');
    // 改为并排并记住，再切回画中画
    await run(`document.querySelector('.dc-pip-card [data-pip=split]').click()`);
    await until(async () => (await box('.home-main')).w > 300 && !(await run(`document.body.classList.contains('dc-pip')`)), 'split layout');
    assert.ok((await box('.home-main')).w + (await box('.dc-browser-panel')).w <= 1502, 'side by side');
    await run(`document.querySelector('[data-browser=layout]').click()`);
    await until(docked, 'pip again');
    await run(`document.querySelector('.dc-browser-panel [data-browser=close]').click()`);
    await until(async () => !(await run(`document.body.classList.contains('dc-pip')`)), 'closing the browser restores the tool');
    assert.ok((await box('.home-main')).w > 1000);
    // 对话默认与浏览器并排；手动切到画中画后，对话缩成小窗，点击可换回
    // 首页一直是对话模式时，点左上角“新建对话”也要离开工具页
    await run(`document.querySelector('[data-v2-float=newChat]').click()`);
    await until(() => run(`!document.body.classList.contains('v2-tool-open')`), 'back to the conversation');
    await run('DragonBrowserSidebar.open()'); await wait(300);
    assert.equal(await run(`document.body.classList.contains('dc-pip')`), false, 'conversations stay side by side by default');
    await run(`document.querySelector('[data-browser=layout]').click()`);
    await until(docked, 'conversation as the small card');
    assert.equal(await run(`document.querySelector('.dc-pip-card [data-pip=close]').hidden`), true, 'a conversation cannot be closed from the card');
    await shot('pip-web-chat-small');
    await run('DragonBrowserSidebar.showPage()');
    await until(async () => await docked() && await run(`document.querySelector('.dc-browser-panel').classList.contains('is-pip')`), 'conversation full size');
    await shot('pip-web-chat-full');
    await run(`document.querySelector('.dc-pip-card [data-pip=close]').click()`);
    await until(async () => !(await run(`document.body.classList.contains('dc-pip')`)), 'browser closed from the card');
    // 小窗出现后一直保留：换对话、工作区展开、技能中心、换工具都不收起，只有用户关闭或改为并排才消失
    await run(`localStorage.setItem('dragon_browser_layout_chat','split');HomeToolFrame.open('/tools/fixture');void 0`);
    await run('DragonBrowserSidebar.open()'); await until(docked, 'browser over the tool');
    const staysSmall = async label => {
        await until(async () => await docked() && await run(`document.querySelector('.dc-browser-panel').classList.contains('is-pip')`), label);
        const [page, view] = [await box('.home-main'), await box('.dc-browser-panel')];
        assert.ok(view.w > 200 && view.w < 430 && page.w > 700, label + ': ' + JSON.stringify([page, view]));
        assert.equal(await run('DragonBrowserSidebar.isOpen()'), true, label);
    };
    // 期间一帧都不能消失
    await run(`window.gone=0;new MutationObserver(()=>{if(!document.body.classList.contains('dc-pip'))gone++;}).observe(document.body,{attributes:true,attributeFilter:['class']});void 0`);
    await run(`document.querySelector('[data-v2-float=newChat]').click()`);
    await staysSmall('a new conversation keeps the small browser');
    assert.equal(await run(`document.body.classList.contains('v2-tool-open')`), false);
    await run(`DragonClawWorkspace.showExternal({ title: 'Side', open: true });void 0`);
    await staysSmall('the workspace opens beside it');
    const [chat, side] = [await box('.home-main'), await box('#dcWorkspacePanel')];
    assert.ok(side.w > 250 && Math.abs(chat.x + chat.w - side.x) <= 2 && side.x + side.w <= 1502, 'the conversation makes room for the workspace: ' + JSON.stringify([chat, side]));
    await shot('pip-web-workspace');
    // 抓取自动唤起浏览器时，不收起正在看的工作区
    await run(`dispatchEvent(new CustomEvent('dragon-claw:browser-update',{detail:{}}));void 0`); await wait(200);
    assert.equal(await run('DragonClawWorkspace.isPanelOpen()'), true, 'automatic updates leave the workspace open');
    await run(`dispatchEvent(new CustomEvent('home:hub',{detail:{open:true}}));void 0`);
    await staysSmall('the skill hub keeps it');
    await run(`dispatchEvent(new CustomEvent('home:hub',{detail:{open:false}}));HomeToolFrame.open('/tools/second');void 0`);
    await staysSmall('another tool keeps it');
    await run(`document.querySelector('.dc-pip-hit').click()`);
    await until(async () => await docked() && await run(`document.querySelector('.home-main').classList.contains('is-pip')`), 'browser in front');
    await run(`document.getElementById('homeSidebar').insertAdjacentHTML('beforeend','<button data-conversation-id="c1"></button>');document.querySelector('[data-conversation-id=c1]').click()`);
    await staysSmall('choosing a conversation brings it to the front');
    await run(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await wait(100);
    await staysSmall('Escape does not close the small browser');
    assert.equal(await run('gone'), 0, 'it never disappeared while switching');
    await run(`document.querySelector('.dc-pip-card [data-pip=close]').click()`);
    await until(async () => !(await run(`document.body.classList.contains('dc-pip')`)), 'closed by the user');
    await run(`document.querySelector('[data-v2-float=newChat]').click()`); await wait(200);
    assert.equal(await run('DragonBrowserSidebar.isOpen()'), false, 'it stays closed afterwards');
    host.setSize(600, 800); await wait(150);
    await run('DragonBrowserSidebar.open()'); await wait(200);
    assert.equal(await run(`document.body.classList.contains('dc-pip')`), false, 'narrow screens keep the drawer');
    host.destroy();

    // ── 桌面端 ──
    stack = require('../desktop-promo/promo-stack').createPromoStack({ statePath: path.join(temp, 'promo.json'), getSidebarHost: () => host, getAppBaseUrl: () => base });
    require('../desktop-browser-sidebar').registerBrowserSidebar({ ipcMain, getWindow: () => host, getBaseUrl: () => base, browser: stack });
    await open(true);
    const native = await stack.openAgentPage({ url: base + '/page', pipAware: true });
    await native.webContents.loadURL(base + '/page');
    // 缩成小窗后页面仍挂在主窗口上，只在右下角露 1 个像素，不算显示
    const views = () => host.getBrowserViews().filter(view => { const b = view.getBounds(), [w, h] = host.getContentSize(); return b.x < w - 1 && b.y < h - 1; });
    const lively = async label => { const frames = await native.webContents.executeJavaScript(`new Promise(r=>{let n=0;setTimeout(()=>r(n),500);(function f(){n++;requestAnimationFrame(f)})()})`); assert.ok(frames > 10, label + ': the page keeps rendering, got ' + frames); };
    const overlay = () => views().find(view => view.webContents.getURL().endsWith('pip-overlay.html'));
    await until(() => views().length === 2 && overlay(), 'native page and mirrored card');
    assert.equal(views().at(-1), overlay(), 'the mirrored card stays above the native page');
    await until(() => overlay().webContents.executeJavaScript(`document.querySelector('img').naturalWidth > 100`), 'card mirrors the tool');
    const mirrored = await overlay().webContents.executeJavaScript(`(() => { const i = document.querySelector('img'), c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return [...x.getImageData(c.width / 2, c.height * .8, 1, 1).data]; })()`);
    assert.ok(mirrored[0] > 230 && mirrored[2] < 150, 'the card shows the tool page: ' + mirrored);
    const nativeWidth = native.webContents.executeJavaScript('innerWidth');
    assert.ok(await nativeWidth >= 1480, 'the browser uses the whole window');
    // 批量抓取的进度浮窗在右下角：小窗盖上来时往上让，小窗移走后回到原位；刷新进度不挪动
    const panelScript = (() => {
        const vm = require('node:vm'), handler = { get: (target, key) => (key in target ? target[key] : new Proxy(function () {}, handler)), apply: () => new Proxy(function () {}, handler) };
        const context = { console, crypto: require('node:crypto').webcrypto, URL, setTimeout, clearTimeout, UIVT: key => key, location: { origin: base }, document: new Proxy({}, handler), localStorage: { getItem: () => null, setItem() {} } };
        context.window = context; vm.createContext(context);
        vm.runInContext(fs.readFileSync(path.join(root, 'frontend/js/uivf12/copy.js'), 'utf8'), context);
        return context.buildUivBatchMacro([{ name: 'one', url: base, code: 'return 1;' }], 'demo', { speed: 1 }).Commands.find(command => command.Description === 'Render UIVF12 floating progress panel.').Target;
    })();
    const renderPanel = () => native.webContents.executeJavaScript(`(function(){${panelScript}\n})();void 0`);
    const panelBox = () => native.webContents.executeJavaScript(`(() => { const r = document.getElementById('uivf12-batch-progress-panel').getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, h: r.height, vh: innerHeight }; })()`);
    const small = await native.webContents.executeJavaScript('window.__dragonPipRect');
    assert.ok(small && small.width > 200, 'the page knows where the card is: ' + JSON.stringify(small));
    const clear = r => r.bottom <= small.y - 10 || r.right <= small.x - 10;
    await renderPanel(); await wait(400);
    const avoided = await panelBox();
    assert.ok(clear(avoided) && avoided.y >= 0, 'the progress panel makes room: ' + JSON.stringify([avoided, small]));
    if (process.env.SHOT_DIR) fs.writeFileSync(path.join(process.env.SHOT_DIR, 'pip-panel.png'), (await native.webContents.capturePage()).toPNG());
    await renderPanel(); await wait(60);
    assert.ok(Math.abs((await panelBox()).y - avoided.y) <= 1, 'refreshing the progress does not move it');
    await native.webContents.executeJavaScript('window.widths=[]');
    // 从原生镜像拖动、点击
    const card = overlay().getBounds(), pointer = events => overlay().webContents.executeJavaScript(`(() => { for (const [type, dx, dy] of ${JSON.stringify(events)}) DragonPipBridge.pointer({ type, x: 60, y: 80, dx, dy }); })()`);
    await pointer([['down', 0, 0], ['move', -150, -60], ['up', -300, -120]]);
    await until(() => Math.abs(overlay().getBounds().x - card.x + 300) <= 2, 'native card follows the drag');
    await until(async () => { const r = await native.webContents.executeJavaScript('window.__dragonPipRect'), p = await panelBox(); return p.bottom <= r.y || p.right <= r.x || p.y >= r.y + r.height || p.x >= r.x + r.width; }, 'the panel keeps clear while the card moves');
    await pointer([['down', 0, 0], ['up', 0, 0]]);
    await until(async () => views().length === 0 && await docked(), 'browser shrinks into the card');
    await lively('small');
    assert.ok((await box('.home-main')).w >= 1490);
    const snapshotColor = await run(`(() => { const i = document.querySelector('.dc-pip-snapshot'), c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return [i.hidden, ...x.getImageData(50, 50, 1, 1).data]; })()`);
    assert.ok(snapshotColor[0] === false && snapshotColor[2] > 130 && snapshotColor[1] < 60, 'the small browser keeps showing the page: ' + snapshotColor);
    await native.webContents.executeJavaScript(`document.body.style.background='#d03'`);
    await until(() => run(`(() => { const i = document.querySelector('.dc-pip-snapshot'), c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(50, 50, 1, 1).data[0] > 180; })()`), 'the small browser stays live');
    await shot('pip-desktop-tool');
    await kept('swapping keeps the tool page');
    await until(async () => { const r = await panelBox(); return views().length === 0 && Math.abs(r.vh - r.bottom - 18) <= 1; }, 'the panel returns to its corner once the card is gone');
    await run(`document.querySelector('.dc-pip-hit').click()`);
    await until(() => views().length === 2, 'browser back to full size');
    await lively('full again');
    assert.deepEqual(await native.webContents.executeJavaScript('widths'), [], 'the web page is not re-laid out by swapping');
    // 浏览器开着时打开另一个工具：工具铺满，浏览器留作小窗
    await run(`HomeToolFrame.open('/tools/second');void 0`);
    await until(async () => views().length === 0 && await docked(), 'new tool in front, browser kept');
    // 离开工具去新对话：小窗留着，画面继续更新（抓取在后台照常进行）
    await run(`document.querySelector('[data-v2-float=newChat]').click()`); await wait(400);
    assert.deepEqual(await run(`[document.body.classList.contains('dc-pip'),document.body.classList.contains('v2-tool-open')]`), [true, false], 'the desktop browser stays small over a new conversation');
    await until(async () => views().length === 0 && await docked(), 'still the small card');
    await lively('small over a conversation');
    await native.webContents.executeJavaScript(`document.body.style.background='#06f'`);
    await until(() => run(`(() => { const i = document.querySelector('.dc-pip-snapshot'), c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const p = x.getImageData(50, 50, 1, 1).data; return p[2] > 200 && p[0] < 80; })()`), 'the page keeps running and showing');
    await run(`document.querySelector('.dc-pip-card [data-pip=close]').click()`);
    await until(() => run(`document.getElementById('dcBrowserPanel').hidden`), 'close from the card');
    await until(() => host.getBrowserViews().length === 0, 'nothing is left on the window after closing');
    assert.equal(BrowserWindow.getAllWindows().length <= 2, true, 'the parking window is released');
    console.log('PASS: picture in picture on web and desktop — full-size browser, live draggable card, swap both ways, split preference, no re-layout.');
}).catch(error => { console.error(error); failed = true; }).finally(async () => {
    clearTimeout(watchdog);
    stack?.destroy(); if (host && !host.isDestroyed()) host.destroy();
    server?.closeAllConnections(); server?.close();
    await wait(300);
    app.exit(failed ? 1 : 0);
});
