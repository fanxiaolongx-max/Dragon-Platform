const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'proactive-digest-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
const sqlite3 = require('../backend/node_modules/sqlite3');
const { next, record, buildDigest, readHabits, timing, localClock } = require('../backend/models/proactive-digest');
const { getMetricChanges } = require('../backend/models/ai-report-analysis-service');

const NOW = Date.parse('2026-10-12T09:00:00Z');
const row = (metric, group, previousActual, actual, target, extra = {}) => ({
    metric, group, previousActual, actual, target, weight: 1, failing: true, previousFailing: true, manual: false, ...extra
});
const metrics = (rows, createdAt = '2026-10-10 09:38:28') => ({ available: true, snapshot: { snapshotId: 'now', month: 9, createdAt }, rows });
const none = readHabits([]);
const ticket = (id, daysUntilDue, owner = '张三 00123456') => ({ id, owner, daysUntilDue, dueDate: '2026-10-13T00:00:00Z', status: 'upcoming' });
const event = (name, date, hour = 10, topics = []) => ({ event: name, date, hour, topics, digestId: 'a' });

test('merges changes, tasks and good news into one short reminder', () => {
    const digest = buildDigest({ now: NOW, habits: none, followups: { snapshot: { rowId: 42 }, items: [ticket('SECRET-1', 1), ticket('SECRET-2', 1, '李四'), ticket('SECRET-3', 6)] }, metrics: metrics([
        row('稽查', 'TE', '84%', '71%', '≥ 80%', { previousFailing: false }),
        row('拦截', 'ORG', '10', '51', '≤ 50', { previousFailing: false }),
        row('收编', 'ET', '11%', '11%', '≥ 55%'), row('收编', 'VDF', '39%', '39%', '≥ 55%'),
        row('整改', 'ET', '79%', '93%', '≥ 80%', { failing: false })
    ]) });
    assert.deepEqual(digest.points.map(point => point.text), [
        '2 单一天内到期（张三等 2 人）', '稽查 84% → 71%，目标 80%（TE）', '拦截 10 → 51，上限 50（ORG）'
    ]);
    assert.equal(digest.urgent, true);
    assert.equal(digest.taskRef, `[expedite:42:${NOW}:1]`);
    assert.doesNotMatch(JSON.stringify(digest), /SECRET-|00123456/);
});

test('mentions what recovered next to what slipped', () => {
    const digest = buildDigest({ now: NOW, habits: none, metrics: metrics([
        row('稽查', 'TE', '84%', '71%', '≥ 80%', { previousFailing: false }), row('整改', 'ET', '79%', '93%', '≥ 80%', { failing: false })
    ]) });
    assert.match(digest.headline, /1 项.*达标.*1 项追回来了/);
});

test('says an old report is old and never presents its tasks as still due', () => {
    const digest = buildDigest({ now: Date.parse('2026-12-28T09:00:00Z'), habits: none, followups: { items: [ticket('1', 1)] }, metrics: metrics([row('稽查', 'TE', '84%', '71%', '≥ 80%')]) });
    assert.match(digest.headline, /10 月 10 日/);
    assert.doesNotMatch(JSON.stringify(digest), /到期/);
    assert.equal(digest.urgent, false);
});

test('says nothing when every metric is on target', () => {
    assert.equal(buildDigest({ now: NOW, habits: none, followups: { items: [] }, metrics: metrics([row('稽查', 'TE', '1', '2', '≥ 1', { failing: false })]) }), null);
});

test('topics a person opens move up, topics they push away move down, and the id stays the same', () => {
    const source = metrics(['甲', '乙', '丙', '丁'].map(name => row(name, 'TE', '5', '5', '≥ 10')));
    const plain = buildDigest({ now: NOW, habits: none, metrics: source });
    const learned = buildDigest({ now: NOW, metrics: source, habits: readHabits([event('opened', '2026-10-01', 10, ['丁']), event('less', '2026-10-05', 10, ['乙'])]) });
    assert.equal(learned.points[0].topic, '丁');
    assert.ok(!learned.points.some(point => point.topic === '乙'));
    assert.equal(learned.id, plain.id);
});

