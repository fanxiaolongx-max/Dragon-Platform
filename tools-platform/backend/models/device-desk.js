'use strict';
// 每个账号自己的卡片主界面：小应用怎么排、藏起哪些。在网页「全局设置 › 硬件设备」里改，存在数据目录 device-desk.json。
// 卡片照目录里的顺序显示，所以按账号重新拼一份目录（格式见 device-apps.js）；没改过的账号直接用发布的那份。
// 固件自带的（电视、秒表等）也能排：固件 1.17 起请求里带 desk=1，拼的目录里给它们各占一条，卡片只看编号。
// 常用的自动排到最前（device-desk-habits.js），可以关掉；自己排的顺序不受影响，不常用了就回到原来的位置。
// 底部的对话、听歌、录音、看书固定不动；「设置」只能排，不能藏。
const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const { getDataDir } = require('./tenant-context');
const store = require('./device-apps');
const habits = require('./device-desk-habits');
const LOCALS = require('./device-desk-icons.json');   // 固件自带的，顺序和 main/app_desk.c 一致；图标由 tools/app_icons.py 画

const ALWAYS = 'settings';
const HEAD = 8, ENTRY = 864, COUNT_MAX = 64;
const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const fileOf = () => path.join(getDataDir(), 'device-desk.json');

async function readAll(file) {
    try { return JSON.parse(await fsp.readFile(file, 'utf8')) || {}; } catch (error) {
        if (error.code === 'ENOENT') return {};
        throw error;                 // 读坏了就报错，不能当成空的再写回去
    }
}
const mineOf = async username => { const all = await readAll(fileOf()); return Object.hasOwn(all, username) ? all[username] : null; };

let work = Promise.resolve();
function write(username, edit) {
    const file = fileOf();
    const task = work.then(async () => {
        const all = await readAll(file);
        const value = edit(Object.hasOwn(all, username) ? all[username] : null);
        if (value) all[username] = value; else delete all[username];
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(`${file}.tmp`, JSON.stringify(all), { mode: 0o600 });
        await fsp.rename(`${file}.tmp`, file);
    });
    work = task.catch(() => {});
    return task;
}

/** 发布的目录里的一条条；没有发布过返回 []。 */
async function published(abi) {
    const info = await store.current(abi), catalog = info && await store.image(info.sha256);
    if (!catalog) return [];
    return store.inspect(catalog).apps.map(({ id, name }, i) => {
        const entry = catalog.subarray(HEAD + i * ENTRY, HEAD + (i + 1) * ENTRY);
        return { id, name, entry, color: entry.subarray(76, 79).toString('hex').toUpperCase(), glyph: entry.subarray(80).toString('base64') };
    });
}
function localEntry({ id, name, color, glyph }) {
    const entry = Buffer.alloc(ENTRY);
    entry.write(id, 0);
    entry.write(name, 12);
    entry.writeUInt32LE(4, 68);      // 卡片检查目录时大小不能是 0；这一条不会去下载
    Buffer.from(color, 'hex').copy(entry, 76);
    Buffer.from(glyph, 'base64').copy(entry, 80);
    return entry;
}

/** 全部应用按这个账号的顺序排好。顺序里没有的（刚发布的）放最后，已经没有的跳过。 */
function arrange(items, mine) {
    const order = new Map((mine?.order || []).map((id, i) => [id, i])), hidden = new Set(mine?.hidden || []);
    const at = item => order.get(item.id) ?? order.size;
    return items.map((item, i) => [item, i]).sort((a, b) => at(a[0]) - at(b[0]) || a[1] - b[1])
        .map(([item]) => ({ ...item, hidden: item.id !== ALWAYS && hidden.has(item.id) }));
}
const itemsFor = async abi => [...LOCALS.map(item => ({ ...item, local: true })), ...await published(abi)];
const ABI = 1;                       // 现在的固件用的（main/app_abi.h）

/** 该靠前的：关掉了、藏起来的不算。 */
async function favourites(username, mine, all) {
    if (mine?.often === false) return [];
    return (await habits.top(username)).filter(id => all.some(item => item.id === id && !item.hidden));
}
const known = id => /^[a-z0-9]{1,11}$/.test(id);
/** 卡片报来的打开记录，编号用 . 隔开。 */
const used = (username, text) => habits.used(username, String(text || '').split('.').filter(known).slice(0, 20));

/** 给网页的：items 按自己排的顺序，top 是现在自动靠前的。 */
async function load(username) {
    const mine = await mineOf(username), all = arrange(await itemsFor(ABI), mine);
    return {
        items: all.map(({ entry, ...item }) => ({ ...item, local: Boolean(item.local) })), top: await favourites(username, mine, all), often: mine?.often !== false,
        changed: Boolean(mine?.order), always: ALWAYS, max: habits.MAX
    };
}
/** order 和 hidden 都是编号；没提到的（别的窗口刚发布的）留在最后、照常显示。 */
async function save(username, { order, hidden } = {}) {
    if (!Array.isArray(order) || !Array.isArray(hidden)) throw failure(400, 'DESK_BAD', '顺序不对，请刷新后再试');
    const real = new Set((await itemsFor(ABI)).map(item => item.id));
    const clean = list => [...new Set(list.map(String))].filter(id => real.has(id));
    await write(username, mine => ({ ...mine, order: clean(order), hidden: clean(hidden).filter(id => id !== ALWAYS) }));
}
const setOften = (username, on) => write(username, mine => ({ ...mine, often: Boolean(on) }));
/** 顺序和隐藏恢复默认；常用靠前开没开不动。 */
const reset = username => write(username, mine => (mine?.often === false ? { often: false } : null));

/** 这个账号的目录：{ size, sha256, data? }。desk = 固件认识自带应用的那种条目。没有发布过返回 null。 */
async function catalog(username, abi, desk) {
    const info = await store.current(abi);
    if (!info) return null;
    const mine = await mineOf(username);
    const sorted = arrange(await itemsFor(abi), mine), top = await favourites(username, mine, sorted);
    if (!mine?.order && !top.length) return info;
    const all = [...top.map(id => sorted.find(item => item.id === id)), ...sorted.filter(item => !top.includes(item.id))];
    const rows = all.filter(item => !item.hidden && (desk || !item.local));
    if (rows.length > COUNT_MAX) throw new Error(`主界面放不下 ${rows.length} 个应用`);
    const head = Buffer.alloc(HEAD);
    head.writeUInt32LE(0x54414344, 0);
    head.writeUInt16LE(Number(abi), 4);
    head.writeUInt16LE(rows.length, 6);
    const data = Buffer.concat([head, ...rows.map(item => item.entry || localEntry(item))]);
    return { size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'), data };
}
/** 目录是现拼的，不存文件：卡片来取时再拼一次，对得上才给。 */
async function image(username, hash) {
    for (const desk of [true, false]) {
        const made = await catalog(username, ABI, desk);
        if (made?.data && made.sha256 === hash) return made.data;
    }
    return null;
}
/** 待机信息里的一行：卡片看到变了就马上来取新目录。 */
async function hint(username, abi) {
    const made = /^\d{1,4}$/.test(abi || '') ? await catalog(username, abi, true) : null;
    return made ? `D\t${made.sha256.slice(0, 16)}\n` : '';
}

module.exports = { ALWAYS, load, save, setOften, used, reset, catalog, image, hint };
