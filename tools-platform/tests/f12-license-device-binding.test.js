const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'f12-license-device-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.F12_LICENSE_SIGNING_KEY_FILE = path.join(sandbox, 'key.json');
process.env.F12_LICENSE_REGISTRY_FILE = path.join(sandbox, 'registry.json');
test.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

const service = require('../backend/models/f12-license-service');
const registry = require('../backend/models/f12-license-registry');
const { encodeDeviceCode, parseDeviceCode } = require('../backend/models/f12-device-code');
const toolDir = path.join(__dirname, '../backend/builtin-tools/f12-to-extension');
const deviceModule = require(path.join(toolDir, 'license-device.js'));
const packer = require(path.join(toolDir, 'packer-core.js'));

const DEVICE = 'A'.repeat(43);
const OTHER = 'B'.repeat(43);

// 只实现设备模块用到的 IndexedDB 部分；每个实例相当于一个独立浏览器
function fakeBrowser() {
    const saved = new Map();
    const done = (result, error) => {
        const operation = { result, error };
        queueMicrotask(() => (error ? operation.onerror : operation.onsuccess)());
        return operation;
    };
    const store = {
        get: key => done(saved.get(key)),
        add: (value, key) => (saved.has(key) ? done(null, new Error('exists')) : (saved.set(key, value), done(key)))
    };
    return { open: () => done({ transaction: () => ({ objectStore: () => store }), close() {} }) };
}
// 与插件包里的执行方式一致：运行 source() 产出的代码
function loadDevice(indexedDB) {
    const scope = {};
    new Function('globalThis', 'indexedDB', 'navigator', deviceModule.source())(scope, indexedDB, {});
    return scope.F12LicenseDevice;
}

test('device codes reject typos, desktop machine codes and other formats', () => {
    assert.equal(parseDeviceCode(` ${encodeDeviceCode(DEVICE)}\n`), DEVICE);
    assert.equal(parseDeviceCode(''), '');
    assert.throws(() => parseDeviceCode(encodeDeviceCode(DEVICE).replace('AAA', 'AAB')), /校验失败/);
    assert.throws(() => parseDeviceCode('DPMC1.x.y'), /桌面版的机器码/);
    assert.throws(() => parseDeviceCode('hello'), /格式无效/);
});

test('the binding is signed, recorded, kept on renewal and can be moved', () => {
    const issued = service.issueMonthlyLicense({ productId: 'Demo', days: 30, deviceCode: encodeDeviceCode(DEVICE) });
    assert.equal(service.verifyLicenseToken(issued.token).payload.deviceId, DEVICE);
    assert.equal(registry.listRecords().find(r => r.licenseId === issued.payload.licenseId).deviceId, DEVICE);
    for (const input of [{ days: 30 }, { month: '2030-01' }, { expiresAt: Date.now() + 90 * 864e5 }, {}]) {
        assert.equal(service.renewLicense(issued.payload.licenseId, input).payload.deviceId, DEVICE);
    }
    const moved = service.renewLicense(issued.payload.licenseId, { days: 30, deviceCode: encodeDeviceCode(OTHER) });
    assert.equal(moved.payload.deviceId, OTHER);
    assert.throws(() => service.issueMonthlyLicense({ productId: 'Demo', days: 30, deviceCode: 'bad' }), /设备码/);
});

test('shared licenses stay unbound', () => {
    const { payload } = service.issueMonthlyLicense({ productId: 'Demo', days: 30 });
    assert.equal('deviceId' in payload, false);
    assert.equal('deviceId' in service.renewLicense(payload.licenseId, { days: 30 }).payload, false);
});

test('each browser has its own stable device code that the server accepts', async () => {
    const browser = fakeBrowser();
    const [first, reopened] = await Promise.all([loadDevice(browser).identity(), loadDevice(browser).identity()]);
    const other = await loadDevice(fakeBrowser()).identity();
    assert.equal(first.code, reopened.code);
    assert.notEqual(first.code, other.code);
    assert.equal(parseDeviceCode(first.code), first.id);

    const device = loadDevice(browser);
    assert.equal(await device.check({ deviceId: first.id }, true), '');
    assert.equal(await device.check({ deviceId: other.id }, true), 'wrongDevice');
    assert.equal(await device.check({ deviceId: other.id }, false), 'wrongDevice');
    assert.equal(await device.check({}, true), 'deviceRequired');
    assert.equal(await device.check({}, false), '');
});

test('request emails stay within the Windows link limit and carry the device code', async () => {
    const mail = await loadDevice(fakeBrowser()).prepareMail({
        contact: { email: 'a@example.com', emailIntranet: '', adminUrl: 'https://example.com/desktop-license-admin' },
        product: '名称很长的插件'.repeat(10), version: '1.0.0', applicant: '张三'
    });
    assert.ok(mail.url.length <= 1900 && mail.url.startsWith('mailto:a@example.com?'));
    assert.match(decodeURIComponent(mail.url), /F12D1\./);
    assert.match(mail.text, /view=f12Issue.*device=F12D1\./);
});

test('packed extensions include the device module and the binding switch', () => {
    const build = license => packer.buildPackage({
        name: 'Demo', version: '1.0.0', matches: 'https://example.com/*', code: '1',
        license: { enabled: true, productId: 'Demo', validationUrl: 'https://example.com/v', publicKeyJwk: service.getPublicKeyJwk(), ...license }
    }).files;
    const bound = build({ deviceBinding: true });
    new Function(bound['popup.js']);
    assert.ok(bound['popup.html'].indexOf('license-device.js') < bound['popup.html'].indexOf('popup.js'));
    assert.match(bound['popup.js'], /"deviceBinding":\s*true/);
    assert.match(build({})['popup.js'], /"deviceBinding":\s*false/);
    assert.equal(build({ enabled: false })['license-device.js'], undefined);
});

test('the Chrome Capture template ships the same guard and device module as the source', async () => {
    const zip = await JSZip.loadAsync(fs.readFileSync(path.join(toolDir, 'chrome-capture-pro.template.zip')));
    for (const name of ['license-guard.js', 'license-device.js', 'layout/popup.html', 'layout/options.html']) {
        assert.equal(await zip.file(name).async('string'), fs.readFileSync(path.join(toolDir, 'chrome-capture-pro', name), 'utf8'), name);
    }
    assert.equal(await zip.file('license-device.js').async('string'), deviceModule.source());
});
