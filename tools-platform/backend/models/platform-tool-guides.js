// 平台工具使用说明：用当前配置的模型读每个工具的页面和代码，生成一份面向用户的说明（摘要、适用场景、用户可能的说法、
// 操作步骤、工作原理、注意事项），存进租户库 ai_tool_guides。
// - 供 Dragon Claw 的 find_platform_tools / read_tool_guide 按需查询，并作为虚拟文档进入项目知识库检索；
// - 工具源码变了（按内容哈希）才标记为待更新，生成只处理缺失和过期的，管理员在「智能体工具」设置页手动触发，控制模型消耗；
// - 工具目录：首页的平台页面卡片（frontend/index.html）+ 当前租户的自定义工具（含内置工具）。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { run, get, all, getDatabase } = require('./app-db');
const { getTenantId, getDataDir, DEFAULT_TENANT_ID } = require('./tenant-context');
const { isSuperAdmin } = require('../middleware/auth');

const FRONTEND = path.join(__dirname, '../../frontend');
const SOURCE_CHARS = 24000;      // 每个工具交给模型的源码上限（约 1.2 万 token）
const FILE_CHARS = 12000;
const GUIDE_OUTPUT_TOKENS = 1800;
const PAGE_ALIASES = { monthly: 'ai-report' };
const SKIP_FILE = /(?:^|\/)(?:vendor|node_modules|dist|build|backups?|data)(?:\/|$)|\.min\.js$|(?:^|\/)(?:THIRD_PARTY[^/]*|LICENSE[^/]*|CHANGELOG[^/]*|AGENTS\.md|CLAUDE\.md)$/i;
// 测试可用 TOOLS_BUILTIN_GUIDES_FILE 指向临时副本，避免模拟生成的说明写回仓库里的预置文件
const BUILTIN_STORE_FILE = process.env.TOOLS_BUILTIN_GUIDES_FILE || path.join(__dirname, 'builtin-tool-guides.json');

function readBuiltinStore() {
    if (!fs.existsSync(BUILTIN_STORE_FILE)) return {};
    try {
        const raw = fs.readFileSync(BUILTIN_STORE_FILE, 'utf8');
        return JSON.parse(raw) || {};
    } catch (_) {
        return {};
    }
}

/** 从内置预置 JSON 导入说明（用于新机器、全新库或未生成说明时的开箱即用） */
async function seedFromBuiltinStore() {
    if (process.env.TOOLS_DISABLE_BUILTIN_GUIDES_SEED === '1') return;
    const store = readBuiltinStore();
    const entries = Object.entries(store);
    if (!entries.length) return;
    for (const [toolId, item] of entries) {
        if (!item || !item.guide) continue;
        await run(`INSERT INTO ai_tool_guides (tool_id, title, summary, guide, source_hash, model, generated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(tool_id) DO NOTHING`,
        [toolId, item.title || '', item.summary || '', item.guide || '', item.source_hash || '', item.model || 'builtin', item.generated_at || new Date().toISOString()]);
    }
}

function isBuiltinGuideToolId(toolId) {
    const id = String(toolId || '');
    if (id.startsWith('page:')) return true;
    if (!id.startsWith('custom:')) return false;
    const slug = id.slice('custom:'.length);
    if (!slug) return false;
    const { BUILTIN_TOOLS_DIR } = require('./custom-tools-repository');
    const dir = path.resolve(process.env.TOOLS_BUILTIN_TOOLS_DIR || BUILTIN_TOOLS_DIR);
    return fs.existsSync(path.join(dir, slug));
}

