// 频道对接 API（WeLink、微信、Telegram、WhatsApp）。挂载在 /api/channels，已经过登录与租户中间件。
// 配置、连接控制、诊断、名单维护仅管理员；推送对普通用户仅在开启「允许普通用户推送」时
// 开放，且只能推送到默认推送范围内的目标。状态、配置、联系人、日志、推送各频道共用同一套接口。
const express = require('express');
const { requireAdmin, isSuperAdmin, inSuperAdminSpace } = require('../middleware/auth');
const { getTenantId } = require('../models/tenant-context');
const configRepo = require('../models/channels/welink-config-repository');
const weixinConfigRepo = require('../models/channels/weixin-config-repository');
const targetsRepo = require('../models/channels/channel-targets-repository');
const sdkLoader = require('../models/channels/welink-sdk-loader');
const welinkCli = require('../models/channels/welink-cli-runner');
const welinkCliAgent = require('../models/channels/welink-cli-agent');
const expediteWelink = require('../models/expedite-welink-send');
const welinkNetwork = require('../models/channels/welink-network');
const welinkSlashCommandsRepo = require('../models/channels/welink-slash-commands-repository');
const welink = require('../models/channels/welink-bridge-service');
const weixin = require('../models/channels/weixin-bridge-service');
const telegram = require('../models/channels/telegram-bridge-service');
const telegramConfigRepo = require('../models/channels/telegram-config-repository');
const whatsapp = require('../models/channels/whatsapp-bridge-service');
const whatsappConfigRepo = require('../models/channels/whatsapp-config-repository');
const { followupsDirectOnly } = require('../models/channels/channel-config');
const followupsRepo = require('../models/channels/channel-followups-repository');
const followupScheduler = require('../models/channels/followup-scheduler');

const router = express.Router();
const CHANNEL = 'welink';
const KIND_RE = /^(user|group)$/;
const CH = ':channel(welink|weixin|telegram|whatsapp)';
const EXTERNAL_INTRANET_CHANNELS = new Set(['weixin', 'telegram', 'whatsapp']);
const BEHAVIOR_KEYS = ['enabled', 'replyEngine', 'modelId', 'slashCommandsEnabled', 'deniedReply', 'access', 'push', 'superAdmins'];
const CHANNELS = {
    welink: {
        service: welink,
        repo: configRepo,
        label: 'WeLink',
        configKeys: [...BEHAVIOR_KEYS, 'environment', 'gatewayUrl', 'channel', 'toolVersion', 'ak', 'sk', 'clearSk', 'sdkPath', 'followup']
    },
    weixin: {
        service: weixin,
        repo: weixinConfigRepo,
        label: '微信',
        configKeys: [...BEHAVIOR_KEYS, 'baseUrl', 'token', 'clearToken', 'botAgent', 'followup']
    },
    telegram: {
        service: telegram,
        repo: telegramConfigRepo,
        label: 'Telegram',
        configKeys: [...BEHAVIOR_KEYS, 'ownerUserId', 'followup'] // Bot 的增删改名走 /telegram/bots，不随整份配置提交
    },
    whatsapp: {
        service: whatsapp,
        repo: whatsappConfigRepo,
        label: 'WhatsApp',
        configKeys: [...BEHAVIOR_KEYS, 'ownerPhone', 'selfChatEnabled', 'followup']
    }
};

function isAdmin(req) {
    return req.user?.role === 'admin';
}

function sendError(res, error) {
    res.status(error.statusCode || 500).json({ code: error.code || 'CHANNEL_ERROR', error: error.message || '频道操作失败' });
}

const handle = fn => async (req, res) => {
    try {
        await fn(req, res);
    } catch (error) {
        sendError(res, error);
    }
};

const ch = req => CHANNELS[req.params.channel];

// 扫码入口及其状态、验证码和本机身份操作只允许超级管理员使用。
router.use(['/welink-cli', '/welink/status', '/weixin/status', '/telegram/status', '/telegram/bots', '/telegram/openclaw', '/whatsapp/status', '/whatsapp/qrcode-auth', '/whatsapp/pairing-code', '/whatsapp/logout', '/welink/qrcode-auth', '/weixin/qrcode-auth'], (req, res, next) => {
    if (isSuperAdmin(req.user)) return next();
    res.status(403).json({ code: 'SUPER_ADMIN_REQUIRED', error: '仅系统管理员可用' });
});

// 频道机器人（WeLink / 微信 / Telegram / WhatsApp）与 welink-cli 个人身份是平台级能力，只给超级管理员：
// 团队账号读「已对接频道」时拿到空列表（首页不显示频道分类），其余频道接口一律 403。
router.use((req, res, next) => {
    if (inSuperAdminSpace(req.user)) return next(); // 超级管理员空间里沿用各接口原有的角色规则
    if (req.method === 'GET' && req.path === '/available') return res.json({ items: [], summary: {}, network: {} });
    if (req.method === 'GET' && /^\/(?:welink|weixin|telegram|whatsapp)\/threads$/.test(req.path)) return res.json({ items: [], total: 0, hasMore: false });
    if (req.method === 'GET' && req.path === '/ops/pending') return res.json({ canManage: false, items: [], total: 0, hasMore: false, offset: 0 });
    res.status(403).json({ code: 'SUPER_ADMIN_REQUIRED', error: '频道对接仅超级管理员可用' });
});