test('ignored reminders become rarer and opened ones frequent again', () => {
    const ignored = Array.from({ length: 6 }, () => event('ignored', '2026-10-01'));
    assert.equal(none.intervalDays, 1);
    assert.equal(readHabits(ignored).intervalDays, 7);
    assert.equal(readHabits([...ignored, event('opened', '2026-10-02')]).intervalDays, 2);
    assert.equal(readHabits([event('less', '2026-10-01')]).intervalDays, 3);
});

test('speaks once a day, in waking hours, around the time the person usually reads', () => {
    const at = (events, hour, date = '2026-10-12') => timing(events, readHabits(events), { date, hour });
    assert.equal(at([], 10), '');
    assert.equal(at([], 3), 'quiet-hours');
    assert.equal(at([event('shown', '2026-10-12')], 15), 'already-today');
    assert.equal(at([event('shown', '2026-10-11'), event('less', '2026-10-11')], 10), 'spacing');
    const afternoon = [14, 15, 14].map((hour, index) => event('opened', `2026-10-0${index + 1}`, hour));
    assert.equal(at(afternoon, 9), 'before-usual-hour');
    assert.equal(at(afternoon, 14), '');
    const night = [event('opened', '2026-10-01', 23), event('opened', '2026-10-02', 23)];
    assert.equal(at(night, 23), '', 'a night owl is not blocked by quiet hours');
});

test('browser clock is trusted only within a day of the server', () => {
    assert.deepEqual(localClock({ date: '2026-10-13', hour: '1' }, NOW), { date: '2026-10-13', hour: 1 });
    assert.notEqual(localClock({ date: '2030-01-01', hour: 99 }, NOW).date, '2030-01-01');
});

test('end to end: compares snapshots, claims once per day per person and does not repeat itself', async () => {
    fs.mkdirSync(process.env.TOOLS_REPORT_DATA_DIR, { recursive: true });
    const db = new sqlite3.Database(path.join(process.env.TOOLS_REPORT_DATA_DIR, 'report.db'));
    const sql = (text, args = []) => new Promise((resolve, reject) => db.run(text, args, error => error ? reject(error) : resolve()));
    await sql('CREATE TABLE ReportSnapshots (id INTEGER PRIMARY KEY, snapshot_id TEXT, month INTEGER, created_at TEXT, raw_data_json TEXT)');
    await sql('CREATE TABLE ReportMetricData (snapshot_id TEXT, cat_name TEXT, metric_label TEXT, weight REAL, target_val TEXT, raw_val TEXT, is_failing INTEGER)');
    for (const [id, name, value, failing] of [[1, 'old', '84%', 0], [2, 'new', '71%', 1]]) {
        await sql('INSERT INTO ReportSnapshots VALUES (?,?,9,?,?)', [id, name, '2026-10-10 09:00:00', '{}']);
        await sql('INSERT INTO ReportMetricData VALUES (?,?,?,2,?,?,?)', [name, 'TE', '稽查', '≥ 80%', value, failing]);
    }
    await new Promise(resolve => db.close(resolve));
    const changes = await getMetricChanges();
    assert.deepEqual([changes.rows[0].previousActual, changes.rows[0].previousFailing, changes.rows[0].failing], ['84%', false, true]);

    const day = (date, hour = 10) => ({ date, hour, now: Date.parse(`${date}T10:00:00Z`) });
    const first = await next({ username: 'a', ...day('2026-10-12') });
    assert.equal(first.digest.points[0].text, '稽查 84% → 71%，目标 80%（TE）');
    const shown = { username: 'a', event: 'shown', digestId: first.digest.id, topics: ['稽查'] };
    const claims = await Promise.all([record({ ...shown, ...day('2026-10-12') }), record({ ...shown, ...day('2026-10-12') })]);
    assert.deepEqual(claims.map(claim => claim.accepted).sort(), [false, true]);
    assert.equal((await next({ username: 'a', ...day('2026-10-12') })).reason, 'already-today');
    assert.equal((await next({ username: 'a', ...day('2026-10-14') })).reason, 'nothing-new');
    assert.ok((await next({ username: 'a', ...day('2026-10-19') })).digest);
    assert.ok((await next({ username: 'b', ...day('2026-10-12') })).digest, 'other people are unaffected');
    assert.equal((await record({ username: 'a', event: 'less', digestId: first.digest.id, ...day('2026-10-19') })).nextInDays, 3);
    await assert.rejects(record({ username: 'a', event: 'nope', digestId: first.digest.id }), { status: 400 });
});
