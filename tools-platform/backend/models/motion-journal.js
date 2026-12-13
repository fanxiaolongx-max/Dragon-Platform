const db = require('./app-db');
const known = new Set(require('../builtin-tools/motion-journal/exercises.json').map(item => item.id));

function validDay(day) {
    return typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) && new Date(day + 'T00:00:00Z').toJSON()?.slice(0, 10) === day;
}
const number = (value, max, integer = false) => Number.isFinite(value) && value >= 0 && value <= max && (!integer || Number.isInteger(value));
function onlyKeys(value, keys) {
    return value && typeof value === 'object' && Object.keys(value).every(key => keys.includes(key));
}
function validEntry(entry) {
    if (!onlyKeys(entry, ['sleep', 'weight', 'minutes', 'note', 'moves', 'fatigue', 'fingerSoreness']) || !Array.isArray(entry.moves) || entry.moves.length > 50) return false;
    const { moves, sleep, weight, minutes, note } = entry;
    return ['fatigue','fingerSoreness'].every(k=>entry[k] == null || number(entry[k],10,true))
        && (sleep === null || number(sleep, 24)) && (weight === null || number(weight, 600))
        && (minutes === null || number(minutes, 1440, true)) && typeof note === 'string' && note.length <= 500
        && moves.every(move => onlyKeys(move, ['id', 'sets']) && known.has(move.id) && Array.isArray(move.sets) && move.sets.length <= 50
            && move.sets.every(set => onlyKeys(set, ['kg', 'reps']) && number(set.reps, 999, true) && set.reps > 0 && number(set.kg, 1500)));
}
async function ready() {
    await db.run(`CREATE TABLE IF NOT EXISTS motion_journal_device_days (
        owner TEXT NOT NULL, day TEXT NOT NULL, revision INTEGER NOT NULL, entry TEXT NOT NULL,
        PRIMARY KEY (owner, day))`);
}
async function week(owner, start, end) {
    await ready();
    const rows = await db.all('SELECT day, revision, entry FROM motion_journal_device_days WHERE owner = ? AND day BETWEEN ? AND ? ORDER BY day', [owner, start, end]);
    const days = new Map(rows.map(row => [row.day, { ...row, entry:JSON.parse(row.entry) }]));
    const {values} = await readStudio(owner);
    let logs;
    try { logs=JSON.parse(values.apex_sa_logs_v7 || '[]'); } catch { logs=[]; }
    const positive=value=>Number.isFinite(value) && value>=0 ? value : 0;
    for (const log of Array.isArray(logs)?logs:[]) {
        if (!log || log.is_demo || !validDay(log.date) || log.date<start || log.date>end) continue;
        const day = days.get(log.date) || {day:log.date, revision:0, entry:{moves:[], note:'', sleep:null, weight:null, minutes:null}};
        const total = day.studio || {sessions:0, sets:0, minutes:0, volume:0};
        total.sessions++;
        total.minutes+=positive(log.duration_min);
        total.volume+=positive(log.tonnage_kg);
        for(const item of Array.isArray(log.entries)?log.entries:[]) total.sets+=positive(item?.sets);
        day.studio=total;days.set(log.date,day);
    }
    return [...days.values()].sort((a,b)=>a.day.localeCompare(b.day));
}
async function save(owner, day, revision, entry) {
    await ready();
    const data = JSON.stringify(entry);
    const result = revision === 0
        ? await db.run('INSERT INTO motion_journal_device_days VALUES (?, ?, 1, ?) ON CONFLICT(owner, day) DO NOTHING', [owner, day, data])
        : await db.run('UPDATE motion_journal_device_days SET entry = ?, revision = revision + 1 WHERE owner = ? AND day = ? AND revision = ?', [data, owner, day, revision]);
    return result.changes ? revision + 1 : null;
}

