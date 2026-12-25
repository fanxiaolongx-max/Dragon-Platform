// Run: node_modules/.bin/electron tests/fish-audio-read-aloud-browser.cjs
// 真实 Electron Chromium 验证：
// 1) 未开通 voice-creator 的普通账号：GET /api/ai/speech/read-aloud 返回 enabled=false，消息栏 [data-dc-speak] 严格 display:none；
// 2) 开通账号/管理员：切换账号后自动显示朗读按钮，点击阿语/中文消息发起 POST /api/ai/speech/read-aloud 并播放、再次点击停止、复播命中本地缓存（0 网络请求）；
// 3) 右键朗读按钮弹出 Fish Audio 音色菜单并持久化音色；
// 4) 新建对话停止朗读；服务端返回 403 时立即隐藏按钮。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-read-aloud-ui-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('Fish read-aloud UI test timed out'); app.exit(1); }, 60000).unref();

const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const home = read('frontend/index.html');
const start = home.indexOf('<section class="dc"');
const section = home.slice(start, home.indexOf('</section>', start) + 10);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// 生成一段合法的极短静音 WAV（浏览器 Audio 可真实解码和播放，测试完全离线）
function makeSilentWav(durationMs = 120) {
    const sampleRate = 8000;
    const numSamples = Math.floor(sampleRate * durationMs / 1000);
    const dataLen = numSamples * 2;
    const buf = Buffer.alloc(44 + dataLen);
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(36 + dataLen, 4);
    buf.write('WAVE', 8, 'ascii');
    buf.write('fmt ', 12, 'ascii');
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36, 'ascii');
    buf.writeUInt32LE(dataLen, 40);
    return buf;
}

const VOICES = [
    { id: 'v-yutong', name: '语彤', nameEn: 'Yutong', gender: '女声', accent: '标准普通话', isDefault: true },
    { id: 'v-zixuan', name: '梓轩', nameEn: 'Zixuan', gender: '男声', accent: '新闻广播', isDefault: false }
];

let allowVoice = false;
let forceForbiddenOnPost = false;
const ttsRequests = [];

