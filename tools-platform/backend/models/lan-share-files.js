// 内网直连共享的文件按需传输：文件只留在原电脑上，别人打开图片 / 视频 / 文件时才经节点通道拉取，
// 拉到的内容缓存在本机（platform/lan-file-cache/<共享>/），共享停止后清掉。
//
// - 源节点：GET /api/lan-peer/:shareId/file?path=  只给登记在这个共享里的文件（本机文件或本机已缓存的副本），支持 Range
// - 本机：openRemote(entry) 依次向「文件所在节点 → 主持 → 其他在线成员」请求，边收边写缓存，同时把字节流转给浏览器（浏览器据 Content-Length 显示进度）
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { get } = require('./control-db');
const tenantContext = require('./tenant-context');

const lan = () => require('./lan-share');
const guard = () => require('./agent-path-guard');

const CONNECT_TIMEOUT_MS = Math.max(1000, Number(process.env.LAN_FILE_CONNECT_TIMEOUT_MS) || 8000);
const IDLE_TIMEOUT_MS = Math.max(2000, Number(process.env.LAN_FILE_IDLE_TIMEOUT_MS) || 30000);
/** 不用点击就自动拉取的大小上限（图片、短视频）；更大的文件由用户点「获取」 */
const AUTO_FETCH_BYTES = Math.max(0, Number(process.env.LAN_FILE_AUTO_BYTES) || 20 * 1024 * 1024);

const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

function cacheBase() {
    return path.join(tenantContext.BASE_DATA_DIR, 'platform', 'lan-file-cache');
}
function cachePathOf(shareId, filePath) {
    const digest = crypto.createHash('sha256').update(String(filePath)).digest('hex').slice(0, 24);
    return path.join(cacheBase(), String(shareId).replace(/[^\w-]/g, '_'), digest, path.basename(String(filePath)) || 'file');
}
async function cachedFile(shareId, filePath) {
    const target = cachePathOf(shareId, filePath);
    const stat = await fsp.stat(target).catch(() => null);
    return stat?.isFile() ? { path: target, size: stat.size } : null;
}
async function clearShare(shareId) {
    await fsp.rm(path.join(cacheBase(), String(shareId).replace(/[^\w-]/g, '_')), { recursive: true, force: true }).catch(() => {});
}

// ── 源节点：把登记过的文件给别的节点 ──
async function serveToPeer(shareId, req, res) {
    await lan().authPeer(shareId, req);
    const filePath = String(req.query.path || '');
    if (!filePath || filePath.length > 4096) throw fail(400, 'LAN_FILE_BAD_PATH', '文件路径无效');
    const entry = await get('SELECT * FROM shared_conversation_files WHERE share_id = ? AND path = ?', [shareId, filePath]);
    if (!entry) throw fail(404, 'LAN_FILE_NOT_SHARED', '这个文件没有登记在共享里');
    let source = '';
    if (!entry.origin_peer) {
        const real = await fsp.realpath(filePath).catch(() => '');
        if (!real) throw fail(404, 'LAN_FILE_GONE', '文件已被删除或移动');
        try { guard().assertNotSecretFile(real); } catch (_error) { throw fail(403, 'LAN_FILE_FORBIDDEN', '不能传输这个文件'); }
        source = real;
    } else {
        const cached = await cachedFile(shareId, filePath);
        if (!cached) throw fail(404, 'LAN_FILE_NOT_HERE', '本机没有这个文件');
        source = cached.path;
    }
    const stat = await fsp.stat(source).catch(() => null);
    if (!stat?.isFile()) throw fail(404, 'LAN_FILE_GONE', '文件已被删除或移动');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Lan-File-Size', String(stat.size));
    await new Promise((resolve, reject) => res.sendFile(source, { dotfiles: 'allow', acceptRanges: true, cacheControl: false }, error => (error && !res.headersSent ? reject(error) : resolve())));
}

// ── 本机：按需拉取 ──
const transfers = new Map(); // `${shareId}\0${path}` → { promise, received, total }

async function candidates(shareId, originPeer) {
    const self = await lan()._selfPeerId();
    const info = await lan().getLan(shareId);
    if (!info || info.status !== 'active') throw fail(410, 'LAN_FILE_SHARE_CLOSED', '共享已停止，无法再获取文件');
    const members = await lan().listMembers(shareId);
    const urls = [];
    const push = url => { if (url && /^http:\/\/[\w.-]+(?::\d+)?$/.test(url) && !urls.includes(url)) urls.push(url); };
    const origin = members.find(row => row.peer_id === originPeer && row.status === 'active');
    if (origin && origin.peer_id !== self) push(origin.url);
    if (info.host_peer_id !== self) push(info.host_url);
    for (const row of members) if (row.peer_id !== self && row.status === 'active') push(row.url);
    return { info, urls, originOnline: Boolean(origin) };
}

