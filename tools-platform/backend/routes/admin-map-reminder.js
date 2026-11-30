// 行政作战地图 · 每日到期提醒推送（Beta）。挂载在 /api/admin-map-reminder，已经过登录与团队中间件；
// 非 GET 请求由 server.js 的管理员写操作门禁拦截。
const express = require('express');
const reminder = require('../models/admin-map-reminder');

const router = express.Router();

const handle = fn => async (req, res) => {
    try {
        await fn(req, res);
    } catch (error) {
        res.status(error.statusCode || 500).json({ code: error.code || 'ADMIN_REMINDER_ERROR', error: error.message || '提醒推送操作失败' });
    }
};

router.get('/', handle(async (_req, res) => {
    res.json(await reminder.status());
}));

router.put('/settings', handle(async (req, res) => {
    res.json({ settings: await reminder.saveSettings(req.body || {}) });
}));

// 只生成消息、不发送，用于设置页预览每个接收人会收到什么
router.post('/preview', handle(async (_req, res) => {
    res.json(await reminder.preview());
}));

// 立即发送一次（页面上需用户二次确认），不占用当天的定时额度
router.post('/send-now', handle(async (_req, res) => {
    res.json(await reminder.sendRound({ trigger: 'manual' }));
}));

module.exports = router;
