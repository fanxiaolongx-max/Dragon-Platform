// Run with Electron to exercise iframe navigation and streaming cancellation in Chromium.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const express = require('express');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-bi-cancel-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

const models = require('../backend/models/ai-provider-client');
const settings = require('../backend/models/ai-settings-repository');
const data = require('../backend/models/ai-report-data');
settings.getRuntimeSettings = async () => ({ hasApiKey: true, keyLooksValid: true });
data.recipeInput = async () => ({ input: {}, missing: [] });

const pending = [];
const blocked = (name, signal) => new Promise((_, reject) => {
    assert.ok(signal);
    const call = { name, aborted: false };
    pending.push(call);
    signal.addEventListener('abort', () => {
        call.aborted = true;
        reject(signal.reason);
    }, { once: true });
});
const cells = ['完成', '运行一', '运行二', '排队一', '排队二'];
const result = reply => ({ text: JSON.stringify(reply) });
models.createClient = () => ({
    async generateChat({ messages, signal }) {
        const content = messages[0].content;
        if (content.endsWith('用户：等待规划')) return blocked('plan', signal);
        if (content.endsWith('用户：生成多个格子')) return result({
            type: 'plan', name: '回归看板', canvas: { width: 1920, height: 1080 },
            items: cells.map((title, index) => ({ title, prompt: title, x: index * 320, y: 0, w: 300, h: 120 }))
        });
        if (content.includes('最终提示词：\n完成')) return result({
            type: 'recipe', recipe: { sources: [], compute: 'function compute(){return 1;}', render: 'function render(){return "<p>已完成</p>";}' }
        });
        const cell = cells.find(title => content.includes('最终提示词：\n' + title));
        assert.ok(cell, 'unexpected model request');
        return blocked(cell, signal);
    }
});

let win, server;
function evaluate(code) { return win.webContents.executeJavaScript(code, true); }
function bi(code) {
    return evaluate(`(() => {const w=document.querySelector('#v2ToolFrame iframe')?.contentWindow; return w?.AiBiApp ? (${code}) : null;})()`);
}
async function until(check, label) {
    for (let attempt = 0; attempt < 240; attempt++) {
        if (await check()) return;
        await delay(25);
    }
    assert.fail('Timed out waiting for ' + label);
}
const clickStop = () => bi("w.document.querySelector('[data-bi-stop]').click()");
const clickLink = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
const sandboxFrames = "w.document.querySelectorAll('iframe[sandbox]').length";
const watchdog = setTimeout(() => app.exit(1), 30_000);
watchdog.unref();

