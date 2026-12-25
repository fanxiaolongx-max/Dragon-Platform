'use strict';
const db = require('./app-db');
const ready = new WeakMap();
const DAY = 86400000;
const PROVIDERS = ['codex', 'claudecode', 'antigravity'];
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,100}$/.test(value);

async function ensureReady() {
    const connection = db.getDatabase();
    if (!ready.has(connection)) ready.set(connection, (async () => {
        await db.run(`CREATE TABLE IF NOT EXISTS desktop_pet_quota_samples (
            owner TEXT NOT NULL, device TEXT NOT NULL, provider TEXT NOT NULL,
            group_id TEXT NOT NULL, group_label TEXT NOT NULL, window_id TEXT NOT NULL,
            window_label TEXT NOT NULL, sampled_at INTEGER NOT NULL,
            remaining REAL NOT NULL, resets_at TEXT NOT NULL DEFAULT '',
            duration_minutes INTEGER,
            PRIMARY KEY (owner,device,provider,group_id,window_id,sampled_at)
        )`);
        await db.run(`CREATE INDEX IF NOT EXISTS pet_quota_history_time
            ON desktop_pet_quota_samples(owner,device,provider,sampled_at)`);
        await db.run(`CREATE TABLE IF NOT EXISTS desktop_pet_quota_details (
            owner TEXT NOT NULL, device TEXT NOT NULL, provider TEXT NOT NULL, sampled_at INTEGER NOT NULL,
            credits_balance REAL, extra_enabled INTEGER, extra_used REAL, extra_limit REAL, extra_currency TEXT,
            PRIMARY KEY (owner,device,provider,sampled_at)
        )`);
        await db.run(`CREATE INDEX IF NOT EXISTS pet_quota_details_time
            ON desktop_pet_quota_details(owner,device,provider,sampled_at)`);
    })().catch(error => { ready.delete(connection); throw error; }));
    return ready.get(connection);
}

