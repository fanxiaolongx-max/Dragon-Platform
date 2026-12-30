'use strict';
// 硬件设备在线更新（GET /api/device/firmware 与 /firmware/image）：设备只装 current.json 里的那一份。
// 最近 10 版都留着，网页「全局设置 › 硬件设备 › 固件版本」里能看、能换回去（history.json）。
// 局域网是明文 HTTP，所以清单带签名（与 device-hello 同样用钥匙摘要做 HMAC，并含设备给的随机数防重放），
// 设备先验签名，下载后再核对 SHA-256，两步都对才切换到新固件。协议见 docs/device-voice.md。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getDataDir, DEFAULT_TENANT_ID } = require('./tenant-context');

const PROJECT = 'FoloToy-AI-Passport';
const SLOT_BYTES = 0x360000;       // 一个固件槽是 0x3E0000，最后 512 KB 留给小应用（device-apps.js）
const CHIP_ESP32C3 = 5;
const DESCRIPTOR_OFFSET = 32;      // 24 字节镜像头 + 8 字节段头，之后是 esp_app_desc_t
const LABEL = 'dragon-firmware-v1';
const KEEP = 10;
const NOTES_MAX = 300;

const directory = () => path.join(getDataDir(DEFAULT_TENANT_ID), 'device-firmware');
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const field = (data, offset, length) => data.subarray(offset, offset + length).toString('utf8').replace(/\0.*$/s, '');

/** 检查并读出一份 ESP32-C3 应用固件（不是带引导程序的完整镜像）的信息；不合格时抛错。 */
function inspect(data) {
    const fail = message => { throw new Error(`不能发布：${message}`); };
    if (data.length < 512 || data[0] !== 0xE9 || data.readUInt16LE(12) !== CHIP_ESP32C3) fail('不是 ESP32-C3 固件');
    const d = DESCRIPTOR_OFFSET;
    if (data.readUInt32LE(d) !== 0xABCD5432) fail('要用应用固件 FoloToy-AI-Passport.bin，不是 -full.bin');
    if (field(data, d + 48, 32) !== PROJECT) fail('固件不是这台设备的项目');
    if (data.length > SLOT_BYTES) fail(`固件 ${data.length} 字节，超过设备能放下的 ${SLOT_BYTES} 字节`);
    if (data[23] !== 1 || !crypto.createHash('sha256').update(data.subarray(0, -32)).digest().equals(data.subarray(-32))) fail('固件文件不完整');
    const version = field(data, d + 16, 32);
    if (!/^[\w.+-]{1,31}$/.test(version)) fail('版本号格式不对');
    return { version, size: data.length, sha256: sha256(data), build: data.subarray(d + 144, d + 176).toString('hex') };
}

const publicInfo = ({ version, size, sha256: hash, build }) => ({ version, size, sha256: hash, build });
async function write(name, content) {
    const dir = directory(), temporary = path.join(dir, `.${name}.${process.pid}.tmp`);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(temporary, content);
    await fs.promises.rename(temporary, path.join(dir, name));
}
async function readJson(name, empty) {
    try { return JSON.parse(await fs.promises.readFile(path.join(directory(), name), 'utf8')); } catch (error) {
        if (error.code === 'ENOENT') return empty;
        throw error;                 // 读坏了就报错，不能当成空的再写回去
    }
}
const hasFile = hash => fs.promises.access(path.join(directory(), `${hash}.bin`)).then(() => true, () => false);

let work = Promise.resolve();
const queued = task => { const done = work.then(task); work = done.catch(() => {}); return done; };

/** 发布过的版本，按第一次发布的时间从新到旧；只有文件还在的。测试退回用的（版本号带 -test）不列出来。 */
async function history() {
    const items = await readJson('history.json', []), live = await current();
    if (live && !live.version.endsWith('-test') && !items.some(item => item.sha256 === live.sha256)) items.push({ ...publicInfo(live), publishedAt: live.publishedAt, notes: '' });
    const kept = await Promise.all(items.map(item => hasFile(item.sha256)));
    return items.filter((_item, i) => kept[i]).sort((a, b) => b.publishedAt - a.publishedAt);
}
/** 记下一版并清掉多的：留最近 KEEP 版，外加正在用的和上一次用的（可能有设备还在下载）。 */
async function remember(entry, using) {
    const items = (await history()).filter(item => item.sha256 !== entry?.sha256);
    if (entry && !entry.version.endsWith('-test')) items.push(entry);
    items.sort((a, b) => b.publishedAt - a.publishedAt);
    const keep = new Set([...items.slice(0, KEEP).map(item => item.sha256), ...using.filter(Boolean)]);
    await write('history.json', JSON.stringify(items.filter(item => keep.has(item.sha256)), null, 2) + '\n');
    for (const name of await fs.promises.readdir(directory())) {
        const hash = /^([0-9a-f]{64})\.bin$/.exec(name)?.[1];
        if (hash && !keep.has(hash)) await fs.promises.unlink(path.join(directory(), name)).catch(() => {});
    }
}
const notesFrom = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, NOTES_MAX);

