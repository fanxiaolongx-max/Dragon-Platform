// 真浏览器里跑网页版卡片（electron tests/device-web-browser.cjs <web-sim/build.py 的输出目录> [截图目录]）。
// CARD_PAGE=目录 时用那里的网页，不用 frontend/card（还没放上去的新版先这样试）。
// 服务器是假的，麦克风是网页里造的一段声音（不碰真的，系统不会来问）：核对打开、触摸、说话、出声、看门的登录和换新版。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-web-browser-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
app.setPath('userData', path.join(temp, 'electron'));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const express = require('../backend/node_modules/express');
const web = require('../backend/models/device-web'), sim = require('../backend/models/device-sim'), voice = require('../backend/models/device-voice'), adpcm = require('../backend/models/device-adpcm');
const routes = require('../backend/routes/device-sim');
const [built, shots] = process.argv.slice(-2).every(arg => fs.existsSync(arg)) && fs.existsSync(path.join(process.argv.at(-2), 'manifest.json')) ? process.argv.slice(-2) : [process.argv.at(-1), ''];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
    await sim.publish(built);
    const hash = crypto.createHash('sha256').update('test').digest('hex'), id = crypto.randomUUID(), user = { username: 'u', tenantId: 'default' }, turns = [];
    const keys = {
        activeKeyHashes: async () => [hash], listKeys: async () => [{ id, name: 'c', kind: '' }], openWeb: async () => ({ ...web.issue({ id, keyHash: hash }), name: 'c' }),
        authenticate: async token => { const pass = web.read(token); return pass?.genuine(hash) ? { device: web.asWeb({ id, name: 'c' }), user } : null; }
    };
    const server = express();
    server.use('/card', routes.createPageRouter(process.env.CARD_PAGE || undefined));
    server.use('/api/device-web', express.json(), (req, _res, next) => { req.user = user; next(); }, routes.createOwnerRouter({ keys }));
    server.use('/api/device/web', express.json());
    server.use('/api/device', routes.createDeviceRouter({ keys, publicUrl: async () => '' }));
    server.post('/api/device/voice-turn', express.raw({ type: () => true, limit: '5mb' }), (req, res) => {
        turns.push({ type: req.headers['content-type'], body: req.body, auth: req.headers.authorization });
        res.type('application/x-device-voice-frames');
        const send = (type, data) => res.write(voice.frame(type, Buffer.from(data)));
        send('S', 'recognizing'); send('T', '你好'); send('R', '你好，我在网页里。');
        const pcm = Buffer.alloc(16000 * 2 * 2), state = adpcm.createState();
        for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(6000 * Math.sin(i / 16000 * 2 * Math.PI * 440)), i * 2);
        for (let at = 0; at < pcm.length; at += 8192) send('A', adpcm.encode(state, pcm.subarray(at, at + 8192)));
        send('D', '{"ok":true}');
        res.end();
    });
    // 应用的目录，够排两页（格式见固件仓库的 main/store_logic.h）
    const apps = require('../backend/models/device-apps'), manifest = JSON.parse(fs.readFileSync(path.join(built, 'manifest.json')));
    const listed = ['shooter', 'dice', ...Object.keys(manifest.apps).filter(name => !['shooter', 'dice'].includes(name)).slice(0, 12)], catalog = Buffer.alloc(8 + 864 * listed.length);
    catalog.writeUInt32LE(0x54414344, 0); catalog.writeUInt16LE(1, 4); catalog.writeUInt16LE(listed.length, 6);
    listed.forEach((name, i) => { const at = 8 + 864 * i; catalog.write(name, at); catalog.write(name, at + 12); catalog.fill(i + 1, at + 36, at + 68); catalog.writeUInt32LE(1024, at + 68); catalog.writeUInt32LE(1024, at + 72); });
    const info = { size: catalog.length, sha256: crypto.createHash('sha256').update(catalog).digest('hex') };
    assert.ok(listed.every(name => manifest.apps[name]));
    server.get('/api/device/apps', (req, res) => res.type('text').send([apps.signature(hash, req.query.nonce, Number(req.query.abi), info), info.size, info.sha256].join('\n') + '\n'));
    server.get('/api/device/apps/image', (_req, res) => res.type('application/octet-stream').send(catalog));
    server.use('/api/device', (_req, res) => res.status(404).json({}));
    const listening = await new Promise(resolve => { const s = server.listen(0, '127.0.0.1', () => resolve(s)); });
    const page = new BrowserWindow({ show: false, width: 390, height: 760, webPreferences: { offscreen: true, backgroundThrottling: false } }), errors = [];
    page.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message); });
    await page.loadURL(`http://127.0.0.1:${listening.address().port}/card/blank`).catch(() => {});
    const url = `http://127.0.0.1:${listening.address().port}/card/`;
    await page.loadURL(url);
    const run = code => page.webContents.executeJavaScript(`(async()=>{${code}})()`, true);
    const shot = async name => { if (shots) fs.writeFileSync(path.join(shots, `${name}.png`), (await page.webContents.capturePage()).toPNG()); };
    await run(`navigator.mediaDevices.getUserMedia = async () => { const c = new AudioContext(), o = c.createOscillator(), out = c.createMediaStreamDestination(); o.frequency.value = 300; o.connect(out); o.start(); return out.stream; };`);
    // 换成拿得到引擎的入口
    await run(`document.querySelector('.cw')?.remove(); const m = await import('./app.js'); window.card = await m.start({ base: '' }); window.frames_ = 0; const p = CanvasRenderingContext2D.prototype.drawImage; CanvasRenderingContext2D.prototype.drawImage = function (...a) { window.frames_++; return p.apply(this, a); };`);
    assert.equal(await run('return card.ok'), true);
    await pause(700);
    assert.equal(await run('return card.debug().view.home'), true);
    await shot('home');

    // 手指：点图标打开，主页键回来
    const box = await run('const b = document.querySelector(".cw-canvas").getBoundingClientRect(); return [b.left, b.top, b.width, b.height]');
    assert.ok(box[2] > 330 && box[0] >= 0 && box[0] + box[2] <= 390.5, `手机上屏幕要占满宽度：${box}`);
    const spot = (x, y) => ({ x: Math.round(box[0] + x / 240 * box[2]), y: Math.round(box[1] + y / 320 * box[3]) });
    const mouse = (type, at) => page.webContents.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 });
    const tap = async at => { mouse('mouseDown', at); await pause(40); mouse('mouseUp', at); await pause(350); };
    await tap(spot(33, 119));                                    // 设置
    assert.equal(await run('return card.debug().view.id'), 1);
    await shot('settings');
    await run('document.querySelector(".cw-dock button").click()');
    await pause(200);
    assert.equal(await run('return card.debug().view.home'), true);

    // 画面按手机的清晰度画，不是 240×320 放大的；清楚的图和字体都到了
    const drawn = await run('const c = document.querySelector(".cw-canvas"), b = c.getBoundingClientRect(); return [c.width / b.width / devicePixelRatio, document.fonts.check("16px card-latin")]');
    assert.ok(Math.abs(drawn[0] - 1) < 0.02 && drawn[1], `${drawn}`);

    // 翻页跟着手指走：拖着时图标跟着动，拖一点点松手弹回来，拖过四分之一或快滑翻一页，到头了拉不动
    const drag = async (points, wait) => { for (const [i, x] of points.entries()) { page.webContents.sendInputEvent({ type: i ? 'mouseMove' : 'mouseDown', ...spot(x, 150), button: 'left', clickCount: 1, modifiers: ['leftButtonDown'] }); await pause(wait); } };
    const first = () => run('const e = card.debug(), back = e.peek(-1); e.peek(0); return !back');
    const look = () => run('const c = document.querySelector(".cw-canvas"); return Array.from(c.getContext("2d").getImageData(0, Math.round(c.height * 60 / 320), c.width, 1).data)');
    const still = await look();
    await drag([200, 185, 170], 30);
    assert.notDeepEqual(await look(), still, '拖着时要跟着动');
    await shot('turning');
    await pause(120); mouse('mouseUp', spot(170, 150)); await pause(500);   // 停一下再松手，不然算快滑
    assert.equal(await first(), true, '拖一点点不翻');
    await drag([200, 170, 130, 90], 30); await pause(120); mouse('mouseUp', spot(90, 150)); await pause(500);
    assert.equal(await first(), false, '拖过去要翻');
    await drag([80, 110, 140], 16); mouse('mouseUp', spot(140, 150)); await pause(500);
    assert.equal(await first(), true, '快滑要翻回来');
    await drag([40, 120, 200], 30); mouse('mouseUp', spot(200, 150)); await pause(500);
    assert.equal(await first(), true, '到头了');
    assert.equal(await run('return card.debug().view.home'), true, '翻页不能当成点');

    // 清单跟着手指滚：松手有惯性，按住就停、不算点；拉过头会弹回来
    await run('card.debug().open("settings")'); await pause(200);
    const roll = async (ys, wait) => { for (const [i, y] of ys.entries()) { page.webContents.sendInputEvent({ type: i ? 'mouseMove' : 'mouseDown', ...spot(120, y), button: 'left', clickCount: 1, modifiers: ['leftButtonDown'] }); await pause(wait); } };
    const where = () => run('return card.debug().scroll');
    const { max } = await where();
    assert.ok(max > 30, '设置要比一屏长');
    await roll([250, 240, 230, 220], 40); await pause(120);
    mouse('mouseUp', spot(120, 220)); await pause(200);
    const slow = await where();
    assert.ok(slow.at > 15 && slow.at <= 31, `手指走多少就滚多少：${slow.at}`);
    await roll([250, 200, 140, 80], 16); mouse('mouseUp', spot(120, 80)); await pause(900);
    assert.ok(Math.abs((await where()).at - max) < 0.01, '甩到底，弹回来停在最后');
    await roll([80, 140, 200, 260], 30);
    assert.ok((await where()).at < 0, '到头了还能拉一点');
    await shot('stretched');
    mouse('mouseUp', spot(120, 260)); await pause(900);
    assert.equal((await where()).at, 0, '弹回来');
    await run('card.debug().home()'); await pause(150);
    assert.equal(await where(), null, '主界面不是清单');

    // 打飞机：飞机跟着手指走；放开以后点一下不会乱跑
    const open = async id => { assert.equal(await run(`return card.debug().open('${id}')`), true, id); await pause(900); };
    const ship = () => run(`const c = document.querySelector(".cw-canvas"), g = c.getContext("2d"), y = Math.round(c.height * 268 / 320), row = g.getImageData(0, y, c.width, 1).data; let sum = 0, n = 0; for (let x = Math.round(c.width * 0.08); x < c.width * 0.92; x++) if (row[x * 4 + 2] > 200 && row[x * 4] < 170) { sum += x; n++; } return n ? sum / n / c.width * 240 : -1`);
    await open('shooter');
    mouse('mouseDown', spot(120, 268));
    for (const x of [100, 80, 60]) { page.webContents.sendInputEvent({ type: 'mouseMove', ...spot(x, 268), button: 'left', modifiers: ['leftButtonDown'] }); await pause(60); }
    await pause(200);
    const left = await ship();
    for (const x of [120, 160, 190]) { page.webContents.sendInputEvent({ type: 'mouseMove', ...spot(x, 240), button: 'left', modifiers: ['leftButtonDown'] }); await pause(60); }
    await pause(200);
    const right = await ship();
    await shot('shooter');
    mouse('mouseUp', spot(190, 240));
    assert.ok(Math.abs(left - 60) < 8 && Math.abs(right - 190) < 8, `飞机没跟着手指：${left} ${right}`);
    // 底部的按钮：掷骰子那样的，按哪个就是哪个
    await open('dice');
    await tap(spot(200, 298));
    await shot('dice');
    await run('card.debug().home()');

    // 按住说话：麦克风的声音编好送出去，回答念出来
    const talk = await run('const b = document.querySelector(".cw-talk").getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + 20) }');
    mouse('mouseDown', talk);
    await pause(2600);
    mouse('mouseUp', talk);
    await pause(1500);
    if (!turns.length) await shot('talk-failed');
    assert.equal(turns.length, 1, '说完要发出去一轮');
    assert.equal(turns[0].type, 'audio/x-ima-adpcm');
    assert.ok(turns[0].body.length > 8000 && turns[0].body.length < 26000, `录到的长度不对：${turns[0].body.length}`);
    assert.match(turns[0].auth, /^Bearer dcw_/);
    assert.equal(await run('return card.debug().view.busy'), true);
    await shot('reply');
    await pause(1900);
    assert.equal(await run('return card.debug().view.busy'), false);

    // 打字问
    await run('card.debug().home(); document.querySelectorAll(".cw-dock button")[1].click(); const i = document.querySelector(".cw-ask input"); i.value = "几点了"; document.querySelector(".cw-ask").requestSubmit();');
    await pause(600);
    assert.equal(turns.length, 2);
    assert.equal(turns[1].body.toString(), '几点了');
    await run('card.debug().home()');

    // 一步要花多久：手机比这台电脑慢五倍也要跑得动
    const cost = await run('const e = card.debug(); e.home(); const from = performance.now(); for (let i = 0; i < 300; i++) e.step(); return (performance.now() - from) / 300');
    assert.ok(cost < 3, `每一步 ${cost.toFixed(2)} 毫秒`);
    // 发布了新的：看得出来
    assert.equal(await run('return card.debug().outdated()'), false);
    const next = path.join(temp, 'next');
    fs.cpSync(built, next, { recursive: true });
    manifest.core = manifest.apps.snake;
    fs.writeFileSync(path.join(next, 'manifest.json'), JSON.stringify(manifest));
    await sim.publish(next);
    assert.equal(await run('return card.debug().outdated()'), true);
    assert.deepEqual(errors.filter(text => !/404/.test(text)), []);
    listening.closeAllConnections(); listening.close();
    console.log(`网页版卡片：通过（每一步 ${cost.toFixed(2)} 毫秒，录音 ${turns[0].body.length} 字节）`);
}
app.whenReady().then(main).then(() => app.exit(0), error => { console.error(error); app.exit(1); }).finally(() => fs.rmSync(temp, { recursive: true, force: true }));
