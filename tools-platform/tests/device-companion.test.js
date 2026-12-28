// 硬件设备：说一句话定提醒、信息屏第二页、再听一遍、出错记录、等批准的提醒。协议见 docs/device-voice.md。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'device-companion-')));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
process.env.TOOLS_AGENT_BROWSER = 'off';
const express = require('../backend/node_modules/express');
const voice = require('../backend/models/device-voice');
const keys = require('../backend/models/device-keys-repository');
const users = require('../backend/models/auth-users-repository');
const alerts = require('../backend/models/device-alerts');
const reminders = require('../backend/models/device-reminders');
const { agenda, nextRing } = require('../backend/models/device-agenda');
const reports = require('../backend/models/device-reports');
const status = require('../backend/models/device-status');
const parser = require('../backend/models/dragon-claw-schedule-parser');
const schedules = require('../backend/models/dragon-claw-schedules');
const { runWithTenant } = require('../backend/models/tenant-context');
const { createVoiceRouter, createKeysRouter } = require('../backend/routes/device');

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const servers = [];
test.after(async () => {
    servers.forEach(server => server.close());
    require('../backend/models/alert-center-repository').clearPendingAiEnqueues?.();
    await require('../backend/models/alert-ai-analyzer').stop?.();
    await require('../backend/models/app-db').closeDatabase().catch(() => {});
    await require('../backend/models/control-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function listen(app) {
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    return `http://127.0.0.1:${server.address().port}`;
}
async function owner(username, options = {}) {
    await users.createUser({ username, role: 'user', tenantId: 'default', passwordHash: 'fixture' });
    return keys.createKey({ username, ...options });
}
const framesOf = async response => voice.parseFrames(Buffer.from(await response.arrayBuffer())).frames;
const textOf = (frames, type) => frames.findLast(item => item.type === type)?.payload.toString();

test('a spoken reminder is understood without the model, anything else stays a normal question', () => {
    const now = new Date(2026, 11, 28, 14, 0, 0); // 周一 14:00
    const at = text => {
        const found = reminders.understand(text, { now, timezone: ZONE });
        if (!found) return null;
        const parsed = parser.parse(found.text, { now, timezone: ZONE });
        const run = parsed.runAt || parser.nextRecurring(parsed.rule, now, ZONE);
        return [`${run.getMonth() + 1}/${run.getDate()} ${String(run.getHours()).padStart(2, '0')}:${String(run.getMinutes()).padStart(2, '0')}`, found.what, parsed.kind];
    };
    const cases = [
        ['十分钟后提醒我关火。', '12/28 14:10', '关火'],
        ['提醒我十分钟后关火', '12/28 14:10', '关火'],
        ['请在一刻钟后提醒我看一下烤箱', '12/28 14:15', '看一下烤箱'],
        ['一个半小时后提醒我收衣服', '12/28 15:30', '收衣服'],
        ['过五分钟叫我一声', '12/28 14:05', ''],
        ['明早八点叫我起床', '12/29 08:00', '起床'],
        ['帮我定一个明早七点的闹钟', '12/29 07:00', ''],
        ['帮我设个提醒，半小时后去拿快递', '12/28 14:30', '去拿快递'],
        ['下午三点半提醒我给张总打电话', '12/28 15:30', '给张总打电话'],
        ['三点一刻叫我', '12/28 15:15', ''],             // 没说上午下午：接下来最近的一次
        ['八点十五分提醒我出门', '12/28 20:15', '出门'],
        ['明天三点提醒我开会', '12/29 15:00', '开会'],    // 不会是半夜
        ['今天晚上八点钟提醒我吃药', '12/28 20:00', '吃药'],
        ['周五下午三点提醒我开会', '1/1 15:00', '开会'],
        ['下周一上午九点提醒我开会', '1/4 09:00', '开会'],
        ['每天晚上九点提醒我吃药', '12/28 21:00', '吃药', 'recurring'],
        ['每个工作日早上九点提醒我打卡', '12/29 09:00', '打卡', 'recurring']
    ];
    for (const [text, when, what, kind = 'once'] of cases) assert.deepEqual(at(text), [when, what, kind], text);
    for (const text of ['提醒我买牛奶', '明天提醒我开会', '不要提醒我了', '取消十分钟后的提醒', '十分钟后你会提醒我吗', '帮我写一份提醒大家开会的通知', '你提醒我上次说了什么', '今天天气怎么样']) {
        assert.equal(at(text), null, text);
    }
});

test('a reminder set by voice rings on the device, even at night, without the model', async () => {
    const { key, device } = await owner('remind-user');
    const glasses = await keys.createKey({ username: 'remind-user', name: '眼镜', kind: 'glasses' });
    const asked = [];
    const app = express();
    app.use('/api/device', createVoiceRouter({ chat: async options => { asked.push(options.text); return { sessionId: '', reply: '好的。' }; }, streamTts: async ({ onPcm }) => { onPcm(Buffer.alloc(3200)); return 3200; } }));
    const base = `${await listen(app)}/api/device`;
    const ask = async (text, token = key) => framesOf(await fetch(`${base}/voice-turn?mute=1`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' }, body: text }));
    assert.match(textOf(await ask('十分钟后提醒我给我妈打电话'), 'R'), /^好，(今天|明天) \d\d:\d\d 提醒你给你妈打电话。$/);
    // 下面会假装过了 11 分钟：每天那条要选一个不会同时到点的钟点
    const [daily, at] = new Date().getHours() === 20 ? ['早上', '09:00'] : ['晚上', '21:00'];
    assert.match(textOf(await ask(`每天${daily}九点提醒我吃药`), 'R'), new RegExp(`^好，.*${at}.*提醒你吃药。$`));
    assert.deepEqual(asked, []);
    await ask('十分钟后提醒我关火', glasses.key);
    assert.deepEqual(asked, ['十分钟后提醒我关火'], 'glasses cannot ring');

    await runWithTenant('default', async () => {
        const items = await schedules.list('remind-user');
        assert.deepEqual(items.map(item => [item.instruction, item.origin, item.targets.length]).sort(), [['吃药', 'device', 0], ['给我妈打电话', 'device', 0]]);
    });
    await runWithTenant('default', () => schedules.runTenant('default', { now: new Date(Date.now() + 11 * 60000) }));
    let next = null;
    for (let i = 0; i < 100 && !next; i++) {   // 机器忙时提醒晚一点才写入
        await new Promise(resolve => setTimeout(resolve, 50));
        next = await alerts.next({ username: 'remind-user', deviceId: device.id });
    }
    assert.deepEqual([next.title, next.loud], ['给我妈打电话', true]);
    assert.match(status.format({ now: new Date(), agents: [], meters: [], alert: next }), /\nN\t\d+\t1\t给我妈打电话\t1\n$/);
});

test('a reminder goes ahead of older alerts, which are kept for afterwards', async () => {
    const { device } = await owner('order-user');
    const other = await keys.createKey({ username: 'order-user' });
    const first = await alerts.add({ username: 'order-user', title: '对话完成' });
    const loud = await alerts.add({ username: 'order-user', title: '关火', dedupe: `${alerts.REMINDER}x` });
    const next = (seen, id = device.id) => alerts.next({ username: 'order-user', deviceId: id, seen });
    assert.deepEqual(await next(0), { id: loud, title: '关火', waiting: 2, loud: true });
    const seen = await alerts.markSeen({ username: 'order-user', device: { ...device, alertSeen: 0 }, id: loud });
    const later = await next(seen);
    assert.deepEqual([later.title, later.waiting, later.loud], ['对话完成', 1, false]);
    assert.equal(await next(await alerts.markSeen({ username: 'order-user', device: { ...device, alertSeen: seen }, id: later.id })), null);
    assert.equal(await alerts.markSeen({ username: 'order-user', device: { ...device, alertSeen: later.id }, id: first }), later.id, 'never goes back');
    assert.equal((await next(0, other.device.id)).waiting, 2, 'the other device sees each only once');
});

test('glasses: an ignored alert does not hold back newer ones, and each is seen on its own', async () => {
    await owner('glasses-user');
    const pair = [await keys.createKey({ username: 'glasses-user', kind: 'glasses' }), await keys.createKey({ username: 'glasses-user', kind: 'glasses' })];
    const app = express();
    app.use('/api/device', createVoiceRouter({
        status: async (user, options) => status.format({ now: new Date(), agents: [], meters: [], alert: await alerts.next({ username: user.username, ...options }) }),
        streamTts: async () => 0
    }));
    const base = `${await listen(app)}/api/device`;
    const call = (path, { key }, method = 'GET') => fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${key}` } });
    const shown = async (query, glasses = pair[0]) => (await (await call(`/status${query}`, glasses)).text()).match(/^N\t\d+\t(\d+)\t(.*)$/m)?.slice(1).join(' ');
    const [a, b, c] = [await alerts.add({ username: 'glasses-user', title: '一' }), await alerts.add({ username: 'glasses-user', title: '二' }), await alerts.add({ username: 'glasses-user', title: '三' })];
    assert.deepEqual([await shown(''), await shown(`?popped=${a}`), await shown(`?popped=${c}`)], ['3 一', '3 二', '3 一'], 'newer ones first, then whatever is still unseen');
    assert.equal(await shown(`?popped=${b}&seen=${b}`), '2 三');
    assert.match(textOf(await framesOf(await call(`/alert?id=${c}&mute=1`, pair[0], 'POST')), 'T'), /三/);
    assert.equal(await shown(`?popped=${c}&seen=${b}`), '1 一', 'reported twice, counted once; the oldest one is still there');
    assert.equal(await shown('', pair[1]), '3 一', 'the other pair keeps its own list');
    assert.equal(await shown(`?popped=${c}&seen=${a}`), undefined);
});

test('the second page lists plans and recordings, and tells the device when to wake up', async () => {
    const now = new Date(2026, 11, 28, 22, 0, 0);
    const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
    const item = (nextRunAt, instruction, more = {}) => ({ status: 'active', kind: 'once', nextRunAt, instruction, timezone: ZONE, origin: '', ...more });
    const daily = parser.parse('每天 2:00 备份', { now, timezone: ZONE });
    assert.equal(nextRing(item(at(29, 2), '备份'), now, parser.nextRecurring), null, 'silent at night');
    assert.equal(nextRing(item(at(29, 2), '备份', { kind: 'recurring', rule: daily.rule }), now, parser.nextRecurring), null, 'never rings in the daytime');
    assert.equal(nextRing(item(at(29, 2), '看球', { origin: 'device' }), now, parser.nextRecurring).toISOString(), at(29, 2), 'asked for on the device');
    const hourly = parser.parse('每小时 看告警', { now, timezone: ZONE });
    assert.equal(nextRing(item(at(28, 23), '看告警', { kind: 'recurring', rule: hourly.rule }), now, parser.nextRecurring).getHours(), 8, 'the first run in the morning');

    const list = [item(at(31, 9), '交报告 📊'), item(at(29, 9), '很长'.repeat(20)), item(at(28, 22, 5), '关火', { origin: 'device' }), item(null, '完成了', { status: 'done' })];
    const found = await agenda('x', { now, schedules: { list: async () => list }, memos: async () => [{ at: '09:12', text: '周会' }] });
    assert.deepEqual(found.next, 300);
    assert.deepEqual(found.plans.map(row => [row.at, row.text]), [['22:05', '关火'], ['09:00', '很长'.repeat(7)], ['12/31', '09:00 交报告']]);
    const text = status.format({ now, agents: [], meters: [], agenda: found });
    assert.match(text, /\nW\t300\nS\t22:05\t关火\nS\t09:00\t[很长]+\nS\t12\/31\t09:00 交报告\nR\t09:12\t周会\n$/);

    // 最挤的一屏也放得进设备的缓冲区（1200 字节）
    const full = status.format({
        now, build: 'f'.repeat(16), agents: Array.from({ length: 4 }, () => ({ name: 'Antigravi', five: 100, week: 100, reset: '12/27' })), meters: Array.from({ length: 4 }, () => ({ name: '外接硬盘名', used: 100 })),
        alert: { id: 999999999, waiting: 5, title: '长'.repeat(30), loud: true },
        agenda: { next: 31536000, plans: Array.from({ length: 4 }, () => ({ at: '12/31', text: '长'.repeat(14) })), memos: Array.from({ length: 3 }, () => ({ at: '12/31', text: '长'.repeat(14) })) }
    });
    assert.ok(Buffer.byteLength(full) < 1000, String(Buffer.byteLength(full)));

    const seen = [];
    const app = express();
    app.use('/api/device', createVoiceRouter({ keys: { authenticate: async () => ({ device: { id: 'd', alertSeen: 0 }, user: { username: 'bob', role: 'user', tenantId: 'default' } }) }, status: async (user, options) => { seen.push(options.full); return 'T\t1\tx\n'; } }));
    const base = await listen(app);
    await fetch(`${base}/api/device/status`);
    await fetch(`${base}/api/device/status?v=2`);
    assert.deepEqual(seen, [false, true], 'old firmware has a smaller buffer');
});

test('recordings on the second page belong to the account and use the chat title', async () => {
    const recordings = require('../backend/models/device-recordings');
    const chats = require('../backend/models/ai-chat-repository');
    const { list } = recordings;
    const { displayTitle } = chats;
    const now = Date.now();
    recordings.list = async () => [
        { username: 'memo-user', samples: 16000 * 75, startedAt: now - 3000, sessionId: 'a' }, { username: 'memo-user', samples: 16000 * 60, startedAt: now - 2000, sessionId: 'b' },
        { username: 'someone', samples: 16000, startedAt: now, sessionId: 'c' }, { username: 'memo-user', samples: 16000 * 20, startedAt: now - 1000 }];
    chats.displayTitle = async id => id === 'a' ? '📟 录音 12月27日 14:00，1 分 15 秒' : '📟 装修报价讨论';
    try {
        const found = await runWithTenant('default', () => agenda('memo-user', { schedules: { list: async () => [] } }));
        assert.deepEqual(found.memos.map(row => row.text), ['录音 20 秒', '装修报价讨论', '录音 1 分 15 秒']);
        assert.equal(found.next, null);
    } finally { Object.assign(recordings, { list }); Object.assign(chats, { displayTitle }); }
});

test('the last answer can be heard again, also after a restart, and leaves no new message', async () => {
    const chats = require('../backend/models/ai-chat-repository');
    const { key, device } = await owner('replay-user');
    const spoken = [];
    const app = express();
    app.use('/api/device', createVoiceRouter({ chat: async () => ({ sessionId: '', reply: '**明天**下雨。' }), streamTts: async ({ text, onPcm }) => { spoken.push(text); onPcm(Buffer.alloc(3200)); return 3200; } }));
    const base = `${await listen(app)}/api/device`;
    const headers = { Authorization: `Bearer ${key}` };
    const replay = (query = '') => fetch(`${base}/replay${query}`, { method: 'POST', headers });
    assert.equal((await fetch(`${base}/replay`, { method: 'POST' })).status, 401);
    assert.equal((await replay()).status, 404);

    const sessionId = await runWithTenant('default', async () => {
        const id = await chats.addMessage({ pagePath: '/', pageTitle: 'x', role: 'user', content: '昨天几度？', owner: 'replay-user' });
        await chats.addMessage({ sessionId: id, pagePath: '/', pageTitle: 'x', role: 'model', content: '昨天十五度。', owner: 'replay-user' });
        return id;
    });
    await keys.setChatSession(device.id, sessionId);
    let frames = await framesOf(await replay('?mute=1'));
    assert.deepEqual(frames.map(item => [item.type, item.payload.toString()]), [['T', '昨天几度？'], ['R', '昨天十五度。'], ['D', '{"ok":true}']]);
    assert.equal(spoken.length, 0);

    await (await fetch(`${base}/voice-turn?mute=1`, { method: 'POST', headers: { ...headers, 'Content-Type': 'text/plain' }, body: '明天天气' })).arrayBuffer();
    frames = await framesOf(await replay());
    assert.deepEqual([textOf(frames, 'T'), textOf(frames, 'R')], ['明天天气', '明天下雨。']);
    assert.ok(frames.some(item => item.type === 'A'));
    assert.deepEqual(spoken, ['明天下雨。']);
    assert.equal((await runWithTenant('default', () => chats.listMessages(sessionId, { owner: 'replay-user' }))).length, 2);
});

test('an answer stopped halfway is the one heard again', async () => {
    const { key } = await owner('halfway-user');
    const app = express();
    let first = true;
    const chat = async ({ onDelta, signal }) => {
        if (first) { first = false; return { sessionId: '', reply: '更早的回答。' }; }
        onDelta('新的回答说到一半。');
        await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }));
    };
    app.use('/api/device', createVoiceRouter({ chat, streamTts: async ({ onPcm }) => { onPcm(Buffer.alloc(3200)); return 3200; } }));
    const base = `${await listen(app)}/api/device`;
    const headers = { Authorization: `Bearer ${key}` };
    const ask = (body, signal) => fetch(`${base}/voice-turn?mute=1`, { method: 'POST', headers: { ...headers, 'Content-Type': 'text/plain' }, body, signal });
    await (await ask('第一问')).arrayBuffer();
    const stop = new AbortController();
    const reader = (await ask('详细说说第二问', stop.signal)).body.getReader();
    let got = '';
    while (!got.includes('说到一半')) got += Buffer.from((await reader.read()).value).toString();
    stop.abort();
    const frames = await framesOf(await fetch(`${base}/replay`, { method: 'POST', headers }));
    assert.deepEqual([textOf(frames, 'T'), textOf(frames, 'R')], ['详细说说第二问', '新的回答说到一半。']);
});

test('crash reports are cleaned, limited and visible only to the owner', async () => {
    const { key, device } = await owner('crash-user');
    const app = express();
    app.use('/api/device', createVoiceRouter());
    app.use('/api/device-keys', (req, res, next) => { req.user = { username: req.get('x-user') }; next(); }, createKeysRouter());
    const base = await listen(app);
    const send = async (body, token = key) => (await fetch(`${base}/api/device/report`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' }, body })).status;
    const report = (n = 1) => Buffer.concat([Buffer.from(`程序崩溃\t1.6.0\t0123456789abcdef\t${n}\nStoreProhibited\nmcause=7 mtval=0 42001234 4038abcd\n\n\x1b[0;31mE (12) x: 坏了 dck_abcDEF-123\x1b[0m\n`), Buffer.from([0xff, 0x00, 0x41])]);
    assert.equal(await send(report(), 'dck_wrong'), 401);
    assert.equal(await send('hello'), 400);
    assert.equal(await send(Buffer.alloc(5000, 65)), 413);
    assert.equal(await send(report()), 200);
    assert.equal(await send(report()), 200, 'a retry is not stored twice');
    const read = async user => (await (await fetch(`${base}/api/device-keys/${device.id}/reports`, { headers: { 'x-user': user } })).json()).reports;
    const [saved, ...rest] = await read('crash-user');
    assert.equal(rest.length, 0);
    assert.deepEqual([saved.kind, saved.version, saved.build, saved.uptimeS, saved.reason, saved.trace, saved.log],
        ['程序崩溃', '1.6.0', '0123456789abcdef', 1, 'StoreProhibited', 'mcause=7 mtval=0 42001234 4038abcd', 'E (12) x: 坏了 dck_…\nA']);
    assert.deepEqual(await read('someone'), []);
    const devices = async () => (await (await fetch(`${base}/api/device-keys`, { headers: { 'x-user': 'crash-user' } })).json()).devices;
    assert.equal((await devices())[0].reports, 1);
    // 停电重启没有出错地址
    assert.equal(reports.parse('电压过低\t1.6.0\t0123456789abcdef\t0\n\n\n\nlog').log, 'log');
    for (let i = 0; i < reports.KEEP + 3; i++) await reports.add({ device, username: 'crash-user', bytes: report(), now: Date.now() + (i + 1) * 120000 });
    assert.equal((await read('crash-user')).length, reports.KEEP);
    await fetch(`${base}/api/device-keys/${device.id}`, { method: 'DELETE', headers: { 'x-user': 'crash-user' } });
    assert.deepEqual(await read('crash-user'), [], 'gone with the device');
});

test('an approval nobody handles is announced on the device and withdrawn once handled', async () => {
    const inbox = require('../backend/models/agent-approval-inbox');
    const { device } = await owner('approve-user');
    inbox._internal.deviceWaitMs = 20;
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const next = () => alerts.next({ username: 'approve-user', deviceId: device.id });
    await runWithTenant('default', async () => {
        const add = id => inbox.add({ id, owner: 'default::approve-user', chatSessionId: 'c', tool: 'run_command', args: { command: 'rm -rf build' }, settle: () => true, expiresInMs: 60000 });
        add('quick');
        inbox.remove('quick', 'approve', 'web');
        await pause(60);
        assert.equal(await next(), null, 'handled in time');
        add('slow');
        await pause(80);
        assert.match((await next()).title, /^等你批准：/);
        inbox.remove('slow', 'approve', 'web');
        await pause(60);
        assert.equal(await next(), null);
        await inbox.flushPending();
    });
});
