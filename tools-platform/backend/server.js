/**
 * Dragon Claw - 主服务入口
 * 统一管理 UIVF12 Catcher 和 Task SLA Killer 的后端 API
 */
const dailyFileConsole = require('./logger/daily-file-console');
dailyFileConsole.installDailyFileConsole();
const { runPreflight } = require('./preflight');

const PORT = process.env.PORT || 3030;

if (!runPreflight({ port: PORT })) {
    process.exit(1);
}

// A factory-reset worker runs after the previous process exits so Windows can
// release SQLite file locks. Process managers may restart immediately; wait
// briefly for the pending plan to finish before any database is opened.
function waitForPendingFactoryReset(maxWaitMs = 45000) {
    const fs = require('fs');
    const path = require('path');
    const dataDir = process.env.TOOLS_DATA_DIR || path.join(__dirname, 'data');
    const resetRoot = path.resolve(dataDir, '../factory-reset-archives');
    if (!fs.existsSync(resetRoot)) return;
    const pendingPlans = () => fs.readdirSync(resetRoot).filter(name => /^pending-.*\.json$/.test(name));
    const deadline = Date.now() + maxWaitMs;
    let pending = pendingPlans();
    if (pending.length) console.log('[FACTORY RESET] Waiting for the pending reset worker to finish...');
    while (pending.length && Date.now() < deadline) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        pending = pendingPlans();
    }
    if (pending.length) {
        console.warn(`[FACTORY RESET] Pending reset did not finish within ${maxWaitMs}ms; check ${resetRoot} before using the service.`);
        process.exit(1);
    }
}

waitForPendingFactoryReset();

const { repairStartupDatabases, scheduleDeferredIntegrityChecks } = require('./models/sqlite-integrity-repair');

