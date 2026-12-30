// 桌面版的 F12 License 配置：打包时内置服务器公钥，授权由管理员在授权中枢签发，用户用邮件申请。
const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, '../../frontend/f12-license-client-config.json');

function isDesktop() { return process.env.TOOLS_DESKTOP_RUNTIME === '1'; }

function readConfig() {
    const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    const jwk = config.publicKeyJwk || {};
    if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y || jwk.d) throw new Error('F12 License 公钥配置无效，请更新桌面版');
    return config;
}

let identityPromise = null;
/** 本机机器码（与桌面版激活页显示的一致）；采集失败返回空串，不影响打包 */
function machineCode() {
    if (!identityPromise) {
        const statusFile = process.env.TOOLS_DESKTOP_LICENSE_STATUS_PATH;
        identityPromise = Promise.resolve()
            .then(() => require('../../desktop-machine-id').getDesktopMachineIdentity(statusFile ? { fallbackDir: path.dirname(statusFile) } : {}))
            .then(identity => String(identity.machineCode || ''))
            .catch(() => { identityPromise = null; return ''; });
    }
    return identityPromise;
}

/** 收件邮箱按当前网络自动选择：内网用公司邮箱，外网用个人邮箱 */
async function requestEmail(config, refresh) {
    const net = await require('./channels/welink-network').checkIntranet({ refresh }).catch(() => ({ intranet: false }));
    return net.intranet && config.requestEmailIntranet ? config.requestEmailIntranet : config.requestEmail;
}

/** 写进插件包的联系方式：用户在插件弹窗里发邮件申请时使用 */
function licenseContact(config = readConfig()) {
    return {
        email: config.requestEmail,
        emailIntranet: config.requestEmailIntranet || '',
        intranetHost: require('./channels/welink-network').INTRANET_HOST,
        adminUrl: config.licenseAdminUrl
    };
}

/** 服务器自身就是配置里的授权中枢（公钥一致）时，插件统一使用公网地址；其他部署只用自己的地址 */
function serverConfig(publicKeyJwk) {
    const base = { publicKeyJwk, licenseAdminUrl: '/desktop-license-admin' };
    try {
        const config = readConfig();
        if (config.publicKeyJwk.x !== publicKeyJwk.x || config.publicKeyJwk.y !== publicKeyJwk.y) return base;
        return { ...base, validationUrl: config.validationUrl, licenseContact: licenseContact(config) };
    } catch (_) { return base; }
}

async function packagingConfig({ refreshNetwork = false } = {}) {
    const config = readConfig();
    const [email, code] = await Promise.all([requestEmail(config, refreshNetwork), machineCode()]);
    return {
        publicKeyJwk: config.publicKeyJwk,
        validationUrl: config.validationUrl,
        licenseAdminUrl: config.licenseAdminUrl,
        licenseContact: licenseContact(config),
        licenseRequest: { email, machineCode: code, clientVersion: require('../../package.json').version }
    };
}

module.exports = { isDesktop, licenseContact, serverConfig, packagingConfig, readConfig, requestEmail };