/** 将当前数据库内已有的「内置页面 + 已转为内置的工具」说明同步落盘到内置 JSON（方便 Git 跟踪与发布） */
async function syncToBuiltinStore() {
    if (getTenantId() !== DEFAULT_TENANT_ID || process.env.TOOLS_DISABLE_BUILTIN_GUIDES_SEED === '1') return;
    if (process.env.TOOLS_BUILTIN_TOOLS_DIR && !process.env.TOOLS_BUILTIN_GUIDES_FILE) return;
    try {
        const rows = await all('SELECT tool_id, title, summary, guide, source_hash, model, generated_at FROM ai_tool_guides ORDER BY tool_id ASC');
        if (!rows || !rows.length) return;
        const current = readBuiltinStore();
        for (const key of Object.keys(current)) {
            if (!isBuiltinGuideToolId(key)) delete current[key];
        }
        for (const row of rows) {
            if (!isBuiltinGuideToolId(row.tool_id)) continue;
            current[row.tool_id] = {
                tool_id: row.tool_id,
                title: row.title,
                summary: row.summary,
                guide: row.guide,
                source_hash: row.source_hash,
                model: row.model,
                generated_at: row.generated_at
            };
        }
        fs.writeFileSync(BUILTIN_STORE_FILE, JSON.stringify(current, null, 2), 'utf8');
    } catch (err) {
        console.warn('[tool-guides] 同步至预置说明文件失败：', err.message || err);
    }
}

const readyByDb = new WeakMap();
async function ensureReady() {
    const key = getDatabase();
    if (!readyByDb.has(key)) {
        const pending = (async () => {
            await run(`CREATE TABLE IF NOT EXISTS ai_tool_guides (
                tool_id TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT '',
                summary TEXT NOT NULL DEFAULT '',
                guide TEXT NOT NULL DEFAULT '',
                source_hash TEXT NOT NULL DEFAULT '',
                model TEXT NOT NULL DEFAULT '',
                generated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )`);
            await seedFromBuiltinStore();
        })();
        readyByDb.set(key, pending);
        pending.catch(() => readyByDb.delete(key));
    }
    return readyByDb.get(key);
}

const decode = text => String(text || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

/** 首页的平台页面卡片 */
function pageTools() {
    let html = '';
    try { html = fs.readFileSync(path.join(FRONTEND, 'index.html'), 'utf8'); } catch (_error) { return []; }
    const tools = [];
    const re = /<a href="(\/[^"]*)" class="tool-card[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
    let match;
    while ((match = re.exec(html))) {
        const body = match[2];
        const pick = cls => decode((new RegExp(`class="${cls}"[^>]*>([\\s\\S]*?)<\\/div>`).exec(body) || [])[1]);
        const tags = [...body.matchAll(/class="feature-tag[^"]*"[^>]*>([\s\S]*?)<\/span>/g)].map(item => decode(item[1])).filter(Boolean);
        const name = match[1].replace(/^\//, '').split(/[/?#]/)[0];
        tools.push({ id: `page:${match[1]}`, kind: 'page', title: pick('card-title'), description: pick('card-desc'), href: match[1], tags, page: PAGE_ALIASES[name] || name });
    }
    return tools;
}

async function customTools(user) {
    const repo = require('./custom-tools-repository');
    const distribution = require('./tool-distribution');
    const tools = user ? await distribution.listAvailable(user) : await repo.listTools();
    const entries = await Promise.all(tools.map(async tool => {
        const source = tool.shared ? await distribution.resolveTool(tool.slug, user) : { sourceTenant: getTenantId() };
        if (!source) return null;
        return { id: `custom:${tool.slug}`, kind: 'custom', title: tool.name, description: tool.description || '', href: tool.href || `/custom-tools/${tool.slug}/`,
            tags: (tool.tags || []).map(tag => String(tag?.label || tag?.name || tag)).filter(Boolean),
            dir: path.join(getDataDir(source.sourceTenant), 'custom-tools', tool.slug) };
    }));
    return entries.filter(Boolean);
}

/** 当前租户的工具目录 */
async function catalog(user) {
    const pageDistribution = require('./page-distribution');
    const allowedPages = !user || isSuperAdmin(user) ? null : await pageDistribution.allowedPageSet(user);
    const pages = pageTools().filter(tool => {
        if (!allowedPages) return true;
        const pageId = pageDistribution.normalizePageId(tool.href || tool.id);
        return pageId ? allowedPages.has(pageId) : false;
    });
    return [...pages, ...await customTools(user)];
}

async function visibleGuideDocPaths(user) {
    const tools = await catalog(user);
    return new Set(tools.map(tool => `tool-guides/${tool.id.replace(/[^\w.-]+/g, '_')}.md`));
}

function walk(dir, files = [], depth = 0, base = dir) {
    if (depth > 3) return files;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_error) { return files; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, entry.name);
        // 按工具目录内的相对路径判断（自定义工具本身就在 data/custom-tools 下）
        if (entry.name.startsWith('.') || SKIP_FILE.test(path.relative(base, full).replace(/\\/g, '/'))) continue;
        if (entry.isDirectory()) walk(full, files, depth + 1, base);
        else if (/\.(html?|js|md|txt|json)$/i.test(entry.name) && !/^package(-lock)?\.json$/i.test(entry.name)) files.push(full);
    }
    return files;
}

