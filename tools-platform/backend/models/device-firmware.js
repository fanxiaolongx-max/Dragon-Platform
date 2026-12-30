'use strict';
// 硬件设备在线更新（GET /api/device/firmware 与 /firmware/image）：服务器上只放一份已发布的固件。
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

/** 发布：文件按内容命名，最后才改清单，正在下载旧固件的设备不受影响。只留最近两份。 */
async function publish(file) {
    const data = await fs.promises.readFile(file);
    const info = { ...inspect(data), publishedAt: Date.now() };
    const dir = directory();
    await fs.promises.mkdir(dir, { recursive: true });
    const previous = await current();
    const write = async (name, content) => {
        const temporary = path.join(dir, `.${name}.${process.pid}.tmp`);
        await fs.promises.writeFile(temporary, content);
        await fs.promises.rename(temporary, path.join(dir, name));
    };
    await write(`${info.sha256}.bin`, data);
    await write('current.json', JSON.stringify(info, null, 2) + '\n');
    const keep = new Set([info.sha256, previous?.sha256]);
    for (const name of await fs.promises.readdir(dir)) {
        const hash = /^([0-9a-f]{64})\.bin$/.exec(name)?.[1];
        if (hash && !keep.has(hash)) await fs.promises.unlink(path.join(dir, name)).catch(() => {});
    }
    return info;
}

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

module.exports = { inspect, publish, current, signature, manifestText, imageFile, PROJECT, SLOT_BYTES };
