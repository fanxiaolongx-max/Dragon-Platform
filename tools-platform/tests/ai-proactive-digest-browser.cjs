// Run: node_modules/.bin/electron tests/ai-proactive-digest-browser.cjs
// 主动提醒的真实流程（时钟加速 20 倍）：打字时不弹、停下来才弹、每次只记一个结果、错过的可从图标再看。
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), express = require('express');
const root = path.join(__dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-proactive-digest-'));
app.setPath('userData', path.join(temp, 'profile'));
const digest = { id: 'a'.repeat(16), month: 9, headline: '日志稽查和漏洞掉出达标了，先看看。', points: [
    { topic: '日志稽查', text: '日志稽查 84% → 71%，目标 80%（TE）' }, { topic: '漏洞', text: '漏洞 100% → 98%，目标 100（整体）' }] };
let win, server, sent = [], chats = [], asked = 0, accept = true;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = code => win.webContents.executeJavaScript(code, true);
const shown = () => evaluate('document.querySelector(".ai-proactive-alert").classList.contains("show")');
async function until(check, name) { for (let n = 0; n < 400; n++) { if (await check()) return; await wait(25); } throw Error('Timeout: ' + name); }
const touch = () => evaluate('document.dispatchEvent(new Event("pointermove"));0');
async function open() {
    sent = []; asked = 0;
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    await until(() => evaluate('!!window.ToolsAIAssistant'), 'assistant');
}
const watchdog = setTimeout(() => { console.error('timed out'); app.exit(1); }, 60000);
app.whenReady().then(async () => {
    const web = express(); web.use(express.json());
    web.get('/', (_, res) => res.send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>t</title><body><textarea id="box"></textarea><script>
        localStorage.setItem('tools_token','fixture');
        const start=Date.now(),realNow=Date.now.bind(Date),realTimeout=window.setTimeout.bind(window);
        Date.now=()=>start+(realNow()-start)*20;
        window.setTimeout=(fn,ms=0,...args)=>realTimeout(fn,ms>=1000?ms/20:ms,...args);</script><script src="/js/shared/ai-assistant.js"></script></body></html>`));
    web.get('/api/ai/proactive-digest', (_, res) => { asked += 1; res.json({ digest: sent.length ? null : digest }); });
    web.post('/api/ai/proactive-digest/feedback', (req, res) => { sent.push(req.body); res.json({ accepted: accept, nextInDays: 3 }); });
    web.post('/api/ai/chat', (req, res) => { chats.push(req.body); res.json({ reply: 'ok' }); });
    web.get('/api/ai/suggestions', (_, res) => res.json({ items: [] }));
    web.use(express.static(path.join(root, 'frontend')));
    server = await new Promise(resolve => { const listener = web.listen(0, '127.0.0.1', () => resolve(listener)); });
    win = new BrowserWindow({ show: false, width: 1000, height: 760, webPreferences: { contextIsolation: true, backgroundThrottling: false } });

    await open();
    const typing = setInterval(() => evaluate('document.getElementById("box").dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,key:"a"}));0').catch(() => {}), 60);
    await until(() => asked === 1, 'request');
    await wait(1200);
    assert.equal(await shown(), false, 'never interrupts typing');
    clearInterval(typing);
    await until(shown, 'reminder after a pause');
    assert.equal(sent[0].event, 'shown');
    assert.equal(await evaluate('document.querySelectorAll(".ai-proactive-alert-point").length'), 2);
    await wait(400);
    fs.writeFileSync(path.join(temp, 'light.png'), (await win.webContents.capturePage()).toPNG());
    await until(async () => !(await shown()), 'auto hide');
    assert.deepEqual(sent.map(item => item.event), ['shown', 'ignored']);
    assert.equal(await evaluate('document.querySelector(".ai-fab").classList.contains("has-reminder")'), true);

    await evaluate('document.querySelector(".ai-fab").dispatchEvent(new PointerEvent("pointerenter"));0');
    assert.equal(await shown(), true, 'a missed reminder can be reopened from the icon');
    assert.equal(sent.length, 2, 'reopening is not a new reminder');
    await evaluate('document.querySelectorAll(".ai-proactive-alert-point")[1].click();0');
    await until(() => chats.length === 1, 'chat');
    assert.deepEqual([sent[2].event, sent[2].topics], ['opened', ['漏洞']]);
    assert.match(JSON.stringify(chats[0]), /漏洞 100% → 98%/);

    await open(); await until(shown, 'second page');
    await evaluate('document.querySelector(".ai-proactive-alert-less").click();0');
    await until(() => evaluate('document.querySelector(".ai-proactive-alert-text").textContent.includes("3 天")'), 'acknowledgement');
    await until(async () => !(await shown()), 'hide after acknowledgement');
    assert.deepEqual(sent.map(item => item.event), ['shown', 'less']);
    await evaluate('document.querySelector(".ai-fab").dispatchEvent(new PointerEvent("pointerenter"));0');
    assert.equal(await shown(), false, 'hovering the icon stays quiet otherwise');

    digest.taskRef = '[expedite:42:1798711200000:1]';
    digest.points[0] = { topic: '临期任务', text: '2 单一天内到期' };
    await open(); await until(shown, 'task reminder');
    await evaluate('document.querySelector(".ai-proactive-alert-point").click();0');
    await until(() => chats.length === 2, 'task chat');
    assert.ok(chats[1].messages.at(-1).content.includes(digest.taskRef));
    assert.equal(await evaluate('document.body.innerText.includes("[expedite:")'), false);

    accept = false;
    await open(); await until(() => sent.length === 1, 'claim');
    await wait(300);
    assert.equal(await shown(), false, 'another page already showed it today');

    await open();
    await evaluate('Object.defineProperty(document,"hidden",{get:()=>true});0');
    await wait(3500);
    assert.equal(asked, 0, 'no requests while nobody is looking');
    clearTimeout(watchdog);
    console.log(`PASS: calm timing, single outcome, reopen, topic question, remind less, one page only, idle page. Screenshot: ${temp}/light.png`);
    server.close(); win.destroy(); app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
