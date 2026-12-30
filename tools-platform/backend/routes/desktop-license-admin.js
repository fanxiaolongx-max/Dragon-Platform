const express = require('express');
const fs = require('fs/promises');
const path = require('path');
const { requireCurrentSuperAdmin, checkHtmlAuth } = require('../middleware/auth');
const { versionAssetUrls } = require('../models/asset-versioning');
const authority = require('../models/desktop-license-authority');
const registry = require('../models/desktop-license-registry');
const f12LicenseService = require('../models/f12-license-service');
const f12LicenseRegistry = require('../models/f12-license-registry');
const { parseDeviceCode } = require('../models/f12-device-code');
const f12ScriptPresetsRepository = require('../models/f12-script-presets-repository');
const { DEFAULT_TENANT_ID, runWithTenant } = require('../models/tenant-context');
const f12BuiltinCatalog = require('../builtin-tools/f12-to-extension/builtin-catalog');

const F12_LICENSE_DISABLED_BUILTINS = new Set([
    'netcare-rfc-word',
    'ppo-traffic-autofill',
    'overseas-salary-calculator'
]);

async function buildF12ProductCatalog(allRecords) {
    const builtin = Object.entries(f12BuiltinCatalog || {}).map(([id, item]) => ({
        id,
        name: String(item && item.name || '').trim(),
        nameEn: String(item && item.nameEn || '').trim(),
        description: String(item && item.description || '').trim(),
        licenseSupported: !F12_LICENSE_DISABLED_BUILTINS.has(id)
    })).filter(item => item.name);

    let server = [];
    try {
        const presets = await runWithTenant(DEFAULT_TENANT_ID, () => f12ScriptPresetsRepository.listPresets());
        server = (Array.isArray(presets) ? presets : []).map(item => ({
            id: item.id,
            name: String(item.name || '').trim(),
            description: String(item.description || '').trim(),
            licenseSupported: true
        })).filter(item => item.name);
    } catch (_) {
        server = [];
    }

    const history = [...new Set(
        (allRecords || []).map(record => String(record && record.productId || '').trim()).filter(Boolean)
    )].sort((left, right) => left.localeCompare(right, 'zh-CN'));

    const products = [...new Set([
        ...builtin.filter(item => item.licenseSupported).map(item => item.name),
        ...server.map(item => item.name),
        ...history,
        ...builtin.filter(item => !item.licenseSupported).map(item => item.name)
    ])];

    return { products, productCatalog: { builtin, server, history } };
}

const router = express.Router();
const publicDir = path.join(__dirname, '../../frontend');
const pagePath = path.join(__dirname, '../views/desktop-license-admin.html');

function noStore(req, res, next) {
    res.setHeader('Cache-Control', 'no-store');
    next();
}

async function sendPage(req, res, next) {
    try {
        const html = await fs.readFile(pagePath, 'utf8');
        res.type('html').send(versionAssetUrls(html, { publicDir }));
    } catch (error) {
        next(error);
    }
}

const pageRouter = express.Router();
pageRouter.get(['/desktop-license-admin', '/desktop-license-admin.html', '/pages/desktop-license-admin.html'],
    noStore, checkHtmlAuth, requireCurrentSuperAdmin, sendPage);

router.use((req, _res, next) => {
    req.suppressBodyLog = true;
    req.suppressResponseLog = true;
    next();
}, noStore, requireCurrentSuperAdmin);

router.get('/', (req, res) => {
    try {
        res.json({ success: true, licenses: registry.listRecords({ includeArchived: req.query.includeArchived === '1' }) });
    } catch (error) {
        res.status(500).json({ error: error.message || '读取 EXE License 失败' });
    }
});

// 签发前预览机器码：解析设备信息，并提示该设备是否已绑定过其他 License
router.post('/machine-code/inspect', (req, res) => {
    const result = authority.inspectMachineCode(req.body && req.body.machineCode);
    res.status(result.valid ? 200 : 400).json(result.valid ? { success: true, machine: result } : { error: result.error, reasonCode: result.reasonCode });
});

// ── 桌面端在线申请：列表 / 一键审批（可改有效期，默认 30 天）/ 拒绝 ──
const requests = require('../models/desktop-license-requests-repository');
router.get('/requests', async (req, res) => {
    try {
        res.json({ success: true, requests: await requests.listRequests({ status: req.query.status === 'all' ? '' : (req.query.status || 'pending'), limit: req.query.limit }) });
    } catch (error) {
        res.status(500).json({ error: error.message || '读取申请失败' });
    }
});

router.post('/requests/:requestId/approve', async (req, res) => {
    try {
        res.json({ success: true, ...await requests.approveRequest(req.params.requestId, { ...(req.body || {}), decidedBy: req.user && req.user.username }) });
    } catch (error) {
        res.status(400).json({ error: error.message || '审批失败' });
    }
});

router.post('/requests/:requestId/reject', async (req, res) => {
    try {
        res.json({ success: true, request: await requests.rejectRequest(req.params.requestId, { reason: req.body && req.body.reason, decidedBy: req.user && req.user.username }) });
    } catch (error) {
        res.status(400).json({ error: error.message || '操作失败' });
    }
});

