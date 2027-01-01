const crypto = require('node:crypto');
const db = require('./app-db');
const { getTenantId } = require('./tenant-context');

const TRIAL_LIMITS = {
    maxEntries: 6,
    maxUploadsPerDay: 5,
    uploadCooldownMs: 10 * 1000,
    maxAiPerDay: 3,
    aiCooldownMs: 20 * 1000,
    ipMultiplier: 3,
    maxPendingPerDevice: 3,
    maxPendingTotal: 50
};
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const FIVE_HOUR_MS = 5 * 60 * 60 * 1000;
const WEEKLY_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_QUOTA_DEFAULTS = {
    fiveHourTokens: 50_000,
    weeklyTokens: 250_000,
    imageFallbackTokens: 8_000
};
const TOKEN_QUOTA_BOUNDS = {
    fiveHourMin: 5_000,
    fiveHourMax: 2_000_000,
    weeklyMin: 20_000,
    weeklyMax: 10_000_000
};
const QUOTA_CONFIG_KEY = 'token_quota_config';
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

const ENTRIES_SCHEMA = `CREATE TABLE IF NOT EXISTS wardrobe_journal_entries (
    owner TEXT NOT NULL,
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    details TEXT NOT NULL,
    photo BLOB,
    rendered BLOB,
    PRIMARY KEY (owner, kind, id)
)`;

const ACCOUNTS_SCHEMA = `CREATE TABLE IF NOT EXISTS wardrobe_journal_accounts (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    note TEXT NOT NULL DEFAULT '',
    device_hash TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    reject_reason TEXT NOT NULL DEFAULT '',
    reviewed_by TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    reviewed_at INTEGER,
    last_login_at INTEGER
)`;

const SESSIONS_SCHEMA = `CREATE TABLE IF NOT EXISTS wardrobe_journal_sessions (
    token_hash TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    username TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
)`;

const TRIAL_USAGE_SCHEMA = `CREATE TABLE IF NOT EXISTS wardrobe_journal_trial_usage (
    scope_key TEXT NOT NULL,
    action TEXT NOT NULL,
    day TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    last_at INTEGER NOT NULL,
    PRIMARY KEY (scope_key, action, day)
)`;

const TOKEN_USAGE_SCHEMA = `CREATE TABLE IF NOT EXISTS wardrobe_journal_token_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner TEXT NOT NULL,
    action TEXT NOT NULL,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    estimated INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
)`;

const TOKEN_USAGE_INDEX = `CREATE INDEX IF NOT EXISTS idx_wj_token_usage_owner_time
    ON wardrobe_journal_token_usage (owner, created_at)`;

const SETTINGS_SCHEMA = `CREATE TABLE IF NOT EXISTS wardrobe_journal_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
)`;

const queues = new Map();
function serialized(task) {
    const key = getTenantId();
    const prev = queues.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(task);
    queues.set(key, next.finally(() => { if (queues.get(key) === next) queues.delete(key); }));
    return next;
}

async function ensureSchema() {
    await db.run(ENTRIES_SCHEMA);
    await db.run(ACCOUNTS_SCHEMA);
    await db.run(SESSIONS_SCHEMA);
    await db.run(TRIAL_USAGE_SCHEMA);
    await db.run(TOKEN_USAGE_SCHEMA);
    await db.run(TOKEN_USAGE_INDEX);
    await db.run(SETTINGS_SCHEMA);
}

const sha256 = value => crypto.createHash('sha256').update(String(value || '')).digest('hex');

function todayKey(now = Date.now()) {
    const d = new Date(now);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function normalizeUsername(raw) {
    const value = String(raw || '').trim();
    if (!/^[a-zA-Z0-9._\-\u4e00-\u9fa5]{2,32}$/.test(value)) return '';
    return value.replace(/[A-Z]/g, ch => ch.toLowerCase());
}

function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
    return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

function verifyPassword(password, stored) {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
    if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) return false;
    try {
        const salt = Buffer.from(parts[4], 'base64');
        const expected = Buffer.from(parts[5], 'base64');
        const actual = crypto.scryptSync(String(password), salt, expected.length, { N, r, p });
        return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    } catch {
        return false;
    }
}

function accountOwner(username) {
    return 'acct:' + normalizeUsername(username);
}

