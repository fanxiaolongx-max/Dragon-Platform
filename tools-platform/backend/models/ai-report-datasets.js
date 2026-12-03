// Dataset catalog for AI report cells: every platform module and custom tool that stores data is exposed as tables
// (arrays of records found in its JSON), resolved per report month. Columns that look like secrets are never exposed.
const rules = require('../../frontend/js/monthly-designer/source-rules');

const SECRET_KEY_RE = /secret|token|passw|credential|auth|api_?key|private|cookie/i;
const MAX_ROWS = 50000;
const MAX_DATASETS_PER_SOURCE = 16;
const MAX_DEPTH = 5;

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeKey = key => !SECRET_KEY_RE.test(String(key));

// First YYYY-MM found in the usual period fields, so snapshots can be matched to a report month.
function monthOf(item, fields = ['month', 'period', 'targetMonth', 'target_period', 'startDate', 'name', 'timestamp', 'capturedAt', 'createdAt']) {
    for (const field of fields) {
        const match = String(item?.[field] ?? '').match(/(20\d{2})[-_年/.]?(0[1-9]|1[0-2])(?!\d)/);
        if (match) return `${match[1]}-${match[2]}`;
    }
    return '';
}

// Rows keep scalar values and flatten one level of nested objects (a.b); nested arrays are left out.
function toRow(value, prefix = '') {
    const row = {};
    if (!isPlainObject(value)) return { value };
    for (const [key, item] of Object.entries(value)) {
        if (!safeKey(key)) continue;
        if (isPlainObject(item) && !prefix) Object.assign(row, toRow(item, key + '.'));
        else if (!Array.isArray(item) && !isPlainObject(item)) row[prefix + key] = item;
    }
    return row;
}

// Walks a JSON value and returns every array of records, plus maps of records ({TE:{…}, ORG:{…}}) as keyed rows.
function findTables(value, path = '', depth = 0, found = []) {
    if (found.length >= MAX_DATASETS_PER_SOURCE || depth > MAX_DEPTH || value === null || typeof value !== 'object') return found;
    if (Array.isArray(value)) {
        const records = value.filter(isPlainObject);
        if (records.length && records.length >= value.length * 0.6) found.push({ path: path || '(root)', rows: () => records.slice(0, MAX_ROWS).map(item => toRow(item)) });
        else value.slice(0, 3).forEach((item, index) => findTables(item, `${path}[${index}]`, depth + 1, found));
        return found;
    }
    const entries = Object.entries(value).filter(([key]) => safeKey(key));
    // Groups of same-shaped record lists keyed by date or name ({"2026-10-07":[…], …}) become one table with a group column.
    const groups = entries.filter(([, item]) => Array.isArray(item) && item.length && item.every(isPlainObject));
    if (groups.length >= 3 && groups.length >= entries.length * 0.8) {
        found.push({ path: path ? `${path}.*` : '*', rows: () => groups.flatMap(([key, list]) => list.map(item => ({ group: key, ...toRow(item) }))).slice(0, MAX_ROWS) });
        return found;
    }
    const objectValues = entries.filter(([, item]) => isPlainObject(item) && Object.keys(item).length >= 2);
    if (path && objectValues.length >= 2 && objectValues.length === entries.length) {
        found.push({ path, rows: () => objectValues.slice(0, MAX_ROWS).map(([key, item]) => ({ key, ...toRow(item) })) });
    }
    for (const [key, item] of entries) if (item && typeof item === 'object') findTables(item, path ? `${path}.${key}` : key, depth + 1, found);
    return found;
}

function columnsOf(rows) {
    const columns = new Set();
    for (const row of rows.slice(0, 200)) Object.keys(row).forEach(key => columns.add(key));
    return [...columns].slice(0, 80);
}

