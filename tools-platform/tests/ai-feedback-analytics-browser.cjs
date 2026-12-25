'use strict';

// Real Chromium (Electron) E2E test for:
// 1) Chat dislike guidance bar (reason chips + one-click report with log)
// 2) Requirements page top AI Satisfaction multi-dimensional analytics entry, modal, filtering, and "Create Request" conversion
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const root = path.join(__dirname, '..');
const frontend = path.join(root, 'frontend');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-feedback-e2e-'));
app.setPath('userData', path.join(temp, 'profile'));
app.disableHardwareAcceleration();
setTimeout(() => app.exit(1), 60000).unref();

const feedbackPosts = [];
const analyticsQueries = [];

const MOCK_ANALYTICS = {
    canViewAll: true,
    summary: {
        total: 12,
        up: 9,
        down: 3,
        positiveRate: 75,
        withReasonDown: 2,
        uniqueSessions: 6,
        uniqueUsers: 3,
        recent7dTotal: 8,
        recent7dPositiveRate: 75,
        prev7dTotal: 4,
        prev7dPositiveRate: 75,
        scope: 'all',
        days: 30,
        generatedAt: '2026-12-25T06:00:00.000Z'
    },
    trend: [
        { date: '2026-12-23', total: 4, up: 3, down: 1, positiveRate: 75 },
        { date: '2026-12-24', total: 4, up: 3, down: 1, positiveRate: 75 },
        { date: '2026-12-25', total: 4, up: 3, down: 1, positiveRate: 75 }
    ],
    byModel: [
        { model: 'DeepSeek-V4', total: 8, up: 7, down: 1, positiveRate: 87.5 },
        { model: 'Claude-Sonnet', total: 4, up: 2, down: 2, positiveRate: 50 }
    ],
    byReason: [
        { reason: 'inaccurate', count: 1, share: 33.3 },
        { reason: 'tool_failed', count: 1, share: 33.3 },
        { reason: 'unspecified', count: 1, share: 33.3 }
    ],
    byScene: [
        { pagePath: '/', scene: '主对话工作台', total: 9, up: 7, down: 2, positiveRate: 77.8 },
        { pagePath: '/report', scene: '报表看板', total: 3, up: 2, down: 1, positiveRate: 66.7 }
    ],
    byUser: [
        { user: 'admin', total: 7, up: 6, down: 1, positiveRate: 85.7 },
        { user: 'alice', total: 5, up: 3, down: 2, positiveRate: 60 }
    ],
    filters: { models: ['DeepSeek-V4', 'Claude-Sonnet'], reasons: ['inaccurate', 'tool_failed', 'unspecified'] },
    samples: [
        {
            id: 'm_down_1',
            sessionId: 'sess_1',
            sessionTitle: 'SLA 报表排查',
            rating: 'down',
            reason: 'inaccurate',
            modelName: 'Claude-Sonnet',
            pagePath: '/report',
            scene: '报表看板',
            user: 'alice',
            feedbackAt: '2026-12-25T05:30:00.000Z',
            createdAt: '2026-12-25T05:29:00.000Z',
            question: '统计 12 月各团队 SLA 达标率',
            questionFull: '统计 12 月各团队 SLA 达标率，并给出未达标原因明细。' + ' 补充上下文。'.repeat(40),
            answer: '12 月达标率为 92.1%（实际应为 96.4%）。',
            answerFull: '12 月达标率为 92.1%（实际应为 96.4%）。' + ' 详细分解。'.repeat(60)
        },
        {
            id: 'm_up_1',
            sessionId: 'sess_2',
            sessionTitle: '月报摘要',
            rating: 'up',
            reason: '',
            modelName: 'DeepSeek-V4',
            pagePath: '/',
            scene: '主对话工作台',
            user: 'admin',
            feedbackAt: '2026-12-25T04:10:00.000Z',
            createdAt: '2026-12-25T04:09:00.000Z',
            question: '总结本周重点风险',
            questionFull: '总结本周重点风险',
            answer: '本周共有 2 项核心风险，均已指派责任人跟进。',
            answerFull: '本周共有 2 项核心风险，均已指派责任人跟进。'
        }
    ],
    sampleTotal: 2
};

