const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const assets = path.join(__dirname, '../backend/builtin-tools/tool-mttuw8kn/assets');

function load() {
    const context = { window: {} };
    for (const file of ['seed-data.js', 'worklist.js', 'planning.js']) {
        vm.runInNewContext(fs.readFileSync(path.join(assets, file), 'utf8'), context);
    }
    const { AdminWorklist: model, AdminPlanning: planning, ADMIN_BATTLE_SEED: seed } = context.window;
    return { model, planning, state: JSON.parse(JSON.stringify(seed)) };
}

test('follow-up updates keep a history instead of overwriting the previous record', () => {
    const { model, state } = load();
    const first = model.collect(state).find(r => r.kind === 'event');
    const row = () => model.collect(state).find(r => r.key === first.key);
    model.update(first, { status: '!', owner: '甲', due: first.due, action: '联系供应商', result: '报价未回', by: 'alice', links: [] });
    model.update(row(), { status: '✓', owner: '甲', due: first.due, action: '联系供应商', result: '已签约', by: 'bob', links: ['https://example.com/contract'] });
    const latest = row();
    assert.equal(latest.log.length, 2);
    assert.equal(latest.log[0].by, 'alice');
    assert.equal(latest.log[0].result, '报价未回');
    assert.deepEqual([...latest.log[1].changed], ['status', 'result']);
    assert.equal(latest.result, '已签约');
    assert.deepEqual([...latest.links], ['https://example.com/contract']);
    assert.ok(latest.key.startsWith(latest.mod.id + ':event:'));
});

test('an event follow-up without a date keeps the event on its calendar month', () => {
    const { model, state } = load();
    const ev = model.collect(state).find(r => r.kind === 'event');
    const before = ev.source.month;
    model.update(ev, { status: '●', owner: '乙', due: '', action: '', result: '', links: [] });
    assert.equal(ev.source.month, before);
});

test('weekly report groups completed, overdue and upcoming work for the period', () => {
    const { model, planning, state } = load();
    const rows = model.collect(state);
    const done = rows.find(r => r.kind === 'event' && r.due);
    model.update(done, { status: '✓', owner: done.owner, due: done.due, action: '', result: '已交付', links: [], at: done.due + 'T09:00:00' });
    const report = planning.buildReport(state, { kind: 'week', ref: done.due });
    assert.match(report.text, /周报/);
    assert.ok(report.counts.done >= 1);
    assert.ok(report.text.includes(done.title));
    assert.ok(report.period.start <= done.due && report.period.end >= done.due);
    const month = planning.buildReport(state, { kind: 'month', ref: done.due });
    assert.equal(month.period.start.slice(8), '01');
});

test('next-year rollover keeps structure, resets progress and shifts dates', () => {
    const { model, planning, state } = load();
    const ev = model.collect(state).find(r => r.kind === 'event');
    model.update(ev, { status: '✓', owner: ev.owner, due: ev.due, action: '', result: 'x', links: [] });
    const { state: next, from, to } = planning.rollOverYear(state);
    assert.equal(to, from + 1);
    assert.equal(next.meta.year, to);
    assert.equal(next.modules.length, state.modules.length);
    const shifted = next.modules.flatMap(m => m.events || []).filter(e => e.date);
    assert.ok(shifted.length > 0);
    assert.ok(shifted.every(e => e.date.startsWith(String(to)) && !e.followUp && e.status !== '✓'));
    assert.equal(planning.rollOverYear({ meta: { year: 2027 }, modules: [{ events: [{ date: '2027-02-28', status: '' }] }] }).state.modules[0].events[0].date, '2028-02-28');
    assert.equal(state.meta.year, from, 'source state is not mutated');
});

test('three-way merge keeps both sides of independent edits and reports true conflicts', () => {
    const { planning } = load();
    const base = { meta: { year: 2027 }, modules: [{ id: 'a', owner: 'x', events: [{ id: 'e1', title: 't' }] }], note: 'n' };
    const local = JSON.parse(JSON.stringify(base));
    const remote = JSON.parse(JSON.stringify(base));
    local.modules[0].owner = 'mine';
    local.modules[0].events.push({ id: 'e2', title: 'local new' });
    remote.modules[0].events[0].title = 'remote title';
    remote.note = 'theirs';
    let result = planning.merge3(base, local, remote);
    assert.equal(result.conflicts.length, 0);
    assert.equal(result.merged.modules[0].owner, 'mine');
    assert.equal(result.merged.modules[0].events[0].title, 'remote title');
    assert.equal(result.merged.modules[0].events.length, 2);
    assert.equal(result.merged.note, 'theirs');

    local.note = 'mine too';
    result = planning.merge3(base, local, remote);
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.merged.note, 'mine too');
    result.conflicts[0].useRemote();
    assert.equal(result.merged.note, 'theirs');
});