async function studioTable() {
    await db.run(`CREATE TABLE IF NOT EXISTS motion_journal_studios (
        owner TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL)`);
}
async function readStudio(owner) {
    await studioTable();
    const row = await db.get('SELECT revision, payload FROM motion_journal_studios WHERE owner = ?', [owner]);
    return row ? { revision: row.revision, values: JSON.parse(row.payload) } : { revision: 0, values: {} };
}
async function writeStudio(owner, revision, values) {
    await studioTable();
    const payload = JSON.stringify(values);
    const result = revision
        ? await db.run('UPDATE motion_journal_studios SET payload = ?, revision = revision + 1 WHERE owner = ? AND revision = ?', [payload, owner, revision])
        : await db.run('INSERT INTO motion_journal_studios VALUES (?, 1, ?) ON CONFLICT(owner) DO NOTHING', [owner, payload]);
    return result.changes ? revision + 1 : null;
}

async function hints(owner, day, exercise) {
    await ready();
    if (exercise) {
        const last = await db.get(`SELECT d.day, json_extract(m.value,'$.sets[#-1]') AS last_set
            FROM motion_journal_device_days AS d, json_each(d.entry,'$.moves') AS m
            WHERE d.owner=? AND d.day<=? AND json_extract(m.value,'$.id')=? AND json_array_length(m.value,'$.sets')>0
            ORDER BY d.day DESC, m.key DESC LIMIT 1`, [owner, day, exercise]);
        return last ? { day:last.day, set:JSON.parse(last.last_set) } : {};
    }
    const result = {};
    for (const key of ['sleep','weight','minutes']) {
        const last = await db.get(`SELECT day,json_extract(entry,?) AS value FROM motion_journal_device_days
            WHERE owner=? AND day<? AND json_extract(entry,?) IS NOT NULL ORDER BY day DESC LIMIT 1`,
        ['$.'+key, owner, day, '$.'+key]);
        if(last) result[key]=last;
    }
    return result;
}

async function transferTable() {
    await db.run(`CREATE TABLE IF NOT EXISTS motion_journal_transfers (
        digest TEXT PRIMARY KEY, owner TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL, payload TEXT NOT NULL)`);
    await db.run('DELETE FROM motion_journal_transfers WHERE expires<=?', [Date.now()]);
}
async function offer(owner, digest, payload) {
    await transferTable();
    await db.run(`INSERT INTO motion_journal_transfers VALUES (?, ?, ?, ?) ON CONFLICT(owner) DO UPDATE SET
        digest=excluded.digest, expires=excluded.expires, payload=excluded.payload`,[digest,owner,Date.now()+600000,JSON.stringify(payload)]);
}
async function receive(digest) {
    await transferTable();
    const row=await db.get('DELETE FROM motion_journal_transfers WHERE digest=? AND expires>? RETURNING payload',[digest,Date.now()]);
    return row ? JSON.parse(row.payload) : null;
}

async function membership(owner, {day, tier} = {}) {
    await db.run(`CREATE TABLE IF NOT EXISTS motion_journal_membership (
        owner TEXT PRIMARY KEY, tier TEXT NOT NULL DEFAULT 'basic', shown_day TEXT)`);
    if (tier) {
        await db.run(`INSERT INTO motion_journal_membership(owner,tier) VALUES(?,?)
            ON CONFLICT(owner) DO UPDATE SET tier=excluded.tier`, [owner,tier]);
    }
    if (day) {
        const first = await db.get(`INSERT INTO motion_journal_membership(owner,shown_day) VALUES(?,?)
            ON CONFLICT(owner) DO UPDATE SET shown_day=excluded.shown_day
            WHERE shown_day IS NOT excluded.shown_day RETURNING tier`, [owner,day]);
        if (first) return {tier:first.tier,show:true};
    }
    const row = await db.get('SELECT tier FROM motion_journal_membership WHERE owner=?',[owner]);
    return {tier:row?.tier || 'basic',show:false};
}

module.exports = { membership, validDay, validEntry, week, save, readStudio, writeStudio, hints, offer, receive };
