// Run: node_modules/.bin/electron tests/tool-frame-beforeunload-browser.cjs
// 回归验证：当多层嵌套沙箱托管 Python 应用（如 AiOps-Report）注册了 beforeunload 且处于 dirty 状态并被点击激活后，
// 1) 关闭工具再打开其他 Python 应用（HostedAppTestKit）或任意菜单（/sla）时，绝不会被 Electron 静默拦截而卡死在 AiOps-Report；
// 2) 直接切换工具、点击刷新按钮均正常生效，全程 0 次 will-prevent-unload；
// 3) 切换工具不向宿主页浏览器历史额外注入 iframe 条目；
// 4) 同源工具的 __dhIsDirty / __dhConfirmLeave 自定义离开确认仍正常工作。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-frame-beforeunload-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => { console.error('tool-frame beforeunload test timed out'); app.exit(1); }, 45000).unref();

const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let reportHits = 0;
let testkitHits = 0;
let slaHits = 0;

app.whenReady().then(async () => {
    const server = http.createServer((req, res) => {
        const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
        res.setHeader('Cache-Control', 'no-store');
        if (pathname === '/') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(`<!doctype html><html><head><style>
                *{box-sizing:border-box;margin:0;padding:0}
                body,.home-main{width:100vw;height:100vh}
                .v2-tool-frame{position:fixed;inset:0;display:flex;flex-direction:column}
                .v2-tool-frame[hidden]{display:none}
                .v2-tool-frame-bar{height:40px;display:flex;align-items:center}
                .v2-tool-frame-view{flex:1;width:100%;border:0}
            </style></head><body>
                <main class="home-main"></main>
                <script>
                    window.ToolsI18n = { getLanguage: () => 'zh-CN' };
                    window.HomeWorkspace = { getTools: () => [
                        { id: 'custom:aiops-report', title: 'AiOps-Report', href: '/tools/aiops-report', icon: '🐍' },
                        { id: 'custom:hostedapptestkit', title: 'HostedAppTestKit', href: '/tools/hostedapptestkit', icon: '🐍' },
                        { id: 'sla', title: 'SLA 看板', href: '/sla', icon: '📊' },
                        { id: 'dirty-native', title: 'AI 看板', href: '/dirty-native', icon: '📈' }
                    ] };
                </script>
                <script src="/js/home/tool-frame.js"></script>
            </body></html>`);
        }
        if (pathname === '/js/home/tool-frame.js') {
            res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            return res.end(read('frontend/js/home/tool-frame.js'));
        }
        // 模拟 3 层嵌套：/tools/aiops-report -> custom-tool-frame -> ha-frame (sandbox) 含 beforeunload
        if (pathname === '/tools/aiops-report') {
            reportHits += 1;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(`<!doctype html><html><head><title>AiOps-Report</title><style>*{margin:0;padding:0}iframe{width:100vw;height:100vh;border:0}</style></head>
                <body><iframe class="custom-tool-frame" src="/custom-tools/aiops-report/index.html"></iframe></body></html>`);
        }
        if (pathname === '/custom-tools/aiops-report/index.html') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(`<!doctype html><html><head><style>*{margin:0;padding:0}iframe{width:100vw;height:100vh;border:0}</style></head>
                <body><iframe class="ha-frame" sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals" src="/apps/aiops-report/~tok/"></iframe></body></html>`);
        }
        if (pathname === '/apps/aiops-report/~tok/') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(`<!doctype html><html><head><title>AI 月报 · AiOps-Report</title></head><body style="margin:0">
                <button id="airBtn" style="width:100vw;height:100vh" onclick="window.__clicked=true;console.log('AIOPS_CLICKED')">AiOps-Report</button>
                <script>
                    window.addEventListener('beforeunload', event => {
                        console.log('AIOPS_BEFOREUNLOAD_FIRED');
                        event.preventDefault();
                        event.returnValue = '';
                    });
                </script>
            </body></html>`);
        }
        if (pathname === '/tools/hostedapptestkit') {
            testkitHits += 1;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(`<!doctype html><html><head><title>HostedAppTestKit</title></head><body><h1 id="pageMark">HOSTED_APP_TESTKIT</h1></body></html>`);
        }
        if (pathname === '/sla') {
            slaHits += 1;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(`<!doctype html><html><head><title>SLA</title></head><body><h1 id="pageMark">SLA_DASHBOARD</h1></body></html>`);
        }
        if (pathname === '/dirty-native') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end(`<!doctype html><html><head><title>Dirty Native</title></head><body><h1 id="pageMark">DIRTY_NATIVE</h1>
                <script>
                    window.__confirmCalls = 0;
                    window.__allowLeave = false;
                    window.__dhIsDirty = () => true;
                    window.__dhConfirmLeave = async () => { window.__confirmCalls += 1; return window.__allowLeave; };
                </script>
            </body></html>`);
        }
        res.statusCode = 404;
        res.end('not found');
    }).listen(0, '127.0.0.1');

    await new Promise(resolve => server.once('listening', resolve));
    const win = new BrowserWindow({ show: false, width: 900, height: 640, webPreferences: { sandbox: true, backgroundThrottling: false } });
    let willPreventUnload = 0;
    let aiopsClicked = false;
    let beforeUnloadFired = 0;
    const errors = [];
    win.webContents.on('will-prevent-unload', () => { willPreventUnload += 1; });
    win.webContents.on('console-message', (_e, level, msg) => {
        if (msg === 'AIOPS_CLICKED') aiopsClicked = true;
        if (msg === 'AIOPS_BEFOREUNLOAD_FIRED') beforeUnloadFired += 1;
        if (level === 3) errors.push(msg);
    });
    const run = code => win.webContents.executeJavaScript(code, true);
    const waitFor = async (check, label, ms = 6000) => {
        const end = Date.now() + ms;
        while (!(await check())) {
            if (Date.now() > end) throw new Error(`Timed out waiting for: ${label}`);
            await sleep(40);
        }
    };
    const clickInsideApp = async () => {
        aiopsClicked = false;
        win.webContents.sendInputEvent({ type: 'mouseDown', x: 300, y: 260, button: 'left', clickCount: 1 });
        win.webContents.sendInputEvent({ type: 'mouseUp', x: 300, y: 260, button: 'left', clickCount: 1 });
        await waitFor(() => aiopsClicked, 'inner aiops-report button clicked');
    };

    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    await waitFor(() => run('Boolean(window.HomeToolFrame)'), 'HomeToolFrame ready');

    // 1. 打开 AiOps-Report 并模拟真实用户点击（触发 sticky user activation）
    await run(`window.HomeToolFrame.open('/tools/aiops-report'); void 0;`);
    await waitFor(() => reportHits === 1, 'aiops-report loaded');
    await sleep(300);
    await clickInsideApp();

    // 2. 点击刷新按钮：不应被 beforeunload 拦截，服务器应收到第 2 次请求
    await run(`document.querySelector('#v2ToolFrame [data-frame-act="reload"]').click(); void 0;`);
    await waitFor(() => reportHits === 2, 'aiops-report reloaded');
    await sleep(300);
    await clickInsideApp();

    // 3. 关闭 AiOps-Report，再打开 HostedAppTestKit：必须真正加载 HostedAppTestKit（而非卡在 AiOps-Report）
    const histBeforeClose = await run('history.length');
    await run(`window.HomeToolFrame.close(); void 0;`);
    await waitFor(() => run('!window.HomeToolFrame.isOpen()'), 'tool frame closed');
    await run(`window.HomeToolFrame.open('/tools/hostedapptestkit'); void 0;`);
    await waitFor(
        () => run(`document.querySelector('#v2ToolFrame iframe')?.contentDocument?.getElementById('pageMark')?.textContent === 'HOSTED_APP_TESTKIT'`),
        'HostedAppTestKit loaded after closing AiOps-Report'
    );
    assert.equal(testkitHits, 1);

    // 4. 再次打开 AiOps-Report 并点击激活，不关闭直接切换普通菜单 /sla：必须真正切到 SLA
    await run(`window.HomeToolFrame.open('/tools/aiops-report'); void 0;`);
    await waitFor(() => reportHits === 3, 'aiops-report reopened');
    await sleep(300);
    await clickInsideApp();
    const histBeforeSwitch = await run('history.length');
    await run(`window.HomeToolFrame.open('/sla'); void 0;`);
    await waitFor(
        () => run(`document.querySelector('#v2ToolFrame iframe')?.contentDocument?.getElementById('pageMark')?.textContent === 'SLA_DASHBOARD'`),
        'SLA loaded directly from AiOps-Report'
    );
    assert.equal(slaHits, 1);
    const histAfterSwitch = await run('history.length');
    assert.equal(histAfterSwitch, histBeforeSwitch + 1, 'iframe swap must not add extra history entries beyond pushState');

    // 5. 同源工具的 __dhIsDirty / __dhConfirmLeave 拦截仍正常工作
    await run(`window.HomeToolFrame.open('/dirty-native'); void 0;`);
    await waitFor(
        () => run(`document.querySelector('#v2ToolFrame iframe')?.contentDocument?.getElementById('pageMark')?.textContent === 'DIRTY_NATIVE'`),
        'dirty native page loaded'
    );
    await run(`window.HomeToolFrame.open('/sla'); void 0;`);
    await sleep(250);
    assert.equal(
        await run(`document.querySelector('#v2ToolFrame iframe')?.contentDocument?.getElementById('pageMark')?.textContent`),
        'DIRTY_NATIVE',
        'cancelling __dhConfirmLeave keeps dirty native tool open'
    );
    assert.equal(await run(`document.querySelector('#v2ToolFrame iframe')?.contentWindow?.__confirmCalls`), 1);
    await run(`document.querySelector('#v2ToolFrame iframe').contentWindow.__allowLeave = true; window.HomeToolFrame.open('/sla'); void 0;`);
    await waitFor(
        () => run(`document.querySelector('#v2ToolFrame iframe')?.contentDocument?.getElementById('pageMark')?.textContent === 'SLA_DASHBOARD'`),
        'confirming __dhConfirmLeave navigates cleanly'
    );

    assert.equal(willPreventUnload, 0, 'zero Electron will-prevent-unload blocks during tool close/switch/reload');
    assert.equal(beforeUnloadFired, 0, 'replacing iframe avoids firing nested beforeunload prompts');
    assert.deepEqual(errors.filter(m => !/favicon/.test(m)), []);
    console.log('tool-frame beforeunload isolation ok', { reportHits, testkitHits, slaHits, histBeforeClose, histAfterSwitch });
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(0);
}).catch(error => {
    console.error(error);
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(1);
});