/** 工具的源码文件：说明文档优先，其次页面，再是脚本 */
function sourceFiles(tool) {
    let files = [];
    if (tool.kind === 'page') {
        files = [path.join(FRONTEND, 'pages', `${tool.page}.html`), path.join(FRONTEND, 'js', `${tool.page}.js`), ...walk(path.join(FRONTEND, 'js', tool.page))];
    } else if (tool.dir) {
        files = walk(tool.dir);
    }
    const rank = file => (/readme[^/\\]*$/i.test(file) ? 0 : /\.html?$/i.test(file) ? 1 : /\.md$/i.test(file) ? 2 : /manifest|tool\.json/i.test(file) ? 3 : 4);
    return files.filter(file => fs.existsSync(file)).sort((a, b) => rank(a) - rank(b));
}

function readSources(tool) {
    const parts = [];
    let used = 0;
    const base = tool.kind === 'page' ? FRONTEND : tool.dir;
    for (const file of sourceFiles(tool)) {
        if (used >= SOURCE_CHARS) break;
        let text = '';
        try { text = fs.readFileSync(file, 'utf8'); } catch (_error) { continue; }
        if (/\.html?$/i.test(file)) text = text.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<svg[\s\S]*?<\/svg>/gi, '<svg/>');
        text = text.slice(0, Math.min(FILE_CHARS, SOURCE_CHARS - used));
        used += text.length;
        parts.push(`### ${path.relative(base, file)}\n${text}`);
    }
    return parts.join('\n\n');
}

const hashOf = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 24);

/** 工具清单与说明状态：missing / stale / ready */
async function status(user, tools) {
    await ensureReady();
    tools ||= await catalog(user);
    const rows = new Map((await all('SELECT tool_id, summary, source_hash, model, generated_at FROM ai_tool_guides')).map(row => [row.tool_id, row]));
    const items = tools.map(tool => {
        const row = rows.get(tool.id);
        const state = !row ? 'missing' : row.source_hash !== hashOf(readSources(tool)) ? 'stale' : 'ready';
        return { id: tool.id, title: tool.title, href: tool.href, kind: tool.kind, state, summary: row?.summary || '', model: row?.model || '', generatedAt: row?.generated_at || '' };
    });
    const count = state => items.filter(item => item.state === state).length;
    return { items, total: items.length, ready: count('ready'), stale: count('stale'), missing: count('missing'), job: publicJob(jobs.get(getTenantId())), autoUpdate: !user || isSuperAdmin(user) ? getAutoUpdateStatus() : null };
}

