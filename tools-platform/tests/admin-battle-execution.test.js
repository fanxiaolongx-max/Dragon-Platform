const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

test('monthly follow-up keeps written instructions and independent monthly assignments', () => {
    const context = { window: {} };
    const assets = path.join(__dirname, '../backend/builtin-tools/tool-mttuw8kn/assets');
    for (const file of ['seed-data.js', 'worklist.js']) {
        vm.runInNewContext(fs.readFileSync(path.join(assets, file), 'utf8'), context);
    }
    const { AdminWorklist: model, ADMIN_BATTLE_SEED: state } = context.window;
    const first = model.collect(state).find(row => row.textPlan && row.month === 1);
    const previous = { ...first.source.months };
    model.update(first, { owner: '本月承办人', status: '!', due: '2027-01-12', action: '约供应商复核', result: '材料未齐' });
    assert.deepEqual({ ...first.source.months }, previous);
    const occurrences = model.collect(state, '2027-01-13').filter(row => row.source === first.source);
    assert.equal(occurrences.find(row => row.month === 1).flag, '已逾期');
    assert.ok(occurrences.every(row => row.month === 1 || row.owner !== '本月承办人'));
});

test('concurrent saves accept one writer per revision, including the initial write', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-map-race-'));
    process.env.TOOLS_DATA_DIR = dir;
    const repo = require('../backend/models/custom-tools-repository');
    const db = require('../backend/models/app-db');
    t.after(async () => { await db.closeDatabase(); fs.rmSync(dir, { recursive: true, force: true }); });
    let revision = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        const options = { distributed: true, expectedUpdatedAt: revision };
        const writes = await Promise.allSettled(['first', 'second'].map(owner =>
            repo.saveToolState('tool-mttuw8kn', { version: 2, meta: { owner }, modules: [] }, options)));
        assert.equal(writes.filter(r => r.status === 'fulfilled').length, 1);
        assert.equal(writes.find(r => r.status === 'rejected').reason.status, 409);
        const stored = await repo.getToolState('tool-mttuw8kn', { distributed: true });
        assert.deepEqual(stored, writes.find(r => r.status === 'fulfilled').value);
        revision = stored.updatedAt;
    }
});
