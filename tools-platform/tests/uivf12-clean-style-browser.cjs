/* node_modules/.bin/electron tests/uivf12-clean-style-browser.cjs
 * 数据抓取页与数据导入页同一套视觉：主次按钮分明、能点的都有边框、字号不小于 12px、文字对比度达标、
 * 深色和浅色都成立、窄屏不横向溢出。UIV_OVERLAY 可指定待验证的前端目录，SHOT_DIR 输出截图。 */
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'uivf12-clean-'));
app.setPath('userData', path.join(temp, 'profile'));
const watchdog = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 90000);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, failed = false;

app.whenReady().then(async () => {
    const web = express();
    const categories = ['整改进度', '常规风险', '专项风险', 'SR 详单', '自定义分类'];
    const scripts = Array.from({ length: 14 }, (_, i) => ({ id: 's' + i, name: `PBI_自动抓取-${['区域整改明细', '风险详单', 'SR 详单'][i % 3]}_${i}`, category: categories[i % 5], uivCode: '{"Name":"x","Commands":[]}', consoleCode: 'void 0', requestUrl: 'https://example.com/api', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }));
    categories.push('专题分析');
    scripts.push(...require('../backend/models/uiv-capture-extras').listBuiltinCaptureScripts());
    web.get(/^\/js\/shared\/platform-(?:core|dialogs|settings-controller|alerts|services|tool-updates|runtime)\.js$/, (_, res) => res.type('js').send(''));
    web.get('/api/uiv/scripts', (_, res) => res.json({ scripts, categories }));
    web.get('/api/uiv/batch-scope', (_, res) => res.json({ excludedCategories: [], schedule: {} }));
    web.use('/api', (_, res) => res.json({}));
    if (process.env.UIV_OVERLAY) web.use(express.static(process.env.UIV_OVERLAY));
    web.use(express.static(path.join(__dirname, '../frontend')));
    server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = 'http://127.0.0.1:' + server.address().port;
    const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const run = (fn, ...args) => win.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true);
    const until = async (fn, ...args) => { for (let i = 0; i < 250; i++) { if (await run(fn, ...args).catch(() => false)) return; await wait(40); } throw new Error('Timeout: ' + fn); };
    const shot = async name => { if (process.env.SHOT_DIR) { await wait(400); fs.writeFileSync(path.join(process.env.SHOT_DIR, name + '.png'), (await win.webContents.capturePage()).toPNG()); } };

    /** 主界面里所有可见文字：字号、与实际底色的对比度；所有按钮：有边框或实底 */
    const audit = () => run(() => {
        const rgb = value => (value.match(/[\d.]+/g) || []).map(Number);
        const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
        const ground = node => { const layers = []; for (let n = node; n; n = n.parentElement) { const s = getComputedStyle(n); if (s.backgroundImage !== 'none') return null; const c = rgb(s.backgroundColor); if (c.length === 3 || c[3] > 0) layers.push(c); if (c.length === 3 || c[3] === 1) break; } return layers.reverse().reduce((base, [r, g, b, a = 1]) => [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)], [255, 255, 255]); };
        const issues = [];
        for (const node of document.querySelectorAll('.page-content *')) {
            if (!node.offsetParent || ['OPTION', 'svg'].includes(node.tagName)) continue;
            const style = getComputedStyle(node), text = [...node.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('');
            if (text) {
                if (style.fontSize !== '0px' && parseFloat(style.fontSize) < 12) issues.push(`字号 ${style.fontSize}: ${text.slice(0, 20)}`);
                const back = ground(node);
                if (back && !node.disabled) { const [a, b] = [lum(rgb(style.color)), lum(back)].sort((x, y) => y - x), ratio = (a + .05) / (b + .05); if (ratio < 4.4) issues.push(`对比度 ${ratio.toFixed(1)}: ${text.slice(0, 20)}`); }
            }
            if (node.matches('button, .btn-io') && !node.closest('.gen-log-header, .sidebar-actions, .category-actions') && style.borderTopWidth === '0px' && /rgba\(0, 0, 0, 0\)/.test(style.backgroundColor)) issues.push(`看不出是按钮: ${text || node.className}`);
        }
        return [...new Set(issues)];
    });

    await win.loadURL(base + '/pages/uivf12.html');
    await until(() => document.querySelectorAll('.category-group').length > 4 && !document.querySelector('.startup-screen:not([hidden])')?.offsetParent);
    await run(() => { document.querySelectorAll('.category-header')[1]?.click(); });
    await wait(400);
    for (const theme of ['light', 'dark']) {
        await run(value => { document.documentElement.dataset.platformTheme = value; document.body.classList.toggle('uiv-light-theme', value === 'light'); }, theme);
        await wait(350);
        await shot('uiv-' + theme);
        if (process.env.AUDIT) console.log(theme, JSON.stringify(await audit(), null, 1)); else assert.deepEqual(await audit(), [], theme);
        for (const [name, open, close] of [
            ['schedule', () => UIVCopy.openUivBatchCategoryFilter(), () => UIVCopy.closeUivBatchCategoryFilter()],
            ['analysis', () => UIVScriptAnalysis.open(), () => UIVScriptAnalysis.close()],
            ['sites', () => UIVCopy.openSiteConsoleScriptPicker(), () => document.querySelector('.uiv-site-script-dialog')?.closest('[class*=overlay],[id]')?.remove()],
            ['ai', () => UIVAIAdapter.open(), () => UIVAIAdapter.close()],
            ['plugin', () => UIVExtensionGuide.open(), () => UIVExtensionGuide.close()]
        ]) if (process.env.SHOT_DIR) { await run(open); await shot(`uiv-${theme}-${name}`); await run(close).catch(() => {}); await wait(250); }
    }
    const fills = await run(() => [...document.querySelectorAll('.page-content button')].filter(node => node.offsetParent && getComputedStyle(node).color === 'rgb(255, 255, 255)').map(node => node.textContent.trim()));
    assert.deepEqual(fills, ['运行批脚本', '一键生成生产级脚本'], '每块只有一个实底主按钮');
    await run(() => { document.documentElement.dataset.platformTheme = 'light'; document.body.classList.add('uiv-light-theme'); });
    // 内置专题脚本：双击在右侧显示代码，能复制，不能改名、删除或另存
    await run(() => [...document.querySelectorAll('.category-group')].filter(group => (group.querySelector('.script-item-builtin') !== null) !== group.classList.contains('expanded')).forEach(group => group.querySelector('.category-header').click()));
    await shot('uiv-builtin-before');
    const builtin = await run(async () => {
        const item = document.querySelector('.script-item-builtin'), copied = [];
        const original = window.UIVCopy.copyFromMemory;
        window.UIVCopy.copyFromMemory = (code, type) => copied.push([type, code.length]);
        const buttons = [...item.querySelectorAll('button')];
        buttons.forEach(button => button.click());
        window.UIVCopy.copyFromMemory = original;
        item.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        const uiv = document.getElementById('codeOutput').value, f12 = document.getElementById('consoleOutput').value;
        const compiles = [uiv, f12].every(source => { try { new Function(source); return true; } catch (_) { return false; } });
        const realFetch = window.fetch, posts = [];
        window.fetch = (url, init) => { if (init?.method === 'POST') posts.push(url); return realFetch(url, init); };
        await window.UIVSave.saveCurrentScript();
        window.fetch = realFetch;
        return { labels: buttons.map(button => button.textContent), copied: copied.every(([, size]) => size > 50000) && copied.length, uiv: uiv.length, compiles, url: document.getElementById('requestUrl').value, posts, pack: item.closest('.category-group').querySelectorAll('.cat-copy-btn').length };
    });
    assert.ok(builtin.uiv > 50000);
    delete builtin.uiv;
    assert.deepEqual(builtin, { labels: ['UIV', 'F12'], copied: 2, compiles: true, url: 'https://netcare.huawei.com/', posts: [], pack: 0 });
    await shot('uiv-builtin');
    // 响应示例的填写说明：点击才打开，悬停不打开；点外面、Esc 收起；例子不覆盖已有内容
    const guide = await run(() => {
        const $ = id => document.getElementById(id), shown = () => getComputedStyle($('responseSampleGuidePopover')).display !== 'none';
        $('responseSampleInput').value = '';
        $('responseSampleGuideTrigger').scrollIntoView({ block: 'center' });
        const box = $('responseSampleGuideTrigger').getBoundingClientRect();
        return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), shown: shown() };
    });
    const guideShown = () => run(() => getComputedStyle(document.getElementById('responseSampleGuidePopover')).display !== 'none');
    const click = () => run(() => document.getElementById('responseSampleGuideTrigger').click());
    assert.equal(guide.shown, false);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: guide.x, y: guide.y });
    await wait(300);
    assert.equal(await guideShown(), false, '悬停不打开');
    await run(() => document.getElementById('responseSampleLabel').click());
    assert.equal(await guideShown(), false, '点标题文字不打开');
    for (const theme of ['dark', 'light']) {
        await run(value => { document.documentElement.dataset.platformTheme = value; document.body.classList.toggle('uiv-light-theme', value === 'light'); }, theme);
        await click();
        assert.equal(await guideShown(), true);
        await wait(300);
        assert.deepEqual(await audit(), [], '填写说明 ' + theme);
        await shot('uiv-guide-' + theme);
        if (theme === 'dark') await run(() => document.body.click());
        else await run(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
        assert.equal(await guideShown(), false, '点外面或 Esc 收起');
    }
    await click();
    await run(() => document.querySelectorAll('.guide-example-btn')[1].click());
    assert.equal(await guideShown(), false);
    assert.ok(await run(() => document.getElementById('responseSampleInput').value.includes('chart_rep_office_detail')));
    await click();
    assert.equal(await run(() => [...document.querySelectorAll('.guide-example-btn')].every(button => button.disabled) && !document.getElementById('responseSampleGuideKeep').hidden), true);
    await shot('uiv-guide-filled');
    await run(() => UIVWorkbench.toggleGuide('responseSampleGuidePopover', false));
    // 请求 URL、请求负载的说明同样点击打开，且同时只开一处
    for (const name of ['url', 'payload']) {
        await run(value => { document.getElementById(value + 'GuideTrigger').scrollIntoView({ block: 'center' }); document.getElementById(value + 'GuideTrigger').click(); }, name);
        assert.deepEqual(await run(() => [...document.querySelectorAll('.response-sample-guide-popover.open')].map(node => node.id)), [name + 'GuidePopover']);
        { const issues = await audit(); assert.deepEqual(issues, [], name + ' 说明 ' + JSON.stringify(issues)); }
        await shot('uiv-guide-' + name);
    }
    await run(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    assert.equal(await run(() => document.querySelector('.response-sample-guide-popover.open') === null && document.activeElement.id === 'payloadGuideTrigger'), true);
    win.setSize(420, 900);
    await wait(500);
    assert.equal(await run(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await shot('uiv-narrow');
    await run(() => { document.getElementById('responseSampleGuideTrigger').scrollIntoView({ block: 'center' }); UIVWorkbench.toggleGuide('responseSampleGuidePopover', true); });
    assert.equal(await run(() => { const box = document.getElementById('responseSampleGuidePopover').getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth + 1; }), true, '窄屏说明不出界');
    await shot('uiv-guide-narrow');
    console.log('PASS');
}).catch(error => { console.error(error); failed = true; }).finally(async () => {
    clearTimeout(watchdog);
    BrowserWindow.getAllWindows().forEach(win => win.destroy());
    if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    app.exit(failed ? 1 : 0);
});
