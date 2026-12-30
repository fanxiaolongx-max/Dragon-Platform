// Run: node_modules/.bin/electron tests/device-firmware-browser.cjs [截图.png]
// 硬件设备页里的固件版本：真实的 device-settings.js、device-firmware.js、接口和存储；固件是假的内容、真的格式。
const { app, BrowserWindow } = require('electron');
const crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.join(__dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-firmware-ui-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('Device firmware UI timed out'); app.exit(1); }, 60000).unref();
const express = require('../backend/node_modules/express');
const firmware = require('../backend/models/device-firmware');
const { createLibraryRouter } = require('../backend/routes/device-library');
const hash = data => crypto.createHash('sha256').update(data).digest();
function image(version) {
    const data = Buffer.alloc(4096, 7);
    data[0] = 0xE9; data.writeUInt16LE(5, 12); data[23] = 1; data.writeUInt32LE(0xABCD5432, 32);
    data.fill(0, 48, 112); data.write(version, 48); data.write(firmware.PROJECT, 80); hash(version).copy(data, 176);
    const file = path.join(temp, 'app.bin');
    fs.writeFileSync(file, Buffer.concat([data, hash(data)]));
    return file;
}

app.whenReady().then(async () => {
    await firmware.addPast(image('1.17.0'), { publishedAt: Date.parse('2026-12-30T19:58:00'), notes: '电视状态栏' });
    await firmware.addPast(image('1.18.0'), { publishedAt: Date.parse('2026-12-30T20:22:00'), notes: '看久了自动全屏 <b>' });
    const live = await firmware.publish(image('1.19.0'), { notes: '电视应用里加了设置：自动全屏、全屏方式、画质、定时关闭；网络圆点和主界面一个意思' });
    await firmware.downloaded('d1', live.sha256);
    const web = express();
    let role = 'admin';
    const keys = { listKeys: async () => [{ id: 'd1', name: 'Dragon', kind: 'passport' }, { id: 'g1', name: '眼镜', kind: 'glasses' }, { id: 'c1', name: '核对', kind: '' }] };
    web.use('/api/device-library', express.json(), (req, _res, next) => { req.user = { username: 'ann', role, tenantId: 'default' }; next(); }, createLibraryRouter({ keys }));
    web.get('/api/device-keys', (_req, res) => res.json({ devices: [{ id: 'd1', name: 'Dragon', kind: 'passport', lastUsedAt: Date.now() }] }));
    web.get(['/api/voice-people', '/api/device-recordings'], (_req, res) => res.json({ available: true, people: [], recordings: [] }));
    web.get('/', (_req, res) => res.send('<meta name="viewport" content="width=device-width"><style>*{margin:0;padding:0;box-sizing:border-box}</style><body style="font-family:system-ui;padding:12px;background:#fff"><div id="content"></div>'));
    web.use(express.static(path.join(root, 'frontend')));
    const server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const win = new BrowserWindow({ show: false, width: 760, height: 900, webPreferences: { offscreen: true } });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    const js = code => win.webContents.executeJavaScript(code);
    const until = async (code, what) => { for (let i = 0; i < 400; i++) { if (await js(`Boolean(${code})`)) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`${what}: ${await js('document.body.innerText')}`); };
    const text = '(document.querySelector("[data-device-firmware]")?.innerText || "")';
    const click = (action, n) => js(`document.querySelectorAll('[data-fw-item]')[${n}].querySelector('[data-fw="${action}"]').click()`);
    const open = () => js(`window.loadNavLazyScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = () => ok(); s.onerror = () => no(new Error(src)); document.head.appendChild(s); }); loadNavLazyScript('/js/shared/device-settings.js').then(() => ToolsDeviceSettings.render(document.getElementById('content'))).then(() => true)`);
    const shot = async file => { await js('document.querySelector("[data-device-firmware]").scrollIntoView()'); await new Promise(done => setTimeout(done, 200)); fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG()); };

    await open();
    await until('document.querySelectorAll("[data-fw-item]").length === 3', 'versions shown');
    assert.match(await js(text), /1\.19\.0[\s\S]*正在使用[\s\S]*1\.18\.0[\s\S]*自动全屏 <b>[\s\S]*1\.17\.0/);
    assert.match(await js(text), /Dragon：.*下载了 1\.19\.0/);
    assert.doesNotMatch(await js(text), /眼镜|核对/);
    await click('ask', 1);
    await until(`/让所有卡片都换成 1\\.18\\.0？/.test(${text})`, 'asks first');
    assert.equal(await js('document.activeElement.dataset.fw'), 'cancel');
    if (process.argv[2]) await shot(process.argv[2]);
    await click('cancel', 1);
    assert.equal((await firmware.current()).version, '1.19.0');
    await click('ask', 1);
    await click('switch', 1);
    await until(`/已换成 1\\.18\\.0/.test(${text}) && /还没装 1\\.18\\.0/.test(${text})`, 'switched back');
    assert.equal((await firmware.current()).version, '1.18.0');
    win.setContentSize(375, 900);
    await until('innerWidth === 375', 'phone width');
    assert.ok(await js('document.documentElement.scrollWidth <= 375'), 'fits a phone');
    if (process.argv[2]) await shot(process.argv[2].replace('.png', '-phone.png'));
    role = 'user';
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    await open();
    await until(`/只有管理员能换版本/.test(${text})`, 'read only for others');
    assert.equal(await js('document.querySelectorAll("[data-fw]").length'), 0);
    console.log('Device firmware UI: OK');
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
