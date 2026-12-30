const crypto = require('crypto');

// F12 插件设备码：F12D1.<公钥指纹>.<校验位>，由插件在用户浏览器里生成（builtin-tools/f12-to-extension/license-device.js）
const PREFIX = 'F12D1';
const isDeviceId = value => /^[-_A-Za-z0-9]{43}$/.test(String(value || ''));
const checksum = id => crypto.createHash('sha256').update(`${PREFIX}.${id}`).digest('hex').slice(0, 6);
const encodeDeviceCode = id => `${PREFIX}.${id}.${checksum(id)}`;

/** 空值返回空串（共用 License）；格式不对或校验位不符则抛错 */
function parseDeviceCode(value) {
    const code = String(value || '').replace(/\s+/g, '');
    if (!code) return '';
    const parts = code.split('.');
    if (parts[0] === 'DPMC1') throw new Error('这是桌面版的机器码，请填写 F12 插件弹窗里的设备码（以 F12D1. 开头）');
    if (parts.length !== 3 || parts[0] !== PREFIX || !isDeviceId(parts[1])) throw new Error('设备码格式无效（应以 F12D1. 开头）');
    if (checksum(parts[1]) !== parts[2]) throw new Error('设备码校验失败，可能复制不完整，请让用户重新复制');
    return parts[1];
}

module.exports = { encodeDeviceCode, isDeviceId, parseDeviceCode };
