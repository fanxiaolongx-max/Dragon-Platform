const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-journal-'));
process.env.TOOLS_DATA_DIR = root;
const journal = require('../backend/models/motion-journal');
const db = require('../backend/models/app-db');
const { runWithTenant } = require('../backend/models/tenant-context');
const day = '2026-12-13';
const entry = { sleep: 7, weight: null, minutes: 30, note: '', moves: [{ id: 'bb_back_squat', sets: [{ kg: 50, reps: 6 }] }] };
test.after(async () => { await db.closeDatabase(); fs.rmSync(root, { recursive: true, force: true }); });

test('only valid dates, known exercises and bounded measurements are accepted', () => {
    assert.equal(journal.validDay(day), true);
    assert.equal(journal.validDay('2026-02-30'), false);
    assert.equal(journal.validEntry(entry), true);
    for (const change of [{ sleep: 25 }, { moves: [{ id: 'missing', sets: [] }] }, { moves: [{ id:'bb_back_squat', sets:[{kg:1,reps:0}] }] }, { username: 'else' }])
        assert.equal(journal.validEntry({ ...entry, ...change }), false);
});
test('days are private to account and tenant and reject stale updates', async () => {
    const read = user => journal.week(user,day,day);
    await runWithTenant('alpha', async () => {
        assert.equal(await journal.save('alex', day, 0, entry), 1);
        assert.equal(await journal.save('alex', day, 0, entry), null);
        assert.deepEqual(await read('second'), []);
        const revisions = await Promise.all([journal.save('alex', day, 1, entry), journal.save('alex', day, 1, entry)]);
        assert.equal(revisions.filter(Boolean).length, 1);
        assert.deepEqual(await read('alex'), [{day, revision:2, entry}]);
    });
    await runWithTenant('beta', async () => assert.deepEqual(await read('alex'), []));
});

test('public journal gates every request and separates browser cookies and accounts', async t => {
    const express = require('express');
    const distribution = require('../backend/models/tool-distribution');
    const access = t.mock.method(distribution, 'resolveTool', async () => ({ shared: true }));
    const app = express();
    app.use(express.json());
    let signedInUser;
    app.use((req, res, next) => { req.user = signedInUser; next(); });
    app.use('/api/motion-journal', require('../backend/routes/motion-journal'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = 'http://127.0.0.1:' + server.address().port + '/api/motion-journal';
    const read = cookie => fetch(base + '?start=' + day + '&end=' + day, { headers: { Cookie: cookie || '' } });
    const write = cookie => fetch(base + '/' + day, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: 0, entry }) });
    const firstVisit = async () => {
        const res = await read();
        assert.deepEqual(await res.json(), []);
        const header = res.headers.get('set-cookie');
        assert.match(header, /HttpOnly/);
        return header.split(';')[0];
    };
    const a = await firstVisit(), b = await firstVisit();
    assert.notEqual(a, b);
    assert.equal((await write('')).status, 428);
    assert.equal((await write(a)).status, 200);
    assert.deepEqual(await (await read(b)).json(), []);
    assert.equal((await (await read(a)).json())[0].entry.minutes, 30);
    signedInUser = { username: 'member' };
    assert.deepEqual(await (await read(a)).json(), []);
    assert.equal((await write(a)).status, 200);
    assert.deepEqual(await (await read(b)).json(), []);
    signedInUser = { username: 'other-member' };
    assert.deepEqual(await (await read(a)).json(), []);
    signedInUser = undefined;
    access.mock.mockImplementation(async () => null);
    assert.equal((await read(a)).status, 403);
    assert.equal((await write(a)).status, 403);
});