const PROMPT = `你是 Dragon Claw 工具中台的产品文档作者。下面是平台上一个工具的名称、简介和源码（页面与脚本）。
请写一份给普通用户看的使用说明，严格按下面的格式输出 Markdown，不要输出其他内容：

摘要：<一句话，不超过 40 字，说清它能帮用户解决什么问题>

## 能做什么
<3–6 条要点>

## 什么时候用
<列出 4–8 种用户可能的说法或需求，比如「每个月要把站点指标整理成报表」，帮助按需求找到这个工具>

## 怎么用
<编号步骤，用页面上实际出现的按钮、标签、字段名称；有多种用法时分小节>

## 工作原理
<数据从哪来、经过哪些处理、结果保存在哪里或发到哪里；只写源码里看得出来的>

## 注意事项
<权限、数据范围、常见问题；没有就写「无」>

要求：只根据源码和简介写，看不出来的不要编；不要贴大段代码；不要出现密钥、账号或内网地址。`;

function parseGuide(text) {
    const clean = String(text || '').replace(/^```(?:markdown)?\s*|\s*```$/g, '').trim();
    const summary = (/^\s*摘要[:：]\s*(.+)$/m.exec(clean) || [])[1] || '';
    const guide = clean.replace(/^\s*摘要[:：].*$/m, '').trim();
    return { summary: summary.trim().slice(0, 80), guide: guide.slice(0, 12000) };
}

async function generateOne(tool, { client, signal }) {
    const sources = readSources(tool);
    const prompt = `${PROMPT}\n\n工具名称：${tool.title}\n入口：${tool.href}\n简介：${tool.description || '（无）'}\n标签：${tool.tags.join('、') || '（无）'}\n\n源码：\n${sources || '（没有找到源码）'}`;
    const { redactText } = require('./ai-sensitive-data');
    const secrets = await require('./ai-settings-repository').getRedactionSecrets().catch(() => []);
    const result = await client.generateText({ prompt: redactText(prompt, { secrets }), maxOutputTokens: GUIDE_OUTPUT_TOKENS, temperature: 0.2, signal });
    const parsed = parseGuide(redactText(String(result.text || ''), { secrets }));
    if (!parsed.guide) throw new Error('模型没有返回说明');
    await run(`INSERT INTO ai_tool_guides (tool_id, title, summary, guide, source_hash, model, generated_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(tool_id) DO UPDATE SET title = excluded.title, summary = excluded.summary, guide = excluded.guide, source_hash = excluded.source_hash, model = excluded.model, generated_at = CURRENT_TIMESTAMP`,
    [tool.id, tool.title, parsed.summary, parsed.guide, hashOf(sources), String(client.model || '')]);
    await syncToBuiltinStore();
    return parsed;
}

// ── 生成任务（每个租户一个，后台执行，设置页轮询进度） ─────
const jobs = new Map();
const publicJob = job => {
    if (!job) return null;
    const { promise: _promise, ...visible } = job;
    return visible;
};

/**
 * 生成缺失和过期的说明（force 时全部重新生成，ids 时只生成这些）。立即返回任务状态，后台逐个执行。
 * @param {{ force?: boolean, ids?: string[], client?: object }} options client 仅供测试注入
 */
