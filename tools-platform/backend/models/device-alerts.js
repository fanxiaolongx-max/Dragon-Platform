'use strict';
// 硬件设备的主动提醒（控制库 device_alerts）：设备空闲时读 /api/device/status 顺带拿到下一条没看过的，
// 响一声并显示标题，按 OK 再读正文。来源：定时指令执行完、网页上跑了很久的对话结束、磁盘将满、Agent 额度将尽。
// 只给有可用设备钥匙的账号记；一天前的不再提醒。协议见 docs/device-voice.md。
const { run, get, all } = require('./control-db');
const keys = require('./device-keys-repository');
const voice = require('./device-voice');

const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_WAITING = 5;               // 睡了很久再醒来，只补最近几条
const TITLE_BYTES = 90;              // 设备端缓冲区上限
const BODY_MAX = 600;
const LONG_CHAT_MS = 2 * 60 * 1000;
const DISK_FULL = 95;
const QUOTA_LOW = 10;

let ready = null;
const ensureReady = () => ready ||= (async () => {
    await keys.ensureReady();
    await run(`CREATE TABLE IF NOT EXISTS device_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        dedupe TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL
    )`);
    // 只给某一台设备的提醒；空字符串表示这个账号的所有设备
    if (!(await all('PRAGMA table_info(device_alerts)')).some(column => column.name === 'device_id')) {
        await run("ALTER TABLE device_alerts ADD COLUMN device_id TEXT NOT NULL DEFAULT ''");
    }
    await run('CREATE INDEX IF NOT EXISTS idx_device_alerts_username ON device_alerts(username, id)');
})().catch(error => { ready = null; throw error; });

/** 按 UTF-8 字节截断，不切断字符；去掉设备字库里没有的表情符号。 */
function clip(text, bytes) {
    const clean = String(text ?? '').replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '').replace(/\s+/g, ' ').trim();
    let out = '';
    for (const ch of clean) {
        if (Buffer.byteLength(out + ch) > bytes) return out;
        out += ch;
    }
    return out;
}

/** 记一条提醒，deviceId 为空时发给账号的所有设备；repeatMs 内有过同一个 dedupe 就跳过。返回新提醒的 id，跳过返回 0。 */
async function add({ username, deviceId = '', title, body = '', dedupe = '', repeatMs = 0, now = Date.now() }) {
    await ensureReady();
    const device = await get(`SELECT id FROM device_keys WHERE username = ? AND (? = '' OR id = ?) AND revoked_at IS NULL AND disabled_at IS NULL LIMIT 1`, [String(username || ''), deviceId, deviceId]);
    const head = clip(title, TITLE_BYTES);
    if (!device || !head) return 0;
    if (dedupe && repeatMs && await get('SELECT id FROM device_alerts WHERE username = ? AND dedupe = ? AND created_at > ? LIMIT 1', [username, dedupe, now - repeatMs])) return 0;
    await run('DELETE FROM device_alerts WHERE created_at < ?', [now - 7 * KEEP_MS]);
    const result = await run('INSERT INTO device_alerts (username, device_id, dedupe, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [username, deviceId, dedupe, head, voice.plainText(String(body || '')).slice(0, BODY_MAX), now]);
    return result.lastID;
}

/** 这台设备下一条没看过的（旧的在前）；没有返回 null。 */
async function next({ username, deviceId = '', seen = 0, now = Date.now() }) {
    await ensureReady();
    const rows = await all(`SELECT id, title FROM device_alerts WHERE username = ? AND device_id IN ('', ?) AND id > ? AND created_at > ? ORDER BY id DESC LIMIT ?`,
        [username, deviceId, Number(seen) || 0, now - KEEP_MS, MAX_WAITING]);
    return rows.length ? { ...rows.at(-1), waiting: rows.length } : null;
}

async function find({ username, deviceId = '', id }) {
    await ensureReady();
    return await get(`SELECT id, title, body FROM device_alerts WHERE username = ? AND device_id IN ('', ?) AND id = ?`, [username, deviceId, Number(id) || 0]) || null;
}

/** 设备读待机信息时顺便检查：磁盘将满每天最多一次，额度将尽每 5 小时（每周额度每天）最多一次。 */
async function checkStatus(username, { agents = [], meters = [] }) {
    for (const { name, used } of meters) {
        if (['CPU', '内存'].includes(name) || used < DISK_FULL) continue;
        await add({ username, title: `${name}快满了，已用 ${used}%`, body: `${name}已经用了 ${used}%，建议清理一下。`, dedupe: `disk:${name}`, repeatMs: KEEP_MS });
    }
    for (const { name, five, week, reset } of agents) {
        const weekly = week >= 0 && week <= QUOTA_LOW;
        if (!weekly && !(five >= 0 && five <= QUOTA_LOW)) continue;
        const left = weekly ? week : five;
        const scope = weekly ? '本周' : '5 小时';
        await add({
            username, title: `${name} ${scope}额度剩 ${left}%`, body: `${name} 的${scope}额度只剩 ${left}%${reset ? `，${reset} 恢复` : ''}。`,
            dedupe: `quota:${name}:${weekly ? 'week' : 'five'}`, repeatMs: weekly ? KEEP_MS : 5 * 60 * 60 * 1000
        });
    }
}

/** 网页上跑了很久的对话结束时提醒；设备自己的对话、手动停止的不提醒。 */
async function chatFinished(live, now = Date.now()) {
    if (live.origin || live.stopRequested || now - live.startedAt < LONG_CHAT_MS) return 0;
    const done = live.events.findLast(event => event.type === 'done');
    const failed = live.events.findLast(event => event.type === 'error');
    if (!done && !failed) return 0;
    return add({
        username: live.owner, title: `${done ? '对话完成' : '对话出错'}：${live.question}`,
        body: done ? done.reply || '已经完成，请到网页查看。' : String(failed.error || ''), dedupe: `chat:${live.id}`, now
    });
}

const quiet = work => Promise.resolve().then(work).catch(error => console.warn('[device] alert failed:', error.message));

module.exports = { add, next, find, checkStatus, chatFinished, quiet, clip, LONG_CHAT_MS };
