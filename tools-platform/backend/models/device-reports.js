'use strict';
// 硬件设备异常重启后的出错记录（控制库 device_reports）：设备下次联网时把重启原因、出错地址和最后一段日志传上来
// （POST /api/device/report）。只有设备的主人能看：网页「设置 › 硬件设备」或 scripts/device-key.js reports。
const { run, all } = require('./control-db');
const keys = require('./device-keys-repository');

const MAX_BYTES = 4096;
const KEEP = 20;                                 // 每台设备留最近几条
const SAME_MS = 60 * 1000;                       // 设备没收到回答会重传同一份

let ready = null;
const ensureReady = () => ready ||= (async () => {
    await keys.ensureReady();
    await run(`CREATE TABLE IF NOT EXISTS device_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id TEXT NOT NULL,
        username TEXT NOT NULL,
        kind TEXT NOT NULL,
        version TEXT NOT NULL,
        build TEXT NOT NULL,
        uptime_s INTEGER NOT NULL,
        reason TEXT NOT NULL,
        trace TEXT NOT NULL,
        log TEXT NOT NULL,
        created_at INTEGER NOT NULL
    )`);
    await run('CREATE INDEX IF NOT EXISTS idx_device_reports_device ON device_reports(device_id, id)');
})().catch(error => { ready = null; throw error; });

/** 内存里留下来的日志可能有颜色代码和坏字节；万一带着钥匙也不能存。 */
function clean(bytes) {
    return Buffer.from(bytes).toString('utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
        .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\ufffd]/g, '').replace(/dck_[\w-]+/g, 'dck_…');
}

/** 第一行：类型、版本、构建标识、运行秒数（制表符分隔）；第二行：原因；第三行：地址；空一行后是日志。看不懂返回 null。 */
function parse(bytes) {
    const [head, reason = '', trace = '', , ...log] = clean(bytes).split('\n');
    const [kind, version, build, uptime] = head.split('\t');
    if (!kind || !version || !/^[0-9a-f]{1,16}$/.test(build || '') || !/^\d{1,10}$/.test(uptime || '')) return null;
    return {
        kind: kind.slice(0, 20), version: version.slice(0, 32), build, uptimeS: Number(uptime), reason: reason.trim().slice(0, 200),
        trace: /^mcause=[0-9a-f]+ mtval=[0-9a-f]+( [0-9a-f]{8})*$/.test(trace) ? trace : '', log: log.join('\n').trim()
    };
}

async function add({ device, username, bytes, now = Date.now() }) {
    const report = parse(bytes);
    if (!report) return 0;
    await ensureReady();
    const [last] = await all('SELECT * FROM device_reports WHERE device_id = ? ORDER BY id DESC LIMIT 1', [device.id]);
    if (last && now - last.created_at < SAME_MS && last.trace === report.trace && last.log === report.log) return last.id;
    const result = await run(`INSERT INTO device_reports (device_id, username, kind, version, build, uptime_s, reason, trace, log, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [device.id, username, report.kind, report.version, report.build, report.uptimeS, report.reason, report.trace, report.log, now]);
    await run('DELETE FROM device_reports WHERE device_id = ? AND id NOT IN (SELECT id FROM device_reports WHERE device_id = ? ORDER BY id DESC LIMIT ?)', [device.id, device.id, KEEP]);
    return result.lastID;
}

/** 只列本人的；deviceId 为空时列出所有设备的，新的在前。 */
async function list({ username, deviceId = '' }) {
    await ensureReady();
    const rows = await all(`SELECT * FROM device_reports WHERE username = ? AND (? = '' OR device_id = ?) ORDER BY id DESC LIMIT 100`, [String(username || ''), deviceId, deviceId]);
    return rows.map(row => ({
        id: row.id, deviceId: row.device_id, at: row.created_at, kind: row.kind, version: row.version, build: row.build,
        uptimeS: row.uptime_s, reason: row.reason, trace: row.trace, log: row.log
    }));
}

/** 设备 ID → 有几条。 */
async function counts(username) {
    await ensureReady();
    const rows = await all('SELECT device_id, COUNT(*) AS count FROM device_reports WHERE username = ? GROUP BY device_id', [String(username || '')]);
    return new Map(rows.map(row => [row.device_id, Number(row.count)]));
}

async function removeDevice(deviceId) {
    await ensureReady();
    await run('DELETE FROM device_reports WHERE device_id = ?', [deviceId]);
}

module.exports = { MAX_BYTES, KEEP, parse, add, list, counts, removeDevice };
