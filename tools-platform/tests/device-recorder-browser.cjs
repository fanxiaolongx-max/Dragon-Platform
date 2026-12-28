// Run: node_modules/.bin/electron tests/device-recorder-browser.cjs [截图目录]
// 网页让 AI Passport 录音：真实的 device-recorder.js、device-settings.js、composer-controls.js 和真实的接口，设备由测试扮演。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.join(__dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-recorder-ui-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('Device recorder UI timed out'); app.exit(1); }, 60000).unref();
const express = require('../backend/node_modules/express');
const { createRemoteRecording } = require('../backend/models/device-remote-recording');
const { createKeysRouter } = require('../backend/routes/device');

app.whenReady().then(async () => {
    const remote = createRemoteRecording(), web = express();
    const devices = [{ id: 'd1', name: '卧室 <b>', kind: '', lastUsedAt: Date.now() }, { id: 'd2', name: '眼镜', kind: 'glasses', lastUsedAt: Date.now() }];
    web.use('/api/device-keys', express.json(), (req, _res, next) => { req.user = { username: 'ann' }; next(); }, createKeysRouter({ keys: { listKeys: async () => devices }, reports: { counts: async () => new Map() }, remote }));
    web.get('/api/voice-people', (_req, res) => res.json({ available: true, people: [], recordings: [] }));
    web.get('/api/device-recordings', (_req, res) => res.json({ recordings: [] }));
    web.get('/', (_req, res) => res.send(`<link rel="stylesheet" href="/css/dragon-claw.css"><body style="font-family:system-ui;margin:0;background:#fff"><div id="content" style="padding:70px 12px 12px"></div>
        <form id="dcComposer" style="position:fixed;bottom:12px;left:12px"><button type="button" id="dcAttach">+</button><textarea id="dcInput"></textarea></form>`));
    web.use(express.static(path.join(root, 'frontend')));
    const server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const win = new BrowserWindow({ show: false, width: 820, height: 720, webPreferences: { offscreen: true } });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    const js = code => win.webContents.executeJavaScript(code);
    const until = async (code, what) => { for (let i = 0; i < 240; i++) { if (await js(`Boolean(${code})`)) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`${what}: ${await js('document.body.innerText')}`); };
    const shot = async name => { if (process.argv[2]) { await new Promise(resolve => setTimeout(resolve, 200)); fs.writeFileSync(path.join(process.argv[2], `${name}.png`), (await win.webContents.capturePage()).toPNG()); } };
    const bar = 'document.querySelector(".ndr-bar")?.innerText';
    await js(`localStorage.setItem('tools_token', 't'); window.loadNavLazyScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = () => ok(); s.onerror = () => no(new Error(src)); document.head.appendChild(s); });
        (async () => { await loadNavLazyScript('/js/shared/device-recorder.js'); await loadNavLazyScript('/js/home/composer-controls.js'); await loadNavLazyScript('/js/shared/device-settings.js'); await ToolsDeviceRecorder.refresh(); await ToolsDeviceSettings.render(document.getElementById('content')); })().then(() => true)`);
    await until('document.querySelector("[data-device=record]")', 'record button');
    assert.equal(await js('document.querySelectorAll("[data-device=record]").length'), 1, 'glasses cannot do this');
    assert.equal(await js('document.querySelector(".ndr-bar")'), null);

    // 设备没联网
    await js('document.querySelector("[data-device=record]").click()');
    await until(`/休眠/.test(${bar})`, 'offline hint');
    await until('document.querySelector("[data-device=record-stop]")', 'button follows');
    await shot('waiting');
    await js('document.querySelector("[data-stop]").click()');
    await until('!document.querySelector(".ndr-bar")', 'cancelled');

    // 从“+”菜单开始，设备接上，录 65 秒
    await js('HomeComposer.toggle()');
    assert.equal(await js('document.querySelector("[data-composer-action=\\"record:d1\\"]").innerText.trim()'), '用「卧室 <b>」录音');
    await shot('menu');
    await js('document.querySelector("[data-composer-action=\\"record:d1\\"]").click()');
    await until(bar, 'waiting');
    const cmd = Number(remote.poll('d1'));
    assert.ok(cmd > 0);
    remote.uploaded('d1', cmd, 65 * 16000);
    await until(`/正在录音 01:0\\d/.test(${bar})`, 'recording');
    await shot('recording');
    await js('document.querySelector("[data-stop]").click()');
    await until(`/正在结束/.test(${bar})`, 'stopping');
    assert.equal(remote.uploaded('d1', cmd, 66 * 16000), 'stop');
    remote.finished('d1', cmd, 'done');
    await until(`/录完了，共 01:06/.test(${bar})`, 'done');
    await until('document.querySelector("[data-device=record]")', 'button back');
    console.log('Device recorder UI OK');
    server.close();
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
    app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
