'use strict';
// 新设备配对：网页生成一次性配对码（二维码或粘贴），设备联网后凭它换得正式的设备钥匙。
// - 配对码里只有一次性口令和服务器地址；口令 10 分钟内有效、只能用一次，只放在内存里（重启即作废）。
// - 口令和钥匙都不在网络上传输：双方交换随机数，各自用口令算出同一把钥匙（HMAC-SHA256）。
//   设备先证明自己有口令，服务器再证明自己也有，陌生机器既冒充不了设备也冒充不了服务器。
// - 设备没收到回答会用同一个随机数再问一次，得到同样的回答；换一个随机数就算第二台设备，拒绝。
// 协议见 docs/device-voice.md「配对新设备」。
const crypto = require('crypto');
const net = require('net');
const os = require('os');

const TTL_MS = 10 * 60 * 1000;
const LABEL = 'dragon-pair-v1';
const VIRTUAL = /^(utun|tun|tap|ppp|docker|br-|bridge|veth|virbr|vmnet|vboxnet|vEthernet|awdl|llw|anpi|zt|tailscale)/i;

const mac = (secret, ...parts) => crypto.createHmac('sha256', secret).update([LABEL, ...parts].join('|'), 'utf8').digest();
const pairId = secret => mac(secret, 'id').toString('hex').slice(0, 16);
const requestMac = (secret, nonce) => mac(secret, 'request', nonce).toString('hex');
const replyMac = (secret, nonce, serverNonce, publicUrl) => mac(secret, 'reply', nonce, serverNonce, publicUrl).toString('hex');
const deriveKey = (secret, nonce, serverNonce) => `dck_${mac(secret, 'key', nonce, serverNonce).subarray(0, 24).toString('base64url')}`;

function isPrivate(address) {
    if (net.isIPv4(address) !== true) return false;
    const [a, b] = address.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** 设备在局域网里能连到的本机地址，最多两个；网页正在用的那个排第一。 */
function lanAddresses(preferred = '', interfaces = os.networkInterfaces()) {
    const found = Object.entries(interfaces)
        .filter(([name]) => !VIRTUAL.test(name))
        .flatMap(([, list]) => list || [])
        .filter(item => (item.family === 'IPv4' || item.family === 4) && !item.internal && isPrivate(item.address))
        .map(item => item.address);
    const first = String(preferred).replace(/^::ffff:/, '');
    return [...new Set(found)].sort((a, b) => (b === first) - (a === first)).slice(0, 2);
}

/** 用户正通过域名打开网页时，那个域名就是设备能用的公网地址；用 IP、localhost 或 http 打开时返回空串。 */
function originUrl(origin) {
    const match = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(:\d{1,5})?$/i.exec(String(origin || ''));
    if (!match || match[0].length > 95 || net.isIP(match[1]) || /\.(local|localhost|lan|internal)$/i.test(match[1])) return '';
    return match[0].toLowerCase();
}

function safeEqual(a, b) {
    const left = Buffer.from(String(a));
    const right = Buffer.from(String(b));
    return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function createPairing({ keys = require('./device-keys-repository'), publicUrl = require('./device-hello').getPublicUrl, savePublicUrl = require('./device-hello').setPublicUrl, now = Date.now, addresses = lanAddresses } = {}) {
    const pairings = new Map(); // 账号 → 当前这一次配对，新的会顶掉旧的

    const current = username => {
        const item = pairings.get(username);
        if (item && now() >= item.expiresAt) item.state = item.state === 'done' ? 'done' : 'expired';
        return item;
    };

    /** 生成配对码：dcp1;口令;局域网地址[,第二个];公网地址或空;  结尾的分号用来发现没复制完整。 */
    async function start({ username, name, kind = '', address, port, origin = '', admin = false }) {
        const active = (await keys.listKeys(username)).filter(item => !item.revoked);
        if (active.length >= keys.MAX_KEYS_PER_USER) {
            throw Object.assign(new Error(`每个账号最多 ${keys.MAX_KEYS_PER_USER} 台设备，请先删除不用的`), { code: 'DEVICE_KEY_LIMIT', statusCode: 409 });
        }
        const saved = await publicUrl();
        const url = originUrl(origin) || saved;
        // 从没设置过公网地址时记下来，设备以后在局域网连上也会得到它。这是所有设备共用的设置，只有超级管理员能改。
        if (!saved && url && admin) await savePublicUrl(url);
        const lan = addresses(address).map(ip => `${ip}:${port}`);
        if (!lan.length && !url) throw Object.assign(new Error('这台电脑没有连接局域网，也没有设置公网地址，设备连不过来'), { code: 'DEVICE_PAIR_ADDRESS', statusCode: 409 });
        const secret = crypto.randomBytes(16).toString('base64url');
        const item = { id: pairId(secret), secret, username, name, kind, publicUrl: url, expiresAt: now() + TTL_MS, state: 'waiting' };
        pairings.set(username, item);
        return { code: `dcp1;${secret};${lan.join(',')};${url.replace(/^https:\/\//, '')};`, expiresAt: item.expiresAt };
    }

    function status(username) {
        const item = current(username);
        return item ? { state: item.state, expiresAt: item.expiresAt, device: item.device || null } : { state: 'none' };
    }

    function cancel(username) {
        return pairings.delete(username);
    }

    /** 设备来换钥匙。返回三行文本（服务器证明、服务器随机数、公网地址）；口令不对、过期或已被用过返回 null。 */
    async function redeem({ id, nonce, mac: given }) {
        if (!/^[0-9a-f]{16}$/.test(id || '') || !/^[0-9a-f]{32}$/.test(nonce || '') || !/^[0-9a-f]{64}$/.test(given || '')) return null;
        const item = [...pairings.values()].find(entry => entry.id === id);
        if (!item || now() >= item.expiresAt || !safeEqual(requestMac(item.secret, nonce), given)) return null;
        if (item.nonce && item.nonce !== nonce) return null;
        if (!item.reply) {
            item.nonce = nonce; // 先占住再等数据库，两台设备同时来也只有一台成功
            const serverNonce = crypto.randomBytes(16).toString('hex');
            item.reply = keys.createKey({ username: item.username, name: item.name, kind: item.kind, key: deriveKey(item.secret, nonce, serverNonce) }).then(({ device }) => {
                item.state = 'done';
                item.device = { id: device.id, name: device.name };
                return `${replyMac(item.secret, nonce, serverNonce, item.publicUrl)}\n${serverNonce}\n${item.publicUrl}\n`;
            });
            item.reply.catch(() => { item.reply = null; item.nonce = ''; });
        }
        return item.reply;
    }

    return { start, status, cancel, redeem };
}

module.exports = { ...createPairing(), createPairing, lanAddresses, originUrl, pairId, requestMac, replyMac, deriveKey, TTL_MS };