// Each connector lists its JSON documents for a month: { scope, name, period, value }.
const connectors = {
    sla: { label: 'SLA 导入快照', async documents(month) {
        const out = await require('./sla-snapshots-repository').listSnapshots({ includePayload: true });
        const list = Array.isArray(out) ? out : out?.items || [];
        const forMonth = list.filter(item => slaMonth(item) === month).sort((a, b) => rules.time(b.timestamp) - rules.time(a.timestamp));
        return forMonth.slice(0, 1).map(item => ({ scope: 'latest', name: `SLA 快照 ${item.timestamp}`, period: month, value: item }));
    } },
    frt: { label: 'FRT 快照', async documents(month) {
        const out = await require('./frt-snapshots-repository').listSnapshots({});
        const list = (Array.isArray(out) ? out : out?.items || []).filter(item => monthOf(item) === month);
        return list.slice(0, 1).map(item => ({ scope: 'latest', name: `FRT ${item.month || ''}`, period: month, value: item }));
    } },
    monthlySnapshots: { label: '月度快照', async documents(month) {
        const list = await require('./monthly-snapshots-repository').listSnapshots({ month, includePayload: true });
        return (Array.isArray(list) ? list : list?.items || []).map(item => ({ scope: `${item.toolKey}/${item.topicKey}`, name: item.name || item.toolKey, period: month, value: item.payload?.projectData || item.payload || item }));
    } },
    topic: { label: '专题分析快照', async documents(month) {
        const repo = require('./topic-snapshots-repository');
        const out = await repo.listSnapshots({});
        const list = (Array.isArray(out) ? out : out?.items || []).filter(item => monthOf(item) === month);
        const documents = [];
        for (const item of list.slice(0, 4)) {
            const full = await repo.getSnapshot(item.id).catch(() => null);
            documents.push({ scope: item.platform || item.id, name: item.name || item.platform, period: month, value: full?.payload || full || item });
        }
        return documents;
    } },
    meeting: { label: '会议考勤快照', async documents(month) { return periodSnapshots('./meeting-snapshots-repository', month); } },
    incentive: { label: '操作激励快照', async documents(month) { return periodSnapshots('./operation-incentive-snapshots-repository', month); } },
    duty: { label: '夜间值班表', async documents(month) {
        const roster = await require('./duty-roster-repository').getDutyRoster(month);
        return roster?.isSaved ? [{ scope: 'month', name: roster.title || `值班表 ${month}`, period: month, value: roster }] : [];
    } },
    rewardPenalty: { label: '部门奖惩（负向事件）', async documents() {
        const { snapshotMappings, ...state } = await require('./department-reward-penalty-repository').list() || {};
        return [{ scope: 'current', name: '负向事件数据', period: 'current', value: state }];
    } },
    rewardProgram: { label: '奖励申报', async documents() {
        return [{ scope: 'current', name: '奖励申报', period: 'current', value: { applications: await require('./reward-program-repository').listApplications('', true) } }];
    } },
    surveys: { label: '问卷', async documents() {
        const repo = require('./survey-repository');
        return [{ scope: 'current', name: '问卷提交', period: 'current', value: { submissions: await repo.listAllSubmissions() } }];
    } },
    tools: { label: '自定义工具', async documents(month) {
        const toolsRepo = require('./custom-tools-repository');
        const snapshotsRepo = require('./custom-tools-snapshots-repository');
        const documents = [];
        for (const tool of await toolsRepo.listTools()) {
            const state = await toolsRepo.getToolState(tool.slug).catch(() => null);
            if (state?.data && JSON.stringify(state.data).length > 2) documents.push({ scope: `${tool.slug}:state`, name: `${tool.name}（当前数据）`, period: 'current', value: state.data });
            const snapshots = await snapshotsRepo.listSnapshots(tool.slug).catch(() => []);
            const match = snapshots.find(item => monthOf({ name: item.name, summary: JSON.stringify(item.summary || '') }, ['name', 'summary']) === month);
            if (match) {
                const full = await snapshotsRepo.getSnapshot(tool.slug, match.id).catch(() => null);
                if (full?.payload) documents.push({ scope: `${tool.slug}:snapshot`, name: `${tool.name}（${month} 快照）`, period: month, value: full.payload });
            }
        }
        return documents;
    } },
    reportDb: { label: '月度评分与大屏快照', documents: month => readReportDbDocuments(month) },
    requirementsDb: { label: '需求管理看板', documents: () => readRequirementsDbDocuments() },
    platformOps: { label: '平台使用与 AI 活跃度', documents: month => readPlatformOpsDocuments(month) }
};

function sqliteAll(connection, sql, params = []) {
    return new Promise((resolve, reject) => {
        connection.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows || []));
    });
}

function snapPeriod(monthNum, createdAt) {
    const year = Number(String(createdAt || '').slice(0, 4)) || new Date().getUTCFullYear();
    const createdMonth = Number(String(createdAt || '').slice(5, 7)) || monthNum;
    const adjustedYear = monthNum > createdMonth + 5 ? year - 1 : year;
    return `${adjustedYear}-${String(monthNum).padStart(2, '0')}`;
}