/** 已对接（已启用且已配置凭据）的频道，首页对话侧栏据此显示频道分类；所有登录用户可读。 */
router.get('/available', handle(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const tenantId = getTenantId();
    const superAdmin = inSuperAdminSpace(req.user);
    const { connectionHealth } = require('../models/channels/connection-health');
    const entries = Object.entries(CHANNELS).filter(([id]) => superAdmin || id === 'welink');
    const [weixinCheck, telegramCheck, whatsappCheck, ...statuses] = await Promise.all([
        welinkNetwork.isWeixinDisabled(),
        welinkNetwork.isTelegramDisabled(),
        welinkNetwork.isWhatsappDisabled(),
        ...entries.map(async ([id, { service, label }]) => {
            try {
                const status = await service.getStatus(tenantId);
                return { id, label, status };
            } catch {
                // 某个频道读取失败不影响其他频道
                return null;
            }
        })
    ]);
    const policyMap = { weixin: weixinCheck, telegram: telegramCheck, whatsapp: whatsappCheck };
    const items = [];
    const summary = {};
    for (const entry of statuses) {
        if (!entry) continue;
        const { id, label, status } = entry;
        const policy = policyMap[id];
        const disabledByIntranet = Boolean(policy?.disabled);
        summary[id] = {
            configured: Boolean(status.configured),
            enabled: Boolean(status.enabled),
            connected: Boolean(status.connected),
            disabledByIntranet,
            disabledHint: disabledByIntranet ? (policy.hint || `华为内网环境无法访问${label}外网服务，已自动禁用`) : undefined
        };
        if (status.enabled && status.configured && !disabledByIntranet) {
            items.push({ id, label, connected: Boolean(status.connected), health: connectionHealth(status) });
        }
    }
    res.json({
        items,
        summary,
        network: {
            weixinDisabled: Boolean(weixinCheck.disabled),
            telegramDisabled: Boolean(telegramCheck.disabled),
            whatsappDisabled: Boolean(whatsappCheck.disabled),
            intranet: Boolean(weixinCheck.intranet || telegramCheck.intranet || whatsappCheck.intranet),
            hint: weixinCheck.hint
        }
    });
}));

router.get(`/${CH}/status`, handle(async (req, res) => {
    res.json(await ch(req).service.getStatus(getTenantId()));
}));

router.get(`/${CH}/config`, requireAdmin, handle(async (req, res) => {
    res.json(await ch(req).repo.getPublicConfig());
}));

router.put(`/${CH}/config`, handle(async (req, res) => {
    const { repo, service, configKeys } = ch(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const patch = Object.fromEntries(Object.entries(body).filter(([key]) => configKeys.includes(key)));
    if (EXTERNAL_INTRANET_CHANNELS.has(req.params.channel)) {
        const netCheck = await welinkNetwork.isExternalChannelDisabled(req.params.channel);
        if (netCheck.disabled && patch.enabled) {
            patch.enabled = false;
        }
    }
    const saved = await repo.saveConfig(patch);
    const status = await service.applyConfig(getTenantId());
    res.json({ config: repo.toPublic(saved), status });
}));

router.post('/welink/sdk/recheck', handle(async (_req, res) => {
    sdkLoader.reset();
    res.json(await welink.getStatus(getTenantId()));
}));

// 导入 SDK：前端读取所选文件夹中的 dist/index.js（及 index.d.ts、package.json）文本后提交；
// 后端先加载校验再替换，存放在本机数据目录，所有租户共用。
router.post('/welink/sdk/import', handle(async (req, res) => {
    const body = req.body || {};
    const sdk = await sdkLoader.importSdk({ entry: body.entry, types: body.types, packageJson: body.packageJson, fileName: body.fileName });
    // 已启用但尚未连接（例如之前缺 SDK）时立即尝试连接；已连接的保持不动，由页面提示重启后生效
    res.json({ sdk, status: await welink.applyConfig(getTenantId()) });
}));

router.delete('/welink/sdk/import', handle(async (_req, res) => {
    const removed = sdkLoader.removeImportedSdk();
    res.json({ removed, status: await welink.getStatus(getTenantId()) });
}));

// ── welink-cli（本人身份，本机级配置，仅默认租户的管理员） ─────────────────
const welinkCliAdmin = [requireAdmin, (_req, res, next) => {
    try {
        welinkCli.assertTenant();
        next();
    } catch (error) {
        sendError(res, error);
    }
}];

router.get('/welink-cli/status', welinkCliAdmin, handle(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const refresh = req.query.refresh === '1';
    const install = await welinkCli.detect({ refresh });
    const network = await welinkNetwork.checkIntranet({ refresh });
    const payload = { config: welinkCli.readConfig(), install, network };
    // auth status 要连本机 WeLink PC，可能要几秒，前端单独请求
    if (install.available && network.intranet && req.query.auth === '1') {
        try {
            payload.auth = await welinkCli.authStatus();
        } catch (error) {
            payload.auth = { loggedIn: null, text: '', error: error.message };
        }
    }
    res.json(payload);
}));

