'use strict';
// 设备钥匙（控制库 device_keys）：让没有浏览器、不能保存账号密码的硬件设备以某个账号的身份对话。
// - 明文钥匙只在创建时返回一次，库里只存 SHA-256 摘要和用于辨认的前缀。
// - 设备使用钥匙时按账号当前的角色与团队鉴权：账号被删除或降级后立即生效。
// - 每把钥匙记住它的对话段落（chat_session_id），设备的多轮对话接着同一段；设备可请求开新对话。
const crypto = require('crypto');
const { run, get, all } = require('./control-db');
const { DEFAULT_TENANT_ID } = require('./tenant-context');
const usersRepo = require('./auth-users-repository');
const web = require('./device-web');

const KEY_PREFIX = 'dck_';
const MAX_KEYS_PER_USER = 20;
const NAME_MAX = 40;
let initPromise = null;

function serviceError(code, message, statusCode = 400) {
    return Object.assign(new Error(message), { code, statusCode });
}

async function ensureReady() {
    if (!initPromise) {
        initPromise = (async () => {
            await usersRepo.ensureReady();
            await run(`
                CREATE TABLE IF NOT EXISTS device_keys (
                    id TEXT PRIMARY KEY,
                    username TEXT NOT NULL,
                    name TEXT NOT NULL,
                    key_hash TEXT NOT NULL UNIQUE,
                    key_hint TEXT NOT NULL,
                    chat_session_id TEXT,
                    created_at INTEGER NOT NULL,
                    last_used_at INTEGER,
                    revoked_at INTEGER
                )
            `);
            await run('CREATE INDEX IF NOT EXISTS idx_device_keys_username ON device_keys(username)');
            // 上一轮语音对话完成的时间：间隔太久时自动开新对话。
            const columns = await all('PRAGMA table_info(device_keys)');
            if (!columns.some(column => column.name === 'chat_turn_at')) {
                await run('ALTER TABLE device_keys ADD COLUMN chat_turn_at INTEGER');
            }
            // 设备上选的朗读音色（Fish Audio 官方音色 ID）；空 = 默认。
            if (!columns.some(column => column.name === 'voice_id')) {
                await run('ALTER TABLE device_keys ADD COLUMN voice_id TEXT');
            }
            // 停用（设备丢了先停掉，找回来可以恢复）；作废 revoked_at 不可恢复。
            if (!columns.some(column => column.name === 'disabled_at')) {
                await run('ALTER TABLE device_keys ADD COLUMN disabled_at INTEGER');
            }
            // 设备看过的最后一条提醒（device-alerts.js）。
            if (!columns.some(column => column.name === 'alert_seen_id')) {
                await run('ALTER TABLE device_keys ADD COLUMN alert_seen_id INTEGER NOT NULL DEFAULT 0');
            }
            // 设备类型：'glasses' = 智能眼镜，空 = 手持语音设备；决定对话标题前的图标。加这一列之前创建的按名字认一次。
            if (!columns.some(column => column.name === 'kind')) {
                await run("ALTER TABLE device_keys ADD COLUMN kind TEXT NOT NULL DEFAULT ''");
                await run("UPDATE device_keys SET kind = 'glasses' WHERE name LIKE '%眼镜%' OR name LIKE '%RayNeo%' OR name LIKE '%雷鸟%'");
            }
        })().catch(error => {
            initPromise = null;
            throw error;
        });
    }
    return initPromise;
}

function hashKey(key) {
    return crypto.createHash('sha256').update(String(key || ''), 'utf8').digest('hex');
}

function cleanName(name) {
    const value = String(name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NAME_MAX);
    return value || 'AI Passport';
}

function publicKey(row) {
    return {
        id: row.id,
        name: row.name,
        kind: row.kind || '',
        hint: row.key_hint,
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at || null,
        voiceId: row.voice_id || '',
        revoked: Boolean(row.revoked_at),
        disabled: Boolean(row.disabled_at)
    };
}

