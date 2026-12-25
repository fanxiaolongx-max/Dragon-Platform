/* node_modules/.bin/electron tests/sla-sheet-tabs-browser.cjs
 * 数据导入页：48 张表时能看出右侧还有更多，“全部表”面板能看全、能搜索、能键盘选择；
 * 按钮有可见边框，顶部指标一格一个。SLA_OVERLAY 可指定待验证的前端目录，SHOT_DIR 输出截图。 */
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-sheet-tabs-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
app.setPath('userData', path.join(temp, 'profile'));
const watchdog = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 110000);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, failed = false;

app.whenReady().then(async () => {
    const web = express();
    web.use(express.json({ limit: '200mb' }));
    web.get(/^\/js\/shared\/platform-(?:core|dialogs|settings-controller|alerts|services|tool-updates|runtime)\.js$/, (_, res) => res.type('js').send(''));
    web.use('/api/upload', require('../backend/routes/upload'));
    web.use('/api/sla', require('../backend/routes/sla'));
    web.use('/api/uiv-auto-import', require('../backend/routes/uiv-auto-import'));
    if (process.env.SLA_OVERLAY) web.use(express.static(process.env.SLA_OVERLAY));
    web.use(express.static(path.join(__dirname, '../frontend')));
    server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = 'http://127.0.0.1:' + server.address().port, token = 'b'.repeat(32);

    const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 16).replace('T', ' ');
    const session = 'a'.repeat(32), names = ['整改详单_整改', '风险详单', ...Array.from({ length: 46 }, (_, i) => ['合同交付进展', '站点验收明细', '备件周转', '巡检问题', '客户满意度回访'][i % 5] + '_' + (i + 1))];
    for (const [index, name] of names.entries()) {
        const rows = Array.from({ length: 3 + index }, (_, i) => ({ task_id: 'T' + i, ...(index === 0 ? { task_status: 'Checking', task_create_time: day(-25) } : index === 1 ? { risk_status: 'Risk Open', create_time: day(-30), ticket_close_due_date: day(2) } : { owner: '张三' + i, status: '进行中', remark: '备注 ' + i }) }));
        const response = await fetch(`${base}/api/uiv-auto-import/${session}/datasets?token=${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'PBI_自动抓取-' + name + '_Latest.csv', rows }) });
        assert.equal(response.ok, true, await response.text());
    }
    const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const errors = [];
    win.webContents.on('console-message', event => { if (event.level === 'error' && !/net::ERR|Failed to load resource/.test(event.message)) errors.push(event.message); });
    win.webContents.on('will-prevent-unload', event => event.preventDefault());
    const run = (fn, ...args) => win.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true);
    const until = async (fn, ...args) => { for (let i = 0; i < 300; i++) { if (await run(fn, ...args).catch(() => false)) return; await wait(40); } throw new Error('Timeout: ' + fn); };
    const shot = async name => { if (process.env.SHOT_DIR) { await wait(450); fs.writeFileSync(path.join(process.env.SHOT_DIR, name + '.png'), (await win.webContents.capturePage()).toPNG()); } };
    const key = (keyCode, modifiers = []) => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode, modifiers }); };
    await win.loadURL(`${base}/pages/sla.html?uivImportSession=${session}&uivImportToken=${token}&targetMonth=12`);
    await until(() => document.querySelectorAll('.sla-section-tab').length === 48 && document.querySelector('#main-wrapper .section-card table') && !document.getElementById('sla-import-progress')?.isConnected);
    await wait(500);

    // 顶部指标：每个指标是独立的一格，相邻两格之间有空隙
    await run(() => {
        window.GlobalMetrics = Object.fromEntries(Array.from({ length: 36 }, (_, i) => ['k' + i, { label: ['整改完成率', '常规风险闭环率', '专项风险超期数', 'SR 及时率'][i % 4] + (i + 1), value: i % 4 === 2 ? i : (80 + i % 20) + '%', color: i % 5 === 1 ? 'success' : i % 5 === 3 ? 'warn' : '', subMetrics: i % 6 === 0 ? [{ category: '东部', value: '90%' }] : [] }]));
        window.SLAMetrics.renderTopStickyBar();
        scrollTo(0, 0);
    });
    const metrics = await run(() => [...document.querySelectorAll('#sticky-bar-content .info-group')].slice(0, 6).map(node => { const box = node.getBoundingClientRect(), style = getComputedStyle(node); return { left: box.left, right: box.right, border: style.borderTopWidth, bg: style.backgroundColor }; }));
    metrics.forEach((box, i) => { assert.equal(box.border, '1px'); assert.notEqual(box.bg, 'rgba(0, 0, 0, 0)'); if (i) assert.ok(box.left - metrics[i - 1].right >= 6, '指标之间要有空隙'); });
    await shot('import-page');

    // 能点的都有可见边框
    const plain = await run(() => [...document.querySelectorAll('.system-actions .sys-btn, .upload-single .upload-btn, .upload-cache-clear, .filter-btn, .search-container .action-btn, .sla-all-sheets')].filter(node => node.offsetParent && getComputedStyle(node).borderTopWidth === '0px').map(node => node.textContent.trim()));
    assert.deepEqual(plain, []);

    // 标签条：名称去掉公共前后缀，右侧有渐隐和箭头
    const tabs = await run(() => { const row = document.querySelector('.sla-tabs-row'); return { names: [...row.querySelectorAll('.tab-name')].map(node => node.textContent), title: row.querySelectorAll('.sla-section-tab')[3].title, left: row.classList.contains('more-left'), right: row.classList.contains('more-right'), all: row.querySelector('.sla-all-sheets').textContent, steps: [...row.querySelectorAll('.sla-tabs-step')].map(node => [node.hidden, node.disabled]) }; });
    assert.equal(tabs.all, '全部 48 张表');
    assert.ok(tabs.names.includes('站点验收明细_2') && tabs.names.every(name => !/自动抓取|Latest|独立表/.test(name)), tabs.names.slice(0, 5).join());
    assert.match(tabs.title, /自动抓取/);
    assert.deepEqual([tabs.left, tabs.right, tabs.steps], [false, true, [[false, true], [false, false]]]);
    await run(() => document.querySelector('.sla-tabs-step[data-step="1"]').click());
    await until(() => document.querySelector('.sla-tabs-row').classList.contains('more-left') && document.querySelector('.sla-section-tabs').scrollLeft > 300);

    // 面板：分组、行数、搜索、回车选中，选中的标签滚进可视区
    await run(() => document.querySelector('.sla-all-sheets').click());
    const panel = await run(() => { const node = document.querySelector('.sla-sheet-panel'), box = node.getBoundingClientRect(); return { items: node.querySelectorAll('.sla-sheet-item').length, groups: [...node.querySelectorAll('h4')].map(h => h.textContent), focused: document.activeElement === node.querySelector('input'), inside: box.left >= 0 && box.right <= innerWidth, top: document.elementFromPoint(box.left + 40, box.bottom - 40)?.closest('.sla-sheet-panel') === node }; });
    await shot('sheet-panel');
    assert.deepEqual(panel, { items: 48, groups: ['风险监控 2', '独立表 46'], focused: true, inside: true, top: true });
    await shot('sheet-panel');
    await win.webContents.insertText('巡检 44');
    await until(() => document.querySelectorAll('.sla-sheet-item').length === 1);
    await shot('sheet-search');
    key('Return');
    await until(() => document.querySelector('.sla-section-tab.active .tab-name').textContent === '巡检问题_44');
    const chosen = await run(() => { const strip = document.querySelector('.sla-section-tabs').getBoundingClientRect(), tab = document.querySelector('.sla-section-tab.active').getBoundingClientRect(), id = document.querySelector('.sla-section-tab.active').dataset.secId; return { visible: tab.left >= strip.left && tab.right <= strip.right, open: !!document.querySelector('.sla-sheet-panel'), shown: document.getElementById('section-' + id).style.display }; });
    assert.deepEqual(chosen, { visible: true, open: false, shown: '' });
    await run(() => document.querySelector('.sla-all-sheets').click());
    assert.equal(await run(() => document.querySelector('.sla-sheet-item[aria-current] .name').textContent), '巡检问题_44');
    await win.webContents.insertText('不存在的表');
    await until(() => /没有找到/.test(document.querySelector('.sla-sheet-list').textContent));
    key('Escape');
    await until(() => !document.querySelector('.sla-sheet-panel') && document.activeElement.classList.contains('sla-all-sheets'));
    await run(() => scrollTo(0, 0));
    await shot('sheet-chosen');

    // 点指标跳到取数的那张表：本表、跨表（按匹配行找）、子指标来源表；展开的数据舱不能盖住表头
    const jump = await run(() => {
        const ids = Object.fromEntries([...document.querySelectorAll('.sla-section-tab')].map(tab => [tab.querySelector('.tab-name').textContent, tab.dataset.secId]));
        const rule = (id, extra) => ({ id, label: id, type: 'count', colX: 'task_id', valY: 'T', colZ: 'task_id', valK: '[非空]', ...extra });
        window.AppState[ids['备件周转_3']].customMetrics = [rule('own'), rule('cross', { scope: 'all', colX: 'risk_status', valY: 'Risk Open', colZ: 'risk_status' }), rule('parent', { subMetrics: [rule('child', { category: '来源', sourceSecId: ids['巡检问题_9'] })] })];
        window.SLAMetrics.evaluateAllMetrics();
        return ids['备件周转_3'];
    });
    const active = () => run(() => document.querySelector('.sla-section-tab.active .tab-name').textContent);
    const metric = id => `[data-metric-key="${jump}_${id}"]`;
    await run(() => document.getElementById('btn-expand-metrics').click());
    for (const [selector, name] of [[metric('own') + ' .info-label', '备件周转_3'], [metric('cross') + ' .info-value', '常规风险合集'], [metric('parent') + ' .metric-jump', '备件周转_3']]) {
        await run(value => document.querySelector(value).click(), selector);
        await until(value => document.querySelector('.sla-section-tab.active .tab-name').textContent === value, name);
        assert.equal(await active(), name);
    }
    await run(value => document.querySelector(value).click(), metric('parent') + ' .metric-sub-toggle-btn');
    assert.equal(await active(), '备件周转_3', '展开子指标不跳转');
    await shot('metrics-expanded');
    await run(value => document.querySelector(value).click(), metric('parent') + ' .metric-sub-jump');
    await until(() => document.querySelector('.sla-section-tab.active .tab-name').textContent === '巡检问题_9');
    await wait(900);
    const landed = await run(() => { const bar = document.getElementById('global-sticky-bar').getBoundingClientRect(), id = document.querySelector('.sla-section-tab.active').dataset.secId; return document.getElementById('section-' + id).getBoundingClientRect().top - bar.bottom; });
    assert.ok(landed >= 0, '表头被数据舱盖住 ' + landed);
    // 切换表后，表名那一行要完整露在指标条下面；数据舱展开、收起都一样
    const named = async label => {
        for (let last = -1, still = 0, i = 0; i < 60 && still < 4; i++) { await wait(80); const y = await run(() => scrollY); still = y === last ? still + 1 : 0; last = y; }
        const [gap, bottom] = await run(() => [document.querySelector('.sla-section-tab.active').getBoundingClientRect().top - document.getElementById('global-sticky-bar').getBoundingClientRect().bottom, scrollY + innerHeight >= document.documentElement.scrollHeight - 60]);
        assert.ok(gap >= 0 && (gap < 60 || bottom), label + '：表名要完整可见 ' + gap);
    };
    await named('数据舱展开');
    await run(() => document.getElementById('btn-expand-metrics').click());
    assert.deepEqual(await run(() => [document.querySelectorAll('.sub-metrics-list.open').length, window.expandedSubMetrics.size, document.getElementById('global-sticky-bar').className.trim(), document.getElementById('global-sticky-bar').offsetHeight < 45]), [0, 0, '', true]);
    await run(() => [...document.querySelectorAll('.sla-section-tab')].at(-1).click());
    await wait(1200);
    await named('数据舱收起');
    await shot('sheet-switched');

    // 窄屏：面板不出屏
    win.setSize(420, 860);
    await wait(500);
    await run(() => { document.querySelector('.sla-all-sheets').scrollIntoView({ block: 'center' }); document.querySelector('.sla-all-sheets').click(); });
    assert.deepEqual(await run(() => { const box = document.querySelector('.sla-sheet-panel').getBoundingClientRect(); return [box.left >= 0, box.right <= innerWidth, document.documentElement.scrollWidth <= innerWidth + 1]; }), [true, true, true]);
    await shot('sheet-narrow');
    assert.deepEqual(errors, []);
    console.log('PASS');
}).catch(error => { console.error(error); failed = true; }).finally(async () => {
    clearTimeout(watchdog);
    BrowserWindow.getAllWindows().forEach(win => win.destroy());
    if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await wait(500);
    await require('../backend/models/app-db').closeDatabase().catch(() => {});
    await require('../backend/models/tenant-sqlite-pool').closeAll().catch(() => {});
    app.exit(failed ? 1 : 0);
});