async function readReportDbDocuments(month) {
    const fs = require('node:fs');
    const pool = require('./tenant-sqlite-pool');
    const dbPath = pool.databasePath('report.db', 'report');
    if (!fs.existsSync(dbPath) || fs.statSync(dbPath).size === 0) return [];
    const conn = pool.getConnection('report.db', 'report');
    const existing = new Set((await sqliteAll(conn, "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('ReportSnapshots', 'ReportCategoryScores', 'ReportMetricData')")).map(r => r.name));
    if (!existing.has('ReportSnapshots') || !existing.has('ReportMetricData')) return [];

    const snapshotsRaw = await sqliteAll(conn, `
        SELECT s.id AS seq, s.snapshot_id, s.month, substr(s.created_at, 1, 10) AS date, s.created_at,
               COUNT(m.id) AS total_metrics,
               SUM(CASE WHEN m.is_failing = 1 THEN 1 ELSE 0 END) AS fail_count,
               SUM(CASE WHEN m.is_failing = 0 THEN 1 ELSE 0 END) AS pass_count,
               SUM(CASE WHEN m.cat_name != '整体' THEN 1 ELSE 0 END) AS group_metrics,
               SUM(CASE WHEN m.cat_name != '整体' AND m.is_failing = 1 THEN 1 ELSE 0 END) AS group_fails
        FROM ReportSnapshots s
        LEFT JOIN ReportMetricData m ON m.snapshot_id = s.snapshot_id
        GROUP BY s.snapshot_id
        ORDER BY s.id DESC
        LIMIT 120
    `);
    if (!snapshotsRaw.length) return [];

    const snapshots = snapshotsRaw.slice().reverse().map(row => {
        const total = Number(row.total_metrics) || 0;
        const fails = Number(row.fail_count) || 0;
        const gTotal = Number(row.group_metrics) || 0;
        const gFails = Number(row.group_fails) || 0;
        const period = row.month ? snapPeriod(Number(row.month), row.created_at) : String(row.date || '').slice(0, 7);
        return {
            snapshot_id: row.snapshot_id,
            month: row.month,
            period,
            date: row.date,
            total_metrics: total,
            fail_count: fails,
            pass_count: Number(row.pass_count) || 0,
            pass_rate: total ? Number((((total - fails) / total) * 100).toFixed(1)) : 0,
            group_metrics: gTotal,
            group_fails: gFails,
            group_pass_rate: gTotal ? Number((((gTotal - gFails) / gTotal) * 100).toFixed(1)) : 0
        };
    });

    const targetMonthNum = /^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') ? Number(month.slice(5, 7)) : 0;
    const activeSnap = (targetMonthNum && snapshotsRaw.find(s => Number(s.month) === targetMonthNum)) || snapshotsRaw[0];
    const resolvedPeriod = activeSnap.month ? snapPeriod(Number(activeSnap.month), activeSnap.created_at) : (month || 'latest');

    const catScores = existing.has('ReportCategoryScores')
        ? await sqliteAll(conn, `
            SELECT c.snapshot_id, substr(s.created_at, 1, 10) AS date, c.month, c.cat_name,
                   ROUND(c.base_score, 2) AS base_score,
                   ROUND(c.manual_score, 2) AS manual_score,
                   ROUND(c.final_score, 2) AS final_score
            FROM ReportCategoryScores c
            JOIN ReportSnapshots s ON s.snapshot_id = c.snapshot_id
            ORDER BY s.id ASC, c.final_score DESC
        `)
        : [];

    const metrics = await sqliteAll(conn, `
        SELECT snapshot_id, cat_name, metric_label, weight, target_val, raw_val, num_val,
               is_failing, gap, ROUND(earned_score, 2) AS earned_score,
               proportional_scoring, ROUND(completion_ratio, 4) AS completion_ratio, month
        FROM ReportMetricData
        WHERE snapshot_id = ?
        ORDER BY is_failing DESC, weight DESC, cat_name ASC
    `, [activeSnap.snapshot_id]);

    const metricStatsByCat = new Map();
    for (const row of metrics) {
        const entry = metricStatsByCat.get(row.cat_name) || { total: 0, fail: 0, pass: 0 };
        entry.total += 1;
        if (Number(row.is_failing) === 1) entry.fail += 1;
        else entry.pass += 1;
        metricStatsByCat.set(row.cat_name, entry);
    }

    const latestScores = catScores
        .filter(row => row.snapshot_id === activeSnap.snapshot_id)
        .map(row => {
            const stat = metricStatsByCat.get(row.cat_name) || { total: 0, fail: 0, pass: 0 };
            return {
                ...row,
                total_metrics: stat.total,
                fail_count: stat.fail,
                pass_count: stat.pass,
                pass_rate: stat.total ? Number(((stat.pass / stat.total) * 100).toFixed(1)) : 0
            };
        })
        .sort((a, b) => Number(b.final_score) - Number(a.final_score));

    return [
        { scope: 'snapshots', name: '运营质量 · 历史快照趋势', period: resolvedPeriod, value: { rows: snapshots } },
        { scope: 'latestScores', name: `运营质量 · 客户群得分 (${resolvedPeriod})`, period: resolvedPeriod, value: { rows: latestScores } },
        { scope: 'categoryScores', name: '运营质量 · 客户群历史得分', period: resolvedPeriod, value: { rows: catScores } },
        { scope: 'metrics', name: `运营质量 · 指标达标明细 (${resolvedPeriod})`, period: resolvedPeriod, value: { rows: metrics } }
    ];
}

