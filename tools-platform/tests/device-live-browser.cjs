// Run: node_modules/.bin/electron tests/device-live-browser.cjs
// 硬件设备对话同步：真实的 dragon-claw.js + ai-assistant.js + chat-live-runs.js，历史接口由脚本模拟。
// 覆盖：打开着设备对话时自动出现提问与流式回答、不重复、错过一轮后补历史、非设备对话不轮询。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const root = path.join(__dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-live-ui-'));
const live = require('../backend/models/chat-live-runs');
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('Device live UI timed out'); app.exit(1); }, 90000).unref();
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const home = read('frontend/index.html'), start = home.indexOf('<section class="dc"');
const section = home.slice(start, home.indexOf('</section>', start) + 10);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const user = { username: 'admin' };
const history = [{ id: 'm1', role: 'user', content: '最早的问题', events: [], created_at: '2026-11-22T10:00:00Z' }, { id: 'm2', role: 'model', content: '最早的回答', events: [], created_at: '2026-11-22T10:00:01Z' }];
let win, polls = 0, liveCalls = 0, historyCalls = 0;

const store = (question, answer) => history.push({ id: `m${history.length + 1}`, role: 'user', content: question, events: [] }, { id: `m${history.length + 2}`, role: 'model', content: answer, events: [] });
function deviceTurn(question, parts, gap) {
    return live.startDetached({ user, body: { messages: [{ role: 'user', content: question }] } }, async (_req, res) => {
        res.flushHeaders();
        res.write(`${JSON.stringify({ type: 'start', sessionId: 'S1' })}\n`);
        for (const delta of parts) { await sleep(gap); res.write(`${JSON.stringify({ type: 'delta', delta })}\n`); }
        store(question, parts.join(''));
        res.end(`${JSON.stringify({ type: 'done', sessionId: 'S1', reply: parts.join('') })}\n`);
    }, { origin: 'device' });
}

