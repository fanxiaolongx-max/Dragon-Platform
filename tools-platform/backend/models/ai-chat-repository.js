const { run, get, all } = require('./app-db');
const { v4: uuidv4 } = require('uuid');
const { redactText, redactValue } = require('./ai-sensitive-data');
const { conversationTitle } = require('./conversation-title');

const RECENT_CONTEXT_MESSAGES = 8;
const MAX_ACTIVE_SESSIONS_PER_PAGE = 30;
const AUTO_ARCHIVE_AFTER_DAYS = 30;
const DEFAULT_QUESTIONS = [
    '这个页面主要看什么？',
    '当前有哪些关键指标？',
    '哪些指标未达标？',
    'GAP分别是多少？',
    '今天导入了多少文件？',
    '最近规则有没有变化？'
];

// 每个租户是独立的数据库文件：建表要按数据库各做一次（只做一次会让第二个租户缺表）
const readyByDb = new WeakMap();
const { getDatabase } = require('./app-db');

function buildId(prefix) {
    return `${prefix}_${uuidv4().replace(/-/g, '').slice(0, 16)}`;
}

async function ensureReady() {
    const dbKey = getDatabase();
    let initPromise = readyByDb.get(dbKey);
    if (!initPromise) {
        initPromise = (async () => {
            await run(`
                CREATE TABLE IF NOT EXISTS ai_chat_sessions (
                    id TEXT PRIMARY KEY,
                    page_path TEXT NOT NULL DEFAULT '',
                    page_title TEXT NOT NULL DEFAULT '',
                    summary TEXT NOT NULL DEFAULT '',
                    summary_until_message_id TEXT NOT NULL DEFAULT '',
                    summary_updated_at DATETIME,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )
            `);
            await addColumnIfMissing('ai_chat_sessions', 'summary', "TEXT NOT NULL DEFAULT ''");
            await addColumnIfMissing('ai_chat_sessions', 'summary_until_message_id', "TEXT NOT NULL DEFAULT ''");
            await addColumnIfMissing('ai_chat_sessions', 'summary_updated_at', 'DATETIME');
            await addColumnIfMissing('ai_chat_sessions', 'is_archived', 'INTEGER NOT NULL DEFAULT 0');
            await addColumnIfMissing('ai_chat_sessions', 'archived_at', 'DATETIME');
            // 会话归属与工作区：/session 只列出自己的会话，恢复时自动选回当时的目录
            await addColumnIfMissing('ai_chat_sessions', 'owner', "TEXT NOT NULL DEFAULT ''");
            await addColumnIfMissing('ai_chat_sessions', 'auto_title', "TEXT NOT NULL DEFAULT ''");
            // 'ai'：模型精简过的标题（js 规则标题不标记），用于判断是否还需要请求模型（ai-title-generator.js）
            await addColumnIfMissing('ai_chat_sessions', 'auto_title_source', "TEXT NOT NULL DEFAULT ''");
            await addColumnIfMissing('ai_chat_sessions', 'agent_session_id', "TEXT NOT NULL DEFAULT ''");
            await addColumnIfMissing('ai_chat_sessions', 'agent_root', "TEXT NOT NULL DEFAULT ''");
            // 'device'：由语音硬件设备（AI Passport）发起的对话，侧栏标题前加设备图标（routes/device.js 标记）
            await addColumnIfMissing('ai_chat_sessions', 'origin', "TEXT NOT NULL DEFAULT ''");
            await run(`
                CREATE TABLE IF NOT EXISTS ai_chat_messages (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    page_path TEXT NOT NULL DEFAULT '',
                    page_title TEXT NOT NULL DEFAULT '',
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    tokens INTEGER DEFAULT 0,
                    cost REAL DEFAULT 0,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )
            `);
            await run(`
                CREATE TABLE IF NOT EXISTS ai_question_suggestions (
                    id TEXT PRIMARY KEY,
                    page_path TEXT NOT NULL DEFAULT '',
                    normalized_key TEXT NOT NULL DEFAULT '',
                    question TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'history',
                    hit_count INTEGER DEFAULT 0,
                    enabled INTEGER DEFAULT 1,
                    last_used_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(page_path, normalized_key)
                )
            `);
            // 工具调用、审批、命令输出等过程记录（JSON），恢复对话时重放成卡片
            await addColumnIfMissing('ai_chat_messages', 'events', "TEXT NOT NULL DEFAULT ''");
            await addColumnIfMissing('ai_chat_messages', 'agent_final', 'INTEGER NOT NULL DEFAULT 0');
            // 每条回复的输入 / 输出 Token 与模型名：消息下方展示本次消耗（旧行为 0 / 空，界面不显示）
            await addColumnIfMissing('ai_chat_messages', 'input_tokens', 'INTEGER NOT NULL DEFAULT 0');
            await addColumnIfMissing('ai_chat_messages', 'output_tokens', 'INTEGER NOT NULL DEFAULT 0');
            await addColumnIfMissing('ai_chat_messages', 'model_name', "TEXT NOT NULL DEFAULT ''");
            await addColumnIfMissing('ai_chat_messages', 'feedback', "TEXT NOT NULL DEFAULT ''");
            await addColumnIfMissing('ai_chat_messages', 'feedback_reason', "TEXT NOT NULL DEFAULT ''");
            await addColumnIfMissing('ai_chat_messages', 'feedback_at', 'DATETIME DEFAULT NULL');
            await addColumnIfMissing('ai_chat_messages', 'feedback_by', "TEXT NOT NULL DEFAULT ''");
            await addColumnIfMissing('ai_question_suggestions', 'owner', "TEXT NOT NULL DEFAULT ''");
            await run('CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_session ON ai_chat_messages(session_id, created_at)');
            await run('CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_feedback ON ai_chat_messages(feedback, feedback_at)');
            await run('CREATE INDEX IF NOT EXISTS idx_ai_chat_sessions_page ON ai_chat_sessions(page_path, updated_at)');
            await run('CREATE INDEX IF NOT EXISTS idx_ai_chat_sessions_archive ON ai_chat_sessions(is_archived, archived_at, updated_at)');
            await run('CREATE INDEX IF NOT EXISTS idx_ai_question_suggestions_page ON ai_question_suggestions(page_path, enabled, hit_count, last_used_at)');
            // 清理历史残留的临时目录/沙箱目录，避免作为工作空间污染空间列表
            await run("UPDATE ai_chat_sessions SET agent_root = '' WHERE agent_root LIKE '%dragon-claw-scratch%' OR agent_root LIKE '%/scratch/%'");
        })().catch(err => {
            readyByDb.delete(dbKey);
            throw err;
        });
        readyByDb.set(dbKey, initPromise);
    }
    return initPromise;
}