async function readRequirementsDbDocuments() {
    const fs = require('node:fs');
    const tenant = require('./tenant-context');
    const pool = require('./tenant-sqlite-pool');
    if (tenant.getTenantId() !== tenant.DEFAULT_TENANT_ID) return [];
    const dbPath = pool.databasePath('requirements.db', 'data');
    if (!fs.existsSync(dbPath) || fs.statSync(dbPath).size === 0) return [];
    const conn = pool.getConnection('requirements.db', 'data');
    const existing = new Set((await sqliteAll(conn, "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('Requirements', 'RequirementLogs')")).map(r => r.name));
    if (!existing.has('Requirements')) return [];

    const items = await sqliteAll(conn, `
        SELECT id, title, status, creator, assignee, category, urgent,
               substr(created_at, 1, 10) AS created_date,
               substr(created_at, 1, 7) AS created_month,
               substr(updated_at, 1, 10) AS updated_date,
               substr(updated_at, 1, 7) AS updated_month,
               CASE WHEN skill_publication IS NOT NULL AND skill_publication != '' THEN 1 ELSE 0 END AS has_skill_pub
        FROM Requirements
        ORDER BY id DESC
    `);
    const logs = existing.has('RequirementLogs')
        ? await sqliteAll(conn, `
            SELECT req_id, old_status, new_status, operator,
                   substr(created_at, 1, 10) AS date,
                   substr(created_at, 1, 7) AS month
            FROM RequirementLogs
            ORDER BY id DESC
            LIMIT 500
        `)
        : [];
    return [{ scope: 'board', name: '需求管理看板', period: 'current', value: { items, logs } }];
}

const BUILTIN_TOOL_LABELS = {
    uivf12: '数据抓取 (UIVF12)',
    monthly: '月报页面',
    sla: '数据导入 (SLA)',
    report: '报表看板',
    requirements: '需求管理',
    expedite: '一键催办',
    bigscreen: '大屏看板',
    'ai-bi': 'AI BI',
    'ai-report': 'AI 智能月报',
    'topic-analysis': '专题分析',
    'duty-roster': '夜间值班表',
    'db-explorer': '数据库浏览',
    frt: 'FRT 分析',
    praudit: '变更稽查'
};

