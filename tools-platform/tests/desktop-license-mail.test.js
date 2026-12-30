const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mailer = require('../backend/models/desktop-license-mail');
const network = require('../backend/models/channels/welink-network');
const { readConfig } = require('../backend/models/f12-license-desktop');
const { encodeMachineCode, decodeMachineCode } = require('../backend/models/desktop-machine-code');

const root = path.join(__dirname, '..');
const machineCode = encodeMachineCode({ machineId: 'a'.repeat(32), host: 'DESKTOP-演示电脑-01', platform: 'win32', arch: 'x64', source: 'win32' });
const form = { machine: { machineCode, host: 'DESKTOP-01', platform: 'win32' }, applicantName: '张三', applicantNote: '', clientVersion: '9.9.9' };
test.afterEach(() => { network.setOverridesForTest({}); delete process.env.HUAWEI_INTRANET; });

test('the recipient follows the network and is not named as intranet or extranet', async () => {
    const config = readConfig();
    process.env.HUAWEI_INTRANET = '1';
    const inside = await mailer.prepare(form);
    process.env.HUAWEI_INTRANET = '0';
    const outside = await mailer.prepare(form);
    assert.equal(inside.email, config.requestEmailIntranet);
    assert.equal(outside.email, config.requestEmail);
    for (const mail of [inside, outside]) {
        assert.ok(mail.url.startsWith(`mailto:${mail.email}?subject=`));
        assert.doesNotMatch(mail.text, /内网|外网/);
    }
});

test('the mail carries an intact machine code and a prefilled issuing link', () => {
    const mail = mailer.buildMail({ ...form, adminUrl: 'https://hub.example/admin' });
    assert.ok(mail.body.split('\n').includes(machineCode));
    const link = new URL(mail.body.match(/签发入口：(\S+)/)[1]);
    assert.deepEqual([link.searchParams.get('view'), link.searchParams.get('label')], ['issue', '张三']);
    assert.equal(decodeMachineCode(link.searchParams.get('machine')).valid, true);
});

test('long input stays below the Windows link limit without losing the machine code', () => {
    const mail = mailer.buildMail({ ...form, applicantName: '名'.repeat(80), applicantNote: '说明'.repeat(200), adminUrl: readConfig().licenseAdminUrl });
    const url = mailer.toMailto('someone@example.com', mail);
    assert.ok(url.length <= 2000, String(url.length));
    assert.ok(decodeURIComponent(url).includes(machineCode));
});

test('an applicant and a machine code are required', () => {
    assert.throws(() => mailer.buildMail({ ...form, applicantName: ' ', adminUrl: 'https://x' }), { code: 'APPLICANT_REQUIRED' });
    assert.throws(() => mailer.buildMail({ ...form, machine: null, adminUrl: 'https://x' }), { code: 'MACHINE_UNAVAILABLE' });
});

test('activation window, preload and main process are wired together', () => {
    const read = file => fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(read('desktop-license-preload.js'), /mailRequest: form => ipcRenderer\.invoke\('desktop-license:request-mail', form\)/);
    assert.match(read('electron-main.js'), /ipcMain\.handle\('desktop-license:request-mail'/);
    const page = read('frontend/pages/desktop-license-activation.html');
    assert.match(page, /id="btn-mail"/);
    assert.match(page, /id="btn-mail-copy"/);
});