(async () => {
    const startupIntegrityResults = await repairStartupDatabases({ deferLarge: true });

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const appPackage = require('../package.json');

const uivRoutes = require('./routes/uiv');
const uivAutoImportRoutes = require('./routes/uiv-auto-import');
const uivAiAdapterRoutes = require('./routes/uiv-ai-adapter');
const slaRoutes = require('./routes/sla');
const uploadRoutes = require('./routes/upload');
const authRoutes = require('./routes/auth');
const requirementsRoutes = require('./routes/requirements');
const { router: mediaRoutes, VIDEOS_DIR, mediaAssetGuard, isMediaFeatureEnabled, hasAdminMediaSession } = require('./routes/media');
const aiRoutes = require('./routes/ai');
const storageRoutes = require('./routes/storage');
const frtRoutes = require('./routes/frt');
const topicSnapshotsRoutes = require('./routes/topic-snapshots');
const prauditRoutes = require('./routes/praudit');
const chatHistoryRoutes = require('./routes/chat-history');
const customToolsRoutes = require('./routes/custom-tools');
const monthlySnapshotsRoutes = require('./routes/monthly-snapshots');
const meetingSnapshotsRoutes = require('./routes/meeting-snapshots');
const operationIncentiveSnapshotsRoutes = require('./routes/operation-incentive-snapshots');
const f12LicensePublicRoutes = require('./routes/f12-license-public');
const desktopLicenseLocal = require('./routes/desktop-license-local');
const isDesktopRuntime = process.env.TOOLS_DESKTOP_RUNTIME === '1';
const desktopLicensePublicRoutes = !isDesktopRuntime ? require('./routes/desktop-license-public') : null;
const desktopLicenseAdminRoutes = !isDesktopRuntime ? require('./routes/desktop-license-admin') : null;
const slideDesignRoutes = require('./routes/slide-design');
const surveysRoutes = require('./routes/surveys');
const externalMetricsRoutes = require('./routes/external-metrics');
const customToolsRepo = require('./models/custom-tools-repository');
const toolDistribution = require('./models/tool-distribution');
const customToolI18nService = require('./models/custom-tool-i18n-service');
const assetVersioning = require('./models/asset-versioning');
const pageUpdateTimes = require('./models/page-update-times');
const { initializeTenantBuiltinTools } = require('./models/builtin-tools-startup');
const { ensureBuiltinToolAssets, ensureToolAudioReady } = require('./models/builtin-assets-unpacker');
const { DATA_DIR } = require('./models/store');
const navSettingsRoutes = require('./routes/nav-settings');
const aiSettingsRoutes = require('./routes/ai-settings');
const globalBackupRoutes = require('./routes/global-backup');
const alertCenterRoutes = require('./routes/alert-center');
const platformMetricsRoutes = require('./routes/platform-metrics');
const friendLinksRoutes = require('./routes/friend-links');
const onboardingRoutes = require('./routes/onboarding');
const tenantsRoutes = require('./routes/tenants');
const { DEFAULT_TENANT_ID, runWithTenant, tenantMiddleware } = require('./models/tenant-context');
const { initializeDefaultBusinessSchema } = require('./models/business-schema-initializer');
const friendLinksService = require('./models/friend-links-service');
const serviceStatusRepo = require('./models/service-status-repository');
dailyFileConsole.setRuntimeLogSink(event => {
    if (String(event.detail || '').includes('/api/platform-metrics/service-status/logs')) return null;
    const apiMatch = String(event.detail || '').match(/\]\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\s+(\S+)\s+#(\S+).*?→\s+(\d{3})\s+\((\d+)ms\)/);
    const apiStatus = apiMatch ? Number(apiMatch[4]) : null;
    return serviceStatusRepo.recordRuntimeLog({
        ...event,
        level: apiStatus >= 500 ? 'ERROR' : apiStatus >= 400 ? 'WARN' : event.level,
        requestId: apiMatch?.[3] || '',
        serviceKey: apiMatch ? serviceStatusRepo.resolveService(apiMatch[2]).id : '',
        statusCode: apiStatus,
        durationMs: apiMatch ? Number(apiMatch[5]) : null
    });
});
const globalBackupRepo = require('./models/global-backup-repository');
const snapshotPublishService = require('./models/snapshot-publish-service');
const remoteBackupSyncRepo = require('./models/remote-backup-sync-repository');
const legacyJsonMigration = require('./models/legacy-json-migration');
const configChangeMonitor = require('./models/config-change-monitor');
const alertAiAnalyzer = require('./models/alert-ai-analyzer');
const { checkAuth, requireAdmin, checkHtmlAuth, redirectHtmlLogin, inSuperAdminSpace, isSuperAdmin } = require('./middleware/auth');
const pageDistribution = require('./models/page-distribution');
const hostedAppsProxy = require('./models/hosted-apps/proxy');

const app = express();
app.set('trust proxy', true);

// ============================================================
// 中间件
// ============================================================
// 托管 Python 应用：反向代理与应用数据接口须在 CORS、JSON 解析和页面登录拦截之前，请求体原样转发
app.use('/apps', hostedAppsProxy.handler);
app.use('/hosted-api', require('./models/hosted-apps/data-api').createRouter());
// 内网直连共享：落地页探测本机桌面版端口（需在 cors() 之前，才能回应私有网络预检）
const lanPeerRoutes = require('./routes/lan-peer');
app.all('/api/lan-share/ping', lanPeerRoutes.ping);
app.use(cors());
app.use('/api', require('./middleware/json-gzip')());
app.use('/api/custom-tools/import-upload', express.json({ limit: 850000 }));
app.use('/api/topic-snapshots/import-upload', express.json({ limit: 850000 }));
app.use('/api/requirements/uploads', express.json({ limit: 800000 }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

app.use((req, res, next) => {
    const incoming = req.get('x-request-id') || req.get('x-correlation-id');
    req.requestId = incoming || `req_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    res.setHeader('X-Request-Id', req.requestId);
    next();
});

app.use('/api/desktop-license', desktopLicenseLocal.router);
if (desktopLicensePublicRoutes) app.use('/api/public/desktop-license', desktopLicensePublicRoutes);

// EXE 运行时由 Electron 维护授权状态。授权失效后阻止业务页面和 API，但保留健康检查与静态资源。
app.use((req, res, next) => {
    if (!isDesktopRuntime) return next();
    if (
        req.path === '/api/desktop-license/status'
        || req.path === '/api/platform-metrics/service-status'
        || req.path === '/api/platform-metrics/service-status/logs'
        || req.path === '/api/health'
    ) return next();
    const ext = path.extname(req.path).toLowerCase();
    if (ext && ext !== '.html') return next();
    const status = desktopLicenseLocal.getStatus();
    if (status.valid) return next();
    if (req.path.startsWith('/api/')) {
        return res.status(403).json({ error: 'EXE License 已失效', reasonCode: status.reasonCode });
    }
    return res.status(403).send(`<!doctype html><meta charset="utf-8"><title>License</title><style>body{font-family:Segoe UI,"Microsoft YaHei";background:#0f172a;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:560px;padding:32px;border:1px solid #334155;border-radius:18px;background:#111827;text-align:center}</style><main><h1>Dragon Claw License 已失效</h1><p>请联系管理员续期或恢复授权，然后重新启动 EXE。</p><small>${String(status.reasonCode || 'LICENSE_REQUIRED')}</small></main>`);
});

// 内网直连共享：节点之间的接口与共享链接落地页（不登录；只在桌面版启用，只接受内网请求，按链接令牌 / 节点密钥校验）
app.use('/api/lan-peer', lanPeerRoutes.api);
app.get('/lan-share/:shareId', lanPeerRoutes.landing);

const SENSITIVE_LOG_KEYS = new Set([
    't', // 内网共享链接令牌
    'authorization',
    'password',
    'token',
    'access_token',
    'refresh_token',
    'api_key',
    'apikey',
    'secret'
]);

function shouldRedactLogKey(key) {
    const normalized = String(key || '').toLowerCase();
    if (/^(?:input|output|prompt|completion|total|max|cached|context|reasoning)_?tokens?$/i.test(String(key || ''))) {
        return false;
    }
    return SENSITIVE_LOG_KEYS.has(normalized) || normalized.includes('password') || normalized.includes('token');
}

function redactForLog(value) {
    if (Array.isArray(value)) {
        return value.map(item => redactForLog(item));
    }
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [
            key,
            shouldRedactLogKey(key) ? '[REDACTED]' : redactForLog(item)
        ]));
    }
    return value;
}

function sanitizeOriginalUrl(originalUrl) {
    try {
        const parsed = new URL(originalUrl, 'http://tools-platform.local');
        parsed.searchParams.forEach((value, key) => {
            if (shouldRedactLogKey(key)) {
                parsed.searchParams.set(key, '[REDACTED]');
            }
        });
        return `${parsed.pathname}${parsed.search}`;
    } catch (err) {
        return String(originalUrl || '').replace(/([?&][^=]*(?:token|password|secret|api_?key)[^=]*=)[^&]*/gi, '$1[REDACTED]');
    }
}

function getSanitizedQuery(req) {
    return redactForLog(req.query || {});
}

function sanitizeResponseForStatus(body) {
    if (body == null || Buffer.isBuffer(body)) return '';
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    try {
        return JSON.stringify(redactForLog(JSON.parse(text)));
    } catch (_) {
        return text
            .replace(/((?:password|token|secret|api[_-]?key|authorization)\s*[=:]\s*)[^\s,;&]+/gi, '$1[REDACTED]')
            .slice(0, 16000);
    }
}

// ── 请求日志（每次 API 请求都打印到控制台）
app.use((req, res, next) => {
    const originalUrl = req.originalUrl || req.url || req.path;
    if (!originalUrl.startsWith('/api')) return next(); // 只记录 API 请求
    if (req.path.startsWith('/api/custom-tools/wardrobe-journal/private/')) {
        req.suppressBodyLog = true;
        req.suppressResponseLog = true;
    }
    const start = Date.now();
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const safeUrl = sanitizeOriginalUrl(originalUrl);
    const safeQuery = getSanitizedQuery(req);
    const client = req.ip || req.socket?.remoteAddress || '';
    const userAgent = req.get('user-agent') || '';
    const originalSend = res.send;
    res.send = function serviceStatusCaptureSend(body) {
        res.locals.serviceStatusResponseBody = req.suppressResponseLog ? '[omitted]' : sanitizeResponseForStatus(body);
        return originalSend.call(this, body);
    };
    res.on('finish', () => {
        const dur = Date.now() - start;
        const status = res.statusCode;
        const color = status >= 500 ? '\x1b[31m' : status >= 400 ? '\x1b[33m' : '\x1b[32m';
        const reset = '\x1b[0m';
        const bodySize = req.headers['content-length'] ? `(body: ${req.headers['content-length']}B)` : '';
        const querySummary = Object.keys(safeQuery).length ? ` query=${JSON.stringify(safeQuery)}` : '';
        const externalTag = safeUrl.startsWith('/api/external/metrics') ? ' [external-metrics]' : '';
        const isRuntimeLogViewerRequest = safeUrl.startsWith('/api/platform-metrics/service-status/logs');
        const isChatProgressPoll = safeUrl.startsWith('/api/chat-history/status') || (['/api/ai/device-runs', '/api/device/status', '/api/device/recording/command', '/api/device-keys/recording', '/api/device-tv', '/api/device-tv/media'].includes(safeUrl) && status < 400) || (/^\/api\/device-tv\/(?:part\/|[0-9a-f-]{36}\/sound$)/.test(safeUrl) && status < 400);
        if (!isRuntimeLogViewerRequest && !isChatProgressPoll) {
            console.log(`${color}[${ts}] ${req.method} ${safeUrl} #${req.requestId}${externalTag} → ${status} (${dur}ms) ${bodySize}${querySummary} ip=${client} ua="${userAgent.substring(0, 120)}"${reset}`);
        }
        // 请求统计是平台运维数据，统一记在超级管理员空间（此处在租户中间件之外，不显式指定时落点不确定）
        if (!isChatProgressPoll) runWithTenant(DEFAULT_TENANT_ID, () => serviceStatusRepo.trackRequest({
            method: req.method,
            pathname: safeUrl,
            statusCode: status,
            durationMs: dur,
            requestId: req.requestId,
            requestBody: req.suppressBodyLog ? '[omitted]' : JSON.stringify(redactForLog(req.body || {})).slice(0, 16000),
            responseBody: res.locals.serviceStatusResponseBody || ''
        })).catch(error => console.warn(`[service-status] 请求指标记录失败：${error.message}`));
        if (status >= 400 && !req.suppressBodyLog) {
            console.log(`  ↳ Body:`, JSON.stringify(redactForLog(req.body)).substring(0, 300));
        }
    });
    next();
});

const FRONTEND_DIR = path.join(__dirname, '../frontend');
const sendFrontendHtml = assetVersioning.createFrontendHtmlSender(FRONTEND_DIR);
const PUBLIC_HTML_PATHS = new Set([
    '/login.html',
    '/pages/login.html',
    '/summit-view.html',
    '/project-evolution',
    '/project-evolution.html',
    '/pages/project-evolution.html',
    '/privacy',
    '/privacy.html',
    '/pages/privacy.html',
    '/terms',
    '/terms.html',
    '/pages/terms.html',
    '/googlea8435fd020ce60ab.html',
    '/cinema',
    '/cinema.html',
    '/pages/cinema.html',
    '/cinama',
    '/cinama.html',
    '/pages/cinama.html'
]);
const PUBLIC_ASSET_EXTS = new Set([
    '.css', '.js', '.mjs', '.map',
    '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.ico',
    '.woff', '.woff2', '.ttf', '.otf',
    '.json', '.txt', '.zip',
    '.mp4', '.webm', '.mkv', '.mov', '.m4v'
]);

function shouldProtectHtmlEntry(req) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (req.path.startsWith('/api/')) return false;
    if (req.path.startsWith('/knight-dreams/')) return false;
    // 自定义工具在下方按工具配置独立鉴权，避免静态资源绕过或重复鉴权。
    if (req.path.startsWith('/custom-tools/')) return false;
    if (req.path.startsWith('/t/')) return false;
    if (PUBLIC_HTML_PATHS.has(req.path)) return false;
    const ext = path.extname(req.path).toLowerCase();
    if (PUBLIC_ASSET_EXTS.has(ext)) return false;
    if (ext && ext !== '.html') return false;
    return true;
}

// The journal's canonical mobile link uses the tool's own distribution and guest gate.
app.get('/tools/motion-journal', (_req, res) =>
    res.set('Cache-Control', 'no-store').redirect('/custom-tools/motion-journal/index.html?standalone=1'));
// 开启「全员开放 + 允许免登录」的自定义工具，未登录访问 /tools/<slug> 时直接跳到免登录独立页；已登录仍保留平台外框。
app.get('/tools/:slug', (req, res, next) => {
    if (req.params.slug === 'motion-journal') return next();
    return checkHtmlAuth(req, res, () => next(), async () => {
        try {
            const resolved = await toolDistribution.resolveTool(req.params.slug, null);
            if (resolved?.tool?.slug) {
                return res.set('Cache-Control', 'no-store').redirect(302, `/custom-tools/${encodeURIComponent(resolved.tool.slug)}/index.html?standalone=1`);
            }
        } catch (_) { /* 解析异常时回落到标准登录跳转 */ }
        return redirectHtmlLogin(req, res);
    });
});
if (desktopLicenseAdminRoutes) app.use(desktopLicenseAdminRoutes.pageRouter);
// 网页版卡片：页面里没有私人内容，内容都用通行证去取（routes/device-sim.js）
const deviceSimRoutes = require('./routes/device-sim');
app.use('/card', deviceSimRoutes.createPageRouter());
// 传送门：页面里没有私人内容，画面用卡片给的口令去取（models/device-gate.js）
app.use('/gate', deviceSimRoutes.createGatePageRouter());
// 键鼠遥控：同样要卡片给的口令（models/device-hid.js）
app.use('/hid', deviceSimRoutes.createGatePageRouter(path.join(__dirname, '../frontend/hid')));
app.use((req, res, next) => {
    if (!shouldProtectHtmlEntry(req)) return next();
    return checkHtmlAuth(req, res, async err => {
        if (err) return next(err);
        try {
            if (req.user && !isSuperAdmin(req.user)) {
                const pageId = pageDistribution.pageIdForPath(req.path);
                if (pageId && !await pageDistribution.canAccessPage(pageId, req.user, { siteScripts: req.query?.siteScripts === '1' })) {
                    return res.status(403).send('此工具未开放使用');
                }
            }
            next();
        } catch (gateError) { next(gateError); }
    });
});

// Desktop builds keep uploaded media outside app.asar. Preserve the public URL
// used by the cinema page while serving files from the writable runtime folder.
app.use('/assets/videos', mediaAssetGuard, express.static(VIDEOS_DIR, { index: false }));
// Released home videos stream/cache separately from uploaded cinema media.
app.use(require('./models/home-promo-videos').createPromoVideoMiddleware());
app.use(require('./models/platform-logo-runtime').createLogoAssetMiddleware());
app.use(assetVersioning.createFrontendHtmlMiddleware(FRONTEND_DIR));
app.use(assetVersioning.createImmutableAssetMiddleware(FRONTEND_DIR));
app.use(express.static(FRONTEND_DIR, { index: false }));
app.get('/favicon.ico', (req, res) => {
    res.sendFile(path.join(FRONTEND_DIR, 'assets/icon.ico'));
});

// ============================================================
// API 路由与鉴权
// ============================================================
app.use('/api/auth', authRoutes);

// ============================================================
// 健康检查
// ============================================================
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
});

