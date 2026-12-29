const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const crypto = require('crypto');
const repo = require('../models/chat-history-repository');
const { getDataDir } = require('../models/store');
const { requireAdmin, requireSuperAdmin, isSuperAdmin } = require('../middleware/auth');
const wechatSync = require('../models/wechat-chat-sync');
const wechatSender = require('../models/wechat-desktop-sender');
const { getTenantId, runWithTenant } = require('../models/tenant-context');

const router = express.Router();

function currentUser(req) {
    return String(req.user && req.user.username || '').trim() || 'unknown';
}

function importTempDir() {
    const dir = path.join(getDataDir(), 'tmp', 'chat-history-imports');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

const upload = multer({
    storage: multer.diskStorage({
        destination(_req, _file, callback) {
            callback(null, importTempDir());
        },
        filename(_req, file, callback) {
            callback(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]+/g, '_')}`);
        }
    }),
    limits: { fileSize: 100 * 1024 * 1024, files: 100, fields: 20 },
    fileFilter(_req, file, callback) {
        callback(null, /\.txt$/i.test(file.originalname));
    }
});

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

// ---- 我的微信（仅本人可见的私有数据集）----
router.get('/wechat/status', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await wechatSync.getStatus(req.user));
}));

router.get('/wechat/send-status', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isSuperAdmin(req.user)) {
        return res.json({ canSend: false, hidden: true, reason: '' });
    }
    const target = wechatSync.datasetPathFor(req.user);
    if (!target) {
        return res.json({ canSend: false, enabled: false, reason: '尚未开启「我的微信」同步' });
    }
    const st = await wechatSender.status();
    res.json({ ...st, enabled: true });
}));

router.post('/wechat/enable', requireSuperAdmin, (req, res) => {
    if (!wechatSync.vaultAvailable()) return res.status(400).json({ error: '本机没有可用的微信明文库（检查 wechat-realtime 服务和 ~/.config/wechat-local-vault.json）' });
    wechatSync.enable(req.user, getTenantId());
    res.json({ success: true });
});

router.post('/wechat/sync', requireSuperAdmin, (req, res) => {
    wechatSync.syncNow(req.user);
    res.json({ success: true });
});

router.post('/wechat/disable', requireSuperAdmin, (req, res) => {
    wechatSync.disable(req.user);
    res.json({ success: true });
});

router.delete('/wechat/data', requireSuperAdmin, asyncRoute(async (req, res) => {
    res.json({ success: await wechatSync.removeData(req.user) });
}));

// ?dataset=wechat：本请求改读当前账号的私有微信库（库文件按账号划分，别人带这个参数也只会打开自己的）
router.use((req, res, next) => {
    if (req.query.dataset !== 'wechat') return next();
    const target = wechatSync.datasetPathFor(req.user);
    if (!target) return res.status(404).json({ error: '尚未开启「我的微信」同步', code: 'WECHAT_DATASET_DISABLED' });
    // 用开启时所在的租户：超级管理员进入其他团队排障时仍读同一份库
    runWithTenant(target.tenantId, () => repo.runWithDataset(target.filePath, next));
});

// 「我的微信」图片/视频/文件/语音：只在私有数据集里可用，消息必须属于当前账号的私有库
function requireWechatDataset(req, res, next) {
    if (repo.currentDataset() !== 'wechat') return res.status(404).json({ error: '仅「我的微信」数据集支持查看媒体' });
    next();
}

router.post('/media/resolve', requireWechatDataset, asyncRoute(async (req, res) => {
    const keys = Array.isArray(req.body && req.body.keys) ? req.body.keys.slice(0, 80) : [];
    const owned = await repo.existingStableKeys(keys.filter(key => /^wechat:message_\d+\.db\/Msg_[0-9a-f]{32}:\d+$/.test(key)));
    const resolved = owned.size ? await wechatSync.resolveMedia([...owned]) : {};
    const items = {};
    for (const key of owned) items[key] = wechatSync.publicMedia(resolved[key]);
    res.set('Cache-Control', 'no-store');
    res.json({ items });
}));

router.get('/media/raw', requireWechatDataset, asyncRoute(async (req, res) => {
    const key = String(req.query.key || '');
    const part = ['view', 'file', 'voice'].includes(req.query.part) ? req.query.part : 'view';
    if (!(await repo.existingStableKeys([key])).has(key)) return res.status(404).json({ error: '消息不存在' });
    const target = await wechatSync.mediaFile(key, part);
    if (!target) return res.status(404).json({ error: '本机没有这个文件' });
    res.set('Cache-Control', 'private, max-age=86400');
    if (part === 'file' && req.query.download === '1') return res.download(target.path, target.name, { dotfiles: 'allow' });
    res.sendFile(target.path, { dotfiles: 'allow' });
}));

router.get('/media/avatar', requireWechatDataset, asyncRoute(async (req, res) => {
    const data = await wechatSync.avatar(String(req.query.u || ''));
    res.set('Cache-Control', data ? 'private, max-age=21600' : 'private, max-age=1800');
    if (!data) return res.status(404).end();
    res.type('jpeg').send(data);
}));

// This endpoint deliberately does not call ensureReady(). It must stay responsive
// while a long SQLite initialization or analytics query is still running.
router.get('/status', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(repo.getServiceStatus());
});

router.get('/settings', asyncRoute(async (req, res) => {
    const settings = await repo.getUserSettings(currentUser(req));
    res.json({ mySenderId: settings.my_sender_id || '', updatedAt: settings.updated_at || null });
}));

router.put('/settings', asyncRoute(async (req, res) => {
    res.json({ success: true, ...(await repo.saveUserSettings(currentUser(req), req.body || {})) });
}));

router.get('/conversations', asyncRoute(async (req, res) => {
    res.json(await repo.listConversations(currentUser(req), req.query || {}));
}));

router.get('/conversations/:conversationId', asyncRoute(async (req, res) => {
    const item = await repo.getConversation(req.params.conversationId, currentUser(req));
    if (!item) return res.status(404).json({ error: '会话不存在' });
    res.json(item);
}));

router.get('/conversations/:conversationId/messages', asyncRoute(async (req, res) => {
    if (!await repo.getConversation(req.params.conversationId, currentUser(req))) {
        return res.status(404).json({ error: '会话不存在' });
    }
    res.json(await repo.listMessages(req.params.conversationId, currentUser(req), req.query || {}));
}));

router.post('/conversations/:conversationId/send', requireSuperAdmin, requireWechatDataset, asyncRoute(async (req, res) => {
    const conversation = await repo.getConversation(req.params.conversationId, currentUser(req));
    if (!conversation) return res.status(404).json({ error: '会话不存在' });
    const text = req.body && typeof req.body.text === 'string' ? req.body.text : '';
    const result = await wechatSender.sendToConversation(conversation, text);
    wechatSync.syncAfterSend(req.user);
    res.json({ success: true, ...result });
}));

router.put('/conversations/:conversationId/read', asyncRoute(async (req, res) => {
    const result = await repo.markRead(currentUser(req), req.params.conversationId);
    if (!result) return res.status(404).json({ error: '会话不存在' });
    res.json({ success: true, ...result });
}));

router.put('/conversations/:conversationId/pin', asyncRoute(async (req, res) => {
    const result = await repo.setPinned(currentUser(req), req.params.conversationId, req.body && req.body.pinned === true);
    if (!result) return res.status(404).json({ error: '会话不存在' });
    res.json({ success: true, ...result });
}));

router.put('/favorites/:stableKey', asyncRoute(async (req, res) => {
    const result = await repo.setFavorite(currentUser(req), req.params.stableKey, req.body && req.body.favorite === true);
    if (!result) return res.status(404).json({ error: '消息不存在' });
    res.json({ success: true, ...result });
}));

router.get('/search', asyncRoute(async (req, res) => {
    res.json(await repo.searchMessages(currentUser(req), req.query || {}));
}));

router.get('/stats/overview', asyncRoute(async (req, res) => {
    res.json(await repo.getOverviewStats(currentUser(req)));
}));

router.get('/stats/people', asyncRoute(async (req, res) => {
    res.json(await repo.getPeopleStats(currentUser(req), req.query || {}));
}));

router.get('/relationship-graph', asyncRoute(async (req, res) => {
    res.json(await repo.getRelationshipGraph(currentUser(req), req.query || {}));
}));

router.get('/stats/groups', asyncRoute(async (req, res) => {
    res.json(await repo.getGroupStats(req.query || {}));
}));

router.post('/stats/refresh', requireAdmin, asyncRoute(async (_req, res) => {
    res.json({ success: true, ...(await repo.invalidateAnalyticsCache()) });
}));

router.get('/stats/groups/:id/analysis', asyncRoute(async (req, res) => {
    res.json(await repo.getGroupDetailedAnalysis(req.params.id, req.query || {}));
}));

router.put('/stats/groups/:id/persona-style', requireAdmin, asyncRoute(async (req, res) => {
    const result = await repo.saveGroupPersonaStyle(req.params.id, req.body && req.body.personaStyle);
    if (!result) return res.status(404).json({ error: '未找到该群组或讨论组记录' });
    res.json({ success: true, ...result });
}));

router.get('/stats/unidentified', asyncRoute(async (req, res) => {
    res.json(await repo.getUnidentifiedMessages(req.query || {}));
}));

router.get('/directory', asyncRoute(async (req, res) => {
    res.json(await repo.listPersonDirectory(req.query || {}));
}));

router.get('/parser-rules', asyncRoute(async (_req, res) => {
    res.json({ items: await repo.listParserExclusionRules() });
}));

router.post('/parser-rules', requireAdmin, asyncRoute(async (req, res) => {
    res.status(201).json(await repo.createParserExclusionRule(req.body || {}));
}));

router.put('/parser-rules/:ruleId', requireAdmin, asyncRoute(async (req, res) => {
    const item = await repo.updateParserExclusionRule(req.params.ruleId, req.body || {});
    if (!item) return res.status(404).json({ error: '解析排除规则不存在' });
    res.json(item);
}));

router.delete('/parser-rules/:ruleId', requireAdmin, asyncRoute(async (req, res) => {
    const item = await repo.deleteParserExclusionRule(req.params.ruleId);
    if (!item) return res.status(404).json({ error: '解析排除规则不存在' });
    res.json({ success: true, ...item });
}));

router.put('/directory/:senderId', requireAdmin, asyncRoute(async (req, res) => {
    res.json(await repo.updatePersonDirectory(req.params.senderId, req.body || {}));
}));

router.get('/sources', requireAdmin, asyncRoute(async (req, res) => {
    res.json(await repo.listSources(req.query || {}));
}));

router.post('/sources/clear-test-data', requireAdmin, asyncRoute(async (_req, res) => {
    res.json(await repo.deleteTestDataSources());
}));

router.post('/sources/clear-all', requireAdmin, asyncRoute(async (_req, res) => {
    res.json(await repo.deleteAllSources());
}));

router.post('/import', requireAdmin, upload.array('files', 100), asyncRoute(async (req, res) => {
    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    const removeUploadedFiles = () => uploadedFiles.forEach(file => fs.rmSync(file.path, { force: true }));
    let relativePaths = [];
    let modifiedAts = [];
    const dataKind = req.body && req.body.dataKind === 'test' ? 'test' : 'imported';
    try {
        relativePaths = JSON.parse(String(req.body && req.body.relativePaths || '[]'));
        modifiedAts = JSON.parse(String(req.body && req.body.modifiedAts || '[]'));
    } catch (_error) {
        removeUploadedFiles();
        return res.status(400).json({ error: '导入文件清单无效' });
    }
    if (!uploadedFiles.length) return res.status(400).json({ error: '未选择 TXT 文件' });
    if (!Array.isArray(relativePaths) || relativePaths.length !== uploadedFiles.length) {
        removeUploadedFiles();
        return res.status(400).json({ error: '相对路径数量与文件数量不一致' });
    }

    const results = [];
    const errors = [];
    try {
        for (let index = 0; index < uploadedFiles.length; index += 1) {
            const file = uploadedFiles[index];
            try {
                results.push(await repo.importTxtFile({
                    filePath: file.path,
                    originalName: file.originalname,
                    relativePath: relativePaths[index],
                    modifiedAt: Number(modifiedAts[index] || 0),
                    dataKind
                }));
            } catch (error) {
                errors.push({ relativePath: relativePaths[index], error: error.message || '导入失败' });
            }
        }
    } finally {
        removeUploadedFiles();
    }
    res.status(errors.length && !results.length ? 400 : 200).json({
        success: errors.length === 0,
        imported: results.filter(item => !item.skipped).length,
        skipped: results.filter(item => item.skipped).length,
        results,
        errors
    });
}));

router.delete('/sources/:sourceId', requireAdmin, asyncRoute(async (req, res) => {
    const source = await repo.deleteSource(req.params.sourceId);
    if (!source) return res.status(404).json({ error: '数据源不存在' });
    res.json({ success: true, source });
}));

router.use((error, _req, res, _next) => {
    if (error instanceof multer.MulterError) {
        return res.status(400).json({ error: `导入文件不符合限制：${error.message}` });
    }
    console.error('[chat-history]', error);
    res.status(error.status || 500).json({ error: error.message || '聊天记录服务异常' });
});

module.exports = router;