async function addColumnIfMissing(tableName, columnName, definition) {
    const rows = await all(`PRAGMA table_info(${tableName})`);
    if (rows.some(row => row.name === columnName)) return;
    await run(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
}

function normalizePagePath(value) {
    const raw = String(value || '').trim();
    try {
        if (/^https?:\/\//i.test(raw)) {
            const parsed = new URL(raw);
            return parsed.pathname || '/';
        }
    } catch {
        // Fall back to lightweight string cleanup below.
    }
    return raw.split('?')[0].split('#')[0].trim() || '/';
}

function normalizeQuestion(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[，。！？、,.!?;；:："'“”‘’()[\]{}<>《》\s]/g, '')
        .replace(/分别|具体|一下|请问|帮我|看看|看下/g, '')
        .replace(/差距|gap/g, 'gap')
        .replace(/未达标|不达标|不满足目标|没达标/g, '未达标')
        .slice(0, 120);
}

function cleanQuestion(value) {
    return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 120);
}

function isInvalidQuestion(value) {
    return /^\[object\s+\w+Event\]$/i.test(String(value || '').trim());
}

function forbiddenSession() {
    return Object.assign(new Error('无权访问该对话'), { code: 'AI_SESSION_FORBIDDEN', statusCode: 403 });
}

// 不猜测旧共享会话的所有者，也不因为调用者知道 ID 就允许认领或追加。
async function assertSessionOwner(sessionId, owner) {
    await ensureReady();
    const row = await get('SELECT id, owner FROM ai_chat_sessions WHERE id = ?', [sessionId]);
    if (row && row.owner !== String(owner || '')) throw forbiddenSession();
    return row;
}

async function getOrCreateSession({ sessionId, pagePath, pageTitle, owner = '' }) {
    await ensureReady();
    const normalizedPath = normalizePagePath(pagePath);
    const cleanTitle = String(pageTitle || '').slice(0, 200);
    const cleanOwner = String(owner || '').slice(0, 120);
    if (sessionId) {
        const existing = await assertSessionOwner(sessionId, cleanOwner);
        if (existing) {
            await run(
                `UPDATE ai_chat_sessions
                 SET page_path = ?, page_title = ?, is_archived = 0, archived_at = NULL, updated_at = CURRENT_TIMESTAMP,
                     owner = CASE WHEN owner = '' THEN ? ELSE owner END
                 WHERE id = ?`,
                [normalizedPath, cleanTitle, cleanOwner, sessionId]
            );
            return sessionId;
        }
    }
    const id = buildId('chat');
    await run(
        `INSERT INTO ai_chat_sessions (id, page_path, page_title, owner)
         VALUES (?, ?, ?, ?)`,
        [id, normalizedPath, cleanTitle, cleanOwner]
    );
    return id;
}

function isScratchDirectory(dir) {
    if (!dir || typeof dir !== 'string') return false;
    const trimmed = dir.trim();
    if (!trimmed) return false;
    if (trimmed.includes('dragon-claw-scratch')) return true;
    if (/[\\/]scratch[\\/][a-f0-9]+$/i.test(trimmed)) return true;
    return false;
}

/** 记录该对话最近使用的工作区智能体会话与目录 */
async function setSessionAgent(sessionId, { agentSessionId, root, owner }) {
    await ensureReady();
    if (!sessionId || !agentSessionId) return;
    if (owner !== undefined) await assertSessionOwner(sessionId, owner);
    const safeRoot = isScratchDirectory(root) ? '' : String(root || '').slice(0, 1000);
    await run('UPDATE ai_chat_sessions SET agent_session_id = ?, agent_root = ? WHERE id = ?', [String(agentSessionId).slice(0, 100), safeRoot, sessionId]);
}

async function excludedRevokedIds(owner) {
    if (!owner) return [];
    try {
        const shared = require('./shared-conversations');
        const tenantId = require('./tenant-context').getTenantId();
        const ids = await shared.purgeRevokedForUser({ tenantId, username: owner });
        return Array.isArray(ids) ? ids.filter(Boolean) : [];
    } catch (_error) {
        return [];
    }
}

/**
 * /session：列出某用户在某页面（Dragon Claw 为 "/"）的会话，含已自动归档的，按最近更新排序。
 * query 匹配会话内任意问题或回答。
 */
async function listOwnedSessions({ owner, pagePath, query = '', limit = 30, offset = 0, archived } = {}) {
    await ensureReady();
    if (!owner) return [];
    const normalizedPath = normalizePagePath(pagePath);
    const revokedIds = await excludedRevokedIds(owner);
    const excludeSql = revokedIds.length ? `AND s.id NOT IN (${revokedIds.map(() => '?').join(',')})` : '';
    // Backfill only this account's titles; manual list names remain independent.
    const untitled = await all(`SELECT s.id,
        (SELECT content FROM ai_chat_messages m WHERE m.session_id=s.id AND m.role='user' ORDER BY m.created_at,m.rowid LIMIT 1) AS question
        FROM ai_chat_sessions s WHERE s.owner=? AND s.page_path=? AND s.auto_title='' ${excludeSql}`, [owner, normalizedPath, ...revokedIds]);
    for (const row of untitled) if (row.question) await run("UPDATE ai_chat_sessions SET auto_title=? WHERE id=? AND owner=? AND auto_title=''", [conversationTitle(row.question), row.id, owner]);
    const safeLimit = Math.max(1, Math.min(Number(limit) || 30, 100));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const keyword = String(query || '').trim().slice(0, 100);
    // The first request after an update may come before the pin order column has been added.
    const prefsColumns = (await all('PRAGMA table_info(conversation_list_preferences)')).map(column => column.name);
    const hasPrefs = prefsColumns.length > 0;
    const prefsJoin = hasPrefs ? "LEFT JOIN conversation_list_preferences p ON p.owner = s.owner AND p.source = 'mine' AND p.item_id = s.id" : '';
    const prefsCol = hasPrefs ? ', COALESCE(p.pinned, 0) AS pref_pinned' : ', 0 AS pref_pinned';
    const orderPrefix = hasPrefs
        ? `CASE WHEN COALESCE(p.pinned, 0) = 1 AND COALESCE(p.archived, 0) = 0 AND COALESCE(p.hidden, 0) = 0 THEN 1 ELSE 0 END DESC, ${prefsColumns.includes('pin_order') ? 'p.pin_order IS NULL, p.pin_order ASC, ' : ''}`
        : '';
    const params = [owner, normalizedPath, ...revokedIds];
    let filter = '';
    if (hasPrefs) {
        if (archived === true || archived === '1' || archived === 'true') {
            filter += 'AND COALESCE(p.archived, 0) = 1 AND COALESCE(p.hidden, 0) = 0 ';
        } else if (archived === false || archived === '0' || archived === 'false') {
            filter += 'AND COALESCE(p.archived, 0) = 0 AND COALESCE(p.hidden, 0) = 0 ';
        }
    }
    if (keyword) {
        const pattern = `%${keyword.replace(/[%_\\]/g, '')}%`; // 去掉通配符，按普通文本匹配
        filter += hasPrefs
            ? "AND (s.auto_title LIKE ? OR COALESCE(p.title, '') LIKE ? OR EXISTS (SELECT 1 FROM ai_chat_messages q WHERE q.session_id = s.id AND q.content LIKE ?))"
            : 'AND (s.auto_title LIKE ? OR EXISTS (SELECT 1 FROM ai_chat_messages q WHERE q.session_id = s.id AND q.content LIKE ?))';
        params.push(...Array(hasPrefs ? 3 : 2).fill(pattern));
    }
    params.push(safeLimit, safeOffset);
    const rows = await all(
        `SELECT s.id, s.auto_title, s.origin, s.created_at, s.updated_at, s.is_archived, s.agent_session_id, s.agent_root${prefsCol},
                (SELECT COUNT(*) FROM ai_chat_messages m WHERE m.session_id = s.id) AS message_count,
                (SELECT content FROM ai_chat_messages f WHERE f.session_id = s.id AND f.role = 'user' ORDER BY f.created_at ASC, f.rowid ASC LIMIT 1) AS first_question,
                (SELECT content FROM ai_chat_messages l WHERE l.session_id = s.id AND l.role = 'user' ORDER BY l.created_at DESC, l.rowid DESC LIMIT 1) AS last_question,
                (SELECT MAX(u.created_at) FROM ai_chat_messages u WHERE u.session_id = s.id AND u.role = 'user') AS last_user_at,
                (SELECT MAX(a.created_at) FROM ai_chat_messages a WHERE a.session_id = s.id AND a.role = 'model') AS last_reply_at
         FROM ai_chat_sessions s
         ${prefsJoin}
         WHERE s.owner = ? AND s.page_path = ? ${excludeSql} ${filter}
           AND EXISTS (SELECT 1 FROM ai_chat_messages e WHERE e.session_id = s.id)
         ORDER BY ${orderPrefix}s.updated_at DESC, s.rowid DESC
         LIMIT ? OFFSET ?`,
        params
    );
    const groupIds = new Set();
    if (rows.length && await get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='desktop_agent_discussions'")) {
        const groups = await all(`SELECT session_id, settings FROM desktop_agent_discussions WHERE owner=? AND session_id IN (${rows.map(() => '?').join(',')})`, [owner, ...rows.map(row => row.id)]);
        for (const group of groups) {
            try { if (JSON.parse(group.settings)?.mode === 'group') groupIds.add(group.session_id); } catch { /* Ignore corrupt optional metadata. */ }
        }
    }
    return rows.map(row => ({
        id: row.id,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        lastUserAt: row.last_user_at,
        lastReplyAt: row.last_reply_at,
        archived: Boolean(row.is_archived),
        pinned: Boolean(row.pref_pinned),
        messageCount: Number(row.message_count) || 0,
        title: withOriginIcon(row.origin, row.auto_title || conversationTitle(row.first_question || row.last_question)),
        origin: row.origin || '',
        firstQuestion: String(row.first_question || '').slice(0, 160),
        discussionMode: groupIds.has(row.id) ? 'group' : null,
        lastQuestion: String(row.last_question || '').slice(0, 160),
        agent: row.agent_session_id && row.agent_root && !isScratchDirectory(row.agent_root) ? { agentSessionId: row.agent_session_id, root: row.agent_root } : null
    }));
}

/** 侧栏里这个对话显示的名字（不含用户手动改名，改名在 conversation_list_preferences） */
async function displayTitle(sessionId, owner) {
    await ensureReady();
    const row = await get(`SELECT s.auto_title, s.origin,
        (SELECT content FROM ai_chat_messages m WHERE m.session_id=s.id AND m.role='user' ORDER BY m.created_at,m.rowid LIMIT 1) AS first_question
        FROM ai_chat_sessions s WHERE id=? AND owner=?`, [sessionId, String(owner || '')]);
    if (!row) return '';
    return withOriginIcon(row.origin, row.auto_title || conversationTitle(row.first_question || ''));
}

const ORIGIN_ICONS = { device: '📟', glasses: '👓' };

/** 设备发起的对话：标题前加设备图标（手持设备 📟，智能眼镜 👓），方便在侧栏辨认（只加在显示上，不写进 auto_title，AI 重新起名也不会丢）。 */
function withOriginIcon(origin, title) {
    const text = String(title || '');
    const icon = ORIGIN_ICONS[origin];
    return !icon || text.startsWith(icon) ? text : `${icon} ${text}`;
}

/** 标记对话来源（'device' 手持语音设备，'glasses' 智能眼镜）。只标记自己的对话。 */
async function markOrigin(sessionId, owner, origin) {
    await ensureReady();
    if (!sessionId || !owner) return;
    await run("UPDATE ai_chat_sessions SET origin=? WHERE id=? AND owner=? AND origin<>?", [String(origin || ''), String(sessionId), String(owner), String(origin || '')]);
}

async function getTitleSource(sessionId, owner) {
    await ensureReady();
    const row = await get(`SELECT s.auto_title, s.auto_title_source,
        (SELECT content FROM ai_chat_messages m WHERE m.session_id=s.id AND m.role='user' ORDER BY m.created_at,m.rowid LIMIT 1) AS first_question
        FROM ai_chat_sessions s WHERE id=? AND owner=?`, [sessionId, String(owner || '')]);
    if (!row) return '';
    if (row.auto_title_source === 'ai' && isTrivialProbe(row.first_question) && (row.auto_title === '数学加法计算' || row.auto_title === conversationTitle(row.first_question))) {
        return '';
    }
    return row.auto_title_source || '';
}

// 别人共享给我的对话副本：名字跟共享标题走（发起者那边的名字），标为 'shared' 后本机不再请模型另起标题
async function setSharedTitle({ sessionId, owner, title }) {
    await ensureReady();
    const clean = String(title || '').trim().slice(0, 80);
    if (!sessionId || !clean) return;
    await run("UPDATE ai_chat_sessions SET auto_title=?, auto_title_source='shared' WHERE id=? AND owner=? AND (auto_title<>? OR auto_title_source<>'shared')",
        [clean, sessionId, String(owner || ''), clean]);
}

async function setAiTitle({ sessionId, owner, title }) {
    await ensureReady();
    await run("UPDATE ai_chat_sessions SET auto_title=?, auto_title_source='ai' WHERE id=? AND owner=?", [String(title).slice(0, 80), sessionId, String(owner || '')]);
}

// 还没有模型标题、且规则标题仍偏长的会话（最近的优先），供后台逐个精简
async function listTitleCandidates({ owner, pagePath, limit = 8 } = {}) {
    await ensureReady();
    const rows = await all(`SELECT s.id, s.auto_title,
        (SELECT content FROM ai_chat_messages m WHERE m.session_id=s.id AND m.role='user' ORDER BY m.created_at,m.rowid LIMIT 1) AS question
        FROM ai_chat_sessions s WHERE s.owner=? AND s.page_path=? AND s.auto_title_source NOT IN ('ai', 'shared')
          AND EXISTS (SELECT 1 FROM ai_chat_messages e WHERE e.session_id = s.id)
        ORDER BY s.updated_at DESC, s.rowid DESC LIMIT 60`, [String(owner || ''), normalizePagePath(pagePath)]);
    // 还没有模型标题、且规则标题仍偏长的会话（最近的优先），供后台逐个精简
    return rows.filter(row => {
        if (!row.question) return false;
        const currentTitle = String(row.auto_title || '').trim();
        if (!currentTitle) return true;
        return [...currentTitle].length > 16;
    }).slice(0, limit);
}

const tokenCount = value => Math.max(0, Math.round(Number(value) || 0));
const TRIVIAL_PROBE_RE = /^(?:1\s*\+\s*1(?:\s*=\s*\??)?|你好|您好|hi|hello|hey|在吗|在不在|测试|test|ping|喂|哈喽)[!！?？。.\s]*$/i;
const isTrivialProbe = text => TRIVIAL_PROBE_RE.test(String(text || '').trim());

async function syncAutoTitleOnUserMessage(sessionId, owner, currentQuestion) {
    const cleanOwner = String(owner || '');
    const row = await get(`SELECT s.auto_title, s.auto_title_source,
        (SELECT content FROM ai_chat_messages m WHERE m.session_id=s.id AND m.role='user' ORDER BY m.created_at,m.rowid LIMIT 1) AS first_question
        FROM ai_chat_sessions s WHERE s.id=? AND s.owner=?`, [sessionId, cleanOwner]);
    if (!row) return;
    if (!row.auto_title) {
        const q = currentQuestion && !isTrivialProbe(currentQuestion) ? currentQuestion : (row.first_question || currentQuestion);
        if (q) await run("UPDATE ai_chat_sessions SET auto_title=? WHERE id=? AND owner=? AND auto_title=''", [conversationTitle(q), sessionId, cleanOwner]);
        return;
    }
    if (currentQuestion && !isTrivialProbe(currentQuestion) && isTrivialProbe(row.first_question) && (row.auto_title === conversationTitle(row.first_question) || row.auto_title === '数学加法计算')) {
        await run("UPDATE ai_chat_sessions SET auto_title=?, auto_title_source='' WHERE id=? AND owner=?", [conversationTitle(currentQuestion), sessionId, cleanOwner]);
    }
}

async function addMessage({ messageId, sessionId, pagePath, pageTitle, role, content, tokens = 0, cost = 0, events = null, owner = '', inputTokens = 0, outputTokens = 0, modelName = '' }) {
    await ensureReady();
    const normalizedPath = normalizePagePath(pagePath);
    const cleanTitle = String(pageTitle || '').slice(0, 200);
    const finalSessionId = await getOrCreateSession({ sessionId, pagePath: normalizedPath, pageTitle: cleanTitle, owner });
    const eventsJson = Array.isArray(events) && events.length ? JSON.stringify(redactValue(events)) : '';
    await run(
        `INSERT INTO ai_chat_messages (id, session_id, page_path, page_title, role, content, tokens, cost, events, input_tokens, output_tokens, model_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            messageId || buildId('msg'),
            finalSessionId,
            normalizedPath,
            cleanTitle,
            role === 'model' ? 'model' : 'user',
            redactText(content || ''),
            Math.max(0, Number(tokens) || 0),
            Math.max(0, Number(cost) || 0),
            eventsJson,
            tokenCount(inputTokens),
            tokenCount(outputTokens),
            String(modelName || '').slice(0, 120)
        ]
    );
    if (role !== 'model') {
        await syncAutoTitleOnUserMessage(finalSessionId, owner, content);
    }
    await run('UPDATE ai_chat_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?', [finalSessionId]);
    await autoArchiveSessions();
    notifyShared(finalSessionId, owner, events);
    return finalSessionId;
}

// 共享对话（shared-conversations.js）：本地写入后把新消息推到共享中转；拉取进来的他人消息带 shared_author，不再推回去
function notifyShared(sessionId, owner, events) {
    if (!owner || (Array.isArray(events) && events.some(event => event?.type === 'shared_author'))) return;
    try { require('./shared-conversations').schedulePush(require('./tenant-context').getTenantId(), owner, sessionId); } catch (_error) { /* 共享模块不可用不影响对话 */ }
}

// runId 生成稳定消息 ID；检查点更新同一对消息，正常结束或恢复不会重复追加。
async function upsertAgentTurn({ sessionId, owner, runId, agentSessionId, root, transcript = [], content, events, userEvents = [], tokens = 0, cost = 0, final = false, inputTokens = 0, outputTokens = 0, modelName = '' }) {
    await ensureReady();
    const session = await assertSessionOwner(sessionId, owner);
    if (!session) throw forbiddenSession();
    const metadata = await get('SELECT page_path, page_title FROM ai_chat_sessions WHERE id = ?', [sessionId]);
    const generatedEvents = [];
    for (const entry of transcript) {
        for (const call of entry.toolCalls || []) generatedEvents.push({ type: 'tool_start', callId: call.id, tool: call.name, args: call.args });
        for (const result of entry.toolResults || []) generatedEvents.push({ type: 'tool_result', callId: result.id, tool: result.name, ok: !result.isError,
            summary: result.isError ? String(result.content).slice(0, 160) : '已保存执行结果', ...(result.name === 'run_command' ? { output: result.content } : {}) });
    }
    const question = transcript.find(entry => entry.role === 'user')?.content || '';
    const answer = content ?? transcript.filter(entry => entry.role === 'model' && entry.content).map(entry => entry.content).join('\n\n');
    for (const role of ['user', 'model']) {
        const text = role === 'user' ? question : answer;
        const savedEvents = role === 'model' ? events || generatedEvents : userEvents || [];
        const id = `agent_${runId}_${role}`;
        const existing = await get('SELECT session_id FROM ai_chat_messages WHERE id = ?', [id]);
        if (existing && existing.session_id !== sessionId) throw forbiddenSession();
        const model = role === 'model';
        await run(`INSERT INTO ai_chat_messages (id, session_id, page_path, page_title, role, content, tokens, cost, events, agent_final, input_tokens, output_tokens, model_name)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET content = excluded.content, tokens = excluded.tokens, cost = excluded.cost,
                events = excluded.events, agent_final = excluded.agent_final, input_tokens = excluded.input_tokens,
                output_tokens = excluded.output_tokens, model_name = excluded.model_name
            WHERE ai_chat_messages.session_id = excluded.session_id AND ai_chat_messages.agent_final = 0`,
        [id, sessionId, metadata.page_path, metadata.page_title, role, redactText(text), model ? tokens : 0,
            model ? cost : 0, JSON.stringify(redactValue(savedEvents)), Number(final),
            model ? tokenCount(inputTokens) : 0, model ? tokenCount(outputTokens) : 0, model ? String(modelName || '').slice(0, 120) : '']);
    }
    if (question) await syncAutoTitleOnUserMessage(sessionId, owner, question);
    await run('UPDATE ai_chat_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?', [sessionId]);
    await setSessionAgent(sessionId, { agentSessionId, root, owner });
    if (final) notifyShared(sessionId, owner);
}

async function recordQuestion({ pagePath, question, owner } = {}) {
    await ensureReady();
    const normalizedPath = normalizePagePath(pagePath);
    const clean = cleanQuestion(redactText(question));
    const normalizedKey = normalizeQuestion(clean);
    const key = owner !== undefined ? `${encodeURIComponent(String(owner))}::${normalizedKey}` : normalizedKey;
    if (!clean || isInvalidQuestion(clean) || normalizedKey.length < 2) return null;
    const existing = await get(
        `SELECT id, question, hit_count
         FROM ai_question_suggestions
         WHERE page_path = ? AND normalized_key = ?`,
        [normalizedPath, key]
    );
    if (existing) {
        await run(
            `UPDATE ai_question_suggestions
             SET hit_count = hit_count + 1,
                 question = CASE WHEN length(question) > length(?) THEN question ELSE ? END,
                 last_used_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [clean, clean, existing.id]
        );
        return existing.id;
    }
    const id = buildId('suggest');
    await run(
        `INSERT INTO ai_question_suggestions
         (id, page_path, normalized_key, question, source, hit_count, owner)
         VALUES (?, ?, ?, ?, 'history', 1, ?)`,
        [id, normalizedPath, key, clean, String(owner || '')]
    );
    return id;
}

