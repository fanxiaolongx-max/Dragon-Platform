// 「我的微信」同步：把本机微信明文库（由 PM2 wechat-realtime 实时解密）增量导入聊天记录中心的私有库。
// 只有超级管理员能开启；数据写进 data/private/chat-history/ 下按「租户+账号」划分的独立库，团队其他成员读不到。
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const repo = require('./chat-history-repository');
const { BASE_DATA_DIR, runWithTenant } = require('./tenant-context');
const { isSuperAdmin } = require('../middleware/auth');

const YICHEN_DIR = process.env.YICHEN_WECHAT_DIR || '/Volumes/512G/repos/yichen-skills/yichen-wechat-local-vault';
const PYTHON = process.env.WECHAT_VAULT_PYTHON || path.join(YICHEN_DIR, '.venv/bin/python');
const EXPORT_SCRIPT = path.join(__dirname, '../agent-skills/wechat-vault/scripts/wv_chat_export.py');
const VAULT_CONFIG = path.join(process.env.HOME || '', '.config/wechat-local-vault.json');
const BATCH_ROWS = 20000;
const POLL_MS = Number(process.env.WECHAT_CHAT_SYNC_POLL_MS || 20000);
const SOURCE_PREFIX = 'wechat';
// 人员目录与统计缓存是全库扫描：实时小批量只记账，攒够条数或间隔够久再统一刷新，聊天列表/消息本身始终实时
const ANALYTICS_REFRESH_ROWS = 2000;
const ANALYTICS_REFRESH_MS = 15 * 60 * 1000;

const runs = new Map(); // ownerKey -> { promise, status }
let pollTimer = null;

function registryPath() {
    return path.join(BASE_DATA_DIR, 'private', 'chat-history', 'wechat-sync-owners.json');
}

function readRegistry() {
    try {
        const data = JSON.parse(fs.readFileSync(registryPath(), 'utf8'));
        return Array.isArray(data.owners) ? data.owners : [];
    } catch (_error) {
        return [];
    }
}

function writeRegistry(owners) {
    fs.mkdirSync(path.dirname(registryPath()), { recursive: true, mode: 0o700 });
    fs.writeFileSync(registryPath(), JSON.stringify({ owners }, null, 2), { mode: 0o600 });
}

function ownerKey(tenantId, username) {
    return `${tenantId}\u0000${username}`;
}

function findOwner(username) {
    return readRegistry().find(item => item.username === username) || null;
}

function decryptedDir() {
    try {
        const config = JSON.parse(fs.readFileSync(VAULT_CONFIG, 'utf8'));
        return config.decrypted_dir || '';
    } catch (_error) {
        return '';
    }
}

function vaultAvailable() {
    const dir = decryptedDir();
    return Boolean(dir && fs.existsSync(path.join(dir, 'session/session.db')) && fs.existsSync(PYTHON) && fs.existsSync(EXPORT_SCRIPT));
}

// 明文库最近修改时间：实时解密服务每写一次页都会更新，用它判断要不要跑一次增量
function vaultMtime() {
    const dir = decryptedDir();
    if (!dir) return 0;
    let latest = 0;
    try {
        const messageDir = path.join(dir, 'message');
        for (const name of fs.readdirSync(messageDir)) {
            if (/^message_\d+\.db$/.test(name)) latest = Math.max(latest, fs.statSync(path.join(messageDir, name)).mtimeMs);
        }
        latest = Math.max(latest, fs.statSync(path.join(dir, 'contact/contact.db')).mtimeMs);
    } catch (_error) {}
    return latest;
}

function inOwnerDataset(owner, callback) {
    return runWithTenant(owner.tenantId, () => repo.runWithDataset(repo.personalDatasetPath(owner.tenantId, owner.username), callback));
}

