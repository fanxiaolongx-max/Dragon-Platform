'use strict';
// 设备找服务器（GET /api/device/hello）：设备在局域网里先确认对方真是自己的服务器，再发送钥匙。
// 证明方式是挑战应答：双方都不发送钥匙，只用钥匙摘要算 HMAC。签名里带上本机收到连接的 IP 和端口，
// 所以陌生网络里同一个 IP 上的机器即使把问题转发到公网地址，拿回来的答案也对不上。
// 签名同时覆盖公网地址，设备据此学到"出门以后连哪里"，不会被局域网里的人改掉。协议见 docs/device-voice.md。
const crypto = require('crypto');
const { run, get } = require('./control-db');
const keys = require('./device-keys-repository');

const ID_LABEL = 'dragon-device-id-v1';
const HELLO_LABEL = 'dragon-hello-v1';
const PUBLIC_URL_MAX = 95; // 设备端缓冲区上限

const hmac = (keyHash, text) => crypto.createHmac('sha256', Buffer.from(keyHash, 'hex')).update(text, 'utf8').digest('hex');
const deviceId = keyHash => hmac(keyHash, ID_LABEL).slice(0, 16);
const helloMac = (keyHash, { nonce, address, port, publicUrl }) => hmac(keyHash, [HELLO_LABEL, nonce, `${address}:${port}`, publicUrl].join('|'));

let ready = null;
const ensureReady = () => ready ||= run('CREATE TABLE IF NOT EXISTS device_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)')
    .catch(error => { ready = null; throw error; });

/** 设备出门后使用的公网地址；没设置返回空串。 */
async function getPublicUrl() {
    await ensureReady();
    return (await get("SELECT value FROM device_settings WHERE name = 'public_url'"))?.value || '';
}
/** 只接受不带路径和账号的 https 地址；空串表示取消。 */
async function setPublicUrl(value) {
    const url = String(value || '').trim().replace(/\/+$/, '');
    if (url && (url.length > PUBLIC_URL_MAX || !/^https:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i.test(url))) {
        throw new Error('公网地址要写成 https://域名，不带路径');
    }
    await ensureReady();
    await run("INSERT INTO device_settings(name, value) VALUES('public_url', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", [url]);
    return url;
}

/** 返回给设备的两行文本（签名、公网地址）；参数不对或没有这台设备返回 null。 */
async function answer({ id, nonce, address, port }, { activeHashes = keys.activeKeyHashes, publicUrl = getPublicUrl } = {}) {
    if (!/^[0-9a-f]{16}$/.test(id || '') || !/^[0-9a-f]{32}$/.test(nonce || '')) return null;
    const keyHash = (await activeHashes()).find(hash => deviceId(hash) === id);
    if (!keyHash) return null;
    const url = await publicUrl();
    return `${helloMac(keyHash, { nonce, address: String(address || '').replace(/^::ffff:/, ''), port, publicUrl: url })}\n${url}\n`;
}

module.exports = { answer, deviceId, helloMac, getPublicUrl, setPublicUrl };