async function connect(entry) {
    const { info, urls } = await candidates(entry.share_id, entry.origin_peer);
    const self = await lan()._selfPeerId();
    let lastError = null;
    for (const url of urls) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), CONNECT_TIMEOUT_MS);
        try {
            const response = await fetch(`${url}/api/lan-peer/${encodeURIComponent(entry.share_id)}/file?path=${encodeURIComponent(entry.path)}`, {
                headers: { 'x-lan-peer': self, 'x-lan-key': info.self_key, 'x-lan-token': info.token },
                signal: controller.signal
            });
            clearTimeout(timer);
            if (response.ok && response.body) return { response, controller };
            lastError = fail(response.status === 404 ? 404 : 502, 'LAN_FILE_UNAVAILABLE', (await response.json().catch(() => ({}))).error || `HTTP ${response.status}`);
        } catch (error) {
            clearTimeout(timer);
            lastError = error;
        }
    }
    if (!urls.length || lastError?.name === 'AbortError' || !lastError?.statusCode) {
        throw fail(503, 'LAN_FILE_OFFLINE', '文件所在的电脑当前不在线（需要对方打开 Dragon Claw 桌面版且在同一内网）');
    }
    throw fail(404, 'LAN_FILE_GONE', '对方电脑上的文件已被删除或移动');
}

/**
 * 拉取到缓存；onChunk 收到每段数据（转给浏览器），onHeaders 在开始时给出总大小。
 * 同一文件同时只拉一次：后来的请求等它完成后直接读缓存。
 */
async function fetchToCache(entry, { onHeaders, onChunk, signal } = {}) {
    const key = `${entry.share_id}\0${entry.path}`;
    // 浏览器那头都取消了（没有人还在等）：停止向对方拉取，不在后台白传
    const watch = state => {
        state.waiters += 1;
        signal?.addEventListener('abort', () => {
            state.waiters -= 1;
            if (state.waiters <= 0) { state.cancelled = true; state.controller?.abort(); }
        }, { once: true });
    };
    const running = transfers.get(key);
    if (running) { watch(running); await running.promise; return cachedFile(entry.share_id, entry.path); }
    const target = cachePathOf(entry.share_id, entry.path);
    const state = { received: 0, total: Number(entry.size) || 0, waiters: 0, cancelled: false, controller: null };
    watch(state);
    state.promise = (async () => {
        const { response, controller } = await connect(entry);
        state.controller = controller;
        if (state.cancelled) controller.abort();
        const total = Number(response.headers.get('content-length')) || Number(response.headers.get('x-lan-file-size')) || state.total;
        state.total = total;
        onHeaders?.(total);
        await fsp.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
        const partial = `${target}.part-${process.pid}-${Date.now()}`;
        const out = fs.createWriteStream(partial, { mode: 0o600 });
        let idle = null;
        const kick = () => { clearTimeout(idle); idle = setTimeout(() => controller.abort(), IDLE_TIMEOUT_MS); };
        try {
            kick();
            for await (const chunk of response.body) {
                kick();
                const buffer = Buffer.from(chunk);
                state.received += buffer.length;
                if (!out.write(buffer)) await new Promise(resolve => out.once('drain', resolve));
                try { onChunk?.(buffer); } catch (_error) { /* 浏览器断开不影响缓存 */ }
            }
            clearTimeout(idle);
            await new Promise((resolve, reject) => out.end(error => (error ? reject(error) : resolve())));
            if (total && state.received !== total) throw fail(502, 'LAN_FILE_INCOMPLETE', '文件传输中断，请重试');
            await fsp.rename(partial, target);
        } catch (error) {
            clearTimeout(idle);
            out.destroy();
            await fsp.rm(partial, { force: true }).catch(() => {});
            if (state.cancelled) throw fail(499, 'LAN_FILE_CANCELLED', '已取消传输');
            if (error.name === 'AbortError') throw fail(504, 'LAN_FILE_STALLED', '文件传输超时，请重试');
            throw error;
        }
    })();
    transfers.set(key, state);
    try {
        await state.promise;
    } finally {
        transfers.delete(key);
    }
    return cachedFile(entry.share_id, entry.path);
}

function progressOf(shareId, filePath) {
    const state = transfers.get(`${shareId}\0${filePath}`);
    return state ? { received: state.received, total: state.total } : null;
}

let wired = false;
function wire() {
    if (wired) return;
    wired = true;
    require('./shared-conversations').shareEvents.on('revoked', ({ shareId, username }) => { if (!username) clearShare(shareId); });
}

module.exports = { AUTO_FETCH_BYTES, cachePathOf, cachedFile, clearShare, serveToPeer, fetchToCache, progressOf, wire };