// 一键催办 · WeLink 一键发送：页面按钮的可见性 / 是否已登录，以及逐条发送（NDJSON 流式回报每一步）
router.get('/welink-cli/expedite-status', welinkCliAdmin, handle(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await expediteWelink.status({ refresh: req.query.refresh === '1' }));
}));

router.post('/welink-cli/expedite-send', welinkCliAdmin, async (req, res) => {
    req.suppressBodyLog = true;
    let plan;
    try {
        plan = expediteWelink.parsePlan(req.body || {});
    } catch (error) {
        return sendError(res, error);
    }
    let closed = false;
    res.on('close', () => { if (!res.writableEnded) closed = true; });
    let started = false;
    const write = event => {
        if (closed) return;
        if (!started) {
            started = true;
            res.status(200).setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Accel-Buffering', 'no');
        }
        res.write(`${JSON.stringify(event)}\n`);
    };
    try {
        await expediteWelink.send(plan, { onEvent: write, isCancelled: () => closed });
        if (!closed) res.end();
    } catch (error) {
        if (!started) return sendError(res, error);
        write({ type: 'error', error: error.message || String(error) });
        res.end();
    }
});

router.put('/welink-cli/config', welinkCliAdmin, handle(async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const config = welinkCli.saveConfig({ enabled: body.enabled, allowWrite: body.allowWrite, cliPath: body.cliPath, env: body.env, verbose: body.verbose, downloadDir: body.downloadDir });
    res.json({ config, install: await welinkCli.detect({ refresh: true }) });
}));

// 调用日志：最近的命令、耗时、退出码与输出片段，以及正在执行（排队中）的命令
router.get('/welink-cli/logs', welinkCliAdmin, handle(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(welinkCli.logs({ limit: req.query.limit }));
}));

router.delete('/welink-cli/logs', welinkCliAdmin, handle(async (_req, res) => {
    welinkCli.clearLogs();
    res.json({ ok: true });
}));

// 写操作审批：对话里的审批卡点「允许 / 拒绝」后回到这里，唤醒正在等待的那一轮对话
router.post('/welink-cli/approvals/:id', welinkCliAdmin, handle(async (req, res) => {
    res.json(welinkCliAgent.decide(req.params.id, String(req.body?.decision || ''), req.user?.username || ''));
}));

router.post('/welink-cli/autodiscover', welinkCliAdmin, handle(async (req, res) => {
    res.json(await welinkCli.autodiscover(req.body?.email));
}));

router.post('/welink-cli/logout', welinkCliAdmin, handle(async (_req, res) => {
    res.json(await welinkCli.logout());
}));

router.post('/welink-cli/upgrade', welinkCliAdmin, handle(async (_req, res) => {
    const network = await welinkNetwork.checkIntranet({ refresh: true });
    if (!network.intranet) {
        throw Object.assign(new Error('CLI 升级仓库位于华为内网（cmc.centralrepo.rnd.huawei.com），请连接公司内网或 VPN 后再试'), { code: 'WELINK_CLI_INTRANET_REQUIRED', status: 400 });
    }
    res.json(await welinkCli.upgrade());
}));

// 扫码登录：NDJSON 流式返回 CLI 输出的二维码链接与进度；页面关闭或取消即结束 CLI 进程。
router.post('/welink-cli/login', welinkCliAdmin, async (req, res) => {
    const write = ndjson(res);
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableFinished) controller.abort(); });
    try {
        const network = await welinkNetwork.checkIntranet({ refresh: true });
        if (!network.intranet) {
            write({ type: 'error', code: 'WELINK_CLI_EXTRANET', error: network.hint, network });
            return res.end();
        }
        await welinkCli.login({ env: req.body?.env, signal: controller.signal, onEvent: event => write({ type: 'event', event }) });
        write({ type: 'done', ok: true });
    } catch (error) {
        write({ type: 'error', code: error.code || 'WELINK_CLI_LOGIN_FAILED', error: error.message });
    }
    res.end();
});

router.post(`/${CH}/connect`, handle(async (req, res) => {
    res.json(await ch(req).service.connect(getTenantId()));
}));

router.post(`/${CH}/disconnect`, handle(async (req, res) => {
    res.json(await ch(req).service.disconnect(getTenantId()));
}));

