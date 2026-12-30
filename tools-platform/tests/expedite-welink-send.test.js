// 一键催办 · WeLink 一键发送：只在桌面版内网出现；CLI 未登录时不可发；按计划逐条调用 welink-cli 并回报每一步。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'expedite-welink-send-'));
const LOGGED_IN_TEXT = 'Configuration:\n  Environment:  pro\n\nCredentials:\n  User Token:   valid (expires in 62m)\n  UID:          a00123456';
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');

const runner = require('../backend/models/channels/welink-cli-runner');
const network = require('../backend/models/channels/welink-network');
const sender = require('../backend/models/expedite-welink-send');
const { runWithTenant } = require('../backend/models/tenant-context');

// 假 welink-cli：把每次调用的参数（和附件内容）记进 calls.jsonl
const packageDir = path.join(sandbox, 'cli', 'node_modules', '@welink', 'welink-cli');
const callsFile = path.join(sandbox, 'calls.jsonl');
const authFile = path.join(sandbox, 'auth.txt');
fs.mkdirSync(path.join(packageDir, 'bin'), { recursive: true });
fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name: '@welink/welink-cli', version: '1.0.16', bin: { 'welink-cli': 'bin/welink.js' } }));
fs.writeFileSync(path.join(packageDir, 'bin', 'welink.js'), `
const fs = require('fs');
const args = process.argv.slice(2);
const key = args.slice(0, 2).join(' ');
if (key === 'auth status') { console.log(fs.readFileSync(${JSON.stringify(authFile)}, 'utf8')); process.exit(0); }
if (key === 'auth login') {
  const mode = fs.existsSync(${JSON.stringify(path.join(sandbox, 'login-mode.txt'))}) ? fs.readFileSync(${JSON.stringify(path.join(sandbox, 'login-mode.txt'))}, 'utf8') : 'fail';
  fs.appendFileSync(${JSON.stringify(path.join(sandbox, 'logins.txt'))}, mode + '\\n');
  if (mode === 'pcsession') { console.log('Connecting to WeLink PC...'); fs.writeFileSync(${JSON.stringify(authFile)}, ${JSON.stringify(LOGGED_IN_TEXT)}); console.log('Login successful. Credentials cached.'); process.exit(0); }
  if (mode === 'qr') { console.log('If QR code is not displayed correctly, open this URL to scan: https://example.com/qrcode?x=1'); setInterval(() => console.log('Waiting for scan... (elapsed 1 seconds)'), 500); return; }
  console.error('Error: cannot connect to WeLink PC'); process.exit(1);
}
const record = { args };
const image = args.indexOf('--image'); if (image > 0) record.image = fs.readFileSync(args[image + 1], 'utf8');
const file = args.indexOf('--file'); if (file > 0) record.file = fs.readFileSync(args[file + 1], 'utf8');
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify(record) + '\\n');
if (key === 'search person') {
  const who = args[3];
  if (who === 'nomail1') { console.log(JSON.stringify({ search_cli_person: { data: [] } })); process.exit(0); }
  console.log(JSON.stringify({ search_cli_person: { data: [{ personMail: who + '@example.com' }] } })); process.exit(0);
}
const discovered = ${JSON.stringify(path.join(sandbox, 'discovered.txt'))};
if (key === 'mail autodiscover') { fs.writeFileSync(discovered, args[3]); console.log(JSON.stringify({ success: true })); process.exit(0); }
if ((key === 'mail send' || key === 'calendar create') && fs.existsSync(${JSON.stringify(path.join(sandbox, 'need-discover'))}) && !fs.existsSync(discovered)) {
  console.error('Error: Exchange server domain not found. Please run first: welink-cli mail autodiscover --email <your-email>'); process.exit(1);
}
if (key === 'im send-to-user' && args[3] === 'bad001') { console.error('Error: receiver not found'); process.exit(1); }
console.log(JSON.stringify({ success: true }));
`);
const LOGGED_IN = LOGGED_IN_TEXT;
const LOGGED_OUT = 'Credentials:\n  User Token:   not found';

