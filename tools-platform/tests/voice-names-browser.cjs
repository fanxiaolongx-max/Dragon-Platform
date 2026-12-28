// Run: node_modules/.bin/electron tests/voice-names-browser.cjs
// 录音里给说话人改名：真实的 dragon-claw.js、voice-names.js、device-settings.js，接口由脚本模拟（服务端逻辑见 device-recordings.test.js）。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const root = path.join(__dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-names-ui-'));
const { pcmToWav } = require('../backend/models/device-voice');
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
setTimeout(() => { console.error('Voice names UI timed out'); app.exit(1); }, 60000).unref();
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const home = read('frontend/index.html'), start = home.indexOf('<section class="dc"');
const section = home.slice(start, home.indexOf('</section>', start) + 10);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const REC = 'ab'.repeat(8);
const wav = pcmToWav(Buffer.alloc(60 * 32000));
const lines = Array.from({ length: 30 }, (_, i) => ({ at: i * 2, name: ['说话人 1', '我', ''][i % 3] }));
const people = [{ id: 'p1', name: '我', canAsk: true, prints: [{ source: 'glasses', sample: false }] }, { id: 'p3', name: '陌生人 4', canAsk: false, named: false, prints: [{ source: 'glasses', sample: true }] }, { id: 'p2', name: '<i>小李</i>', canAsk: false, prints: [{ source: 'device', sample: true }] }];
const posts = [];
let fail = true, short = false;
const text = () => `**总结**：好\n\n### 完整文字\n${lines.map(item => `**${[`00:${String(item.at).padStart(2, '0')}`, item.name].filter(Boolean).join(' ')}** 第 ${item.at} 秒说的话`).join('\n\n')}`;
const history = () => [
    { id: 'q', role: 'user', content: '录音 12月26日 20:00，1 分钟', events: [{ type: 'recording', id: REC }] }, { id: 'a', role: 'model', content: text(), events: [] },
    { id: 'q2', role: 'user', content: '普通问题', events: [] }, { id: 'a2', role: 'model', content: '**00:01 说话人 1** 不是录音，不能点', events: [] }
];
function speakers() {
    const names = new Map();
    lines.forEach(item => { if (item.name) names.set(item.name, { name: item.name, unknown: /^说话人/.test(item.name), count: (names.get(item.name)?.count || 0) + 1, seconds: 20, at: item.at, end: item.at + 2 }); });
    return [...names.values()];
}
const body = req => new Promise(resolve => { let all = ''; req.on('data', part => { all += part; }); req.on('end', () => resolve(all ? JSON.parse(all) : {})); });

