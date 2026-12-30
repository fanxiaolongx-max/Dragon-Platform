// Run: node_modules/.bin/electron tests/device-library-browser.cjs [截图.png]
// 硬件设备页里的书架和音乐：真实的 device-settings.js、device-library.js 和真实的上传接口。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.join(__dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-library-ui-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('Device library UI timed out'); app.exit(1); }, 60000).unref();
const express = require('../backend/node_modules/express');
const { pcmToWav } = require('../backend/models/device-voice');
const { createLibraryRouter } = require('../backend/routes/device-library');
const canPlay = Boolean(require('../backend/models/device-music').ffmpegPath());

app.whenReady().then(async () => {
    const web = express();
    web.use('/api/device-library', express.json(), (req, _res, next) => { req.user = { username: 'ann' }; next(); }, createLibraryRouter());
    web.get('/api/device-keys', (_req, res) => res.json({ devices: [{ id: 'd1', name: 'Dragon', kind: 'passport', lastUsedAt: Date.now() }] }));
    web.get(['/api/voice-people', '/api/device-recordings'], (_req, res) => res.json({ available: true, people: [], recordings: [] }));
    web.get('/', (_req, res) => res.send('<style>*{margin:0;padding:0;box-sizing:border-box}</style><body style="font-family:system-ui;padding:12px;background:#fff"><div id="content"></div>'));
    web.use(express.static(path.join(root, 'frontend')));
    const server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const win = new BrowserWindow({ show: false, width: 760, height: 1100, webPreferences: { offscreen: true } });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    const js = (code, gesture) => win.webContents.executeJavaScript(code, gesture);
    const until = async (code, what) => { for (let i = 0; i < 200; i++) { if (await js(`Boolean(${code})`)) return; await new Promise(resolve => setTimeout(resolve, 25)); } throw new Error(`${what}: ${await js('document.body.innerText')}`); };
    const text = () => js('document.querySelector("[data-device-library]").innerText');
    const click = (label, row = '') => js(`[...document.querySelectorAll('[data-device-library] ${row} button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);
    const drop = files => js(`(() => { const data = new DataTransfer(); ${files.map(([name, body]) => `data.items.add(new File([Uint8Array.from(atob('${Buffer.from(body).toString('base64')}'), c => c.charCodeAt(0))], ${JSON.stringify(name)}));`).join('')} document.querySelector('[data-library-upload=songs]').closest('[data-drop]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })); return true; })()`);

    await js(`window.loadNavLazyScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = () => ok(); s.onerror = () => no(new Error(src)); document.head.appendChild(s); }); loadNavLazyScript('/js/shared/device-settings.js').then(() => ToolsDeviceSettings.render(document.getElementById('content'))).then(() => true)`);
    await until('document.querySelector("[data-library-upload=books]")', 'library shown');
    await drop([['山歌.lrc', '[00:01.00]一句'], ['小说 <b>.txt', `第一章 开始\n${'你好。\n'.repeat(50)}第二章 以后\n再见。`], ['图.png', 'x'], ...(canPlay ? [['山歌.wav', pcmToWav(Buffer.alloc(32000 * 3))]] : [])]);
    await until('/传好 \\d 个/.test(document.querySelector("[role=status]")?.innerText)', 'uploads finished');
    let shown = await text();
    assert.match(shown, /小说 <b>[\s\S]*还没看/);
    assert.match(shown, /图\.png：不支持这种文件/);
    if (canPlay) assert.match(shown, /山歌\n+0:03 · 有歌词/);
    await click('章节', '[data-kind=books]');
    await until('document.querySelector("[data-library-chapter]")', 'chapters shown');
    await js('(() => { const s = document.querySelector("[data-library-chapter]"); s.selectedIndex = 1; s.dispatchEvent(new Event("change", { bubbles: true })); })()');
    await until('/就从「第二章 以后」开始/.test(document.body.innerText)', 'place saved');
    assert.match(await text(), /看到 9\d%/);
    // 试看：翻页不改进度，「设备上从这里看」才改
    await click('试看', '[data-kind=books]');
    await until('/再见。/.test(document.querySelector("[data-library-reader]")?.innerText)', 'preview starts at the saved place');
    await click('上一页', '[data-kind=books]');
    await until('/第一章 开始/.test(document.querySelector("[data-library-reader]").innerText)', 'previous page');
    assert.match(await text(), /看到 9\d%/);
    await click('设备上从这里看', '[data-kind=books]');
    await until('/看到 0%/.test(document.body.innerText)', 'place moved');
    if (canPlay) {
        await js('[...document.querySelectorAll("[data-kind=songs] button")].find(b => b.textContent === "试播").click()', true);
        await until('/^0:01 \\/ 0:03$/.test(document.querySelector("[data-library-time]")?.textContent) && /一句/.test(document.querySelector("[data-library-lyric]")?.innerText)', 'plays with lyrics');
    }
    if (process.argv[2]) fs.writeFileSync(process.argv[2], (await win.webContents.capturePage()).toPNG());
    if (canPlay) await until('!document.querySelector("[data-library-player]")', 'closes at the end');
    await click('删除', '[data-kind=books]');
    await until('/删掉后不能恢复/.test(document.body.innerText)', 'asks first');
    await click('确定删除', '[data-kind=books]');
    await until('/已删除/.test(document.body.innerText) && !document.querySelector("[data-kind=books]")', 'deleted');
    console.log('Device library UI OK');
    server.close();
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
    app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
