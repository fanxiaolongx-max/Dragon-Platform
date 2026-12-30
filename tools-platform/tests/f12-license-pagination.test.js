const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'f12-license-pagination-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.F12_LICENSE_REGISTRY_FILE = path.join(sandbox, 'registry.json');
process.env.F12_LICENSE_SIGNING_KEY_FILE = path.join(sandbox, 'signing-key.json');

const express = require('express');
const registry = require('../backend/models/f12-license-registry');
const service = require('../backend/models/f12-license-service');
const { checkAuth } = require('../backend/middleware/auth');
const usersRepo = require('../backend/models/auth-users-repository');
const sessionsRepo = require('../backend/models/auth-sessions-repository');
const { tenantMiddleware } = require('../backend/models/tenant-context');
const desktopLicenseAdmin = require('../backend/routes/desktop-license-admin');
const packer = require('../backend/builtin-tools/f12-to-extension/packer-core');

const root = path.join(__dirname, '..');
const packerPage = fs.readFileSync(path.join(root, 'backend/builtin-tools/f12-to-extension/index.html'), 'utf8');
const adminPage = fs.readFileSync(path.join(root, 'backend/views/desktop-license-admin.html'), 'utf8');

test.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

function add(productId, label, month) {
    return registry.createRecord({
        productId,
        label,
        month,
        notBefore: Date.now() - 60000,
        expiresAt: Date.now() + 86400000,
        token: `${productId}-${label}-${month}`
    });
}

test('F12 License records support extension filtering, search and paging', () => {
    add('扩展甲', '设备 A', '2026-09');
    add('扩展甲', '设备 B', '2026-10');
    add('扩展乙', '测试对象', '2026-09');

    const firstPage = registry.queryRecords({ productId: '扩展甲', page: 1, pageSize: 1 });
    assert.equal(firstPage.total, 2);
    assert.equal(firstPage.totalPages, 2);
    assert.equal(firstPage.items.length, 1);
    assert.deepEqual(firstPage.products, ['扩展甲', '扩展乙']);

    const secondPage = registry.queryRecords({ productId: '扩展甲', page: 2, pageSize: 1 });
    assert.equal(secondPage.page, 2);
    assert.notEqual(firstPage.items[0].licenseId, secondPage.items[0].licenseId);

    const searched = registry.queryRecords({ q: '测试对象', pageSize: 10 });
    assert.equal(searched.total, 1);
    assert.equal(searched.items[0].productId, '扩展乙');
});

test('F12 smart issuance rolls over to next month at month-end and activates immediately', () => {
    const monthEndNow = new Date('2026-12-30T08:56:54.000Z');
    const rolled = service.issueMonthlyLicense({
        productId: 'SV/CFC 满意度监控',
        label: '月底签发测试',
        now: monthEndNow
    });
    assert.equal(rolled.payload.month, '2027-01');
    assert.equal(rolled.payload.expiresAt, Date.UTC(2027, 1, 1, 0, 0, 0, 0));
    assert.ok(rolled.payload.notBefore <= monthEndNow.getTime(), '月底顺延签发必须当天立即生效');
    assert.equal(rolled.validityMode, 'smart-month');
    assert.deepEqual(rolled.smartRollover, {
        fromMonth: '2026-12',
        toMonth: '2027-01',
        remainingDaysInCurrentMonth: 2,
        thresholdDays: service.SMART_MONTH_ROLLOVER_DAYS
    });
    assert.equal(
        service.verifyLicenseToken(rolled.token, { productId: 'SV/CFC 满意度监控', now: monthEndNow.getTime() }).valid,
        true,
        '月底顺延后的 License 必须立即可验证通过'
    );
    assert.equal(
        service.verifyLicenseToken(rolled.token, { productId: 'SV/CFC 满意度监控', now: Date.UTC(2027, 0, 15) }).valid,
        true
    );
    assert.equal(
        service.verifyLicenseToken(rolled.token, { productId: 'SV/CFC 满意度监控', now: Date.UTC(2027, 1, 1) }).valid,
        false
    );

    const midMonthNow = new Date('2026-12-10T10:00:00.000Z');
    const normal = service.issueMonthlyLicense({
        productId: 'SV/CFC 满意度监控',
        now: midMonthNow
    });
    assert.equal(normal.payload.month, '2026-12');
    assert.equal(normal.payload.notBefore, Date.UTC(2026, 11, 1, 0, 0, 0, 0));
    assert.equal(normal.payload.expiresAt, Date.UTC(2027, 0, 1, 0, 0, 0, 0));
    assert.equal(normal.smartRollover, null);

    // Explicit month still honored even at month-end
    const explicit = service.issueMonthlyLicense({
        productId: 'SV/CFC 满意度监控',
        month: '2026-12',
        now: monthEndNow
    });
    assert.equal(explicit.payload.month, '2026-12');
    assert.equal(explicit.validityMode, 'month');

    // Scheduled future month when startImmediately is explicitly false
    const scheduled = service.issueMonthlyLicense({
        productId: 'SV/CFC 满意度监控',
        month: '2027-02',
        now: monthEndNow,
        startImmediately: false
    });
    assert.equal(scheduled.payload.notBefore, Date.UTC(2027, 1, 1, 0, 0, 0, 0));
    assert.equal(
        service.verifyLicenseToken(scheduled.token, { productId: 'SV/CFC 满意度监控', now: monthEndNow.getTime() }).reasonCode,
        'NOT_YET_VALID'
    );
});