app.whenReady().then(async () => {
    const web = express();
    web.use(express.json());
    web.get('/', (_req, res) => res.send(`<!doctype html><main class="home-main"></main>
        <a id="bi" href="/ai-bi">BI</a><a id="sla" href="/sla">SLA</a>
        <script>
            window.getAllNavItems=()=>[{href:'/ai-bi'},{href:'/sla'}];
            window.allowLeave=true;
            window.leavePrompts=0;
            window.AppDialog={confirm:async()=>{window.leavePrompts++;return window.allowLeave;}};
        </script>
        <script src="/js/home/tool-frame.js"></script><script src="/js/shared/tool-navigation.js"></script>`));
    web.get('/ai-bi', (_req, res) => res.sendFile(path.resolve(__dirname, '../frontend/pages/ai-bi.html')));
    web.get('/sla', (_req, res) => res.send('<!doctype html><title>SLA fixture</title><p id="other">SLA</p>'));
    web.get('/api/ai-bi/boards', (_req, res) => res.json([]));
    web.get(/^\/js\/shared\/platform-.*\.js$/, (_req, res) => res.type('js').send(''));
    web.use('/api/ai-report', require('../backend/routes/ai-report'));
    web.use(express.static(path.resolve(__dirname, '../frontend')));
    server = await new Promise(resolve => {
        const listener = web.listen(0, '127.0.0.1', () => resolve(listener));
    });
    win = new BrowserWindow({ show: false, width: 950, height: 700, webPreferences: { backgroundThrottling: false } });
    await win.loadURL('http://127.0.0.1:' + server.address().port);
    await clickLink('bi');
    await until(() => bi('w.AiBiApp.state.board'), 'AI BI');

    await bi("(w.AiBiApp.send('等待规划'),true)");
    await until(() => pending.length === 1, 'planning request');
    await clickStop();
    await until(() => pending[0].aborted, 'planning cancellation reaching the model');
    assert.equal(await bi("w.document.querySelector('textarea').disabled"), false);

    await bi("(w.AiBiApp.send('生成多个格子'),true)");
    await until(async () => pending.length === 3 && await bi('w.AiBiApp.state.board.items[0]?.output?.html'), 'one completed cell and two active compiles');
    assert.equal(await bi("w.document.querySelector('[data-bi-stop]').disabled"), false);
    await clickStop();
    await until(() => pending.every(call => call.aborted), 'both active compiles cancelled');
    assert.deepEqual(new Set(pending.map(call => call.name)), new Set(['plan', '运行一', '运行二']));
    assert.deepEqual(await bi("w.AiBiApp.state.board.items.map(cell=>[Boolean(cell.output?.html),cell.output?.error||''])"),
        [[true, ''], [false, ''], [false, ''], [false, ''], [false, '']]);
    assert.equal(await bi(sandboxFrames), 0);
    assert.match(await bi("w.document.querySelector('.bi-log').textContent"), /已停止本次生成/);

    const buildCell = () => bi("w.document.querySelector('[data-item-build]').click()");
    await buildCell();
    await until(() => pending.length === 4, 'manual build after stopping');
    await evaluate("window.allowLeave=false;document.querySelector('[data-frame-act=close]').click()");
    await until(() => evaluate('window.leavePrompts===1'), 'close confirmation');
    assert.equal(await evaluate('HomeToolFrame.isOpen()'), true);
    assert.equal(pending[3].aborted, false);

    await evaluate("window.allowLeave=true;document.querySelector('[data-frame-act=close]').click()");
    await until(() => pending[3].aborted, 'model cancellation after closing the iframe');
    assert.equal(await evaluate('HomeToolFrame.isOpen()'), false);
    await clickLink('sla');
    const onSla = () => evaluate("document.querySelector('#v2ToolFrame iframe').contentDocument?.querySelector('#other')?.textContent==='SLA'");
    await until(onSla, 'different tool after closing AI BI');

    await clickLink('bi');
    await until(() => bi('w.AiBiApp.state.board'), 'reopened AI BI');
    await bi("(w.AiBiApp.send('等待规划'),true)");
    await until(() => pending.length === 5, 'new planning request');
    await clickLink('sla');
    await until(onSla, 'switch directly from a dirty AI BI');
    await until(() => pending[4].aborted, 'planning cancellation after switching tools');
    assert.equal(await evaluate('window.leavePrompts'), 3);

    await clickLink('bi');
    await until(() => bi('w.AiBiApp.state.board'), 'AI BI before refresh');
    await bi("(w.AiBiApp.send('等待规划'),true)");
    await until(() => pending.length === 6, 'planning before refresh');
    await evaluate("document.querySelector('[data-frame-act=reload]').click()");
    await until(() => pending[5].aborted, 'planning cancellation after refreshing');
    await until(() => bi('w.AiBiApp.state.board.chat.length===0'), 'clean board after refresh');
    assert.equal(await evaluate('window.leavePrompts'), 4);

    await bi(`(() => {
        const controller = new w.AbortController();
        w.cancelSandbox = () => controller.abort();
        w.AiReportSandbox.run({compute:'function compute(){while(true){}}', render:'function render(){return ""}'},
            {signal: controller.signal}).catch(error => {w.sandboxError = error.name;});
        return true;
    })()`);
    await until(() => bi(sandboxFrames), 'running sandbox frame');
    await bi('w.cancelSandbox()');
    await until(() => bi('w.sandboxError==="AbortError"'), 'sandbox cancellation');
    assert.equal(await bi(sandboxFrames), 0);
    console.log('PASS: AI BI stop and desktop tool navigation');
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
}).finally(async () => {
    win?.destroy();
    server?.closeAllConnections();
    if (server) await new Promise(resolve => server.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(process.exitCode || 0);
});