function scope(owner, device) {
    if (owner == null || !identifier(device)) throw new Error('INVALID_QUOTA_SCOPE');
    return [String(owner), device];
}
function samples(quotas, now = Date.now()) {
    const result = [];
    for (const provider of PROVIDERS) {
        const data = quotas?.[provider];
        // A cached read is not a new measurement. Never invent points during outages.
        if (data?.status !== 'live' || !Number.isSafeInteger(data.updatedAt) ||
            data.updatedAt < now - 15 * 60000 || data.updatedAt > now + 60000) continue;
        for (const group of (Array.isArray(data.groups) ? data.groups : []).slice(0,20)) {
            if (!identifier(group.id)) continue;
            for (const w of (Array.isArray(group.windows) ? group.windows : []).slice(0,10)) {
                if (!identifier(w.id) || typeof w.remainingPercent !== 'number' || !Number.isFinite(w.remainingPercent) || w.remainingPercent < 0 || w.remainingPercent > 100) continue;
                const reset = w.resetsAt && Number.isFinite(Date.parse(w.resetsAt)) ? new Date(Math.round(Date.parse(w.resetsAt) / 60000) * 60000).toISOString() : '';
                result.push([provider, group.id, String(group.label || group.id).slice(0,80), w.id,
                    String(w.label || '').slice(0,80), data.updatedAt, w.remainingPercent, reset,
                    Number.isInteger(w.durationMinutes) && w.durationMinutes > 0 ? w.durationMinutes : null]);
            }
        }
    }
    return result;
}
async function record(owner, device, quotas, now = Date.now()) {
    const keys = scope(owner, device), rows = samples(quotas, now);
    await ensureReady();
    const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
    for (const provider of PROVIDERS) {
        const data = quotas?.[provider];
        if (data?.status !== 'live' || !Number.isSafeInteger(data.updatedAt) ||
            data.updatedAt < now - 15 * 60000 || data.updatedAt > now + 60000) continue;
        const extra = data.extraUsage && typeof data.extraUsage === 'object' ? data.extraUsage : null;
        await db.run(`INSERT OR IGNORE INTO desktop_pet_quota_details
            (owner,device,provider,sampled_at,credits_balance,extra_enabled,extra_used,extra_limit,extra_currency)
            VALUES (?,?,?,?,?,?,?,?,?)`, [...keys, provider, data.updatedAt, number(data.creditsBalance),
            extra && typeof extra.enabled === 'boolean' ? Number(extra.enabled) : null,
            number(extra?.used), number(extra?.limit), /^[A-Z]{3}$/.test(extra?.currency || '') ? extra.currency : null]);
    }
    for (const row of rows) await db.run(`INSERT OR IGNORE INTO desktop_pet_quota_samples
        (owner,device,provider,group_id,group_label,window_id,window_label,sampled_at,remaining,resets_at,duration_minutes)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [...keys, ...row]);
    // Retention is limited to this caller's installation, inside its current tenant.
    await db.run('DELETE FROM desktop_pet_quota_samples WHERE owner=? AND device=? AND sampled_at<?', [...keys, now - 90 * DAY]);
    await db.run('DELETE FROM desktop_pet_quota_details WHERE owner=? AND device=? AND sampled_at<?', [...keys, now - 90 * DAY]);
    return rows.length;
}
// Recover one complete web measurement after a process restart. Never mix reset periods.
async function latestClaude(owner, device, now = Date.now()) {
    const keys = scope(owner, device);
    await ensureReady();
    const rows = await db.all(`SELECT group_id,group_label,window_id,window_label,sampled_at,remaining,resets_at,duration_minutes
        FROM desktop_pet_quota_samples WHERE owner=? AND device=? AND provider='claudecode'
        AND sampled_at=(SELECT MAX(sampled_at) FROM desktop_pet_quota_samples
            WHERE owner=? AND device=? AND provider='claudecode' AND sampled_at BETWEEN ? AND ?)`,
        [...keys, ...keys, now - 90 * DAY, now]);
    if (!rows.length) return null;
    const groups = new Map();
    for (const row of rows) {
        if (!groups.has(row.group_id)) groups.set(row.group_id, { id: row.group_id, label: row.group_label, windows: [] });
        groups.get(row.group_id).windows.push({ id: row.window_id, label: row.window_label,
            remainingPercent: row.remaining, resetsAt: row.resets_at || null, durationMinutes: row.duration_minutes });
    }
    return { status: 'cached', cacheReason: 'rate_limited', updatedAt: rows[0].sampled_at, groups: [...groups.values()] };
}
// device 为 ANY_DEVICE 时合并本账号所有安装的采样（同一账号的额度，网页额度栏用）；按时间桶取最后一点，重复采样自然合并
const ANY_DEVICE = '*';
async function history(owner, device, provider, days = 1, now = Date.now()) {
    const any = device === ANY_DEVICE, keys = any ? [String(owner ?? '')] : scope(owner, device);
    if (any && owner == null) throw new Error('INVALID_QUOTA_SCOPE');
    const where = any ? 'owner=?' : 'owner=? AND device=?';
    if (!PROVIDERS.includes(provider) || !Number.isFinite(days) || days < 1 || days > 90) throw new Error('INVALID_QUOTA_QUERY');
    await ensureReady();
    const from = now - days * DAY;
    const coverage = await db.get(`SELECT MIN(sampled_at) AS firstSampleAt, MAX(sampled_at) AS lastSampleAt
        FROM desktop_pet_quota_samples WHERE ${where} AND provider=?`, [...keys, provider]);
    // Keep the last sample in each time bucket, separately for each reset period.
    // At most ~720 points per series; resets survive downsampling.
    const step = Math.max(60000, Math.ceil(days * DAY / 720));
    const rows = await db.all(`SELECT * FROM (
        SELECT group_id,group_label,window_id,window_label,sampled_at,remaining,resets_at,duration_minutes,
        ROW_NUMBER() OVER (PARTITION BY group_id,window_id,resets_at,CAST((sampled_at-?)/? AS INTEGER)
            ORDER BY sampled_at DESC) AS rank
        FROM desktop_pet_quota_samples
        WHERE ${where} AND provider=? AND sampled_at>=? AND sampled_at<=?
    ) WHERE rank=1 ORDER BY sampled_at`, [from, step, ...keys, provider, from, now]);
    const groups = new Map();
    for (const row of rows) {
        const key = row.group_id + ':' + row.window_id;
        if (!groups.has(key)) groups.set(key, {groupId:row.group_id, groupLabel:row.group_label,
            windowId:row.window_id, windowLabel:row.window_label, durationMinutes:row.duration_minutes, points:[]});
        groups.get(key).points.push({at:row.sampled_at, remaining:row.remaining, resetsAt:row.resets_at || null});
    }
    return {provider, from, to:now, days, step, ...coverage, series:[...groups.values()]};
}
module.exports = {ensureReady, record, history, latestClaude, samples, identifier, ANY_DEVICE};
