// node_modules/.bin/electron --disable-gpu tests/desktop-main-window-browser.cjs
// Native mouse audit (macOS + Peekaboo): NATIVE_WINDOW_AUDIT=1 NATIVE_MAC=1 node_modules/.bin/electron tests/desktop-main-window-browser.cjs
// 桌面端主窗口（desktop-main-window.js + frontend/js/shared/desktop-window.js）：Windows 外观（左上角三个按钮）、
// 拖动区、最大化 / 还原 / 最小化、关闭隐藏到托盘、浏览器快捷键无效、站外链接不在窗口内打开。全部用临时配置与本地页面。
if (!process.env.NATIVE_MAC) process.env.TOOLS_DESKTOP_WIN_CHROME = '1';
const electron = require('electron');
const { app } = electron;
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dragon-main-window-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const opened = [];
electron.shell.openExternal = async url => { opened.push(url); };   // 不真的打开系统浏览器
const { createMainWindowController } = require('../desktop-main-window');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) {
    for (let i = 0; i < 200; i++) { if (await fn()) return; await wait(40); }
    throw new Error('Timed out: ' + label);
}
const timeout = setTimeout(() => { console.error('Main window test timed out'); app.exit(1); }, 60000);
let quitting = false;

app.whenReady().then(async () => {
    const web = express();
    const frontend = path.join(__dirname, '../frontend');
    const page = title => `<!doctype html><html class="platform-home" lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
        <link rel="stylesheet" href="/css/home-shell.css"></head>
        <body><aside class="home-sidebar" style="position:fixed;left:0;top:0;bottom:0;width:240px;background:#f7f7f8">
        <div class="v2-side-top"><div class="v2-side-tools"><button class="v2-icon-btn" id="sideBtn">▤</button></div></div></aside>
        <main style="margin-left:240px;padding:60px"><h1 id="title">${title}</h1><input id="field" value="text"><a id="out" href="https://example.com/">out</a></main>
        <script src="/js/shared/desktop-window.js"></script></body></html>`;
    web.get('/', (_req, res) => res.send(page('home')));
    web.get('/second', (_req, res) => res.send(page('second')));
    web.use(express.static(frontend));
    const server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}/`;

    const prompts = [];
    let logViews = 0;
    electron.dialog.showMessageBox = async (_owner, options) => {
        prompts.push(options);
        return options.type === 'question' ? { response: 0, checkboxChecked: true } : { response: 1 };
    };
    const controller = createMainWindowController({
        desktop: { refreshMenu() {}, logs() { logViews++; }, isEnglish: () => false },
        getBaseUrl: () => base,
        getIconPath: () => path.join(frontend, 'assets/icon-windows.png'),
        statePath: path.join(temp, 'main-window-state.json'),
        isQuitting: () => quitting,
        preloadPath: path.join(__dirname, '../electron-preload.js')
    });
    controller.registerIpc();
    assert.equal(controller.open('/'), true);
    const win = () => controller.window;
    await until(() => win() && win().isVisible() && !win().webContents.isLoading(), 'window shown');
    const js = code => win().webContents.executeJavaScript(code);
    if (process.env.NATIVE_WINDOW_AUDIT) {
        // Native mouse input is necessary: renderer-dispatched events cannot drag a native window.
        const { promisify } = require('node:util');
        const run = promisify(require('node:child_process').execFile);
        await until(() => js('document.documentElement.classList.contains("is-desktop-app")'), 'desktop drag styles');
        win().setBounds({ x: 100, y: 100, width: 1000, height: 700 });
        win().show();win().focus();await wait(250);
        const mouse = async (command, args) => { await run('peekaboo', [command, ...args, '--pid', String(process.pid), '--json']);await wait(350); };
        for (const [context, y] of [['home',22], ['chat',22], ['hub',22], ['graph',22]]) {
            await js(`document.body.classList.toggle('v2-hub-open',${context==='hub'});document.body.classList.toggle('dc-chatting',${context==='chat'});document.querySelector('.ai-kg-overlay')?.remove();${context==='graph' ? "document.body.insertAdjacentHTML('beforeend','<div class=\"ai-kg-overlay\" style=\"position:fixed;inset:0\"></div>')" : ''}`);
            const before = win().getBounds();
            await mouse('drag', ['--from-coords', `${before.x+500},${before.y+y}`, '--to-coords', `${before.x+560},${before.y+y+40}`, '--duration', '600']);
            const moved = win().getBounds();
            assert.ok(Math.abs(moved.x-before.x)>20 || Math.abs(moved.y-before.y)>20, context+' native drag moves window');
            await mouse('click', ['--coords', `${moved.x+500},${moved.y+y}`, '--double']);
            await until(() => win().isMaximized(), context+' native double click maximizes');
            const maximized=win().getBounds();
            await mouse('click', ['--coords', `${maximized.x+500},${maximized.y+y}`, '--double']);
            await until(() => !win().isMaximized(), context+' second native double click restores');
        }
        console.log('PASS: native top strip drag, double-click maximize, double-click restore; '+(process.env.NATIVE_MAC?'macOS':'Windows chrome on macOS'));
        quitting=true;controller.destroy();server.close();clearTimeout(timeout);app.exit(0);return;
    }
    await until(() => js('!!document.querySelector(".desktop-controls")'), 'controls rendered');

    // 外观：Windows 外观的右上角三个按钮、拖动区与可点区域
    assert.deepEqual(await js('[...document.querySelectorAll(".desktop-controls button")].map(b => b.dataset.act)'), ['zoom', 'minimize', 'maximize', 'close']);
    assert.equal(await js('document.documentElement.classList.contains("desktop-win")'), true);
    assert.equal(await js('getComputedStyle(document.querySelector(".v2-side-tools")).webkitAppRegion || getComputedStyle(document.querySelector(".v2-side-tools")).getPropertyValue("-webkit-app-region")'), 'drag');
    assert.equal(await js('getComputedStyle(document.getElementById("sideBtn")).getPropertyValue("-webkit-app-region")'), 'no-drag');
    assert.equal(await js('getComputedStyle(document.querySelector(".desktop-controls")).getPropertyValue("-webkit-app-region")'), 'no-drag');
    for (const mode of ['', 'dc-chatting', 'v2-hub-open', 'v2-tool-open']) {
        const region = await js(`(() => { document.body.className=${JSON.stringify(mode)};
            const strip=document.querySelector('.desktop-drag');
            return {display:getComputedStyle(strip).display,region:getComputedStyle(strip).getPropertyValue('-webkit-app-region'),hit:document.elementFromPoint(innerWidth/2,4)===strip}; })()`);
        assert.notEqual(region.display, 'none', mode+' keeps its top drag strip');
        assert.equal(region.region,'drag');
        assert.equal(region.hit,true,mode+' top strip stays above page content');
    }
    // 对话中标题栏上方的留白（10–28px）同样可拖，与欢迎页一致；进入工具中心等页面时让给各自的拖动区
    for (const [mode, expected] of [['', true], ['dc-chatting', true], ['dc-chatting v2-side-collapsed', true], ['v2-hub-open', false], ['v2-tool-open', false]]) {
        const gutter = await js(`(() => { document.body.className=${JSON.stringify(mode)};
            const strip=document.querySelector('.desktop-drag-welcome'),after=getComputedStyle(strip,'::after');
            return {display:after.display,region:after.getPropertyValue('-webkit-app-region'),top:parseFloat(after.top),bottom:parseFloat(after.top)+parseFloat(after.height)}; })()`);
        assert.equal(gutter.display !== 'none', expected, (mode || 'welcome') + ' title gutter drag region');
        if (expected) { assert.equal(gutter.region, 'drag'); assert.ok(gutter.top <= 10 && gutter.bottom >= 28, (mode || 'welcome') + ' gutter reaches the chat header'); }
    }
    // 右侧边栏（工作区 / 桌面 Agent 会话 / 文件预览）与浮动预览：自己的按钮都在窗口三键下方，不再挨着或被盖住
    const sideBar = await js(`(() => {
        document.body.insertAdjacentHTML('beforeend','<aside class="home-workspace-panel" id="sidePanel" style="position:fixed;top:0;right:0;bottom:0;width:320px;box-sizing:border-box"><header style="display:flex;justify-content:space-between"><b>工作区</b><button id="panelClose">×</button></header></aside><section class="ai-file-preview ai-file-preview--floating" id="floatPreview" style="position:fixed;right:16px;width:300px;bottom:18px"><header><button id="previewClose">×</button></header></section>');
        const controls=document.querySelector('.desktop-controls').getBoundingClientRect();
        const below=id=>document.getElementById(id).getBoundingClientRect().top>=controls.bottom+4;
        const caption=getComputedStyle(document.getElementById('sidePanel'),'::before').getPropertyValue('-webkit-app-region');
        const result={panelClose:below('panelClose'),previewClose:below('previewClose'),caption};
        document.getElementById('sidePanel').remove();document.getElementById('floatPreview').remove();
        return result; })()`);
    assert.equal(sideBar.panelClose, true, 'side panel close sits below the window buttons');
    assert.equal(sideBar.previewClose, true, 'floating file preview starts below the window buttons');
    assert.equal(sideBar.caption, 'drag', 'the reserved side panel caption row drags the window');
    await js('document.body.className=""');
    const hit = await js(`(() => { const b=document.getElementById('sideBtn'),r=b.getBoundingClientRect();return [r.top+1,r.top+r.height/2,r.bottom-1].every(y=>b.contains(document.elementFromPoint(r.x+r.width/2,y))); })()`);
    assert.equal(hit,true,'the entire sidebar button is clickable, including its top edge');

    const rect = await js('JSON.stringify(document.querySelector(".desktop-controls").getBoundingClientRect())');
    const box = JSON.parse(rect);
    const winW = await js('window.innerWidth');
    assert.ok(box.right >= winW - 5 && box.top < 40, `controls at top-right: ${rect}, innerWidth: ${winW}`);
    const shot = await win().webContents.capturePage();
    fs.writeFileSync(path.join(temp, 'main-window.png'), shot.toPNG());

    // 最大化 / 还原（按钮图标与提示跟着变）、最小化
    await js('document.querySelector("[data-act=maximize]").click()');
    await until(() => win().isMaximized(), 'maximized');
    await until(() => js('document.querySelector("[data-act=maximize]").title === "还原"'), 'restore label');
    await js('document.querySelector("[data-act=maximize]").click()');
    await until(() => !win().isMaximized(), 'restored');
    await until(() => js('document.querySelector("[data-act=maximize]").title === "最大化"'), 'maximize label');
    await js('document.querySelector("[data-act=minimize]").click()');
    await until(() => win().isMinimized(), 'minimized');
    win().restore();
    await until(() => !win().isMinimized(), 'restored from minimize');

    // 浏览器快捷键无效：刷新 / 开发者工具
    await js('window.__marker = 42');
    for (const [keyCode, modifiers] of [['R', ['control']], ['F5', []], ['I', ['control', 'shift']], ['F12', []]]) {
        win().webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
        win().webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    }
    await wait(400);
    assert.equal(await js('window.__marker'), 42, 'page was not reloaded');
    assert.equal(win().webContents.isDevToolsOpened(), false);

    // 站外链接：不在窗口内跳转，交给系统浏览器
    await js('document.getElementById("out").click()');
    await until(() => opened.includes('https://example.com/'), 'external link handed to system browser');
    assert.equal(new URL(win().webContents.getURL()).origin, new URL(base).origin);

    win().webContents.emit('did-fail-load', {}, -3, '', '', true);
    win().webContents.emit('did-fail-load', {}, -2, '', '', false);
    assert.equal(prompts.length, 0);
    win().webContents.emit('did-fail-load', {}, -2, '', '', true);
    await until(() => logViews === 1, 'main frame recovery');
    // 关闭 = 隐藏到托盘；再次打开回到窗口并显示指定页面
    await js('document.querySelector("[data-act=close]").click()');
    await until(() => !win().isVisible(), 'hidden on close');
    assert.ok(controller.window, 'window kept alive in tray');
    controller.open('/second');
    await until(() => win().isVisible() && js('document.getElementById("title")?.textContent === "second"'), 'reopened on second page');

    assert.equal(controller.closeAction, 'hide');
    assert.equal(prompts.length, 2);
    win().close();
    await until(() => !win().isVisible(), 'remember hide');
    assert.equal(prompts.length, 2);
    controller.setCloseAction('ask');
    // 位置与大小记下来
    await wait(600);
    const saved = JSON.parse(fs.readFileSync(path.join(temp, 'main-window-state.json'), 'utf8'));
    assert.equal(saved.closeAction, 'ask');
    assert.ok(saved.bounds && saved.bounds.width >= 900);

    quitting = true;
    controller.destroy();
    server.close();
    clearTimeout(timeout);
    console.log(`desktop main window ok — screenshot: ${path.join(temp, 'main-window.png')}`);
    app.exit(0);
}).catch(error => {
    console.error(error);
    app.exit(1);
});
