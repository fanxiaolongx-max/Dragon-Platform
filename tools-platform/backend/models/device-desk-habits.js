'use strict';
// 卡片主界面上常用的应用自动靠前（device-desk.js 用）。要用一阵子才变，免得图标到处跑：
//   按“有几天用过”算，一天只算一次，一次打开很多回也没用；14 天减半。
//   两周里至少 3 天用过才靠前，最多 4 个；很久不用了才让出位置，后来的要明显更常用才能挤掉前面的。
//   一天最多变一次（凌晨 4 点以后），已经靠前的位置不动。
const fsp = require('fs/promises');
const path = require('path');
const { getDataDir } = require('./tenant-context');

const MAX = 4, KEEP_DAYS = 60, ENTER_DAYS = 3, ENTER_WITHIN = 14, HALF = 14, LEAVE = 0.8, BEAT = 1.5, APPS_MAX = 100;
const fileOf = () => path.join(getDataDir(), 'device-desk-habits.json');
/** 第几天；半夜用的算前一天。 */
const dayOf = now => { const d = new Date(now - 4 * 3600 * 1000); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); };

async function readAll(file) {
    try { return JSON.parse(await fsp.readFile(file, 'utf8')) || {}; } catch (error) {
        if (error.code === 'ENOENT') return {};
        throw error;
    }
}
let work = Promise.resolve();
/** 排着队改；edit 返回 false 表示没有变化，不写。 */
function change(username, edit) {
    const file = fileOf();
    const task = work.then(async () => {
        const all = await readAll(file), mine = Object.hasOwn(all, username) ? all[username] : { days: {}, top: [], day: 0 };
        if (edit(mine) === false) return mine;
        all[username] = mine;
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(`${file}.tmp`, JSON.stringify(all), { mode: 0o600 });
        await fsp.rename(`${file}.tmp`, file);
        return mine;
    });
    work = task.catch(() => {});
    return task;
}

/** 新的一天：today 之前的用法 + 现在靠前的 → 该靠前的。 */
function choose(days, top, today) {
    const score = id => (days[id] || []).reduce((sum, day) => sum + (day < today ? 0.5 ** ((today - day) / HALF) : 0), 0);
    const next = top.filter(id => score(id) >= LEAVE);
    const fresh = Object.keys(days).filter(id => !next.includes(id) && days[id].filter(day => day < today && today - day <= ENTER_WITHIN).length >= ENTER_DAYS)
        .sort((a, b) => score(b) - score(a) || (a < b ? -1 : 1));
    for (const id of fresh) {
        if (next.length < MAX) { next.push(id); continue; }
        const weak = next.reduce((a, b) => (score(b) < score(a) ? b : a));
        if (score(id) < score(weak) * BEAT) break;
        next[next.indexOf(weak)] = id;
    }
    return next;
}
const roll = (mine, today) => {
    if (mine.day === today) return false;
    for (const [id, list] of Object.entries(mine.days)) {
        mine.days[id] = list.filter(day => today - day <= KEEP_DAYS);
        if (!mine.days[id].length) delete mine.days[id];
    }
    mine.top = choose(mine.days, mine.top, today);
    mine.day = today;
};

/** 卡片打开过这些应用。 */
const used = (username, ids, now = Date.now()) => change(username, mine => {
    const today = dayOf(now);
    let changed = roll(mine, today) !== false;
    for (const id of ids) {
        const list = Object.hasOwn(mine.days, id) ? mine.days[id] : null;
        if (list?.at(-1) === today || (!list && Object.keys(mine.days).length >= APPS_MAX)) continue;
        mine.days[id] = [...list || [], today];
        changed = true;
    }
    return changed;
});
/** 现在该排在最前的，先后就是显示的先后。 */
async function top(username, now = Date.now()) {
    const all = await readAll(fileOf());
    if (!Object.hasOwn(all, username)) return [];
    if (all[username].day === dayOf(now)) return all[username].top;
    return (await change(username, mine => roll(mine, dayOf(now)))).top;
}

module.exports = { MAX, used, top, choose, dayOf };
