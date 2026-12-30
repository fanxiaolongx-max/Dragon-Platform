'use strict';
// 硬件设备的小应用仓库（GET /api/device/apps 与 /image）：一份目录（二进制，格式见固件仓库 main/store_logic.h）
// 和按内容 SHA-256 命名的应用包。清单带签名，设备先验签名，再逐个核对 SHA-256。协议见 docs/device-voice.md。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getDataDir, DEFAULT_TENANT_ID } = require('./tenant-context');

const LABEL = 'dragon-apps-v1';
const CATALOG_MAGIC = 0x54414344;
const HEAD = 8, ENTRY = 864;
const CODE_MAX = 0x8000 - 64, RAM_MAX = 12288, COUNT_MAX = 52;   // 卡片最多收 64 条，另外 12 条留给固件自带的（device-desk.js）

const directory = () => path.join(getDataDir(DEFAULT_TENANT_ID), 'device-apps');
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const field = (data, at, length) => data.subarray(at, at + length).toString('utf8').replace(/\0.*$/s, '');

/** 检查并读出目录；不合格时抛错。 */
function inspect(catalog) {
    const fail = message => { throw new Error(`不能发布：${message}`); };
    if (catalog.length < HEAD || catalog.readUInt32LE(0) !== CATALOG_MAGIC) fail('不是应用目录');
    const abi = catalog.readUInt16LE(4), count = catalog.readUInt16LE(6);
    if (!count || count > COUNT_MAX || catalog.length !== HEAD + count * ENTRY) fail('目录不完整');
    const apps = Array.from({ length: count }, (_, i) => {
        const at = HEAD + i * ENTRY;
        const app = { id: field(catalog, at, 12), name: field(catalog, at + 12, 24), sha256: catalog.subarray(at + 36, at + 68).toString('hex'), size: catalog.readUInt32LE(at + 68), ram: catalog.readUInt32LE(at + 72), net: catalog[at + 79] === 1 };
        if (!/^[a-z0-9]{1,11}$/.test(app.id) || !app.name || catalog[at + 35] || !app.size || app.size > CODE_MAX || app.size % 4 || app.ram > RAM_MAX) fail(`应用「${app.id || i + 1}」的信息不对`);
        return app;
    });
    if (new Set(apps.map(app => app.id)).size !== count) fail('有重复的应用');
    return { abi, apps };
}

async function currents() {
    try { return JSON.parse(await fs.promises.readFile(path.join(directory(), 'current.json'), 'utf8')); } catch (error) {
        if (error.code === 'ENOENT') return {};
        throw error;
    }
}

/** 某个 ABI 当前发布的目录；没有返回 null。不同 ABI 的固件各用各的。 */
async function current(abi) {
    const info = (await currents())[Number(abi)];
    return info && /^[0-9a-f]{64}$/.test(info.sha256) && Number.isInteger(info.size) ? info : null;
}

/** 发布 tools/build_apps.py 的输出目录：先放应用，最后才改清单。上一次的内容留着，正在下载的设备不受影响。 */
async function publish(source) {
    const catalog = await fs.promises.readFile(path.join(source, 'catalog.bin'));
    const { abi, apps } = inspect(catalog);
    const files = new Map([[sha256(catalog), catalog]]);
    for (const app of apps) {
        const data = await fs.promises.readFile(path.join(source, app.sha256));
        if (data.length !== app.size || sha256(data) !== app.sha256) throw new Error(`不能发布：应用「${app.id}」的文件和目录对不上`);
        files.set(app.sha256, data);
    }
    const dir = directory();
    await fs.promises.mkdir(dir, { recursive: true });
    const write = async (name, content) => {
        const temporary = path.join(dir, `.${name}.${process.pid}.tmp`);
        await fs.promises.writeFile(temporary, content);
        await fs.promises.rename(temporary, path.join(dir, name));
    };
    for (const [name, data] of files) await write(name, data);
    const all = await currents(), before = all[abi];
    const info = { size: catalog.length, sha256: sha256(catalog), files: [...files.keys()], apps: apps.map(({ id, name, size }) => ({ id, name, size })), publishedAt: Date.now() };
    if (before?.sha256 !== info.sha256) info.previous = before?.files || []; else info.previous = before.previous || [];
    all[abi] = info;
    await write('current.json', JSON.stringify(all, null, 2) + '\n');
    const keep = new Set(Object.values(all).flatMap(item => [...item.files, ...item.previous]));
    for (const name of await fs.promises.readdir(dir)) if (/^[0-9a-f]{64}$/.test(name) && !keep.has(name)) await fs.promises.unlink(path.join(dir, name)).catch(() => {});
    return { abi, ...info };
}

const signature = (keyHash, nonce, abi, info) => crypto.createHmac('sha256', Buffer.from(keyHash, 'hex'))
    .update([LABEL, nonce, abi, info.size, info.sha256].join('|'), 'utf8').digest('hex');

/** 给设备的三行文本：签名、目录字节数、目录的 SHA-256。没有发布过或参数不对返回 null。 */
async function manifestText({ keyHash, nonce, abi, catalog = current }) {
    if (!/^[0-9a-f]{32}$/.test(nonce || '') || !/^\d{1,4}$/.test(abi || '')) return null;
    const info = await catalog(abi);
    return info && [signature(keyHash, nonce, Number(abi), info), info.size, info.sha256].join('\n') + '\n';
}

/** 目录或应用包的内容；名字只接受 64 位十六进制，不存在返回 null。 */
async function image(hash) {
    if (!/^[0-9a-f]{64}$/.test(hash || '')) return null;
    return fs.promises.readFile(path.join(directory(), hash)).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
}

module.exports = { inspect, publish, current, signature, manifestText, image };