/** 发布：文件按内容命名，正在下载旧固件的设备不受影响。 */
const publish = (file, { notes = '' } = {}) => queued(async () => {
    const data = await fs.promises.readFile(file);
    const info = { ...inspect(data), publishedAt: Date.now() }, previous = await current();
    const before = (await history()).find(item => item.sha256 === info.sha256);
    await write(`${info.sha256}.bin`, data);
    // 同一份再发布一次，还算原来那一版
    await remember({ ...info, publishedAt: before?.publishedAt || info.publishedAt, notes: notesFrom(notes) || before?.notes || '' }, [info.sha256, previous?.sha256]);
    await write('current.json', JSON.stringify(info, null, 2) + '\n');
    return info;
});

/** 补记一版以前发布过的，不影响设备现在用哪一版。 */
const addPast = (file, { publishedAt, notes = '' }) => queued(async () => {
    const data = await fs.promises.readFile(file), info = inspect(data), live = await current();
    if (!Number.isFinite(publishedAt)) throw new Error('发布时间不对');
    await write(`${info.sha256}.bin`, data);
    await remember({ ...info, publishedAt, notes: notesFrom(notes) }, [live?.sha256]);
    return info;
});

/** 换回一版发布过的：设备发现构建标识和自己的不同，就会来装。文件重新检查一遍。 */
const restore = hash => queued(async () => {
    const item = (await history()).find(entry => entry.sha256 === hash);
    if (!item) throw Object.assign(new Error('这一版已经不在了，请刷新页面'), { statusCode: 404, code: 'FIRMWARE_UNKNOWN' });
    const previous = await current();
    if (previous?.sha256 === hash) throw Object.assign(new Error('现在用的就是这一版'), { statusCode: 409, code: 'FIRMWARE_SAME' });
    const info = inspect(await fs.promises.readFile(path.join(directory(), `${hash}.bin`)));
    if (info.sha256 !== hash) throw new Error('固件文件坏了');
    const next = { ...info, publishedAt: Date.now() };
    await remember(null, [hash, previous?.sha256]);
    await write('current.json', JSON.stringify(next, null, 2) + '\n');
    return next;
});

/** 设备完整下载过一份：网页上显示它最近装的是哪一版。 */
const downloaded = (deviceId, hash) => queued(async () => {
    const live = await current(), info = live?.sha256 === hash ? live : (await history()).find(item => item.sha256 === hash);
    if (!info) return;
    await write('downloads.json', JSON.stringify({ ...await readJson('downloads.json', {}), [deviceId]: { version: info.version, sha256: hash, at: Date.now() } }) + '\n');
});
const downloads = () => readJson('downloads.json', {});

/** 当前发布的固件信息；没有发布过返回 null。 */
async function current() {
    try {
        const info = JSON.parse(await fs.promises.readFile(path.join(directory(), 'current.json'), 'utf8'));
        return /^[0-9a-f]{64}$/.test(info.sha256) && /^[0-9a-f]{64}$/.test(info.build) && Number.isInteger(info.size) ? info : null;
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

const signature = (keyHash, nonce, info) => crypto.createHmac('sha256', Buffer.from(keyHash, 'hex'))
    .update([LABEL, nonce, info.version, info.size, info.sha256, info.build].join('|'), 'utf8').digest('hex');

/** 给设备的五行文本：签名、版本、字节数、SHA-256、构建标识。没有固件或随机数不对返回 null。 */
async function manifestText({ keyHash, nonce }) {
    if (!/^[0-9a-f]{32}$/.test(nonce || '')) return null;
    const info = await current();
    return info && [signature(keyHash, nonce, info), info.version, info.size, info.sha256, info.build].join('\n') + '\n';
}

/** 固件文件路径；名字只接受 64 位十六进制，不存在返回 null。 */
async function imageFile(hash) {
    if (!/^[0-9a-f]{64}$/.test(hash || '')) return null;
    const file = path.join(directory(), `${hash}.bin`);
    return await fs.promises.access(file).then(() => file, () => null);
}

module.exports = { inspect, publish, addPast, restore, history, downloaded, downloads, KEEP, current, signature, manifestText, imageFile, PROJECT, SLOT_BYTES };
