// 内网直连共享（/api/lan-share，需登录）：本机界面查询可用性、生成带内网 IP 的共享链接、用别人的内网链接加入。
// 节点之间的接口在 routes/lan-peer.js（不登录，按链接令牌 / 节点密钥校验）。
const express = require('express');
const lanShare = require('../models/lan-share');
const { getTenantId } = require('../models/tenant-context');
const { isSuperAdmin } = require('../middleware/auth');

const router = express.Router();
const me = req => String(req.user?.username || '');
const handle = fn => async (req, res) => {
    if (!me(req)) return res.status(401).json({ code: 'AUTH_REQUIRED', error: '请先登录' });
    try {
        res.setHeader('Cache-Control', 'no-store');
        await fn(req, res);
    } catch (error) {
        if (!error.statusCode) console.error('[lan-share]', error);
        res.status(error.statusCode || 500).json({ code: error.code || 'LAN_SHARE_FAILED', error: error.statusCode ? error.message : '内网共享操作失败' });
    }
};
const ctx = req => ({ tenantId: getTenantId(), username: me(req) });

// 本机 WeLink 身份（共享前推荐扫码用）：扫码入口只给默认团队的超级管理员，与频道设置里的扫码一致
router.get('/identity', handle(async (req, res) => {
    const status = await lanShare.availability();
    if (!status.available) return res.json({ available: false, recommendScan: false });
    const id = await lanShare.welinkIdentity({ refresh: req.query.refresh === '1' });
    const canScan = isSuperAdmin(req.user) && require('../models/channels/welink-cli-runner').tenantAllowed(getTenantId());
    res.json({ available: true, ...id, label: lanShare.identityLabel(id), displayName: await lanShare.nodeName(me(req)), canScan, recommendScan: Boolean(id.cli && !id.everLoggedIn && canScan) });
}));
// 本机扫码登录过的 WeLink 身份（左下角账号区显示姓名和工号）：桌面版、默认团队的超级管理员才有——那就是这台电脑的主人
router.get('/me', handle(async (req, res) => {
    if (!lanShare.enabled() || !isSuperAdmin(req.user) || !require('../models/channels/welink-cli-runner').tenantAllowed(getTenantId())) return res.json({ identity: null });
    const id = await lanShare.welinkIdentity({ refresh: req.query.refresh === '1' });
    res.json({ identity: id.uid ? { uid: id.uid, name: id.name, employeeNumber: id.employeeNumber || id.uid, label: lanShare.identityLabel(id) } : null });
}));
router.get('/status', handle(async (req, res) => res.json(await lanShare.availability({ refresh: req.query.refresh === '1' }))));
router.get('/session/:sessionId', handle(async (req, res) => res.json(await lanShare.sessionInfo({ ...ctx(req), sessionId: req.params.sessionId, refresh: req.query.refresh === '1' }))));
router.get('/session/:sessionId/diagnose', handle(async (req, res) => res.json(await lanShare.diagnose({ ...ctx(req), sessionId: req.params.sessionId })))); // 共享对话打不开时：探测共享者电脑并说明卡在哪一段
router.post('/session/:sessionId/link', handle(async (req, res) => res.json({ lan: await lanShare.ensureHostLink({ ...ctx(req), sessionId: req.params.sessionId, title: req.body?.title }) })));
router.post('/join', handle(async (req, res) => res.json(await lanShare.join({ ...ctx(req), link: req.body?.link }))));

module.exports = router;