test('studio state, last-set suggestions and transfers respect owner, date and tenant', async () => {
    await runWithTenant('studio-a', async () => {
        assert.equal(await journal.save('device-a',day,0,entry),1);
        assert.deepEqual(await journal.hints('device-a',day,'bb_back_squat'),{day,set:{kg:50,reps:6}});
        assert.deepEqual(await journal.hints('device-b',day,'bb_back_squat'),{});
        assert.deepEqual(await journal.hints('device-a','2026-12-12','bb_back_squat'),{});
        assert.equal((await journal.hints('device-a','2026-12-14')).sleep.value,7);
        const values={apex_sa_logs_v7:JSON.stringify([{date:day,duration_min:20,tonnage_kg:123,entries:[{sets:3}]},{date:day,is_demo:true,duration_min:900}])};
        assert.equal(await journal.writeStudio('device-a',0,values),1);
        assert.equal(await journal.writeStudio('device-a',0,{}),null);
        assert.deepEqual(await journal.readStudio('device-b'),{revision:0,values:{}});
        assert.deepEqual((await journal.week('device-a',day,day))[0].studio,{sessions:1,sets:3,minutes:20,volume:123});
        await journal.offer('device-a','test-transfer',{schema:'test'});
        await runWithTenant('studio-b',async()=>{
            assert.equal(await journal.receive('test-transfer'),null);
            assert.deepEqual(await journal.readStudio('device-a'),{revision:0,values:{}});
        });
        const results=await Promise.all([journal.receive('test-transfer'),journal.receive('test-transfer')]);
        assert.equal(results.filter(Boolean).length,1);
    });
});

test('recovery scores accept zero, round-trip separately, and older entries stay valid', async () => {
    const measured={...entry,fatigue:0,fingerSoreness:7};
    assert.equal(journal.validEntry(entry),true);
    assert.equal(journal.validEntry(measured),true);
    for(const value of [-1,11,0.5,'5']) assert.equal(journal.validEntry({...entry,fatigue:value}),false);
    await runWithTenant('recovery-tracking',async()=>{
        assert.equal(await journal.save('phone',day,0,measured),1);
        assert.deepEqual((await journal.week('phone',day,day))[0].entry,measured);
    });
});

test('membership persists by device and tenant with one automatic prompt per local day', async () => {
    await runWithTenant('alpha', async () => {
        const visits = await Promise.all([1,2].map(()=>journal.membership('handset',{day})));
        assert.equal(visits.filter(v=>v.show).length,1);
        assert.equal((await journal.membership('handset',{tier:'premium'})).tier,'premium');
        assert.deepEqual(await journal.membership('handset',{day:'2026-12-14'}),{tier:'premium',show:true});
        assert.equal((await journal.membership('second')).tier,'basic');
        assert.equal((await journal.membership('handset',{tier:'basic'})).tier,'basic');
    });
    await runWithTenant('beta',async()=>assert.deepEqual(await journal.membership('handset',{day}),{tier:'basic',show:true}));
});

test('training studio leaves offline-only media out of its startup template', () => {
    const assets = path.join(__dirname, '../backend/builtin-tools/motion-journal');
    const template = fs.readFileSync(path.join(assets, 'apex-v7.txt'), 'utf8');
    const snapshot = template.match(/window\.__APEX_STANDALONE__ = (\{[^\n]+\});/);
    assert.deepEqual(JSON.parse(snapshot[1]).media, {});
    assert.doesNotMatch(template, /window\.__APEX_GLB_B64__\s*=/);
    assert.ok(template.indexOf('<!--MOTION_OFFLINE_MEDIA-->') > snapshot.index);
    assert.ok(template.indexOf('<!--MOTION_OFFLINE_MEDIA-->') < template.indexOf('<!--MOTION_ENGINE-->'));
    const atlas = fs.readFileSync(path.join(assets, 'studio-atlas.txt'), 'utf8');
    assert.equal(Buffer.from(atlas.slice(0, 8), 'base64').subarray(0, 4).toString(), 'glTF');
    const media = JSON.parse(fs.readFileSync(path.join(assets, 'studio-offline-media.json'), 'utf8'));
    assert.ok(Object.keys(media).length > 0);
    assert.ok(Object.values(media).every(src => src.startsWith('data:image/gif;base64,')));
});