app.whenReady().then(async () => {
    const web = express();
    web.use(express.json());

    web.get('/', (_, res) => res.type('html').send(
        fs.readFileSync(path.join(frontend, 'index.html'), 'utf8').replace('<head>', `<head><script>
            localStorage.setItem('tools_tenant_id','default');
            localStorage.setItem('tools_role','admin');
            localStorage.setItem('tools_user','admin');
            localStorage.setItem('tools_token','fixture-token');
            localStorage.setItem('tools_lang','zh-CN');
        </script>`)
    ));

    web.get('/requirements', (_, res) => res.type('html').send(
        fs.readFileSync(path.join(frontend, 'pages/requirements.html'), 'utf8').replace('<head>', `<head><script>
            localStorage.setItem('tools_role','admin');
            localStorage.setItem('tools_user','admin');
            localStorage.setItem('tools_token','fixture-token');
            localStorage.setItem('tools_lang','zh-CN');
        </script>`)
    ));

    web.get('/api/auth/me', (_, res) => res.json({ username: 'admin', role: 'admin', isSuper: true, tenantId: 'default' }));
    web.get('/api/app-version', (_, res) => res.json({ version: '1.0.786' }));
    web.get('/api/requirements', (_, res) => res.json([
        { id: 1, title: '示例需求', description: '用于测试', status: '提交', creator: 'admin', assignee: '', category: '全局通用', urgent: 0, created_at: '2026-12-24T09:00:00Z', updated_at: '2026-12-24T09:00:00Z' }
    ]));
    web.get('/api/ai/sessions', (_, res) => res.json({
        items: [{ id: 'sess_1', title: '测试会话', messageCount: 2, firstQuestion: '测试问题', updatedAt: '2026-12-25T05:00:00Z' }]
    }));
    web.get('/api/ai/sessions/sess_1/messages', (_, res) => res.json({
        items: [
            { id: 'msg_u1', role: 'user', content: '查一下数据', created_at: '2026-12-25T05:00:00Z' },
            { id: 'msg_a1', role: 'model', content: '这是 AI 回答内容', model_name: 'DeepSeek-V4', created_at: '2026-12-25T05:00:05Z', feedback: '', feedback_reason: '' }
        ],
        hasMore: false,
        total: 2
    }));
    web.get('/api/ai/sessions/sess_1/export', (_, res) => res.json({ session: { id: 'sess_1' }, messages: [] }));
    web.post('/api/ai/sessions/:sid/messages/:mid/feedback', (req, res) => {
        feedbackPosts.push({ sid: req.params.sid, mid: req.params.mid, body: req.body });
        res.json({ ok: true, rating: req.body?.rating || '', reason: req.body?.reason || '' });
    });
    web.get('/api/ai/feedback/analytics', (req, res) => {
        analyticsQueries.push(req.query);
        let samples = MOCK_ANALYTICS.samples;
        if (req.query.rating === 'down') samples = samples.filter(s => s.rating === 'down');
        if (req.query.rating === 'up') samples = samples.filter(s => s.rating === 'up');
        if (req.query.reason) samples = samples.filter(s => s.reason === req.query.reason);
        if (req.query.model) samples = samples.filter(s => s.modelName === req.query.model);
        res.json({ ...MOCK_ANALYTICS, samples, sampleTotal: samples.length });
    });
    web.get('/api/ai/models', (_, res) => res.json({ models: [{ id: 'p1', name: 'DeepSeek-V4' }], defaultId: 'p1' }));
    web.get('/api/custom-tools', (_, res) => res.json([]));
    web.use('/api', (_, res) => res.json({ items: [] }));
    web.use(express.static(frontend));

    const server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const win = new BrowserWindow({ show: false, width: 1440, height: 960, webPreferences: { sandbox: true, contextIsolation: true } });
    const run = code => win.webContents.executeJavaScript(code, true);
    const until = (expr, label) => run(`new Promise((resolve,reject)=>{let n=0;const p=()=>{if(${expr})resolve();else if(++n>250)reject(new Error(${JSON.stringify(label || expr)}));else setTimeout(p,25)};p()})`);

    try {
        // ── Part 1: Chat dislike quick-guidance bar ──
        await win.loadURL(`${base}/`);
        await until(`!!window.DragonClaw?.openChat`, 'DragonClaw ready');
        await run(`window.DragonClaw.openChat({ id: 'sess_1', title: '测试会话' }); true`);
        await until(`!!document.querySelector('.dc-msg--ai [data-dc-vote="down"]')`, 'AI reply vote button rendered');

        // Intercept feedback modal call to verify prefilled reason
        await run(`window.__capturedFeedback = null; window.ToolsDialogs = { feedback(opts) { window.__capturedFeedback = opts; } }; true`);

        // Click 👎 -> opens .dc-fb-guide with 5 reason chips + report button
        await run(`document.querySelector('.dc-msg--ai [data-dc-vote="down"]').click(); true`);
        await until(`!!document.querySelector('.dc-fb-guide')`, 'dislike guide opened');
        assert.equal(await run(`document.querySelectorAll('.dc-fb-chip').length`), 5);

        // Select reason chip "数据/事实不准" (inaccurate)
        await run(`document.querySelector('.dc-fb-chip[data-dc-fb-reason="inaccurate"]').click(); true`);
        await until(`document.querySelector('.dc-fb-chip[data-dc-fb-reason="inaccurate"]').classList.contains('is-selected')`, 'reason chip selected');
        await new Promise(r => setTimeout(r, 120));
        assert.ok(feedbackPosts.some(p => p.mid === 'msg_a1' && p.body.rating === 'down' && p.body.reason === 'inaccurate'), 'POST /feedback sent rating=down & reason=inaccurate');

        // Click "附日志提交问题" -> ToolsDialogs.feedback called with reason + log file
        await run(`document.querySelector('[data-dc-fb-report]').click(); true`);
        await until(`!!window.__capturedFeedback`, 'feedback modal triggered');
        const note = await run(`window.__capturedFeedback.note`);
        assert.match(note, /数据\/事实不准/);
        assert.equal(await run(`window.__capturedFeedback.files.length`), 1);

        // Switching to 👍 removes .dc-fb-guide
        await run(`document.querySelector('.dc-msg--ai [data-dc-vote="up"]').click(); true`);
        await until(`!document.querySelector('.dc-fb-guide')`, 'dislike guide removed on upvote');

        // ── Part 2: Requirements top analytics entry & multi-dimensional modal ──
        await win.loadURL(`${base}/requirements`);
        await until(`!!document.querySelector('.req-fb-entry-card[data-req-fb-open]')`, 'top analytics entry rendered');
        const entryText = await run(`document.querySelector('#reqFbEntry').textContent`);
        assert.match(entryText, /75%/);
        assert.match(entryText, /12/);

        // Open detailed analytics modal
        await run(`document.querySelector('.req-fb-entry-cta').click(); true`);
        await until(`document.querySelectorAll('.req-fb-kpi').length === 6`, '6 KPI cards rendered');
        assert.equal(await run(`document.querySelectorAll('.req-fb-bar-col').length`), 3);
        assert.equal(await run(`document.querySelectorAll('.req-fb-sample').length`), 2);

        // Click dislike reason bar to drill-down filter samples
        await run(`document.querySelector('[data-fb-filter-reason="inaccurate"]').click(); true`);
        await until(`document.querySelectorAll('.req-fb-sample').length === 1`, 'reason bar filtered samples to 1');

        // Expand full Q&A
        await run(`document.querySelector('[data-fb-expand="m_down_1"]').click(); true`);
        await until(`document.querySelector('.req-fb-sample .req-fb-qa').textContent.includes('详细分解')`, 'full Q&A expanded');

        // Click "转为需求跟进" -> closes analytics modal and opens prefilled requirement create modal
        await run(`document.querySelector('[data-fb-convert="0"]').click(); true`);
        await until(`getComputedStyle(document.getElementById('reqModal')).display === 'flex'`, 'create requirement modal opened');
        assert.equal(await run(`document.getElementById('reqFbModal').hidden`), true);
        const preTitle = await run(`document.getElementById('reqTitleInput').value`);
        const preDesc = await run(`document.getElementById('reqDescInput').value`);
        assert.match(preTitle, /AI 回答优化.*数据\/事实不准/);
        assert.match(preDesc, /Claude-Sonnet/);
        assert.match(preDesc, /报表看板/);

        console.log('PASS: Chat dislike quick-reason bar + Requirements top multi-dimensional analytics entry, drill-down filters, and convert-to-request flow all verified in Chromium!');
    } finally {
        win.destroy();
        server.close();
        app.quit();
    }
}).catch(err => {
    console.error(err);
    app.exit(1);
});
