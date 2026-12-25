/* node_modules/.bin/electron tests/sla-rule-center-browser.cjs
 * 规则中心：字段顺序不被打乱、未保存不会静默丢失、读取失败不能覆盖、大小写不误报、撤销与历史版本；
 * 导入页：大表只渲染可见行、冻结列、导入摘要、常用视图。SLA_OVERLAY 可指定待验证的前端目录。 */
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-rule-center-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
app.setPath('userData', path.join(temp, 'profile'));
const watchdog = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 110000);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, failed = false;

app.whenReady().then(async () => {
    const web = express();
    let breakRules = false;
    web.use(express.json({ limit: '200mb' }));
    web.get(/^\/js\/shared\/platform-(?:core|dialogs|settings-controller|alerts|services|tool-updates|runtime)\.js$/, (_, res) => res.type('js').send(''));
    web.use('/api/sla/prefs/sla_builtin_rule_special_v1', (_, res, next) => (breakRules ? res.status(500).json({ error: 'boom' }) : next()));
    web.use('/api/upload', require('../backend/routes/upload'));
    web.use('/api/sla', require('../backend/routes/sla'));
    web.use('/api/uiv-auto-import', require('../backend/routes/uiv-auto-import'));
    if (process.env.SLA_OVERLAY) web.use(express.static(process.env.SLA_OVERLAY));
    web.use(express.static(path.join(__dirname, '../frontend')));
    server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = 'http://127.0.0.1:' + server.address().port, token = 'b'.repeat(32);

    const pick = (list, i) => list[i % list.length], day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 16).replace('T', ' ');
    const today = (() => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} 23:59`; })();
    const sets = {
        '整改详单_整改': [1200, i => ({ task_status: pick(['Checking', 'Rectification Implementation', 'Closed', 'Canceled'], i), task_create_time: day(-(i % 40)), rectify_plan_end_time: i === 1 ? today : day(i % 90 + 1) })],
        'CPT风险详表': [120, i => ({ '状态-Status': pick(['处理中', '待确认', '评审中', '已关闭'], i), '创建日期-Create Date': day(-(i % 40)), '要求完成日期-Required Completion Date': day(i % 60) })],
        '风险详单': [150, i => ({ risk_status: pick(['Risk Open', 'Risk Confirming', 'Risk Suspended', 'Complete Reviewing', 'Closed'], i), create_time: day(-(i % 40)), ticket_close_due_date: day(i % 50) })],
        '详单-SR': [90, i => ({ sr_num: 'SR' + i, sr_status_name: pick(['Open', 'Pending', 'Closed'], i), hw_sev_name: pick(['Critical', 'Major', 'Minor'], i), overdue: pick(['N', 'N', 'Y'], i), open_date: day(-(i % 20) - 1), exp_close_date: day(i % 20 + 1) })],
        '详单漏洞_漏洞预警': [80, i => ({ task_status: pick(['Checking', 'Communication Dept', 'Communication Customer', 'Closed'], i), create_time: day(-(i % 40)) })]
    };
    async function stage(session, extra = 0) {
        for (const [name, [count, make]] of Object.entries(sets)) {
            const rows = Array.from({ length: count }, (_, i) => ({ task_id: 'T' + i, ...make(i), ...Object.fromEntries(Array.from({ length: 24 }, (_, c) => ['field_' + c, `内容 ${i % 7}-${c}`])) }));
            if (name === '整改详单_整改') for (let i = 0; i < extra; i++) rows.push({ ...rows[0], task_id: 'NEW' + i, task_status: 'Checking', task_create_time: day(-25) });
            const response = await fetch(`${base}/api/uiv-auto-import/${session}/datasets?token=${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'PBI_自动抓取-' + name + '_Latest.csv', rows }) });
            assert.equal(response.ok, true);
        }
    }
    const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const errors = [];
    win.webContents.on('console-message', event => { if (event.level === 'error' && !/net::ERR|Failed to load resource/.test(event.message)) errors.push(event.message); });
    win.webContents.on('will-prevent-unload', event => event.preventDefault());
    const run = (fn, ...args) => win.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true);
    const until = async (fn, ...args) => { for (let i = 0; i < 300; i++) { if (await run(fn, ...args).catch(() => false)) return; await wait(40); } throw new Error('Timeout: ' + fn); };
    const shot = async name => { if (process.env.SHOT_DIR) { await wait(450); fs.writeFileSync(path.join(process.env.SHOT_DIR, name + '.png'), (await win.webContents.capturePage()).toPNG()); } };
    const key = (keyCode, modifiers = []) => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode, modifiers }); };
    const importBatch = async (session, extra) => {
        await stage(session, extra);
        await win.loadURL(`${base}/pages/sla.html?uivImportSession=${session}&uivImportToken=${token}&targetMonth=12`);
        for (let i = 0; i < 600; i++) { if ((await fetch(`${base}/api/uiv-auto-import/${session}/status?token=${token}`).then(res => res.json())).status === 'completed') break; await wait(50); }
        await until(() => document.querySelectorAll('.section-card').length === 5 && !document.querySelector('.sla-import-progress') && !document.getElementById('platformStartup'));
    };

    // 空页面：规则概览直接读当前配置
    await win.loadURL(base + '/pages/sla.html');
    await until(() => document.querySelectorAll('#sla-rule-overview [data-rule-mode]').length === 5 && !document.getElementById('platformStartup'));
    assert.match(await run(() => document.querySelector('[data-rule-mode="risk"]').textContent), /10 天内/);
    await shot('empty');

    // ── 大表：只渲染可见行，滚动到底仍能看到最后一行，冻结列不动 ──
    await importBatch('a'.repeat(32));
    await wait(600);
    await shot('page');
    const table = () => { const box = document.getElementById('table-container-rectification'), rows = [...box.querySelectorAll('tr.sla-data-row')]; return { count: rows.length, first: Number(rows[0].dataset.rowIdx), last: Number(rows.at(-1).dataset.rowIdx), widths: [...box.querySelectorAll('th')].slice(0, 6).map(th => th.offsetWidth), left: rows[0].querySelector('.sla-col').getBoundingClientRect().left - box.getBoundingClientRect().left, second: Math.round(rows[0].querySelector('.frozen-col').getBoundingClientRect().left - box.getBoundingClientRect().left) }; };
    const start = await run(table);
    assert.ok(start.count < 80, `only visible rows are rendered: ${start.count}`);
    assert.equal(start.first, 0);
    await run(() => { const box = document.getElementById('table-container-rectification'); box.scrollTop = box.scrollHeight; box.scrollLeft = 900; });
    await until(() => Boolean(document.querySelector('#table-container-rectification tr[data-row-idx="1199"]')));
    const end = await run(table);
    assert.equal(end.last, 1199);
    assert.deepEqual(end.widths, start.widths, 'columns do not jump while scrolling');
    assert.deepEqual([end.left, end.second], [start.left, start.second], 'frozen columns stay in place');
    assert.ok(await run(() => { const box = document.getElementById('table-container-rectification'), last = box.querySelector('tr[data-row-idx="1199"]').getBoundingClientRect(), area = box.getBoundingClientRect(); return last.bottom <= area.bottom + 1 && last.top >= area.top; }), 'the last row is reachable');
    await shot('table-scrolled');
    await run(() => { document.getElementById('search-rectification').value = 'T77'; document.getElementById('search-rectification').dispatchEvent(new Event('input')); });
    assert.deepEqual(await run(() => [...document.querySelectorAll('#table-container-rectification tr.sla-data-row')].map(row => AppState.rectification.currentDisplayData[row.dataset.rowIdx].task_id)), ['T77', ...Array.from({ length: 10 }, (_, i) => 'T77' + i)]);
    assert.ok(await run(() => [...document.querySelectorAll('#table-container-rectification tr.sla-data-row')].every(row => row.getBoundingClientRect().height > 20)));

    // ── 常用视图：筛选 + 搜索 + 列一起保存，刷新后仍在 ──
    await run(() => { document.getElementById('views-btn-rectification').click(); const form = document.querySelector('#views-picker-rectification form'); form.elements.name.value = '我的 T77'; form.requestSubmit(); });
    await shot('views');
    await run(() => { const box = document.getElementById('search-rectification'); box.value = ''; box.dispatchEvent(new Event('input')); document.querySelector('#section-rectification .filter-btn[data-filter="danger"]').click(); document.querySelector('#views-picker-rectification [data-view="0"]').click(); });
    assert.deepEqual(await run(() => [AppState.rectification.currentDisplayData.length, AppState.rectification.currentFilter, document.getElementById('search-rectification').value]), [11, 'all', 'T77']);
    await run(() => { const box = document.getElementById('search-rectification'); box.value = ''; box.dispatchEvent(new Event('input')); });

    // ── 规则中心：打开五类规则 ──
    const open = mode => run(mode => SLARuleCenter.open(mode, document.querySelector(`#section-${mode} .section-rule-config-btn`)), mode);
    const ready = () => until(() => Boolean(document.querySelector('.rc-stats b')) && !document.querySelector('.rc-skeleton'));
    await open('rectification');
    await ready();
    for (const mode of ['special', 'risk', 'sr', 'vulnerability', 'rectification']) {
        await run(mode => document.querySelector(`.rc-nav [data-mode="${mode}"]`).click(), mode);
        await ready(); await wait(250);
        const info = await run(() => { const main = document.querySelector('.rc-main'), nodes = [...document.querySelectorAll('.rc-dialog *')].filter(node => node.checkVisibility() && [...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim())); return { mode: document.querySelector('.rc-nav [aria-current]').dataset.mode, screens: +(main.scrollHeight / main.clientHeight).toFixed(1), controls: [...main.querySelectorAll('input,select,button')].filter(node => node.checkVisibility()).length, minFont: Math.min(...nodes.map(node => parseFloat(getComputedStyle(node).fontSize))), overflowX: main.scrollWidth - main.clientWidth }; });
        console.log(JSON.stringify(info));
        assert.ok(info.minFont >= 12); assert.ok(info.overflowX <= 0);
        await shot('rules-' + mode);
    }

    // 大小写不同也算命中，不再误报“没有”
    await run(() => document.querySelector('.rc-nav [data-mode="sr"]').click()); await ready();
    assert.ok(await run(() => { const chip = document.querySelector('[data-path="values.pending"] .rc-chip[data-value="pending" i]'); return !chip.classList.contains('absent') && Number(chip.querySelector('small').textContent) === 30; }));

    // 字段先后：保存后与编辑时一致，不会把表里没有的字段挪到最后
    await run(() => document.querySelector('.rc-nav [data-mode="risk"]').click()); await ready();
    const fields = () => [...document.querySelectorAll('.rc-rule .rc-chips[data-kind="field"]')].map(group => [...group.querySelectorAll('.rc-chip')].map(chip => chip.dataset.value));
    const before = await run(fields);
    assert.deepEqual(before, await run(() => SLARiskRules.getConfig().rules.map(rule => rule.deadline.fields)), 'fields are shown in evaluation order');
    // 键盘把第一个字段往后挪一位
    await run(() => document.querySelector('.rc-rule .rc-chips[data-kind="field"] .rc-chip').focus());
    key('Right', ['alt']); await wait(80);
    const moved = await run(fields);
    assert.deepEqual(moved[0].slice(0, 2), before[0].slice(0, 2).reverse());

    // 时间轴手柄：真实鼠标拖动，实时试算跟着变，且不能越过相邻级别
    const danger = await run(() => Number(document.querySelector('.rc-stats [data-kind="danger"] b').dataset.value));
    const handle = await run(() => { const node = [...document.querySelectorAll('.rc-handle')].at(-1); node.scrollIntoView({ block: 'center' }); const box = node.getBoundingClientRect(); return { x: Math.round(box.left + 11), y: Math.round(box.top + 11) }; });
    win.webContents.sendInputEvent({ type: 'mouseMove', ...handle });
    win.webContents.sendInputEvent({ type: 'mouseDown', ...handle, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 10; i++) { win.webContents.sendInputEvent({ type: 'mouseMove', x: handle.x - i * 12, y: handle.y, button: 'left', modifiers: ['leftButtonDown'] }); await wait(16); }
    await shot('dragging');
    for (let i = 1; i <= 40; i++) { win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.max(260, handle.x - 120 - i * 20), y: handle.y, button: 'left', modifiers: ['leftButtonDown'] }); await wait(8); }
    win.webContents.sendInputEvent({ type: 'mouseUp', x: 260, y: handle.y, button: 'left', clickCount: 1 });
    await wait(700);
    const days = await run(() => [...document.querySelectorAll('.rc-levels .rc-number')].map(input => Number(input.value)));
    assert.ok(days[0] > 10 && days[0] < days[1], `levels keep their order: ${days}`);
    assert.ok(await run(old => Number(document.querySelector('.rc-stats [data-kind="danger"] b').dataset.value) > old, danger), 'preview follows the draft');
    assert.ok(await run(() => /行会变|rows change/.test(document.querySelector('.rc-changes').textContent)));
    await shot('preview-changed');

    // 撤销 / 重做
    await run(() => document.querySelector('[data-act="undo"]').click());
    assert.equal(await run(() => Number(document.querySelector('.rc-levels .rc-number').value)), 10, 'one drag is one undo step');
    await run(() => document.querySelector('[data-act="redo"]').click());
    assert.equal(await run(() => Number(document.querySelector('.rc-levels .rc-number').value)), days[0]);

    // 未保存时按 Esc：先问；继续编辑则内容还在
    await run(() => document.querySelector('.rc-dialog').focus());
    key('Escape'); await until(() => Boolean(document.querySelector('.app-dialog')));
    await shot('discard-confirm');
    key('Escape'); await until(() => !document.querySelector('.app-dialog'));
    assert.equal(await run(() => document.getElementById('sla-rule-center').dataset.open), '1', 'cancelling the question keeps the editor open');
    assert.equal(await run(() => Number(document.querySelector('.rc-levels .rc-number').value)), days[0]);

    // 保存：服务端顺序正确，表格立即重算，并留下历史版本
    await run(() => document.querySelector('[data-act="save"]').click());
    await until(() => document.querySelector('.rc-foot .primary').disabled && !document.querySelector('.rc-dot'));
    const stored = await fetch(`${base}/api/sla/prefs/sla_builtin_rule_risk_v1`).then(res => res.json());
    assert.deepEqual(stored.rules.map(rule => rule.deadline.fields), moved);
    assert.equal(stored.alertLevels[0].maxDays, days[0]);
    assert.equal(await run(() => AppState.risk.riskRuleConfig.alertLevels[0].maxDays), days[0]);
    const history = await fetch(`${base}/api/sla/prefs/sla_builtin_rule_history_risk`).then(res => res.json());
    assert.equal(history.versions.length, 2); assert.equal(history.versions[1].config.alertLevels[0].maxDays, 10);
    await run(() => document.querySelector('[data-act="history"]').click());
    await until(() => Boolean(document.querySelector('.rc-history [data-act="restore"]')));
    await shot('history');
    await run(() => document.querySelector('.rc-history [data-act="restore"]').click());
    assert.equal(await run(() => Number(document.querySelector('.rc-levels .rc-number').value)), 10);
    assert.deepEqual(await run(fields), before);
    await run(() => document.querySelector('[data-act="discard"]').click());

    // 为没有规则的状态建规则、复制、浮层选择、校验
    await run(() => document.querySelector('.rc-nav [data-mode="rectification"]').click()); await ready();
    await until(() => Boolean(document.querySelector('.rc-uncovered [data-value="Canceled"]')));
    const rules = await run(() => { document.querySelector('.rc-uncovered [data-value="Canceled"]').click(); const n = document.querySelectorAll('.rc-rule').length; document.querySelector('.rc-rule:last-child [data-act="rule-copy"]').click(); return n; });
    assert.equal(await run(() => document.querySelectorAll('.rc-rule').length), rules + 1);
    await until(() => !document.querySelector('.rc-uncovered [data-value="Canceled"]'));
    await run(() => { document.querySelector('.rc-rule:last-child .rc-chips[data-kind="status"] .rc-add').click(); });
    await shot('picker');
    await run(() => { const input = document.querySelector('.rc-picker input'); input.value = 'Brand New'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    await run(() => document.querySelector('.rc-picker input').focus());
    key('Return'); await wait(100);
    assert.deepEqual(await run(() => [...document.querySelectorAll('.rc-rule:last-child .rc-chips[data-kind="status"] .rc-chip')].map(chip => chip.dataset.value)), ['Canceled', 'Brand New']);
    key('Escape'); await wait(80);
    assert.equal(await run(() => Boolean(document.querySelector('.rc-picker'))), false);
    assert.equal(await run(() => document.getElementById('sla-rule-center').dataset.open), '1', 'Escape only closes the picker');
    // 拖动规则换顺序
    const grip = await run(() => { document.querySelector('.rc-main').scrollTop = 0; const node = document.querySelector('.rc-rule .rc-grip').getBoundingClientRect(), next = document.querySelectorAll('.rc-rule')[1].getBoundingClientRect(); return { x: Math.round(node.left + 12), y: Math.round(node.top + 16), to: Math.round(next.top + 30) }; });
    const names = () => run(() => [...document.querySelectorAll('.rc-rule .rc-name')].map(node => node.value));
    const old = await names();
    win.webContents.sendInputEvent({ type: 'mouseDown', x: grip.x, y: grip.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 12; i++) { win.webContents.sendInputEvent({ type: 'mouseMove', x: grip.x, y: Math.round(grip.y + (grip.to - grip.y) * i / 12), button: 'left', modifiers: ['leftButtonDown'] }); await wait(16); }
    await shot('rule-dragging');
    win.webContents.sendInputEvent({ type: 'mouseUp', x: grip.x, y: grip.to, button: 'left', clickCount: 1 });
    await wait(300);
    assert.deepEqual((await names()).slice(0, 2), old.slice(0, 2).reverse());
    await run(() => { const input = document.querySelector('.rc-rule .rc-name'); input.focus(); input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.ok(await run(() => Boolean(document.querySelector('.rc-issue')) && document.querySelector('.rc-foot .primary').disabled));
    await shot('invalid');
    await run(() => document.querySelector('[data-act="discard"]').click());
    await run(() => SLARuleCenter.close());
    await until(() => !document.getElementById('sla-rule-center').dataset.closing && getComputedStyle(document.getElementById('sla-rule-center')).display === 'none');

    // 读取失败：不能编辑、不能保存，重试后恢复
    breakRules = true;
    await open('special'); await until(() => Boolean(document.querySelector('.rc-empty [data-act="retry"]')));
    assert.ok(await run(() => !document.querySelector('.rc-rule') && document.querySelector('.rc-foot .primary').disabled));
    await shot('load-failed');
    breakRules = false;
    await run(() => document.querySelector('[data-act="retry"]').click()); await until(() => Boolean(document.querySelector('.rc-rule')));
    // 英文、窄屏
    await run(() => window.ToolsI18n.setLanguage('en-US')); await wait(300);
    assert.equal(await run(() => /[一-龥]/.test(document.querySelector('.rc-head').textContent + document.querySelector('.rc-foot').textContent)), false);
    await shot('english');
    await run(() => window.ToolsI18n.setLanguage('zh-CN'));
    win.setSize(420, 860); await wait(400); await shot('narrow-rules');
    assert.ok(await run(() => document.querySelector('.rc-main').scrollWidth <= document.querySelector('.rc-main').clientWidth + 1));
    await run(() => SLARuleCenter.close()); await wait(500); await run(() => scrollTo(0, 0)); await shot('narrow-page');
    win.setSize(1440, 900);

    // ── 第二次导入：摘要点名新增紧急，点一下直达 ──
    await importBatch('c'.repeat(32), 8);
    await wait(500);
    const summary = await run(() => document.getElementById('sla-import-summary').textContent);
    assert.match(summary, /新增 8 条紧急/); assert.match(summary, /\d+ 条今天到期/);
    await shot('summary');
    await run(() => document.querySelector('#sla-import-summary [data-filter="new"]').click()); await wait(400);
    assert.deepEqual(await run(() => AppState.rectification.currentDisplayData.map(row => row.task_id)), Array.from({ length: 8 }, (_, i) => 'NEW' + i));
    await run(() => document.querySelector('#sla-import-summary [data-filter="today"]').click()); await wait(400);
    assert.ok(await run(() => { const rows = Object.values(AppState).find(state => state.currentFilter === "today").currentDisplayData; return rows.length > 0 && rows.every(row => new Date(row._slaDeadline).toDateString() === new Date().toDateString()); }));
    await run(() => SLAUpload.activateSectionTab('sr')); await wait(500);
    assert.equal(await run(() => [...document.querySelectorAll('.section-card')].filter(node => node.checkVisibility()).map(node => node.id).join()), 'section-sr');
    await shot('sr');
    // 重新打开后沿用那次导入的比较，视图也还在
    await win.loadURL(base + '/pages/sla.html'); await until(() => Boolean(document.getElementById('sla-import-summary')?.textContent));
    assert.match(await run(() => document.getElementById('sla-import-summary').textContent), /新增 8 条紧急/);
    assert.deepEqual(await run(() => AppState.rectification.savedViews.map(view => view.name)), ['我的 T77']);
    assert.deepEqual(errors, []);
    console.log('PASS: rule center, virtual table, import summary and saved views.');
}).catch(error => { console.error(error); failed = true; }).finally(async () => {
    clearTimeout(watchdog);
    BrowserWindow.getAllWindows().forEach(win => win.destroy());
    if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await wait(500);
    await require('../backend/models/app-db').closeDatabase().catch(() => {});
    await require('../backend/models/tenant-sqlite-pool').closeAll().catch(() => {});
    app.exit(failed ? 1 : 0);
});