async function startGeneration({ force = false, ids = null, client = null, reindex = true, user } = {}) {
    await ensureReady();
    const tenantId = getTenantId();
    const running = jobs.get(tenantId);
    if (running?.running) return publicJob(running);
    const tools = await catalog(user);
    const current = await status(user, tools);
    const wanted = new Set(ids || []);
    const queue = current.items.filter(item => (ids ? wanted.has(item.id) : force || item.state !== 'ready'));
    let modelClient = client;
    if (queue.length && !modelClient) {
        const settings = await require('./ai-settings-repository').getRuntimeSettings();
        modelClient = require('./ai-provider-client').createClient(settings);
    }
    const active = jobs.get(tenantId);
    if (active?.running) return publicJob(active);
    const startedAt = new Date().toISOString();
    const job = { running: Boolean(queue.length), total: queue.length, done: 0, failed: [], current: '', startedAt, finishedAt: queue.length ? '' : startedAt };
    jobs.set(tenantId, job);
    if (!queue.length) return publicJob(job);
    const byId = new Map(tools.map(tool => [tool.id, tool]));
    const runInTenant = fn => require('./tenant-context').runWithTenant(tenantId, fn);
    job.promise = runInTenant(async () => {
        for (const item of queue) {
            const tool = byId.get(item.id);
            if (!tool) continue;
            job.current = tool.title;
            try {
                await generateOne(tool, { client: modelClient, signal: AbortSignal.timeout(180000) });
            } catch (error) {
                job.failed.push({ id: tool.id, title: tool.title, error: String(error.message || error).slice(0, 200) });
            }
            job.done += 1;
        }
        // 新说明进入项目知识库检索
        if (reindex) await require('./ai-knowledge-service').refreshIndex({ force: true }).catch(error => console.warn('[tool-guides] 知识库刷新失败：', error.message || error));
    }).finally(() => {
        job.running = false;
        job.current = '';
        job.finishedAt = new Date().toISOString();
        delete job.promise;
    });
    return publicJob(job);
}

async function readGuide(id) {
    await ensureReady();
    let guide = await get('SELECT tool_id AS id, title, summary, guide, model, generated_at AS generatedAt FROM ai_tool_guides WHERE tool_id = ?', [String(id)]);
    if (!guide && process.env.TOOLS_DISABLE_BUILTIN_GUIDES_SEED !== '1') {
        const store = readBuiltinStore();
        const item = store[String(id)];
        if (item && item.guide) {
            guide = {
                id: item.tool_id,
                title: item.title,
                summary: item.summary,
                guide: item.guide,
                model: item.model || 'builtin',
                generatedAt: item.generated_at || ''
            };
        }
    }
    return guide;
}

// ── 每日后台自动更新机制（慢速、串行、避让前台、记录日志） ──────
const autoUpdateState = {
    status: 'idle', // 'idle' | 'checking' | 'running' | 'completed' | 'skipped' | 'failed'
    lastCheckDate: '',
    lastRunAt: '',
    currentTool: '',
    total: 0,
    updated: 0,
    failed: [],
    logs: []
};

function logAutoUpdate(msg) {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const formatted = `[tool-guides-auto ${time}] ${msg}`;
    autoUpdateState.logs.push(formatted);
    if (autoUpdateState.logs.length > 50) autoUpdateState.logs.shift();
    console.log(formatted);
}

function getAutoUpdateStatus() {
    return {
        status: autoUpdateState.status,
        lastCheckDate: autoUpdateState.lastCheckDate,
        lastRunAt: autoUpdateState.lastRunAt,
        currentTool: autoUpdateState.currentTool,
        total: autoUpdateState.total,
        updated: autoUpdateState.updated,
        failed: autoUpdateState.failed,
        logs: autoUpdateState.logs.slice(-15)
    };
}

/**
 * 每日日常检查并自动更新缺失或过期的说明
 * @param {{ force?: boolean, client?: object, delayMs?: number }} options
 */
