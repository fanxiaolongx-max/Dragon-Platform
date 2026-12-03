// Run: node_modules/.bin/electron tests/chat-relationship-graph-browser.cjs
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const root = path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-kg-chat-browser-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();

let win, server;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = code => win.webContents.executeJavaScript(`(async () => {
    return await Promise.resolve(eval(${JSON.stringify(code)}));
})()`, true);
const until = (expr, desc, maxAttempts = 280) => evaluate(`new Promise((resolve, reject) => {
    let n = 0;
    const poll = () => {
        try { if (${expr}) return resolve(); } catch {}
        if (++n > ${maxAttempts}) reject(new Error('Timeout: ' + ${JSON.stringify(desc || expr)}));
        else setTimeout(poll, 25);
    };
    poll();
})`);

function buildHeavyMockChatGraph(limit = 120) {
    const mySenderId = 'my001';
    const nodes = [{
        id: 'chat-root',
        type: 'chatRoot',
        label: 'Dragon',
        labelEn: 'Dragon',
        senderId: mySenderId,
        group: 'chat-self',
        size: 15,
        activity: 1
    }];
    const edges = [];
    const personPool = new Map();
    const totalConversations = 45;
    const now = Date.now();
    const formatTs = ms => {
        const d = new Date(ms);
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    };

    const cappedConversations = Math.min(totalConversations, Math.max(1, Number(limit) || 120));
    for (let i = 0; i < cappedConversations; i++) {
        const convId = `conv-${i + 1}`;
        const convNodeId = `chat-conversation:${convId}`;
        const isBigGroup = i < 12;
        const convType = isBigGroup ? 'group' : (i % 5 === 0 ? 'discussion' : 'single');
        const msgCount = isBigGroup ? 12000 - i * 250 : 400 - i * 4;
        const lastMs = now - i * 3600_000;
        const rankScore = Number((Math.log1p(msgCount) * (0.4 + 0.6 / (1 + i / 30))).toFixed(4));
        const activity = Math.max(0.08, Math.min(1, rankScore / 10));
        nodes.push({
            id: convNodeId,
            type: 'chatConversation',
            conversationId: convId,
            conversationType: convType,
            label: isBigGroup ? `超大研发群-${i + 1}` : (convType === 'discussion' ? `排查讨论组-${i + 1}` : `联系人-${i + 1}`),
            labelEn: `Conv ${i + 1}`,
            group: `chat-${convType}`,
            messageCount: msgCount,
            participantCount: isBigGroup ? 180 : 6,
            firstMessageTime: '2026-01-01 09:00:00',
            lastMessageTime: formatTs(lastMs),
            recencyScore: 0.9,
            rankScore,
            activity,
            size: 7 + activity * 7
        });
        edges.push({ source: 'chat-root', target: convNodeId, type: 'contains', weight: msgCount, activity });

        const memberCount = convType === 'single' ? 1 : (isBigGroup ? 60 : 8);
        for (let m = 0; m < memberCount; m++) {
            const pIdx = isBigGroup ? (m + i * 7) % 240 : (m + i * 3) % 240;
            const pid = `chat-person:p${String(pIdx).padStart(3, '0')}`;
            if (!personPool.has(pid)) {
                personPool.set(pid, {
                    id: pid,
                    type: 'chatPerson',
                    label: `成员${pIdx}`,
                    labelEn: `Member ${pIdx}`,
                    senderId: `u${String(pIdx).padStart(4, '0')}`,
                    group: 'chat-person',
                    messageCount: 0,
                    conversationCount: 0,
                    firstMessageTime: '2026-01-01 09:00:00',
                    lastMessageTime: formatTs(lastMs),
                    size: 6,
                    activity: 0.5
                });
            }
            const person = personPool.get(pid);
            const memberMsgs = Math.max(2, Math.floor(80 / (m + 1)));
            person.messageCount += memberMsgs;
            person.conversationCount += 1;
            const mAct = Math.max(0.05, Math.min(1, Math.log1p(memberMsgs) / Math.log1p(80)));
            edges.push({
                source: convNodeId,
                target: pid,
                type: 'contains',
                weight: memberMsgs,
                activity: mAct
            });
        }
    }
    for (const person of personPool.values()) {
        person.activity = Math.max(0.05, Math.min(1, Math.log1p(person.messageCount) / Math.log1p(600)));
        person.size = 4.5 + person.activity * 6.5;
        nodes.push(person);
    }

    return {
        mode: 'chat',
        configured: true,
        mySenderId,
        nodes,
        edges,
        stats: {
            conversations: cappedConversations,
            people: personPool.size,
            messages: 120000,
            single: nodes.filter(n => n.conversationType === 'single').length,
            group: nodes.filter(n => n.conversationType === 'group').length,
            discussion: nodes.filter(n => n.conversationType === 'discussion').length
        },
        generatedAt: new Date().toISOString()
    };
}

