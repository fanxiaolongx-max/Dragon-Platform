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
const MEDIA_SCRIPT = path.join(__dirname, '../agent-skills/wechat-vault/scripts/wv_chat_media.py');
const MEDIA_CACHE_DIR = process.env.WECHAT_MEDIA_CACHE_DIR || '/Volumes/512G/wechat-local-vault/media-cache';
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
            if (/SQLITE_BUSY/.test(error.message || '')) {
                // 库暂时被占用：不记为失败、不推进 mtime 基线，下一个轮询周期（≤20s）自动重试
                console.warn(`[wechat-chat-sync] ${reason}: 数据库忙，稍后自动重试`);
                return;
            }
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

// 发送微信消息后，realtime_sync.py 有约 1.5s 防抖；在 1.8s / 4s / 7s 自动补拉增量，让发出消息尽快入库显示
const postSendTimers = new Map();
function syncAfterSend(user) {
    const owner = findOwner(user && user.username);
    if (!owner || !owner.enabled || !vaultAvailable()) return;
    const key = ownerKey(owner.tenantId, owner.username);
    const existing = postSendTimers.get(key) || [];
    existing.forEach(timer => clearTimeout(timer));
    const timers = [1800, 4000, 7000].map(delay => {
        const timer = setTimeout(() => {
            syncOwner(owner, 'post-send').catch(() => {});
        }, delay);
        timer.unref();
        return timer;
    });
    postSendTimers.set(key, timers);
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

// ---------- 媒体（图片/视频/文件/语音）按需解析 ----------
// 结果按消息缓存：本机有的缓存 30 分钟；本机没有的只缓存 2 分钟（用户可能刚在微信里点开下载）
const mediaCache = new Map();
const MEDIA_CACHE_LIMIT = 5000;

function mediaRoots() {
    const roots = [MEDIA_CACHE_DIR];
    try {
        const config = JSON.parse(fs.readFileSync(VAULT_CONFIG, 'utf8'));
        if (config.db_base_path) roots.push(path.join(path.dirname(config.db_base_path), 'msg'));
    } catch (_error) {}
    return roots.map(root => path.resolve(root));
}

function isAllowedMediaPath(filePath) {
    if (!filePath || typeof filePath !== 'string' || !path.isAbsolute(filePath)) return false;
    const resolved = path.resolve(filePath);
    return mediaRoots().some(root => resolved.startsWith(root + path.sep));
}

function runMediaScript(keys) {
    return new Promise((resolve, reject) => {
        const child = spawn(PYTHON, ['-I', MEDIA_SCRIPT], {
            env: { ...process.env, YICHEN_WECHAT_DIR: YICHEN_DIR, PYTHONDONTWRITEBYTECODE: '1' },
            stdio: ['pipe', 'pipe', 'pipe']
        });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => child.kill('SIGKILL'), 90000);
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => { stdout += chunk; });
        child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
        child.on('error', error => { clearTimeout(timer); reject(error); });
        child.on('close', code => {
            clearTimeout(timer);
            if (code !== 0) return reject(new Error(`解析微信媒体失败：${stderr.trim().split('\n').slice(-1)[0] || `退出码 ${code}`}`));
            try { resolve(JSON.parse(stdout || '{}')); } catch (error) { reject(error); }
        });
        child.stdin.end(JSON.stringify({ keys, decode_limit: 40 }));
    });
}

// stableKeys：私有库里的 stable_key（wechat:<db>/<table>:<local_id>），调用方已确认属于当前账号
async function resolveMedia(stableKeys) {
    const now = Date.now();
    const result = {};
    const pending = [];
    for (const stableKey of stableKeys) {
        const hit = mediaCache.get(stableKey);
        if (hit && hit.expires > now) result[stableKey] = hit.info;
        else pending.push(stableKey);
    }
    for (let index = 0; index < pending.length; index += 40) {
        const chunk = pending.slice(index, index + 40);
        const raw = await runMediaScript(chunk.map(key => key.replace(/^wechat:/, '')));
        for (const stableKey of chunk) {
            const info = raw[stableKey.replace(/^wechat:/, '')] || { error: '没有结果' };
            const usable = Boolean(info.view || info.file || info.voice || info.url);
            mediaCache.set(stableKey, { info, expires: now + (usable ? 30 * 60000 : 2 * 60000) });
            result[stableKey] = info;
        }
    }
    while (mediaCache.size > MEDIA_CACHE_LIMIT) mediaCache.delete(mediaCache.keys().next().value);
    return result;
}

// 给前端的版本：不暴露本机绝对路径，只告诉它有哪些部分可取
function publicMedia(info) {
    if (!info) return null;
    const kind = { 图片: 'image', 视频: 'video', 文件: 'file', 语音: 'voice', 链接: 'link' }[info.kind] || null;
    return {
        kind,
        local: Boolean(info.local),
        quality: info.quality || '',
        name: info.name || '',
        url: /^https?:\/\//i.test(info.url || '') ? info.url : '',
        size: info.size || null,
        sizeText: info.size_h || '',
        thumbOnly: info.quality === '仅缩略图',
        hasView: Boolean(info.view && isAllowedMediaPath(info.view)),
        hasFile: Boolean(info.file && isAllowedMediaPath(info.file)),
        hasVoice: Boolean(info.voice && isAllowedMediaPath(info.voice)),
        error: info.error ? '暂时无法读取' : ''
    };
}

async function mediaFile(stableKey, part) {
    const info = (await resolveMedia([stableKey]))[stableKey] || {};
    const filePath = part === 'file' ? info.file : part === 'voice' ? info.voice : info.view;
    if (!isAllowedMediaPath(filePath)) return null;
    return { path: path.resolve(filePath), name: info.name || path.basename(filePath) };
}

// ---------- 头像：直接读 wechat-realtime 解密好的 head_image.db（JPEG，平均约 5KB）----------
const avatarCache = new Map(); // username -> { data: Buffer|null, expires }
const AVATAR_CACHE_LIMIT = 1500;

function readAvatar(username) {
    const dbFile = path.join(decryptedDir(), 'head_image', 'head_image.db');
    if (!decryptedDir() || !fs.existsSync(dbFile)) return Promise.resolve(null);
    const sqlite3 = require('sqlite3');
    return new Promise(resolve => {
        const db = new sqlite3.Database(dbFile, sqlite3.OPEN_READONLY, openError => {
            if (openError) return resolve(null);
            db.configure('busyTimeout', 3000);
            db.get('SELECT image_buffer FROM head_image WHERE username=?', [username], (error, row) => {
                db.close(() => {});
                resolve(!error && row && row.image_buffer && row.image_buffer.length ? Buffer.from(row.image_buffer) : null);
            });
        });
    });
}

async function avatar(username) {
    if (!/^[A-Za-z0-9_@.-]{1,80}$/.test(String(username || ''))) return null;
    const hit = avatarCache.get(username);
    if (hit && hit.expires > Date.now()) return hit.data;
    const data = await readAvatar(username);
    avatarCache.set(username, { data, expires: Date.now() + (data ? 6 * 3600000 : 30 * 60000) });
    while (avatarCache.size > AVATAR_CACHE_LIMIT) avatarCache.delete(avatarCache.keys().next().value);
    return data;
}

module.exports = { avatar, datasetPathFor, disable, enable, getStatus, mediaFile, publicMedia, removeData, resolveMedia, start, syncAfterSend, syncNow, vaultAvailable };