async function autoArchiveSessions() {
    const ageModifier = `-${AUTO_ARCHIVE_AFTER_DAYS} days`;
    const hasPrefs = Boolean(await get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_list_preferences'"));
    // 置顶会话不参与自动归档，也不占用普通会话的保留名额。
    const unpinnedOnly = hasPrefs ? `AND NOT EXISTS (
        SELECT 1 FROM conversation_list_preferences p
        WHERE p.owner = ai_chat_sessions.owner AND p.source = 'mine'
          AND p.item_id = ai_chat_sessions.id AND p.pinned = 1
    )` : '';
    await run(`
        UPDATE ai_chat_sessions
        SET is_archived = 1, archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP)
        WHERE is_archived = 0
          AND updated_at < datetime('now', ?)
          ${unpinnedOnly}
    `, [ageModifier]);
    const pages = await all(`SELECT DISTINCT page_path FROM ai_chat_sessions WHERE is_archived = 0`);
    for (const page of pages) {
        await run(`
            UPDATE ai_chat_sessions
            SET is_archived = 1, archived_at = COALESCE(archived_at, CURRENT_TIMESTAMP)
            WHERE id IN (
                SELECT id FROM ai_chat_sessions
                WHERE page_path = ? AND is_archived = 0 ${unpinnedOnly}
                ORDER BY updated_at DESC, rowid DESC
                LIMIT -1 OFFSET ?
            )
        `, [page.page_path, MAX_ACTIVE_SESSIONS_PER_PAGE]);
    }
}

async function setSessionArchived(sessionId, archived = true, { owner } = {}) {
    await ensureReady();
    if (owner !== undefined) await assertSessionOwner(sessionId, owner);
    await run(`
        UPDATE ai_chat_sessions
        SET is_archived = ?,
            archived_at = CASE WHEN ? = 1 THEN COALESCE(archived_at, CURRENT_TIMESTAMP) ELSE NULL END,
            updated_at = CASE WHEN ? = 1 THEN updated_at ELSE CURRENT_TIMESTAMP END
        WHERE id = ?
    `, [archived ? 1 : 0, archived ? 1 : 0, archived ? 1 : 0, sessionId]);
    return getSession(sessionId);
}

async function deleteSession(sessionId, { owner } = {}) {
    await ensureReady();
    if (!owner) throw forbiddenSession();
    if (!await assertSessionOwner(sessionId, owner)) return false;
    // Triggers keep the session and its private transcript deletion atomic on
    // this tenant's connection, without an interleavable BEGIN/COMMIT block.
    await run(`CREATE TRIGGER IF NOT EXISTS ai_chat_delete_messages AFTER DELETE ON ai_chat_sessions
        BEGIN DELETE FROM ai_chat_messages WHERE session_id=OLD.id; END`);
    const tables = new Set((await all("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('desktop_agent_discussion_runs','desktop_agent_discussions')")).map(row => row.name));
    if (tables.has('desktop_agent_discussion_runs')) {
        await run(`CREATE TRIGGER IF NOT EXISTS ai_chat_delete_discussion_runs BEFORE DELETE ON ai_chat_sessions BEGIN
            SELECT RAISE(ABORT,'AI_CHAT_BUSY') WHERE EXISTS(SELECT 1 FROM desktop_agent_discussion_runs WHERE session_id=OLD.id AND status IN ('queued','running'));
            DELETE FROM desktop_agent_discussion_runs WHERE session_id=OLD.id;
        END`);
    }
    if (tables.has('desktop_agent_discussions')) {
        await run(`CREATE TRIGGER IF NOT EXISTS ai_chat_delete_discussion_settings AFTER DELETE ON ai_chat_sessions
            BEGIN DELETE FROM desktop_agent_discussions WHERE session_id=OLD.id; END`);
    }
    if (await get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_list_preferences'")) {
        await run(`CREATE TRIGGER IF NOT EXISTS ai_chat_delete_list_preference AFTER DELETE ON ai_chat_sessions
            BEGIN DELETE FROM conversation_list_preferences WHERE source='mine' AND item_id=OLD.id AND owner=OLD.owner; END`);
    }
    try {
        const removed = (await run('DELETE FROM ai_chat_sessions WHERE id=? AND owner=?', [sessionId, owner])).changes > 0;
        if (removed) await require('./agent-approval-memory').forget(`${require('./tenant-context').getTenantId()}::${owner}`, sessionId).catch(() => {});
        return removed;
    } catch (error) {
        if (error.message.includes('AI_CHAT_BUSY')) throw Object.assign(new Error('讨论正在进行，请先停止或等待结束再删除'), { code: 'AI_CHAT_BUSY', statusCode: 409 });
        throw error;
    }
}

async function listSuggestions({ pagePath, limit = 8, owner } = {}) {
    await ensureReady();
    const normalizedPath = normalizePagePath(pagePath);
    const safeLimit = Math.max(1, Math.min(Number(limit) || 8, 12));
    const rows = await all(
        `SELECT id, question, source, hit_count, last_used_at
         FROM ai_question_suggestions
         WHERE enabled = 1 AND (page_path = ? OR page_path = '*')
         ${owner !== undefined ? "AND (source <> 'history' OR owner = ?)" : ''}
         ORDER BY page_path = ? DESC, hit_count DESC, last_used_at DESC
         LIMIT ?`,
        [normalizedPath, ...(owner !== undefined ? [String(owner)] : []), normalizedPath, safeLimit]
    );
    const seen = new Set();
    const items = [];
    rows.forEach(row => {
        if (isInvalidQuestion(row.question)) return;
        const key = normalizeQuestion(row.question);
        if (seen.has(key)) return;
        seen.add(key);
        items.push(row);
    });
    DEFAULT_QUESTIONS.forEach(question => {
        if (items.length >= safeLimit) return;
        const key = normalizeQuestion(question);
        if (seen.has(key)) return;
        seen.add(key);
        items.push({
            id: `default:${key}`,
            question,
            source: 'default',
            hit_count: 0,
            last_used_at: null
        });
    });
    return items;
}

async function listSessions({ pagePath, limit = 20, owner } = {}) {
    await ensureReady();
    await autoArchiveSessions();
    const normalizedPath = normalizePagePath(pagePath);
    const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 50));
    const revokedIds = owner !== undefined ? await excludedRevokedIds(owner) : [];
    const excludeSql = revokedIds.length ? `AND s.id NOT IN (${revokedIds.map(() => '?').join(',')})` : '';
    const rows = await all(
        `SELECT s.id, s.page_path, s.page_title, s.created_at, s.updated_at,
                COUNT(m.id) AS message_count,
                (
                    SELECT content
                    FROM ai_chat_messages um
                    WHERE um.session_id = s.id AND um.role = 'user'
                    ORDER BY um.created_at DESC, um.rowid DESC
                    LIMIT 1
                ) AS last_question
         FROM ai_chat_sessions s
         LEFT JOIN ai_chat_messages m ON m.session_id = s.id
         WHERE s.page_path = ? AND s.is_archived = 0 ${owner !== undefined ? 'AND s.owner = ?' : ''} ${excludeSql}
         GROUP BY s.id
         HAVING message_count > 0
         ORDER BY s.updated_at DESC, s.rowid DESC
         LIMIT ?`,
        [normalizedPath, ...(owner !== undefined ? [String(owner)] : []), ...revokedIds, safeLimit]
    );
    return rows.map(row => ({
        ...row,
        last_question: String(row.last_question || '').slice(0, 120)
    }));
}

