const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'f12-license-desktop-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.F12_LICENSE_SIGNING_KEY_FILE = path.join(sandbox, 'local-key.json');
process.env.TOOLS_DESKTOP_RUNTIME = '1';
process.env.TOOLS_DESKTOP_LICENSE_STATUS_PATH = path.join(sandbox, 'status.json');
test.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

const root = path.join(__dirname, '..');
const desktop = require('../backend/models/f12-license-desktop');
const service = require('../backend/models/f12-license-service');
const { decodeMachineCode } = require('../backend/models/desktop-machine-code');
const page = fs.readFileSync(path.join(root, 'backend/builtin-tools/f12-to-extension/index.html'), 'utf8');

test('desktop packages embed the server public key, never the local signing key', async () => {
    assert.equal(desktop.isDesktop(), true);
    const config = await desktop.packagingConfig();
    assert.deepEqual(Object.keys(config.publicKeyJwk).sort(), ['crv', 'kty', 'x', 'y']);
    assert.notEqual(config.publicKeyJwk.x, service.getPublicKeyJwk().x);
    assert.match(config.validationUrl, /^https:\/\/.+\/api\/public\/f12-license\/validate$/);
});

test('the request carries a machine code that the license hub accepts', async () => {
    const { licenseRequest } = await desktop.packagingConfig();
    assert.equal(decodeMachineCode(licenseRequest.machineCode).valid, true);
    assert.match(licenseRequest.email, /^[^@\s]+@[^@\s]+$/);
    assert.equal(licenseRequest.clientVersion, require('../package.json').version);
});

test('the recipient follows the current network', async () => {
    const network = require('../backend/models/channels/welink-network');
    const saved = process.env.HUAWEI_INTRANET;
    delete process.env.HUAWEI_INTRANET;
    const { requestEmail, requestEmailIntranet } = desktop.readConfig();
    const online = { lookup: async () => ({ address: '10.0.0.1' }), connect: async () => {} };
    const offline = { lookup: async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); } };
    try {
        network.setOverridesForTest(online);
        assert.equal((await desktop.packagingConfig({ refreshNetwork: true })).licenseRequest.email, requestEmailIntranet);
        network.setOverridesForTest(offline);
        assert.equal((await desktop.packagingConfig({ refreshNetwork: true })).licenseRequest.email, requestEmail);
        assert.notEqual(requestEmail, requestEmailIntranet);
    } finally {
        network.setOverridesForTest({});
        if (saved !== undefined) process.env.HUAWEI_INTRANET = saved;
    }
});

test('the packer page writes the email with product, applicant and machine code', () => {
    const start = page.indexOf('    function buildLicenseRequest() {');
    const source = page.slice(start, page.indexOf('\n    }\n', start) + 6);
    const values = { extName: '演示 & 插件', licenseRequestName: '张三', licenseRequestNote: '', extVersion: '1.2.0' };
    const build = new Function('document', 'licenseRequestInfo', 'resolvedLicenseAdminUrl', `${source}; return buildLicenseRequest();`);
    const mail = build({ getElementById: id => ({ value: values[id] }) }, { machineCode: 'DPMC1.a.b', clientVersion: '9.9.9' }, 'https://hub.example/admin');
    assert.equal(mail.subject, '[F12 License 申请] 演示 & 插件 - 张三');
    for (const line of ['插件名称：演示 & 插件', '申请人：张三', '机器码：DPMC1.a.b', '桌面版版本：9.9.9']) assert.ok(mail.body.includes(line), line);
    const hub = new URL(mail.body.match(/签发入口：(\S+)/)[1]);
    assert.deepEqual([hub.searchParams.get('view'), hub.searchParams.get('product'), hub.searchParams.get('label')], ['f12Issue', '演示 & 插件', '张三']);
});