test('F12 flexible issuance (days / custom expiresAt) and smart renewal stay F12L1 compatible', () => {
    const now = new Date('2026-12-30T08:56:54.000Z');
    const byDays = service.issueMonthlyLicense({
        productId: '题库与答题助手',
        label: '季度授权',
        days: 90,
        now
    });
    assert.equal(byDays.validityMode, 'days');
    assert.match(byDays.payload.month, /^\d{4}-(?:0[1-9]|1[0-2])$/);
    assert.equal(byDays.payload.expiresAt, now.getTime() + 90 * 86400000);
    assert.equal(service.verifyLicenseToken(byDays.token, { productId: '题库与答题助手', now: now.getTime() }).valid, true);
    assert.equal(registry.checkPayload(byDays.payload).valid, true);

    const customExpiry = Date.UTC(2027, 5, 30, 15, 59, 59);
    const byDate = service.issueMonthlyLicense({
        productId: 'Chrome Capture Pro',
        expiresAt: customExpiry,
        now
    });
    assert.equal(byDate.validityMode, 'custom');
    assert.equal(byDate.payload.month, '2027-06');
    assert.equal(byDate.payload.expiresAt, customExpiry);
    assert.equal(service.verifyLicenseToken(byDate.token, { productId: 'Chrome Capture Pro', now: now.getTime() }).valid, true);

    // Renewing an expired 2026-11 record on 2026-12-30 should jump straight to 2027-01, NOT 2026-12
    const oldNov = service.issueMonthlyLicense({
        productId: '题库与答题助手',
        month: '2026-11',
        label: '老用户',
        now: new Date('2026-11-05T00:00:00Z')
    });
    const smartRenewed = service.renewLicense(oldNov.payload.licenseId, { now });
    assert.equal(smartRenewed.payload.month, '2027-01');
    assert.ok(smartRenewed.payload.notBefore <= now.getTime());
    assert.equal(smartRenewed.record.label, '老用户');
    assert.equal(registry.getRecord(oldNov.payload.licenseId).renewedBy, smartRenewed.payload.licenseId);

    // Renewing a 2027-01 record on 2026-12-30 advances to 2027-02
    const nextMonthRenewed = service.renewLicense(smartRenewed.payload.licenseId, { now });
    assert.equal(nextMonthRenewed.payload.month, '2027-02');
    assert.ok(nextMonthRenewed.payload.notBefore <= now.getTime());

    // Renewing by +30 days extends from max(now, previous.expiresAt)
    const plus30 = service.renewLicense(byDays.payload.licenseId, { days: 30, now });
    assert.equal(plus30.payload.expiresAt, byDays.payload.expiresAt + 30 * 86400000);

    // Packaged extension inspectLicenseToken check remains compatible
    const pkg = packer.buildPackage({
        name: '题库与答题助手',
        version: '1.0.0',
        description: 'test',
        matches: 'https://ilearning.huawei.com/*',
        world: 'MAIN',
        includePopup: true,
        manualLaunch: true,
        code: 'console.log("ok");',
        license: {
            enabled: true,
            productId: '题库与答题助手',
            validationUrl: 'https://tools.example.com/api/public/f12-license/validate',
            publicKeyJwk: byDays.publicKeyJwk
        }
    });
    assert.ok(pkg.files['popup.js'].includes('F12L1'));
});

