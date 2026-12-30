const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./store');
const licenseRegistry = require('./f12-license-registry');
const { isDeviceId, parseDeviceCode } = require('./f12-device-code');

const KEY_FILE = process.env.F12_LICENSE_SIGNING_KEY_FILE
    || path.join(DATA_DIR, 'f12-license-signing-key.json');
const TOKEN_PREFIX = 'F12L1';
const ATTESTATION_PREFIX = 'F12T1';
const DAY_MS = 24 * 60 * 60 * 1000;
const SMART_MONTH_ROLLOVER_DAYS = 10;
const IMMEDIATE_NOT_BEFORE_SKEW_MS = 60 * 1000;

function normalizeProductId(value) {
    const productId = String(value || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    if (!productId) throw new Error('productId 不能为空');
    return productId;
}

function formatUtcMonth(date) {
    const target = date instanceof Date ? date : new Date(date);
    return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, '0')}`;
}

function nextMonth(month) {
    const safeMonth = normalizeMonth(month);
    const [year, monthNumber] = safeMonth.split('-').map(Number);
    const next = new Date(Date.UTC(year, monthNumber, 1, 0, 0, 0, 0));
    return formatUtcMonth(next);
}

function monthFromTimestamp(timestampMs) {
    const ms = Number(timestampMs);
    if (!Number.isFinite(ms)) throw new Error('无效的时间戳');
    return formatUtcMonth(new Date(ms - 1));
}

function normalizeMonth(value, now = new Date()) {
    const fallback = formatUtcMonth(now);
    const month = String(value || fallback).trim();
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) throw new Error('month 必须为 YYYY-MM');
    return month;
}

function getMonthWindow(month) {
    const [year, monthNumber] = month.split('-').map(Number);
    const notBefore = Date.UTC(year, monthNumber - 1, 1, 0, 0, 0, 0);
    const expiresAt = Date.UTC(year, monthNumber, 1, 0, 0, 0, 0);
    return { notBefore, expiresAt };
}

function resolveSmartMonth(now = new Date(), { rolloverDays = SMART_MONTH_ROLLOVER_DAYS } = {}) {
    const nowDate = now instanceof Date ? now : new Date(now);
    const nowMs = nowDate.getTime();
    if (!Number.isFinite(nowMs)) throw new Error('当前时间无效');
    const currentMonth = formatUtcMonth(nowDate);
    const currentWindow = getMonthWindow(currentMonth);
    const remainingMs = currentWindow.expiresAt - nowMs;
    const remainingDaysInCurrentMonth = Math.max(0, Math.ceil(remainingMs / DAY_MS));
    const rolledOver = remainingMs <= rolloverDays * DAY_MS;
    const month = rolledOver ? nextMonth(currentMonth) : currentMonth;
    const targetWindow = getMonthWindow(month);
    const notBefore = rolledOver
        ? Math.min(targetWindow.notBefore, nowMs - IMMEDIATE_NOT_BEFORE_SKEW_MS)
        : targetWindow.notBefore;
    const expiresAt = targetWindow.expiresAt;
    return {
        currentMonth,
        month,
        rolledOver,
        rolloverThresholdDays: rolloverDays,
        remainingDaysInCurrentMonth,
        notBefore,
        expiresAt
    };
}

function writeKeyFile(record) {
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
    const tempFile = `${KEY_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempFile, KEY_FILE);
    try { fs.chmodSync(KEY_FILE, 0o600); } catch (_err) {}
}

