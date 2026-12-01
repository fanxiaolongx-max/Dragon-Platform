// Run: node_modules/.bin/electron tests/home-more-flyout-browser.cjs
// 验证「更多」按钮：悬停展开、悬停态再次点击不关闭、移至菜单/子菜单保持展开、从主菜单或子菜单移至无关区域自动隐藏、键盘仍可切换/Esc 关闭。
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const express = require('express');

const root = path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-more-flyout-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('home-more-flyout-browser timed out'); app.exit(1); }, 60000).unref();

let win;
let server;
const evaluate = code => win.webContents.executeJavaScript(`(() => eval(${JSON.stringify(code)}))()`, true);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = (code, label = code) => win.webContents.executeJavaScript(
    `new Promise((resolve, reject) => { let n = 0; const poll = () => { if (${code}) resolve(); else if (++n > 200) reject(new Error(${JSON.stringify(label)})); else setTimeout(poll, 20); }; poll(); })`
);

async function moveMouse(x, y) {
    win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) });
    await wait(25);
}

async function clickMouse(x, y) {
    const rx = Math.round(x);
    const ry = Math.round(y);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: rx, y: ry });
    await wait(15);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: rx, y: ry, button: 'left', clickCount: 1 });
    await wait(15);
    win.webContents.sendInputEvent({ type: 'mouseUp', x: rx, y: ry, button: 'left', clickCount: 1 });
    await wait(25);
}

app.whenReady().then(async () => {
    const web = express();
    web.use(express.json());
    web.get('/', (_, res) => {
        const html = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8')
            .replace('<head>', `<head><script>
                localStorage.setItem('tools_role', 'admin');
                localStorage.setItem('tools_user', 'fixture');
                localStorage.setItem('tools_token', 'fixture-session');
                localStorage.setItem('tools_lang', 'zh-CN');
                window.fixtureErrors = [];
                window.__testErrors = [];
                window.addEventListener('error', e => window.__testErrors.push(e.message));
            </script>`);
        res.type('html').send(html);
    });
    web.get('/api/auth/me', (_, res) => res.json({ username: 'fixture', role: 'admin', tenantId: 'default' }));
    web.get('/api/app-version', (_, res) => res.json({ version: '1.0.744' }));
    web.get('/api/custom-tools', (_, res) => res.json([
        { id: 't1', slug: 't1', name: 'Tool One', href: '/tools/t1', defaultCategory: 'custom' }
    ]));
    web.get('/api/nav-settings', (_, res) => res.json({
        categories: [{ id: 'custom', name: '我的工具', order: 0 }],
        categoryByItem: { t1: 'custom' }
    }));
    web.get('/api/friend-links', (_, res) => res.json([
        { id: 'docs', name: '文档中心', url: 'https://example.test/docs' }
    ]));
    web.get('/api/ai/models', (_, res) => res.json({ models: [] }));
    web.get('/api/ai/sessions', (_, res) => res.json({ items: [] }));
    web.use('/api', (_, res) => res.json({ items: [] }));
    web.use(express.static(path.join(root, 'frontend')));

    server = await new Promise(resolve => {
        const listener = web.listen(0, '127.0.0.1', () => resolve(listener));
    });

    win = new BrowserWindow({
        show: false,
        width: 1280,
        height: 860,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
    });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    await until(`!!window.HomeShell && !!document.querySelector('[data-v2-flyout="more"]')`, 'shell ready');
    await evaluate(`window.HomeWorkspace = window.HomeWorkspace || {}; window.HomeWorkspace.getTools = () => [{ id: 't1', title: 'Tool One', href: '/tools/t1', group: '我的工具' }]; true`);

    const moreBox = await evaluate(`(() => { const r = document.querySelector('[data-v2-flyout="more"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);

    // 1. 鼠标悬停到「更多」自动展开菜单
    await moveMouse(moreBox.x, moreBox.y);
    await until(`!!document.querySelector('.v2-flyout.is-open')`, 'hover opens More menu');

    // 2. 菜单已因悬停打开时，用户手动点击「更多」不应反手关闭（连续点击两次仍保持打开）
    await clickMouse(moreBox.x, moreBox.y);
    await wait(80);
    assert.equal(await evaluate(`!!document.querySelector('.v2-flyout.is-open')`), true, 'first click keeps hovered More menu open');
    await clickMouse(moreBox.x, moreBox.y);
    await wait(80);
    assert.equal(await evaluate(`!!document.querySelector('.v2-flyout.is-open')`), true, 'second click still keeps More menu open');

    // 3. 鼠标移动到菜单内并悬停子菜单「常用链接」，子菜单展开且两者保持打开
    const linksBox = await evaluate(`(() => { const r = document.querySelector('.v2-flyout.is-open [data-v2-do="links"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await moveMouse(linksBox.x, linksBox.y);
    await until(`!!document.querySelector('#v2LinksSubmenu.is-open')`, 'links submenu opens on hover');

    const subBox = await evaluate(`(() => { const r = document.querySelector('#v2LinksSubmenu.is-open').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(40, r.height / 2) }; })()`);
    await moveMouse(subBox.x, subBox.y);
    await wait(320);
    assert.equal(await evaluate(`!!document.querySelector('.v2-flyout.is-open') && !!document.querySelector('#v2LinksSubmenu.is-open')`), true, 'moving into submenu keeps both open');

    // 4. 从子菜单直接移动到无关区域（右侧主聊天区），主菜单与子菜单均自动隐藏
    await moveMouse(1100, 650);
    await until(`!document.querySelector('.v2-flyout.is-open') && !document.querySelector('#v2LinksSubmenu.is-open')`, 'leaving submenu to unrelated area hides both menus');

    // 5. 直接快速点击打开菜单后，鼠标移到无关位置（其他导航项），自动隐藏
    await clickMouse(moreBox.x, moreBox.y);
    await until(`!!document.querySelector('.v2-flyout.is-open')`, 'direct click opens More menu');
    const newChatBox = await evaluate(`(() => { const r = document.querySelector('[data-v2-action="newChat"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await moveMouse(newChatBox.x, newChatBox.y);
    await until(`!document.querySelector('.v2-flyout.is-open')`, 'moving to unrelated nav item hides More menu');

    // 6. 键盘操作（Enter/detail=0）仍可开关切换
    await evaluate(`document.querySelector('[data-v2-flyout="more"]').click(); true`);
    await until(`!!document.querySelector('.v2-flyout.is-open')`, 'keyboard click opens More menu');
    await evaluate(`document.querySelector('[data-v2-flyout="more"]').click(); true`);
    await until(`!document.querySelector('.v2-flyout.is-open')`, 'second keyboard click toggles More menu closed');

    assert.deepEqual(await evaluate(`window.__testErrors`), []);
    console.log('home more flyout hover/click/auto-hide UI ok');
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