function runExport(cursors) {
    return new Promise((resolve, reject) => {
        const child = spawn(PYTHON, ['-I', EXPORT_SCRIPT], {
            env: { ...process.env, YICHEN_WECHAT_DIR: YICHEN_DIR, PYTHONDONTWRITEBYTECODE: '1' },
            stdio: ['pipe', 'pipe', 'pipe']
        });
        const result = { meta: null, conversations: new Map(), messages: [], cursors: {}, done: null };
        let buffer = '';
        let stderr = '';
        const handleLine = line => {
            if (!line.trim()) return;
            const item = JSON.parse(line);
            if (item.t === 'meta') result.meta = item;
            else if (item.t === 'conv') result.conversations.set(item.key, { key: item.key, name: item.name, type: item.kind });
            else if (item.t === 'msg') result.messages.push({ conv: item.conv, key: item.key, senderId: item.sender_id, senderName: item.sender_name, time: item.time, content: item.content });
            else if (item.t === 'cursor') result.cursors[item.key] = Math.max(result.cursors[item.key] || 0, Number(item.last) || 0);
            else if (item.t === 'done') result.done = item;
        };
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            buffer += chunk;
            let index;
            while ((index = buffer.indexOf('\n')) >= 0) {
                const line = buffer.slice(0, index);
                buffer = buffer.slice(index + 1);
                try { handleLine(line); } catch (error) { child.kill(); reject(error); return; }
            }
        });
        child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
        child.on('error', reject);
        child.on('close', code => {
            try { handleLine(buffer); } catch (_error) {}
            if (code !== 0 || !result.done) {
                const tail = stderr.trim().split('\n').slice(-1)[0] || `退出码 ${code}`;
                return reject(new Error(`读取微信本地库失败：${tail}`));
            }
            result.conversations = [...result.conversations.values()];
            resolve(result);
        });
        child.stdin.end(JSON.stringify({ cursors, max_rows: BATCH_ROWS }));
    });
}

async function syncOwner(owner, reason) {
    const key = ownerKey(owner.tenantId, owner.username);
    const state = runs.get(key) || { status: {} };
    if (state.promise) return state.promise;
    const pendingAnalytics = state.status.pendingAnalytics || 0;
    const analyticsAt = state.status.analyticsAt || 0;
    state.status = { running: true, reason, startedAt: new Date().toISOString(), inserted: 0, batches: 0, error: '', pendingAnalytics, analyticsAt };
    runs.set(key, state);
    state.promise = inOwnerDataset(owner, async () => {
        const startedMtime = vaultMtime();
        try {
            const firstImport = !Object.keys(await repo.getSyncCursors()).length;
            repo.beginBulkImport();
            let more = true;
            let busyRetries = 0;
            while (more) {
                const cursors = await repo.getSyncCursors();
                const batch = await runExport(cursors);
                let result;
                try {
                    result = await repo.appendExternalMessages({
                        sourcePrefix: SOURCE_PREFIX,
                        dataKind: 'wechat',
                        conversations: batch.conversations,
                        messages: batch.messages,
                        cursors: batch.cursors
                    });
                } catch (error) {
                    // 全文索引后台维护会短暂持有写锁；游标和消息同一事务，重跑这一批是安全的
                    if (!/SQLITE_BUSY/.test(error.message || '') || busyRetries >= 30) throw error;
                    busyRetries += 1;
                    await new Promise(resolve => setTimeout(resolve, 3000));
                    continue;
                }
                busyRetries = 0;
                state.status.inserted += result.inserted;
                state.status.batches += 1;
                more = Boolean(batch.done && batch.done.more);
                if (batch.meta && batch.meta.self) {
                    const settings = await repo.getUserSettings(owner.username);
                    if (!settings.my_sender_id) await repo.saveUserSettings(owner.username, { mySenderId: batch.meta.self });
                    await repo.setSyncMeta({ self: batch.meta.self, selfName: batch.meta.self_name || '' });
                }
            }
            repo.endBulkImport();
            if (firstImport && state.status.inserted) await repo.markAllConversationsRead(owner.username);
            state.status.pendingAnalytics += state.status.inserted;
            const due = state.status.pendingAnalytics >= ANALYTICS_REFRESH_ROWS
                || (state.status.pendingAnalytics > 0 && Date.now() - state.status.analyticsAt >= ANALYTICS_REFRESH_MS);
            if (due) {
                await repo.finalizeExternalAppend();
                state.status.pendingAnalytics = 0;
                state.status.analyticsAt = Date.now();
            }
            // 缓存刚失效：后台预热关系图和概览，用户打开时不用等全库扫描
            if (due) {
                repo.getRelationshipGraph(owner.username)
                    .then(() => repo.getOverviewStats(owner.username))
                    .catch(error => console.warn(`[wechat-chat-sync] 预热统计失败: ${error.message}`));
            }
            await repo.setSyncMeta({ lastSyncAt: new Date().toISOString(), lastError: '' });
            state.status.lastVaultMtime = startedMtime;
            if (state.status.inserted) console.log(`[wechat-chat-sync] ${reason}: +${state.status.inserted} 条`);
        } catch (error) {
            state.status.error = error.message || String(error);
            console.error(`[wechat-chat-sync] ${reason} 失败: ${state.status.error}`);
            await repo.setSyncMeta({ lastError: state.status.error }).catch(() => {});
            // 失败时也推进 mtime 基线，避免每个轮询周期反复撞同一个错误；下一次库变化会再试
            state.status.lastVaultMtime = startedMtime;
        } finally {
            repo.endBulkImport();
            state.status.running = false;
            state.status.finishedAt = new Date().toISOString();
            state.promise = null;
        }
        return state.status;
    });
    return state.promise;
}