function ensureSigningKeys() {
    if (fs.existsSync(KEY_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'));
        if (parsed.privateKeyPem && parsed.publicKeyPem) return parsed;
        throw new Error('F12 License 签名密钥文件格式无效');
    }

    const pair = crypto.generateKeyPairSync('ec', {
        namedCurve: 'prime256v1',
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    const record = {
        algorithm: 'ECDSA_P256_SHA256',
        createdAt: new Date().toISOString(),
        publicKeyPem: pair.publicKey,
        privateKeyPem: pair.privateKey
    };
    writeKeyFile(record);
    return record;
}

function encodeBase64Url(value) {
    return Buffer.from(value).toString('base64url');
}

function getPublicKeyJwk() {
    const keys = ensureSigningKeys();
    return crypto.createPublicKey(keys.publicKeyPem).export({ format: 'jwk' });
}

function parseExpiresAt(value) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const raw = typeof value === 'number'
        ? value
        : (/^-?\d+(?:\.\d+)?$/.test(String(value).trim()) ? Number(value) : Date.parse(String(value)));
    if (!Number.isFinite(raw)) throw new Error('到期时间格式无效');
    return Math.round(raw);
}

function parseDays(value) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const num = Number(value);
    if (!Number.isInteger(num) || num < 1 || num > 3650) {
        throw new Error('有效天数必须在 1 到 3650 之间');
    }
    return num;
}

function resolveLicenseValidity({ month, days, expiresAt, now = new Date(), startImmediately = true } = {}) {
    const nowDate = now instanceof Date ? now : new Date(now);
    const nowMs = nowDate.getTime();
    if (!Number.isFinite(nowMs)) throw new Error('当前时间无效');

    const explicitMonth = month !== undefined && month !== null && String(month).trim() !== ''
        ? String(month).trim()
        : '';
    const parsedExpiresAt = parseExpiresAt(expiresAt);
    const parsedDays = parseDays(days);

    if (parsedExpiresAt !== null) {
        if (parsedExpiresAt <= nowMs) throw new Error('到期时间必须晚于当前时间');
        const safeMonth = explicitMonth ? normalizeMonth(explicitMonth, nowDate) : monthFromTimestamp(parsedExpiresAt);
        return {
            month: safeMonth,
            notBefore: nowMs - IMMEDIATE_NOT_BEFORE_SKEW_MS,
            expiresAt: parsedExpiresAt,
            validityMode: 'custom',
            smartRollover: null
        };
    }

    if (parsedDays !== null) {
        const finalExpiresAt = nowMs + parsedDays * DAY_MS;
        const safeMonth = explicitMonth ? normalizeMonth(explicitMonth, nowDate) : monthFromTimestamp(finalExpiresAt);
        return {
            month: safeMonth,
            notBefore: nowMs - IMMEDIATE_NOT_BEFORE_SKEW_MS,
            expiresAt: finalExpiresAt,
            validityMode: 'days',
            smartRollover: null
        };
    }

    if (explicitMonth) {
        const safeMonth = normalizeMonth(explicitMonth, nowDate);
        const window = getMonthWindow(safeMonth);
        const notBefore = startImmediately
            ? Math.min(window.notBefore, nowMs - IMMEDIATE_NOT_BEFORE_SKEW_MS)
            : window.notBefore;
        return {
            month: safeMonth,
            notBefore,
            expiresAt: window.expiresAt,
            validityMode: 'month',
            smartRollover: null
        };
    }

    const smart = resolveSmartMonth(nowDate);
    return {
        month: smart.month,
        notBefore: smart.notBefore,
        expiresAt: smart.expiresAt,
        validityMode: 'smart-month',
        smartRollover: smart.rolledOver
            ? {
                fromMonth: smart.currentMonth,
                toMonth: smart.month,
                remainingDaysInCurrentMonth: smart.remainingDaysInCurrentMonth,
                thresholdDays: smart.rolloverThresholdDays
            }
            : null
    };
}

function issueMonthlyLicense({
    productId,
    month,
    days,
    expiresAt,
    now = new Date(),
    label = '',
    renewedFrom = null,
    startImmediately = true,
    deviceCode = '',
    deviceId = ''
}) {
    const safeProductId = normalizeProductId(productId);
    const boundDevice = parseDeviceCode(deviceCode) || (isDeviceId(deviceId) ? deviceId : '');
    const validity = resolveLicenseValidity({ month, days, expiresAt, now, startImmediately });
    const keys = ensureSigningKeys();
    const licenseId = crypto.randomUUID();
    const payload = {
        version: 1,
        licenseId,
        productId: safeProductId,
        month: validity.month,
        notBefore: validity.notBefore,
        expiresAt: validity.expiresAt,
        ...(boundDevice ? { deviceId: boundDevice } : {})
    };
    const payloadPart = encodeBase64Url(JSON.stringify(payload));
    const signature = crypto.sign('sha256', Buffer.from(payloadPart), {
        key: keys.privateKeyPem,
        dsaEncoding: 'ieee-p1363'
    }).toString('base64url');
    const publicKeyJwk = getPublicKeyJwk();
    const token = `${TOKEN_PREFIX}.${payloadPart}.${signature}`;
    const record = licenseRegistry.createRecord({
        licenseId,
        productId: safeProductId,
        label,
        month: validity.month,
        notBefore: validity.notBefore,
        expiresAt: validity.expiresAt,
        token,
        renewedFrom,
        deviceId: boundDevice,
        validityMode: validity.validityMode,
        smartRollover: validity.smartRollover
    });
    return {
        token,
        payload,
        record,
        publicKeyJwk,
        algorithm: 'ECDSA_P256_SHA256',
        validityMode: validity.validityMode,
        smartRollover: validity.smartRollover
    };
}

function renewLicense(licenseId, {
    month,
    days,
    expiresAt,
    label,
    now = new Date(),
    startImmediately = true,
    deviceCode = ''
} = {}) {
    const previous = licenseRegistry.getRecord(licenseId);
    if (!previous) {
        const error = new Error('未找到 License 记录');
        error.status = 404;
        throw error;
    }
    const nowDate = now instanceof Date ? now : new Date(now);
    const nowMs = nowDate.getTime();
    if (!Number.isFinite(nowMs)) throw new Error('当前时间无效');
    const finalLabel = label !== undefined ? label : previous.label;
    // 默认沿用原设备；填了新设备码即换绑
    const deviceId = parseDeviceCode(deviceCode) || previous.deviceId || '';

    const parsedExpiresAt = parseExpiresAt(expiresAt);
    const parsedDays = parseDays(days);
    let issued;

    if (parsedExpiresAt !== null) {
        issued = issueMonthlyLicense({
            productId: previous.productId,
            expiresAt: parsedExpiresAt,
            label: finalLabel,
            renewedFrom: previous.licenseId,
            deviceId,
            now: nowDate,
            startImmediately
        });
    } else if (parsedDays !== null) {
        const base = Math.max(nowMs, Number(previous.expiresAt) || nowMs);
        issued = issueMonthlyLicense({
            productId: previous.productId,
            expiresAt: base + parsedDays * DAY_MS,
            label: finalLabel,
            renewedFrom: previous.licenseId,
            deviceId,
            now: nowDate,
            startImmediately
        });
    } else {
        const explicitMonth = month !== undefined && month !== null && String(month).trim() !== ''
            ? normalizeMonth(month, nowDate)
            : '';
        const smart = resolveSmartMonth(nowDate);
        const targetMonth = explicitMonth
            || (previous.month >= smart.month ? nextMonth(previous.month) : smart.month);
        issued = issueMonthlyLicense({
            productId: previous.productId,
            month: targetMonth,
            label: finalLabel,
            renewedFrom: previous.licenseId,
            deviceId,
            now: nowDate,
            startImmediately
        });
    }

    licenseRegistry.linkRenewal(previous.licenseId, issued.payload.licenseId);
    return issued;
}

function verifyLicenseToken(token, { productId, now = Date.now() } = {}) {
    const parts = String(token || '').trim().split('.');
    if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return { valid: false, reason: '格式无效', reasonCode: 'INVALID_FORMAT' };
    try {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        if (
            !payload
            || payload.version !== 1
            || typeof payload.productId !== 'string'
            || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(String(payload.month || ''))
            || !Number.isFinite(payload.notBefore)
            || !Number.isFinite(payload.expiresAt)
            || payload.expiresAt <= payload.notBefore
        ) {
            return { valid: false, reason: '载荷无效', reasonCode: 'INVALID_FORMAT' };
        }
        const keys = ensureSigningKeys();
        const signatureValid = crypto.verify('sha256', Buffer.from(parts[1]), {
            key: keys.publicKeyPem,
            dsaEncoding: 'ieee-p1363'
        }, Buffer.from(parts[2], 'base64url'));
        if (!signatureValid) return { valid: false, reason: '签名无效', reasonCode: 'INVALID_SIGNATURE' };
        if (productId && payload.productId !== normalizeProductId(productId)) return { valid: false, reason: '产品不匹配', reasonCode: 'PRODUCT_MISMATCH', payload };
        if (Number(now) < payload.notBefore) return { valid: false, reason: '尚未生效', reasonCode: 'NOT_YET_VALID', payload };
        if (Number(now) >= payload.expiresAt) return { valid: false, reason: '已过期', reasonCode: 'EXPIRED', payload };
        return { valid: true, payload };
    } catch (error) {
        return { valid: false, reason: error.message || '校验失败', reasonCode: 'VERIFICATION_FAILED' };
    }
}

function signValidationAttestation(payload) {
    const keys = ensureSigningKeys();
    const payloadPart = encodeBase64Url(JSON.stringify(payload));
    const signature = crypto.sign('sha256', Buffer.from(payloadPart), {
        key: keys.privateKeyPem,
        dsaEncoding: 'ieee-p1363'
    }).toString('base64url');
    return `${ATTESTATION_PREFIX}.${payloadPart}.${signature}`;
}

module.exports = {
    ATTESTATION_PREFIX,
    KEY_FILE,
    SMART_MONTH_ROLLOVER_DAYS,
    TOKEN_PREFIX,
    ensureSigningKeys,
    formatUtcMonth,
    getPublicKeyJwk,
    getMonthWindow,
    issueMonthlyLicense,
    monthFromTimestamp,
    nextMonth,
    normalizeMonth,
    normalizeProductId,
    renewLicense,
    resolveLicenseValidity,
    resolveSmartMonth,
    signValidationAttestation,
    verifyLicenseToken
};