const quickStartService = require('./models/default-quick-start-service');

// 动态加载的前端脚本、样式没有经过 HTML 版本化：返回内容哈希，避免 CDN/浏览器缓存旧版
app.get('/api/asset-version', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const assetPath = String(req.query.path || '');
    if (!/^(?:\/js\/[\w./-]+\.js|\/css\/[\w./-]+\.css)$/.test(assetPath) || assetPath.includes('..')) return res.status(400).json({ error: 'Invalid asset path' });
    const hash = assetVersioning.fileHash(path.join(FRONTEND_DIR, assetPath));
    if (!hash) return res.status(404).json({ error: 'Asset not found' });
    res.json({ path: assetPath, version: hash });
});

// 登录页未登录可访问，用根 package.json 版本号对齐 GitHub/electron-builder 打包版本，附带构建与三方件信息。
app.get('/api/app-version', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const buildMeta = typeof quickStartService.getBuildMetadata === 'function'
        ? quickStartService.getBuildMetadata()
        : null;
    res.json({
        name: appPackage.productName || appPackage.name || 'Dragon Claw',
        version: appPackage.version || (buildMeta && buildMeta.version) || '0.0.0',
        build: buildMeta
    });
});

// 旧 JSON -> SQLite 启动迁移报告。允许未登录访问，便于 Windows 打包版升级后定位数据迁移问题。
app.get('/api/migration-status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(legacyJsonMigration.getLastMigrationReport());
});

app.use('/api/uiv-auto-import', uivAutoImportRoutes);
app.use('/api/public/f12-license', f12LicensePublicRoutes);
app.use('/api/public/report-file', require('./models/report-share-links').publicRouter()); // 报表文件限时免登录下载（签名链接，仅内网）

// 媒体资源管理与公开点播路由
app.use('/api/media', mediaRoutes);
app.get('/api/public/videos', (req, res, next) => {
    req.url = '/public/list' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
    mediaRoutes(req, res, next);
});

// 登录页与公共品牌标识 API：提供中英文主名称、副标题与登录标语，无需鉴权即可访问
app.get('/api/platform-identity', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const repo = require('./models/nav-settings-repository');
    const settings = await repo.getSettings();
    res.json({
        ...settings,
        mediaEnabled: typeof isMediaFeatureEnabled === 'function' ? isMediaFeatureEnabled() : false
    });
});

const summitSyncRouter = require('./routes/summit-slide-sync').createSummitSlideSyncRouter({
    canCaption: async user => Boolean(await toolDistribution.resolveTool('we-ai', user)),
    canShare: async user => (await toolDistribution.resolveTool('ai-en', user))?.sourceTenant === DEFAULT_TENANT_ID,
    // Room viewers see only the bundled demo prompter, never a tenant's private notes.
    sendDemoPrompter: (_req, res, next) => res.sendFile(path.join(__dirname, 'builtin-tools/we-ai/index.html'), err => { if (err) next(err); }),
    sendDeck: (_req, res, next) => runWithTenant(DEFAULT_TENANT_ID, () => {
        const file = customToolsRepo.getToolAssetPath('ai-en', 'index.html');
        if (!file) return res.sendStatus(404);
        res.sendFile(file, err => { if (err) next(err); });
    })
});
app.use('/api/public/summit-view', summitSyncRouter.publicViewer);

// This journal supports public devices when its distribution and public-access switches are on.
app.use('/api/motion-journal', (req, res, next) => {
    if (req.headers.authorization) return checkAuth(req, res, next);
    return checkHtmlAuth(req, res, next, () => next());
}, tenantMiddleware, require('./routes/motion-journal'));

// 衣橱手记：开启全员开放 + 允许免登录时支持按浏览器设备标识自动隔离用户（总用户上限 5 个）；已登录账号优先按账号隔离。
const authSessionsRepo = require('./models/auth-sessions-repository');
app.use('/api/custom-tools/wardrobe-journal/private', async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        const bearer = authHeader.slice(7).trim();
        if (bearer) {
            try {
                const session = await authSessionsRepo.getSession(bearer);
                if (session && session.expiresAt >= Date.now()) {
                    req.user = session.user;
                    req.authToken = bearer;
                    req.authSessionExpiresAt = session.expiresAt;
                    return next();
                }
            } catch (_) { /* 令牌失效时按游客继续，若工具未开启免登录会由衣橱路由拦截 */ }
        }
    }
    return checkHtmlAuth(req, res, next, () => next());
}, tenantMiddleware, require('./routes/wardrobe-journal'));

// 硬件设备语音对话：设备没有登录会话，路由内用设备钥匙鉴权并切到钥匙所属账号的团队（docs/device-voice.md）
const deviceRoutes = require('./routes/device');
const deviceRecordingRoutes = require('./routes/device-recordings');
app.use('/api/device/recording', deviceRecordingRoutes.createDeviceRouter());
const deviceLibraryRoutes = require('./routes/device-library');
app.use('/api/device/library', deviceLibraryRoutes.createDeviceRouter());
app.use('/api/device/apps', require('./routes/device-apps').createDeviceRouter());
app.use('/api/device', deviceSimRoutes.createDeviceRouter());
app.use('/api/device', deviceRoutes.createVoiceRouter());

app.use('/api', checkAuth); // Protect all /api/* (except login, which is handled inside checkAuth)
app.use('/api', tenantMiddleware);
if (desktopLicenseAdminRoutes) app.use('/api/desktop-licenses', desktopLicenseAdminRoutes);

// 首页首屏接口合并：远程访问时一次回源取回对话区首屏的多个只读接口（models/home-bootstrap.js）
app.post('/api/home/bootstrap', require('./models/home-bootstrap').createHomeBootstrapHandler(app));

// 首页卡片「上次更新」时间（内置页面按 HTML 及专属 js/css 的最新修改时间）
app.get('/api/home/page-updates', async (req, res, next) => {
    try {
        res.json(await pageUpdateTimes.getPageUpdateTimes(FRONTEND_DIR));
    } catch (error) {
        next(error);
    }
});

// 首页「插件与脚本」目录：F12 插件、Python 脚本、数据抓取浮窗脚本等藏在工具内部的小功能（models/home-capabilities.js）
app.get('/api/home/capabilities', async (req, res, next) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        res.json(await require('./models/home-capabilities').listCapabilities({
            user: req.user,
            lang: req.query.lang === 'en-US' ? 'en-US' : 'zh-CN'
        }));
    } catch (error) {
        next(error);
    }
});