async function listArchivedSessions({ query = '', limit = 60, offset = 0, archivedOnly = false, status = 'all', owner } = {}) {
    await ensureReady();
    await autoArchiveSessions();
    const safeLimit = Math.max(1, Math.min(Number(limit) || 60, 200));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const cleanQuery = String(query || '').trim().slice(0, 120);
    const pattern = `%${cleanQuery}%`;
    const revokedIds = owner !== undefined ? await excludedRevokedIds(owner) : [];
    const excludeSql = revokedIds.length ? `AND s.id NOT IN (${revokedIds.map(() => '?').join(',')})` : '';

    const isArchivedOnly = archivedOnly === true || archivedOnly === 'true' || archivedOnly === '1' || status === 'archived';
    const isActiveOnly = status === 'active';
    const hasPrefs = owner !== undefined && Boolean(await get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_list_preferences'"));
    const prefsJoin = hasPrefs ? "LEFT JOIN conversation_list_preferences ap ON ap.owner = s.owner AND ap.source = 'mine' AND ap.item_id = s.id" : '';
    const prefsSelect = hasPrefs ? ', COALESCE(ap.archived, 0) AS pref_archived, ap.title AS pref_title' : ', 0 AS pref_archived, NULL AS pref_title';
    const hiddenSql = hasPrefs ? 'AND COALESCE(ap.hidden, 0) = 0' : '';

    let statusSql = '';
    if (isArchivedOnly) {
        statusSql = hasPrefs ? 'AND (s.is_archived = 1 OR COALESCE(ap.archived, 0) = 1)' : 'AND s.is_archived = 1';
    } else if (isActiveOnly) {
        statusSql = hasPrefs ? 'AND s.is_archived = 0 AND COALESCE(ap.archived, 0) = 0' : 'AND s.is_archived = 0';
    }

    const querySql = cleanQuery
        ? `AND (s.page_title LIKE ? OR s.page_path LIKE ? OR s.auto_title LIKE ?${hasPrefs ? " OR COALESCE(ap.title, '') LIKE ?" : ''} OR EXISTS (
              SELECT 1 FROM ai_chat_messages sm
              WHERE sm.session_id = s.id AND sm.content LIKE ?
          ))`
        : '';
    const filterSql = `${owner !== undefined ? 'AND s.owner = ?' : ''} ${excludeSql} ${hiddenSql} ${querySql}`;
    const params = [...(owner !== undefined ? [String(owner)] : []), ...revokedIds, ...(cleanQuery ? Array(hasPrefs ? 5 : 4).fill(pattern) : [])];
    const totalRow = await get(
        `SELECT COUNT(1) AS count
         FROM ai_chat_sessions s
         ${prefsJoin}
         WHERE EXISTS (SELECT 1 FROM ai_chat_messages m WHERE m.session_id = s.id)
           ${statusSql}
           ${filterSql}`,
        params
    );
    const rows = await all(
        `SELECT s.id, s.page_path, s.page_title, s.auto_title, s.agent_session_id, s.agent_root, s.is_archived, s.created_at, s.updated_at, s.archived_at${prefsSelect},
                COUNT(m.id) AS message_count,
                (
                    SELECT content FROM ai_chat_messages um
                    WHERE um.session_id = s.id AND um.role = 'user'
                    ORDER BY um.created_at ASC, um.rowid ASC LIMIT 1
                ) AS first_question,
                (
                    SELECT content FROM ai_chat_messages um
                    WHERE um.session_id = s.id AND um.role = 'user'
                    ORDER BY um.created_at DESC, um.rowid DESC LIMIT 1
                ) AS last_question
         FROM ai_chat_sessions s
         ${prefsJoin}
         JOIN ai_chat_messages m ON m.session_id = s.id
         WHERE 1=1 ${statusSql} ${filterSql}
         GROUP BY s.id
         ORDER BY s.updated_at DESC, s.rowid DESC
         LIMIT ? OFFSET ?`,
        [...params, safeLimit, safeOffset]
    );
    return {
        total: Number(totalRow?.count) || 0,
        items: rows.map(row => ({
            ...row,
            is_archived: Number(row.is_archived) || 0,
            archived: Boolean(Number(row.is_archived) || Number(row.pref_archived)),
            title: row.pref_title || row.auto_title || conversationTitle(row.first_question || row.last_question),
            firstQuestion: String(row.first_question || '').slice(0, 160),
            lastQuestion: String(row.last_question || '').slice(0, 160),
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            archivedAt: row.archived_at,
            messageCount: Number(row.message_count) || 0,
            agent: row.agent_session_id && row.agent_root ? { agentSessionId: row.agent_session_id, root: row.agent_root } : null,
            last_question: String(row.last_question || '').slice(0, 160)
        }))
    };
}

const MESSAGE_COLUMNS = 'id, session_id, role, content, tokens, cost, created_at, events, input_tokens, output_tokens, model_name, agent_final, feedback, feedback_reason, feedback_at';

function extractAgentRunId(messageId) {
    const match = String(messageId || '').match(/^agent_(.+)_(?:user|model)$/);
    return match ? match[1] : '';
}

function collectActiveAgentRunIds() {
    const ids = new Set();
    try {
        for (const id of (require('./agent-run-manager').activeRunIds?.() || [])) if (id) ids.add(String(id));
    } catch (_error) { /* ignore */ }
    try {
        for (const id of (require('./chat-live-runs').activeAgentRunIds?.() || [])) if (id) ids.add(String(id));
    } catch (_error) { /* ignore */ }
    return [...ids];
}

function activeDraftMessageIds() {
    const out = [];
    for (const runId of collectActiveAgentRunIds()) {
        out.push(`agent_${runId}_user`, `agent_${runId}_model`);
    }
    return out;
}

function isActiveAgentRow(row) {
    if (!row || Number(row.agent_final)) return false;
    const runId = extractAgentRunId(row.id);
    if (!runId) return false;
    try { if (require('./agent-run-manager').isRunActive?.(runId)) return true; } catch (_error) { /* ignore */ }
    try { if (require('./chat-live-runs').isAgentRunActive?.(runId)) return true; } catch (_error) { /* ignore */ }
    return false;
}

function mapMessageRow(row) {
    let events = [];
    try { events = row.events ? JSON.parse(row.events) : []; } catch (_error) { events = []; }
    const { seq: _seq, agent_final: agentFinal, ...rest } = row;
    // 工作区回答没有结束记录且当前进程已无该运行实例：进程重启或崩溃时中断（用户停止、出错都会写成已结束），界面可提供「继续执行」
    const interrupted = row.role === 'model' && String(row.id || '').startsWith('agent_') && !Number(agentFinal) && !isActiveAgentRow(row);
    return { ...rest, events, ...(interrupted ? { interrupted: true } : {}) };
}

async function listMessages(sessionId, { owner } = {}) {
    await ensureReady();
    if (owner !== undefined) await assertSessionOwner(sessionId, owner);
    if (owner !== undefined) await require('./agent-transcript-repository').syncChatSession(sessionId, `${require('./tenant-context').getTenantId()}::${owner}`);
    const draftIds = activeDraftMessageIds();
    const draftFilter = draftIds.length ? ` AND NOT (agent_final = 0 AND id IN (${draftIds.map(() => '?').join(',')}))` : '';
    return all(
        `SELECT ${MESSAGE_COLUMNS}
         FROM ai_chat_messages
         WHERE session_id = ?${draftFilter}
         ORDER BY created_at ASC, rowid ASC`,
        [sessionId, ...draftIds]
    ).then(rows => rows.map(mapMessageRow));
}

/**
 * 分页读取历史消息（恢复对话时渐进加载）：返回 before 之前最近的 limit 条，按时间正序。
 * 游标为消息 id；排序键 (created_at, rowid) 与 listMessages 一致，同一秒写入的消息也不会漏或重。
 */
async function listMessagesPage(sessionId, { owner, limit = 30, before = '' } = {}) {
    await ensureReady();
    if (owner !== undefined) await assertSessionOwner(sessionId, owner);
    // 只在打开会话（第一页）时同步工作区转录，向上翻页不重复同步
    if (owner !== undefined && !before) await require('./agent-transcript-repository').syncChatSession(sessionId, `${require('./tenant-context').getTenantId()}::${owner}`);
    const size = Math.min(100, Math.max(1, Math.floor(Number(limit)) || 30));
    const draftIds = activeDraftMessageIds();
    const draftFilter = draftIds.length ? ` AND NOT (agent_final = 0 AND id IN (${draftIds.map(() => '?').join(',')}))` : '';
    let where = `session_id = ?${draftFilter}`;
    const params = [sessionId, ...draftIds];
    if (before) {
        const cursor = await get('SELECT created_at, rowid AS seq FROM ai_chat_messages WHERE id = ? AND session_id = ?', [String(before), sessionId]);
        if (!cursor) throw Object.assign(new Error('分页游标无效'), { statusCode: 400, code: 'AI_CHAT_CURSOR_INVALID' });
        where += ' AND (created_at < ? OR (created_at = ? AND rowid < ?))';
        params.push(cursor.created_at, cursor.created_at, cursor.seq);
    }
    const rows = await all(
        `SELECT ${MESSAGE_COLUMNS}, rowid AS seq FROM ai_chat_messages WHERE ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        [...params, size + 1]
    );
    const hasMore = rows.length > size;
    const total = (await get(`SELECT COUNT(*) AS count FROM ai_chat_messages WHERE session_id = ?${draftFilter}`, [sessionId, ...draftIds]))?.count || 0;
    return { items: rows.slice(0, size).reverse().map(mapMessageRow), hasMore, total };
}

/** 一条消息里某次工具调用的完整输出（历史列表只带大小，展开时按需取）；找不到返回 null */
async function getToolOutput(sessionId, messageId, callId, { owner } = {}) {
    await ensureReady();
    if (owner !== undefined) await assertSessionOwner(sessionId, owner);
    const row = await get('SELECT events FROM ai_chat_messages WHERE id = ? AND session_id = ?', [String(messageId), String(sessionId)]);
    if (!row) return null;
    let events = [];
    try { events = row.events ? JSON.parse(row.events) : []; } catch (_error) { return null; }
    const hit = (Array.isArray(events) ? events : []).find(event => event?.type === 'tool_result' && String(event.callId) === String(callId) && typeof event.output === 'string');
    return hit ? hit.output : null;
}

/**
 * 共享对话推送用的轻量索引：只取 id 与几个标记，不读正文和事件。
 * 每次同步先用它挑出还没推送的消息，再按 id 取完整内容，长对话不必每几秒把全量历史读出来解析。
 */
async function listShareIndex(sessionId) {
    await ensureReady();
    return all(`SELECT id, agent_final, LENGTH(TRIM(COALESCE(content, ''))) > 0 AS has_content
        FROM ai_chat_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC`, [sessionId]);
}

/** 按 id 取完整消息（保持会话内顺序）；只给共享推送在挑出候选后调用 */
async function listMessagesByIds(sessionId, ids) {
    await ensureReady();
    const list = [...new Set((ids || []).map(String))];
    if (!list.length) return [];
    const rows = [];
    for (let i = 0; i < list.length; i += 200) {
        const chunk = list.slice(i, i + 200);
        rows.push(...await all(`SELECT ${MESSAGE_COLUMNS}, rowid AS seq FROM ai_chat_messages WHERE session_id = ? AND id IN (${chunk.map(() => '?').join(',')})`, [sessionId, ...chunk]));
    }
    return rows.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.seq - b.seq);
}

/** 共享对话同步用：会话里全部消息（含 agent_final），按写入顺序；只给 shared-conversations.js 在已核对归属后调用 */
async function listMessagesForShare(sessionId) {
    await ensureReady();
    return all(`SELECT ${MESSAGE_COLUMNS} FROM ai_chat_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC`, [sessionId]);
}

async function getSession(sessionId) {
    await ensureReady();
    if (!sessionId) return null;
    return get(
        `SELECT id, page_path, page_title, summary, summary_until_message_id, summary_updated_at,
                is_archived, archived_at, created_at, updated_at, agent_session_id, agent_root
         FROM ai_chat_sessions
         WHERE id = ?`,
        [sessionId]
    );
}

async function getMessagesForCompression(sessionId, keepRecent = RECENT_CONTEXT_MESSAGES) {
    await ensureReady();
    const session = await getSession(sessionId);
    if (!session) return { session: null, messages: [], cutoffMessageId: '' };
    const marker = session.summary_until_message_id || '';
    const markerRow = marker
        ? await get('SELECT rowid FROM ai_chat_messages WHERE id = ? AND session_id = ?', [marker, sessionId])
        : null;
    const markerRowid = markerRow ? markerRow.rowid : 0;
    const rows = await all(
        `SELECT id, rowid, role, content, created_at
         FROM ai_chat_messages
         WHERE session_id = ? AND rowid > ?
         ORDER BY rowid ASC`,
        [sessionId, markerRowid]
    );
    const compressibleCount = Math.max(0, rows.length - Math.max(2, keepRecent));
    const messages = rows.slice(0, compressibleCount);
    return {
        session,
        messages,
        cutoffMessageId: messages.length ? messages[messages.length - 1].id : ''
    };
}

async function updateSessionSummary(sessionId, { summary, summaryUntilMessageId }) {
    await ensureReady();
    await run(
        `UPDATE ai_chat_sessions
         SET summary = ?,
             summary_until_message_id = ?,
             summary_updated_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [
            String(summary || '').slice(0, 12000),
            summaryUntilMessageId || '',
            sessionId
        ]
    );
}

async function getRecentMessagesForContext(sessionId, limit = RECENT_CONTEXT_MESSAGES) {
    await ensureReady();
    const safeLimit = Math.max(2, Math.min(Number(limit) || RECENT_CONTEXT_MESSAGES, 64));
    const rows = await all(
        `SELECT id, role, content, events, created_at
         FROM ai_chat_messages
         WHERE session_id = ? AND rowid > COALESCE((
             SELECT rowid FROM ai_chat_messages WHERE id = (SELECT summary_until_message_id FROM ai_chat_sessions WHERE id = ?)
             AND session_id = ?), 0)
         ORDER BY rowid DESC
         LIMIT ?`,
        [sessionId, sessionId, sessionId, safeLimit]
    );
    return rows.reverse();
}

const FEEDBACK_REASON_CODES = ['off_topic', 'inaccurate', 'tool_failed', 'incomplete', 'slow_format'];

function normalizeFeedbackReason(value) {
    const clean = String(value || '').trim().replace(/\s+/g, ' ');
    if (!clean) return '';
    if (FEEDBACK_REASON_CODES.includes(clean)) return clean;
    return clean.slice(0, 120);
}

/** 改一条回答的正文（录音里给说话人改名），可选同步更新模型名与 Token 用量。 */
async function setMessageContent({ sessionId, messageId, owner, content, modelName, inputTokens, outputTokens, tokens }) {
    await ensureReady();
    await assertSessionOwner(sessionId, owner);
    const sets = ['content = ?'];
    const params = [String(content)];
    if (modelName !== undefined) { sets.push('model_name = ?'); params.push(String(modelName || '').slice(0, 120)); }
    if (inputTokens !== undefined) { sets.push('input_tokens = ?'); params.push(tokenCount(inputTokens)); }
    if (outputTokens !== undefined) { sets.push('output_tokens = ?'); params.push(tokenCount(outputTokens)); }
    if (tokens !== undefined) { sets.push('tokens = ?'); params.push(tokenCount(tokens)); }
    params.push(sessionId, messageId);
    await run(`UPDATE ai_chat_messages SET ${sets.join(', ')} WHERE session_id = ? AND id = ? AND role = 'model'`, params);
}

async function setMessageFeedback({ sessionId, messageId, owner, rating = '', reason = '' }) {
    await ensureReady();
    if (!sessionId || !messageId) return null;
    if (owner !== undefined) await assertSessionOwner(sessionId, owner);
    const normalized = ['up', 'down'].includes(String(rating || '').toLowerCase()) ? String(rating).toLowerCase() : '';
    const normalizedReason = normalized === 'down' ? normalizeFeedbackReason(reason) : '';
    const existing = await get('SELECT id FROM ai_chat_messages WHERE session_id = ? AND id = ?', [sessionId, String(messageId)]);
    if (!existing) return null;
    const feedbackAt = normalized ? new Date().toISOString() : null;
    const feedbackBy = normalized ? String(owner || '') : '';
    await run(
        'UPDATE ai_chat_messages SET feedback = ?, feedback_reason = ?, feedback_at = ?, feedback_by = ? WHERE session_id = ? AND id = ?',
        [normalized, normalizedReason, feedbackAt, feedbackBy, sessionId, String(messageId)]
    );
    return {
        messageId: String(messageId),
        rating: normalized,
        feedback: normalized,
        reason: normalizedReason,
        feedbackReason: normalizedReason,
        feedbackAt
    };
}

function parseTimestampMs(raw) {
    if (!raw) return NaN;
    const s = String(raw).trim();
    if (!s) return NaN;
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
        return Date.parse(s.replace(' ', 'T') + 'Z');
    }
    return Date.parse(s);
}

