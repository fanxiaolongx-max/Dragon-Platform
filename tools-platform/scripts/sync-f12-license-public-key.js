// 把服务器的 F12 License 验签公钥写入桌面版配置（只有公钥，私钥始终留在服务器）。
// 桌面版打包的插件内置这把公钥，因此只认授权中枢签发的 License。
const fs = require('fs');
const path = require('path');
const service = require('../backend/models/f12-license-service');

const target = path.join(__dirname, '..', 'frontend', 'f12-license-client-config.json');
const current = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, 'utf8')) : {};
const { kty, crv, x, y } = service.getPublicKeyJwk();
const config = {
    version: 1,
    validationUrl: process.env.F12_LICENSE_VALIDATION_URL || current.validationUrl || 'https://cs.fanxiaolong.uk/api/public/f12-license/validate',
    licenseAdminUrl: process.env.F12_LICENSE_ADMIN_URL || current.licenseAdminUrl || 'https://cs.fanxiaolong.uk/desktop-license-admin',
    requestEmail: process.env.F12_LICENSE_REQUEST_EMAIL || current.requestEmail || 'fanxiaolongx@gmail.com',
    requestEmailIntranet: process.env.F12_LICENSE_REQUEST_EMAIL_INTRANET || current.requestEmailIntranet || 'dragon1@huawei-partners.com', // 华为内网发不到外网邮箱
    publicKeyJwk: { kty, crv, x, y }
};
fs.writeFileSync(target, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
console.log(`[f12-license] Public verification config written to ${target}`);