app.whenReady().then(async () => {
    const server = http.createServer(async (req, res) => {
        const json = (data, code = 200) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
        const url = req.url.split('?')[0];
        if (url === '/') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(`<style>*{margin:0;padding:0;box-sizing:border-box}${read('frontend/css/dragon-claw.css')}body{margin:0;font-family:system-ui}.dc{--navbar-h:0px;margin:20px}body.dc-chatting .dc{height:760px}</style>${section}<div id="homeChatList"></div>`);
        }
        if (url === '/settings') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end('<style>*{margin:0;padding:0;box-sizing:border-box}</style><body style="font-family:system-ui;padding:12px"><div id="content"></div>'); }
        if (url === `/api/device-recordings/${REC}` || url === '/api/voice-people/p2/sample/device') { res.setHeader('Content-Type', 'audio/wav'); res.setHeader('Content-Length', wav.length); return res.end(wav); }
        if (url === '/api/device-recordings') return json({ recordings: [{ id: REC, sessionId: 'S1', title: '录音 12月26日 20:00，1 分钟', origin: 'glasses', summary: '讨论下周的安排和分工，约好周三再碰一次', speakers: speakers() },
            ...[['02', '录音 12月25日 21:34，2 秒', 2, true], ['03', '录音 12月25日 20:00，5 分钟', 200, false]].map(([id, title, seconds, unknown]) => ({ id, sessionId: id, title, origin: 'device', summary: '', speakers: [{ name: unknown ? '说话人 1' : '我', unknown, count: 1, seconds, at: 0, end: 2 }] }))] });
        if (url === `/api/device-recordings/${REC}/speaker` && req.method === 'GET') return json(short ? { can: false, message: '这个人说得太短' } : { can: true, message: '' });
        if (url === `/api/device-recordings/${REC}/speaker`) {
            const data = await body(req);
            posts.push(data);
            if (fail) { fail = false; return json({ error: '这段文字已经改过了，请刷新页面再试' }, 409); }
            lines.forEach((item, i) => { if (item.name === data.from && (data.index === undefined || data.index === i)) item.name = data.to; });
            return json({ learned: true, message: data.learn ? '记住了' : '' });
        }
        if (url === '/api/voice-people') return json({ available: true, people });
        if (url.startsWith('/api/voice-people/')) {
            const at = people.findIndex(item => item.id === url.split('/')[3]);
            const data = await body(req);
            posts.push({ method: req.method, id: people[at].id, ...data });
            if (req.method === 'DELETE') people.splice(at, 1); else Object.assign(people[at], data);
            return json({ available: true, people });
        }
        if (url === '/api/device-keys/voices') return json({ voices: [], own: [], max: 10 });
        if (url === '/api/device-keys') return json({ devices: [{ id: 'd1', name: '眼镜', kind: 'glasses' }] });
        if (/\/sessions\/S1\/messages/.test(url)) return json({ items: history(), hasMore: false });
        if (url.startsWith('/api/ai/sessions')) return json({ items: [{ id: 'S1', title: '录音', origin: 'glasses', updatedAt: '2026-11-22 10:00:01' }] });
        if (url.startsWith('/js/')) { res.setHeader('Content-Type', 'text/javascript'); return fs.createReadStream(path.join(root, 'frontend', url)).on('error', () => res.end()).pipe(res); }
        json({});
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const win = new BrowserWindow({ width: 1000, height: 800, show: false, webPreferences: { backgroundThrottling: false } });
    const errors = [];
    win.webContents.on('console-message', (...args) => { const text = args.find(item => typeof item === 'string') || args[0]?.message || ''; if (/Uncaught|TypeError|ReferenceError/.test(text)) errors.push(text); });
    const run = code => win.webContents.executeJavaScript(code, true);
    const waitFor = async (code, label, ms = 6000) => { const end = Date.now() + ms; while (!(await run(code))) { if (Date.now() > end) throw new Error(`${label}: ${await run('document.body.innerText.slice(0,600)')}`); await sleep(40); } };
    const lazy = `window.loadNavLazyScript=src=>new Promise((ok,no)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=no;document.head.append(s)});void 0`;
    const shot = async name => { if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}-${name}.png`, (await win.webContents.capturePage()).toPNG()); };

    // —— 对话里点人名 ——
    await win.loadURL(origin);
    await run(lazy);
    await run(`localStorage.setItem('tools_token','t');localStorage.setItem('tools_user','admin');window.ToolsI18n={getLanguage:()=>'zh-CN'};window.HomeWorkspace={getTools:()=>[]};void 0`);
    for (const file of ['shared/ai-assistant', 'home/dragon-claw']) await run(`${read(`frontend/js/${file}.js`)};void 0`);
    await sleep(300);
    await run(`window.DragonClaw.openChat({id:'S1',title:'录音',origin:'glasses'});void 0`);
    const names = `[...document.querySelectorAll('.dc-speaker-name')]`;
    await waitFor(`${names}.length===20`, 'names can be clicked, lines without a name and other chats cannot');
    await sleep(500);
    await run(`(()=>{const b=${names}[10];b.scrollIntoView({block:'center'});b.click()})()`); // 第 16 段（下标 15），说话人 1
    await waitFor(`Boolean(document.querySelector('dialog.tvn[open]'))`, 'dialog');
    const top = await run(`document.getElementById('dcThread').scrollTop`);
    assert.match(await run(`document.querySelector('.tvn h3').textContent`), /“说话人 1”是谁/);
    assert.equal(await run(`document.querySelectorAll('.tvn-chips i').length`), 0, 'names are plain text');
    await run(`document.querySelector('.tvn-listen').click()`);
    await waitFor(`/停止/.test(document.querySelector('.tvn-listen').textContent)`, 'playing');
    await waitFor(`document.querySelector('.tvn input[type=checkbox]').checked`, 'checked');
    const off = () => run(`(()=>{const r=document.querySelector('.tvn').getBoundingClientRect();return Math.max(Math.abs(r.left+r.right-innerWidth),Math.abs(r.top+r.bottom-innerHeight))})()`);
    assert.ok(await off() <= 2, 'centred even though the site resets margins');
    await shot('dialog');
    await run(`document.documentElement.dataset.theme='light'`);
    await sleep(400);
    await shot('light');
    await run(`delete document.documentElement.dataset.theme`);
    await run(`document.querySelector('.tvn input[type=text]').value='小王';document.querySelectorAll('.tvn input[type=radio]')[1].click()`);
    assert.deepEqual(await run(`[...document.querySelectorAll('.tvn-scope label')].map(n=>[getComputedStyle(n).backgroundColor,getComputedStyle(n,'::before').content])`), [['rgba(0, 0, 0, 0)', 'none'], ['rgb(37, 99, 235)', '"✓"']], 'the chosen one is filled and ticked');
    await sleep(300);
    await shot('one');
    assert.equal(await run(`document.querySelector('.tvn input[type=checkbox]').closest('label').offsetParent===null`), true, 'a single line is not learned');
    await run(`document.querySelector('.tvn button[type=submit]').click()`);
    await waitFor(`/已经改过/.test(document.querySelector('.tvn p').textContent)`, 'server error stays in the dialog');
    await run(`document.querySelector('.tvn button[type=submit]').click()`);
    await waitFor(`!document.querySelector('.tvn')&&${names}.filter(n=>n.textContent==='小王').length===1`, 'one line renamed');
    assert.deepEqual(posts.at(-1), { from: '说话人 1', to: '小王', index: 15 });
    await sleep(500);
    assert.ok(Math.abs(await run(`document.getElementById('dcThread').scrollTop`) - top) < 60, 'stays at the same place');
    await run(`${names}[0].click()`);
    await waitFor(`document.querySelector('.tvn input[type=checkbox]')?.checked`, 'long enough: remembered by default');
    const askBox = `document.querySelectorAll('.tvn input[type=checkbox]')[1]`;
    assert.deepEqual(await run(`[${askBox}.checked,${askBox}.closest('label').hidden,[...document.querySelectorAll('.tvn-chips button')].some(b=>/陌生人/.test(b.textContent))]`), [false, false, false], 'permission is offered but off; strangers are not suggested');
    await run(`${askBox}.click()`);
    await run(`[...document.querySelectorAll('.tvn-chips button')].find(b=>b.textContent==='小王'||b.textContent==='我').click();document.querySelector('.tvn button[type=submit]').click()`);
    await waitFor(`!document.querySelector('.tvn')&&!${names}.some(n=>n.textContent==='说话人 1')`, 'everything renamed');
    assert.deepEqual(posts.at(-1), { from: '说话人 1', to: '我', learn: true, canAsk: true });

    // —— 设置里的声纹管理（手机宽度） ——
    lines.forEach((item, i) => { if (i % 3 === 0) item.name = '说话人 1'; });
    win.setContentSize(390, 800);
    await win.loadURL(`${origin}/settings`);
    await run(lazy);
    await run(`loadNavLazyScript('/js/shared/device-settings.js')`);
    await run(`window.ToolsDeviceSettings.render(document.getElementById('content'))`);
    await waitFor(`document.querySelectorAll('[data-person]').length===3&&document.querySelectorAll('[data-speaker]').length===4`, 'people and recordings');
    assert.deepEqual(await run(`[document.querySelectorAll('.nds-card>[data-recording]').length,document.querySelectorAll('.nds-more:not([open]) [data-recording]').length]`), [1, 2], 'only people worth naming are in front; too short or known are folded');
    await run(`document.querySelector('.nds-more summary').click()`);
    await run(`document.querySelector('[data-speaker] [data-voice=play]').click()`);
    await waitFor(`document.querySelector('[data-speaker] [data-voice=play]').textContent==='■'`, 'a speaker plays');
    await run(`document.querySelector('[data-speaker] [data-voice=play]').click()`);
    assert.equal(await run(`document.querySelector('[data-speaker] [data-voice=play]').textContent`), '▶');
    await run(`document.querySelector('.nds-more').scrollIntoView({block:'end'})`);
    await sleep(100); await shot('heard-phone');
    win.setContentSize(1100, 700);
    await run(`document.body.style.cssText+=';background:#0f1720;--nsw-ink:#e2e8f0;--nsw-ink3:#94a3b8;--nsw-line:#26313f;--nsw-side:#121a24;--nsw-bg:#0b1119'`);
    await sleep(300); await run(`document.querySelector('.nds-more').scrollIntoView({block:'end'})`); await sleep(100); await shot('heard-wide');
    win.setContentSize(390, 800); await sleep(200);
    assert.equal(await run(`document.querySelectorAll('.nds i').length`), 0);
    assert.ok(await run(`document.documentElement.scrollWidth<=390`), 'fits a phone');
    await run(`document.querySelector('[data-person=p1]').scrollIntoView()`);
    await shot('manage');
    const click = (person, action) => run(`document.querySelector('[data-person=${person}] [data-voice=${action}]').click()`);
    for (const id of ['p1', 'p2']) {
        await click(id, 'play');
        await waitFor(`/停止/.test(document.querySelector('[data-person=${id}] [data-voice=play]').textContent)`, `sample of ${id}`);
    }
    assert.match(await run(`document.querySelector('[data-person=p1] [data-voice=play]').textContent`), /听声音/, 'only one plays at a time');
    await click('p2', 'rename');
    await run(`document.querySelector('[data-form=voice-name] input').value='小李';document.querySelector('[data-form=voice-name] button').click()`);
    await waitFor(`/^小李$/.test(document.querySelector('[data-person=p2] .nds-name').textContent)`, 'renamed');
    assert.equal(await run(`[...document.querySelectorAll('[data-person]')].at(-1).dataset.person+Boolean(document.querySelector('[data-person=p3] [data-voice=ask]'))`), 'p3false', 'strangers come last and get no permission');
    const before = posts.length;
    await click('p2', 'ask');
    await waitFor(`/操作你的电脑/.test(document.querySelector('[data-person=p2]').textContent)`, 'warns first');
    assert.equal(posts.length, before, 'nothing sent before confirming');
    await click('p2', 'ask');
    await waitFor(`/不让提问/.test(document.querySelector('[data-person=p2]').textContent)`, 'allowed');
    await click('p2', 'remove');
    await sleep(100);
    assert.equal(people.length, 3);
    await click('p2', 'remove');
    await waitFor(`!document.querySelector('[data-person=p2]')`, 'removed');
    short = true;
    await run(`document.querySelector('[data-speaker] [data-voice=name]').click()`);
    await waitFor(`/不能记住.*太短/.test(document.querySelector('.tvn')?.textContent||'')`, 'dialog in settings says why');
    assert.deepEqual(await run(`[...document.querySelectorAll('.tvn input[type=checkbox]')].map(b=>[b.checked,b.disabled||b.closest('label').hidden])`), [[false, true], [false, true]], 'too short: cannot be chosen');
    assert.ok(await run(`(()=>{const r=document.querySelector('.tvn').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&Math.abs(r.left+r.right-innerWidth)<=2})()`), 'fits a phone');
    await shot('short');
    assert.equal(await run(`document.querySelectorAll('.tvn input[type=radio]').length`), 0);
    await run(`document.querySelector('.tvn input[type=text]').value='阿强';document.querySelector('.tvn button[type=submit]').click()`);
    await waitFor(`[...document.querySelectorAll('[data-speaker] b')].some(n=>n.textContent==='阿强')&&/改好了/.test(document.querySelector('.nds-notice').textContent)`, 'named from settings');
    assert.equal(await run(`document.querySelector('.nds-more').open`), true, 'stays open after renaming');
    assert.deepEqual(errors, []);
    console.log('voice names UI ok');
    server.close();
    app.exit(0);
}).catch(error => { console.error(error); app.exit(1); }).finally(() => fs.rmSync(temp, { recursive: true, force: true }));