function toDayKey(ms) {
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function computeRate(up, total) {
    return total > 0 ? Math.round((up / total) * 1000) / 10 : null;
}

async function getFeedbackAnalytics({ days = 30, rating = 'all', reason = '', model = '', query = '', limit = 60, owner = null } = {}) {
    await ensureReady();
    const safeDays = [0, 7, 30, 90, 180, 365].includes(Number(days)) ? Number(days) : (Number(days) > 0 ? Math.min(365, Math.round(Number(days))) : 30);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 60));
    const ratingFilter = ['up', 'down'].includes(String(rating || '').toLowerCase()) ? String(rating).toLowerCase() : 'all';
    const reasonFilter = String(reason || '').trim();
    const modelFilter = String(model || '').trim();
    const keyword = String(query || '').trim().toLowerCase();

    const params = [];
    let ownerClause = '';
    if (owner !== null && owner !== undefined && String(owner).trim() !== '') {
        ownerClause = ' AND (COALESCE(s.owner, \'\') = ? OR COALESCE(m.feedback_by, \'\') = ?)';
        params.push(String(owner), String(owner));
    }

    const rows = await all(
        `SELECT m.id, m.rowid AS msg_rowid, m.session_id, m.role, m.content, m.model_name,
                m.page_path AS msg_page_path, m.page_title AS msg_page_title,
                m.feedback, m.feedback_reason, m.feedback_at, m.feedback_by, m.created_at,
                s.auto_title AS session_title, s.owner AS session_owner,
                s.page_path AS session_page_path, s.page_title AS session_page_title
         FROM ai_chat_messages m
         LEFT JOIN ai_chat_sessions s ON s.id = m.session_id
         WHERE m.feedback IN ('up', 'down')${ownerClause}
         ORDER BY COALESCE(m.feedback_at, m.created_at) DESC, m.rowid DESC`,
        params
    );

    const nowMs = Date.now();
    const cutoffMs = safeDays > 0 ? nowMs - safeDays * 86400 * 1000 : 0;
    const recent7dCutoff = nowMs - 7 * 86400 * 1000;
    const prev7dCutoff = nowMs - 14 * 86400 * 1000;

    const normalizedAll = rows.map(row => {
        const tsMs = parseTimestampMs(row.feedback_at || row.created_at) || nowMs;
        const pagePath = normalizePagePath(row.msg_page_path || row.session_page_path || '/');
        const pageTitle = String(row.msg_page_title || row.session_page_title || '').trim();
        const scene = pageTitle || (pagePath === '/' ? '主对话工作台' : pagePath);
        const modelName = String(row.model_name || '').trim() || '未标记模型';
        const user = String(row.feedback_by || row.session_owner || '').trim() || '未知用户';
        const fbReason = row.feedback === 'down' ? String(row.feedback_reason || '').trim() : '';
        return {
            id: String(row.id),
            rowid: Number(row.msg_rowid || 0),
            sessionId: String(row.session_id || ''),
            sessionTitle: String(row.session_title || '').trim() || '未命名对话',
            rating: row.feedback === 'down' ? 'down' : 'up',
            reason: fbReason,
            modelName,
            pagePath,
            pageTitle,
            scene,
            user,
            content: String(row.content || ''),
            feedbackAt: row.feedback_at || row.created_at || '',
            createdAt: row.created_at || '',
            tsMs,
            dayKey: toDayKey(tsMs)
        };
    });

    const inWindow = cutoffMs > 0 ? normalizedAll.filter(item => item.tsMs >= cutoffMs) : normalizedAll;

    let up = 0;
    let down = 0;
    let withReasonDown = 0;
    const sessionSet = new Set();
    const userSet = new Set();
    const modelMap = new Map();
    const sceneMap = new Map();
    const userMap = new Map();
    const reasonMap = new Map();
    const dayMap = new Map();

    const bumpBucket = (map, key, extra, ratingVal) => {
        let b = map.get(key);
        if (!b) {
            b = { ...extra, total: 0, up: 0, down: 0 };
            map.set(key, b);
        }
        b.total += 1;
        if (ratingVal === 'up') b.up += 1;
        else b.down += 1;
    };

    for (const item of inWindow) {
        if (item.rating === 'up') up += 1;
        else {
            down += 1;
            const rk = item.reason || 'unspecified';
            if (item.reason) withReasonDown += 1;
            reasonMap.set(rk, (reasonMap.get(rk) || 0) + 1);
        }
        if (item.sessionId) sessionSet.add(item.sessionId);
        if (item.user) userSet.add(item.user);
        bumpBucket(modelMap, item.modelName, { model: item.modelName }, item.rating);
        bumpBucket(sceneMap, item.pagePath, { pagePath: item.pagePath, scene: item.scene }, item.rating);
        bumpBucket(userMap, item.user, { user: item.user }, item.rating);
        if (item.dayKey) bumpBucket(dayMap, item.dayKey, { date: item.dayKey }, item.rating);
    }

    // Recent 7d vs previous 7d comparison across full history
    let recent7dUp = 0, recent7dTotal = 0, prev7dUp = 0, prev7dTotal = 0;
    for (const item of normalizedAll) {
        if (item.tsMs >= recent7dCutoff) {
            recent7dTotal += 1;
            if (item.rating === 'up') recent7dUp += 1;
        } else if (item.tsMs >= prev7dCutoff) {
            prev7dTotal += 1;
            if (item.rating === 'up') prev7dUp += 1;
        }
    }

    // Build contiguous daily trend for 7 / 30 days, or active days sorted ascending for 90 / all
    const trend = [];
    if (safeDays > 0 && safeDays <= 30) {
        for (let i = safeDays - 1; i >= 0; i--) {
            const key = toDayKey(nowMs - i * 86400 * 1000);
            const b = dayMap.get(key) || { date: key, total: 0, up: 0, down: 0 };
            trend.push({ date: b.date, total: b.total, up: b.up, down: b.down, positiveRate: computeRate(b.up, b.total) });
        }
    } else {
        const sortedDays = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-30);
        for (const b of sortedDays) {
            trend.push({ date: b.date, total: b.total, up: b.up, down: b.down, positiveRate: computeRate(b.up, b.total) });
        }
    }

    const finalizeBuckets = map => [...map.values()]
        .map(b => ({ ...b, positiveRate: computeRate(b.up, b.total) }))
        .sort((a, b) => b.total - a.total || (b.down - a.down));

    const byModel = finalizeBuckets(modelMap);
    const byScene = finalizeBuckets(sceneMap);
    const byUser = finalizeBuckets(userMap).slice(0, 15);
    const byReason = [...reasonMap.entries()]
        .map(([code, count]) => ({
            reason: code,
            count,
            share: down > 0 ? Math.round((count / down) * 1000) / 10 : 0
        }))
        .sort((a, b) => {
            if (a.reason === 'unspecified') return 1;
            if (b.reason === 'unspecified') return -1;
            return b.count - a.count;
        });

    // Resolve preceding user question for matching samples (batch per session to avoid N+1 on huge tables)
    let filtered = inWindow;
    if (ratingFilter !== 'all') filtered = filtered.filter(i => i.rating === ratingFilter);
    if (reasonFilter) {
        filtered = reasonFilter === 'unspecified'
            ? filtered.filter(i => i.rating === 'down' && !i.reason)
            : filtered.filter(i => i.reason === reasonFilter);
    }
    if (modelFilter) filtered = filtered.filter(i => i.modelName === modelFilter);

    const candidateSamples = keyword ? filtered : filtered.slice(0, safeLimit);
    const sampleSessionIds = [...new Set(candidateSamples.map(i => i.sessionId).filter(Boolean))];
    const userMsgsBySession = new Map();
    if (sampleSessionIds.length) {
        const placeholders = sampleSessionIds.map(() => '?').join(',');
        const userRows = await all(
            `SELECT session_id, rowid AS msg_rowid, content
             FROM ai_chat_messages
             WHERE session_id IN (${placeholders}) AND role = 'user'
             ORDER BY rowid ASC`,
            sampleSessionIds
        );
        for (const u of userRows) {
            const sid = String(u.session_id || '');
            if (!userMsgsBySession.has(sid)) userMsgsBySession.set(sid, []);
            userMsgsBySession.get(sid).push({ rowid: Number(u.msg_rowid || 0), content: String(u.content || '') });
        }
    }

    const findQuestion = item => {
        const list = userMsgsBySession.get(item.sessionId) || [];
        let found = '';
        for (const u of list) {
            if (u.rowid < item.rowid) found = u.content;
            else break;
        }
        return found || item.sessionTitle;
    };

    const hydratedSamples = candidateSamples.map(item => {
        const qFull = findQuestion(item).trim();
        const aFull = item.content.trim();
        return {
            id: item.id,
            sessionId: item.sessionId,
            sessionTitle: item.sessionTitle,
            rating: item.rating,
            reason: item.reason,
            modelName: item.modelName,
            pagePath: item.pagePath,
            scene: item.scene,
            user: item.user,
            feedbackAt: item.feedbackAt,
            createdAt: item.createdAt,
            question: qFull.slice(0, 220),
            questionFull: qFull.slice(0, 1200),
            answer: aFull.slice(0, 320),
            answerFull: aFull.slice(0, 2400)
        };
    });

    const finalSamples = keyword
        ? hydratedSamples.filter(s => (
            s.questionFull.toLowerCase().includes(keyword) ||
            s.answerFull.toLowerCase().includes(keyword) ||
            s.sessionTitle.toLowerCase().includes(keyword) ||
            s.modelName.toLowerCase().includes(keyword) ||
            s.user.toLowerCase().includes(keyword) ||
            s.reason.toLowerCase().includes(keyword)
        )).slice(0, safeLimit)
        : hydratedSamples;

    const total = up + down;
    return {
        summary: {
            total,
            up,
            down,
            positiveRate: computeRate(up, total),
            withReasonDown,
            uniqueSessions: sessionSet.size,
            uniqueUsers: userSet.size,
            recent7dTotal,
            recent7dPositiveRate: computeRate(recent7dUp, recent7dTotal),
            prev7dTotal,
            prev7dPositiveRate: computeRate(prev7dUp, prev7dTotal),
            scope: owner ? 'mine' : 'all',
            days: safeDays,
            generatedAt: new Date().toISOString()
        },
        trend,
        byModel,
        byReason,
        byScene,
        byUser,
        filters: {
            models: byModel.map(m => m.model),
            reasons: byReason.map(r => r.reason)
        },
        samples: finalSamples,
        sampleTotal: keyword ? finalSamples.length : filtered.length
    };
}