async function checkAndRunDailyAutoUpdate({ force = false, client = null, delayMs = 3500 } = {}) {
    const today = new Date().toISOString().slice(0, 10);
    if (!force && autoUpdateState.lastCheckDate === today) {
        return { skipped: true, reason: 'already_checked_today' };
    }
    if (autoUpdateState.status === 'running') {
        return { skipped: true, reason: 'already_running' };
    }

    // 1. 检查 AI 运行时接口是否配置（优先选用内网已验证健康的模型方案，并支持网络失败时安全回退）
    const aiSettingsRepo = require('./ai-settings-repository');
    const aiProviderClient = require('./ai-provider-client');
    let candidateClients = [];
    if (client) {
        candidateClients = [{ client, profileId: '' }];
    } else {
        try {
            const bg = typeof aiSettingsRepo.getBackgroundRuntimeSettings === 'function'
                ? await aiSettingsRepo.getBackgroundRuntimeSettings()
                : null;
            const list = bg?.candidates?.length ? bg.candidates : [await aiSettingsRepo.getRuntimeSettings()];
            const valid = list.filter(s => s && (s.apiKey || s.apiBaseUrl || s.provider));
            if (!valid.length) {
                logAutoUpdate('AI 接口未配置，跳过本日自动更新。');
                autoUpdateState.lastCheckDate = today;
                autoUpdateState.status = 'skipped';
                return { skipped: true, reason: 'ai_not_configured' };
            }
            candidateClients = valid.slice(0, 3).map(settings => ({
                client: aiProviderClient.createClient(settings),
                profileId: settings.profileId || ''
            }));
        } catch (err) {
            logAutoUpdate(`AI 运行时初始化失败，跳过本日自动更新：${err.message}`);
            autoUpdateState.lastCheckDate = today;
            autoUpdateState.status = 'skipped';
            return { skipped: true, reason: 'ai_init_failed', error: err.message };
        }
    }

    // 2. 检查前台 AI 是否繁忙（避让前台请求）
    let activeChats = 0;
    try {
        const aiRoute = require('../routes/ai');
        if (typeof aiRoute.getActiveAiRequests === 'function') {
            activeChats = aiRoute.getActiveAiRequests();
        }
    } catch (_) {}
    if (activeChats > 0) {
        logAutoUpdate(`当前有 ${activeChats} 个前台活跃 AI 请求正在处理，避让前台，延后 3 分钟检查。`);
        setTimeout(() => checkAndRunDailyAutoUpdate({ force: false, client }).catch(() => {}), 180000);
        return { skipped: true, reason: 'ai_busy' };
    }

    // 3. 检查是否有需要更新的工具
    autoUpdateState.status = 'checking';
    autoUpdateState.lastCheckDate = today;
    autoUpdateState.lastRunAt = new Date().toISOString();
    autoUpdateState.failed = [];

    const curStatus = await status();
    const pending = curStatus.items.filter(item => item.state !== 'ready');
    autoUpdateState.total = pending.length;
    autoUpdateState.updated = 0;

    if (!pending.length) {
        logAutoUpdate(`今日日常检查完成：全部 ${curStatus.total} 个工具的使用说明均已就绪（无缺失或过期），无需更新。`);
        autoUpdateState.status = 'completed';
        return { success: true, updated: 0, total: curStatus.total };
    }

    logAutoUpdate(`检测到 ${pending.length} 个工具使用说明待更新（${pending.map(i => `${i.title}[${i.state}]`).join('、')}），开始后台慢速串行更新...`);
    autoUpdateState.status = 'running';

    const isNetworkError = err => /fetch failed|timeout|aborted|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|socket/i.test(String(err?.message || err || ''));
    let activeClientIndex = 0;
    let abortedDueToNetwork = false;
    const toolsMap = new Map((await catalog()).map(tool => [tool.id, tool]));
    for (let i = 0; i < pending.length; i++) {
        const item = pending[i];
        const tool = toolsMap.get(item.id);
        if (!tool) continue;

        // 每次生成前再次确认前台未在繁忙中，若有则稍作等待
        try {
            const aiRoute = require('../routes/ai');
            while (typeof aiRoute.getActiveAiRequests === 'function' && aiRoute.getActiveAiRequests() > 0) {
                logAutoUpdate('检测到前台用户发起 AI 对话，后台更新暂停 10 秒让位...');
                await new Promise(r => setTimeout(r, 10000));
            }
        } catch (_) {}

        autoUpdateState.currentTool = tool.title;
        const step = `(${i + 1}/${pending.length})`;
        logAutoUpdate(`${step} 正在生成「${tool.title}」使用说明...`);
        const t0 = Date.now();

        let succeeded = false;
        let lastErr = null;
        while (activeClientIndex < candidateClients.length) {
            const entry = candidateClients[activeClientIndex];
            try {
                await generateOne(tool, { client: entry.client, signal: AbortSignal.timeout(45000) });
                if (entry.profileId && typeof aiSettingsRepo.recordProfileHealth === 'function') {
                    aiSettingsRepo.recordProfileHealth(entry.profileId, true);
                }
                const sec = ((Date.now() - t0) / 1000).toFixed(1);
                logAutoUpdate(`${step} ✅「${tool.title}」说明已更新（耗时 ${sec}s）`);
                autoUpdateState.updated++;
                succeeded = true;
                break;
            } catch (err) {
                lastErr = err;
                if (isNetworkError(err)) {
                    if (entry.profileId && typeof aiSettingsRepo.recordProfileHealth === 'function') {
                        aiSettingsRepo.recordProfileHealth(entry.profileId, false);
                    }
                    activeClientIndex += 1;
                    if (activeClientIndex < candidateClients.length) {
                        logAutoUpdate(`${step} ⚠️ 当前模型网络不可达（${err.message}），切换备选方案重试...`);
                        continue;
                    }
                    abortedDueToNetwork = true;
                }
                break;
            }
        }
        if (!succeeded) {
            logAutoUpdate(`${step} ❌「${tool.title}」说明生成失败：${lastErr?.message || lastErr}`);
            autoUpdateState.failed.push({ id: tool.id, title: tool.title, error: String(lastErr?.message || lastErr) });
            if (abortedDueToNetwork) {
                logAutoUpdate('所有可用模型当前均网络不可达，提前结束本日剩余工具说明更新。');
                break;
            }
        }

        // 慢速冷却（避免 RPM 限流）
        if (i < pending.length - 1 && delayMs > 0) {
            await new Promise(r => setTimeout(r, delayMs));
        }
    }

    if (autoUpdateState.updated > 0) {
        await syncToBuiltinStore();
        try {
            await require('./ai-knowledge-service').refreshIndex({ force: true });
        } catch (_) {}
    }

    autoUpdateState.status = 'completed';
    autoUpdateState.currentTool = '';
    logAutoUpdate(`今日工具使用说明自动更新完成：成功 ${autoUpdateState.updated} 个，失败 ${autoUpdateState.failed.length} 个。${autoUpdateState.updated > 0 ? '已同步落盘至 Git 预置文件。' : '本次无变更，跳过写盘与索引重建。'}`);
    return { success: true, updated: autoUpdateState.updated, failed: autoUpdateState.failed };
}

