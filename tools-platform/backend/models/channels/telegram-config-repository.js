// Telegram 频道配置：一个频道下可接多个 Bot，存放在当前租户的 sys_kv_store。
// - 令牌只在后端使用，对外只返回掩码；
// - Telegram Bot 任何人都能搜到，所以人员默认「仅白名单」，机主（ownerUserId）始终在名单内；
// - 同一个人和每个 Bot 的对话互相独立，会话 ID 写成「<bot 用户名>.<Telegram ID>」。
//   名单里可以只填 Telegram ID（对所有 Bot 生效），getConfig() 会展开成各 Bot 的会话 ID。
const { readKV, writeKV } = require('../kv-store');
const welinkConfig = require('./welink-config-repository');
const followupSchedule = require('./followup-schedule');

const CATEGORY = 'channels';
const KEY = 'telegram_config';
const STATE_KEY = 'telegram_state';
const MAX_BOTS = 10;

const clean = (value, max = 200) => String(value ?? '').trim().slice(0, max);
const targetId = (username, id) => `${username}.${id}`;
const telegramId = value => String(value || '').split('.').pop();
const botOf = value => { const at = String(value || '').lastIndexOf('.'); return at > 0 ? String(value).slice(0, at) : ''; };

function normalizeBots(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).map(item => ({
        id: clean(item?.id, 30), username: clean(item?.username, 64), name: clean(item?.name, 64), token: clean(item?.token, 200)
    })).filter(bot => bot.id && bot.username && bot.token && !seen.has(bot.id) && seen.add(bot.id)).slice(0, MAX_BOTS);
}

function normalizeConfig(input = {}) {
    const access = input.access || {};
    const push = input.push || {};
    const followup = input.followup || {};
    return {
        enabled: input.enabled === true,
        bots: normalizeBots(input.bots),
        ownerUserId: /^\d{1,20}$/.test(clean(input.ownerUserId)) ? clean(input.ownerUserId) : '',
        assistantInfo: null,
        replyEngine: welinkConfig.REPLY_ENGINES.includes(input.replyEngine) ? input.replyEngine : 'dragon-claw',
        modelId: clean(input.modelId, 100),
        slashCommandsEnabled: input.slashCommandsEnabled !== false,
        deniedReply: String(input.deniedReply ?? '').slice(0, 500), // 默认不理会陌生人
        access: {
            users: welinkConfig.normalizeAccessRule(access.users || { mode: 'whitelist' }),
            groups: welinkConfig.normalizeAccessRule(access.groups)
        },
        push: { defaultTargets: welinkConfig.normalizeTargets(push.defaultTargets), allowUserPush: push.allowUserPush === true },
        superAdmins: welinkConfig.normalizeIdList(input.superAdmins),
        followup: { enabled: followup.enabled !== false, calendar: followupSchedule.normalizeCalendar(followup.calendar || {}) },
        updatedAt: input.updatedAt || null
    };
}

/** 用户填写的原始配置（含令牌），仅后端使用。 */
async function getRawConfig() {
    return normalizeConfig(await readKV(CATEGORY, KEY, {}) || {});
}

function expand(ids, bots) {
    return [...new Set(ids.flatMap(id => (id.includes('.') ? [id] : [id, ...bots.map(bot => targetId(bot.username, id))])))];
}

/** 运行时配置：名单已展开成各 Bot 的会话 ID，访问检查、定时任务与推送都用它。 */
async function getConfig() {
    const config = await getRawConfig();
    const owner = config.ownerUserId ? [config.ownerUserId] : [];
    for (const scope of ['users', 'groups']) {
        const rule = config.access[scope];
        rule.whitelist = expand([...(scope === 'users' ? owner : []), ...rule.whitelist], config.bots);
        rule.blacklist = expand(rule.blacklist, config.bots);
    }
    return config;
}

function toPublic(config) {
    return { ...config, bots: config.bots.map(({ token, ...bot }) => ({ ...bot, maskedToken: welinkConfig.maskSecret(token) })), hasToken: config.bots.length > 0 };
}

async function getPublicConfig() {
    return toPublic(await getRawConfig());
}

async function saveConfig(patch = {}) {
    const current = await getRawConfig();
    const next = { ...current, ...patch };
    if (patch.access) next.access = { ...current.access, ...patch.access };
    if (patch.push) next.push = { ...current.push, ...patch.push };
    if (patch.followup) next.followup = { ...current.followup, ...patch.followup, calendar: { ...current.followup.calendar, ...(patch.followup.calendar || {}) } };
    if (patch.ownerUserId !== undefined && clean(patch.ownerUserId) && !/^\d{1,20}$/.test(clean(patch.ownerUserId))) {
        throw Object.assign(new Error('Telegram 用户 ID 应为纯数字，可以给 @userinfobot 发消息查看'), { statusCode: 400, code: 'TELEGRAM_OWNER_INVALID' });
    }
    const normalized = normalizeConfig({ ...next, updatedAt: new Date().toISOString() });
    await writeKV(CATEGORY, KEY, normalized);
    return normalized;
}

/** 每个 Bot 的 getUpdates 游标：{ [botId]: number } */
async function getOffsets() {
    const state = await readKV(CATEGORY, STATE_KEY, null);
    return state?.offsets && typeof state.offsets === 'object' ? { ...state.offsets } : {};
}

async function saveOffsets(offsets) {
    await writeKV(CATEGORY, STATE_KEY, { offsets });
}

module.exports = {
    MAX_BOTS, normalizeConfig, normalizeTargets: welinkConfig.normalizeTargets,
    getConfig, getRawConfig, getPublicConfig, toPublic, saveConfig, getOffsets, saveOffsets, targetId, telegramId, botOf
};