// 平台级能力只给超级管理员（一个账号 = 一个团队，团队账号在自己团队里是管理员，但碰不到这些全局功能）。
// softGets：首页启动时会读的接口，团队账号拿到空结果而不是 403，避免首页报错。
function superAdminOnly(softGets = {}) {
    return (req, res, next) => {
        if (inSuperAdminSpace(req.user)) return next(); // 超级管理员空间里沿用各接口原有的角色规则
        if (req.method === 'GET' && Object.prototype.hasOwnProperty.call(softGets, req.path)) return res.json(softGets[req.path]);
        res.status(403).json({ code: 'SUPER_ADMIN_REQUIRED', error: '该功能仅超级管理员可用' });
    };
}

// 静态页面推送（发布到外部静态站点）只给超级管理员；预览与下载生成的页面不受限
// 另外几组只给超级管理员的接口：备份恢复、自定义工具备份、报表数据备份、工具免密访问开关
const SUPER_ONLY_API_PATHS = [
    /^\/(?:department-reward-penalty|reward-program)\/snapshot\/(?:settings|prerequisites|jobs|publish)(?:\/|$)/,
    /^\/custom-tools\/backup(?:\/|$)/,
    /^\/custom-tools\/[^/]+\/access$/,
    /^\/custom-tools\/[^/]+\/temp-links(?:\/|$)/,
    /^\/db\/report-data-backup(?:\/|$)/
];
app.use('/api', function superOnlyPathGate(req, res, next) {
    if (!SUPER_ONLY_API_PATHS.some(pattern => pattern.test(req.path))) return next();
    return superAdminOnly()(req, res, next);
});