/** 为账号创建钥匙；返回 { key（明文，只此一次）, device }。key 由配对算出时传入（device-pairing.js），否则随机生成。 */
async function createKey({ username, name, kind = '', key = KEY_PREFIX + crypto.randomBytes(24).toString('base64url') }) {
    await ensureReady();
    const user = await usersRepo.getUser(String(username || ''));
    if (!user) throw serviceError('DEVICE_KEY_USER', '账号不存在', 404);
    const active = await get('SELECT COUNT(*) AS count FROM device_keys WHERE username = ? AND revoked_at IS NULL', [user.username]);
    if (active.count >= MAX_KEYS_PER_USER) throw serviceError('DEVICE_KEY_LIMIT', `每个账号最多 ${MAX_KEYS_PER_USER} 把有效的设备钥匙`, 409);
    const defaultVoiceId = await require('./device-favorite-voices').shared.getSelectedVoice(user.username).catch(() => '');
    const row = {
        id: crypto.randomUUID(),
        username: user.username,
        name: cleanName(name),
        kind: kind === 'glasses' ? 'glasses' : '',
        key_hash: hashKey(key),
        key_hint: `${key.slice(0, 8)}…${key.slice(-4)}`,
        voice_id: defaultVoiceId || null,
        created_at: Date.now()
    };
    await run('INSERT INTO device_keys (id, username, name, kind, key_hash, key_hint, voice_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [row.id, row.username, row.name, row.kind, row.key_hash, row.key_hint, row.voice_id, row.created_at]);
    return { key, device: publicKey(row) };
}

async function listKeys(username) {
    await ensureReady();
    const rows = await all('SELECT * FROM device_keys WHERE username = ? ORDER BY created_at DESC', [String(username || '')]);
    return rows.map(publicKey);
}

/** 只能作废自己的钥匙；返回是否有变化。 */
async function revokeKey({ id, username }) {
    await ensureReady();
    const result = await run('UPDATE device_keys SET revoked_at = ? WHERE id = ? AND username = ? AND revoked_at IS NULL', [Date.now(), String(id || ''), String(username || '')]);
    return result.changes > 0;
}

/** 停用或恢复自己的钥匙；停用期间和作废一样不能用。没有这把有效的钥匙返回 false。 */
async function setDisabled({ id, username, disabled }) {
    await ensureReady();
    const result = await run('UPDATE device_keys SET disabled_at = ? WHERE id = ? AND username = ? AND revoked_at IS NULL', [disabled ? Date.now() : null, String(id || ''), String(username || '')]);
    return result.changes > 0;
}

/**
 * 用明文钥匙换出设备身份：{ device, user }，user 与登录会话的 req.user 同形。
 * 钥匙格式不对、已作废、已停用或账号不存在都返回 null（不区分原因，避免探测）。
 * 也接受网页版卡片的通行证（device-web.js），身份是这张卡片的网页版。
 */
async function authenticate(key) {
    const value = String(key || ''), pass = web.read(value);
    if (!pass && (!value.startsWith(KEY_PREFIX) || value.length < 20 || value.length > 100)) return null;
    await ensureReady();
    const row = await get(`SELECT * FROM device_keys WHERE ${pass ? 'id' : 'key_hash'} = ? AND revoked_at IS NULL AND disabled_at IS NULL`, [pass ? pass.id : hashKey(value)]);
    if (!row || (pass && !pass.genuine(row.key_hash))) return null;
    const account = await usersRepo.getUser(row.username);
    if (!account) return null;
    const tenantId = account.tenantId || DEFAULT_TENANT_ID;
    const now = Date.now();
    if (!row.last_used_at || now - row.last_used_at > 60 * 1000) {
        await run('UPDATE device_keys SET last_used_at = ? WHERE id = ?', [now, row.id]).catch(() => {});
    }
    const effectiveVoiceId = row.voice_id || (await require('./device-favorite-voices').shared.getSelectedVoice(account.username).catch(() => '')) || '';
    const device = { ...publicKey(row), chatSessionId: row.chat_session_id || '', chatTurnAt: row.chat_turn_at || null, voiceId: effectiveVoiceId, alertSeen: row.alert_seen_id || 0 };
    return {
        device: pass ? web.asWeb(device) : device,
        user: {
            username: account.username,
            role: account.role,
            tenantId,
            homeTenantId: tenantId,
            isSuper: Boolean(account.isSuper)
        }
    };
}

/** 所有有效钥匙的摘要，供设备找服务器时核对身份（device-hello.js）。 */
async function activeKeyHashes() {
    await ensureReady();
    return (await all('SELECT key_hash FROM device_keys WHERE revoked_at IS NULL AND disabled_at IS NULL')).map(row => row.key_hash);
}

/** 给网页版卡片发通行证：按钥匙摘要，或按编号和账号。没有这把有效的钥匙返回 null。 */
async function openWeb({ keyHash = '', id = '', username = '' }) {
    await ensureReady();
    const row = await get(`SELECT id, name, key_hash FROM device_keys WHERE ${keyHash ? 'key_hash = ?' : 'id = ? AND username = ?'} AND kind <> 'glasses' AND revoked_at IS NULL AND disabled_at IS NULL`, keyHash ? [keyHash] : [id, username]);
    return row ? { ...web.issue({ id: row.id, keyHash: row.key_hash }), name: row.name } : null;
}

/** 记录设备当前对话与这一轮完成的时间（每轮成功回答后调用）。 */
async function setChatSession(id, sessionId, at = Date.now()) {
    if (web.isWeb(id)) return void Object.assign(web.stateOf(id), { chatSessionId: sessionId ? String(sessionId) : '', chatTurnAt: at });
    await ensureReady();
    await run('UPDATE device_keys SET chat_session_id = ?, chat_turn_at = ? WHERE id = ?', [sessionId ? String(sessionId) : null, at, String(id || '')]);
}

async function setVoice(id, voiceId) {
    await ensureReady();
    await run('UPDATE device_keys SET voice_id = ? WHERE id = ?', [voiceId ? String(voiceId) : null, web.cardOf(String(id || ''))]);
}

/** 四端统一音色：同步更新该账号名下所有有效硬件设备（眼镜 / AI Passport）的朗读音色。 */
async function setVoiceForUser(username, voiceId) {
    await ensureReady();
    await run('UPDATE device_keys SET voice_id = ? WHERE username = ? AND revoked_at IS NULL', [voiceId ? String(voiceId) : null, String(username || '')]);
}

/** 设备报告看过的提醒，只会往后走。 */
async function setAlertSeen(id, seen) {
    if (web.isWeb(id)) return void (web.stateOf(id).alertSeen = Math.max(web.stateOf(id).alertSeen || 0, seen));
    await ensureReady();
    await run('UPDATE device_keys SET alert_seen_id = ? WHERE id = ? AND alert_seen_id < ?', [seen, String(id || ''), seen]);
}

module.exports = { KEY_PREFIX, MAX_KEYS_PER_USER, activeKeyHashes, authenticate, createKey, ensureReady, hashKey, listKeys, openWeb, revokeKey, setAlertSeen, setChatSession, setDisabled, setVoice, setVoiceForUser };
