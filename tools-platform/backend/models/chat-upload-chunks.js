// 首页对话附件的分块上传：网页侧把文件（仅压缩后更小时 gzip）编码成 base64，切成小包逐个传来，
// 这里按 uploadId 攒齐、校验 sha256、还原成原始 buffer，交给 agent-artifacts 落盘。
// 为的是适配网关/代理对单个请求体大小的限制，并在单次上传失败时优雅回退。
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { getTenantId } = require('./tenant-context');

const MAX_TOTAL_BYTES = 20 * 1024 * 1024;   // 与 UPLOAD_LIMITS.fileBytes 一致
const MAX_CHUNK_CHARS = 500 * 1000;         // 单包 base64 字符上限，留足余量给 <500KB 的请求体
const MAX_CHUNKS = 2400;                    // 支持 20MB 不可压缩文件按 12KB~60KB 小块分片上传
const MAX_SESSIONS_PER_OWNER = 5;
const TTL = 10 * 60 * 1000;

const sessions = new Map();

function fail(message, status = 400, code = 'AGENT_CHUNK_UPLOAD_INVALID') {
    throw Object.assign(new Error(message), { status, statusCode: status, code });
}

function cleanup() {
    const now = Date.now();
    for (const [id, session] of sessions) {
        if (session.expiresAt < now) sessions.delete(id);
    }
}
setInterval(cleanup, 60000).unref();

function sessionKey(owner) { return `${getTenantId()}::${owner}`; }

// index === 0 带着元信息开始一个会话；后续包只带 index 和 data。返回是否已全部收齐。
function receive(body, owner) {
    cleanup();
    const { uploadId, index, total, data } = body || {};
    if (typeof uploadId !== 'string' || !/^[a-f0-9]{32}$/.test(uploadId)) fail('上传标识无效');
    if (!Number.isInteger(index) || index < 0 || index >= MAX_CHUNKS) fail('分块序号无效');
    if (typeof data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length > MAX_CHUNK_CHARS) fail('分块编码无效或过大', 413);

    let session = sessions.get(uploadId);
    if (index === 0 && !session) {
        if (!Number.isInteger(total) || total <= 0 || total > MAX_CHUNKS) fail('分块总数无效');
        const name = String(body.name || 'file').slice(0, 200);
        const gzip = body.gzip === true;
        const sha256 = String(body.sha256 || '');
        if (!/^[a-f0-9]{64}$/.test(sha256)) fail('缺少文件校验值');
        const key = sessionKey(owner);
        if ([...sessions.values()].filter(s => s.key === key).length >= MAX_SESSIONS_PER_OWNER) fail('未完成的上传过多，请稍后再试', 429);
        session = { key, owner, tenant: getTenantId(), name, gzip, sha256, total, chunks: new Array(total), bytes: 0, expiresAt: Date.now() + TTL };
        sessions.set(uploadId, session);
    }
    if (!session || session.tenant !== getTenantId() || session.owner !== owner) fail('上传会话不存在或已过期，请重新上传', 404, 'AGENT_CHUNK_UPLOAD_EXPIRED');
    if (index >= session.total) fail('分块序号超出范围');

    const buffer = Buffer.from(data, 'base64');
    if (session.chunks[index] === undefined) {
        session.bytes += buffer.length;
        if (session.bytes > MAX_TOTAL_BYTES * 1.4) { sessions.delete(uploadId); fail('文件超过 20MB', 413, 'AGENT_UPLOAD_TOO_LARGE'); }
        session.chunks[index] = buffer;
    }
    session.expiresAt = Date.now() + TTL;
    const received = session.chunks.filter(Boolean).length;
    return { uploadId, received, total: session.total, done: received === session.total };
}

// 收齐后：拼接 → 校验 sha256 → 需要时 gunzip → 返回 { originalname, buffer } 交给 saveUpload。
function assemble(uploadId, owner) {
    const session = sessions.get(uploadId);
    if (!session || session.tenant !== getTenantId() || session.owner !== owner) fail('上传会话不存在或已过期，请重新上传', 404, 'AGENT_CHUNK_UPLOAD_EXPIRED');
    if (session.chunks.filter(Boolean).length !== session.total) fail('分块尚未全部收到', 409, 'AGENT_CHUNK_UPLOAD_INCOMPLETE');
    const encoded = Buffer.concat(session.chunks);
    if (crypto.createHash('sha256').update(encoded).digest('hex') !== session.sha256) { sessions.delete(uploadId); fail('文件校验失败，请重新上传', 400, 'AGENT_CHUNK_UPLOAD_CORRUPT'); }
    let buffer;
    try { buffer = session.gzip ? zlib.gunzipSync(encoded) : encoded; }
    catch (_) { sessions.delete(uploadId); fail('文件解压失败，请重新上传', 400, 'AGENT_CHUNK_UPLOAD_CORRUPT'); }
    if (buffer.length > MAX_TOTAL_BYTES) { sessions.delete(uploadId); fail('文件超过 20MB', 413, 'AGENT_UPLOAD_TOO_LARGE'); }
    sessions.delete(uploadId);
    return { originalname: session.name, buffer };
}

module.exports = { receive, assemble, MAX_CHUNK_CHARS, MAX_CHUNKS, MAX_TOTAL_BYTES, _sessions: sessions };