async function readPlatformOpsDocuments(month) {
    const appDb = require('./app-db');
    const tables = new Set((await appDb.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('platform_usage_daily', 'ai_chat_sessions', 'channel_messages', 'custom_tools')")).map(r => r.name));
    const customNames = new Map();
    if (tables.has('custom_tools')) {
        for (const row of await appDb.all('SELECT slug, name FROM custom_tools')) {
            if (row.slug) customNames.set(`custom:${row.slug}`, row.name || row.slug);
        }
    }
    const toolUsage = tables.has('platform_usage_daily')
        ? (await appDb.all(`
            SELECT tool_key, SUM(open_count) AS opens, COUNT(DISTINCT usage_date) AS active_days,
                   MIN(usage_date) AS first_day, MAX(usage_date) AS last_day
            FROM platform_usage_daily
            GROUP BY tool_key
            ORDER BY opens DESC
        `)).map(row => ({
            ...row,
            label: customNames.get(row.tool_key) || BUILTIN_TOOL_LABELS[row.tool_key] || String(row.tool_key || '').replace(/^custom:/, ''),
            is_custom: String(row.tool_key || '').startsWith('custom:') ? 1 : 0
        }))
        : [];
    const dailyUsage = tables.has('platform_usage_daily')
        ? await appDb.all(`
            SELECT usage_date AS day, substr(usage_date, 1, 7) AS month,
                   SUM(open_count) AS opens, COUNT(DISTINCT tool_key) AS active_tools
            FROM platform_usage_daily
            GROUP BY usage_date
            ORDER BY usage_date ASC
        `)
        : [];
    const aiSessions = tables.has('ai_chat_sessions')
        ? await appDb.all(`
            SELECT page_path, page_title, substr(updated_at, 1, 7) AS month,
                   COUNT(*) AS sessions,
                   SUM(CASE WHEN is_archived = 1 THEN 1 ELSE 0 END) AS archived
            FROM ai_chat_sessions
            GROUP BY page_path, page_title, month
            ORDER BY month ASC, sessions DESC
        `)
        : [];
    const channelMessages = tables.has('channel_messages')
        ? await appDb.all(`
            SELECT channel, direction, substr(created_at, 1, 7) AS month, status, COUNT(*) AS count
            FROM channel_messages
            GROUP BY channel, direction, month, status
            ORDER BY month ASC
        `)
        : [];
    const docs = [];
    if (toolUsage.length) docs.push({ scope: 'toolUsage', name: '平台工具使用热度', period: month || 'current', value: { rows: toolUsage } });
    if (dailyUsage.length) docs.push({ scope: 'dailyUsage', name: '平台每日访问趋势', period: month || 'current', value: { rows: dailyUsage } });
    if (aiSessions.length) docs.push({ scope: 'aiSessions', name: 'AI 对话会话统计', period: month || 'current', value: { rows: aiSessions } });
    if (channelMessages.length) docs.push({ scope: 'channelMessages', name: '外部频道消息触达', period: month || 'current', value: { rows: channelMessages } });
    return docs;
}

function slaMonth(item) {
    const target = Number(item.selectedTargetMonth);
    if (!(target >= 1 && target <= 12)) return monthOf(item);
    const date = new Date(item.timestamp);
    const year = date.getUTCFullYear() - (target - (date.getUTCMonth() + 1) >= 6 ? 1 : 0);
    return `${year}-${String(target).padStart(2, '0')}`;
}

async function periodSnapshots(module, month) {
    const out = await require(module).listSnapshots({ includePayload: true });
    const list = (Array.isArray(out) ? out : out?.items || []).filter(item => monthOf(item) === month);
    return list.slice(0, 2).map(item => ({ scope: 'latest', name: item.name || item.period || month, period: month, value: item.payload || item }));
}

// One pass over every connector for a month; failures in one source never hide the others.
async function collect(month) {
    const tables = [];
    const errors = [];
    for (const [connector, { label, documents }] of Object.entries(connectors)) {
        try {
            for (const document of await documents(month)) {
                for (const table of findTables(document.value)) {
                    tables.push({ id: `${connector}|${document.scope}|${table.path}`, source: label, document: document.name, path: table.path, period: document.period, rows: table.rows });
                }
            }
        } catch (error) {
            errors.push({ source: label, error: error.message });
        }
    }
    return { tables, errors };
}

async function listDatasets(month) {
    const { tables, errors } = await collect(month);
    return {
        datasets: tables.map(table => {
            const rows = table.rows();
            return { id: table.id, source: table.source, name: `${table.document} · ${table.path}`, period: table.period, rowCount: rows.length, columns: columnsOf(rows).slice(0, 30) };
        }).filter(item => item.rowCount),
        unavailable: errors
    };
}

async function readDataset(id, month, { sample = 0 } = {}) {
    const { tables } = await collect(month);
    const table = tables.find(item => item.id === id);
    if (!table) return null;
    const rows = table.rows();
    return { id, month, source: table.source, name: `${table.document} · ${table.path}`, period: table.period, headers: columnsOf(rows), rowCount: rows.length, rows: sample ? rows.slice(0, sample) : rows };
}

module.exports = { listDatasets, readDataset, findTables, monthOf };