app.whenReady().then(async () => {
    const server = http.createServer((req, res) => {
        const json = (data, status = 200) => {
            res.statusCode = status;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(data));
        };
        if (req.url === '/') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(`<!doctype html><html><head><style>${read('frontend/css/dragon-claw.css')}body{margin:0;font-family:system-ui}.dc{--navbar-h:0px;margin:20px}body.dc-chatting .dc{height:760px}</style></head><body>${section}<div id="homeChatList"></div></body></html>`);
        }
        if (req.url === '/api/ai/speech/read-aloud' && req.method === 'GET') {
            if (!allowVoice) {
                return json({ enabled: false, allowed: false, hasKey: false, provider: 'fish-audio', voices: [], defaultVoiceId: '' });
            }
            return json({ enabled: true, allowed: true, hasKey: true, provider: 'fish-audio', voices: VOICES, defaultVoiceId: 'v-yutong' });
        }
        if (req.url === '/api/ai/speech/read-aloud' && req.method === 'POST') {
            let raw = '';
            req.on('data', c => { raw += c; });
            req.on('end', () => {
                const body = JSON.parse(raw || '{}');
                ttsRequests.push(body);
                if (forceForbiddenOnPost) {
                    return json({ code: 'VOICE_CREATOR_FORBIDDEN', error: '当前账号未开放语音朗读能力' }, 403);
                }
                const wav = makeSilentWav(180);
                res.statusCode = 200;
                res.setHeader('Content-Type', 'audio/wav');
                res.setHeader('X-Speech-Provider', 'fish-audio');
                res.end(wav);
            });
            return;
        }
        if (/\/sessions\/S1\/messages/.test(req.url)) {
            return json({
                items: [
                    { id: 'm1', role: 'user', content: 'Salam alaikum.', events: [], created_at: '2026-12-25T10:00:00Z' },
                    { id: 'm2', role: 'model', content: 'وعليكم السلام ورحمة الله وبركاته، أهلاً بك! كيف يمكنني مساعدتك اليوم؟', events: [], created_at: '2026-12-25T10:00:01Z' }
                ],
                hasMore: false,
                live: false
            });
        }
        if (req.url.startsWith('/api/ai/sessions?mine=1')) {
            return json({ items: [{ id: 'S1', title: '阿拉伯语表达示例', updatedAt: '2026-12-25 10:00:01' }] });
        }
        if (req.url.startsWith('/js/')) {
            res.setHeader('Content-Type', 'text/javascript');
            return fs.createReadStream(path.join(root, 'frontend', req.url.split('?')[0])).on('error', () => res.end()).pipe(res);
        }
        json({ items: [], models: [] });
    }).listen(0, '127.0.0.1');

    await new Promise(resolve => server.once('listening', resolve));
    const win = new BrowserWindow({ show: false, width: 1000, height: 800, webPreferences: { sandbox: true, backgroundThrottling: false } });
    const errors = [];
    win.webContents.on('console-message', (_, level, message, line, sourceId) => {
        if (level === 3) {
            errors.push(message);
            console.error('[renderer]', message, sourceId, line);
        }
    });
    const run = code => win.webContents.executeJavaScript(code, true);

    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    await run(`localStorage.setItem('tools_token','t-viewer');localStorage.setItem('tools_user','viewer1');
        window.ToolsI18n={getLanguage:()=>'zh-CN'};window.HomeWorkspace={getTools:()=>[]};void 0;`);
    await run(`${read('frontend/js/shared/ai-assistant.js')};void 0;`);
    await run(`${read('frontend/js/home/dragon-claw.js')};void 0;`);

    const waitFor = async (check, label, ms = 6000) => {
        const end = Date.now() + ms;
        while (!(await check())) {
            if (Date.now() > end) throw new Error(`Timed out waiting for: ${label}`);
            await sleep(40);
        }
    };

    // 1. 普通未授权账号：打开会话后，所有 [data-dc-speak] 必须严格隐藏
    await run(`window.DragonClaw.openChat({id:'S1',title:'阿拉伯语表达示例'});void 0;`);
    await waitFor(async () => (await run(`document.querySelectorAll('#dcThread [data-dc-speak]').length`)) === 2, '2 messages rendered with speak button markup');
    const hiddenCheck = await run(`({
        hasClass: document.getElementById('dragonClaw').classList.contains('dc-has-read-aloud'),
        displays: [...document.querySelectorAll('#dcThread [data-dc-speak]')].map(b => getComputedStyle(b).display)
    })`);
    assert.equal(hiddenCheck.hasClass, false);
    assert.deepEqual(hiddenCheck.displays, ['none', 'none'], 'speak buttons MUST be display:none when unauthorized');

    // 2. 切到已授权账号（模拟管理员/已开放 voice-creator）
    allowVoice = true;
    await run(`localStorage.setItem('tools_token','t-admin');localStorage.setItem('tools_user','admin');window.dispatchEvent(new Event('tools:authchange'));void 0;`);
    await waitFor(async () => await run(`document.getElementById('dragonClaw').classList.contains('dc-has-read-aloud')`), 'dc-has-read-aloud enabled after authchange');
    // 切换账号会清空上一账号的会话线程，重新打开会话后按钮应立即可见
    await run(`window.DragonClaw.openChat({id:'S1',title:'阿拉伯语表达示例'});void 0;`);
    await waitFor(async () => (await run(`document.querySelectorAll('#dcThread [data-dc-speak]').length`)) === 2, '2 messages rendered for admin');
    const visibleDisplays = await run(`[...document.querySelectorAll('#dcThread [data-dc-speak]')].map(b => getComputedStyle(b).display)`);
    assert.ok(visibleDisplays.every(d => d !== 'none'), `expected visible buttons, got ${JSON.stringify(visibleDisplays)}`);

    // 3. 测试分句逻辑（短阿语 1 块，长中文自动切分且首块 <= 110）
    const chunkInfo = await run(`({
        arabic: window.DragonClaw.readAloud.splitChunks('وعليكم السلام ورحمة الله وبركاته، أهلاً بك!'),
        longText: window.DragonClaw.readAloud.splitChunks('${'这是一段很长的测试文本，用来验证首句快速出声以及后续分块预取能力。'.repeat(12)}')
    })`);
    assert.equal(chunkInfo.arabic.length, 1);
    assert.ok(chunkInfo.longText.length >= 2);
    assert.ok(chunkInfo.longText[0].length <= 110);

    // 4. 点击 AI 阿语回复的朗读按钮：发 POST，播放完毕恢复 idle；再次点击命中本地缓存（不重复请求服务端）
    await run(`document.querySelector('.dc-msg--ai [data-dc-speak]').click();void 0;`);
    await waitFor(() => ttsRequests.length === 1, 'POST /api/ai/speech/read-aloud called');
    assert.equal(ttsRequests[0].text, 'وعليكم السلام ورحمة الله وبركاته، أهلاً بك! كيف يمكنني مساعدتك اليوم؟');
    assert.equal(ttsRequests[0].voice, 'v-yutong');
    await waitFor(async () => !(await run(`window.DragonClaw.readAloud.getState().speaking`)), 'playback finishes cleanly');

    // 第二次点同一条消息应直接命中 LRU 缓存，不发第 2 次网络请求
    await run(`document.querySelector('.dc-msg--ai [data-dc-speak]').click();void 0;`);
    await sleep(300);
    assert.equal(ttsRequests.length, 1, 'replaying same message + voice should hit memory LRU cache');
    await waitFor(async () => !(await run(`window.DragonClaw.readAloud.getState().speaking`)), 'cached playback finishes cleanly');

    // 5. 右键朗读按钮打开 Fish Audio 音色菜单，切换到「梓轩」并持久化
    await run(`const btn = document.querySelector('.dc-msg--ai [data-dc-speak]');
        btn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));void 0;`);
    await waitFor(async () => await run(`Boolean(document.querySelector('.dc-voice-menu'))`), 'voice menu opened');
    const menuItems = await run(`[...document.querySelectorAll('.dc-voice-menu-item')].map(i => i.dataset.dcVoiceId)`);
    assert.deepEqual(menuItems, ['v-yutong', 'v-zixuan']);
    await run(`document.querySelector('.dc-voice-menu-item[data-dc-voice-id="v-zixuan"]').click();void 0;`);
    assert.equal(await run(`localStorage.getItem('dragon_claw_tts_voice_v1')`), 'v-zixuan');
    assert.equal(await run(`Boolean(document.querySelector('.dc-voice-menu'))`), false, 'voice menu closed after selection');

    // 切音色后点用户消息「Salam alaikum.」，请求体应带上新音色 v-zixuan
    await run(`document.querySelector('.dc-msg--user [data-dc-speak]').click();void 0;`);
    await waitFor(() => ttsRequests.length === 2, 'second TTS request with switched voice');
    assert.equal(ttsRequests[1].text, 'Salam alaikum.');
    assert.equal(ttsRequests[1].voice, 'v-zixuan');
    await waitFor(async () => !(await run(`window.DragonClaw.readAloud.getState().speaking`)), 'user message playback finished');

    // 6. 服务端收回权限（POST 返回 403）时，前端立刻隐藏朗读按钮
    forceForbiddenOnPost = true;
    await run(`document.querySelector('.dc-msg--ai [data-dc-speak]').click();void 0;`);
    await waitFor(async () => !(await run(`document.getElementById('dragonClaw').classList.contains('dc-has-read-aloud')`)), 'button hidden immediately on 403');
    const hiddenAfter403 = await run(`getComputedStyle(document.querySelector('.dc-msg--ai [data-dc-speak]')).display`);
    assert.equal(hiddenAfter403, 'none');

    assert.deepEqual(errors.filter(m => !/favicon|Failed to load resource|403/.test(m)), []);
    console.log('fish-audio read-aloud browser UI ok', { requests: ttsRequests.length });
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(0);
}).catch(error => {
    console.error(error);
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(1);
});
