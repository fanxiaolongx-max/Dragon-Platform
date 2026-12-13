// CI 冒烟测试用的短期授权：GitHub Actions 每次构建时，用构建机自己的机器码换一张 2 小时有效的 License，
// 让打包后的桌面版能越过激活界面真正启动。
// - 仍然绑定设备（构建机），泄露后换一台电脑无效；到期自动失效，可在授权管理里吊销。
// - 只用独立的 CI 密钥鉴权（环境变量 DESKTOP_LICENSE_CI_SECRET 或数据目录下 desktop-license-ci-secret），
//   不复用管理员账号；未配置密钥时接口视为不存在。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CI_LABEL_PREFIX = 'CI smoke';
const CI_TTL_MS = 2 * 60 * 60 * 1000;
const HOURLY_LIMIT = 20;

function defaultSecretFile() {
    const { DATA_DIR } = require('./store');
    return process.env.DESKTOP_LICENSE_CI_SECRET_FILE || path.join(DATA_DIR, 'desktop-license-ci-secret');
}

function readSecret({ env = process.env, secretFile = null, fsImpl = fs } = {}) {
    const fromEnv = String(env.DESKTOP_LICENSE_CI_SECRET || '').trim();
    if (fromEnv) return fromEnv;
    try { return String(fsImpl.readFileSync(secretFile || defaultSecretFile(), 'utf8')).trim(); } catch (_) { return ''; }
}

function sameSecret(given, expected) {
    if (!given || !expected) return false;
    const a = crypto.createHash('sha256').update(String(given)).digest();
    const b = crypto.createHash('sha256').update(String(expected)).digest();
    return crypto.timingSafeEqual(a, b);
}

function cleanRunLabel(value) {
    return String(value || '').replace(/[^\w.#:/-]+/g, ' ').trim().slice(0, 80);
}

function createCiLicenseIssuer({ authority, registry, getSecret = () => readSecret(), now = () => Date.now(), ttlMs = CI_TTL_MS, hourlyLimit = HOURLY_LIMIT }) {
    let windowStart = 0;
    let issuedInWindow = 0;

    function enabled() { return Boolean(getSecret()); }

    // 过期的 CI 授权自动归档，授权列表里不会越积越多
    function archiveExpired() {
        const at = now();
        let archived = 0;
        for (const record of registry.listRecords({ includeArchived: false })) {
            if (!String(record.label || '').startsWith(CI_LABEL_PREFIX)) continue;
            if (record.status === 'archived' || Number(record.expiresAt) > at) continue;
            try { registry.setStatus(record.licenseId, 'archived'); archived += 1; } catch (_) { /* 记录已变化 */ }
        }
        return archived;
    }

    function issue({ secret, machineCode, run } = {}) {
        const expected = getSecret();
        if (!expected) return { status: 404, body: { error: 'Not found' } };
        if (!sameSecret(secret, expected)) return { status: 401, body: { code: 'CI_SECRET_INVALID', error: 'CI 密钥无效' } };
        const at = now();
        if (at - windowStart >= 3600000) { windowStart = at; issuedInWindow = 0; }
        if (issuedInWindow >= hourlyLimit) return { status: 429, body: { code: 'CI_RATE_LIMITED', error: 'CI 授权签发过于频繁' } };
        if (!String(machineCode || '').trim()) return { status: 400, body: { code: 'MACHINE_CODE_REQUIRED', error: '缺少机器码' } };
        archiveExpired();
        let issued;
        try {
            issued = authority.issue({
                label: `${CI_LABEL_PREFIX} ${cleanRunLabel(run) || new Date(at).toISOString()}`,
                expiresAt: at + ttlMs,
                machineCode: String(machineCode).trim()
            });
        } catch (error) {
            return { status: 400, body: { code: 'CI_ISSUE_FAILED', error: error.message || '签发失败' } };
        }
        issuedInWindow += 1;
        return { status: 200, body: { token: issued.token, licenseId: issued.payload.licenseId, expiresAt: issued.payload.expiresAt } };
    }

    return { enabled, issue, archiveExpired };
}

module.exports = { createCiLicenseIssuer, readSecret, sameSecret, CI_LABEL_PREFIX, CI_TTL_MS };