let autoUpdateTimer = null;
function startAutoUpdateScheduler() {
    if (autoUpdateTimer) return;
    // 服务启动 90 秒后执行本日首次检查，彻底避开启动及首屏登录高峰
    const initialTimer = setTimeout(() => {
        checkAndRunDailyAutoUpdate({ force: false }).catch(err => {
            console.warn('[tool-guides-auto] 首次日常检查失败：', err.message);
        });
    }, 90000);
    if (initialTimer.unref) initialTimer.unref();

    // 每小时检查一次是否跨天
    autoUpdateTimer = setInterval(() => {
        const today = new Date().toISOString().slice(0, 10);
        if (autoUpdateState.lastCheckDate !== today && autoUpdateState.status !== 'running') {
            checkAndRunDailyAutoUpdate({ force: false }).catch(err => {
                console.warn('[tool-guides-auto] 定时日常检查失败：', err.message);
            });
        }
    }, 3600000);
    if (autoUpdateTimer.unref) autoUpdateTimer.unref();
}

/** 知识库的虚拟文档：每份说明一篇 */
async function documentsForIndex() {
    await ensureReady();
    const tools = new Map((await catalog()).map(tool => [tool.id, tool]));
    return (await all('SELECT tool_id, title, summary, guide FROM ai_tool_guides')).filter(row => tools.has(row.tool_id)).map(row => {
        const tool = tools.get(row.tool_id);
        return { path: `tool-guides/${row.tool_id.replace(/[^\w.-]+/g, '_')}.md`, content: `# ${row.title} 使用说明\n\n入口：${tool.href}\n\n摘要：${row.summary}\n\n${row.guide}\n` };
    });
}