// Protect modifications: requireAdmin for all non-GET requests under uiv, sla, upload
app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/auth/')) return next();
    if (req.method === 'POST' && req.path === '/summit-slide-sync/translate') return next(); // 路由校验提词器访问权限
    if (req.path === '/summit-slide-sync') return next(); // 房间接口校验当前登录租户和随机房间标识
    if (req.method === 'POST' && req.path === '/tenants/switch') return next();
    if (req.method === 'PATCH' && req.path === '/distribution/personal') return next();
    if (req.path.startsWith('/requirements')) return next(); // 需求管理内部自行控制权限
    if (req.path.startsWith('/surveys')) return next(); // 调查模板和提交由模块内部控制权限
    if (req.method === 'POST' && req.path === '/db/config/monthly_report_titles') return next(); // 登录用户可编辑月报中英文标题，路由内继续校验数据
    if (/^\/monthly-snapshots(?:\/[^/]+)?$/.test(req.path)) return next(); // 登录用户可维护各月份月报快照
    if (/^\/ai-report(?:\/.*)?$/.test(req.path)) return next(); // 登录用户可编辑 AI 月报、与格子 AI 对话
    if (req.method === 'POST' && req.path === '/ai-bi/boards') return next(); // 登录用户可编辑 AI BI 看板（删除仅管理员，路由内校验）
    if (req.method === 'DELETE' && /^\/ai-bi\/boards\/[^/]+$/.test(req.path)) return next();
    if (/^\/duty-roster(?:\/.*)?$/.test(req.path)) return next(); // 登录用户可维护各月份值班表
    if (/^\/meeting-snapshots(?:\/.*)?$/.test(req.path)) return next(); // 登录用户可维护会议考勤历史快照与名单设置
    if (/^\/(?:operation-incentive-snapshots|incentive-snapshots)(?:\/[^/]+)?$/.test(req.path)) return next(); // 登录用户可维护操作激励历史快照
    if (/^\/custom-tools\/[^/]+\/(?:state(?:\/restore)?|history(?:\/[^/]+)?|snapshots(?:\/[^/]+)?)$/.test(req.path)) return next(); // 登录用户可维护自定义工具业务数据及快照
    if (req.path.startsWith('/custom-tools/wardrobe-journal/private/')) return next(); // 衣橱条目按租户和本人隔离，路由内校验工具访问权限
    if ((req.method === 'POST' && /^\/department-reward-penalty\/(?:records|evidence)$/.test(req.path)) ||
        (req.method === 'DELETE' && /^\/department-reward-penalty\/records\/[^/]+$/.test(req.path))) return next(); // 普通用户可提交草稿、证据和删除草稿，路由内校验发布和归属权限
    if ((req.method === 'POST' && /^\/reward-program\/(?:applications(?:\/[^/]+\/(?:save|submit|publish))?|evidence)$/.test(req.path)) ||
        (req.method === 'DELETE' && /^\/reward-program\/(?:applications(?:\/[^/]+)?|archived)$/.test(req.path))) return next(); // 申报人/管理员可维护本人草稿/归档数据与发布，路由内校验归属与状态
    if (req.method === 'POST' && /^\/reward-program\/applications\/[^/]+\/objections$/.test(req.path)) return next(); // 登录用户可在公示期提出异议
    if (/^\/chat-history\/(?:settings|conversations\/[^/]+\/(?:read|pin)|favorites\/[^/]+)$/.test(req.path)) return next(); // 聊天数据租户共享，普通用户只能维护个人状态
    if (req.method === 'DELETE' && /^\/slide-design\/assets\/[^/]+$/.test(req.path)) return next(); // 素材上传者或管理员可删除，路由内校验归属
    if (req.method === 'POST' && req.path === '/uiv/run-uivision-macro') return next(); // 只生成临时 runner，不修改业务数据
    if (req.method === 'POST' && req.path === '/platform-metrics/open') return next(); // 登录用户记录工具打开量
    if (req.method === 'POST' && req.path === '/recent-nav') return next(); // 登录用户维护自己的最近使用
    if (req.method === 'PUT' && req.path === '/sidebar-menu') return next(); // 登录用户仅维护本人在当前租户的侧栏菜单
    if (req.method === 'PUT' && req.path === '/favorite-nav') return next(); // 登录用户维护自己的收藏工具
    if ((req.method === 'POST' && req.path === '/datacom-knowledge/ai/ask') ||
        (req.method === 'PUT' && req.path === '/datacom-knowledge/preference') ||
        (['PUT', 'DELETE'].includes(req.method) && /^\/datacom-knowledge\/annotations\/[^/]+$/.test(req.path))) return next(); // 登录用户可向 AI 提问、记笔记、保存偏好；路由内校验归属，改写原文仍需管理员
    if (req.method === 'POST' && req.path === '/desktop-pet/language') return next(); // 路由内限制本机登录用户
    if (req.method === 'POST' && /^\/platform-promotions\/desktop\/(?:sync|open\/[^/]+|site-scripts(?:\/run)?|uiv-runs\/[a-f0-9]{32}\/(?:reveal|stop|close))$/.test(req.path)) return next(); // 路由内限制本机登录用户，只操作本机桌面浏览器窗口（推广卡片、浮窗脚本）
    if (req.method === 'POST' && req.path === '/platform-promotions/clicks') return next(); // 登录用户上报推广点击，路由内校验推广项
    if (req.method === 'POST' && req.path === '/ai/proactive-digest/feedback') return next(); // 登录用户只记录本人对主动提醒的反应
    if (req.method === 'POST' && req.path === '/agent-files/stat-batch') return next(); // 批量只读文件元信息查询，路由内按账号与归属逐条校验
    if (req.method === 'POST' && (req.path === '/ai/speech' || req.path === '/ai/speech/synthesize')) return next(); // 登录用户仅将本人录音转成草稿文字或将 AI 回复转为自然语音；路由内鉴权，不保存音频或发送对话
    if (req.method === 'POST' && req.path === '/ai/enhance-prompt') return next(); // 登录用户只改写自己的草稿；无会话、文件或工具操作，路由内鉴权
    if ((req.method === 'POST' && /^\/device-keys(?:\/test-alert|\/pairing|\/voices|\/[^/]+\/(?:disabled|recording))?$/.test(req.path)) || (req.method === 'DELETE' && /^\/device-keys\/(?:voices\/)?[^/]+$/.test(req.path))) return next(); // 登录用户只创建/停用/作废本人的设备钥匙、增删本人收藏的音色，路由内按账号限定
    if (['POST', 'DELETE'].includes(req.method) && /^\/device-library\/(?:books|songs)(?:\/[0-9a-f]{16}(?:\/lyrics)?)?$/.test(req.path)) return next(); // 登录用户只增删本人的书和歌，路由内按账号限定
    if (req.method === 'POST' && /^\/device-tv\/[0-9a-f-]{36}(?:\/sound)?$/.test(req.path)) return next(); // 登录用户只遥控本人的卡片，路由内按账号限定
    if (req.method === 'POST' && req.path === '/ai/chat') return next(); // 登录用户都可对话；工作区内非管理员只拿到只读工具（路由与 agent-run-manager 内校验）
    if (req.method === 'POST' && /^\/ai\/uploads(?:\/chunk)?$/.test(req.path)) return next(); // 登录用户上传本人对话附件（含大文件分块回退），只存进本人附件目录（路由内按 租户::账号 分目录）
    if (req.method === 'POST' && req.path === '/ai/compact') return next(); // 登录用户仅可压缩本人会话的模型上下文，路由内校验归属
    if (req.method === 'PUT' && req.path === '/ai/conversation-list') return next(); // 登录用户仅维护自己在当前租户的列表偏好
    if (req.method === 'DELETE' && /^\/ai\/sessions\/[^/]+$/.test(req.path)) return next(); // 路由仅允许删除本人会话，运行中的对话不可删除
    if (req.method === 'POST' && req.path === '/report-msg/export') return next(); // 仅生成并返回当前用户的月报文件
    if (req.method === 'POST' && /^\/channels\/(?:welink|weixin|telegram|whatsapp)\/push$/.test(req.path)) return next(); // 路由内校验：管理员，或已开放普通用户推送且目标在默认推送范围内
    if (/^\/agent-workspace(?:\/.*)?$/.test(req.path)) return next(); // 路由内按本机/桌面/管理员门禁与会话归属校验
    if (req.path.startsWith('/agent-mcp/')) return next(); // 智能体工具在路由内按操作校验权限
    if (/^\/vault(?:\/.*)?$/.test(req.path)) return next(); // 保险箱：每个登录账号只读写自己的条目，路由内按账号隔离
    if (/^\/shared-conversations(?:\/.*)?$/.test(req.path)) return next(); // 共享对话：只操作本人的对话、邀请与常用群组，路由内按账号与团队校验
    if (/^\/shared-terminal(?:\/.*)?$/.test(req.path)) return next(); // 共享终端隧道：只能操作本人所在共享对话的终端，路由内按账号、成员身份与共享者校验
    if (/^\/lan-share(?:\/.*)?$/.test(req.path)) return next(); // 内网直连共享：只操作本人的对话与本人加入的共享，路由内按账号与团队校验
    if (req.method !== 'GET') {
        return requireAdmin(req, res, next);
    }
    next();
});
app.use('/api', async (req, res, next) => {
    if (req.path.startsWith('/auth/')) return next();
    if (!req.user || isSuperAdmin(req.user)) return next();
    try {
        if (!await pageDistribution.canAccessApi(req.path, req.method, req.user)) {
            return res.status(403).json({ code: 'TOOL_NOT_SHARED', error: '此工具未开放使用' });
        }
        next();
    } catch (error) { next(error); }
});
app.use('/api/uiv', uivRoutes);         // UIV12 脚本仓库 API
app.use('/api/uiv-ai-adapter', uivAiAdapterRoutes); // UIVF12 AI 网站适配器
app.use('/api/sla', slaRoutes);         // SLA 配置持久化 API
app.use('/api/upload', uploadRoutes);   // 文件上传历史 API
app.use('/api/db', require('./routes/db')); // DB 保存 API
app.use('/api/requirements', requirementsRoutes); // 需求管理 API
app.use('/api/ai/schedules', require('./routes/dragon-claw-schedules')); // Dragon Claw /schedule 定时指令
app.use('/api/ai', aiRoutes); // AI 服务 API
app.use('/api/device-keys', deviceRoutes.createKeysRouter()); // 登录用户管理本人的设备钥匙
app.use('/api/device-web', deviceSimRoutes.createOwnerRouter()); // 登录用户打开本人的网页版卡片
app.use('/api/device-gate', deviceSimRoutes.createGateRouter()); // 登录用户看本人的卡片有没有开着传送门
app.use('/api/device-tv', require('./routes/device-tv').createRouter()); // 登录用户在网页上看电视、遥控本人的卡片
app.use('/api/device-recordings', deviceRecordingRoutes.createPlayRouter()); // 登录用户播放本人设备的录音、给说话人改名
app.use('/api/voice-people', deviceRecordingRoutes.createPeopleRouter()); // 登录用户管理本人的声纹名单
app.use('/api/device-library', deviceLibraryRoutes.createLibraryRouter()); // 登录用户管理设备上看的书和听的歌，只有本人能看
app.use('/api/terminal', require('./routes/terminal')); // Dragon Claw 右侧终端面板（仅管理员）
app.use('/api/distribution', require('./routes/distribution'));
app.use('/api/agent-skills', require('./routes/agent-skills')); // Skill 管理：内置 + 租户自定义（对话 @create-skill 创建或导入 SKILL 压缩包）
app.use('/api/builtin-promotion', superAdminOnly({ '/status': { writable: false, kinds: {}, lockedTools: [] } }), require('./routes/builtin-promotion')); // 自定义工具 / 技能 / 脚本「转为内置」写入项目源码目录，或取消内置
app.use('/api/storage', superAdminOnly(), storageRoutes); // 存储迁移状态 API
app.use('/api/db-explorer', require('./routes/db-explorer')); // 数据库浏览 API
app.use('/api/frt', frtRoutes); // FRT 历史快照 API
app.use('/api/topic-snapshots', topicSnapshotsRoutes); // NetCare/DataFab 专题历史快照 API
app.use('/api/monthly-snapshots', monthlySnapshotsRoutes); // 跨设备月报快照持久化 API
app.use('/api/meeting-snapshots', meetingSnapshotsRoutes); // 会议考勤历史快照持久化 API
app.use('/api/operation-incentive-snapshots', operationIncentiveSnapshotsRoutes); // 操作激励历史快照持久化 API
app.use('/api/incentive-snapshots', operationIncentiveSnapshotsRoutes); // 别名路由
app.use('/api/report-msg', require('./routes/report-msg')); // 月报 Outlook 邮件文件导出
app.use('/api/ai-report', require('./routes/ai-report')); // AI 月报：格子对话、配方数据与报告文档
app.use('/api/ai-bi', require('./routes/ai-bi')); // AI BI：自由画布看板
app.use('/api/praudit', prauditRoutes); // PR审计配置 API
app.use('/api/chat-history', chatHistoryRoutes); // 租户隔离的聊天记录中心
app.use('/api/summit-slide-sync', summitSyncRouter);
app.use('/api/custom-tools', customToolsRoutes); // 自定义 HTML 工具注册 API
app.use('/api/gallery', require('./routes/gallery')); // 图屿：租户图库、图片版本与 AI 整理
app.use('/api/hosted-apps', require('./routes/hosted-apps')); // 托管 Python Web 应用：启动页与运维
app.use('/api/department-reward-penalty', require('./routes/department-reward-penalty'));
app.use('/api/reward-program', require('./routes/reward-program'));
app.use('/api/datacom-knowledge', require('./routes/datacom-knowledge')); // 数通协议专家知识库（独立 datacom-knowledge.db）
app.use('/api/slide-design', slideDesignRoutes); // 胶片设计项目与 PPT 素材库
app.use('/api/surveys', surveysRoutes); // 可配置调查模板与提交记录 API
app.use('/api/nav-settings', navSettingsRoutes); // 顶部导航全局设置 API
app.use('/api/platform-logo', require('./routes/platform-logo')); // 平台 LOGO 与多端规格图标管理
app.use('/api/recent-nav', require('./routes/recent-nav')); // 按租户和账号保存最近使用
app.use('/api/sidebar-menu', require('./routes/sidebar-menu'));
app.use('/api/favorite-nav', require('./routes/favorite-nav')); // 按租户和账号保存收藏工具（顺序可拖动）
app.use('/api/desktop-pet', require('./routes/desktop-pet'));
app.use('/api/ai-settings', aiSettingsRoutes); // Dragon Claw 智能体模型配置 API
app.use('/api/agent-workspace', require('./routes/agent-workspace')); // Dragon Claw 工作区：本地目录联想、审批、变更撤销
app.use('/api/agent-files', require('./routes/agent-files')); // 对话里引用的本机文件：图片预览、文件下载（本机/管理员全盘，其他账号仅 outputs）
app.use('/api/channels', require('./routes/channels')); // 频道对接（WeLink / 微信助理）：配置、连通性、名单、主动推送
app.use('/api/admin-map-reminder', require('./routes/admin-map-reminder')); // 行政作战地图 · 每日到期提醒推送（Beta：内网 welink-cli / 外网微信）
app.use('/api/digital-human', superAdminOnly(), requireAdmin, require('./routes/digital-human')); // 数字人基座对接：NetCare 业务库只读查询、应用库读写、表目录（第一期仅管理员）
app.use('/api/agent-mcp', require('./routes/agent-mcp'));
app.use('/api/lan-share', require('./routes/lan-share'));
app.use('/api/shared-terminal', require('./routes/shared-terminal')); // 共享终端隧道：共享者把自己的终端交给共享对话里的成员观看 / 控制（一次只能一人控制） // 内网直连共享：桌面版 + 内网时生成带本机内网 IP 的共享链接、用别人的链接加入
app.use('/api/shared-conversations', require('./routes/shared-conversations')); // 共享对话：跨账号接力同一段对话上下文（控制库中转，各自团队库保存本地副本）
app.use('/api/vault', require('./routes/vault')); // 保险箱：本人网站登录凭据，Dragon 浏览器自动填充与 AI 代填
app.use('/api/dragon-tac', superAdminOnly({ '/jobs': { items: [] } }), require('./routes/dragon-tac'));
app.use('/api/desktop-agents', superAdminOnly({ '/settings': { owned: false, settings: null, reason: '桌面 Agent 仅超级管理员可用' }, '/sessions': { items: [], recent: [] } }), require('./routes/desktop-agents'));
app.use('/api/global-backup', globalBackupRoutes); // 当前租户核心数据备份与恢复 API（保留历史路由名）
app.use('/api/external/metrics', externalMetricsRoutes); // 外部/移动端只读指标 API
app.use('/api/alert-center', alertCenterRoutes); // 系统告警台 API
app.use('/api/platform-metrics', platformMetricsRoutes); // 首页效能与使用量统计
app.use('/api/friend-links', friendLinksRoutes); // 首页友情链接配置与轻量可用性探测
app.use('/api/platform-promotions', require('./routes/platform-promotions')); // 首页推广区（视频 + 推广链接）配置与桌面推广卡片堆
app.use('/api/onboarding', onboardingRoutes); // 首次启动默认脚本/指标规则可选导入
app.use('/api/duty-roster', require('./routes/duty-roster')); // 夜间运维值班表 API
app.use('/api/tenants', tenantsRoutes); // 租户清单、切换与管理
app.use('/api/python-updater', require('./routes/python-updater')); // Python 脚本热更新与版本管理 API