function trialOwner(deviceHash) {
    return 'device:' + String(deviceHash || '').slice(0, 24);
}

function publicAccount(row) {
    if (!row) return null;
    return {
        id: row.id,
        username: row.username,
        displayName: row.display_name || row.username,
        status: row.status,
        note: row.note || '',
        rejectReason: row.reject_reason || '',
        reviewedBy: row.reviewed_by || '',
        userAgent: row.user_agent || '',
        createdAt: Number(row.created_at) || 0,
        reviewedAt: row.reviewed_at ? Number(row.reviewed_at) : null,
        lastLoginAt: row.last_login_at ? Number(row.last_login_at) : null
    };
}

// ── 独立账号注册、审批与登录会话 ──

async function registerAccount({ username, password, displayName = '', note = '', deviceHash = '', userAgent = '' }) {
    const normalized = normalizeUsername(username);
    if (!normalized) throw Object.assign(new Error('用户名需为 2–32 位字母、数字、中文或 . _ - 字符。'), { status: 400, wardrobe: true });
    const rawPassword = String(password || '');
    if (rawPassword.length < 6 || rawPassword.length > 128) throw Object.assign(new Error('密码长度需在 6–128 位之间。'), { status: 400, wardrobe: true });
    const cleanName = String(displayName || '').trim().slice(0, 40);
    const cleanNote = String(note || '').trim().slice(0, 200);
    const cleanUa = String(userAgent || '').trim().slice(0, 240);

    return serialized(async () => {
        await ensureSchema();
        const now = Date.now();
        const existing = await db.get('SELECT * FROM wardrobe_journal_accounts WHERE username = ?', [normalized]);
        if (existing) {
            if (existing.status === 'approved') {
                throw Object.assign(new Error('该用户名已注册，请直接登录。'), { status: 409, code: 'USERNAME_TAKEN', wardrobe: true });
            }
            if (existing.status === 'pending') {
                throw Object.assign(new Error('该用户名正在等待管理员审批，请耐心等待。'), { status: 409, code: 'ACCOUNT_PENDING', wardrobe: true });
            }
        }

        const totalPendingRow = await db.get("SELECT COUNT(*) AS count FROM wardrobe_journal_accounts WHERE status = 'pending'");
        if (Number(totalPendingRow?.count || 0) >= TRIAL_LIMITS.maxPendingTotal) {
            throw Object.assign(new Error('当前待审批申请较多，请稍后再试。'), { status: 429, code: 'REGISTER_QUEUE_FULL', wardrobe: true });
        }
        if (deviceHash) {
            const devPendingRow = await db.get(
                "SELECT COUNT(*) AS count FROM wardrobe_journal_accounts WHERE device_hash = ? AND status = 'pending'",
                [deviceHash]
            );
            if (Number(devPendingRow?.count || 0) >= TRIAL_LIMITS.maxPendingPerDevice) {
                throw Object.assign(new Error('当前设备已有待审批的注册申请，请等待管理员处理。'), { status: 429, code: 'REGISTER_RATE_LIMIT', wardrobe: true });
            }
        }

        const passwordHash = hashPassword(rawPassword);
        if (existing && existing.status === 'rejected') {
            await db.run(
                `UPDATE wardrobe_journal_accounts
                 SET display_name = ?, password_hash = ?, status = 'pending', note = ?, device_hash = ?, user_agent = ?,
                     reject_reason = '', reviewed_by = '', reviewed_at = NULL, created_at = ?
                 WHERE id = ?`,
                [cleanName, passwordHash, cleanNote, deviceHash, cleanUa, now, existing.id]
            );
            const refreshed = await db.get('SELECT * FROM wardrobe_journal_accounts WHERE id = ?', [existing.id]);
            return publicAccount(refreshed);
        }

        const id = 'wj-' + crypto.randomBytes(12).toString('hex');
        await db.run(
            `INSERT INTO wardrobe_journal_accounts
             (id, username, display_name, password_hash, status, note, device_hash, user_agent, created_at)
             VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
            [id, normalized, cleanName, passwordHash, cleanNote, deviceHash, cleanUa, now]
        );
        const created = await db.get('SELECT * FROM wardrobe_journal_accounts WHERE id = ?', [id]);
        return publicAccount(created);
    });
}

async function authenticateAccount({ username, password }) {
    await ensureSchema();
    const normalized = normalizeUsername(username);
    if (!normalized || typeof password !== 'string' || !password) {
        throw Object.assign(new Error('请输入用户名和密码。'), { status: 400, wardrobe: true });
    }
    const row = await db.get('SELECT * FROM wardrobe_journal_accounts WHERE username = ?', [normalized]);
    if (!row || !verifyPassword(password, row.password_hash)) {
        throw Object.assign(new Error('用户名或密码错误。'), { status: 401, code: 'INVALID_CREDENTIALS', wardrobe: true });
    }
    if (row.status === 'pending') {
        throw Object.assign(new Error('该账号正在等待管理员审批，通过后即可登录。'), { status: 403, code: 'ACCOUNT_PENDING', wardrobe: true });
    }
    if (row.status === 'rejected') {
        const suffix = row.reject_reason ? `：${row.reject_reason}` : '。';
        throw Object.assign(new Error(`该账号注册申请未通过审批${suffix}`), { status: 403, code: 'ACCOUNT_REJECTED', wardrobe: true });
    }
    const now = Date.now();
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256(rawToken);
    const expiresAt = now + SESSION_TTL_MS;
    await db.run(
        'INSERT INTO wardrobe_journal_sessions (token_hash, account_id, username, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)',
        [tokenHash, row.id, row.username, now, expiresAt, now]
    );
    await db.run('UPDATE wardrobe_journal_accounts SET last_login_at = ? WHERE id = ?', [now, row.id]);
    await db.run('DELETE FROM wardrobe_journal_sessions WHERE expires_at < ?', [now]);
    return { token: rawToken, expiresAt, account: publicAccount({ ...row, last_login_at: now }) };
}

async function getSessionAccount(rawToken) {
    if (!/^[a-f0-9]{64}$/.test(String(rawToken || ''))) return null;
    await ensureSchema();
    const now = Date.now();
    const tokenHash = sha256(rawToken);
    const session = await db.get('SELECT * FROM wardrobe_journal_sessions WHERE token_hash = ?', [tokenHash]);
    if (!session) return null;
    if (Number(session.expires_at) < now) {
        await db.run('DELETE FROM wardrobe_journal_sessions WHERE token_hash = ?', [tokenHash]);
        return null;
    }
    const account = await db.get('SELECT * FROM wardrobe_journal_accounts WHERE id = ?', [session.account_id]);
    if (!account || account.status !== 'approved') {
        await db.run('DELETE FROM wardrobe_journal_sessions WHERE token_hash = ?', [tokenHash]);
        return null;
    }
    if (now - Number(session.last_seen_at || 0) > 60 * 60 * 1000) {
        await db.run('UPDATE wardrobe_journal_sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?', [now, now + SESSION_TTL_MS, tokenHash]);
    }
    return publicAccount(account);
}

async function deleteSession(rawToken) {
    if (!/^[a-f0-9]{64}$/.test(String(rawToken || ''))) return;
    await ensureSchema();
    await db.run('DELETE FROM wardrobe_journal_sessions WHERE token_hash = ?', [sha256(rawToken)]);
}

async function latestRegistrationForDevice(deviceHash) {
    if (!deviceHash) return null;
    await ensureSchema();
    const row = await db.get(
        'SELECT * FROM wardrobe_journal_accounts WHERE device_hash = ? ORDER BY created_at DESC LIMIT 1',
        [deviceHash]
    );
    return publicAccount(row);
}

async function listRegistrations({ status = 'pending', limit = 50 } = {}) {
    await ensureSchema();
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const where = ['pending', 'approved', 'rejected'].includes(status) ? 'WHERE status = ?' : '';
    const params = where ? [status, safeLimit] : [safeLimit];
    const rows = await db.all(`SELECT * FROM wardrobe_journal_accounts ${where} ORDER BY created_at DESC LIMIT ?`, params);
    const pendingRow = await db.get("SELECT COUNT(*) AS count FROM wardrobe_journal_accounts WHERE status = 'pending'");
    return {
        pendingCount: Number(pendingRow?.count || 0),
        items: rows.map(publicAccount)
    };
}

async function reviewRegistration(id, decision, { reviewer = '', reason = '' } = {}) {
    if (!['approve', 'reject'].includes(decision)) {
        throw Object.assign(new Error('无效的审批操作。'), { status: 400, wardrobe: true });
    }
    return serialized(async () => {
        await ensureSchema();
        const row = await db.get('SELECT * FROM wardrobe_journal_accounts WHERE id = ?', [String(id || '')]);
        if (!row) throw Object.assign(new Error('未找到该注册申请。'), { status: 404, code: 'REGISTRATION_NOT_FOUND', wardrobe: true });
        if (row.status !== 'pending') {
            throw Object.assign(new Error(row.status === 'approved' ? '该申请已同意，无需重复处理。' : '该申请已拒绝，无需重复处理。'), { status: 409, code: 'REGISTRATION_ALREADY_REVIEWED', wardrobe: true });
        }
        const now = Date.now();
        const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
        const cleanReason = decision === 'reject' ? String(reason || '').trim().slice(0, 200) : '';
        await db.run(
            'UPDATE wardrobe_journal_accounts SET status = ?, reject_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?',
            [nextStatus, cleanReason, String(reviewer || ''), now, row.id]
        );
        if (decision === 'reject') {
            await db.run('DELETE FROM wardrobe_journal_sessions WHERE account_id = ?', [row.id]);
        } else if (row.device_hash) {
            // 如果注册者在试用期已有衣橱数据且新账号为空，审批通过时自动迁入其正式账号
            const fromOwner = trialOwner(row.device_hash);
            const toOwner = accountOwner(row.username);
            const existingDest = await db.get('SELECT COUNT(*) AS count FROM wardrobe_journal_entries WHERE owner = ?', [toOwner]);
            if (Number(existingDest?.count || 0) === 0) {
                await db.run('UPDATE wardrobe_journal_entries SET owner = ? WHERE owner = ?', [toOwner, fromOwner]);
            }
        }
        const updated = await db.get('SELECT * FROM wardrobe_journal_accounts WHERE id = ?', [row.id]);
        return publicAccount(updated);
    });
}

// ── 未注册试用限额与频率控制 ──

async function countCustomEntries(owner) {
    await ensureSchema();
    const row = await db.get(
        "SELECT COUNT(*) AS count FROM wardrobe_journal_entries WHERE owner = ? AND id NOT LIKE 'demo-%'",
        [owner]
    );
    return Number(row?.count || 0);
}

async function getTrialStatus(deviceHash, { now = Date.now(), limits = TRIAL_LIMITS } = {}) {
    await ensureSchema();
    const day = todayKey(now);
    const owner = trialOwner(deviceHash);
    const entriesUsed = await countCustomEntries(owner);
    const devKey = 'dev:' + deviceHash;
    const uploadRow = await db.get('SELECT count, last_at FROM wardrobe_journal_trial_usage WHERE scope_key = ? AND action = ? AND day = ?', [devKey, 'upload', day]);
    const aiRow = await db.get('SELECT count, last_at FROM wardrobe_journal_trial_usage WHERE scope_key = ? AND action = ? AND day = ?', [devKey, 'ai', day]);
    return {
        entries: { used: entriesUsed, limit: limits.maxEntries },
        uploadsToday: { used: Number(uploadRow?.count || 0), limit: limits.maxUploadsPerDay, cooldownSec: Math.ceil(limits.uploadCooldownMs / 1000) },
        aiToday: { used: Number(aiRow?.count || 0), limit: limits.maxAiPerDay, cooldownSec: Math.ceil(limits.aiCooldownMs / 1000) }
    };
}

async function checkTrialEntryCap(owner, kind, id, { limits = TRIAL_LIMITS } = {}) {
    if (String(id || '').startsWith('demo-')) return { allowed: true };
    await ensureSchema();
    const existing = await db.get(
        'SELECT 1 AS ok FROM wardrobe_journal_entries WHERE owner = ? AND kind = ? AND id = ?',
        [owner, kind, id]
    );
    if (existing) return { allowed: true };
    const used = await countCustomEntries(owner);
    if (used >= limits.maxEntries) {
        return {
            allowed: false,
            code: 'TRIAL_ENTRY_LIMIT',
            error: `试用模式最多保存 ${limits.maxEntries} 条记录，请注册并登录账号后无限制使用。`
        };
    }
    return { allowed: true, used };
}

async function consumeTrialAction(deviceHash, action, { ipHash = '', now = Date.now(), limits = TRIAL_LIMITS } = {}) {
    const isAi = action === 'ai';
    const maxPerDay = isAi ? limits.maxAiPerDay : limits.maxUploadsPerDay;
    const cooldownMs = isAi ? limits.aiCooldownMs : limits.uploadCooldownMs;
    const ipMax = maxPerDay * (limits.ipMultiplier || 3);
    const day = todayKey(now);
    const devKey = 'dev:' + deviceHash;
    const ipKey = ipHash ? 'ip:' + ipHash : '';

    return serialized(async () => {
        await ensureSchema();
        const devRow = await db.get('SELECT count, last_at FROM wardrobe_journal_trial_usage WHERE scope_key = ? AND action = ? AND day = ?', [devKey, action, day]);
        const devCount = Number(devRow?.count || 0);
        const devLastAt = Number(devRow?.last_at || 0);
        if (devCount >= maxPerDay) {
            return {
                allowed: false,
                code: isAi ? 'TRIAL_AI_LIMIT' : 'TRIAL_UPLOAD_LIMIT',
                error: isAi
                    ? `试用模式每日最多使用 ${maxPerDay} 次 AI 功能，注册并登录后即可无限制使用。`
                    : `试用模式每日最多上传 ${maxPerDay} 张照片，注册并登录后即可无限制使用。`
            };
        }
        if (devLastAt > 0 && cooldownMs > 0 && now - devLastAt < cooldownMs) {
            const waitSec = Math.max(1, Math.ceil((cooldownMs - (now - devLastAt)) / 1000));
            return {
                allowed: false,
                code: 'TRIAL_RATE_LIMIT',
                retryAfterSec: waitSec,
                error: isAi
                    ? `试用模式 AI 调用过于频繁，请 ${waitSec} 秒后再试，或登录账号解除限制。`
                    : `试用模式上传过于频繁，请 ${waitSec} 秒后再试，或登录账号解除限制。`
            };
        }
        if (ipKey) {
            const ipRow = await db.get('SELECT count FROM wardrobe_journal_trial_usage WHERE scope_key = ? AND action = ? AND day = ?', [ipKey, action, day]);
            if (Number(ipRow?.count || 0) >= ipMax) {
                return {
                    allowed: false,
                    code: isAi ? 'TRIAL_AI_LIMIT' : 'TRIAL_UPLOAD_LIMIT',
                    error: isAi
                        ? '当前网络今日试用 AI 次数已达上限，请登录账号后无限制使用。'
                        : '当前网络今日试用上传次数已达上限，请登录账号后无限制使用。'
                };
            }
        }
        await db.run(
            `INSERT INTO wardrobe_journal_trial_usage (scope_key, action, day, count, last_at)
             VALUES (?, ?, ?, 1, ?)
             ON CONFLICT(scope_key, action, day) DO UPDATE SET count = count + 1, last_at = excluded.last_at`,
            [devKey, action, day, now]
        );
        if (ipKey) {
            await db.run(
                `INSERT INTO wardrobe_journal_trial_usage (scope_key, action, day, count, last_at)
                 VALUES (?, ?, ?, 1, ?)
                 ON CONFLICT(scope_key, action, day) DO UPDATE SET count = count + 1, last_at = excluded.last_at`,
                [ipKey, action, day, now]
            );
        }
        return { allowed: true, used: devCount + 1, limit: maxPerDay };
    });
}

// ── Token 用量统计与统一额度配置（5 小时滚动窗口 + 7 天周窗口） ──

function clampQuotaConfig(input = {}) {
    const raw5h = Math.round(Number(input.fiveHourTokens));
    const rawWeek = Math.round(Number(input.weeklyTokens));
    const fiveHourTokens = Number.isFinite(raw5h)
        ? Math.min(TOKEN_QUOTA_BOUNDS.fiveHourMax, Math.max(TOKEN_QUOTA_BOUNDS.fiveHourMin, raw5h))
        : TOKEN_QUOTA_DEFAULTS.fiveHourTokens;
    const weeklyBase = Number.isFinite(rawWeek)
        ? Math.min(TOKEN_QUOTA_BOUNDS.weeklyMax, Math.max(TOKEN_QUOTA_BOUNDS.weeklyMin, rawWeek))
        : TOKEN_QUOTA_DEFAULTS.weeklyTokens;
    const weeklyTokens = Math.max(weeklyBase, fiveHourTokens);
    return {
        fiveHourTokens,
        weeklyTokens,
        imageFallbackTokens: TOKEN_QUOTA_DEFAULTS.imageFallbackTokens
    };
}

function validateQuotaConfigInput(input = {}) {
    const fiveHourTokens = Math.round(Number(input.fiveHourTokens));
    const weeklyTokens = Math.round(Number(input.weeklyTokens));
    if (!Number.isFinite(fiveHourTokens) || fiveHourTokens < TOKEN_QUOTA_BOUNDS.fiveHourMin || fiveHourTokens > TOKEN_QUOTA_BOUNDS.fiveHourMax) {
        throw Object.assign(new Error(`5 小时额度需在 ${TOKEN_QUOTA_BOUNDS.fiveHourMin.toLocaleString()} – ${TOKEN_QUOTA_BOUNDS.fiveHourMax.toLocaleString()} tokens 之间。`), { status: 400, code: 'INVALID_QUOTA_RANGE', wardrobe: true });
    }
    if (!Number.isFinite(weeklyTokens) || weeklyTokens < TOKEN_QUOTA_BOUNDS.weeklyMin || weeklyTokens > TOKEN_QUOTA_BOUNDS.weeklyMax) {
        throw Object.assign(new Error(`周额度需在 ${TOKEN_QUOTA_BOUNDS.weeklyMin.toLocaleString()} – ${TOKEN_QUOTA_BOUNDS.weeklyMax.toLocaleString()} tokens 之间。`), { status: 400, code: 'INVALID_QUOTA_RANGE', wardrobe: true });
    }
    if (weeklyTokens < fiveHourTokens) {
        throw Object.assign(new Error('周额度不能小于 5 小时额度。'), { status: 400, code: 'INVALID_QUOTA_RANGE', wardrobe: true });
    }
    return { fiveHourTokens, weeklyTokens };
}

async function getQuotaConfig() {
    await ensureSchema();
    const row = await db.get('SELECT value, updated_by, updated_at FROM wardrobe_journal_settings WHERE key = ?', [QUOTA_CONFIG_KEY]);
    if (!row) {
        return { ...TOKEN_QUOTA_DEFAULTS, updatedBy: '', updatedAt: null };
    }
    let parsed = {};
    try { parsed = JSON.parse(row.value || '{}'); } catch { parsed = {}; }
    return {
        ...clampQuotaConfig(parsed),
        updatedBy: row.updated_by || '',
        updatedAt: row.updated_at ? Number(row.updated_at) : null
    };
}

async function saveQuotaConfig({ fiveHourTokens, weeklyTokens, updatedBy = '' }) {
    const validated = validateQuotaConfigInput({ fiveHourTokens, weeklyTokens });
    return serialized(async () => {
        await ensureSchema();
        const now = Date.now();
        await db.run(
            `INSERT INTO wardrobe_journal_settings (key, value, updated_by, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
            [QUOTA_CONFIG_KEY, JSON.stringify(validated), String(updatedBy || ''), now]
        );
        return {
            ...validated,
            imageFallbackTokens: TOKEN_QUOTA_DEFAULTS.imageFallbackTokens,
            updatedBy: String(updatedBy || ''),
            updatedAt: now
        };
    });
}

async function recordTokenUsage(owner, action, { promptTokens = 0, outputTokens = 0, totalTokens = 0, estimated = false, now = Date.now() } = {}) {
    await ensureSchema();
    const p = Math.max(0, Math.round(Number(promptTokens) || 0));
    const o = Math.max(0, Math.round(Number(outputTokens) || 0));
    const total = Math.max(0, Math.round(Number(totalTokens) || 0)) || (p + o);
    if (!owner || total <= 0) return;
    await db.run(
        `INSERT INTO wardrobe_journal_token_usage (owner, action, prompt_tokens, output_tokens, total_tokens, estimated, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [String(owner), String(action || 'ai'), p, o, total, estimated ? 1 : 0, now]
    );
}

async function getTokenUsageSummary(owner, { now = Date.now(), exempt = false } = {}) {
    await ensureSchema();
    const config = await getQuotaConfig();
    const fiveHourSince = now - FIVE_HOUR_MS;
    const weeklySince = now - WEEKLY_MS;
    const [win5h, winWeek, lifetime, byAction] = await Promise.all([
        db.get(
            `SELECT COALESCE(SUM(total_tokens), 0) AS total,
                    COALESCE(SUM(prompt_tokens), 0) AS prompt,
                    COALESCE(SUM(output_tokens), 0) AS output,
                    COUNT(*) AS calls,
                    MIN(created_at) AS oldest,
                    MAX(created_at) AS newest
             FROM wardrobe_journal_token_usage WHERE owner = ? AND created_at >= ?`,
            [owner, fiveHourSince]
        ),
        db.get(
            `SELECT COALESCE(SUM(total_tokens), 0) AS total,
                    COALESCE(SUM(prompt_tokens), 0) AS prompt,
                    COALESCE(SUM(output_tokens), 0) AS output,
                    COUNT(*) AS calls,
                    MIN(created_at) AS oldest,
                    MAX(created_at) AS newest
             FROM wardrobe_journal_token_usage WHERE owner = ? AND created_at >= ?`,
            [owner, weeklySince]
        ),
        db.get(
            `SELECT COALESCE(SUM(total_tokens), 0) AS total,
                    COALESCE(SUM(prompt_tokens), 0) AS prompt,
                    COALESCE(SUM(output_tokens), 0) AS output,
                    COUNT(*) AS calls
             FROM wardrobe_journal_token_usage WHERE owner = ?`,
            [owner]
        ),
        db.all(
            `SELECT action, COUNT(*) AS calls, COALESCE(SUM(total_tokens), 0) AS tokens
             FROM wardrobe_journal_token_usage WHERE owner = ? GROUP BY action`,
            [owner]
        )
    ]);
    const fiveHourUsed = Number(win5h?.total || 0);
    const weeklyUsed = Number(winWeek?.total || 0);
    const breakdown = { classify: 0, advice: 0, render: 0 };
    for (const row of byAction || []) {
        if (Object.prototype.hasOwnProperty.call(breakdown, row.action)) {
            breakdown[row.action] = Number(row.calls || 0);
        }
    }
    return {
        exempt: Boolean(exempt),
        fiveHour: {
            used: fiveHourUsed,
            limit: config.fiveHourTokens,
            remaining: Math.max(0, config.fiveHourTokens - fiveHourUsed),
            calls: Number(win5h?.calls || 0),
            resetAt: win5h?.oldest ? Number(win5h.oldest) + FIVE_HOUR_MS : null,
            fullAt: win5h?.newest ? Number(win5h.newest) + FIVE_HOUR_MS : null
        },
        weekly: {
            used: weeklyUsed,
            limit: config.weeklyTokens,
            remaining: Math.max(0, config.weeklyTokens - weeklyUsed),
            calls: Number(winWeek?.calls || 0),
            resetAt: winWeek?.oldest ? Number(winWeek.oldest) + WEEKLY_MS : null,
            fullAt: winWeek?.newest ? Number(winWeek.newest) + WEEKLY_MS : null
        },
        total: {
            tokens: Number(lifetime?.total || 0),
            promptTokens: Number(lifetime?.prompt || 0),
            outputTokens: Number(lifetime?.output || 0),
            calls: Number(lifetime?.calls || 0),
            breakdown
        },
        config
    };
}

async function checkTokenQuota(owner, { now = Date.now(), exempt = false } = {}) {
    const summary = await getTokenUsageSummary(owner, { now, exempt });
    if (exempt) return { allowed: true, summary };
    if (summary.fiveHour.used >= summary.fiveHour.limit) {
        const waitMin = summary.fiveHour.resetAt ? Math.max(1, Math.ceil((summary.fiveHour.resetAt - now) / 60_000)) : 30;
        const waitText = waitMin >= 60 ? `${Math.ceil(waitMin / 60)} 小时` : `${waitMin} 分钟`;
        return {
            allowed: false,
            code: 'TOKEN_QUOTA_5H_EXCEEDED',
            retryAfterSec: Math.max(60, waitMin * 60),
            error: `近 5 小时 AI 额度已用完（${summary.fiveHour.used.toLocaleString()} / ${summary.fiveHour.limit.toLocaleString()} tokens），约 ${waitText}后逐步恢复。`,
            summary
        };
    }
    if (summary.weekly.used >= summary.weekly.limit) {
        const waitHours = summary.weekly.resetAt ? Math.max(1, Math.ceil((summary.weekly.resetAt - now) / 3_600_000)) : 12;
        const waitText = waitHours >= 24 ? `${Math.ceil(waitHours / 24)} 天` : `${waitHours} 小时`;
        return {
            allowed: false,
            code: 'TOKEN_QUOTA_WEEKLY_EXCEEDED',
            retryAfterSec: Math.max(300, waitHours * 3600),
            error: `近 7 天（周）AI 额度已用完（${summary.weekly.used.toLocaleString()} / ${summary.weekly.limit.toLocaleString()} tokens），约 ${waitText}后逐步恢复。`,
            summary
        };
    }
    return { allowed: true, summary };
}

// ── 衣橱业务数据存取 ──

async function list(owner) {
    await ensureSchema();
    const rows = await db.all(`
        SELECT kind, id, details, photo IS NOT NULL AS hasPhoto, rendered IS NOT NULL AS hasRender
        FROM wardrobe_journal_entries WHERE owner = ? ORDER BY rowid DESC
    `, [owner]);
    return rows.map(({ details, ...row }) => ({ ...row, ...JSON.parse(details) }));
}

async function save(owner, kind, id, details, photo) {
    await ensureSchema();
    await db.run(`
        INSERT INTO wardrobe_journal_entries (owner, kind, id, details, photo) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (owner, kind, id) DO UPDATE SET
            details = excluded.details, photo = COALESCE(excluded.photo, wardrobe_journal_entries.photo)
    `, [owner, kind, id, JSON.stringify(details), photo]);
}

async function remove(owner, kind, id) {
    await ensureSchema();
    if (id.startsWith('demo-')) {
        await db.run(`
            INSERT INTO wardrobe_journal_entries (owner, kind, id, details) VALUES (?, ?, ?, '{"deleted":true}')
            ON CONFLICT (owner, kind, id) DO UPDATE SET details = excluded.details, photo = NULL, rendered = NULL
        `, [owner, kind, id]);
        return;
    }
    await db.run('DELETE FROM wardrobe_journal_entries WHERE owner = ? AND kind = ? AND id = ?', [owner, kind, id]);
}

async function image(owner, kind, id, version) {
    await ensureSchema();
    const column = version === 'rendered' ? 'rendered' : 'photo';
    const row = await db.get(`
        SELECT ${column} AS bytes FROM wardrobe_journal_entries WHERE owner = ? AND kind = ? AND id = ?
    `, [owner, kind, id]);
    return row?.bytes;
}

async function saveRender(owner, id, itemIds, bytes) {
    await ensureSchema();
    return db.run(`
        UPDATE wardrobe_journal_entries SET rendered = ? WHERE owner = ? AND kind = 'looks' AND id = ?
        AND json_extract(details, '$.itemIds') = ?
    `, [bytes, owner, id, JSON.stringify(itemIds)]);
}

module.exports = {
    FIVE_HOUR_MS,
    TOKEN_QUOTA_BOUNDS,
    TOKEN_QUOTA_DEFAULTS,
    TRIAL_LIMITS,
    WEEKLY_MS,
    accountOwner,
    authenticateAccount,
    checkTokenQuota,
    checkTrialEntryCap,
    consumeTrialAction,
    countCustomEntries,
    deleteSession,
    getQuotaConfig,
    getSessionAccount,
    getTokenUsageSummary,
    getTrialStatus,
    image,
    latestRegistrationForDevice,
    list,
    listRegistrations,
    normalizeUsername,
    recordTokenUsage,
    registerAccount,
    remove,
    reviewRegistration,
    save,
    saveQuotaConfig,
    saveRender,
    sha256,
    trialOwner
};
