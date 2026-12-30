// WhatsApp 频道配置：存放在当前租户的 sys_kv_store（租户隔离），多设备认证状态存放在当前租户数据目录下的 channels/whatsapp-auth。
// - WhatsApp 个人号会收到亲友和各类工作群消息，所以人员和群组默认都为「仅白名单」；
// - 已绑定账号的机主本人（ownerPhone / ownerJid / ownerLid）始终在白名单内，支持「发给自己」直接与助理对话；
// - 认证密钥文件只在服务端租户数据目录保存，对外接口绝不返回密钥内容。
const fs = require('fs');
const path = require('path');
const { readKV, writeKV } = require('../kv-store');
const { getDataDir, getTenantId } = require('../tenant-context');
const welinkConfig = require('./welink-config-repository');
const followupSchedule = require('./followup-schedule');

const CATEGORY = 'channels';
const KEY = 'whatsapp_config';

const clean = (value, max = 200) => String(value ?? '').trim().slice(0, max);

function normalizePhone(value) {
    const digits = String(value ?? '').replace(/[^\d]/g, '');
    return digits.length >= 6 && digits.length <= 20 ? digits : '';
}

function stripDeviceSuffix(jid) {
    const raw = clean(jid, 200);
    if (!raw) return '';
    const at = raw.indexOf('@');
    if (at < 0) return raw.split(':')[0];
    const user = raw.slice(0, at).split(':')[0];
    const domain = raw.slice(at + 1).toLowerCase();
    return `${user}@${domain}`;
}

function isGroupJid(jid) {
    return /@g\.us$/i.test(clean(jid, 200));
}

function isLidJid(jid) {
    return /@lid$/i.test(clean(jid, 200));
}

function phoneFromJid(jid) {
    const normalized = stripDeviceSuffix(jid);
    if (!normalized) return '';
    if (isGroupJid(normalized) || isLidJid(normalized)) return '';
    const user = normalized.split('@')[0];
    return normalizePhone(user);
}

/** 联系人标识统一格式：普通手机号存纯数字（带国家码，如 8613800138000）；LID 保留 xxx@lid；群保留 xxx@g.us。 */
function targetIdFromJid(jid) {
    const normalized = stripDeviceSuffix(jid);
    if (!normalized) return '';
    if (isGroupJid(normalized) || isLidJid(normalized)) return normalized;
    return phoneFromJid(normalized) || normalized;
}

function toJid(id, kind = 'user') {
    const raw = clean(id, 200);
    if (!raw) return '';
    if (raw.includes('@')) return stripDeviceSuffix(raw);
    if (kind === 'group') return `${raw}@g.us`;
    const phone = normalizePhone(raw);
    return phone ? `${phone}@s.whatsapp.net` : raw;
}

function authDir(tenantId = getTenantId()) {
    return path.join(getDataDir(tenantId), 'channels', 'whatsapp-auth');
}

function hasAuthState(tenantId = getTenantId()) {
    try {
        const credsPath = path.join(authDir(tenantId), 'creds.json');
        if (!fs.existsSync(credsPath)) return false;
        const creds = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
        return Boolean(creds?.me?.id || creds?.registered);
    } catch {
        return false;
    }
}

function clearAuthState(tenantId = getTenantId()) {
    try {
        fs.rmSync(authDir(tenantId), { recursive: true, force: true });
    } catch { /* ignore */ }
}

const DEFAULT_CONFIG = {
    enabled: false,
    ownerPhone: '',
    ownerJid: '',
    ownerLid: '',
    accountName: '',
    source: '',
    selfChatEnabled: true,
    assistantInfo: null,
    replyEngine: 'dragon-claw',
    modelId: '',
    slashCommandsEnabled: true,
    deniedReply: '', // 默认对陌生人静默不回复
    access: {
        users: { mode: 'whitelist', whitelist: [], blacklist: [] },
        groups: { mode: 'whitelist', whitelist: [], blacklist: [] }
    },
    push: {
        defaultTargets: [],
        allowUserPush: false
    },
    superAdmins: [],
    followup: { enabled: true, calendar: { ...followupSchedule.DEFAULT_CALENDAR } },
    updatedAt: null
};