// ── Dragon Claw 按需查询 ─────────────────────────────────
function terms(text) {
    const value = String(text || '').toLowerCase();
    const words = value.match(/[a-z0-9][a-z0-9_.-]+/g) || [];
    const han = (value.match(/[一-鿿]+/g) || []).flatMap(run => (run.length < 2 ? [run] : Array.from({ length: run.length - 1 }, (_v, i) => run.slice(i, i + 2))));
    return [...new Set([...words, ...han])];
}

/** 按需求或名称找工具：标题、简介、标签、说明摘要与「什么时候用」都参与打分 */
async function findTools(query, { limit = 6, user } = {}) {
    await ensureReady();
    const tools = await catalog(user);
    const guides = new Map((await all('SELECT tool_id, summary, guide FROM ai_tool_guides')).map(row => [row.tool_id, row]));
    const wanted = terms(query);
    if (!wanted.length) return [];
    return tools.map(tool => {
        const guide = guides.get(tool.id);
        const when = guide ? (/##\s*什么时候用([\s\S]*?)(?=\n##|$)/.exec(guide.guide) || [])[1] || '' : '';
        const fields = [[tool.title, 4], [tool.tags.join(' '), 2], [tool.description, 2], [guide?.summary || '', 2], [when, 1.5], [guide?.guide || '', 0.3]];
        const score = wanted.reduce((sum, term) => sum + fields.reduce((acc, [text, weight]) => acc + (String(text).toLowerCase().includes(term) ? weight : 0), 0), 0);
        return { tool, guide, score };
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, Math.min(10, Math.max(1, limit)))
        .map(({ tool, guide }) => ({ id: tool.id, title: tool.title, href: tool.href, summary: guide?.summary || tool.description.slice(0, 120), hasGuide: Boolean(guide) }));
}

/** 读一个工具的详细说明：按 id、名称或入口路径找；还没生成说明时给出简介和源码位置 */
async function toolGuide(ref, { user } = {}) {
    await ensureReady();
    const value = String(ref || '').trim();
    const tools = await catalog(user);
    const tool = tools.find(item => item.id === value || item.href === value || item.title === value)
        || tools.find(item => item.title && (value.includes(item.title) || item.title.includes(value)));
    if (!tool) return null;
    const guide = await readGuide(tool.id);
    return { id: tool.id, title: tool.title, href: tool.href, description: tool.description, tags: tool.tags, summary: guide?.summary || '', guide: guide?.guide || '', generatedAt: guide?.generatedAt || '' };
}

/** 简介过短（不到 20 字）的工具：附上说明摘要，帮模型按需求匹配 */
async function shortDescriptionNotes(user) {
    await ensureReady();
    const tools = (await catalog(user)).filter(tool => decode(tool.description).length < 20);
    if (!tools.length) return '';
    const rows = new Map((await all('SELECT tool_id, summary FROM ai_tool_guides')).map(row => [row.tool_id, row.summary]));
    const lines = tools.filter(tool => rows.get(tool.id)).map(tool => `- ${tool.title}｜${tool.href}｜${rows.get(tool.id)}`);
    return lines.length ? `简介较短的工具补充说明（名称｜路径｜能解决的问题）：\n${lines.join('\n')}` : '';
}

module.exports = { ensureReady, catalog, visibleGuideDocPaths, status, startGeneration, readGuide, documentsForIndex, findTools, toolGuide, shortDescriptionNotes,
    seedFromBuiltinStore, syncToBuiltinStore, checkAndRunDailyAutoUpdate, startAutoUpdateScheduler, getAutoUpdateStatus,
    _internal: { pageTools, sourceFiles, readSources, parseGuide, terms, jobs, autoUpdateState, BUILTIN_STORE_FILE } };