function assertBoundedSimulation(snapshot, label) {
    assert.ok(snapshot.nodes.length > 0, `${label}: expected nodes`);
    let maxRadius = 0;
    let maxSpeed = 0;
    for (const n of snapshot.nodes) {
        assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.z), `${label}: finite position for ${n.id}`);
        assert.ok(Number.isFinite(n.vx) && Number.isFinite(n.vy) && Number.isFinite(n.vz), `${label}: finite velocity for ${n.id}`);
        maxRadius = Math.max(maxRadius, Math.hypot(n.x, n.y));
        maxSpeed = Math.max(maxSpeed, Math.hypot(n.vx, n.vy));
    }
    assert.ok(maxRadius <= 1850, `${label}: max node radius ${maxRadius} exceeded world bound 1850`);
    assert.ok(maxSpeed <= 18.5, `${label}: max node speed ${maxSpeed} exceeded clamp 18`);
}

setTimeout(() => { console.error('Timed out'); app.exit(1); }, 45000).unref();

app.whenReady().then(async () => {
    const web = express();
    web.use(express.json());
    web.get('/api/chat-history/status', (_req, res) => res.json({
        ready: true,
        configured: true,
        initialization: { phase: 'ready', progress: 100, message: '就绪' },
        database: { exists: true }
    }));
    web.get('/api/chat-history/settings', (_req, res) => res.json({ mySenderId: 'my001' }));
    web.get('/api/chat-history/relationship-graph', (req, res) => {
        res.json(buildHeavyMockChatGraph(req.query.limit || 120));
    });
    web.get('/test-chat-kg', (_req, res) => {
        res.type('html').send(`<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Chat Graph Test</title></head>
<body>
<script src="/js/shared/ai-knowledge-graph-spatial-themes-v5.js"></script>
</body>
</html>`);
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
    const pageErrors = [];
    win.webContents.on('console-message', (_e, level, message) => {
        if (level >= 2) console.error('[renderer]', level, message);
        if (level >= 3) pageErrors.push(message);
    });
    win.webContents.on('render-process-gone', (_e, details) => {
        pageErrors.push(`render-process-gone: ${details.reason}`);
    });

    try {
        await win.loadURL(`${baseUrl}/test-chat-kg`);
        await until('!!window.AIKnowledgeGraph && typeof window.AIKnowledgeGraph.getSnapshot === "function"', 'graph ready');

        await evaluate('window.AIKnowledgeGraph.open({ mode: "chat" })');
        await until('!!document.querySelector(".ai-kg-overlay.open")', 'overlay open');
        try {
            await until('document.querySelector("#aiKgLoading").hidden && window.AIKnowledgeGraph.getSnapshot().nodes.length > 40', 'chat graph loaded', 160);
        } catch (err) {
            const diag = await evaluate(`({
                loadingHidden: document.querySelector('#aiKgLoading')?.hidden,
                loadingText: document.querySelector('#aiKgLoading')?.innerText,
                sidebarText: document.querySelector('#aiKgSidebar')?.innerText,
                snapshot: window.AIKnowledgeGraph.getSnapshot()
            })`);
            console.error('CHAT GRAPH LOAD DIAG:', JSON.stringify(diag, null, 2));
            throw err;
        }

        const initial = await evaluate('window.AIKnowledgeGraph.getSnapshot()');
        assert.equal(initial.mode, 'chat');
        assert.equal(initial.chatLimit, 40);
        assert.equal(initial.chatView.mode, 'overview');
        assert.equal(await evaluate('document.querySelector("#aiKgChatLimitOutput").textContent'), 'Top 40 / 45');
        assertBoundedSimulation(initial, 'initial overview');

        const collapseNodes = initial.nodes.filter(n => n.type === 'chatMoreMembers');
        assert.ok(collapseNodes.length >= 10, `expected >=10 collapsed group overflow nodes, got ${collapseNodes.length}`);
        assert.ok(initial.nodes.length < 420, `expected overview node count collapsed below 420, got ${initial.nodes.length}`);

        // Wait for adaptive physics to converge and auto-sleep instead of burning 60fps forever.
        await until('window.AIKnowledgeGraph.getSnapshot().running === false', 'physics auto-sleep', 320);
        const settled = await evaluate('window.AIKnowledgeGraph.getSnapshot()');
        assertBoundedSimulation(settled, 'settled overview');
        assert.ok(settled.alpha < 0.02, `expected settled alpha < 0.02, got ${settled.alpha}`);

        // Drill down by clicking a collapsed "+N 人" node rendered inside the viewport.
        const canvasRect = await evaluate('document.querySelector("#aiKgCanvas").getBoundingClientRect().toJSON()');
        const clickable = settled.nodes.find(n => (
            n.type === 'chatMoreMembers'
            && n.sx > 30 && n.sx < canvasRect.width - 30
            && n.sy > 30 && n.sy < canvasRect.height - 30
        )) || settled.nodes.find(n => n.type === 'chatMoreMembers');
        assert.ok(clickable, 'expected a chatMoreMembers node');

        const targetX = Math.round(canvasRect.left + clickable.sx);
        const targetY = Math.round(canvasRect.top + clickable.sy);
        win.webContents.sendInputEvent({ type: 'mouseMove', x: targetX, y: targetY });
        await wait(30);
        win.webContents.sendInputEvent({ type: 'mouseDown', x: targetX, y: targetY, button: 'left', clickCount: 1 });
        win.webContents.sendInputEvent({ type: 'mouseUp', x: targetX, y: targetY, button: 'left', clickCount: 1 });

        await until('window.AIKnowledgeGraph.getSnapshot().chatView?.mode === "conversation"', 'conversation drilldown');
        await wait(250);
        const drilldown = await evaluate('window.AIKnowledgeGraph.getSnapshot()');
        assert.equal(drilldown.chatView.mode, 'conversation');
        assert.equal(drilldown.nodes.filter(n => n.type === 'chatMoreMembers').length, 0);
        assert.ok(drilldown.nodes.filter(n => n.type === 'chatPerson').length >= 30, 'drilldown shows expanded group members');
        assertBoundedSimulation(drilldown, 'drilldown conversation');

        // Return to overview via sidebar back button and test slider raising Top count to 45.
        await evaluate(`
            const back = document.querySelector('#aiKgSidebar [data-chat-view-overview]');
            if (!back) throw new Error('missing [data-chat-view-overview] button');
            back.click();
        `);
        await until('window.AIKnowledgeGraph.getSnapshot().chatView?.mode === "overview"', 'back to overview');
        await evaluate(`
            const slider = document.querySelector('#aiKgChatLimit');
            slider.value = '45';
            slider.dispatchEvent(new Event('change', { bubbles: true }));
        `);
        await until('window.AIKnowledgeGraph.getSnapshot().nodes.filter(n => n.type === "chatConversation").length === 45', 'top 45 slider update');
        await wait(250);
        const expandedOverview = await evaluate('window.AIKnowledgeGraph.getSnapshot()');
        assertBoundedSimulation(expandedOverview, 'Top 45 overview');

        assert.deepEqual(pageErrors, [], `unexpected browser errors: ${pageErrors.join('; ')}`);
        console.log('PASS: chat relationship graph collapses oversized groups cleanly, prevents flying lines, drills down smoothly, and settles idle CPU.');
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
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(1);
});
