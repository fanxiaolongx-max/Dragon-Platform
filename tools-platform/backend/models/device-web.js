'use strict';
// 网页版卡片的登录：网页代表某一台卡片说话，但从头到尾拿不到设备钥匙。
// - 从卡片的网页打开：网页先要一个一次性的数，请卡片用钥匙签名，再拿签名来换通行证。
// - 从 DragonClaw 打开：账号已经登录，直接给本人的卡片发通行证。
// 通行证是「卡片、到期时间、签名」，签名用钥匙摘要算，所以服务重启后照样能用；钥匙停用、作废后立即失效。
// 网页版算另一台设备（编号后面加 :web）：和真卡片各说各的、各看各的，不会互相打断。协议见 docs/device-voice.md。
const crypto = require('crypto');

const PREFIX = 'dcw_';
const CHALLENGE_LABEL = 'dragon-web-v1', PASS_LABEL = 'dragon-web-pass-v1';
const CHALLENGE_MS = 2 * 60 * 1000, CHALLENGES_MAX = 500;
const PASS_MS = 24 * 60 * 60 * 1000;
const WEB = ':web';

const hmac = (keyHash, ...parts) => crypto.createHmac('sha256', Buffer.from(keyHash, 'hex')).update(parts.join('|'), 'utf8').digest('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

const challenges = new Map();                // 数 → 到期时间
const states = new Map();                    // 设备 → 网页版自己的对话和看过的提醒

function challenge(now = Date.now()) {
    for (const [nonce, until] of challenges) if (until <= now || challenges.size >= CHALLENGES_MAX) challenges.delete(nonce); else break;
    const nonce = crypto.randomBytes(16).toString('hex');
    challenges.set(nonce, now + CHALLENGE_MS);
    return nonce;
}

/** 卡片签过名的数换出是哪把钥匙；用过、过期、签名不对都返回 null。 */
function redeem({ nonce, signature }, keyHashes, now = Date.now()) {
    const until = challenges.get(nonce);
    challenges.delete(nonce);
    if (!until || until <= now || !/^[0-9a-f]{64}$/.test(signature || '')) return null;
    return keyHashes.find(hash => same(hmac(hash, CHALLENGE_LABEL, nonce), signature)) || null;
}

function issue({ id, keyHash }, now = Date.now()) {
    const plain = id.replace(/-/g, ''), until = (now + PASS_MS).toString(36);
    return { token: `${PREFIX}${plain}_${until}_${hmac(keyHash, PASS_LABEL, plain, until)}`, expiresAt: now + PASS_MS };
}

/** 从通行证里读出是哪台卡片；过期或格式不对返回 null。签名要拿到这台卡片的钥匙摘要后再用 genuine 核对。 */
function read(token, now = Date.now()) {
    const match = /^dcw_([0-9a-f]{32})_([0-9a-z]{6,10})_([0-9a-f]{64})$/.exec(token || '');
    if (!match || parseInt(match[2], 36) <= now) return null;
    const [, plain, until, mac] = match;
    return { id: plain.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'), genuine: keyHash => same(hmac(keyHash, PASS_LABEL, plain, until), mac) };
}

const isWeb = id => String(id || '').endsWith(WEB);
/** 同一张卡片：网页版和真卡片共用音色、常看的台。 */
const cardOf = id => isWeb(id) ? id.slice(0, -WEB.length) : id;
const stateOf = id => { if (!states.has(id)) states.set(id, {}); return states.get(id); };
/** 把真卡片的身份换成它的网页版。 */
const asWeb = device => ({ ...device, id: device.id + WEB, web: true, chatSessionId: '', chatTurnAt: null, ...states.get(device.id + WEB) });

module.exports = { PREFIX, challenge, redeem, issue, read, isWeb, cardOf, stateOf, asWeb };
