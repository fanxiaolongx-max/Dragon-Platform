const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-map-reminder-'));
process.env.TOOLS_DATA_DIR = dir;
const repo = require('../backend/models/custom-tools-repository');
const db = require('../backend/models/app-db');
const reminder = require('../backend/models/admin-map-reminder');

function seedState() {
    const context = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../backend/builtin-tools/tool-mttuw8kn/assets/seed-data.js'), 'utf8'), context);
    return JSON.parse(JSON.stringify(context.window.ADMIN_BATTLE_SEED));
}

// 2027-01-05 is a Tuesday: a workday in Egypt.
const NOW = new Date(2027, 0, 5, 9, 0, 0);
const intranet = async () => ({ intranet: true });
const extranet = async () => ({ intranet: false });

test.after(async () => { await db.closeDatabase(); fs.rmSync(dir, { recursive: true, force: true }); });

test('reminder settings are off by default and reject malformed employee ids', async () => {
    const settings = await reminder.getSettings();
    assert.equal(settings.enabled, false);
    assert.deepEqual(settings.workdays, [0, 1, 2, 3, 4]);
    await assert.rejects(reminder.saveSettings({ welink: [{ account: '-rf; rm' }] }), /工号格式不正确/);
    const saved = await reminder.saveSettings({ enabled: true, time: '25:99', welink: [{ account: ' a00123456 ', owner: '兰小梅' }] });
    assert.equal(saved.time, '08:30');
    assert.equal(saved.welink[0].account, 'a00123456');
});

test('schedule fires once per workday after the configured time', () => {
    const settings = reminder.normalizeSettings({ enabled: true, time: '08:30' });
    assert.equal(reminder.isDue(settings, { lastDate: '' }, NOW), true);
    assert.equal(reminder.isDue(settings, { lastDate: '2027-01-05' }, NOW), false);
    assert.equal(reminder.isDue(settings, { lastDate: '' }, new Date(2027, 0, 5, 8, 0)), false);
    assert.equal(reminder.isDue(settings, { lastDate: '' }, new Date(2027, 0, 8, 9, 0)), false, 'Friday is the weekend');
    assert.equal(reminder.isDue({ ...settings, enabled: false }, { lastDate: '' }, NOW), false);
});

test('auto route uses WeLink on the intranet and WeChat outside', async () => {
    const settings = reminder.normalizeSettings({});
    assert.equal((await reminder.resolveRoute(settings, { checkIntranet: intranet })).channel, 'welink');
    assert.equal((await reminder.resolveRoute(settings, { checkIntranet: extranet })).channel, 'weixin');
    assert.equal((await reminder.resolveRoute({ ...settings, network: 'extranet' }, { checkIntranet: intranet })).channel, 'weixin');
});

test('a scheduled round sends each receiver their own list once and records the run', async () => {
    const state = seedState();
    const event = state.modules.flatMap(m => m.events || []).find(e => e.date);
    event.date = '2027-01-05';
    event.month = 1;
    event.day = 5;
    event.status = '●';
    event.owner = '兰小梅';
    await repo.saveToolState('tool-mttuw8kn', state, { distributed: true });
    await reminder.saveSettings({
        enabled: true, time: '08:30', network: 'auto',
        welink: [{ account: 'a00123456', owner: '兰小梅' }, { account: 'b00999999', owner: '无此人' }],
        weixin: [{ id: 'wx-1', name: '张三' }]
    });
    const sent = [];
    const senders = {
        welink: async (to, text) => { sent.push({ channel: 'welink', to, text }); },
        weixin: async (to, text) => { sent.push({ channel: 'weixin', to, text }); }
    };
    const first = await reminder.runTenant('default', { now: NOW, senders, checkIntranet: intranet });
    assert.equal(first.due, true);
    assert.equal(sent.length, 1, 'the receiver with no items is skipped and WeChat is not used on the intranet');
    assert.equal(sent[0].to, 'a00123456');
    assert.match(sent[0].text, /行政事项提醒/);
    assert.ok(sent[0].text.includes(event.title));
    assert.equal(first.run.results.find(r => r.to === 'b00999999').skipped, true);

    const second = await reminder.runTenant('default', { now: new Date(2027, 0, 5, 15, 0), senders, checkIntranet: intranet });
    assert.equal(second.due, false, 'already sent today');
    assert.equal(sent.length, 1);

    const { runs, lastDate } = await reminder.getRunState();
    assert.equal(lastDate, '2027-01-05');
    assert.ok(runs.some(run => run.trigger === 'schedule' && Array.isArray(run.results)));
});

test('send failures are recorded per receiver without stopping the round', async () => {
    await reminder.saveSettings({ enabled: true, network: 'extranet', skipEmpty: false, weixin: [{ id: 'wx-1' }, { id: 'wx-2' }] });
    const run = await reminder.sendRound({
        trigger: 'manual', now: NOW,
        senders: { weixin: async to => { if (to === 'wx-1') throw new Error('该联系人尚未给助理发过消息'); } }
    });
    assert.equal(run.channel, 'weixin');
    assert.deepEqual(run.results.map(r => r.ok), [false, true]);
    assert.match(run.results[0].error, /尚未给助理发过消息/);
    assert.equal((await reminder.getRunState()).lastDate, '2027-01-05', 'manual sends do not consume the daily slot');
});