async function forkSession({ sessionId, upToMessageId = '', owner = '', titleSuffix = '分支' } = {}) {
    await ensureReady();
    if (!sessionId) throw Object.assign(new Error('缺少源对话 ID'), { statusCode: 400, code: 'FORK_SESSION_REQUIRED' });
    const source = await get('SELECT * FROM ai_chat_sessions WHERE id = ?', [sessionId]);
    if (!source) throw Object.assign(new Error('源对话不存在'), { statusCode: 404, code: 'SESSION_NOT_FOUND' });
    if (owner !== undefined && source.owner !== String(owner || '')) throw forbiddenSession();
    const allRows = await all(
        `SELECT id, rowid, page_path, page_title, role, content, tokens, cost, events, input_tokens, output_tokens, model_name, agent_final, created_at
         FROM ai_chat_messages
         WHERE session_id = ?
         ORDER BY created_at ASC, rowid ASC`,
        [sessionId]
    );
    let cutoff = allRows.length;
    if (upToMessageId) {
        const idx = allRows.findIndex(row => String(row.id) === String(upToMessageId));
        if (idx >= 0) cutoff = idx + 1;
    }
    const slice = allRows.slice(0, cutoff);
    if (!slice.length) throw Object.assign(new Error('该对话暂无可分支的消息'), { statusCode: 400, code: 'FORK_EMPTY' });
    const cleanOwner = String(owner || source.owner || '').slice(0, 120);
    const baseTitle = String(source.auto_title || conversationTitle(slice.find(r => r.role === 'user')?.content || '') || '新对话').replace(/\s*·\s*(?:分支|Branch)$/i, '').trim();
    const suffix = String(titleSuffix || '分支').trim().slice(0, 20);
    const newTitle = `${baseTitle.slice(0, 68)} · ${suffix}`;
    const newId = buildId('chat');
    await run(
        `INSERT INTO ai_chat_sessions (id, page_path, page_title, owner, auto_title, auto_title_source, agent_root)
         VALUES (?, ?, ?, ?, ?, 'ai', ?)`,
        [newId, source.page_path || '/', source.page_title || '', cleanOwner, newTitle, source.agent_root && !isScratchDirectory(source.agent_root) ? source.agent_root : '']
    );
    for (const row of slice) {
        await run(
            `INSERT INTO ai_chat_messages (id, session_id, page_path, page_title, role, content, tokens, cost, events, agent_final, input_tokens, output_tokens, model_name, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
            [
                buildId('msg'),
                newId,
                row.page_path || source.page_path || '/',
                row.page_title || source.page_title || '',
                row.role === 'model' ? 'model' : 'user',
                row.content || '',
                Number(row.tokens) || 0,
                Number(row.cost) || 0,
                row.events || '',
                Number(row.input_tokens) || 0,
                Number(row.output_tokens) || 0,
                row.model_name || '',
                row.created_at || new Date().toISOString().replace('T', ' ').slice(0, 19)
            ]
        );
    }
    await run('UPDATE ai_chat_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?', [newId]);
    return { sessionId: newId, title: newTitle, copiedCount: slice.length };
}

async function forkFromMessages({ owner = '', pagePath = '/', title = '', messages = [], titleSuffix = '分支' } = {}) {
    await ensureReady();
    const items = (Array.isArray(messages) ? messages : [])
        .map(item => ({
            role: item?.role === 'model' || item?.role === 'assistant' || item?.role === 'ai' ? 'model' : 'user',
            content: String(item?.content || '').trim(),
            modelName: String(item?.modelName || '').slice(0, 120),
            createdAt: item?.createdAt || ''
        }))
        .filter(item => item.content)
        .slice(-200);
    if (!items.length) throw Object.assign(new Error('暂无可分支的消息'), { statusCode: 400, code: 'FORK_EMPTY' });
    const cleanOwner = String(owner || '').slice(0, 120);
    const normalizedPath = normalizePagePath(pagePath);
    const baseTitle = String(title || conversationTitle(items.find(m => m.role === 'user')?.content || items[0].content) || '新对话').replace(/\s*·\s*(?:分支|Branch)$/i, '').trim();
    const suffix = String(titleSuffix || '分支').trim().slice(0, 20);
    const newTitle = `${baseTitle.slice(0, 68)} · ${suffix}`;
    const newId = buildId('chat');
    await run(
        `INSERT INTO ai_chat_sessions (id, page_path, page_title, owner, auto_title, auto_title_source)
         VALUES (?, ?, '', ?, ?, 'ai')`,
        [newId, normalizedPath, cleanOwner, newTitle]
    );
    for (const item of items) {
        await run(
            `INSERT INTO ai_chat_messages (id, session_id, page_path, page_title, role, content, model_name, agent_final)
             VALUES (?, ?, ?, '', ?, ?, ?, 1)`,
            [buildId('msg'), newId, normalizedPath, item.role, redactText(item.content), item.modelName]
        );
    }
    await run('UPDATE ai_chat_sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?', [newId]);
    return { sessionId: newId, title: newTitle, copiedCount: items.length };
}

module.exports = {
    FEEDBACK_REASON_CODES,
    setMessageContent,
    setMessageFeedback,
    getFeedbackAnalytics,
    forkSession,
    forkFromMessages,
    markOrigin,
    withOriginIcon,
    getTitleSource,
    displayTitle,
    setSharedTitle,
    setAiTitle,
    listTitleCandidates,
    listMessagesPage,
    getToolOutput,
    listMessagesForShare,
    listShareIndex,
    listMessagesByIds,
    ensureReady,
    getOrCreateSession,
    setSessionAgent,
    listOwnedSessions,
    addMessage,
    upsertAgentTurn,
    recordQuestion,
    listSuggestions,
    listSessions,
    listArchivedSessions,
    listMessages,
    getSession,
    setSessionArchived,
    deleteSession,
    autoArchiveSessions,
    getMessagesForCompression,
    updateSessionSummary,
    getRecentMessagesForContext,
    normalizePagePath,
    assertSessionOwner,
    isScratchDirectory
};
