/* node_modules/.bin/electron tests/sla-import-progress-browser.cjs
 * 自动导入期间进度真实推进且页面不长时间冻结；重新打开页面能看到数据是何时导入的；
 * 另一个浏览器（例如桌面客户端）导入了更新的一批时给出提示并能一键加载。 */
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-import-progress-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
app.setPath('userData', path.join(temp, 'profile'));
const watchdog = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 60000);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, failed = false;

async function shot(win, name) {
    if (process.env.SHOT_DIR) fs.writeFileSync(path.join(process.env.SHOT_DIR, name + '.png'), (await win.webContents.capturePage()).toPNG());
}

app.whenReady().then(async () => {
    const web = express();
    web.use(express.json({ limit: '200mb' }));
    web.get(/^\/js\/shared\/platform-(?:core|dialogs|settings-controller|alerts|services|tool-updates|runtime)\.js$/, (_, res) => res.type('js').send(''));
    web.use('/api/upload', require('../backend/routes/upload'));
    web.use('/api/sla', require('../backend/routes/sla'));
    web.use('/api/uiv-auto-import', require('../backend/routes/uiv-auto-import'));
    web.use(express.static(path.join(__dirname, '../frontend')));
    server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = 'http://127.0.0.1:' + server.address().port, token = 'b'.repeat(32);

    async function stage(session, marker, rowsPerFile) {
        for (const name of ['PBI_自动抓取-详单-SR_Latest', 'PBI_自动抓取-风险详单_Latest', 'PBI_自动抓取-汇总_Latest']) {
            const rows = Array.from({ length: rowsPerFile }, (_, i) => ({
                task_id: marker + i, sr_status_name: 'Open', risk_status: '处理中', open_date: '2026-10-01 10:00', exp_close_date: '2026-12-30 10:00',
                ...Object.fromEntries(Array.from({ length: 20 }, (_, c) => ['field_' + c, `内容 ${i} ${c} description`]))
            }));
            const response = await fetch(`${base}/api/uiv-auto-import/${session}/datasets?token=${token}`, {
                method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: name + '.csv', rows })
            });
            assert.equal(response.ok, true);
        }
    }
    function open(partition) {
        const win = new BrowserWindow({ show: false, width: 1280, height: 850, webPreferences: { partition, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
        win.run = (fn, ...args) => win.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true);
        win.until = async fn => { for (let i = 0; i < 400; i++) { const value = await win.run(fn).catch(() => null); if (value) return value; await wait(40); } throw new Error('Timeout: ' + fn); };
        return win;
    }
    const importUrl = session => `${base}/pages/sla.html?uivImportSession=${session}&uivImportToken=${token}&targetMonth=12`;
    const status = session => fetch(`${base}/api/uiv-auto-import/${session}/status?token=${token}`).then(res => res.json()).then(body => body.status);

    // 清单与按数据集取数
    const first = 'a'.repeat(32);
    await stage(first, 'web-', 3000);
    const list = await fetch(`${base}/api/uiv-auto-import/${first}?token=${token}&rows=0`).then(res => res.json());
    assert.ok(list.datasets.every(dataset => !('rows' in dataset) && dataset.rowCount === 3000));
    const dataset = await fetch(`${base}/api/uiv-auto-import/${first}/datasets/${list.datasets[0].id}?token=${token}`).then(res => res.json());
    assert.equal(dataset.rows.length, 3000);
    assert.equal((await fetch(`${base}/api/uiv-auto-import/${first}/datasets/${list.datasets[0].id}?token=${'c'.repeat(32)}`)).status, 403);

    // 网页端导入
    const browser = open('web');
    browser.loadURL(importUrl(first));
    const seen = [];
    for (let i = 0; i < 600 && await status(first) !== 'completed'; i++) {
        // 在页面里逐条记录：靠定时来看，机器忙时会漏掉中间几步
        const states = await browser.run(() => {
            if (!window.progressSeen) {
                window.progressSeen = [];
                const note = () => {
                    const text = document.querySelector('#platformStartup .startup-message')?.textContent;
                    if (text && window.progressSeen.at(-1)?.text !== text) window.progressSeen.push({ percent: parseInt(document.querySelector('#platformStartup .startup-progress-label strong')?.textContent, 10), text });
                };
                new MutationObserver(note).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
                note();
            }
            return window.progressSeen;
        }).catch(() => null);
        if (states?.length) seen.splice(0, seen.length, ...states);
        if (!seen.shot && /分析明细/.test(seen.at(-1)?.text)) { seen.shot = true; await shot(browser, 'startup-progress'); }
    }
    seen.splice(0, seen.length, ...await browser.run(() => window.progressSeen || []));
    assert.ok(seen.filter(item => item.percent > 0).length >= 3, JSON.stringify(seen));
    assert.ok(seen.every((item, i) => !i || item.percent >= seen[i - 1].percent), 'progress never goes backwards: ' + JSON.stringify(seen));
    assert.ok(seen.some(item => /行|rows/.test(item.text)), 'row counts are reported');
    await browser.until(() => !document.querySelector('.sla-import-progress') && document.querySelectorAll('.section-card').length === 3);
    assert.equal(await browser.run(() => Boolean(document.getElementById('sla-restored-note'))), false, 'a fresh import is not a restore');

    // 进度卡片（启动画面之外）中英文与窄屏
    await browser.run(() => { SLAImportProgress.begin(['receive', 'archive', 'parse', 'analyze', 'metrics', 'save']); SLAImportProgress.stage('analyze', .5, '4,500 / 9,000 行'); });
    await wait(500);
    assert.equal(await browser.run(() => getComputedStyle(document.getElementById('main-wrapper')).display), 'none');
    assert.equal(await browser.run(() => document.querySelector('.sla-import-progress-percent').textContent), '62%');
    await browser.run(() => document.querySelector('.sla-import-progress').scrollIntoView({ block: 'center' }));
    await shot(browser, 'progress-card');
    await browser.run(() => SLAImportProgress.finish());

    // 重新打开：恢复并标注导入时间
    const small = 'd'.repeat(32);
    await stage(small, 'web-small-', 20);
    await browser.loadURL(importUrl(small));
    for (let i = 0; i < 300 && await status(small) !== 'completed'; i++) await wait(40);
    await browser.loadURL(base + '/pages/sla.html');
    const note = await browser.until(() => document.getElementById('sla-restored-note')?.textContent);
    assert.match(note, /数据导入于 2026|imported /);
    assert.match(note, /自动抓取|automatic capture/);
    await wait(400);
    assert.equal(await browser.run(() => Boolean(document.getElementById('sla-newer-import'))), false, 'its own import is already the latest');

    // 桌面客户端（独立的浏览器存储）又导入一批
    const desktop = open('desktop'), second = 'e'.repeat(32);
    await stage(second, 'desktop-', 30);
    await desktop.loadURL(importUrl(second));
    for (let i = 0; i < 300 && await status(second) !== 'completed'; i++) await wait(40);
    await browser.loadURL(base + '/pages/sla.html');
    await browser.until(() => document.querySelector('#sla-newer-import button') && !document.getElementById('platformStartup'));
    assert.ok(await browser.run(() => AppState.sr.globalData[0].task_id.startsWith('web-small-')), 'nothing is replaced without the click');
    await wait(1200);
    console.log(JSON.stringify(await browser.run(() => ({ y: scrollY, h: innerHeight, max: document.documentElement.scrollHeight, boxes: ['summary-nav-area', 'sla-restored-note', 'sla-newer-import', 'main-wrapper'].map(id => { const b = document.getElementById(id).getBoundingClientRect(); return [id, Math.round(b.top), Math.round(b.bottom)]; }) }))));
    assert.ok(await browser.run(() => ['sla-restored-note', 'sla-newer-import'].every(id => { const box = document.getElementById(id).getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; })), 'both notes are visible without scrolling');
    await shot(browser, 'restored-and-newer');
    await browser.run(() => { window.ToolsI18n?.setLanguage?.('en-US'); });
    assert.match(await browser.run(() => document.getElementById('sla-newer-import').textContent), /newer import/);
    // 点下去当场就要有进度，不能等服务器上的文件读完才出现
    assert.equal(await browser.run(() => { document.querySelector('#sla-newer-import button').click(); return Promise.resolve().then(() => document.querySelector('.sla-import-progress-label')?.textContent || ''); }).then(text => /从服务器读取表格|Reading tables from the server/.test(text)), true, 'progress shows right after the click');
    await browser.until(() => AppState.sr?.globalData?.[0]?.task_id?.startsWith('desktop-') && !document.getElementById('sla-newer-import'));
    console.log('PASS: measured progress, import time on restore, and one-click loading of a newer desktop import.');
}).catch(error => { console.error(error); failed = true; }).finally(async () => {
    clearTimeout(watchdog);
    BrowserWindow.getAllWindows().forEach(win => win.destroy());
    if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await wait(500); // 快照保存后的后台清理用到数据库，等它结束再关
    await require('../backend/models/app-db').closeDatabase().catch(() => {});
    await require('../backend/models/tenant-sqlite-pool').closeAll().catch(() => {});
    app.exit(failed ? 1 : 0);
});
