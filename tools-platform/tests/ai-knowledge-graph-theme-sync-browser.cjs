// Run: node_modules/.bin/electron tests/ai-knowledge-graph-theme-sync-browser.cjs
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const root = path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-kg-theme-sync-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();

let win, server;
const evaluate = code => win.webContents.executeJavaScript(`(async () => {
    return await Promise.resolve(eval(${JSON.stringify(code)}));
})()`, true);
const until = (expr, desc) => evaluate(`new Promise((resolve, reject) => {
    let n = 0;
    const poll = () => {
        try { if (${expr}) return resolve(); } catch {}
        if (++n > 200) reject(new Error('Timeout: ' + ${JSON.stringify(desc || expr)}));
        else setTimeout(poll, 25);
    };
    poll();
})`);

setTimeout(() => { console.error('Timed out'); app.exit(1); }, 45000).unref();

app.whenReady().then(async () => {
    const web = express();
    web.use(express.json());
    web.get('/', (_req, res) => {
        res.sendFile(path.join(root, 'frontend/index.html'));
    });
    web.get('/api/asset-version', (_req, res) => res.json({ version: 'test' }));
    web.get('/api/app-version', (_req, res) => res.json({ version: '1.0.0' }));
    web.get('/api/migration-status', (_req, res) => res.json({ status: 'ok' }));
    web.get('/api/nav-settings', (_req, res) => res.json({ links: [] }));
    web.get('/api/auth/me', (_req, res) => res.json({ username: 'tester', role: 'admin' }));
    web.get('/api/custom-tools', (_req, res) => res.json({ tools: [] }));
    web.get('/api/alert-center/summary', (_req, res) => res.json({ unread: 0 }));
    web.get('/api/builtin-promotion/status', (_req, res) => res.json({ enabled: false }));
    web.get('/api/desktop-license/status', (_req, res) => res.json({ valid: true }));
    web.get('/api/platform-promotions', (_req, res) => res.json({ items: [] }));
    web.get('/api/platform-promotions/desktop', (_req, res) => res.json({ items: [] }));
    web.get('/api/home/capabilities', (_req, res) => res.json({ items: [] }));
    web.get('/api/agent-skills', (_req, res) => res.json({ skills: [] }));
    web.get('/api/agent-workspace/capability', (_req, res) => res.json({ enabled: false }));
    web.get('/api/agent-workspace/prefs', (_req, res) => res.json({}));
    web.get('/api/ai/conversation-list', (_req, res) => res.json({ conversations: [] }));
    web.get('/api/ai/schedules', (_req, res) => res.json({ schedules: [] }));
    web.get('/api/ai/models', (_req, res) => res.json({ models: [] }));
    web.get('/api/ai/sessions', (_req, res) => res.json({ items: [] }));
    web.get('/api/channels/available', (_req, res) => res.json({ channels: [] }));
    web.get('/api/channels/ops/pending', (_req, res) => res.json({ items: [] }));
    web.get('/api/desktop-agents/settings', (_req, res) => res.json({}));
    web.get('/api/desktop-agents/sessions', (_req, res) => res.json({ sessions: [] }));
    web.get('/api/recent-nav', (_req, res) => res.json({ items: [] }));
    web.get('/api/favorite-nav', (_req, res) => res.json({ items: [] }));
    web.get('/api/onboarding/defaults/status', (_req, res) => res.json({ needed: false }));
    web.get('/api/custom-tools/f12-to-extension/scripts', (_req, res) => res.json({ scripts: [] }));
    web.get('/api/ai/knowledge/graph-stream', (_req, res) => {
        res.setHeader('Content-Type', 'application/x-ndjson');
        const data = {
            mode: 'knowledge',
            nodes: [
                { id: 'root', type: 'root', label: 'Dragon Claw' },
                { id: 'group:frontend', type: 'group', group: 'frontend', label: '前端' },
                { id: 'doc:frontend/index.html', type: 'document', group: 'frontend', path: 'frontend/index.html', label: 'index.html', chunks: 2, bytes: 1024 }
            ],
            edges: [
                { source: 'root', target: 'group:frontend', type: 'contains' },
                { source: 'group:frontend', target: 'doc:frontend/index.html', type: 'contains' }
            ],
            stats: { documents: 1, chunks: 2, builtInTools: 0, customTools: 0, databases: 0, tables: 0, tableRelations: 0 },
            status: { lastIndexedAt: new Date().toISOString() }
        };
        res.write(JSON.stringify({ type: 'result', data }) + '\n');
        res.end();
    });
    web.get('/fixed-light-tool', (_req, res) => {
        res.type('html').send(`<!DOCTYPE html><html><head><meta charset="utf-8"><script src="/js/shared/platform-theme.js" data-tool-theme="light"></script></head><body><script src="/js/shared/ai-knowledge-graph-spatial-themes-v5.js"></script></body></html>`);
    });
    web.use(express.static(path.join(root, 'frontend')));

    server = await new Promise(resolve => {
        const s = web.listen(0, '127.0.0.1', () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    win = new BrowserWindow({
        width: 1440,
        height: 900,
        show: false,
        webPreferences: { nodeIntegration: false, contextIsolation: true }
    });

    try {
        await win.loadURL(baseUrl);
        // Simulate pre-existing stale light preference while user has dark project theme active
        await evaluate(`
            localStorage.setItem('tools_user', 'tester');
            localStorage.setItem('tools_role', 'admin');
            localStorage.setItem('tools_theme', 'dark');
            localStorage.setItem('ai_kg_preferences', JSON.stringify({ palette: 'light' }));
        `);
        await win.loadURL(baseUrl);
        await until(`!!window.HomeShell && !!window.openToolsKnowledgeGraph`, 'home ready');

        // 1. Project starts in dark mode -> opening library opens graph in dark mode (not stale light)
        assert.equal(await evaluate(`document.documentElement.getAttribute('data-theme')`), 'dark');
        await evaluate(`document.querySelector('[data-v2-action="library"]').click()`);
        await until(`!!document.querySelector('.ai-kg-overlay.open')`, 'graph opened');
        await until(`document.querySelector('#aiKgLoading').hidden`, 'graph loaded');

        assert.equal(await evaluate(`document.querySelector('.ai-kg-overlay').dataset.palette`), 'galaxy');
        assert.equal(await evaluate(`document.querySelector('#aiKgThemeToggle').textContent`), '🌙');
        assert.equal(await evaluate(`getComputedStyle(document.querySelector('.ai-kg-header')).color`), 'rgb(232, 237, 248)');

        // 2. Choose custom dark palette 'aurora', then switch project to light via account menu while graph stays open
        await evaluate(`
            const sel = document.querySelector('.ai-kg-control-select[data-setting="palette"]');
            sel.value = 'aurora';
            sel.dispatchEvent(new Event('input', { bubbles: true }));
        `);
        assert.equal(await evaluate(`document.querySelector('.ai-kg-overlay').dataset.palette`), 'aurora');

        await evaluate(`
            document.getElementById('v2UserBtn').click();
            document.querySelector('[data-v2-do="theme"]').click();
            document.querySelector('[data-v2-theme="light"]').click();
        `);
        await until(`document.documentElement.getAttribute('data-theme') === 'light'`, 'project switched to light');
        assert.equal(await evaluate(`document.querySelector('.ai-kg-overlay').dataset.palette`), 'light');
        assert.equal(await evaluate(`document.querySelector('#aiKgThemeToggle').textContent`), '☀️');
        assert.equal(await evaluate(`getComputedStyle(document.querySelector('.ai-kg-title')).color`), 'rgb(15, 23, 42)');

        // 3. Switch project back to dark via account menu while graph is STILL open -> automatically restores 'aurora'
        await evaluate(`document.querySelector('[data-v2-theme="dark"]').click()`);
        await until(`document.documentElement.getAttribute('data-theme') === 'dark'`, 'project switched back to dark');
        assert.equal(await evaluate(`document.querySelector('.ai-kg-overlay').dataset.palette`), 'aurora');
        assert.equal(await evaluate(`document.querySelector('#aiKgThemeToggle').textContent`), '🌙');

        // 3b. Switch project to "system" (跟随系统) and verify live OS light <-> dark updates both home and graph
        const { nativeTheme } = require('electron');
        nativeTheme.themeSource = 'light';
        await evaluate(`document.querySelector('[data-v2-theme="system"]').click()`);
        await until(`document.documentElement.getAttribute('data-theme') === 'light' && localStorage.getItem('tools_theme') === 'system'`, 'system theme follows OS light');
        assert.equal(await evaluate(`document.querySelector('.ai-kg-overlay').dataset.palette`), 'light');
        assert.equal(await evaluate(`document.querySelector('.v2-account [data-v2-do="theme"] .v2-pop-hint').textContent`), '跟随系统');

        nativeTheme.themeSource = 'dark';
        await until(`document.documentElement.getAttribute('data-theme') === 'dark'`, 'system theme follows OS dark live');
        assert.equal(await evaluate(`document.querySelector('.ai-kg-overlay').dataset.palette`), 'aurora');

        nativeTheme.themeSource = 'light';
        await until(`document.documentElement.getAttribute('data-theme') === 'light'`, 'system theme returns to OS light live');
        assert.equal(await evaluate(`document.querySelector('.ai-kg-overlay').dataset.palette`), 'light');

        // 4. Close graph, switch project to light while closed, reopen graph -> opens in light
        await evaluate(`window.AIKnowledgeGraph.close()`);
        await evaluate(`window.HomeShell.setTheme('light')`);
        await evaluate(`window.openToolsKnowledgeGraph()`);
        await until(`document.querySelector('.ai-kg-overlay.open')`, 'graph reopened');
        assert.equal(await evaluate(`document.querySelector('.ai-kg-overlay').dataset.palette`), 'light');

        // 5. Cross-tab storage event updates both HomeShell and open Knowledge Graph
        await evaluate(`
            localStorage.setItem('tools_theme', 'dark');
            window.dispatchEvent(new StorageEvent('storage', { key: 'tools_theme', newValue: 'dark' }));
        `);
        await until(`document.documentElement.getAttribute('data-theme') === 'dark'`, 'storage synced dark');
        assert.equal(await evaluate(`document.querySelector('.ai-kg-overlay').dataset.palette`), 'aurora');

        // 6. Fixed-theme tool page keeps light graph even when platform tools_theme is dark
        await win.loadURL(`${baseUrl}/fixed-light-tool`);
        await until(`!!window.AIKnowledgeGraph`, 'fixed-light-tool ready');
        await evaluate(`window.AIKnowledgeGraph.open({ mode: 'knowledge' })`);
        await until(`document.querySelector('.ai-kg-overlay.open')`, 'fixed-light-tool graph opened');
        assert.equal(await evaluate(`document.querySelector('.ai-kg-overlay').dataset.palette`), 'light');

        console.log('PASS: knowledge graph theme automatically follows project light/dark switches before open, while open, across reopen, and via storage events.');
    } finally {
        win.destroy();
        server.close();
        fs.rmSync(temp, { recursive: true, force: true });
        app.quit();
    }
}).catch(err => {
    console.error(err);
    win?.destroy();
    server?.close();
    app.exit(1);
});