async function getStatus(user) {
    const owner = findOwner(user.username);
    const canManage = isSuperAdmin(user);
    const base = {
        available: canManage && vaultAvailable(), // 只告诉超级管理员本机有没有微信库
        enabled: Boolean(owner && owner.enabled),
        canManage
    };
    if (!owner) return base;
    const run = runs.get(ownerKey(owner.tenantId, owner.username));
    const info = await inOwnerDataset(owner, async () => {
        const meta = await repo.getSyncMeta();
        const counts = await repo.getOverviewCounts();
        return { meta, counts };
    });
    return {
        ...base,
        running: Boolean(run && run.status.running),
        progress: run ? { inserted: run.status.inserted, batches: run.status.batches, startedAt: run.status.startedAt } : null,
        lastSyncAt: info.meta.lastSyncAt || null,
        lastError: info.meta.lastError || '',
        selfName: info.meta.selfName || '',
        conversations: info.counts.conversations,
        messages: info.counts.messages
    };
}

function enable(user, tenantId) {
    const owners = readRegistry().filter(item => item.username !== user.username);
    const owner = { tenantId, username: user.username, enabled: true, enabledAt: new Date().toISOString() };
    owners.push(owner);
    writeRegistry(owners);
    syncOwner(owner, 'manual').catch(() => {});
    ensurePolling();
    return owner;
}

function disable(user) {
    writeRegistry(readRegistry().map(item => item.username === user.username ? { ...item, enabled: false } : item));
}

async function removeData(user) {
    const owner = findOwner(user.username);
    if (!owner) return false;
    const run = runs.get(ownerKey(owner.tenantId, owner.username));
    if (run && run.promise) await run.promise.catch(() => {});
    await inOwnerDataset(owner, () => repo.dropCurrentDatasetFile());
    runs.delete(ownerKey(owner.tenantId, owner.username));
    writeRegistry(readRegistry().filter(item => item.username !== user.username));
    return true;
}

function syncNow(user) {
    const owner = findOwner(user.username);
    if (!owner || !owner.enabled) throw Object.assign(new Error('尚未开启微信同步'), { status: 400 });
    syncOwner(owner, 'manual').catch(() => {});
}

// 调用方须在 dataset 上下文外：返回当前用户的私有库路径（未开启时为 null）
function datasetPathFor(user) {
    const owner = findOwner(user && user.username);
    return owner ? { tenantId: owner.tenantId, filePath: repo.personalDatasetPath(owner.tenantId, owner.username) } : null;
}

function pollOnce() {
    if (!vaultAvailable()) return;
    const mtime = vaultMtime();
    for (const owner of readRegistry()) {
        if (!owner.enabled) continue;
        const state = runs.get(ownerKey(owner.tenantId, owner.username));
        const analyticsDue = state && state.status.pendingAnalytics > 0 && Date.now() - state.status.analyticsAt >= ANALYTICS_REFRESH_MS;
        if (state && (state.promise || ((state.status.lastVaultMtime || 0) >= mtime && !analyticsDue))) continue;
        syncOwner(owner, 'auto').catch(() => {});
    }
}

function ensurePolling() {
    if (pollTimer || process.env.WECHAT_CHAT_SYNC_DISABLED === '1') return;
    pollTimer = setInterval(pollOnce, POLL_MS);
    pollTimer.unref();
}

function start() {
    if (readRegistry().some(item => item.enabled)) {
        ensurePolling();
        setTimeout(pollOnce, 5000).unref();
    }
}

module.exports = { datasetPathFor, disable, enable, getStatus, removeData, start, syncNow, vaultAvailable };