router.post(`/${CH}/restart`, handle(async (req, res) => {
    res.json(await ch(req).service.restart(getTenantId()));
}));

router.post(`/${CH}/test`, handle(async (req, res) => {
    res.json(await ch(req).service.testConnection(getTenantId()));
}));

router.get(`/${CH}/diagnostics`, requireAdmin, handle(async (req, res) => {
    res.json(await ch(req).service.getDiagnostics(getTenantId()));
}));

// ── WeLink 斜杠命令管理（测试版 / Beta，基于 assistant-command-executor）──
router.get('/welink-slash-commands', requireAdmin, handle(async (req, res) => {
    const commands = await welinkSlashCommandsRepo.listCommands();
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.get('host') || '127.0.0.1:5200';
    const defaultUrl = `${proto}://${host}`;
    const network = await welinkNetwork.checkIntranet({ refresh: false }).catch(() => ({ intranet: true }));
    res.json({ commands, defaultUrl, network });
}));

router.post('/welink-slash-commands', requireAdmin, handle(async (req, res) => {
    const saved = await welinkSlashCommandsRepo.saveCommand(req.body);
    const scaffold = welinkSlashCommandsRepo.generateScaffold(saved);
    res.json({ command: saved, scaffold, hint: '命令已保存并发布！WeLink 客户端网关通常需要 5~10 分钟刷新缓存后生效。' });
}));

router.delete('/welink-slash-commands/:name', requireAdmin, handle(async (req, res) => {
    const result = await welinkSlashCommandsRepo.deleteCommand(req.params.name);
    res.json({ ...result, name: req.params.name });
}));

router.get('/welink-slash-commands/:name/scaffold', requireAdmin, handle(async (req, res) => {
    const cmd = await welinkSlashCommandsRepo.getCommand(req.params.name);
    if (!cmd) throw Object.assign(new Error(`斜杠命令 ${req.params.name} 不存在`), { status: 404 });
    const scaffold = welinkSlashCommandsRepo.generateScaffold(cmd);
    res.json({ name: cmd.name, command: cmd, scaffold });
}));

