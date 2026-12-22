const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const { DATA_DIR, ensureDataDir } = require('./store');
const { REPORT_DATA_DIR, ensureReportDataDir } = require('./report-store');

function timestampForFile() {
    return new Date().toISOString().replace(/[:.]/g, '-');
}

function quoteSqlString(value) {
    return `'${String(value).replace(/'/g, "''")}'`;
}

function closeDb(db) {
    return new Promise((resolve, reject) => {
        db.close(err => err ? reject(err) : resolve());
    });
}

async function withDatabase(dbPath, fn) {
    const db = await new Promise((resolve, reject) => {
        const handle = new sqlite3.Database(dbPath, sqlite3.OPEN_READWRITE, err => {
            if (err) return reject(err);
            handle.configure('busyTimeout', 5000);
            handle.run('PRAGMA busy_timeout = 5000', () => resolve(handle));
        });
    });

    try {
        return await fn(db);
    } finally {
        await closeDb(db).catch(() => {});
    }
}

function all(db, sql) {
    return new Promise((resolve, reject) => {
        db.all(sql, (err, rows) => err ? reject(err) : resolve(rows));
    });
}

function exec(db, sql) {
    return new Promise((resolve, reject) => {
        db.exec(sql, err => err ? reject(err) : resolve());
    });
}

const STAMP_FILENAME = '.sqlite-integrity-stamps.json';
const DEFAULT_DEFER_THRESHOLD_BYTES = 16 * 1024 * 1024;

function stampPathFor(dbPath) {
    return path.join(path.dirname(dbPath), STAMP_FILENAME);
}

function readIntegrityStamps(dbPath) {
    try {
        const raw = fs.readFileSync(stampPathFor(dbPath), 'utf8');
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
        return {};
    }
}

function writeIntegrityStamp(dbPath, entry) {
    try {
        const file = stampPathFor(dbPath);
        const stamps = readIntegrityStamps(dbPath);
        stamps[path.basename(dbPath)] = entry;
        const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(stamps, null, 2), 'utf8');
        fs.renameSync(tmp, file);
    } catch (_) {
        // Non-critical optimization cache; ignore write errors.
    }
}

function getDbFileSignature(dbPath) {
    const stat = fs.statSync(dbPath);
    let walSize = 0;
    try {
        const walPath = `${dbPath}-wal`;
        if (fs.existsSync(walPath)) walSize = fs.statSync(walPath).size;
    } catch (_) {}
    return { size: stat.size, mtimeMs: Math.trunc(stat.mtimeMs), walSize };
}

async function fastProbe(dbPath) {
    let db = null;
    try {
        db = await new Promise((resolve, reject) => {
            const handle = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY, err => {
                if (err) return reject(err);
                handle.configure('busyTimeout', 3000);
                resolve(handle);
            });
        });
        await all(db, 'SELECT count(*) AS cnt FROM sqlite_master');
        await all(db, 'PRAGMA page_count');
        return { ok: true };
    } catch (err) {
        return { ok: false, error: err.message || String(err) };
    } finally {
        if (db) await closeDb(db).catch(() => {});
    }
}

async function integrityCheck(dbPath, options = {}) {
    const pragma = options.quick === true ? 'PRAGMA quick_check(1)' : 'PRAGMA integrity_check';
    const rows = await withDatabase(dbPath, db => all(db, pragma));
    const messages = rows
        .map(row => row.integrity_check || row.quick_check || row[Object.keys(row)[0]])
        .filter(Boolean);
    return {
        ok: messages.length === 1 && messages[0] === 'ok',
        messages
    };
}

async function vacuumInto(sourcePath, targetPath) {
    await withDatabase(sourcePath, db => exec(db, `VACUUM INTO ${quoteSqlString(targetPath)}`));
}

