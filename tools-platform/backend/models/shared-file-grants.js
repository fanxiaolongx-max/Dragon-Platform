// 共享对话引用文件的按需授权：文件不再复制给每个成员，而是登记「哪个共享引用了哪个文件」，
// 成员凭「登记 + 仍是进行中共享的成员」读取原文件（服务器 / 同一台电脑）。
// 内网直连时文件在别的电脑上：登记里带 origin_peer（文件所在节点），由 lan-share 按需拉取并缓存。
//
// - canRead(ownerKey, abs)      异步、以数据库为准：文件接口用
// - canReadSync(ownerKey, abs)  同步快照：Agent 读文件门禁（artifacts.ownsFile）用；撤销成员时同步剔除，随后重载
const fs = require('fs');
const path = require('path');
const { run, get, all } = require('./control-db');
const tenantContext = require('./tenant-context');

const shared = () => require('./shared-conversations');

function realOrSelf(target) {
    try { return fs.realpathSync(target); } catch (_error) { return path.resolve(target); }
}
function keyOf(tenantId, username) {
    return `${tenantContext.normalizeTenantId(tenantId)}::${String(username || '')}`;
}
function splitKey(ownerKey) {
    const [tenant, ...rest] = String(ownerKey || '').split('::');
    return { tenantId: tenantContext.normalizeTenantId(tenant), username: rest.join('::') };
}

// ── 登记 ──
/** 本机文件登记到共享（originPeer 为空 = 文件就在本机） */
async function register(shareId, filePath, { originPeer = '', size = null, mtimeMs = null } = {}) {
    const clean = String(filePath || '');
    if (!shareId || !clean || clean.length > 4096) return;
    let fileSize = size;
    let fileMtime = mtimeMs;
    if (!originPeer && (fileSize === null || fileMtime === null)) {
        const stat = await fs.promises.stat(clean).catch(() => null);
        fileSize = stat?.size ?? null;
        fileMtime = stat?.mtimeMs ?? null;
    }
    await run(`INSERT INTO shared_conversation_files (share_id, path, origin_peer, name, size, mtime_ms)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(share_id, path) DO UPDATE SET
            size = COALESCE(excluded.size, shared_conversation_files.size),
            mtime_ms = COALESCE(excluded.mtime_ms, shared_conversation_files.mtime_ms),
            origin_peer = CASE WHEN shared_conversation_files.origin_peer = '' THEN '' ELSE excluded.origin_peer END`,
    [String(shareId), clean, String(originPeer || ''), path.basename(clean), Number.isFinite(Number(fileSize)) ? Number(fileSize) : null, Number.isFinite(Number(fileMtime)) ? Number(fileMtime) : null]);
    if (!originPeer && snapshot) {
        if (!snapshot.byPath.has(clean)) snapshot.byPath.set(clean, new Set());
        snapshot.byPath.get(clean).add(String(shareId));
    }
}

async function entriesFor(shareId) {
    return all('SELECT * FROM shared_conversation_files WHERE share_id = ?', [String(shareId || '')]);
}

// ── 授权（以数据库为准） ──
const MEMBER_JOIN = `FROM shared_conversation_files f
    JOIN shared_conversations s ON s.id = f.share_id AND s.status = 'active'
    JOIN shared_conversation_members m ON m.share_id = f.share_id AND m.status = 'accepted'`;

/** 本机文件：当前账号是不是引用它的进行中共享的成员 */
async function canRead(ownerKey, abs) {
    const { tenantId, username } = splitKey(ownerKey);
    if (!username || !abs) return false;
    await shared().ensureReady();
    const candidates = [...new Set([path.resolve(abs), realOrSelf(abs)])];
    const row = await get(`SELECT 1 AS ok ${MEMBER_JOIN}
        WHERE f.path IN (${candidates.map(() => '?').join(',')}) AND f.origin_peer = '' AND m.username = ? AND m.tenant_id = ? LIMIT 1`,
    [...candidates, username, tenantId]);
    return Boolean(row?.ok);
}

/** 别的电脑上的文件（内网直连）：返回登记行（含 share_id、origin_peer、size） */
async function remoteEntry(ownerKey, abs) {
    const { tenantId, username } = splitKey(ownerKey);
    if (!username || !abs) return null;
    await shared().ensureReady();
    return get(`SELECT f.* ${MEMBER_JOIN}
        WHERE f.path = ? AND f.origin_peer <> '' AND m.username = ? AND m.tenant_id = ?
        ORDER BY f.created_at DESC LIMIT 1`, [path.resolve(abs), username, tenantId]);
}

// ── 同步快照（Agent 工具门禁） ──
let snapshot = null; // { byPath: Map<path, Set<shareId>>, members: Map<shareId, Set<ownerKey>> }
let reloading = null;
let reloadAgain = false;

async function reload() {
    if (reloading) { reloadAgain = true; return reloading; }
    reloading = (async () => {
        do {
            reloadAgain = false;
            await shared().ensureReady();
            const files = await all(`SELECT f.share_id, f.path FROM shared_conversation_files f
                JOIN shared_conversations s ON s.id = f.share_id AND s.status = 'active' WHERE f.origin_peer = ''`);
            const memberRows = await all(`SELECT m.share_id, m.tenant_id, m.username FROM shared_conversation_members m
                JOIN shared_conversations s ON s.id = m.share_id AND s.status = 'active'
                WHERE m.status = 'accepted' AND m.username NOT LIKE 'lan:%'`);
            const byPath = new Map();
            for (const row of files) {
                if (!byPath.has(row.path)) byPath.set(row.path, new Set());
                byPath.get(row.path).add(row.share_id);
            }
            const members = new Map();
            for (const row of memberRows) {
                if (!members.has(row.share_id)) members.set(row.share_id, new Set());
                members.get(row.share_id).add(keyOf(row.tenant_id, row.username));
            }
            snapshot = { byPath, members };
        } while (reloadAgain);
    })().catch(error => { console.warn('[shared-files] reload failed:', error.message); })
        .finally(() => { reloading = null; });
    return reloading;
}

function canReadSync(ownerKey, abs) {
    if (!snapshot || !ownerKey || !abs) return false;
    const { tenantId, username } = splitKey(ownerKey);
    const key = keyOf(tenantId, username);
    for (const candidate of new Set([path.resolve(abs), realOrSelf(abs)])) {
        for (const shareId of snapshot.byPath.get(candidate) || []) {
            if (snapshot.members.get(shareId)?.has(key)) return true;
        }
    }
    return false;
}

/** 撤销立刻生效：同步剔除快照里的成员 / 整个共享，再从数据库重载 */
function revoke(shareId, username = '') {
    if (snapshot) {
        if (!username) snapshot.members.delete(shareId);
        else {
            const set = snapshot.members.get(shareId);
            if (set) for (const key of [...set]) if (key.endsWith(`::${username}`)) set.delete(key);
        }
    }
    reload();
}

let wired = false;
function wire() {
    if (wired) return;
    wired = true;
    shared().shareEvents.on('revoked', ({ shareId, username }) => revoke(shareId, username));
    reload();
    const timer = setInterval(() => reload(), 60 * 1000);
    if (typeof timer.unref === 'function') timer.unref();
}

module.exports = { register, entriesFor, canRead, canReadSync, remoteEntry, reload, revoke, wire, realOrSelf, _snapshot: () => snapshot };
