'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-feedback-analytics-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');

const repo = require('../backend/models/ai-chat-repository');
const appDb = require('../backend/models/app-db');
const platformDb = require('../backend/models/platform-db');
const controlDb = require('../backend/models/control-db');
const pool = require('../backend/models/tenant-sqlite-pool');

test.after(async () => {
    await pool.closeAll();
    await appDb.closeDatabase();
    await platformDb.closeDatabase();
    await controlDb.closeDatabase();
    try { fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* ignore */ }
});

test('ai-chat-repository: dislike reason persistence and multi-dimensional feedback analytics', async () => {
    await repo.ensureReady();

    const s1Id = await repo.addMessage({ owner: 'alice', pagePath: '/', pageTitle: '主对话工作台', role: 'user', content: '查一下本月 SLA 达标率' });
    await repo.addMessage({ sessionId: s1Id, owner: 'alice', pagePath: '/', pageTitle: '主对话工作台', role: 'model', content: '本月 SLA 达标率为 98.2%', modelName: 'DeepSeek-V4' });
    await repo.addMessage({ sessionId: s1Id, owner: 'alice', pagePath: '/', pageTitle: '主对话工作台', role: 'user', content: '导出成 Word 报告' });
    await repo.addMessage({ sessionId: s1Id, owner: 'alice', pagePath: '/', pageTitle: '主对话工作台', role: 'model', content: '导出失败：权限不足', modelName: 'DeepSeek-V4' });

    const s2Id = await repo.addMessage({ owner: 'bob', pagePath: '/report', pageTitle: '报表看板', role: 'user', content: '对比上季度趋势' });
    await repo.addMessage({ sessionId: s2Id, owner: 'bob', pagePath: '/report', pageTitle: '报表看板', role: 'model', content: '数据汇总可能有偏差', modelName: 'Claude-Sonnet' });
    await repo.addMessage({ sessionId: s2Id, owner: 'bob', pagePath: '/report', pageTitle: '报表看板', role: 'user', content: '再重新算一次' });
    await repo.addMessage({ sessionId: s2Id, owner: 'bob', pagePath: '/report', pageTitle: '报表看板', role: 'model', content: '重新计算完成，已核对一致', modelName: 'Claude-Sonnet' });

    const s1Msgs = await repo.listMessages(s1Id, { owner: 'alice' });
    const s2Msgs = await repo.listMessages(s2Id, { owner: 'bob' });
    const [m1, m2] = s1Msgs.filter(x => x.role === 'model');
    const [m3, m4] = s2Msgs.filter(x => x.role === 'model');

    // Save votes with and without reasons
    const r1 = await repo.setMessageFeedback({ sessionId: s1Id, messageId: m1.id, owner: 'alice', rating: 'up', reason: 'ignored_on_up' });
    assert.equal(r1.rating, 'up');
    assert.equal(r1.reason, '');
    assert.ok(r1.feedbackAt);

    const r2 = await repo.setMessageFeedback({ sessionId: s1Id, messageId: m2.id, owner: 'alice', rating: 'down', reason: 'tool_failed' });
    assert.equal(r2.rating, 'down');
    assert.equal(r2.reason, 'tool_failed');

    const r3 = await repo.setMessageFeedback({ sessionId: s2Id, messageId: m3.id, owner: 'bob', rating: 'down', reason: 'inaccurate' });
    assert.equal(r3.reason, 'inaccurate');

    // Down without reason -> tracked as unspecified
    await repo.setMessageFeedback({ sessionId: s2Id, messageId: m4.id, owner: 'bob', rating: 'down', reason: '' });

    // Verify listMessages returns feedback_reason
    const refreshedS1 = await repo.listMessages(s1Id, { owner: 'alice' });
    const m2Row = refreshedS1.find(x => x.id === m2.id);
    assert.equal(m2Row.feedback, 'down');
    assert.equal(m2Row.feedback_reason, 'tool_failed');

    // Full tenant-wide analytics (admin view)
    const allStats = await repo.getFeedbackAnalytics({ days: 30, owner: null });
    assert.equal(allStats.summary.total, 4);
    assert.equal(allStats.summary.up, 1);
    assert.equal(allStats.summary.down, 3);
    assert.equal(allStats.summary.positiveRate, 25);
    assert.equal(allStats.summary.withReasonDown, 2);
    assert.equal(allStats.summary.uniqueSessions, 2);
    assert.equal(allStats.summary.uniqueUsers, 2);
    assert.equal(allStats.summary.scope, 'all');
    assert.equal(allStats.trend.length, 30);

    // Multi-dimensional breakdowns
    assert.equal(allStats.byModel.length, 2);
    const dsModel = allStats.byModel.find(x => x.model === 'DeepSeek-V4');
    assert.deepEqual(
        { total: dsModel.total, up: dsModel.up, down: dsModel.down, positiveRate: dsModel.positiveRate },
        { total: 2, up: 1, down: 1, positiveRate: 50 }
    );

    assert.equal(allStats.byScene.length, 2);
    assert.ok(allStats.byScene.some(x => x.pagePath === '/report' && x.scene === '报表看板'));

    assert.equal(allStats.byUser.length, 2);
    const reasonKeys = allStats.byReason.map(x => x.reason);
    assert.ok(reasonKeys.includes('tool_failed'));
    assert.ok(reasonKeys.includes('inaccurate'));
    assert.equal(reasonKeys[reasonKeys.length - 1], 'unspecified');

    // Preceding user question hydrated onto samples
    const m2Sample = allStats.samples.find(x => x.id === m2.id);
    assert.equal(m2Sample.question, '导出成 Word 报告');
    assert.equal(m2Sample.reason, 'tool_failed');

    // Filtering by reason / keyword
    const filteredReason = await repo.getFeedbackAnalytics({ days: 30, reason: 'inaccurate', owner: null });
    assert.equal(filteredReason.samples.length, 1);
    assert.equal(filteredReason.samples[0].id, m3.id);

    const filteredSessionKeyword = await repo.getFeedbackAnalytics({ days: 30, query: 'SLA', owner: null });
    assert.equal(filteredSessionKeyword.samples.length, 2);

    const filteredReplyKeyword = await repo.getFeedbackAnalytics({ days: 30, query: '98.2%', owner: null });
    assert.equal(filteredReplyKeyword.samples.length, 1);
    assert.equal(filteredReplyKeyword.samples[0].id, m1.id);

    // Owner scoping (non-admin only sees own data)
    const aliceOnly = await repo.getFeedbackAnalytics({ days: 30, owner: 'alice' });
    assert.equal(aliceOnly.summary.scope, 'mine');
    assert.equal(aliceOnly.summary.total, 2);
    assert.equal(aliceOnly.summary.up, 1);
    assert.equal(aliceOnly.summary.down, 1);
    assert.ok(aliceOnly.samples.every(x => x.user === 'alice'));
});