function normalizeConfig(input = {}) {
    const base = { ...DEFAULT_CONFIG, ...input };
    const access = input.access || {};
    const push = input.push || {};
    const followup = input.followup || {};
    const ownerJid = stripDeviceSuffix(base.ownerJid);
    const ownerLid = stripDeviceSuffix(base.ownerLid);
    const ownerPhone = normalizePhone(base.ownerPhone) || phoneFromJid(ownerJid);
    return {
        enabled: base.enabled === true,
        ownerPhone,
        ownerJid,
        ownerLid,
        accountName: clean(base.accountName, 120),
        source: ['qrcode', 'pairing-code'].includes(base.source) ? base.source : '',
        selfChatEnabled: base.selfChatEnabled !== false,
        assistantInfo: null,
        replyEngine: welinkConfig.REPLY_ENGINES.includes(base.replyEngine) ? base.replyEngine : 'dragon-claw',
        modelId: clean(base.modelId, 100),
        slashCommandsEnabled: base.slashCommandsEnabled !== false,
        deniedReply: String(base.deniedReply ?? '').slice(0, 500),
        access: {
            users: welinkConfig.normalizeAccessRule(access.users || DEFAULT_CONFIG.access.users),
            groups: welinkConfig.normalizeAccessRule(access.groups || DEFAULT_CONFIG.access.groups)
        },
        push: {
            defaultTargets: welinkConfig.normalizeTargets(push.defaultTargets),
            allowUserPush: push.allowUserPush === true
        },
        superAdmins: welinkConfig.normalizeIdList(base.superAdmins),
        followup: {
            enabled: followup.enabled !== false,
            calendar: followupSchedule.normalizeCalendar(followup.calendar || {})
        },
        updatedAt: base.updatedAt || null
    };
}

function ownerIdsOf(config) {
    return [...new Set([
        config?.ownerPhone,
        config?.ownerJid,
        config?.ownerLid,
        config?.ownerPhone ? `${config.ownerPhone}@s.whatsapp.net` : ''
    ].filter(Boolean))];
}

function expandUserIds(ids) {
    const out = [];
    for (const raw of ids || []) {
        const cleanId = clean(raw, 200);
        if (!cleanId) continue;
        out.push(cleanId);
        const stripped = stripDeviceSuffix(cleanId);
        if (stripped && stripped !== cleanId) out.push(stripped);
        const phone = phoneFromJid(cleanId) || normalizePhone(cleanId);
        if (phone && !isGroupJid(cleanId) && !isLidJid(cleanId)) {
            out.push(phone, `${phone}@s.whatsapp.net`);
        }
    }
    return [...new Set(out)];
}

/** 原始配置（不展开隐式机主白名单），给设置界面读写。 */
async function getRawConfig() {
    return normalizeConfig(await readKV(CATEGORY, KEY, DEFAULT_CONFIG) || DEFAULT_CONFIG);
}

/** 运行时配置：将机主标识（手机号 / JID / LID）与手机号格式展开进白名单，访问控制与推送共用。 */
async function getConfig() {
    const config = await getRawConfig();
    const ownerIds = ownerIdsOf(config);
    config.access.users.whitelist = expandUserIds([...ownerIds, ...config.access.users.whitelist]);
    config.access.users.blacklist = expandUserIds(config.access.users.blacklist);
    return config;
}

function toPublic(config, tenantId = getTenantId()) {
    const linked = hasAuthState(tenantId);
    return {
        ...config,
        linked,
        hasAuth: linked,
        maskedPhone: config.ownerPhone ? welinkConfig.maskSecret(config.ownerPhone) : ''
    };
}

async function getPublicConfig() {
    return toPublic(await getRawConfig(), getTenantId());
}

async function saveConfig(patch = {}) {
    const current = await getRawConfig();
    const next = { ...current, ...patch };
    if (patch.access) next.access = { ...current.access, ...patch.access };
    if (patch.push) next.push = { ...current.push, ...patch.push };
    if (patch.followup) next.followup = { ...current.followup, ...patch.followup, calendar: { ...current.followup.calendar, ...(patch.followup.calendar || {}) } };
    if (patch.ownerPhone !== undefined && clean(patch.ownerPhone) && !normalizePhone(patch.ownerPhone)) {
        throw Object.assign(new Error('WhatsApp 手机号应包含国家码数字（如 8613800138000 或 2010xxxxxxxx）'), { statusCode: 400, code: 'WHATSAPP_PHONE_INVALID' });
    }
    delete next.linked;
    delete next.hasAuth;
    delete next.maskedPhone;
    const normalized = normalizeConfig({ ...next, updatedAt: new Date().toISOString() });
    await writeKV(CATEGORY, KEY, normalized);
    return normalized;
}

module.exports = {
    DEFAULT_CONFIG,
    normalizeConfig,
    normalizeTargets: welinkConfig.normalizeTargets,
    normalizePhone,
    stripDeviceSuffix,
    isGroupJid,
    isLidJid,
    phoneFromJid,
    targetIdFromJid,
    toJid,
    ownerIdsOf,
    authDir,
    hasAuthState,
    clearAuthState,
    getRawConfig,
    getConfig,
    getPublicConfig,
    toPublic,
    saveConfig
};
