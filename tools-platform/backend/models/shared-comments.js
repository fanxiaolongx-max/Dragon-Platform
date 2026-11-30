// 共享对话评论：成员可以对某条消息整体评论，或选中消息里的一段文字评论。所有成员看到同一份评论。
// 每个成员手里是各自的本地副本（消息 id 不同），所以评论挂在「消息指纹」上：
//   指纹 = 角色 + 正文（去掉文件链接目标、绝对路径和空白）的 FNV-1a 哈希；同一对话里相同指纹按出现顺序编号 → 锚点 `<指纹>.<序号>`。
// 选中文字的评论另存 quote / prefix / suffix / start，前端据此在渲染后的正文里重新定位并加底色。
// 前端 shared-conversations.js 里有同一套指纹算法（基座版也一样），改动时三处一起改。
const crypto = require('node:crypto');
const { run, get, all } = require('./control-db');
const shared = require('./shared-conversations');

const MAX_BODY = 2000;
const MAX_QUOTE = 1000;
const MAX_CONTEXT = 64;
const MAX_PER_SHARE = 2000;

let readyPromise = null;
function ensureReady() {
    if (!readyPromise) {
        readyPromise = (async () => {
            await shared.ensureReady();
            await run(`CREATE TABLE IF NOT EXISTS shared_conversation_comments (
                id TEXT PRIMARY KEY,
                share_id TEXT NOT NULL,
                anchor TEXT NOT NULL,
                quote TEXT NOT NULL DEFAULT '',
                prefix TEXT NOT NULL DEFAULT '',
                suffix TEXT NOT NULL DEFAULT '',
                start_hint INTEGER NOT NULL DEFAULT -1,
                author TEXT NOT NULL,
                author_name TEXT NOT NULL DEFAULT '',
                body TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL DEFAULT 0,
                deleted INTEGER NOT NULL DEFAULT 0,
                pending INTEGER NOT NULL DEFAULT 0
            )`);
            await run('CREATE INDEX IF NOT EXISTS idx_shared_comments_share ON shared_conversation_comments(share_id, created_at)');
        })().catch(error => { readyPromise = null; throw error; });
    }
    return readyPromise;
}

const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

// ── 消息指纹（与前端一致） ──
function normalizeForAnchor(text) {
    return String(text || '')
        .replace(/\]\(<[^>]*>\)/g, ']').replace(/\]\([^)]*\)/g, ']')
        .replace(/(?:[A-Za-z]:\\|\/)[^\s)>\]"'`]+/g, '')
        .replace(/\s+/g, '')
        .slice(0, 4000);
}
function fnv(text) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(36);
}
function fingerprint(role, text) { return `${role === 'user' ? 'u' : 'm'}${fnv(normalizeForAnchor(text))}`; }
/** [{ id, role, content }]（按对话顺序）→ [{ id, anchor }] */
function anchorsFor(messages) {
    const seen = new Map();
    return messages.map(message => {
        const fp = fingerprint(message.role, message.content);
        const n = (seen.get(fp) || 0) + 1;
        seen.set(fp, n);
        return { id: String(message.id), anchor: `${fp}.${n}` };
    });
}

const cleanText = (value, max) => String(value || '').replace(/\r\n?/g, '\n').slice(0, max);
function publicComment(row, me, names, isOwner) {
    const author = String(row.author || '');
    return {
        id: row.id, anchor: row.anchor, quote: row.quote, prefix: row.prefix, suffix: row.suffix, start: Number(row.start_hint),
        author, name: names[author] || row.author_name || author, body: row.body,
        createdAt: Number(row.created_at) || 0, mine: author === me, canDelete: author === me || isOwner
    };
}

async function shareOf({ tenantId, username, sessionId }) {
    await ensureReady();
    const target = await shared.liveShareForLocal({ tenantId, username, sessionId });
    if (!target) throw fail(404, 'SHARE_NOT_FOUND', '这个对话没有进行中的共享');
    const share = await get('SELECT id, owner FROM shared_conversations WHERE id = ?', [target.shareId]);
    return { shareId: target.shareId, name: target.name, isOwner: share?.owner === username };
}
const notify = (shareId, id) => { try { shared.shareEvents.emit('commented', { shareId, id }); } catch { /* 通知失败不影响评论本身 */ } };

async function rowsOf(shareId) {
    return all('SELECT * FROM shared_conversation_comments WHERE share_id = ? AND deleted = 0 ORDER BY created_at ASC, id ASC LIMIT ?', [shareId, MAX_PER_SHARE]);
}

/** GET：本对话的全部评论 + 本地消息 id → 锚点 */
async function list({ tenantId, username, sessionId }) {
    const { shareId, isOwner } = await shareOf({ tenantId, username, sessionId });
    const rows = await rowsOf(shareId);
    const names = await shared.displayNames([...new Set(rows.map(row => row.author))]).catch(() => ({}));
    const messages = await require('./ai-chat-repository').listMessages(sessionId, { owner: username });
    return { comments: rows.map(row => publicComment(row, username, names, isOwner)), anchors: anchorsFor(messages), me: username };
}