async function repairSqliteFile({ label, dbPath, quickCheck = false, skipIfUnchanged = false, deferIfLargerThan = 0 }) {
    if (!fs.existsSync(dbPath)) {
        return { label, dbPath, status: 'missing' };
    }

    const stat = fs.statSync(dbPath);
    if (!stat.isFile() || stat.size === 0) {
        return { label, dbPath, status: 'skipped-empty' };
    }

    const sig = getDbFileSignature(dbPath);
    if (skipIfUnchanged && sig.walSize === 0) {
        const stamp = readIntegrityStamps(dbPath)[path.basename(dbPath)];
        if (stamp && stamp.size === sig.size && stamp.mtimeMs === sig.mtimeMs && stamp.walSize === 0) {
            const probe = await fastProbe(dbPath);
            if (probe.ok) {
                return { label, dbPath, status: 'cached-ok' };
            }
        }
    }

    if (deferIfLargerThan > 0 && stat.size >= deferIfLargerThan) {
        const probe = await fastProbe(dbPath);
        if (probe.ok) {
            return { label, dbPath, status: 'deferred', size: stat.size, quickCheck };
        }
    }

    const before = await integrityCheck(dbPath, { quick: quickCheck });
    if (before.ok) {
        writeIntegrityStamp(dbPath, { ...getDbFileSignature(dbPath), checkedAt: new Date().toISOString() });
        return { label, dbPath, status: 'ok' };
    }

    const backupDir = path.join(path.dirname(dbPath), 'backups');
    fs.mkdirSync(backupDir, { recursive: true });

    const stamp = timestampForFile();
    const base = path.basename(dbPath, '.db');
    const backupPath = path.join(backupDir, `${base}-before-auto-repair-${stamp}.db`);
    const repairedPath = path.join(backupDir, `${base}-auto-repaired-${stamp}.db`);

    fs.copyFileSync(dbPath, backupPath);
    for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(`${dbPath}${suffix}`)) fs.copyFileSync(`${dbPath}${suffix}`, `${backupPath}${suffix}`);
    }
    if (fs.existsSync(repairedPath)) fs.unlinkSync(repairedPath);

    await vacuumInto(dbPath, repairedPath);
    const repaired = await integrityCheck(repairedPath);
    if (!repaired.ok) {
        return {
            label,
            dbPath,
            status: 'repair-failed',
            backupPath,
            repairedPath,
            before: before.messages,
            repaired: repaired.messages
        };
    }

    fs.rmSync(`${dbPath}-wal`, { force: true });
    fs.rmSync(`${dbPath}-shm`, { force: true });
    fs.copyFileSync(repairedPath, dbPath);
    const after = await integrityCheck(dbPath);
    if (!after.ok) {
        return {
            label,
            dbPath,
            status: 'replace-failed',
            backupPath,
            repairedPath,
            before: before.messages,
            after: after.messages
        };
    }

    writeIntegrityStamp(dbPath, { ...getDbFileSignature(dbPath), checkedAt: new Date().toISOString() });
    return {
        label,
        dbPath,
        status: 'repaired',
        backupPath,
        repairedPath,
        before: before.messages
    };
}

async function repairStartupDatabases(options = {}) {
    ensureDataDir();
    ensureReportDataDir();

    const deferLarge = options.deferLarge === true;
    const largeThresholdBytes = Number(options.largeThresholdBytes) > 0
        ? Number(options.largeThresholdBytes)
        : DEFAULT_DEFER_THRESHOLD_BYTES;
    const skipIfUnchanged = options.skipIfUnchanged !== false;

    const databases = [
        { label: 'tools', dbPath: path.join(DATA_DIR, 'tools.db'), quickCheck: true },
        { label: 'requirements', dbPath: path.join(DATA_DIR, 'requirements.db'), quickCheck: true },
        { label: 'chat-history', dbPath: path.join(DATA_DIR, 'chat-history.db'), quickCheck: true },
        { label: 'report', dbPath: path.join(REPORT_DATA_DIR, 'report.db'), quickCheck: true }
    ];

    const checkOne = async item => {
        try {
            const startedAt = Date.now();
            const result = await repairSqliteFile({
                ...item,
                skipIfUnchanged,
                deferIfLargerThan: deferLarge ? largeThresholdBytes : 0
            });
            const elapsedMs = Date.now() - startedAt;
            if (result.status === 'repaired') {
                console.warn(`[sqlite-repair] ${item.label} database repaired (${elapsedMs}ms). backup=${result.backupPath}`);
            } else if (result.status && result.status.endsWith('failed')) {
                console.error(`[sqlite-repair] ${item.label} database repair failed: ${JSON.stringify(result)}`);
            } else if (result.status === 'deferred') {
                console.log(`[sqlite-repair] ${item.label} database fast-probe ok (${elapsedMs}ms, ${(result.size / 1024 / 1024).toFixed(1)}MB), full quick_check deferred`);
            } else if (result.status === 'ok' || result.status === 'cached-ok') {
                console.log(`[sqlite-repair] ${item.label} database ${result.status} (${elapsedMs}ms)`);
            }
            return result;
        } catch (err) {
            console.error(`[sqlite-repair] ${item.label} database check failed:`, err);
            return {
                ...item,
                status: 'error',
                error: err.message || String(err)
            };
        }
    };

    return Promise.all(databases.map(checkOne));
}

function scheduleDeferredIntegrityChecks(results = [], { delayMs = 15000 } = {}) {
    const deferred = (Array.isArray(results) ? results : []).filter(item => item && item.status === 'deferred' && item.dbPath);
    if (!deferred.length) return null;
    const timer = setTimeout(async () => {
        for (const item of deferred) {
            try {
                const startedAt = Date.now();
                const checked = await integrityCheck(item.dbPath, { quick: true });
                const elapsedMs = Date.now() - startedAt;
                if (checked.ok) {
                    writeIntegrityStamp(item.dbPath, { ...getDbFileSignature(item.dbPath), checkedAt: new Date().toISOString() });
                    console.log(`[sqlite-repair] Background quick_check ok for ${item.label} (${elapsedMs}ms)`);
                } else {
                    console.warn(`[sqlite-repair] Background quick_check flagged ${item.label} (${elapsedMs}ms): ${checked.messages.slice(0, 3).join('; ')}`);
                }
            } catch (err) {
                console.warn(`[sqlite-repair] Background quick_check skipped for ${item.label}:`, err.message || err);
            }
        }
    }, Math.max(0, Number(delayMs) || 0));
    if (timer.unref) timer.unref();
    return timer;
}

module.exports = {
    repairStartupDatabases,
    repairSqliteFile,
    integrityCheck,
    fastProbe,
    scheduleDeferredIntegrityChecks,
    readIntegrityStamps,
    writeIntegrityStamp
};
