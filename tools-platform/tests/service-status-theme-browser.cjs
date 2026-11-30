// node_modules/.bin/electron tests/service-status-theme-browser.cjs
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('../backend/node_modules/express');

const frontend = path.join(__dirname, '../frontend');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'service-status-theme-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();

const date = '2026-11-30';
let win, server;
const run = source => win.webContents.executeJavaScript(source);

async function until(source) {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (await run(source)) return;
        await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error('Timed out: ' + source);
}

async function assertPalette(theme, selectors) {
    for (const selector of selectors) {
        const { background, channels, scheme } = await run(`(() => {
            const style = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
            const context = document.createElement('canvas').getContext('2d');
            context.fillStyle = style.backgroundColor;
            context.fillRect(0, 0, 1, 1);
            return { background: style.backgroundColor, channels: [...context.getImageData(0, 0, 1, 1).data].slice(0, 3), scheme: style.colorScheme };
        })()`);
        assert.ok(channels.every(channel => theme === 'dark' ? channel < 110 : channel > 180), `${theme} ${selector}: ${background}`);
        assert.equal(scheme, theme, selector);
    }
}

app.whenReady().then(async () => {
    const web = express();
    web.get('/', (_, res) => res.type('html').send(`<!doctype html>
        <html class="platform-home" lang="zh-CN" data-theme="dark"><head><meta charset="utf-8">
        <link rel="stylesheet" href="/css/shared.css"><link rel="stylesheet" href="/css/home-shell.css">
        </head><body>
        <script>
        localStorage.setItem('tools_role', 'admin');
        window.ToolsI18n = { getLanguage: () => document.documentElement.lang };
        const navEscape = value => { const node = document.createElement('div'); node.textContent = String(value ?? ''); return node.innerHTML.replace(/"/g, '&quot;'); };
        </script><script src="/js/shared/platform-services.js"></script></body></html>`));
    web.get('/api/platform-metrics/service-status', (_, res) => res.json({
        days: 90, startDate: '2026-09-02', endDate: date,
        overall: { requests: 20, successes: 18, clientErrors: 1, serverErrors: 1, availability: 95 },
        license: { enabled: true, valid: true, state: 'operational', daysRemaining: 10 },
        channels: { enabled: true, channels: [{ state: 'degraded', name: 'WeLink', lastError: 'Fixture timeout' }] },
        services: [{
            id: 'platform', name: '平台服务', nameEn: 'Platform', description: '服务请求', descriptionEn: 'Service requests',
            currentState: 'incident', summary: { requests: 20, availability: 95 },
            history: ['operational', 'degraded', 'incident', 'no-data'].map(state => ({ date, state, requests: 20 }))
        }]
    }));
    web.get('/api/platform-metrics/service-status/logs', (_, res) => res.json({
        page: 1, totalPages: 2, total: 5,
        logs: ['DEBUG', 'INFO', 'LOG', 'WARN', 'ERROR'].map(level => ({
            level, timestamp: date, source: 'backend/server.js:250', detail: 'Fixture log entry', requestId: 'req_fixture'
        }))
    }));
    web.get('/api/platform-metrics/service-status/failures', (_, res) => res.json({
        failures: [{ statusCode: 500, method: 'GET', path: '/api/fixture', requestAt: date, durationMs: 5, requestId: 'req_fixture', responseBody: '{"error":"Fixture"}' }]
    }));
    web.get('/api/platform-metrics/diagnostics', (_, res) => res.json({
        ok: true, at: date, checks: [{ ok: true, label: 'SQLite', durationMs: 5, summary: 'Fixture database is available' }]
    }));
    web.use(express.static(frontend));
    server = await new Promise(resolve => { const listening = web.listen(0, '127.0.0.1', () => resolve(listening)); });
    win = new BrowserWindow({ show: false, width: 1440, height: 900 });
    await win.loadURL('http://127.0.0.1:' + server.address().port);

    for (const theme of ['dark', 'light']) {
        await run(`document.documentElement.dataset.theme = '${theme}'; document.documentElement.lang = '${theme === 'dark' ? 'zh-CN' : 'en-US'}'; openServiceStatusModal();`);
        await until("!!document.querySelector('.service-status-card')");
        assert.equal(await run('serviceStatusTitle.textContent'), theme === 'dark' ? '服务状态中心' : 'Service Status Center');
        await assertPalette(theme, ['.service-status-dialog', '.service-status-head', '.service-status-toolbar',
            '.service-status-stat', '.service-status-card', '.service-status-license', '.service-channel-card', '.service-channel-badge']);
        await run("document.querySelector('.service-status-card-head').click()");
        await until("!!document.querySelector('.service-failure-item')");
        await assertPalette(theme, ['.service-failure-dialog', '.service-failure-head', '.service-failure-item',
            '.service-failure-columns section', '.service-failure-columns pre']);
        await run("closeServiceFailureModal(); serviceStatusLogsTab.click()");
        await until("!!document.querySelector('.service-runtime-log-row')");
        await run("document.querySelector('.service-runtime-log-row.error summary').click()");
        await assertPalette(theme, ['.service-runtime-log-filter', '.service-runtime-levels .warn span', '.service-runtime-date',
            '.service-runtime-reset', '.service-runtime-log-list', '.service-runtime-log-header', '.service-runtime-log-row.error pre']);
        assert.equal(await run('getComputedStyle(serviceRuntimeLogSearch).backgroundColor'), 'rgba(0, 0, 0, 0)');
        assert.equal(await run('getComputedStyle(serviceRuntimeLogStartDate).colorScheme'), theme);
        if (process.env.SERVICE_STATUS_CAPTURE && theme === 'dark') {
            fs.writeFileSync(path.join(temp, 'logs-dark.png'), (await win.capturePage()).toPNG());
        }
        await run('serviceStatusDiagTab.click()');
        await until("!!document.querySelector('.platform-diag-probe input')");
        await assertPalette(theme, ['.platform-diag-item', '.platform-diag-probe', '.platform-diag-probe input']);
    }

    win.setSize(430, 850);
    await until('innerWidth <= 430');
    await run("document.documentElement.dataset.theme = 'dark'; serviceStatusLogsTab.click()");
    await until("!!document.querySelector('.service-runtime-log-row')");
    assert.equal(await run('serviceStatusContent.scrollWidth <= serviceStatusContent.clientWidth'), true);
    assert.equal(await run('serviceRuntimeLogList.scrollWidth > serviceRuntimeLogList.clientWidth'), true);
    if (process.env.SERVICE_STATUS_CAPTURE) {
        fs.writeFileSync(path.join(temp, 'logs-narrow.png'), (await win.capturePage()).toPNG());
        console.log('Screenshots: ' + temp);
    }
    console.log('PASS: all service status tabs, failure details, native controls and narrow log scrolling in Electron');
    win.destroy();
    server.close();
    app.exit(0);
}).catch(error => {
    console.error(error);
    win?.destroy();
    server?.close();
    app.exit(1);
});
