// WeLink 个人身份（welink-cli）只能在华为内网使用：CLI 的开放平台接口 open.inner.welink.huawei.com
// 在外网解析不到。先查 DNS 再连 443，两步都通才算内网；结果短暂缓存，避免每次打开弹窗都等待。
const dns = require('dns');
const net = require('net');

const INTRANET_HOST = 'open.inner.welink.huawei.com';
const PROBE_TIMEOUT_MS = 3000;
const CACHE_OK_MS = 5 * 60 * 1000;
const CACHE_FAIL_MS = 20 * 1000;
const EXTRANET_HINT = 'WeLink 个人身份仅限华为内网使用。当前网络无法访问 WeLink 内网服务，请连接公司内网（或 VPN）后重新检测。';

let cached = null;
let pending = null;
let overrides = {};

function withTimeout(promise, ms, code) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(code), { code })), ms); })
    ]).finally(() => clearTimeout(timer));
}

function lookup(host) {
    return withTimeout(dns.promises.lookup(host), PROBE_TIMEOUT_MS, 'DNS_TIMEOUT');
}

function connect(address, port = 443) {
    return new Promise((resolve, reject) => {
        const socket = net.connect({ host: address, port });
        const done = error => { socket.destroy(); error ? reject(error) : resolve(); };
        socket.setTimeout(PROBE_TIMEOUT_MS, () => done(Object.assign(new Error('CONNECT_TIMEOUT'), { code: 'CONNECT_TIMEOUT' })));
        socket.once('connect', () => done());
        socket.once('error', done);
    });
}

async function probe() {
    const checkedAt = new Date().toISOString();
    if (process.env.HUAWEI_INTRANET === '1' || process.env.HUAWEI_INTRANET === 'true') {
        return { intranet: true, host: INTRANET_HOST, checkedAt, forced: true };
    }
    if (process.env.HUAWEI_INTRANET === '0' || process.env.HUAWEI_INTRANET === 'false') {
        return { intranet: false, host: INTRANET_HOST, checkedAt, reason: 'FORCED_EXTRANET', hint: EXTRANET_HINT, forced: true };
    }
    try {
        const { address } = await (overrides.lookup || lookup)(INTRANET_HOST);
        await (overrides.connect || connect)(address, 443);
        return { intranet: true, host: INTRANET_HOST, checkedAt };
    } catch (error) {
        return { intranet: false, host: INTRANET_HOST, checkedAt, reason: error.code || error.message, hint: EXTRANET_HINT };
    }
}

/** 返回 { intranet, host, checkedAt, reason?, hint? }；refresh 跳过缓存。过期时采用 stale-while-revalidate，先返回缓存再后台刷新，避免阻塞接口。 */
async function checkIntranet({ refresh = false } = {}) {
    if (['1', 'true', '0', 'false'].includes(String(process.env.HUAWEI_INTRANET || '').trim().toLowerCase())) {
        return probe();
    }
    const ttl = cached ? (cached.result.intranet ? CACHE_OK_MS : CACHE_FAIL_MS) : 0;
    const age = cached ? Date.now() - cached.at : Infinity;
    if (!refresh && cached && age < ttl) return cached.result;
    const startRefresh = () => {
        pending ||= probe().then(result => {
            cached = { at: Date.now(), result };
            return result;
        }).finally(() => { pending = null; });
        return pending;
    };
    if (!refresh && cached) {
        // 已有历史结果：立刻返回缓存，后台异步刷新，避免每 5 分钟让 /api/channels/available 阻塞 3 秒
        startRefresh().catch(() => {});
        return cached.result;
    }
    return startRefresh();
}

const EXTERNAL_CHANNEL_META = {
    weixin: {
        label: '微信',
        serviceHost: 'ilinkai.weixin.qq.com',
        disableEnv: 'DISABLE_WEIXIN',
        intranetEnv: 'DISABLE_WEIXIN_ON_INTRANET',
        overrideKey: 'isWeixinDisabled'
    },
    telegram: {
        label: 'Telegram',
        serviceHost: 'api.telegram.org',
        disableEnv: 'DISABLE_TELEGRAM',
        intranetEnv: 'DISABLE_TELEGRAM_ON_INTRANET',
        overrideKey: 'isTelegramDisabled'
    },
    whatsapp: {
        label: 'WhatsApp',
        serviceHost: 'web.whatsapp.com',
        disableEnv: 'DISABLE_WHATSAPP',
        intranetEnv: 'DISABLE_WHATSAPP_ON_INTRANET',
        overrideKey: 'isWhatsappDisabled'
    }
};

/**
 * 判断外网频道（微信 / Telegram / WhatsApp）是否因处于华为内网环境（或显式环境变量）而自动禁用。
 * 华为内网下无法访问对应外网服务，自动禁用收发消息、长连接/长轮询、扫码授权与主动推送。
 * @returns {Promise<{ disabled: boolean, intranet?: boolean, reason?: string, hint?: string }>}
 */
async function isExternalChannelDisabled(channel, { refresh = false } = {}) {
    const meta = EXTERNAL_CHANNEL_META[channel];
    if (!meta) return { disabled: false, intranet: false };
    if (typeof overrides[meta.overrideKey] === 'function') {
        return overrides[meta.overrideKey]({ refresh });
    }
    if (typeof overrides.isExternalChannelDisabled === 'function') {
        return overrides.isExternalChannelDisabled(channel, { refresh });
    }
    if (process.env[meta.disableEnv] === '1' || process.env[meta.disableEnv] === 'true') {
        return {
            disabled: true,
            intranet: false,
            reason: 'ENV_DISABLED',
            hint: `${meta.label}助理功能已通过环境变量（${meta.disableEnv}）禁用。`
        };
    }
    if (process.env[meta.intranetEnv] === '0' || process.env[meta.intranetEnv] === 'false') {
        return { disabled: false, intranet: false };
    }
    const net = await checkIntranet({ refresh });
    if (net.intranet) {
        return {
            disabled: true,
            intranet: true,
            reason: 'INTRANET_DISABLED',
            hint: `华为内网环境无法访问${meta.label}外网服务（${meta.serviceHost}），${meta.label}助理已自动停用。`
        };
    }
    return { disabled: false, intranet: false };
}

/**
 * 判断当前是否由于处于华为内网环境（或显式配置）而禁用微信助理的所有功能。
 */
function isWeixinDisabled({ refresh = false } = {}) {
    return isExternalChannelDisabled('weixin', { refresh });
}

function isTelegramDisabled({ refresh = false } = {}) {
    return isExternalChannelDisabled('telegram', { refresh });
}

function isWhatsappDisabled({ refresh = false } = {}) {
    return isExternalChannelDisabled('whatsapp', { refresh });
}

function setOverridesForTest(next = {}) {
    overrides = next;
    cached = null;
    pending = null;
}

module.exports = {
    INTRANET_HOST,
    EXTRANET_HINT,
    EXTERNAL_CHANNEL_META,
    checkIntranet,
    isExternalChannelDisabled,
    isWeixinDisabled,
    isTelegramDisabled,
    isWhatsappDisabled,
    setOverridesForTest
};