// ============================================================
// 前端路由回退（SPA）
// ============================================================
app.get('/', (req, res) => {
    sendFrontendHtml(res, 'index.html');
});
app.get('/login.html', (req, res) => {
    sendFrontendHtml(res, 'pages/login.html');
});
app.get(['/project-evolution', '/project-evolution.html'], (req, res) => {
    sendFrontendHtml(res, 'pages/project-evolution.html');
});
app.get(['/cinema', '/cinema.html', '/cinama', '/cinama.html'], async (req, res) => {
    if (typeof isMediaFeatureEnabled === 'function' && !isMediaFeatureEnabled()) {
        const isAdmin = typeof hasAdminMediaSession === 'function' && await hasAdminMediaSession(req);
        if (!isAdmin) {
            return res.redirect('/login');
        }
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    sendFrontendHtml(res, 'pages/cinema.html');
});
app.get('/uivf12', (req, res) => {
    sendFrontendHtml(res, 'pages/uivf12.html');
});
app.get('/topic-analysis', (req, res) => {
    sendFrontendHtml(res, 'pages/topic-analysis.html');
});
app.get('/sla', (req, res) => {
    sendFrontendHtml(res, 'pages/sla.html');
});
app.get('/report', (req, res) => {
    sendFrontendHtml(res, 'pages/report.html');
});
app.get('/expedite', (req, res) => {
    sendFrontendHtml(res, 'pages/expedite.html');
});
app.get('/monthly', (req, res) => {
    sendFrontendHtml(res, 'pages/ai-report.html'); // AI 月报编辑器（旧编辑器已归档于 backups/monthly-designer-classic-2026-10-21）
});
app.get(['/monthly/legacy', '/pages/monthly.html'], (req, res) => sendFrontendHtml(res, 'pages/monthly.html'));
app.get(['/ai-bi', '/pages/ai-bi.html'], (req, res) => sendFrontendHtml(res, 'pages/ai-bi.html')); // AI BI：对话生成的自由画布看板
// 旧三栏设计器已归档；固定版月报保留独立入口。
app.get(['/ai-report', '/pages/monthly-designer.html'], (req, res) => {
    const queryAt = req.originalUrl.indexOf('?');
    return res.redirect(302, '/monthly' + (queryAt < 0 ? '' : req.originalUrl.slice(queryAt)));
});
app.get(['/duty-roster', '/duty-roster.html'], (req, res) => {
    sendFrontendHtml(res, 'pages/duty-roster.html');
});
app.get('/bigscreen', (req, res) => {
    sendFrontendHtml(res, 'pages/bigscreen.html');
});
app.get('/requirements', (req, res) => {
    sendFrontendHtml(res, 'pages/requirements.html');
});
app.get('/praudit', (req, res) => {
    sendFrontendHtml(res, 'pages/praudit.html');
});
app.get('/storage', (req, res) => {
    sendFrontendHtml(res, 'pages/storage.html');
});
app.get('/db-explorer', (req, res) => {
    sendFrontendHtml(res, 'pages/db-explorer.html');
});
app.get('/netcare-explorer', (req, res) => {
    sendFrontendHtml(res, 'pages/netcare-explorer.html');
});
app.get('/privacy', (req, res) => {
    sendFrontendHtml(res, 'pages/privacy.html');
});
app.get('/terms', (req, res) => {
    sendFrontendHtml(res, 'pages/terms.html');
});
app.get('/frt', (req, res) => {
    sendFrontendHtml(res, 'pages/frt.html');
});
app.get('/python-updater', checkHtmlAuth, (req, res) => {
    res.redirect('/tools/python-updater');
});
app.get('/tools/:slug', checkHtmlAuth, (req, res) => {
    sendFrontendHtml(res, 'pages/custom-tool.html');
});
const tempToolTokens = require('./models/temp-tool-tokens-repository');

function issueTempToolCookieAndRedirect(req, res, slug, rawToken, record) {
    const remainingSec = Math.max(1, Math.floor((record.expiresAt - Date.now()) / 1000));
    const isHttps = Boolean(req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
    const cookieParts = [
        `${tempToolTokens.COOKIE_NAME}=${rawToken}`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${remainingSec}`
    ];
    if (isHttps) cookieParts.push('Secure');
    res.setHeader('Set-Cookie', cookieParts.join('; '));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.redirect(302, `/custom-tools/${encodeURIComponent(slug)}/index.html?standalone=1`);
}

function sendTempTokenExpiredHtml(res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.status(401).type('html').send(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>临时免密链接已失效</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;color:#0f172a;}.box{max-width:460px;padding:28px;background:#fff;border:1px solid #cbd5e1;border-radius:14px;box-shadow:0 12px 32px rgba(15,23,42,.08);text-align:center;}h2{margin:0 0 10px;font-size:18px;}p{margin:0;color:#475569;font-size:13.5px;line-height:1.65;}</style></head><body><div class="box"><h2>🔒 临时免密访问链接已失效</h2><p>该链接不存在、已过期或已被管理员吊销。<br>请联系管理员在工具内重新生成新的临时链接，或使用账号登录访问。</p></div></body></html>`);
}

// 单工具临时免密访问入口：校验令牌后立即写入 scoped HttpOnly Cookie 并 302 剥离 URL 里的令牌
app.get('/t/:slug/:token', async (req, res, next) => {
    try {
        const slug = String(req.params.slug || '').trim();
        const rawToken = String(req.params.token || '').trim();
        const record = await tempToolTokens.verifyToken(rawToken, { expectedSlug: slug, touch: true });
        if (!record) return sendTempTokenExpiredHtml(res);
        const tool = await runWithTenant(record.sourceTenant, () => customToolsRepo.getTool(record.slug));
        if (!tool) return sendTempTokenExpiredHtml(res);
        return issueTempToolCookieAndRedirect(req, res, tool.slug, rawToken, record);
    } catch (error) {
        return next(error);
    }
});

app.use('/custom-tools/:slug', (req, res, next) => {
    const authorize = async () => {
        try {
            const hasTempTokens = typeof tempToolTokens !== 'undefined' && tempToolTokens;
            // 兼容直接带 ?access_token=<token> 的直达链接：立即换成 HttpOnly Cookie 并 302 去掉 URL 中的令牌
            const queryToken = hasTempTokens && typeof req.query?.access_token === 'string' ? req.query.access_token.trim() : '';
            if (queryToken && (req.method === 'GET' || req.method === 'HEAD')) {
                const rec = await tempToolTokens.verifyToken(queryToken, { expectedSlug: req.params.slug, touch: true });
                if (!rec) return sendTempTokenExpiredHtml(res);
                const tool = await runWithTenant(rec.sourceTenant, () => customToolsRepo.getTool(rec.slug));
                if (!tool) return sendTempTokenExpiredHtml(res);
                return issueTempToolCookieAndRedirect(req, res, tool.slug, queryToken, rec);
            }

            req.distributedTool = await toolDistribution.resolveTool(req.params.slug, req.user);
            if (!req.distributedTool && hasTempTokens) {
                // 回退校验单工具临时免密 HttpOnly Cookie（仅限匹配当前 slug）
                const cookieToken = tempToolTokens.extractTempTokenFromCookie(req.headers.cookie);
                if (cookieToken) {
                    const rec = await tempToolTokens.verifyToken(cookieToken, { expectedSlug: req.params.slug, touch: false });
                    if (rec) {
                        const tool = await runWithTenant(rec.sourceTenant, () => customToolsRepo.getTool(rec.slug));
                        if (tool) {
                            req.distributedTool = { tool, sourceTenant: rec.sourceTenant, shared: true, tempAccess: rec };
                        }
                    }
                }
            }
            if (!req.distributedTool) {
                if (!req.user) return redirectHtmlLogin(req, res);
                return res.status(403).send('此工具未开放使用');
            }
            res.setHeader('Cache-Control', 'private, no-store');
            next();
        } catch (error) { next(error); }
    };
    return checkHtmlAuth(req, res, authorize, authorize);
});
// 应用包和隐藏配置不通过工具静态地址下载。
app.use('/custom-tools', (req, res, next) => {
    let requested;
    try { requested = decodeURIComponent(req.path); } catch { return res.status(400).send('Invalid path'); }
    if (requested.split(/[\/\\]/).some(part => part.startsWith('.') || /^hosted-app\.zip$/i.test(part))) return res.status(404).send('Not found');
    next();
});
// 超级管理员查看某个团队上传的 HTML 工具：从该团队的工具目录读取，并以无同源权限的沙箱加载，
// 工具里的脚本拿不到超级管理员的登录态（团队账号无权访问此地址）
app.use('/team-tools/:tenantId/:slug', checkHtmlAuth, async (req, res, next) => {
    if (!req.user?.isSuper) return res.status(403).send('仅超级管理员可查看团队工具');
    const { normalizeTenantId } = require('./models/tenant-context');
    const tenantId = String(req.params.tenantId || '').toLowerCase();
    const slug = String(req.params.slug || '');
    if (normalizeTenantId(tenantId) !== tenantId || tenantId === DEFAULT_TENANT_ID || !/^[\w-]{1,100}$/.test(slug)) return res.status(404).send('Not found');
    try {
        const team = await require('./models/tenants-repository').getTenantById(tenantId).catch(() => null);
        if (!team || team.status !== 'active') return res.status(404).send('Not found');
        res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads');
        res.setHeader('Cache-Control', 'no-store');
        return runWithTenant(tenantId, () => {
            const dir = path.join(customToolsRepo.getCustomToolsDir(), slug);
            if (!fs.existsSync(dir)) return res.status(404).send('Not found');
            return express.static(dir, { index: 'index.html', dotfiles: 'deny' })(req, res, next);
        });
    } catch (err) {
        return next(err);
    }
});
// 超级管理员进入其他团队排障时，团队上传的 HTML 工具按无同源权限的沙箱加载：工具脚本拿不到超级管理员的登录态去调用平台接口
app.use('/custom-tools', (req, res, next) => {
    if (req.user?.isSuper && req.user.tenantId !== req.user.homeTenantId) {
        res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads');
    }
    next();
});
app.get('/custom-tools/:slug/index.html', async (req, res, next) => {
    try {
        const { tool, sourceTenant } = req.distributedTool;
        const filePath = await runWithTenant(sourceTenant, () => customToolsRepo.getToolAssetPath(req.params.slug, 'index.html'));
        if (!tool || !filePath) return res.status(404).send('Custom tool not found');
        let html = fs.readFileSync(filePath, 'utf8');
        if (tool.slug === 'f12-to-extension' && req.distributedTool.shared) {
            html = await require('./models/f12-distribution').filterIndex(html, req.user);
        }
        const stat = fs.existsSync(filePath) ? fs.statSync(filePath) : null;
        if (req.query.download === '1') {
            const filename = `${String(tool.name || tool.slug).replace(/[\\/:*?"<>|]+/g, '_')}.html`;
            const standaloneHtml = customToolI18nService.injectLanguageRuntime(html, tool.slug, {
                inlineRuntime: true,
                standalone: true,
                mtime: stat ? stat.mtime : null,
                filePath,
                tool
            });
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
            return res.send(standaloneHtml);
        }
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.type('html').send(assetVersioning.versionAssetUrls(assetVersioning.injectPlatformTheme(customToolI18nService.injectLanguageRuntime(html, tool.slug, {
            includeInbox: Boolean(req.user) && req.query.standalone !== '1',
            mtime: stat ? stat.mtime : null,
            filePath,
            tool
        }), { toolPath: `custom-tools/${tool.slug}` }), { publicDir: FRONTEND_DIR, baseDir: path.dirname(filePath) }));
    } catch (err) {
        next(err);
    }
});
const serveSummitNarration = require('./models/home-promo-videos').createPromoVideoMiddleware({
    manifest: require('./we-ai-narration.json'),
    assetPattern: /^\/([a-z0-9-]+\.mp3)$/,
    localDir: null
});
app.use('/custom-tools/we-ai/audio', (req, res, next) => {
    if (req.distributedTool.sourceTenant !== DEFAULT_TENANT_ID) return next();
    return serveSummitNarration(req, res, next);
});
app.use('/custom-tools/:slug', (req, res, next) => runWithTenant(req.distributedTool.sourceTenant, async () => {
    try {
        const requestedPath = decodeURIComponent((req.path.endsWith('/') || !req.path) ? `${req.path || '/'}index.html` : req.path);
        if (req.params.slug === 'f12-to-extension' && req.distributedTool.shared) {
            const access = await runWithTenant(req.user?.tenantId || DEFAULT_TENANT_ID, () =>
                require('./models/f12-distribution').assetResponse(requestedPath.replace(/^\/+/, ''), req.user));
            if (access.blocked) return res.status(404).send('Not found');
            if (access.catalog) return res.type('js').send(`globalThis.F12BuiltinScripts = ${JSON.stringify(access.catalog)};`);
            if (access.bytes) return res.type(access.type).send(access.bytes);
        }
        let assetPath = customToolsRepo.getToolAssetPath(req.params.slug, requestedPath);
        if (!assetPath && req.params.slug === 'tool-mtakhxqm' && requestedPath.startsWith('/audio/') && requestedPath.endsWith('.mp3')) {
            await ensureToolAudioReady(req.params.slug).catch(error => {
                console.warn('[custom-tools] 按需下载音频失败:', error.message);
            });
            assetPath = customToolsRepo.getToolAssetPath(req.params.slug, requestedPath);
        }
        if (!assetPath) return res.status(404).send('Not found');
        if (/\.html?$/i.test(assetPath)) {
            if (req.params.slug === 'tool-mtakhxqm') ensureToolAudioReady(req.params.slug).catch(() => {});
            let html = fs.readFileSync(assetPath, 'utf8');
            if (req.params.slug === 'f12-to-extension' && req.distributedTool.shared) {
                html = await runWithTenant(req.user?.tenantId || DEFAULT_TENANT_ID, () => require('./models/f12-distribution').filterIndex(html, req.user));
            }
            const stat = fs.statSync(assetPath);
            return res.type('html').send(assetVersioning.versionAssetUrls(assetVersioning.injectPlatformTheme(customToolI18nService.injectLanguageRuntime(html, req.params.slug, {
                includeInbox: Boolean(req.user) && req.query.standalone !== '1',
                mtime: stat.mtime,
                filePath: assetPath,
                tool: req.distributedTool.tool
            }), { toolPath: `custom-tools/${req.params.slug}/${requestedPath.replace(/^\/+/, '')}` }), { publicDir: FRONTEND_DIR, baseDir: path.dirname(assetPath) }));
        }
        return res.sendFile(assetPath);
    } catch (error) { next(error); }
}));


// ── 全局错误兜底
app.use((err, req, res, next) => {
    console.error(`\x1b[31m[ERROR] ${req.method} ${req.path}:\x1b[0m`, err.stack || err.message);
    res.status(500).json({ error: err.message || '服务器内部错误' });
});

async function startServer() {
    await legacyJsonMigration.runStartupLegacyJsonMigration();
    await initializeDefaultBusinessSchema();
    const { board, importTenantRequirements, startImageCleanupSchedule } = require('./models/requirements-board');
    await board();
    startImageCleanupSchedule();
    const activeTenants = (await require('./models/tenants-repository').listManagedTenants()).filter(tenant => tenant.status === 'active');
    for (const tenant of activeTenants) {
        await importTenantRequirements(tenant.id).catch(error => {
            console.warn(`[requirements] 旧团队需求导入失败 (${tenant.id}): ${error.message}`);
        });
    }

    try {
        await pageDistribution.ensureDefaults();
    } catch (error) {
        console.warn(`[custom-tools] 页面分发默认配置初始化失败：${error.message}`);
    }

    const server = app.listen(PORT, () => {
        require('./models/device-recordings').resume().catch(error => console.error('[device] recordings not resumed:', error.message));
        // 先尽快监听端口，内置工具同步与资源包检查放至后台（Worker 线程）并行推进，不阻塞启动与首屏登录
        initializeTenantBuiltinTools(DEFAULT_TENANT_ID, { offMainThread: true })
            .catch(error => {
                console.warn(`[custom-tools] 系统工具初始化失败，继续使用现有用户工具：${error.message}`);
            })
            .finally(() => {
                ensureBuiltinToolAssets({
                    sourceDir: customToolsRepo.BUILTIN_TOOLS_DIR,
                    targetDir: customToolsRepo.CUSTOM_TOOLS_DIR
                }).catch(assetsError => {
                    console.warn(`[builtin-assets] 媒体资源包就绪检查失败：${assetsError.message}`);
                });
            });
        scheduleDeferredIntegrityChecks(startupIntegrityResults, { delayMs: 15000 });
        require('./models/desktop-agents/telemetry').start().catch(() => console.warn('[desktop-agents] 本机计时采集器未启动，请检查 4319 端口'));
        require('./models/lan-share').start().catch(error => console.warn('[lan-share] 启动失败：', error.message || error));
        require('./models/channels/welink-cli-runner').startDesktopAutoLogin(); // 桌面版内网：开机借 WeLink PC 静默登录 welink-cli，过期自动续
        require('./models/shared-conversations').backfillFileRegistry().catch(error => console.warn('[shared-files] 补登记失败：', error.message || error));
        require('./models/wechat-chat-sync').start(); // 「我的微信」私有聊天库：开启后跟随本机微信明文库增量同步
        require('./models/agent-mcp').warmup().catch(error => console.warn('[agent] MCP 预连接失败：', error.message || error));
        // 闲置守夜（护屏）：PM2 常驻的 Mac / Windows 由主服务带起；桌面端由 electron-main 内置
        try { require('../desktop-pet/nightwatch/host').startNightwatchHost(); } catch (error) { console.warn('[nightwatch] 启动失败：', error.message || error); }
        console.log(`\n✅ Dragon Claw 已启动`);
        console.log(`   🌐 访问地址: http://localhost:${PORT}`);
        console.log(`   📦 UIVF12:   http://localhost:${PORT}/uivf12`);
        console.log(`   📊 SLA:      http://localhost:${PORT}/sla\n`);
        setTimeout(() => {
            remoteBackupSyncRepo.runStartupRemoteSync();
        }, 1200);
        setTimeout(() => {
            globalBackupRepo.startAutoBackupScheduler().catch(err => {
                console.error('[GLOBAL BACKUP] Failed to start scheduled backup:', err);
            });
        }, 1800);
        setTimeout(() => {
            configChangeMonitor.startConfigFingerprintMonitor();
        }, 2400);
        setTimeout(() => {
            alertAiAnalyzer.startAlertAiBackfill();
        }, 3200);
        setTimeout(() => {
            friendLinksService.start().catch(err => {
                console.error('[friend-links] 启动自动探测调度失败：', err);
            });
        }, 4000);
        setTimeout(() => {
            snapshotPublishService.startScheduler().catch(err => {
                console.error('[snapshot-publish] 启动定时推送失败：', err.message);
            });
        }, 4500);
        setTimeout(() => {
            // 频道对接：已启用 WeLink 助理的租户自动连接网关（SDK 未安装时只记录提示，不影响启动）
            const tenantsRepo = require('./models/tenants-repository');
            // 托管 Python 应用：恢复上次处于运行状态的应用
            // 托管应用与 DragonTAC 是超级管理员专属：只恢复默认团队（超级管理员空间）的运行状态
            require('./models/hosted-apps/runtime').recover(['default'])
                .catch(err => console.warn('[hosted-apps] 恢复运行失败：', err.message));
            runWithTenant('default', () => require('./models/dragon-tac/service').recover()).catch(() => console.warn('[DragonTAC] 中断任务恢复失败'));
            require('./models/channels/welink-bridge-service')
                .autoStartAll(async () => (await tenantsRepo.listManagedTenants()).filter(item => item.status === 'active').map(item => item.id))
                .catch(err => console.error('[WeLink] 自动连接失败：', err.message));
            // 微信助理（iLink bot）：已启用的租户自动开始长轮询
            require('./models/channels/weixin-bridge-service')
                .autoStartAll(async () => (await tenantsRepo.listManagedTenants()).filter(item => item.status === 'active').map(item => item.id))
                .catch(err => console.error('[Weixin] 自动连接失败：', err.message));
            // Telegram：已启用的租户自动开始收消息（每个 Bot 一条长轮询）
            require('./models/channels/telegram-bridge-service')
                .autoStartAll(async () => (await tenantsRepo.listManagedTenants()).filter(item => item.status === 'active').map(item => item.id))
                .catch(err => console.error('[Telegram] 自动连接失败：', err.message));
            // WhatsApp：已启用的租户自动恢复多设备连接（华为内网自动跳过）
            require('./models/channels/whatsapp-bridge-service')
                .autoStartAll(async () => (await tenantsRepo.listManagedTenants()).filter(item => item.status === 'active').map(item => item.id))
                .catch(err => console.error('[WhatsApp] 自动连接失败：', err.message));
            // 频道跟进任务：每分钟检查到期提醒，在原群/单聊 @ 相关人
            require('./models/channels/followup-scheduler')
                .start(async () => (await tenantsRepo.listManagedTenants()).filter(item => item.status === 'active').map(item => item.id));
            // 行政作战地图 · 每日到期提醒（Beta，默认关闭）：到点按团队设置经 welink-cli 或微信推送
            require('./models/admin-map-reminder')
                .start(async () => (await tenantsRepo.listManagedTenants()).filter(item => item.status === 'active').map(item => item.id));
            // 自动化运营：每分钟检查到期的运营计划，生成草稿或推送到运营群组
            require('./models/channels/ops-service')
                .start(async () => (await tenantsRepo.listManagedTenants()).filter(item => item.status === 'active').map(item => item.id));
            // Dragon Claw /schedule：每分钟检查到期的定时指令，以创建者身份执行并写回原对话
            require('./models/dragon-claw-schedules')
                .start(async () => (await tenantsRepo.listManagedTenants()).filter(item => item.status === 'active').map(item => item.id));
            // 频道心跳抽查与健康自愈看门狗：定时抽查每个频道的长连接与心跳状态，断线自动重连
            require('./models/channels/channel-watchdog')
                .start(async () => (await tenantsRepo.listManagedTenants()).filter(item => item.status === 'active').map(item => item.id));
            // 平台工具使用说明：每日后台自动低速更新缺失与过期的说明并同步落盘至 Git 预置库
            require('./models/platform-tool-guides').startAutoUpdateScheduler();
        }, 5000);
    });

    // Dragon 浏览器实时画面、托管 Python 应用的 WebSocket；其他路径没有 upgrade 处理方，直接关闭连接
    server.on('upgrade', (req, socket, head) => {
        if (require('./models/agent-browser-live').handleUpgrade(req, socket, head)) return;
        if (require('./models/device-gate').handleUpgrade(req, socket, head)) return;
        if (require('./models/device-hid').handleUpgrade(req, socket, head)) return;
        if (require('./models/device-vpn').handleUpgrade(req, socket, head)) return;
        if (!hostedAppsProxy.handleUpgrade(req, socket, head)) socket.destroy();
    });
    server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
            console.error(`\n❌ 启动失败：端口 ${PORT} 已被占用。`);
            console.error(`   解决方式：关闭占用该端口的程序，或使用其他端口启动：`);
            console.error(`   Windows PowerShell: $env:PORT=3031; npm start`);
            console.error(`   macOS/Linux: PORT=3031 npm start\n`);
        } else if (err.code === 'EACCES') {
            console.error(`\n❌ 启动失败：没有权限监听端口 ${PORT}。请换用 1024 以上端口，或检查系统权限。\n`);
        } else {
            console.error('\n❌ 启动失败：', err);
        }
        process.exit(1);
    });
}

startServer().catch(err => {
    console.error('\n❌ 启动失败：旧 JSON 自动迁移失败：', err);
    process.exit(1);
});
})().catch(err => {
    console.error('\n❌ 启动失败：SQLite 启动自检/修复失败：', err);
    process.exit(1);
});