function ndjson(res) {
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    return payload => {
        if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(payload)}\n`);
    };
}

// 扫码授权：NDJSON 流式返回二维码快照（不含凭据），确认后后端直接保存 AK/SK。
router.post('/welink/qrcode-auth', async (req, res) => {
    const tenantId = getTenantId();
    const write = ndjson(res);
    try {
        // SDK 的授权服务在 WeLink 内网（api.inner.welink.huawei.com），外网直接提示
        const network = await welinkNetwork.checkIntranet({ refresh: true });
        if (!network.intranet) {
            write({ type: 'error', code: 'WELINK_EXTRANET', error: network.hint.replace('WeLink 个人身份', 'WeLink 助理扫码授权'), network });
            return res.end();
        }
        const result = await welink.runQrAuth(tenantId, { environment: req.body?.environment, channel: req.body?.channel }, snapshot => write({ type: 'snapshot', snapshot }));
        write({ type: 'done', ...result });
    } catch (error) {
        write({ type: 'error', code: error.code || 'WELINK_QR_FAILED', error: error.message });
    }
    res.end();
});

// 微信扫码登录：快照格式与 WeLink 一致；手机显示数字时通过 /weixin/qrcode-auth/verify 提交。
router.post('/weixin/qrcode-auth', async (req, res) => {
    const tenantId = getTenantId();
    const write = ndjson(res);
    try {
        const weixinCheck = await welinkNetwork.isWeixinDisabled({ refresh: true });
        if (weixinCheck.disabled) {
            write({ type: 'error', code: 'WEIXIN_DISABLED_ON_INTRANET', error: weixinCheck.hint || '华为内网环境无法连接微信外网服务，无法扫码接入。' });
            return res.end();
        }
        const result = await weixin.runQrAuth(tenantId, snapshot => write({ type: 'snapshot', snapshot }));
        write({ type: 'done', saved: result.saved, alreadyConnected: Boolean(result.alreadyConnected), status: result.status });
    } catch (error) {
        write({ type: 'error', code: error.code || 'WEIXIN_QR_FAILED', error: error.message });
    }
    res.end();
});

router.post('/weixin/qrcode-auth/verify', handle(async (req, res) => {
    const weixinCheck = await welinkNetwork.isWeixinDisabled();
    if (weixinCheck.disabled) {
        return res.status(400).json({ code: 'WEIXIN_DISABLED_ON_INTRANET', error: weixinCheck.hint || '华为内网环境无法使用微信服务' });
    }
    res.json(weixin.submitQrVerifyCode(getTenantId(), req.body?.code));
}));

// 直接复用本机 OpenClaw 微信插件已登录的 bot（token、同步游标、联系人 context_token）
router.post('/weixin/openclaw/import', handle(async (_req, res) => {
    const weixinCheck = await welinkNetwork.isWeixinDisabled();
    if (weixinCheck.disabled) {
        return res.status(400).json({ code: 'WEIXIN_DISABLED_ON_INTRANET', error: weixinCheck.hint || '华为内网环境无法使用微信服务' });
    }
    res.json(await weixin.importFromOpenClaw(getTenantId()));
}));

// 暂停 / 恢复 OpenClaw 的微信插件：同一个 bot 只能有一个客户端收消息
router.post('/weixin/openclaw/:action(pause|resume)', handle(async (req, res) => {
    res.json(await weixin.setOpenClawWeixin(req.params.action === 'resume', getTenantId()));
}));

// ── Telegram Bot 管理 ─────────────────────────────────
const telegramBody = result => async (_req, res) => res.json({ ...result, config: await telegramConfigRepo.getPublicConfig() });
router.post('/telegram/bots', handle(async (req, res) => {
    req.suppressBodyLog = true; // 请求里有令牌
    const tgCheck = await welinkNetwork.isTelegramDisabled();
    if (tgCheck.disabled) return res.status(400).json({ code: 'TELEGRAM_DISABLED_ON_INTRANET', error: tgCheck.hint || '华为内网环境无法使用 Telegram 服务' });
    await telegramBody(await telegram.addBot(req.body?.token))(req, res);
}));
router.put('/telegram/bots/:id', handle(async (req, res) => {
    const tgCheck = await welinkNetwork.isTelegramDisabled();
    if (tgCheck.disabled) return res.status(400).json({ code: 'TELEGRAM_DISABLED_ON_INTRANET', error: tgCheck.hint || '华为内网环境无法使用 Telegram 服务' });
    await telegramBody(await telegram.renameBot(req.params.id, req.body?.name))(req, res);
}));
router.delete('/telegram/bots/:id', handle(async (req, res) => {
    await telegramBody(await telegram.removeBot(req.params.id))(req, res);
}));
// 读取本机 OpenClaw 配置里的 Bot 令牌
router.post('/telegram/openclaw/import', handle(async (req, res) => {
    const tgCheck = await welinkNetwork.isTelegramDisabled();
    if (tgCheck.disabled) return res.status(400).json({ code: 'TELEGRAM_DISABLED_ON_INTRANET', error: tgCheck.hint || '华为内网环境无法使用 Telegram 服务' });
    await telegramBody(await telegram.importFromOpenClaw())(req, res);
}));

// ── WhatsApp 多设备扫码登录 / 手机号配对码 / 注销 ──────────
router.post('/whatsapp/qrcode-auth', async (req, res) => {
    const tenantId = getTenantId();
    const write = ndjson(res);
    try {
        const waCheck = await welinkNetwork.isWhatsappDisabled({ refresh: true });
        if (waCheck.disabled) {
            write({ type: 'error', code: 'WHATSAPP_DISABLED_ON_INTRANET', error: waCheck.hint || '华为内网环境无法连接 WhatsApp 外网服务，无法扫码接入。' });
            return res.end();
        }
        const result = await whatsapp.runQrAuth(tenantId, snapshot => write({ type: 'snapshot', snapshot }));
        write({ type: 'done', saved: result.saved, status: result.status });
    } catch (error) {
        write({ type: 'error', code: error.code || 'WHATSAPP_QR_FAILED', error: error.message });
    }
    res.end();
});

router.post('/whatsapp/pairing-code', handle(async (req, res) => {
    const waCheck = await welinkNetwork.isWhatsappDisabled({ refresh: true });
    if (waCheck.disabled) {
        return res.status(400).json({ code: 'WHATSAPP_DISABLED_ON_INTRANET', error: waCheck.hint || '华为内网环境无法连接 WhatsApp 外网服务' });
    }
    res.json(await whatsapp.requestPairingCode(getTenantId(), req.body?.phone));
}));

router.post('/whatsapp/logout', handle(async (_req, res) => {
    res.json(await whatsapp.logout(getTenantId()));
}));

router.get(`/${CH}/targets`, handle(async (req, res) => {
    const channel = req.params.channel;
    const pushableOnly = req.query.pushable === '1';
    let items = await targetsRepo.listTargets(channel, { kind: req.query.kind, q: req.query.q, limit: req.query.limit, pushableOnly });
    if (!isAdmin(req)) {
        // 普通用户只能看到默认推送范围内的目标（用于页面里选择推送对象）
        const config = await ch(req).repo.getConfig();
        if (!config.push.allowUserPush) return res.status(403).json({ code: 'CHANNEL_FORBIDDEN', error: '仅管理员可查看频道联系人' });
        const scope = new Set(config.push.defaultTargets.map(item => `${item.kind}:${item.id}`));
        items = items.filter(item => scope.has(`${item.kind}:${item.id}`));
    }
    res.json({ items });
}));

router.put(`/${CH}/targets/:kind/:id`, handle(async (req, res) => {
    if (!KIND_RE.test(req.params.kind)) return res.status(400).json({ error: '无效的目标类型' });
    const ok = await targetsRepo.setTargetAlias(req.params.channel, req.params.kind, req.params.id, req.body?.alias);
    if (!ok) return res.status(404).json({ error: '目标不存在' });
    res.json({ ok: true });
}));

router.delete(`/${CH}/targets/:kind/:id`, handle(async (req, res) => {
    if (!KIND_RE.test(req.params.kind)) return res.status(400).json({ error: '无效的目标类型' });
    res.json({ ok: await targetsRepo.deleteTarget(req.params.channel, req.params.kind, req.params.id) });
}));

// 消息日志：设置页滚动到日志时才加载，每页 limit 条（默认 30），before 为上一页最后一条 id
router.get(`/${CH}/messages`, requireAdmin, handle(async (req, res) => {
    res.json(await targetsRepo.listMessagesPage(req.params.channel, { limit: req.query.limit, before: req.query.before }));
}));

router.post(`/${CH}/push`, handle(async (req, res) => {
    const { repo, label } = ch(req);
    const body = req.body || {};
    const targets = Array.isArray(body.targets) ? repo.normalizeTargets(body.targets) : [];
    if (body.source === 'manual-bot') {
        if (targets.length !== 1 || body.targets.length !== 1) return res.status(400).json({ code: 'CHANNEL_MANUAL_TARGET_REQUIRED', error: '手动运营必须明确指定一个会话，不能使用默认推送范围' });
        if (typeof body.text !== 'string' || !body.text.trim()) return res.status(400).json({ code: 'CHANNEL_MANUAL_TEXT_REQUIRED', error: '消息内容不能为空' });
        if (req.params.channel === 'weixin' && targets[0].kind === 'group') return res.status(400).json({ code: 'CHANNEL_TARGET_UNSUPPORTED', error: '微信助理暂不支持群推送，请选择微信联系人' });
    }
    if (!isAdmin(req)) {
        const config = await repo.getConfig();
        if (!config.push.allowUserPush) return res.status(403).json({ code: 'CHANNEL_FORBIDDEN', error: `仅管理员可推送${label}消息` });
        const scope = new Set(config.push.defaultTargets.map(item => `${item.kind}:${item.id}`));
        const outside = targets.filter(item => !scope.has(`${item.kind}:${item.id}`));
        if (outside.length) return res.status(403).json({ code: 'CHANNEL_TARGET_FORBIDDEN', error: '只能推送到管理员配置的默认推送范围' });
    }
    const source = String(body.source || req.get('referer') || '').slice(0, 120);
    // 走频道公共推送入口：推送成功会记入该群/人的对话记录
    res.json(await require('../models/channels').push({
        channel: req.params.channel,
        text: body.text,
        targets,
        trigger: ['scheduled', 'webhook', 'system'].includes(body.trigger) ? body.trigger : 'system',
        source: source === 'manual-bot' ? `manual-bot:${req.user?.username || ''}` : `${req.user?.username || ''}${source ? ` @ ${source}` : ''}`
    }));
}));

// ── 自动化运营（运营群组、运营计划、草稿与推送记录）──────────
// 全部仅管理员：读取在此校验，写操作另由 server.js 的非 GET 门禁拦截。
const opsRepo = require('../models/channels/ops-repository');
const opsService = require('../models/channels/ops-service');
const opsMaterials = require('../models/channels/ops-materials');
const actorOf = req => req.user?.username || '';

router.get('/ops/pending', handle(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAdmin(req)) return res.json({ canManage: false, items: [], total: 0, hasMore: false, offset: 0 });
    const page = await opsRepo.listPendingRuns({ limit: req.query.limit, offset: req.query.offset });
    const groups = await opsRepo.listGroups();
    const items = page.items.map(record => ({
        ...record,
        targets: record.targets.map(target => ({ ...target, name: groups.find(group => group.channel === target.channel && group.kind === target.kind && group.id === target.id)?.name || target.id }))
    }));
    res.json({ ...page, items, canManage: true });
}));

router.get('/ops/overview', requireAdmin, handle(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const [settings, groups, plans, runPage, draftCounts] = await Promise.all([
        opsRepo.getSettings(), opsRepo.listGroups(), opsRepo.listPlans(),
        opsRepo.listRunsPage({ page: req.query.runPage, pageSize: req.query.runPageSize || 40 }),
        opsRepo.getDraftCountsByPlan()
    ]);
    const { items: runs, ...runsPagination } = runPage;
    res.json({ settings, groups, plans, runs, runsPagination, draftCounts });
}));

router.get('/ops/runs', requireAdmin, handle(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await opsRepo.listRunsPage({ page: req.query.page, pageSize: req.query.pageSize }));
}));

router.put('/ops/settings', handle(async (req, res) => {
    res.json(await opsRepo.saveSettings({ styleGuide: req.body?.styleGuide, publicBaseUrl: req.body?.publicBaseUrl }));
}));

router.put('/ops/groups', handle(async (req, res) => {
    res.json(await opsRepo.saveGroup(req.body || {}));
}));

router.delete('/ops/groups/:channel/:kind/:id', handle(async (req, res) => {
    res.json({ ok: await opsRepo.removeGroup(req.params.channel, req.params.kind, req.params.id) });
}));

// 内置内容库：功能亮点专题、运营角度、计划模板（提示词）
router.get('/ops/library', requireAdmin, handle(async (_req, res) => {
    const library = require('../models/channels/ops-library');
    res.json({ topics: library.listTopics(), angles: library.listAngles(), presets: library.listPresets() });
}));

router.post('/ops/plans/from-preset', handle(async (req, res) => {
    const { presetId, ...overrides } = req.body || {};
    res.json(await opsService.createFromPreset(presetId, overrides, actorOf(req)));
}));

router.post('/ops/plans', handle(async (req, res) => {
    const { id, ...input } = req.body || {};
    res.json(await opsService.savePlan(input, actorOf(req)));
}));

router.put('/ops/plans/:id', handle(async (req, res) => {
    res.json(await opsService.savePlan({ ...(req.body || {}), id: req.params.id }, actorOf(req)));
}));

router.delete('/ops/plans/:id', handle(async (req, res) => {
    res.json({ ok: await opsRepo.deletePlan(req.params.id) });
}));

// 立即运行：mode=draft 只生成草稿（默认），mode=send 生成后直接推送
router.post('/ops/plans/:id/run', handle(async (req, res) => {
    res.json(await opsService.runPlan(req.params.id, { trigger: 'manual', mode: req.body?.mode === 'send' ? 'send' : 'draft', actor: actorOf(req) }));
}));

router.post('/ops/plans/:id/test', handle(async (req, res) => {
    res.json(await opsService.runPlan(req.params.id, { trigger: 'test', testTargets: req.body?.targets, actor: actorOf(req) }));
}));

router.put('/ops/runs/:id', handle(async (req, res) => {
    res.json(await opsService.updateDraft(req.params.id, req.body?.content, req.body?.expectedContent));
}));

router.post('/ops/runs/:id/send', handle(async (req, res) => {
    res.json(await opsService.sendRun(req.params.id, { content: req.body?.content, expectedContent: req.body?.expectedContent, actor: actorOf(req) }));
}));

router.post('/ops/runs/:id/discard', handle(async (req, res) => {
    res.json(await opsService.discardRun(req.params.id));
}));

router.get('/ops/materials', requireAdmin, handle(async (req, res) => {
    if (req.query.kind === 'videos') return res.json({ items: opsMaterials.listVideos({ category: req.query.category, limit: 50 }) });
    if (req.query.kind === 'highlights') return res.json({ items: require('../models/channels/ops-library').getTopic(req.query.topic || 'ai-report')?.highlights || [] });
    res.json({ items: await opsMaterials.recentFeatures(Math.min(90, Math.max(1, Number(req.query.days) || 7))) });
}));

// ── 频道对话历史与跟进任务（WeLink、微信） ──────────
// 查看对所有登录用户开放（租户内共享）；修改任务、立即提醒仍需管理员（server.js 非 GET 统一门禁）。

function threadParams(req, res) {
    if (!KIND_RE.test(req.params.kind) || !req.params.id || req.params.id.length > 200) {
        res.status(400).json({ code: 'CHANNEL_THREAD_INVALID', error: '无效的会话' });
        return null;
    }
    return { kind: req.params.kind, id: req.params.id };
}

async function tasksWithEvents(tasks) {
    const items = [];
    for (const task of tasks) items.push({ ...task, events: await followupsRepo.listEvents(task.id, { limit: 60 }) });
    return items;
}

router.get(`/${CH}/threads/:kind/:id/tac`, handle(async (req, res) => {
    const thread = threadParams(req, res);
    if (!thread) return;
    res.json({ items: await require('../models/dragon-tac/repository').list({ channel: req.params.channel, ...thread }) });
}));

router.get(`/${CH}/threads`, handle(async (req, res) => {
    // 分页：limit / offset，返回 hasMore 供左侧列表滚动加载
    const page = await followupsRepo.listThreadsPage(req.params.channel, { q: req.query.q, limit: req.query.limit, offset: req.query.offset });
    // 侧栏转圈：Dragon Claw 正在回复这个频道会话
    const busy = require('../models/channels/dragon-claw-channel-bridge').busyThreads(req.params.channel);
    if (busy.size && Array.isArray(page?.items)) page.items.forEach(item => { item.busy = busy.has(`${item.kind}:${item.id}`); });
    res.json(page);
}));

router.get(`/${CH}/threads/:kind/:id/messages`, handle(async (req, res) => {
    const thread = threadParams(req, res);
    if (!thread) return;
    const target = await targetsRepo.getTarget(req.params.channel, thread.kind, thread.id);
    const page = await followupsRepo.listThreadMessages(req.params.channel, thread.kind, thread.id, { limit: req.query.limit, before: req.query.before });
    let canSend = isAdmin(req);
    if (!canSend) {
        const config = await ch(req).repo.getConfig();
        canSend = config.push.allowUserPush && config.push.defaultTargets.some(item => item.kind === thread.kind && item.id === thread.id);
    }
    if (req.params.channel === 'weixin' && thread.kind === 'group') canSend = false;
    res.json({ thread: { ...thread, name: target?.name || thread.id }, ...page, canSend: Boolean(canSend) });
}));

router.get(`/${CH}/threads/:kind/:id/stream`, handle(async (req, res) => {
    const thread = threadParams(req, res);
    if (!thread) return;
    res.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
    });
    res.flushHeaders?.();
    const tenantId = getTenantId();
    const channel = req.params.channel;
    const { getLiveTurnSnapshot, subscribeLiveTurn } = require('../models/channels/dragon-claw-channel-bridge');
    const writeSse = payload => {
        if (res.destroyed || res.writableEnded) return;
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    const unsubscribe = subscribeLiveTurn(channel, thread.kind, thread.id, writeSse, tenantId);
    writeSse({ type: 'snapshot', turn: getLiveTurnSnapshot(channel, thread.kind, thread.id, tenantId) });
    const heartbeat = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) res.write(': ping\n\n');
    }, 20000);
    heartbeat.unref?.();
    req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
    });
}));

router.get(`/${CH}/threads/:kind/:id/schedules`, handle(async (req, res) => {
    const thread = threadParams(req, res);
    if (!thread) return;
    res.json(await require('../models/dragon-claw-schedules').listForTarget({
        channel: req.params.channel, ...thread, owner: req.user?.username, admin: isAdmin(req)
    }));
}));

router.get(`/${CH}/threads/:kind/:id/followups`, handle(async (req, res) => {
    const thread = threadParams(req, res);
    if (!thread) return;
    if (req.params.channel === 'weixin' && thread.kind !== 'user') return res.status(400).json({ code: 'FOLLOWUP_TARGET_UNSUPPORTED', error: '微信跟进任务仅支持单聊' });
    if (followupsDirectOnly(req.params.channel) && thread.kind !== 'user') return res.json({ items: [], calendar: null, enabled: false, canManage: false });
    const config = await ch(req).repo.getConfig();
    const tasks = await followupsRepo.listTasks(req.params.channel, { ...thread, limit: 100 });
    res.json({ items: await tasksWithEvents(tasks), calendar: config.followup.calendar, enabled: config.followup.enabled, canManage: isAdmin(req) });
}));

const FOLLOWUP_ACTIONS = { done: 'done', cancel: 'cancelled', pause: 'paused', resume: 'open', reopen: 'open' };

async function checkFollowupChannel(req, res) {
    const task = await followupsRepo.getTask(req.params.id);
    if (!task || task.channel !== req.params.channel) {
        res.status(404).json({ code: 'FOLLOWUP_NOT_FOUND', error: '当前频道没有这个跟进任务' });
        return false;
    }
    return true;
}

router.patch(`/${CH}/followups/:id`, requireAdmin, handle(async (req, res) => {
    if (!(await checkFollowupChannel(req, res))) return;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const actor = `platform:${req.user?.username || ''}`;
    const { followup } = await ch(req).repo.getConfig();
    let task;
    if (body.action) {
        if (!FOLLOWUP_ACTIONS[body.action]) return res.status(400).json({ code: 'FOLLOWUP_ACTION_INVALID', error: '无效的操作' });
        task = await followupsRepo.setStatus(req.params.id, FOLLOWUP_ACTIONS[body.action], { actor, note: String(body.note || '').slice(0, 2000), calendar: followup.calendar });
    } else {
        const allowed = ['title', 'detail', 'assignees', 'taskType', 'scheduleSpec', 'atAll', 'deliverTo', 'sourceFollowupId', 'maxReminders', 'urgency', 'scheduleMode', 'intervalMinutes', 'randomMinMinutes', 'randomMaxMinutes', 'allowOffHours', 'nextRemindAt', 'nextRemindNote', 'dueAt', 'progress'];
        const patch = Object.fromEntries(Object.entries(body).filter(([key]) => allowed.includes(key)));
        task = await followupsRepo.updateTask(req.params.id, patch, { actor, calendar: followup.calendar });
    }
    res.json({ item: (await tasksWithEvents([task]))[0] });
}));

router.post(`/${CH}/followups/:id/remind`, requireAdmin, handle(async (req, res) => {
    if (!(await checkFollowupChannel(req, res))) return;
    const task = await followupScheduler.remindNow(req.params.id);
    res.json({ item: (await tasksWithEvents([task]))[0] });
}));

module.exports = router;