app.whenReady().then(async () => {
    const server = http.createServer((req, res) => {
        const json = data => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
        const shim = Object.assign(res, { status: code => { res.statusCode = code; return res; } });
        if (req.url === '/') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(`<style>${read('frontend/css/dragon-claw.css')}body{margin:0;font-family:system-ui}.dc{--navbar-h:0px;margin:20px}body.dc-chatting .dc{height:760px}</style>${section}<div id="homeChatList"></div>`);
        }
        if (req.url === '/api/ai/device-runs') { polls++; return json({ items: live.deviceRuns('admin') }); }
        if (req.url === '/api/ai/sessions/S1/live') { liveCalls++; return live.attachLive({ params: { sessionId: 'S1' }, user }, shim); }
        if (/\/sessions\/S\d\/messages/.test(req.url)) {
            historyCalls++;
            const run = live.findBySession('S1', { owner: 'admin', includeDone: true });
            return json({ items: history, hasMore: false, live: live.isRunning('S1', 'admin'), endedRunId: run?.done ? run.id : '' });
        }
        if (req.url.startsWith('/api/ai/sessions?mine=1')) return json({ items: [{ id: 'S1', title: '📟 设备对话', origin: 'device', updatedAt: '2026-11-22 10:00:01' }, { id: 'S2', title: '网页对话', origin: '', updatedAt: '2026-11-22 10:00:01' }] });
        if (req.url.startsWith('/js/')) { res.setHeader('Content-Type', 'text/javascript'); return fs.createReadStream(path.join(root, 'frontend', req.url.split('?')[0])).on('error', () => res.end()).pipe(res); }
        json({ items: [], models: [] });
    }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    win = new BrowserWindow({ show: false, width: 1000, height: 800, webPreferences: { sandbox: true, backgroundThrottling: false } });
    const errors = [];
    win.webContents.on('console-message', (_, level, message) => { if (level === 3) errors.push(message); });
    const run = code => win.webContents.executeJavaScript(code, true);
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    await run(`localStorage.setItem('tools_token','t');localStorage.setItem('tools_user','admin');
        Object.defineProperty(document,'visibilityState',{get:()=>window.fakeHidden?'hidden':'visible'});
        window.ToolsI18n={getLanguage:()=>'zh-CN'};window.HomeWorkspace={getTools:()=>[]};void 0;`);
    await run(`${read('frontend/js/shared/ai-assistant.js')};void 0;`);
    await run(`${read('frontend/js/home/dragon-claw.js')};void 0;`);
    const waitFor = async (check, label, ms = 8000) => { const end = Date.now() + ms; while (!(await check())) { if (Date.now() > end) throw new Error(`${label}: ${JSON.stringify(await texts())}`); await sleep(40); } };
    const texts = () => run(`[...document.querySelectorAll('#dcThread .dc-msg')].map(n=>(n.querySelector('.dc-msg-body')?.textContent||'').trim())`);

    await sleep(300);
    await run(`window.DragonClaw.openChat({id:'S1',title:'📟 设备对话',origin:'device'});void 0`);
    await waitFor(async () => (await texts()).length === 2, 'history rendered');

    // 打开着对话，设备提问：自动出现问题，回答边生成边显示
    const turn = deviceTurn('设备上的问题', ['第一段，', '第二段，', '第三段。'], 1500);
    await waitFor(async () => { const t = await texts(); return t.at(-2) === '设备上的问题' && /^第一段/.test(t.at(-1)) && !t.at(-1).includes('第三段'); }, 'question and partial answer appear while running');
    await turn;
    await waitFor(async () => (await texts()).at(-1) === '第一段，第二段，第三段。', 'full answer');
    await sleep(4500);
    assert.deepEqual(await texts(), ['最早的问题', '最早的回答', '设备上的问题', '第一段，第二段，第三段。'], 'shown once');
    assert.equal(liveCalls, 1, 'a finished turn is not attached again');

    // 很快就答完的一轮（两次轮询之间）也要出现
    await deviceTurn('很快的问题', ['很快的回答'], 1);
    await waitFor(async () => (await texts()).at(-1) === '很快的回答', 'fast turn');
    await sleep(2500);
    assert.equal((await texts()).length, 6);

    // 整段长回答一次到达：停在底部时跟着滚到底；自己往上翻着看时不打断
    const gap = () => run(`(()=>{const t=document.getElementById('dcThread');return Math.round(t.scrollHeight-t.scrollTop-t.clientHeight)})()`);
    const long = tag => Array.from({ length: 30 }, (_, i) => `${tag}第 ${i + 1} 段内容。`).join('\n\n');
    await deviceTurn('长问题一', [long('甲')], 1);
    await waitFor(async () => /甲第 30 段/.test((await texts()).at(-1)), 'long answer');
    await sleep(500);
    assert.ok(await gap() < 5, `follows a one-block long answer, gap ${await gap()}`);
    const slow = deviceTurn('长问题二', [long('乙'), long('丙')], 2500);
    await waitFor(async () => (await texts()).at(-2) === '长问题二', 'second long question');
    assert.ok(await gap() < 5, 'the new question is in view');
    await waitFor(async () => /乙第 30 段/.test((await texts()).at(-1)), 'first half');
    await run(`document.getElementById('dcThread').scrollTop=100;void 0`);
    await slow;
    await waitFor(async () => /丙第 30 段/.test((await texts()).at(-1)), 'second half');
    await sleep(500);
    assert.equal(await run(`document.getElementById('dcThread').scrollTop`), 100, 'reading older messages is not interrupted');
    history.splice(6); // 后面的条数断言从短对话重新算

    // 重新打开：历史里已有的轮次不再接一遍
    const before = liveCalls, loads = historyCalls;
    await run(`window.DragonClaw.openChat({id:'S2',title:'网页对话'});void 0`);
    await waitFor(() => historyCalls === loads + 1, 'left the conversation');
    await sleep(300);
    await run(`window.DragonClaw.openChat({id:'S1',origin:'device'});void 0`);
    await waitFor(() => historyCalls === loads + 2, 'conversation reopened');
    await sleep(4500);
    assert.equal((await texts()).length, 6);
    assert.equal(liveCalls, before);

    // 页面隐藏超过一分钟、服务器已清掉那一轮：回来后按历史补齐
    await run('window.fakeHidden=true;window.realNow=Date.now;void 0');
    store('离开时的问题', '离开时的回答');
    await run('Date.now=()=>realNow()+60000;window.fakeHidden=false;void 0');
    await waitFor(async () => (await texts()).at(-1) === '离开时的回答', 'missed turn is restored');
    assert.equal((await texts()).length, 8);

    // 普通网页对话不轮询
    await run(`window.DragonClaw.openChat({id:'S2',title:'网页对话'});void 0`);
    await sleep(500);
    const idlePolls = polls;
    await sleep(4500);
    assert.equal(polls, idlePolls, 'web conversations are not polled');
    assert.deepEqual(errors.filter(message => !/favicon|Failed to load resource/.test(message)), []);
    console.log('device live UI ok', { polls, liveCalls, historyCalls });
    app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