test('Unified License Hub API exposes F12 plugin management exclusively to super admin', async t => {
    const accounts = [
        { username: 'f12-super', role: 'admin', tenantId: 'default', isSuper: true },
        { username: 'f12-team-admin', role: 'admin', tenantId: 'f12-team' },
        { username: 'f12-viewer', role: 'viewer', tenantId: 'default' }
    ];
    for (const account of accounts) {
        await usersRepo.createUser({ ...account, passwordHash: 'fixture' });
        await sessionsRepo.saveSession(account.username, account.username, account.role, Date.now() + 60000, account.tenantId);
    }

    const app = express();
    app.use(express.json());
    app.use('/api', checkAuth, tenantMiddleware);
    app.use('/api/desktop-licenses', desktopLicenseAdmin);
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/api/desktop-licenses/f12`;

    for (const user of ['f12-team-admin', 'f12-viewer']) {
        const headers = { Authorization: `Bearer ${user}`, 'Content-Type': 'application/json' };
        assert.equal((await fetch(base, { headers })).status, 403);
        assert.equal((await fetch(`${base}/issue`, { method: 'POST', headers, body: JSON.stringify({ productId: 'X' }) })).status, 403);
    }

    const superHeaders = { Authorization: 'Bearer f12-super', 'Content-Type': 'application/json' };
    const listRes = await (await fetch(base, { headers: superHeaders })).json();
    assert.equal(listRes.success, true);
    assert.ok(Array.isArray(listRes.licenses));
    assert.ok(Array.isArray(listRes.products) && listRes.products.includes('SV/CFC 满意度监控'));
    assert.ok(listRes.productCatalog && Array.isArray(listRes.productCatalog.builtin));
    assert.ok(listRes.smartDefault && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(listRes.smartDefault.month));

    const issued = await (await fetch(`${base}/issue`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ productId: 'Chrome Capture Pro', label: '统一中枢签发', days: 30 })
    })).json();
    assert.equal(issued.success, true);
    assert.ok(issued.token.startsWith('F12L1.'));
    const licenseId = issued.payload.licenseId;

    const renewed = await (await fetch(`${base}/${licenseId}/renew`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ days: 60 })
    })).json();
    assert.equal(renewed.success, true);
    assert.notEqual(renewed.payload.licenseId, licenseId);

    const revoked = await (await fetch(`${base}/${licenseId}/revoke`, {
        method: 'POST',
        headers: superHeaders,
        body: JSON.stringify({ reason: '测试撤销' })
    })).json();
    assert.equal(revoked.record.status, 'revoked');

    const restored = await (await fetch(`${base}/${licenseId}/restore`, {
        method: 'POST',
        headers: superHeaders
    })).json();
    assert.equal(restored.record.status, 'active');

    const archived = await (await fetch(`${base}/${licenseId}/archive`, {
        method: 'POST',
        headers: superHeaders
    })).json();
    assert.equal(archived.record.status, 'archived');

    const filteredActive = await (await fetch(base, { headers: superHeaders })).json();
    assert.equal(filteredActive.licenses.some(item => item.licenseId === licenseId), false, '默认隐藏已归档');
    const filteredWithArchived = await (await fetch(`${base}?includeArchived=1`, { headers: superHeaders })).json();
    assert.equal(filteredWithArchived.licenses.some(item => item.licenseId === licenseId), true);
});

test('Unified License Hub UI manages F12 plugins with smart rollover, filtering and pagination', () => {
    for (const id of [
        'viewF12Registry', 'viewF12Issue', 'f12ProductFilter', 'f12PageSize',
        'f12PrevPage', 'f12NextPage', 'f12PageInfo', 'f12PluginPills',
        'f12IssueModeTabs', 'f12IssuePreview', 'f12RenewModal'
    ]) {
        assert.match(adminPage, new RegExp(`id="${id}"`));
    }

    const elements = new Map();
    const element = id => {
        if (!elements.has(id)) {
            elements.set(id, {
                id,
                value: id === 'pageSize' || id === 'f12PageSize' ? '10' : '',
                checked: id === 'f12IssueImmediate',
                innerHTML: '',
                textContent: '',
                style: {},
                dataset: {},
                classList: { toggle() {}, contains() { return false; } },
                querySelectorAll() { return []; },
                addEventListener() {}
            });
        }
        return elements.get(id);
    };
    const context = {
        document: {
            title: 'License Hub',
            getElementById: element,
            querySelectorAll: () => [],
            querySelector: () => null,
            addEventListener() {}
        },
        localStorage: { getItem: () => '' },
        fetch: async () => ({ ok: true, json: async () => ({ licenses: [], requests: [], products: [] }) }),
        setInterval() {},
        setTimeout() {},
        clearTimeout() {}
    };
    const inlineScript = adminPage.match(/<script>([\s\S]*?)<\/script>/)[1];
    vm.runInNewContext(inlineScript, context);
    const smartDec30 = context.f12ComputeSmartDefault(Date.UTC(2026, 11, 30, 8, 56, 54));
    assert.equal(smartDec30.rolledOver, true);
    assert.equal(smartDec30.month, '2027-01');
    const smartDec10 = context.f12ComputeSmartDefault(Date.UTC(2026, 11, 10, 8, 0, 0));
    assert.equal(smartDec10.rolledOver, false);
    assert.equal(smartDec10.month, '2026-12');
});

test('F12 packer routes License issuance and management to unified License Hub and keeps script auto-load', () => {
    assert.match(packerPage, /id="openLicenseIssueBtn"/);
    assert.match(packerPage, /id="manageLicensesBtn"/);
    assert.match(packerPage, /openUnifiedLicenseHub\('f12Issue'\)/);
    assert.match(packerPage, /openUnifiedLicenseHub\('f12Registry'\)/);
    assert.doesNotMatch(packerPage, /id="licenseManager"/, '打包页不应保留独立的 License 管理弹窗');
    assert.doesNotMatch(packerPage, /id="issueLicenseBtn"/, '打包页不应保留单独签发本月 License 按钮');
    assert.match(packerPage, /getElementById\('builtinScriptSelect'\)\.addEventListener\('change'/);
    assert.match(packerPage, /await loadSelectedScript\(event\.target\.value\)/);
    assert.doesNotMatch(packerPage, /id="loadBuiltinBtn"/);
});
