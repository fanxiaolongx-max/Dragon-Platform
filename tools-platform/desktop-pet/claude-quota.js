'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { run, requestJson, windowQuota, snapshot, unavailable, membership } = require('./quota-common');
const { readDesktopClaudeCredential } = require('./claude-desktop-quota');
const { panelUsageData } = require('./claude-usage-panel');
const RATE_LIMIT_PAUSE_MS = 10 * 60 * 1000;

function parseClaudeQuota(data, subscriptionType = null) {
    const windows = [];
    for (const [key, minutes] of [['five_hour',300],['seven_day',10080],['seven_day_opus',10080],['seven_day_sonnet',10080]]) {
        const value = data?.[key];
        if (!value) continue;
        windows.push({...windowQuota(key === 'five_hour' ? '5h' : key === 'seven_day' ? 'weekly' : key,
            typeof value.utilization === 'number' && value.utilization >= 0 && value.utilization <= 100 ? 100-value.utilization : null,
            value.resets_at, minutes), label:key === 'seven_day_opus' ? 'Opus' : key === 'seven_day_sonnet' ? 'Sonnet' : undefined});
    }
    const result = snapshot('claudecode',[{id:'claudecode',label:'Claude Code',windows}]);
    result.membership=membership(subscriptionType || data?.subscription_type);

    result.extraUsage = parseExtraUsage(data);
    result.active ||= Boolean(result.extraUsage?.enabled && result.extraUsage.used !== null);

    return result.active ? result : unavailable('claudecode','unsupported');
}
function parseExtraUsage(data) {
    const spend = data?.spend;
    const extra = data?.extra_usage;
    const useSpend = Boolean(spend?.used || spend?.limit);
    const source = useSpend ? spend : extra;
    if (!source || source.enabled === false || source.is_enabled === false) return null;
    const currency = String((useSpend ? spend.used?.currency || spend.limit?.currency : extra.currency) || 'USD').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return null;
    if (useSpend && [spend.used?.currency, spend.limit?.currency].some(value => value && String(value).toUpperCase() !== currency)) return null;
    const amount = (minor, exponent = 2) => {
        if (!Number.isFinite(minor) || minor < 0 || !Number.isInteger(exponent) || exponent < 0 || exponent > 6) return null;
        return minor / 10 ** exponent;
    };
    const used = useSpend ? amount(spend.used?.amount_minor, spend.used?.exponent) : amount(extra.used_credits, extra.decimal_places);
    const limit = useSpend ? amount(spend.limit?.amount_minor, spend.limit?.exponent) : amount(extra.monthly_limit, extra.decimal_places);
    if (used === null && limit === null) return null;
    const reportedPercent = useSpend ? spend.percent : extra.utilization;
    const percent = Number.isFinite(reportedPercent) && reportedPercent >= 0 ? reportedPercent
        : used !== null && limit > 0 ? used / limit * 100 : null;
    return { enabled: true, used, limit, currency, percent,
        remainingPercent: percent === null ? null : Math.max(0, 100 - percent) };
}

function claudeCommand(home) {
    const file = path.join(home,'.local','bin',process.platform === 'win32' ? 'claude.exe' : 'claude');
    return fs.existsSync(file) ? file : 'claude';
}
async function readPanel(read, subscriptionType, now) {
    try {
        const data = panelUsageData(await read(), now());
        const quota = parseClaudeQuota(data, data.subscription_type || subscriptionType);
        if (!quota.active) return null;
        quota.source = 'desktop-panel';
        quota.groups[0].label = 'Claude Code Desktop';
        return quota;
    } catch (_) {
        return null;
    }
}
async function readClaudeQuota(options = {}) {
    const home = options.home || os.homedir(), platform = options.platform || process.platform;
    const execute = options.run || run, request = options.requestJson || requestJson;
    const now = options.now || Date.now, retry = options.retry || {};
    const configDir = options.configDir || process.env.CLAUDE_CONFIG_DIR || path.join(home,'.claude');
    const desktop = await (options.readDesktop || readDesktopClaudeCredential)({home,platform,run:execute});
    const panel = platform === 'darwin' && (desktop.token || desktop.status === 'desktop_session_required')
        ? () => readPanel(options.readUsagePanel || require('../backend/models/desktop-agents/claude-desktop').readUsagePanel, desktop.subscriptionType, now)
        : async () => null;
    if (desktop.status === 'desktop_session_required')
        return await panel() || unavailable('claudecode', desktop.status);
    if (!desktop.token && desktop.status !== 'not_installed') return unavailable('claudecode',desktop.status);
    let auth = null;
    if (!desktop.token) {
        try { auth = JSON.parse(await execute(claudeCommand(home),['auth','status','--json'])); } catch (_) {}
    }
    let subscriptionType=desktop.subscriptionType || auth?.subscriptionType || null;
    let token = desktop.token || options.token || process.env.CLAUDE_CODE_OAUTH_TOKEN;
    if (!token && auth?.authMethod === 'api_key') return unavailable('claudecode','api_key');
    if (!token && auth?.loggedIn === false) return unavailable('claudecode','signed_out');
    if (!token) {
        try {
            const file = path.join(configDir,'.credentials.json');
            if (fs.statSync(file).size < 256 * 1024) {
                const oauth = JSON.parse(fs.readFileSync(file,'utf8'))?.claudeAiOauth;
                token = oauth?.accessToken; subscriptionType ||= oauth?.subscriptionType || null;
            }
        } catch (_) {}
    }
    if (!token && platform === 'darwin') {
        // Claude Code's credential store; stdout stays inside this main-process function.
        try {
            const suffix = configDir !== path.join(home,'.claude') ? '-' + require('crypto').createHash('sha256').update(configDir).digest('hex').slice(0,8) : '';
            const stored = JSON.parse(await execute('/usr/bin/security',['find-generic-password','-s','Claude Code-credentials'+suffix,'-w'],{timeout:3000}));
            token = stored?.claudeAiOauth?.accessToken;
            subscriptionType ||= stored?.claudeAiOauth?.subscriptionType || null;
        } catch (_) {}
    }
    if (typeof token !== 'string' || !token) return unavailable('claudecode',auth?.loggedIn ? 'auth_required' : 'signed_out');
    if (now() < retry.after)
        return await panel() || unavailable('claudecode', 'rate_limited');
    try {
        const result = await request('https://api.anthropic.com/api/oauth/usage',{
            retries: 0, headers:{Authorization:'Bearer '+token,'anthropic-beta':'oauth-2025-04-20'}
        });
        retry.delay = 0;
        const quota = parseClaudeQuota(result, subscriptionType);
        if (!quota.active) return await panel() || quota;
        quota.source = desktop.token ? 'desktop' : 'cli';
        quota.groups.forEach(group => { group.label = desktop.token ? 'Claude Code Desktop' : 'Claude Code CLI'; });
        return quota;
    } catch (error) {
        if ([401,403].includes(error.statusCode)) return unavailable('claudecode', 'auth_required');
        const limited = error.statusCode === 429;
        if (limited) {
            retry.delay = Math.min(60 * 60000, retry.delay ? retry.delay * 2 : RATE_LIMIT_PAUSE_MS);
            retry.after = now() + retry.delay;
        }
        return await panel() || unavailable('claudecode', limited ? 'rate_limited' : 'unavailable');
    }
}
module.exports = { readClaudeQuota, parseClaudeQuota };
