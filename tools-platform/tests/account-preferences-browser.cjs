// Run: node_modules/.bin/electron tests/account-preferences-browser.cjs
// 外观、宽屏、完成时通知：重新登录、换地址后恢复；登录页切深浅色不影响账号；没传成功的改动下次补传。
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), express = require('express');
const frontend = path.join(__dirname, '../frontend');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'account-preferences-'))); app.disableHardwareAcceleration();
setTimeout(() => { console.error('timeout'); app.exit(1); }, 60000).unref();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
    const saved = { admin: {}, bob: {} }, puts = [];
    let offline = false, permission = 'granted';
    const user = req => /tools_token=t-(\w+)/.exec(req.headers.cookie || '')?.[1]; // 与真实服务端一样，页面会话靠 Cookie
    const web = express(); web.use(express.json());
    web.get('/', (_, res) => res.type('html').send(fs.readFileSync(path.join(frontend, 'index.html'), 'utf8').replace('<head>', `<head><script>
        window.Notification=class{static permission='${permission}';static async requestPermission(){return this.permission='granted'}};window.firstPaint=null;
        document.addEventListener('DOMContentLoaded',()=>{firstPaint=[document.documentElement.dataset.themeMode,document.documentElement.classList.contains('v2-wide')]});</script>`)));
    web.get('/login.html', (_, res) => res.type('html').send(fs.readFileSync(path.join(frontend, 'pages/login.html'), 'utf8').replace(/@import url\([^;]+;/g, '')));
    web.post('/api/auth/login', (req, res) => res.cookie('tools_token', 't-' + req.body.username).json({ success: true, token: 't-' + req.body.username, username: req.body.username, role: 'admin', tenantId: 'default', isSuper: true, preferences: saved[req.body.username] }));
    web.get('/api/auth/me', (req, res) => res.json({ username: user(req), role: 'admin', tenantId: 'default', isSuper: true, preferences: saved[user(req)] }));
    web.put('/api/auth/me/preferences', (req, res) => { if (offline) return res.status(503).json({}); puts.push(req.body); Object.assign(saved[user(req)], req.body); res.json({ preferences: saved[user(req)] }); });
    web.get(['/api/custom-tools', '/api/recent-nav'], (_, res) => res.json([]));
    web.use('/api', (_, res) => res.json({ items: [] }));
    web.use(express.static(frontend));
    const listen = () => new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${s.address().port}`)); });
    const [siteA, siteB] = [await listen(), await listen()];
    const win = new BrowserWindow({ show: false, width: 1440, height: 950, webPreferences: { backgroundThrottling: false } });
    const run = code => win.webContents.executeJavaScript(code, true).catch(() => undefined); // 跳转途中会中断，由 until 重试
    const until = async (check, label) => { for (let i = 0; i < 160; i++) { if (await check()) return; await wait(50); } assert.fail(`${label}: ${JSON.stringify([await state(), saved])}`); };
    const state = () => run(`[localStorage.tools_theme,localStorage.tools_home_wide,localStorage.dc_notify,document.documentElement.dataset.themeMode,document.documentElement.classList.contains('v2-wide'),window.ChatNotify?.enabled()]`);
    const ready = async () => { await until(() => run(`Boolean(window.HomeShell&&window.ChatNotify&&window.ToolsAccountPrefs&&document.readyState==='complete')`), 'home ready'); await wait(300); };
    const login = async (name, before = '') => {
        await until(async () => new URL(win.webContents.getURL()).pathname === '/login.html' && run(`Boolean(document.querySelector('input[type=password]'))&&document.readyState==='complete'`), 'login page');
        await run(before);
        await run(`(()=>{const p=document.querySelector('input[type=password]'),f=p.closest('form')||document,u=[...f.querySelectorAll('input')].find(i=>i!==p&&i.type!=='checkbox');u.value=${JSON.stringify(name)};p.value='x';for(const i of [u,p])i.dispatchEvent(new Event('input',{bubbles:true}));p.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));p.dispatchEvent(new KeyboardEvent('keypress',{key:'Enter',bubbles:true}));if(!document.querySelector('[aria-busy=true]'))(f.querySelector('button[type=submit]')||document.getElementById('loginBtn'))?.click();return true})()`);
        await until(async () => new URL(win.webContents.getURL()).pathname === '/', 'signed in'); await ready();
    };
    const choose = ['system', '1', 'on', 'system', true, true];
    try {
        await win.loadURL(siteA + '/login.html'); await login('admin');
        await run(`v2UserBtn.click();document.querySelector('.v2-account [data-v2-do=theme]').click();document.querySelector('[data-v2-theme=system]').click();document.querySelector('.v2-account [data-v2-do=wide]').click();document.querySelector('.v2-account [data-v2-do=notify]').click();true`);
        await until(() => JSON.stringify(saved.admin) === JSON.stringify({ theme: 'system', wide: '1', notify: 'on' }), 'all three saved');
        assert.deepEqual(await state(), choose);
        await until(() => run(`!localStorage.tools_account_prefs_pending`), 'nothing left to send');

        // 退出后在登录页切了深浅色：再登录仍是账号自己的设置，首屏就对，不闪默认样式
        run('doLogout();true'); await login('admin', 'toggleLoginTheme();true');
        assert.deepEqual(await state(), choose);
        assert.deepEqual(await run('firstPaint'), ['system', true], 'correct from the first paint');

        // 换个地址：全新的浏览器存储
        await win.loadURL(siteB + '/login.html'); await login('admin');
        assert.deepEqual(await state(), choose, 'another address restores them');

        // 另一台设备改过：打开页面时更新界面
        Object.assign(saved.admin, { theme: 'dark', wide: '0', notify: 'off' });
        await win.loadURL(siteB); await ready();
        await until(async () => JSON.stringify(await state()) === JSON.stringify(['dark', '0', 'off', 'dark', false, false]), 'changes from another device');
        assert.equal(await run(`v2UserBtn.click();document.querySelector('.v2-account [data-v2-do=wide]').getAttribute('aria-checked')`), 'false');

        // 保存时断网：不丢，下次打开补传，也不被服务端旧值盖掉
        offline = true;
        await run(`HomeShell.setTheme('light');true`); await wait(200);
        offline = false;
        await win.loadURL(siteB); await ready();
        await until(() => saved.admin.theme === 'light', 'resent');
        assert.equal((await state())[3], 'light');

        // 影院页等页面只留下 pending，由平台页面补传
        await run(`localStorage.setItem('tools_account_prefs_pending','{"theme":"dark"}');localStorage.setItem('tools_theme','dark');true`);
        await win.loadURL(siteB); await ready();
        await until(() => saved.admin.theme === 'dark', 'cinema change saved');

        // 账号里开着通知但这个浏览器没授权：开关显示未开，长回复时会问；选不用不影响账号
        saved.admin.notify = 'on'; permission = 'default';
        await win.loadURL(siteB); await ready();
        assert.equal((await state())[5], false);
        await run(`const real=setTimeout;window.setTimeout=(f,ms,...a)=>real(f,ms===15000?20:ms,...a);ChatNotify.replyStarted();true`);
        await until(() => run(`Boolean(document.getElementById('dcNotifyAsk'))`), 'asks for permission here');
        await run(`document.querySelector('#dcNotifyAsk button:not([data-on])').click();true`); await wait(150);
        assert.equal(saved.admin.notify, 'on', 'declining here leaves other devices alone');

        // 换成另一个账号：不带走上一个账号的宽屏和通知
        permission = 'granted'; saved.admin.wide = '1';
        run('doLogout();true'); await login('bob');
        assert.deepEqual(await run(`[localStorage.getItem('tools_home_wide'),localStorage.getItem('dc_notify')]`), [null, null], 'bob starts clean');
        assert.equal(saved.bob.wide, undefined); assert.equal(saved.bob.notify, undefined);
        assert.ok(puts.length < 12, 'no repeated uploads: ' + puts.length);
        console.log('PASS: account preferences survive sign-out, address changes and failed saves.');
        app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
});