async function add({ tenantId, username, sessionId, anchor, quote, prefix, suffix, start, body }) {
    const { shareId, name, isOwner } = await shareOf({ tenantId, username, sessionId });
    const text = cleanText(body, MAX_BODY).trim();
    if (!text) throw fail(400, 'COMMENT_EMPTY', '评论内容不能为空');
    if (!/^[um][0-9a-z]{1,8}\.\d{1,6}$/.test(String(anchor || ''))) throw fail(400, 'COMMENT_BAD_ANCHOR', '找不到要评论的消息，请刷新后重试');
    const count = await get('SELECT COUNT(*) AS count FROM shared_conversation_comments WHERE share_id = ? AND deleted = 0', [shareId]);
    if (Number(count?.count) >= MAX_PER_SHARE) throw fail(409, 'COMMENT_LIMIT', '这个对话的评论已经太多了');
    const now = Date.now();
    const row = {
        id: `cmt_${crypto.randomBytes(9).toString('base64url')}`, share_id: shareId, anchor: String(anchor),
        quote: cleanText(quote, MAX_QUOTE), prefix: cleanText(prefix, MAX_CONTEXT), suffix: cleanText(suffix, MAX_CONTEXT),
        start_hint: Number.isFinite(Number(start)) ? Math.max(-1, Math.floor(Number(start))) : -1,
        author: username, author_name: name, body: text, created_at: now, updated_at: now, deleted: 0, pending: 1
    };
    await run(`INSERT INTO shared_conversation_comments (id, share_id, anchor, quote, prefix, suffix, start_hint, author, author_name, body, created_at, updated_at, deleted, pending)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)`,
    [row.id, shareId, row.anchor, row.quote, row.prefix, row.suffix, row.start_hint, username, name, text, now, now]);
    notify(shareId, row.id);
    return publicComment(row, username, { [username]: name }, isOwner);
}

async function remove({ tenantId, username, sessionId, id }) {
    const { shareId, isOwner } = await shareOf({ tenantId, username, sessionId });
    const row = await get('SELECT * FROM shared_conversation_comments WHERE id = ? AND share_id = ?', [String(id || ''), shareId]);
    if (!row || row.deleted) throw fail(404, 'COMMENT_NOT_FOUND', '评论不存在或已删除');
    if (row.author !== username && !isOwner) throw fail(403, 'COMMENT_FORBIDDEN', '只能删除自己的评论');
    await run('UPDATE shared_conversation_comments SET deleted = 1, updated_at = ?, pending = 1 WHERE id = ?', [Math.max(Date.now(), Number(row.updated_at) + 1), row.id]);
    notify(shareId, row.id);
    return { ok: true };
}

// ── 内网直连（lan-share）复制用：作者为 lan:<节点>:<账号> 时由 lan-share 转换 ──
async function exportRows(shareId, { pendingOnly = false } = {}) {
    await ensureReady();
    return all(`SELECT id, anchor, quote, prefix, suffix, start_hint AS start, author, author_name AS authorName, body, created_at AS createdAt, updated_at AS updatedAt, deleted
        FROM shared_conversation_comments WHERE share_id = ?${pendingOnly ? ' AND pending = 1' : ''} ORDER BY updated_at ASC LIMIT ?`, [shareId, MAX_PER_SHARE]);
}
/** 收录别处的评论：按 id 取较新的版本，删除不可恢复。返回是否有变化 */
async function upsertRows(shareId, rows = []) {
    await ensureReady();
    let changed = 0;
    for (const item of Array.isArray(rows) ? rows.slice(0, MAX_PER_SHARE) : []) {
        const id = String(item?.id || '');
        if (!/^cmt_[\w-]{6,40}$/.test(id) || !/^[um][0-9a-z]{1,8}\.\d{1,6}$/.test(String(item.anchor || '')) || !item.author) continue;
        const updatedAt = Number(item.updatedAt) || 0;
        const existing = await get('SELECT share_id, updated_at, deleted FROM shared_conversation_comments WHERE id = ?', [id]);
        if (existing && existing.share_id !== shareId) continue;
        if (existing && (Number(existing.updated_at) >= updatedAt || existing.deleted)) continue;
        await run(`INSERT INTO shared_conversation_comments (id, share_id, anchor, quote, prefix, suffix, start_hint, author, author_name, body, created_at, updated_at, deleted, pending)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            ON CONFLICT(id) DO UPDATE SET body = excluded.body, deleted = excluded.deleted, updated_at = excluded.updated_at, author_name = excluded.author_name`,
        [id, shareId, String(item.anchor), cleanText(item.quote, MAX_QUOTE), cleanText(item.prefix, MAX_CONTEXT), cleanText(item.suffix, MAX_CONTEXT),
            Number.isFinite(Number(item.start)) ? Math.floor(Number(item.start)) : -1, String(item.author).slice(0, 200), cleanText(item.authorName, 120),
            cleanText(item.body, MAX_BODY), Number(item.createdAt) || updatedAt, updatedAt, item.deleted ? 1 : 0]);
        changed += 1;
    }
    if (changed) notify(shareId, '');
    return changed;
}
async function markSynced(shareId, ids = []) {
    await ensureReady();
    for (const id of ids) await run('UPDATE shared_conversation_comments SET pending = 0 WHERE share_id = ? AND id = ?', [shareId, id]);
}
/** 评论版本签名：条数 + 最近更新时间，节点之间据此判断要不要对账 */
async function signature(shareId) {
    await ensureReady();
    const row = await get('SELECT COUNT(*) AS count, MAX(updated_at) AS latest FROM shared_conversation_comments WHERE share_id = ?', [shareId]);
    return `${Number(row?.count) || 0}:${Number(row?.latest) || 0}`;
}

module.exports = { ensureReady, list, add, remove, exportRows, upsertRows, markSynced, signature, fingerprint, anchorsFor, normalizeForAnchor };