test('frontend contract: dislike guidance bar and requirements top analytics entry are wired', () => {
    const dcJs = fs.readFileSync(path.join(ROOT, 'frontend/js/home/dragon-claw.js'), 'utf8');
    const dcCss = fs.readFileSync(path.join(ROOT, 'frontend/css/dragon-claw.css'), 'utf8');
    const reqHtml = fs.readFileSync(path.join(ROOT, 'frontend/pages/requirements.html'), 'utf8');
    const reqAnalyticsJs = fs.readFileSync(path.join(ROOT, 'frontend/js/shared/requirements-feedback-analytics.js'), 'utf8');
    const reqCss = fs.readFileSync(path.join(ROOT, 'frontend/css/requirements-appearance.css'), 'utf8');

    assert.match(dcJs, /renderFeedbackGuide/);
    assert.match(dcJs, /data-dc-fb-reason/);
    assert.match(dcJs, /data-dc-fb-report/);
    assert.match(dcJs, /voteReasonReport/);
    assert.match(dcCss, /\.dc-fb-guide\s*\{/);
    assert.match(dcCss, /\.dc-fb-chip\.is-selected/);

    assert.match(reqHtml, /id="reqFbEntry"/);
    assert.match(reqHtml, /id="reqFbModal"/);
    assert.match(reqHtml, /requirements-feedback-analytics\.js/);
    assert.match(reqAnalyticsJs, /\/api\/ai\/feedback\/analytics/);
    assert.match(reqAnalyticsJs, /convertSampleToRequirement/);
    assert.match(reqCss, /\.req-fb-entry-card\s*\{/);
    assert.match(reqCss, /\.req-fb-modal\s*\{/);
});
