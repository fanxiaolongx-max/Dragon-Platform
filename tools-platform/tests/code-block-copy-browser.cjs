// Run: node_modules/.bin/electron tests/code-block-copy-browser.cjs
// 聊天代码块的复制按钮：复制原文、长命令横向滚动时按钮不动、无 Clipboard API 时也能复制、明暗主题与手机宽度可用
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path');
const { app, BrowserWindow, clipboard } = require('electron');
const root = path.join(__dirname, '../frontend'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-copy-'));
app.setPath('userData', path.join(temp, 'profile'));
let win, server;
app.whenReady().then(async () => {
    server = http.createServer((req, res) => {
        const url = req.url.split('?')[0];
        if (url === '/') return res.setHeader('content-type', 'text/html; charset=utf-8').end(`<!doctype html><html class="platform-home" data-theme="dark"><head>${['shared', 'dragon-claw', 'home-shell', 'desktop-agents'].map(name => `<link rel="stylesheet" href="/css/${name}.css">`).join('')}<style>body{margin:0;background:#0b1220}html[data-theme=light] body{background:#fff}#box{padding:20px;max-width:760px}</style></head><body><div id="box" class="dc-msg dc-msg--ai"><div class="dc-msg-main"><div class="dc-msg-body"></div></div></div></body></html>`);
        const file = path.join(root, url);
        if (!/^\/(css|js)\//.test(url) || !fs.existsSync(file)) return res.setHeader('content-type', 'application/json').end('{}');
        res.setHeader('content-type', url.endsWith('.css') ? 'text/css' : 'text/javascript').end(fs.readFileSync(file));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    win = new BrowserWindow({ show: false, width: 820, height: 420, webPreferences: { offscreen: true } });
    await win.loadURL(`http://127.0.0.1:${server.address().port}/`);
    const run = code => win.webContents.executeJavaScript(code, true), wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const shot = async name => fs.writeFileSync(path.join(process.env.SHOT_DIR || temp, `code-${name}.png`), (await win.webContents.capturePage()).toPNG());
    await run(`new Promise((ok,no)=>{const s=document.createElement('script');s.src='/js/shared/ai-assistant.js';s.onload=()=>ok(true);s.onerror=no;document.head.append(s)})`);
    const short = 'cd "/tmp/a & b" && echo <ok>', long = `node scripts/run.js ${'--flag value '.repeat(20)}| tr -d '\\n'\n  second line`;
    await run(`document.querySelector('.dc-msg-body').innerHTML=ToolsAIAssistant.renderMarkdown(${JSON.stringify(`运行：\n\n\`\`\`bash\n${short}\n\`\`\`\n\n\`\`\`bash\n${long}\n\`\`\`\n\n完成\n\n\`\`\`\n\`\`\``)});void 0`);
    assert.equal(await run(`document.querySelectorAll('.ai-code-copy').length`), 2, 'an empty block has no copy button');
    await wait(700); // 等消息入场动画结束
    const before = clipboard.readText();
    try {
        const press = async (index, expected) => {
            clipboard.writeText('unchanged');
            await run(`document.querySelectorAll('.ai-code-copy')[${index}].click()`);
            await wait(120);
            assert.equal(clipboard.readText(), expected);
            assert.equal(await run(`document.querySelectorAll('.ai-code-copy')[${index}].getAttribute('aria-label')`), '已复制');
        };
        win.focus(); win.webContents.focus();
        await press(0, short);
        await shot('dark');
        const spot = `(()=>{const b=document.querySelectorAll('.ai-code-copy')[1].getBoundingClientRect(),p=document.querySelectorAll('.ai-code pre')[1],r=p.getBoundingClientRect();return {left:b.left,inside:b.right<=r.right&&b.top>=r.top,scrolls:p.scrollWidth>p.clientWidth}})()`;
        const first = await run(spot);
        assert.ok(first.inside && first.scrolls);
        await run(`document.querySelectorAll('.ai-code pre')[1].scrollLeft=400;void 0`);
        assert.equal((await run(spot)).left, first.left, 'the button stays put while code scrolls');
        await run(`Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true});void 0`);
        await press(1, long);
        await wait(1700);
        assert.equal(await run(`document.querySelectorAll('.ai-code-copy')[1].getAttribute('aria-label')`), '复制代码');
    } finally { clipboard.writeText(before); }
    await run(`document.documentElement.dataset.theme='light';void 0`); await wait(250); await shot('light');
    win.setSize(390, 420); await wait(250);
    assert.ok(await run(`document.documentElement.scrollWidth<=innerWidth`), 'no page overflow on a phone-width screen');
    await shot('narrow');
    console.log('PASS: code blocks copy exact text, keep the button fixed while scrolling, and work without the Clipboard API.');
    win.destroy(); server.close(); app.exit(0);
}).catch(error => { console.error(error); win?.destroy(); server?.close(); app.exit(1); });
