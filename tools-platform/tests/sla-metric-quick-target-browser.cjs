/* node_modules/.bin/electron tests/sla-metric-quick-target-browser.cjs
 * 数据舱里右键指标：只打开、只保存这一个指标的预警配置；全部指标的入口不变。 */
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-quick-target-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
app.setPath('userData', path.join(temp, 'profile'));
const watchdog = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 50000);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, failed = false;

app.whenReady().then(async () => {
    const web = express(), patches = [];
    let breakSave = false;
    web.use(express.json());
    web.get(/^\/js\/shared\/platform-(?:core|dialogs|settings-controller|alerts|services|tool-updates|runtime)\.js$/, (_, res) => res.type('js').send(''));
    web.patch('/api/sla/targets/:key', (req, res, next) => { patches.push(req.params.key); breakSave ? res.status(500).json({ error: 'boom' }) : next(); });
    web.use('/api/sla', require('../backend/routes/sla'));
    web.use(express.static(path.join(__dirname, '../frontend')));
    server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = 'http://127.0.0.1:' + server.address().port;
    const win = new BrowserWindow({ show: false, width: 1440, height: 800, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const run = (fn, ...args) => win.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true);
    const until = async (fn, ...args) => { for (let i = 0; i < 150; i++) { if (await run(fn, ...args).catch(() => false)) return; await wait(40); } throw new Error('Timeout: ' + fn); };
    const shot = async name => { if (process.env.SHOT_DIR) { await wait(400); fs.writeFileSync(path.join(process.env.SHOT_DIR, name + '.png'), (await win.webContents.capturePage()).toPNG()); } };
    const key = keyCode => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode }); };
    const type = async text => { for (const c of text) win.webContents.sendInputEvent({ type: 'char', keyCode: c }); await wait(80); };
    const visible = () => getComputedStyle(document.getElementById('target-modal')).display === 'flex';
    const hidden = () => getComputedStyle(document.getElementById('target-modal')).display === 'none';
    const rightClick = async selector => {
        const p = await run(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; }, selector);
        for (const t of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type: t, ...p, button: 'right', clickCount: 1 });
    };
    const labels = () => [...document.querySelectorAll('#target-modal .target-row-header > span')].map(node => node.textContent);

    await win.loadURL(base + '/pages/sla.html');
    await until(() => typeof renderTopStickyBar === 'function' && !document.getElementById('platformStartup'));
    await wait(500);
    await run(() => {
        SLATargetMonth.set(12);
        window.GlobalMetrics = {
            rectification_a: { label: '整改关闭率', value: '80%', color: '' },
            risk_b: { label: '风险数量', value: 7, color: '', subMetrics: [{ category: '无线', value: 3 }, { category: '数通', value: 4 }] },
            sr_c: { label: '<b>SR</b> 数', value: 5, color: '' }
        };
        renderTopStickyBar();
    });

    // 右键：只有这个指标，光标在当前目标月份
    await rightClick('[data-metric-key="rectification_a"] .metric-jump');
    await until(visible);
    assert.deepEqual(await run(labels), ['整改关闭率']);
    assert.deepEqual(await run(() => [document.activeElement.dataset.key, document.activeElement.dataset.month, document.querySelector('#target-modal .btn-save').textContent]), ['rectification_a', '12', '保存这个指标']);
    assert.match(await run(() => document.querySelector('#target-modal h3').textContent), /整改关闭率/);
    await type('90');
    await shot('quick-target');

    // 保存失败：弹窗和填好的数都还在
    breakSave = true; key('Return');
    await wait(500);
    assert.deepEqual([await run(visible), await run(() => document.activeElement.value)], [true, '90']);

    // 回车保存：只写这一个指标，数据舱立即按新目标预警
    breakSave = false; key('Return');
    await until(hidden);
    assert.deepEqual(patches, ['rectification_a', 'rectification_a']);
    await until(() => document.querySelector('[data-metric-key="rectification_a"]').classList.contains('metric-warn-highlight'));
    const saved = await (await fetch(base + '/api/sla/targets')).json();
    assert.equal(saved.rectification_a[12], 90);
    assert.deepEqual(Object.keys(saved).filter(k => /risk_b|sr_c/.test(k)), []);

    // 子指标上右键改它所属的指标；Esc 不保存
    await run(() => toggleMetricSub(document.querySelector('[data-metric-key="risk_b"] .metric-sub-toggle-btn')));
    await rightClick('[data-metric-key="risk_b"] .metric-sub-jump');
    await until(visible);
    assert.deepEqual(await run(labels), ['风险数量']);
    await type('3'); key('Escape');
    await until(hidden);
    assert.equal(patches.length, 2);

    // 名称里的特殊字符按原文显示
    await rightClick('[data-metric-key="sr_c"] .metric-jump');
    await until(visible);
    assert.match(await run(() => document.querySelector('#target-modal h3').textContent), /<b>SR<\/b> 数/);
    await run(() => closeTargetModal());

    // 原来的入口仍是全部指标，表格模式不受影响
    await run(() => document.getElementById('btn-target-config').click());
    await until(visible);
    assert.equal((await run(labels)).length, 3);
    assert.equal(await run(() => document.querySelector('#target-modal .btn-save').textContent), '保存全网预警配置');
    await run(() => toggleTargetViewMode());
    assert.equal(await run(() => document.querySelectorAll('.target-config-table tbody tr').length), 3);
    await run(() => closeTargetModal());
    // 上次用了表格模式，右键仍是单个指标的卡片
    await rightClick('[data-metric-key="rectification_a"] .metric-jump');
    await until(visible);
    assert.deepEqual([await run(labels), await run(() => document.activeElement.value)], [['整改关闭率'], '90']);
    console.log('PASS: right-click edits and saves the alert of one metric only.');
}).catch(error => { failed = true; console.error(error); }).finally(() => { clearTimeout(watchdog); server?.close(); app.exit(failed ? 1 : 0); });
