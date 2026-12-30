'use strict';
// 网页版卡片的程序（固件仓库 web-sim/build.py 的输出）：一份清单和按内容 SHA-256 命名的文件。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getDataDir, DEFAULT_TENANT_ID } = require('./tenant-context');

const directory = () => path.join(getDataDir(DEFAULT_TENANT_ID), 'device-sim');
const NAME = /^[0-9a-f]{64}$/;
const WASM = Buffer.from([0, 0x61, 0x73, 0x6d]);

const filesOf = manifest => [manifest.core, ...(manifest.art ? [manifest.art] : []), ...Object.values(manifest.apps)];

/** 现在用的清单；没有发布过返回 null。 */
async function current() {
    try { return JSON.parse(await fs.promises.readFile(path.join(directory(), 'manifest.json'), 'utf8')); } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

/** 先放文件，最后换清单。上一版的文件留着，正开着的网页不受影响。 */
async function publish(source) {
    const manifest = JSON.parse(await fs.promises.readFile(path.join(source, 'manifest.json'), 'utf8'));
    if (!/^\d+\.\d+\.\d+$/.test(manifest.version || '') || !manifest.core || !manifest.apps || Object.keys(manifest.apps).some(id => !/^[a-z0-9]{1,11}$/.test(id))) throw new Error('不能发布：清单不对');
    const dir = directory();
    await fs.promises.mkdir(dir, { recursive: true });
    const write = async (name, content) => {
        const temporary = path.join(dir, `.${name}.${process.pid}.tmp`);
        await fs.promises.writeFile(temporary, content);
        await fs.promises.rename(temporary, path.join(dir, name));
    };
    for (const { sha256, size } of filesOf(manifest)) {
        if (!NAME.test(sha256)) throw new Error('不能发布：清单不对');
        const data = await fs.promises.readFile(path.join(source, sha256));
        if (data.length !== size || !(sha256 === manifest.art?.sha256 ? data[0] === 0x7B : data.subarray(0, 4).equals(WASM)) || crypto.createHash('sha256').update(data).digest('hex') !== sha256) throw new Error(`不能发布：文件 ${sha256.slice(0, 8)} 和清单对不上`);
        await write(sha256, data);
    }
    const before = await current();
    const info = { version: manifest.version, core: manifest.core, ...(manifest.art ? { art: manifest.art } : {}), apps: manifest.apps, publishedAt: Date.now(), previous: before ? filesOf(before).map(item => item.sha256) : [] };
    await write('manifest.json', JSON.stringify(info));
    const keep = new Set([...filesOf(info).map(item => item.sha256), ...info.previous]);
    for (const name of await fs.promises.readdir(dir)) if (NAME.test(name) && !keep.has(name)) await fs.promises.unlink(path.join(dir, name)).catch(() => {});
    return info;
}

const fileOf = name => NAME.test(name || '') ? path.join(directory(), name) : null;

module.exports = { current, publish, fileOf };
