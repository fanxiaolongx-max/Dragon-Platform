// Run: node_modules/.bin/electron tests/device-desk-browser.cjs [截图.png]
// 硬件设备页里的卡片主界面：真实的 device-settings.js、device-desk.js 和真实的接口，应用是临时发布的。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const root = path.join(__dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-desk-ui-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('Device desk UI timed out'); app.exit(1); }, 60000).unref();
const express = require('../backend/node_modules/express');
const store = require('../backend/models/device-apps');
const { createLibraryRouter } = require('../backend/routes/device-library');

app.whenReady().then(async () => {
    const source = path.join(temp, 'apps'), apps = Array.from({ length: 20 }, (_, i) => [`app${i}`, `应用${i}`]), hash = data => crypto.createHash('sha256').update(data).digest('hex');
    fs.mkdirSync(source);
    const catalog = Buffer.alloc(8 + apps.length * 864, 0);
    catalog.writeUInt32LE(0x54414344, 0); catalog.writeUInt16LE(1, 4); catalog.writeUInt16LE(apps.length, 6);
    apps.forEach(([id, name], i) => {
        const at = 8 + i * 864, code = Buffer.alloc(16, i + 1);
        catalog.write(id, at); catalog.write(name, at + 12); Buffer.from(hash(code), 'hex').copy(catalog, at + 36); catalog.writeUInt32LE(16, at + 68);
        catalog.fill(0x40 + i * 8, at + 76, at + 79); catalog.fill(255, at + 80 + 28 * 8, at + 80 + 28 * 20);
        fs.writeFileSync(path.join(source, hash(code)), code);
    });
    fs.writeFileSync(path.join(source, 'catalog.bin'), catalog);
    await store.publish(source);
    const web = express();
    let role = 'admin';
    web.use('/api/device-library', express.json(), (req, _res, next) => { req.user = { username: 'ann', role }; next(); }, createLibraryRouter());
    web.get('/api/device-keys', (_req, res) => res.json({ devices: [{ id: 'd1', name: 'Dragon', kind: 'passport', lastUsedAt: Date.now() }] }));
    web.get(['/api/voice-people', '/api/device-recordings'], (_req, res) => res.json({ available: true, people: [], recordings: [] }));
    web.get('/', (_req, res) => res.send('<meta name="viewport" content="width=device-width"><style>*{margin:0;padding:0;box-sizing:border-box}</style><body style="font-family:system-ui;padding:12px;background:#fff"><div id="content"></div>'));
    web.use(express.static(path.join(root, 'frontend')));
    const server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const win = new BrowserWindow({ show: false, width: 760, height: 1500, webPreferences: { offscreen: true } });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    const js = code => win.webContents.executeJavaScript(code);
    const until = async (code, what) => { for (let i = 0; i < 400; i++) { if (await js(`Boolean(${code})`)) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`${what}: ${await js('document.body.innerText')}`); };
    const open = () => js(`window.loadNavLazyScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = () => ok(); s.onerror = () => no(new Error(src)); document.head.appendChild(s); }); loadNavLazyScript('/js/shared/device-settings.js').then(() => ToolsDeviceSettings.render(document.getElementById('content'))).then(() => true)`);
    const shot = async file => fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());

    const ids = () => js('[...document.querySelectorAll(".desk-page [data-desk-app]")].map(item => item.dataset.deskApp)');
    const pick = id => js(`document.querySelector('[data-desk-app="${id}"]').click()`);
    const act = async action => { await js(`document.querySelector('[data-desk="${action}"]').click()`); await until('![...document.querySelectorAll("[data-desk]")].every(item => item.disabled)', `${action} saved`); };

    await open();
    await until('document.querySelector("[data-desk-app]")', 'apps shown');
    assert.equal((await ids()).length, 32);
    assert.equal(await js('document.querySelectorAll(".desk-page").length'), 3);
    assert.equal(await js('document.querySelector("[data-desk=reset]")'), null);
    await pick('app3');
    await act('first');
    assert.deepEqual((await ids()).slice(0, 2), ['app3', 'tv']);
    await act('right');
    assert.deepEqual((await ids()).slice(0, 3), ['tv', 'app3', 'quick']);
    assert.equal(await js('document.activeElement.dataset.desk'), 'right', 'focus stays on the button');
    await act('hide');
    await until('/已隐藏「应用3」/.test(document.body.innerText)', 'hidden');
    await pick('web');
    await act('hide');
    assert.equal((await ids()).length, 30);
    await pick('settings');
    assert.equal(await js('document.querySelector("[data-desk=hide]")'), null, 'settings cannot be hidden');
    // 拖：把「电视」放到「信息屏」的位置，途中其余图标让位，松手才保存
    await js('document.querySelector("[data-device-desk]").scrollIntoView()');
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const spot = id => js(`(() => { const box = document.querySelector('[data-desk-app="${id}"]').getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + 21) }; })()`);
    const mouse = (type, at) => win.webContents.sendInputEvent({ type, ...at, button: 'left', clickCount: 1, ...(type === 'mouseMove' ? { modifiers: ['leftButtonDown'] } : {}) });
    const drag = async (from, to) => { mouse('mouseDown', from); for (let i = 1; i <= 8; i++) { mouse('mouseMove', { x: Math.round(from.x + (to.x - from.x) * i / 8), y: Math.round(from.y + (to.y - from.y) * i / 8) }); await pause(16); } await pause(350); };
    const settled = () => until('!document.querySelector(".is-sorting") && !document.querySelector("[data-desk-often]").disabled', 'drag saved');
    await pause(400);   // 等上一步的滑动停稳
    const [tvAt, infoAt] = [await spot('tv'), await spot('info')], order = await ids();
    await drag(tvAt, infoAt);
    assert.deepEqual([await spot('quick'), await ids()], [tvAt, order], 'others slide over before anything is saved');
    if (process.argv[2]) await shot(process.argv[2].replace('.png', '-drag.png'));
    mouse('mouseUp', infoAt);
    await settled();
    assert.deepEqual((await ids()).slice(0, 4), ['quick', 'watch', 'info', 'tv']);
    assert.equal(await js('document.querySelector("[data-desk-app][aria-pressed=true]").dataset.deskApp'), 'settings', 'a drag is not a click');
    // Esc 和拖到外面都回到原位；跨页也能拖
    const placed = await ids();
    await drag(await spot('quick'), await spot('tv'));
    await js('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
    mouse('mouseUp', infoAt);
    await settled();
    assert.deepEqual(await ids(), placed);
    const across = await spot(placed[14]);
    await drag(await spot('quick'), across);
    mouse('mouseUp', across);
    await settled();
    assert.deepEqual(await ids(), [...placed.slice(1, 15), 'quick', ...placed.slice(15)]);
    await drag(across, await spot(placed[1]));
    mouse('mouseUp', await spot('tv'));
    await settled();
    await pick('app3');
    if (process.argv[2]) { await js('document.querySelector("[data-device-desk]").scrollIntoView()'); await new Promise(resolve => setTimeout(resolve, 200)); await shot(process.argv[2]); }
    await act('show');
    assert.equal((await ids()).at(-1), 'app3');
    win.setContentSize(375, 1500);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), 'fits a phone');
    if (process.argv[2]) { await pick('tv'); await js('document.querySelector("[data-device-desk]").scrollIntoView()'); await new Promise(resolve => setTimeout(resolve, 200)); await shot(process.argv[2].replace('.png', '-phone.png')); }
    // 手机：长按再拖；没按够时间就滑动算滚动
    await js('document.querySelector("[data-device-desk]").scrollIntoView()');
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true });
    const touch = (type, at) => win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
    const swipe = async hold => { const all = await ids(), a = await spot(all[0]), b = await spot(all[6]); await touch('touchStart', a); await pause(hold); for (let i = 1; i <= 6; i++) { await touch('touchMove', { x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6 }); await pause(16); } await pause(300); await touch('touchEnd'); await pause(300); await settled(); return all; };
    let was = await swipe(30);
    assert.deepEqual(await ids(), was, 'a quick swipe only scrolls');
    await js('document.querySelector("[data-device-desk]").scrollIntoView()');
    was = await swipe(450);
    assert.deepEqual((await ids()).slice(0, 7), [...was.slice(1, 7), was[0]]);
    win.webContents.debugger.detach();
    const saved = await ids();
    role = 'user';
    await win.reload();
    await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    await open();
    await until('document.querySelector("[data-desk-app]")', 'shown to others');
    assert.deepEqual(await ids(), saved);
    assert.equal(await js('document.querySelectorAll("[data-desk], [data-desk-app]:not(:disabled)").length'), 0);
    role = 'admin';
    await win.reload();
    await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    await open();
    await until('document.querySelector("[data-desk=reset]")', 'can be restored');
    await act('reset');
    await js('document.querySelector("[data-desk=reset]").click()');
    await until('/恢复好了/.test(document.body.innerText)', 'restored');
    assert.deepEqual((await ids()).slice(0, 2), ['tv', 'quick']);
    assert.equal((await ids()).length, 32);
    // 常用的自动靠前
    const { dayOf } = require('../backend/models/device-desk-habits'), today = dayOf(Date.now()), days = [today - 3, today - 2, today - 1];
    fs.writeFileSync(path.join(process.env.TOOLS_DATA_DIR, 'device-desk-habits.json'), JSON.stringify({ ann: { days: { app5: days, timer: days }, top: [], day: 0 } }));
    await win.reload();
    await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    await open();
    await until('document.querySelectorAll(".is-top").length === 2', 'favourites in front');
    assert.deepEqual((await ids()).slice(0, 3), ['app5', 'timer', 'tv']);
    await pick('app5');
    assert.equal(await js('document.querySelector("[data-desk=left]")'), null, 'no moving what moves by itself');
    if (process.argv[2]) { await js('document.querySelector("[data-device-desk]").scrollIntoView()'); await new Promise(resolve => setTimeout(resolve, 200)); await shot(process.argv[2].replace('.png', '-top.png')); }
    await pick('quick');
    await act('first');
    assert.deepEqual((await ids()).slice(0, 4), ['app5', 'timer', 'quick', 'tv']);
    await js('document.querySelector("[data-desk-often]").click()');
    await until('!document.querySelector(".is-top") && !document.querySelector("[data-desk-often]").disabled', 'turned off');
    const plain = await ids();
    assert.deepEqual([plain[0], plain.indexOf('timer'), plain.indexOf('app5')], ['quick', 8, 17], 'they return to where they were');
    console.log('Device desk UI OK');
    server.close();
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
    app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