const configFile = path.join(sandbox, 'welink-cli.json');
fs.writeFileSync(configFile, JSON.stringify({ cliPath: path.join(sandbox, 'cli') }));
const intranet = () => network.setOverridesForTest({ lookup: async () => ({ address: '10.0.0.1' }), connect: async () => {} });
const extranet = () => network.setOverridesForTest({ lookup: async () => { throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' }); } });
const loginMode = mode => fs.writeFileSync(path.join(sandbox, 'login-mode.txt'), mode);
const logins = () => (fs.existsSync(path.join(sandbox, 'logins.txt')) ? fs.readFileSync(path.join(sandbox, 'logins.txt'), 'utf8').trim().split('\n').filter(Boolean) : []);
const reset = (auth = LOGGED_IN) => {
    loginMode('fail');
    fs.rmSync(path.join(sandbox, 'logins.txt'), { force: true });
    fs.writeFileSync(authFile, auth);
    fs.rmSync(callsFile, { force: true });
    runner.setOverridesForTest({ configFile, logFile: path.join(sandbox, 'logs', 'welink-cli.log') });
};
const calls = () => (fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []);
const inDefault = fn => runWithTenant('default', fn);

test.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

test('button shows only on desktop + intranet + default tenant, and is not ready until the CLI is logged in', async () => {
    reset(LOGGED_OUT);
    sender.setOverridesForTest({ desktop: false });
    intranet();
    assert.deepEqual(await inDefault(() => sender.status({ refresh: true })), { visible: false, ready: false, reason: 'NOT_DESKTOP' });

    sender.setOverridesForTest({ desktop: true });
    extranet();
    assert.equal((await inDefault(() => sender.status({ refresh: true }))).reason, 'NOT_INTRANET');

    intranet();
    assert.equal((await runWithTenant('east', () => sender.status({ refresh: true }))).visible, false, '团队账号不显示');
    const out = await inDefault(() => sender.status({ refresh: true }));
    assert.deepEqual([out.visible, out.ready, out.reason], [true, false, 'NOT_LOGGED_IN']);
    assert.match(out.hint, /扫码登录/);
    await assert.rejects(inDefault(() => sender.send(sender.parsePlan({ groups: { ids: ['g1'], text: 'hi' } }))), err => err.code === 'WELINK_CLI_NOT_LOGGED_IN' && err.statusCode === 409);
    assert.deepEqual(calls(), [], '未登录时一条都不发');

    reset(LOGGED_IN);
    const ready = await inDefault(() => sender.status({ refresh: true }));
    assert.deepEqual([ready.visible, ready.ready, ready.uid], [true, true, 'a00123456']);
});

test('plan validation rejects bad targets, empty plans and oversized text', () => {
    assert.throws(() => sender.parsePlan({}), /没有可发送的内容/);
    assert.throws(() => sender.parsePlan({ single: [{ to: '; rm -rf', text: 'x' }] }), /工号无效/);
    assert.throws(() => sender.parsePlan({ single: [{ to: 'a001', text: '' }] }), /不能为空/);
    assert.throws(() => sender.parsePlan({ groups: { ids: ['g 1'], text: 'x' } }), /群聊 ID 无效/);
    assert.throws(() => sender.parsePlan({ meet: { users: ['a001'], subject: 's', body: 'b', start: 'tomorrow', end: 'x' } }), /时间格式/);
    assert.throws(() => sender.parsePlan({ groups: { ids: ['g1'], text: 'x'.repeat(30001) } }), /过长/);
});

test('sends single chats, groups, email and a calendar invite in order, with attachments and per-step results', async () => {
    reset(LOGGED_IN);
    sender.setOverridesForTest({ desktop: true });
    intranet();
    const plan = sender.parsePlan({
        single: [{ to: 'a001', text: '专属催办 A' }, { to: 'bad001', text: '专属催办 B' }],
        groups: { ids: ['group-1'], text: '全量简报' },
        email: { users: ['a001', 'nomail1', 'cc@example.com'], subject: '【1201】提醒', body: '全量简报' },
        meet: { users: ['b002'], subject: '【1201】会议', start: '2026-12-01T10:30:00', end: '2026-12-01T11:00:00', body: '全量简报' },
        image: { name: 'snap.png', data: Buffer.from('PNGDATA').toString('base64') },
        file: { name: 'report.xlsx', data: Buffer.from('XLSXDATA').toString('base64') }
    });
    const events = [];
    const done = await inDefault(() => sender.send(plan, { onEvent: event => events.push(event) }));
    assert.deepEqual(done, { type: 'done', total: 5, sent: 4, failed: 1, cancelled: false });
    assert.equal(events[0].type, 'start');
    const steps = events.filter(event => event.type === 'step');
    assert.deepEqual(steps.map(s => [s.channel, s.ok]), [['single', true], ['single', false], ['group', true], ['email', true], ['meet', true]]);
    assert.match(steps[1].error, /receiver not found/);
    assert.match(steps[3].warning, /nomail1/);

    const argv = calls().map(c => c.args);
    assert.deepEqual(argv[0], ['im', 'send-to-user', '--receiver', 'a001', '--text', '专属催办 A']);
    const media = calls().filter(c => c.image || c.file);
    assert.ok(media.some(c => c.args.includes('a001') && c.image === 'PNGDATA'));
    assert.ok(media.some(c => c.args.includes('group-1') && c.file === 'XLSXDATA'));
    assert.ok(!argv.some(a => a.includes('bad001') && a.includes('--image')), '正文发送失败就不再发附件');
    assert.ok(argv.some(a => a[0] === 'mail' && a[3] === 'a001@example.com,cc@example.com'));
    const cal = argv.find(a => a[0] === 'calendar');
    assert.deepEqual(cal.slice(cal.indexOf('--attendee'), cal.indexOf('--attendee') + 2), ['--attendee', 'b002@example.com']);
    assert.equal(cal[cal.indexOf('--start') + 1], '2026-12-01T10:30:00');
});

test('stops sending further items once the page disconnects', async () => {
    reset(LOGGED_IN);
    sender.setOverridesForTest({ desktop: true });
    intranet();
    let sent = 0;
    const plan = sender.parsePlan({ single: ['a001', 'a002', 'a003'].map(to => ({ to, text: 'x' })) });
    const done = await inDefault(() => sender.send(plan, { onEvent: e => { if (e.type === 'step') sent += 1; }, isCancelled: () => sent >= 1 }));
    assert.equal(done.cancelled, true);
    assert.equal(calls().filter(c => c.args[1] === 'send-to-user').length, 1);
});

test('email and calendar auto-run mail autodiscover with the logged-in user\'s mailbox and retry', async () => {
    reset(LOGGED_IN);
    fs.writeFileSync(path.join(sandbox, 'need-discover'), '1');
    fs.rmSync(path.join(sandbox, 'discovered.txt'), { force: true });
    runner.saveConfig({ email: '' });
    sender.setOverridesForTest({ desktop: true });
    intranet();
    const events = [];
    const plan = sender.parsePlan({
        email: { users: ['a001'], subject: 's', body: 'b' },
        meet: { users: ['b002'], subject: 's', start: '2026-12-01T10:30:00', end: '2026-12-01T11:00:00', body: 'b' }
    });
    const done = await inDefault(() => sender.send(plan, { onEvent: e => events.push(e) }));
    assert.deepEqual([done.sent, done.failed], [2, 0]);
    assert.equal(fs.readFileSync(path.join(sandbox, 'discovered.txt'), 'utf8'), 'a00123456@example.com', '用登录工号查到的本人邮箱做 autodiscover');
    const steps = events.filter(e => e.type === 'step');
    assert.match(steps[0].info, /已自动配置邮箱服务器/);
    assert.equal(calls().filter(c => c.args[0] === 'mail' && c.args[1] === 'autodiscover').length, 1, '只补做一次');
    fs.rmSync(path.join(sandbox, 'need-discover'));
});

test('when the CLI is logged out on the intranet desktop, status logs in silently through WeLink PC (no click needed)', async () => {
    reset(LOGGED_OUT);
    loginMode('pcsession');
    sender.setOverridesForTest({ desktop: true });
    intranet();
    const out = await inDefault(() => runner.silentLogin({ force: true }).then(() => sender.status({ refresh: true })));
    assert.deepEqual([out.visible, out.ready, out.uid], [true, true, 'a00123456']);
    assert.deepEqual(logins(), ['pcsession']);
});

test('silent login gives up at once when a QR scan is required and tells the user to scan', async () => {
    reset(LOGGED_OUT);
    loginMode('qr');
    sender.setOverridesForTest({ desktop: true });
    intranet();
    const started = Date.now();
    const attempt = await inDefault(() => runner.silentLogin({ force: true }));
    assert.equal(attempt.ok, false);
    assert.equal(attempt.needScan, true);
    assert.ok(Date.now() - started < 10000, '不挂着等扫码');
    // 刚失败过：2 分钟内不反复尝试，状态提示去扫码
    const out = await inDefault(() => sender.status({ refresh: true }));
    assert.deepEqual([out.visible, out.ready], [true, false]);
    assert.equal(logins().length, 1);
});

test('the message preview and the template boxes scroll although the main editor hides its overflow', () => {
    const page = require('node:fs').readFileSync(require('node:path').join(__dirname, '../frontend/pages/expedite.html'), 'utf8');
    for (const selector of ['.welink-send-dialog textarea', '.template-group textarea']) {
        const start = page.indexOf(`        ${selector} {`);
        assert.ok(start > 0, selector);
        assert.match(page.slice(start, page.indexOf('}', start)), /overflow-y: auto/, selector);
    }
});