router.post('/issue', (req, res) => {
    try {
        res.json({ success: true, ...authority.issue(req.body || {}) });
    } catch (error) {
        res.status(400).json({ error: error.message || '签发 EXE License 失败' });
    }
});

// ── F12 浏览器插件 License 统一管理 ──
router.get('/f12', async (req, res) => {
    try {
        const includeArchived = req.query.includeArchived === '1';
        const wantedProduct = String(req.query.productId || '').trim();
        const keyword = String(req.query.q || '').trim().toLocaleLowerCase();
        const allRecords = f12LicenseRegistry.listRecords({ includeArchived: true });
        const licenses = allRecords.filter(record => {
            if (!includeArchived && record.status === 'archived') return false;
            if (wantedProduct && record.productId !== wantedProduct) return false;
            if (!keyword) return true;
            return [record.productId, record.label, record.licenseId, record.month, record.status, record.deviceId]
                .some(value => String(value || '').toLocaleLowerCase().includes(keyword));
        });
        const { products, productCatalog } = await buildF12ProductCatalog(allRecords);
        res.json({
            success: true,
            licenses,
            products,
            productCatalog,
            smartDefault: f12LicenseService.resolveSmartMonth()
        });
    } catch (error) {
        res.status(500).json({ error: error.message || '读取 F12 插件 License 失败' });
    }
});

// 签发前预览设备码：校验格式，并提示该设备已有的有效授权
router.post('/f12-device/inspect', (req, res) => {
    try {
        const deviceId = parseDeviceCode(req.body && req.body.deviceCode);
        if (!deviceId) return res.status(400).json({ error: '请填写设备码' });
        const now = Date.now();
        const licenses = f12LicenseRegistry.listRecords({ includeArchived: false })
            .filter(record => record.deviceId === deviceId && record.status === 'active' && record.expiresAt > now)
            .map(({ licenseId, productId, label, expiresAt }) => ({ licenseId, productId, label, expiresAt }));
        res.json({ success: true, deviceId, licenses });
    } catch (error) {
        res.status(400).json({ error: error.message || '设备码无效' });
    }
});

router.post('/f12/issue', (req, res) => {
    try {
        const body = req.body || {};
        const issued = f12LicenseService.issueMonthlyLicense({
            productId: body.productId,
            label: body.label,
            deviceCode: body.deviceCode,
            month: body.month,
            days: body.days,
            expiresAt: body.expiresAt,
            startImmediately: body.startImmediately !== false
        });
        res.json({ success: true, ...issued });
    } catch (error) {
        res.status(400).json({ error: error.message || '签发 F12 插件 License 失败' });
    }
});

router.post('/f12/:licenseId/renew', (req, res) => {
    try {
        const body = req.body || {};
        const issued = f12LicenseService.renewLicense(req.params.licenseId, {
            month: body.month,
            days: body.days,
            expiresAt: body.expiresAt,
            label: body.label,
            deviceCode: body.deviceCode,
            startImmediately: body.startImmediately !== false
        });
        res.json({ success: true, ...issued });
    } catch (error) {
        res.status(error.status || 400).json({ error: error.message || '续期 F12 插件 License 失败' });
    }
});

router.post('/f12/:licenseId/revoke', (req, res) => {
    try {
        res.json({
            success: true,
            record: f12LicenseRegistry.setStatus(req.params.licenseId, 'revoked', {
                reason: req.body && req.body.reason
            })
        });
    } catch (error) {
        res.status(400).json({ error: error.message || '撤销 F12 插件 License 失败' });
    }
});

router.post('/f12/:licenseId/restore', (req, res) => {
    try {
        res.json({
            success: true,
            record: f12LicenseRegistry.setStatus(req.params.licenseId, 'active')
        });
    } catch (error) {
        res.status(400).json({ error: error.message || '恢复 F12 插件 License 失败' });
    }
});

router.post('/f12/:licenseId/archive', (req, res) => {
    try {
        res.json({
            success: true,
            record: f12LicenseRegistry.setStatus(req.params.licenseId, 'archived')
        });
    } catch (error) {
        res.status(400).json({ error: error.message || '归档 F12 插件 License 失败' });
    }
});

router.post('/:licenseId/renew', (req, res) => {
    try {
        res.json({ success: true, ...authority.renew(req.params.licenseId, req.body || {}) });
    } catch (error) {
        res.status(400).json({ error: error.message || '续期失败' });
    }
});

router.post('/:licenseId/revoke', (req, res) => {
    try {
        res.json({ success: true, record: registry.setStatus(req.params.licenseId, 'revoked', req.body && req.body.reason) });
    } catch (error) {
        res.status(400).json({ error: error.message || '失效操作失败' });
    }
});

router.post('/:licenseId/restore', (req, res) => {
    try {
        res.json({ success: true, record: registry.setStatus(req.params.licenseId, 'active') });
    } catch (error) {
        res.status(400).json({ error: error.message || '恢复失败' });
    }
});

router.post('/:licenseId/archive', (req, res) => {
    try {
        res.json({ success: true, record: registry.setStatus(req.params.licenseId, 'archived') });
    } catch (error) {
        res.status(400).json({ error: error.message || '归档失败' });
    }
});

module.exports = router;
module.exports.pageRouter = pageRouter;
