'use strict';
// 每张卡片常看哪些台：看得久的排在频道表前面。只记每个台看了多久，越早的越不算数。
const fsp = require('fs/promises');
const path = require('path');
const { getDataDir } = require('./tenant-context');
const { cardOf } = require('./device-web');

const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
const COUNT_FROM_MS = 30 * 1000;             // 路过的不算
const OFTEN_MS = 3 * 60 * 1000;              // 加起来看过这么久才算常看
const FRONT_MAX = 6;

const orders = new Map();                    // 设备 → 上次给它的顺序：换台时提前收的前后台要和它一致
let work = Promise.resolve();

const fileOf = () => path.join(getDataDir(), 'device-tv-habits.json');
async function load(file) {
    try { return JSON.parse(await fsp.readFile(file, 'utf8')) || {}; } catch (error) {
        if (error.code !== 'ENOENT') console.warn('[device] tv habits unreadable:', error.message);
        return {};
    }
}
const worth = ({ ms, at }, now) => ms * 0.5 ** (Math.max(0, now - at) / HALF_LIFE_MS);

/** 看完一个台记一笔。一笔一笔地写，不会互相盖掉。 */
function watched(device, id, ms, now = Date.now()) {
    if (!device || !(ms >= COUNT_FROM_MS)) return Promise.resolve();
    const file = fileOf();
    return work = work.then(async () => {
        const all = await load(file), mine = all[cardOf(device)] ||= {};
        mine[id] = { ms: Math.round((mine[id] ? worth(mine[id], now) : 0) + ms), at: now };
        await fsp.writeFile(`${file}.tmp`, JSON.stringify(all), { mode: 0o600 });
        await fsp.rename(`${file}.tmp`, file);
    }).catch(error => console.warn('[device] tv habits not saved:', error.message));
}

/** 常看的在前（最多 6 个，看得久的更前），其余照原来的顺序。often = false 时全照原来的。 */
async function order(device, ids, { often = true, now = Date.now() } = {}) {
    await work;
    const mine = (await load(fileOf()))[cardOf(device)] || {};
    const front = ids.filter(id => often && mine[id] && worth(mine[id], now) >= OFTEN_MS)
        .sort((a, b) => worth(mine[b], now) - worth(mine[a], now)).slice(0, FRONT_MAX);
    const sorted = [...front, ...ids.filter(id => !front.includes(id))];
    orders.set(device, sorted);
    return sorted;
}

module.exports = { watched, order, lastOrder: device => orders.get(device) };
