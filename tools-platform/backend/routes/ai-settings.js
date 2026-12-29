const express = require('express');
const router = express.Router();
const repo = require('../models/ai-settings-repository');
const aiProviderClient = require('../models/ai-provider-client');
const aiUsageRepo = require('../models/ai-usage-repository');
const nvidiaCatalog = require('../models/nvidia-catalog');
const { redactText, redactValue } = require('../models/ai-sensitive-data');

// 24s 上限（低于常见反向代理 / Cloudflare 30s 网关超时），确保超时时后端总能返回结构化 JSON 诊断而非代理层原始 504 页面
const TEST_TIMEOUT_MS = 24000;

// 「01 平台接入」只在公司内网可用：判断方式与首页 WeLink 内网识别一致（解析并连通 WeLink 内网域名）。
// 外网既不显示入口，也不允许新建 / 修改 / 测试指向 01 平台的模型配置。
const ZERO_ONE_HOST_RE = /(^|\.)models\.ascend\.huawei\.com$/i;
const welinkNetwork = () => require('../models/channels/welink-network');
function pointsToZeroOne(body = {}) {
    try {
        const raw = String(body.apiBaseUrl || '').trim();
        if (!raw) return false;
        return ZERO_ONE_HOST_RE.test(new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`).hostname);
    } catch (_) {
        return false;
    }
}
async function zeroOneGuard(req, res, next) {
    if (!pointsToZeroOne(req.body || {})) return next();
    const network = await welinkNetwork().checkIntranet().catch(() => ({ intranet: false }));
    if (network.intranet) return next();
    return res.status(403).json({ code: 'ZERO_ONE_INTRANET_ONLY', error: '01 平台仅限公司内网使用：当前网络不是公司内网，不能接入或测试 01 平台模型。' });
}

const IMAGE_TEST_MODEL_RE = /^(?:qwen-image|gpt-image|dall-e|imagen|flux)|nano-banana|-image(?:-|$)/i;

function isAscendMediaTest(settings = {}) {
    return aiProviderClient.isAscendAsyncMedia(settings);
}

function isImageConnectionTest(settings = {}) {
    if (isAscendMediaTest(settings)) return false;
    const provider = aiProviderClient.normalizeProvider(settings.provider);
    if (!['gemini', 'openai', 'openai-compatible'].includes(provider)) return false;
    return settings.category === 'image' || IMAGE_TEST_MODEL_RE.test(String(settings.model || ''));
}

function expectedEndpointForSettings(settings = {}) {
    const provider = aiProviderClient.normalizeProvider(settings.provider);
    const base = aiProviderClient.getBaseUrl(settings);
    if (isAscendMediaTest(settings)) return `${aiProviderClient.getAscendApiRoot(base)}/videos`;
    if (provider === 'anthropic') return `${base}/messages`;
    if (provider === 'gemini') return `${base}/models/${encodeURIComponent(settings.model || 'gemini-2.5-flash')}:generateContent`;
    if (isImageConnectionTest(settings)) return `${base}/images/generations`;
    return `${base}/chat/completions`;
}

// 经 Cloudflare 访问时，502/504 等网关类状态码的响应体会被换成它自己的错误页，诊断说明就丢了。
// 测试结果改用 424（依赖的上游失败）返回，真实状态码仍在 details.httpStatus 里。
function browserStatus(status) {
    return status === 502 || status === 504 || status >= 520 ? 424 : status;
}

function prettifyRawDetail(rawText = '', secrets = []) {
    const text = String(rawText || '').trim();
    if (!text) return '';
    if (/^\s*[\[{]/.test(text)) {
        try {
            const parsed = JSON.parse(text);
            const redacted = redactValue(parsed, { secrets });
            return redactText(JSON.stringify(redacted, null, 2), { secrets }).slice(0, 4000);
        } catch {
            // 非完整 JSON 时继续按纯文本脱敏输出
        }
    }
    return redactText(text, { secrets }).slice(0, 4000);
}

function buildConnectionHint({ httpStatus, upstreamStatus, causeCode, isTimeout, contentType, rawText, providerMessage, err, endpoint }) {
    const raw = `${rawText || ''} ${providerMessage || ''} ${err?.message || ''}`;
    if (isTimeout) {
        if (nvidiaCatalog.isNvidiaBaseUrl(endpoint)) {
            return 'NVIDIA 免费推理集群当前单模型排队超过 24 秒。建议点击「同步 NVIDIA 官方模型」刷新最新目录，或切换响应更快的轻量模型（如 qwen4-35b-a3b / nemotron-3.5-lightning-30b-a3b）重试。';
        }
        return '连接或等待模型首包响应超过 24 秒。请确认本机能否直连网关地址、是否需要内网 VPN/代理，或网关当前负载是否过高。';
    }
    if (/DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_|ERR_TLS_/i.test(String(causeCode || '') + ' ' + raw)) {
        return 'HTTPS/TLS 证书校验失败（常见于企业内网自签或内部 CA 证书）。如确认内网网关可信，可取消勾选上方的「校验 HTTPS 证书」后重试，或联系管理员安装根证书 / 配置 NODE_EXTRA_CA_CERTS。';
    }
    if (/ENOTFOUND|EAI_AGAIN/i.test(String(causeCode || '') + ' ' + raw)) {
        return '域名解析失败，当前环境无法解析网关主机名。请检查 API URL 拼写，以及是否已接入对应的内网/VPN 网络。';
    }
    if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|UND_ERR_/i.test(String(causeCode || '') + ' ' + raw)) {
        return 'TCP 网络连接被拒绝、重置或超时。请检查 API URL 协议/端口、防火墙以及代理环境变量设置。';
    }
    if (/<!doctype|<html/i.test(raw) || String(contentType || '').includes('text/html') || /不是合法 JSON/.test(raw)) {
        return '接口返回了 HTML 页面或非 JSON 内容（例如网关拦截/登录页或路径错配）。请确认供应商协议、API URL 是否填至 /v1 基地址，以及是否需要附加认证请求头。';
    }
    if (upstreamStatus === 401 || upstreamStatus === 403 || httpStatus === 401 || httpStatus === 403) {
        return '鉴权失败或无权访问当前模型。请核对 API Token 是否正确且未过期、是否有目标模型权限，也可按网关要求切换「认证方式」（bearer / x-api-key / api-key / x-goog-api-key / custom）。';
    }
    if (upstreamStatus === 404 || httpStatus === 404) {
        return '网关返回 404（路径或模型不存在）。请检查 API URL（OpenAI 兼容接口通常填到 /v1 即可，无需手动拼接 /chat/completions）与模型名称拼写。';
    }
    if (upstreamStatus === 429 || httpStatus === 429) {
        return '触发网关限流或免费/配额额度已用尽（429）。请稍后重试，或切换同一渠道下的其他可用模型。';
    }
    if (/reasoning|思考过程/.test(raw)) {
        return '已连通模型网关，但本次输出的全部 tokens 都用于思考过程而未生成正文。请在下方将「最大输出 Tokens」调高（如 1024 以上）后重试。';
    }
    if ((upstreamStatus && upstreamStatus >= 500) || httpStatus >= 500) {
        return '上游模型网关返回 5xx 错误（常见原因：模型名在该渠道不可用、网关不兼容某些参数如 stream/temperature、或上游服务内部异常）。可展开详情对照响应原文，或在「高级 / 自定义协议」中调整请求参数。';
    }
    if (upstreamStatus === 400 || upstreamStatus === 422 || httpStatus === 400 || httpStatus === 422) {
        return '请求参数不被网关或模型接受。请展开详情查看上游错误字段，必要时可在「高级 / 自定义协议」里用 null 屏蔽不兼容的默认字段。';
    }
    return '请展开下方失败详情检查请求地址、HTTP 状态与上游返回原文，以便进一步定位问题。';
}

function formatFailurePayload(err, settings = {}, { durationMs = 0, requestSummary = {}, secrets = [] } = {}) {
    const scrub = value => redactText(String(value ?? ''), { secrets });
    const scrubUrl = url => aiProviderClient.sanitizeEndpointUrl(url, secrets);
    const cause = err && err.cause && typeof err.cause === 'object' ? err.cause : null;
    const causeCode = String(err?.causeCode || cause?.code || '').trim();
    const causeMessage = scrub(err?.causeMessage || cause?.message || '');
    const isTimeout = err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
    const upstreamStatus = Number(err?.upstreamStatus || 0) || null;
    const localStatus = Number(err?.statusCode || err?.status || 0) || null;
    const effectiveStatus = upstreamStatus || localStatus;
    const httpStatus = isTimeout
        ? 504
        : (effectiveStatus && effectiveStatus >= 400 && effectiveStatus <= 599 ? effectiveStatus : 502);

    const providerMessage = scrub(err?.providerMessage || '');
    const errorCode = scrub(err?.providerCode || causeCode || (isTimeout ? 'REQUEST_TIMEOUT' : err?.code) || '');
    const fallbackEndpoint = settings && settings.provider ? expectedEndpointForSettings(settings) : '';
    const endpoint = scrubUrl(err?.endpoint || fallbackEndpoint);
    const rawDetail = prettifyRawDetail(
        err?.rawBody || [err?.message, causeCode ? `code: ${causeCode}` : '', causeMessage ? `cause: ${causeMessage}` : ''].filter(Boolean).join('\n'),
        secrets
    );
    const hint = buildConnectionHint({
        httpStatus,
        upstreamStatus,
        causeCode,
        isTimeout,
        contentType: err?.responseContentType,
        rawText: err?.rawBody,
        providerMessage,
        err,
        endpoint
    });

    let friendlyError = scrub(err?.message || '模型测试失败');
    if (isTimeout) {
        friendlyError = `连接模型超时（已等待 ${durationMs}ms）`;
    } else if (/^fetch failed$/i.test(String(err?.message || '').trim()) || causeCode) {
        const suffix = [causeCode, causeMessage].filter(Boolean).join(': ');
        friendlyError = suffix ? `网络请求失败（${suffix}）` : friendlyError;
    } else if (upstreamStatus && providerMessage && !friendlyError.includes(providerMessage)) {
        friendlyError = `上游返回 HTTP ${upstreamStatus}：${providerMessage}`;
    }

    return {
        httpStatus,
        body: {
            success: false,
            error: friendlyError,
            details: {
                provider: settings?.provider || '',
                model: settings?.model || '',
                endpoint,
                httpStatus,
                upstreamStatus,
                upstreamStatusText: String(err?.upstreamStatusText || ''),
                errorCode,
                ...(err?.gatewaySource ? { gatewaySource: scrub(err.gatewaySource) } : {}),
                ...(causeMessage ? { cause: causeMessage } : {}),
                durationMs,
                ...(err?.responseContentType ? { contentType: String(err.responseContentType) } : {}),
                ...(err?.responseHeaders && Object.keys(err.responseHeaders).length ? { responseHeaders: redactValue(err.responseHeaders, { secrets }) } : {}),
                request: requestSummary,
                hint,
                ...(rawDetail ? { rawDetail } : {}),
                timestamp: new Date().toISOString()
            }
        }
    };
}

router.get('/', async (req, res) => {
    res.json(await repo.getPublicSettings());
});

// 「01 平台接入」是否可用（只在公司内网）；单独一个接口，免得外网探测的几秒拖慢设置页
router.get('/quick-connect', async (req, res) => {
    const network = await welinkNetwork().checkIntranet({ refresh: req.query.refresh === '1' }).catch(() => ({ intranet: false }));
    res.json({ available: Boolean(network.intranet), intranet: Boolean(network.intranet), hint: network.intranet ? '' : '01 平台仅限公司内网使用' });
});

// 01 平台一键接入 / 重置：幂等原地更新并激活对话（qwen3.8-27b）、绘图（qwen-image-2.1）、视频（minimax-h3）三套配置，绝不重复产生冗余项
router.post('/quick-connect/apply', zeroOneGuard, async (req, res) => {
    try {
        const body = req.body || {};
        const targetUrl = String(body.apiBaseUrl || 'http://models.ascend.huawei.com').trim() || 'http://models.ascend.huawei.com';
        if (!pointsToZeroOne({ apiBaseUrl: targetUrl })) {
            return res.status(400).json({ error: '仅支持接入 01 平台地址（models.ascend.huawei.com）' });
        }
        res.json(await repo.upsertZeroOneQuickProfiles({
            apiBaseUrl: targetUrl,
            apiKey: body.apiKey,
            verifySsl: typeof body.verifySsl === 'boolean' ? body.verifySsl : true
        }));
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message || '保存 01 平台配置失败' });
    }
});

// ── NVIDIA 官方免费模型目录动态拉取、并发快速探测与一键同步 ───────────────────────
function resolveNvidiaBaseUrlOrThrow(rawUrl) {
    const candidate = String(rawUrl || '').trim() || nvidiaCatalog.NVIDIA_DEFAULT_BASE_URL;
    if (!nvidiaCatalog.isNvidiaBaseUrl(candidate)) {
        const err = new Error('仅支持 NVIDIA 官方接口地址（integrate.api.nvidia.com）');
        err.statusCode = 400;
        throw err;
    }
    return nvidiaCatalog.normalizeBaseUrl(candidate);
}

function isBuiltInSamplePublicProfile(profile) {
    if (!profile || profile.locked) return false;
    if ((profile.category || 'chat') !== 'chat') return false;
    if (profile.id !== 'default' && profile.id !== 'default-profile') return false;
    if (profile.apiKeySource === 'stored' || profile.hasToken) return false;
    if (String(profile.apiBaseUrl || '').trim()) return false;
    const models = Array.isArray(profile.models) && profile.models.length ? profile.models : [profile.model].filter(Boolean);
    if (models.length > 1) return false;
    const m = models[0] || '';
    return !m || m === 'gemini-2.5-flash' || m === 'gpt-4o-mini';
}

router.get('/nvidia/models', async (req, res) => {
    try {
        const store = await repo.getPublicSettings();
        const profiles = Array.isArray(store.profiles) ? store.profiles : [];
        const requestedProfileId = String(req.query.profileId || '').trim();
        const matched = requestedProfileId
            ? profiles.find(p => p.id === requestedProfileId)
            : profiles.find(p => !p.locked && (p.category || 'chat') === 'chat' && nvidiaCatalog.isNvidiaBaseUrl(p.apiBaseUrl));
        const baseUrl = resolveNvidiaBaseUrlOrThrow(
            req.query.apiBaseUrl || (matched && nvidiaCatalog.isNvidiaBaseUrl(matched.apiBaseUrl) ? matched.apiBaseUrl : '')
        );
        const catalog = await nvidiaCatalog.fetchOfficialCatalog({
            apiBaseUrl: baseUrl,
            refresh: req.query.refresh === '1' || req.query.refresh === 'true'
        });
        const currentModels = matched && nvidiaCatalog.isNvidiaBaseUrl(matched.apiBaseUrl)
            ? (Array.isArray(matched.models) && matched.models.length ? matched.models : [matched.model].filter(Boolean))
            : [];
        const diff = matched && nvidiaCatalog.isNvidiaBaseUrl(matched.apiBaseUrl)
            ? nvidiaCatalog.diffProfileModels(currentModels, catalog.allIds, catalog.recommendedModels, catalog.chatModels)
            : null;
        res.json({
            baseUrl: catalog.baseUrl,
            fetchedAt: catalog.fetchedAt,
            cached: catalog.cached,
            durationMs: catalog.durationMs,
            allCount: catalog.allCount,
            chatModels: catalog.chatModels,
            recommendedModels: catalog.recommendedModels,
            profileId: matched?.id || '',
            profileModels: currentModels,
            diff
        });
    } catch (err) {
        res.status(browserStatus(err.statusCode || 502)).json({ error: err.message || '拉取 NVIDIA 官方模型目录失败' });
    }
});

router.post('/nvidia/test', async (req, res) => {
    const body = req.body || {};
    let apiKey = String(body.apiKey || '').trim();
    try {
        const store = await repo.getPublicSettings();
        const profiles = Array.isArray(store.profiles) ? store.profiles : [];
        const requestedProfileId = String(body.profileId || '').trim();
        const matched = requestedProfileId
            ? profiles.find(p => p.id === requestedProfileId)
            : profiles.find(p => !p.locked && (p.category || 'chat') === 'chat' && nvidiaCatalog.isNvidiaBaseUrl(p.apiBaseUrl));
        const baseUrl = resolveNvidiaBaseUrlOrThrow(
            body.apiBaseUrl || (matched && nvidiaCatalog.isNvidiaBaseUrl(matched.apiBaseUrl) ? matched.apiBaseUrl : '')
        );
        if (!apiKey && matched && nvidiaCatalog.isNvidiaBaseUrl(matched.apiBaseUrl)) {
            const runtime = await repo.buildRuntimeSettings({ profileId: matched.id }).catch(() => null);
            apiKey = String(runtime?.apiKey || '').trim();
        }
        if (!apiKey || !repo.isLikelyValidApiKey(apiKey)) {
            return res.status(400).json({
                success: false,
                error: !apiKey ? '请先粘贴 NVIDIA API Key（nvapi- 开头）。' : 'NVIDIA API Key 格式疑似无效（长度不足 12 位）。',
                hint: '前往 build.nvidia.com/settings/api-keys 生成 nvapi- 开头的 API Key 后粘贴到上方。'
            });
        }
        const preferredModels = Array.isArray(body.preferredModels)
            ? body.preferredModels
            : (matched && nvidiaCatalog.isNvidiaBaseUrl(matched.apiBaseUrl) ? matched.models : []);
        const result = await nvidiaCatalog.probeNvidiaConnection({
            apiKey,
            apiBaseUrl: baseUrl,
            preferredModels,
            verifySsl: body.verifySsl !== false,
            refresh: body.refresh !== false
        });
        const scrub = v => redactText(String(v ?? ''), { secrets: [apiKey] });
        if (result.error) result.error = scrub(result.error);
        if (Array.isArray(result.probeResults)) {
            result.probeResults = result.probeResults.map(item => ({
                ...item,
                ...(item.error ? { error: scrub(item.error) } : {})
            }));
        }
        return res.status(result.success ? 200 : browserStatus(result.httpStatus || 502)).json(result);
    } catch (err) {
        const msg = redactText(String(err.message || 'NVIDIA 连通性探测失败'), { secrets: apiKey ? [apiKey] : [] });
        res.status(browserStatus(err.statusCode || 502)).json({ success: false, error: msg });
    }
});

router.post('/nvidia/sync', async (req, res) => {
    try {
        const body = req.body || {};
        const store = await repo.getPublicSettings();
        const profiles = Array.isArray(store.profiles) ? store.profiles : [];
        const requestedProfileId = String(body.profileId || '').trim();
        const trimmedKey = String(body.apiKey || '').trim();

        let target = null;
        if (requestedProfileId) {
            target = profiles.find(p => p.id === requestedProfileId) || null;
            if (!target) {
                return res.status(404).json({ error: 'AI 配置不存在或已被删除' });
            }
            if (target.locked) {
                return res.status(403).json({ code: 'AI_PROFILE_SHARED', error: '公共模型由超级管理员统一维护，不能在团队里修改；可以新增自己的模型配置' });
            }
            if (!nvidiaCatalog.isNvidiaBaseUrl(target.apiBaseUrl) && !nvidiaCatalog.isNvidiaBaseUrl(body.apiBaseUrl)) {
                return res.status(400).json({ error: '当前配置不是 NVIDIA 渠道，仅支持对 NVIDIA 官方接口执行动态同步' });
            }
        } else {
            const ownChat = profiles.filter(p => !p.locked && (p.category || 'chat') === 'chat');
            target = ownChat.find(p => nvidiaCatalog.isNvidiaBaseUrl(p.apiBaseUrl))
                || (ownChat.length === 1 && isBuiltInSamplePublicProfile(ownChat[0]) ? ownChat[0] : null);
        }

        const baseUrl = resolveNvidiaBaseUrlOrThrow(
            body.apiBaseUrl || (target && nvidiaCatalog.isNvidiaBaseUrl(target.apiBaseUrl) ? target.apiBaseUrl : '')
        );

        const targetHasStoredNvidiaKey = Boolean(target && nvidiaCatalog.isNvidiaBaseUrl(target.apiBaseUrl) && target.hasToken);
        if (trimmedKey && !repo.isLikelyValidApiKey(trimmedKey)) {
            return res.status(400).json({ error: 'NVIDIA API Key 格式疑似无效（长度不足 12 位）' });
        }
        if (!trimmedKey && !targetHasStoredNvidiaKey) {
            return res.status(400).json({ error: '请先输入有效的 NVIDIA API Key（nvapi- 开头）' });
        }

        const catalog = await nvidiaCatalog.fetchOfficialCatalog({
            apiKey: trimmedKey,
            apiBaseUrl: baseUrl,
            refresh: true
        });
        const syncMode = body.mode === 'all' ? 'all' : 'recommended';
        const currentModels = target && nvidiaCatalog.isNvidiaBaseUrl(target.apiBaseUrl)
            ? (Array.isArray(target.models) && target.models.length ? target.models : [target.model].filter(Boolean))
            : [];
        const merged = nvidiaCatalog.mergeSyncedModels(currentModels, catalog.chatModels, catalog.recommendedModels, {
            mode: syncMode,
            preferredDefault: String(body.preferredDefault || '').trim()
        });
        const currentSet = new Set(currentModels);
        const mergedSet = new Set(merged.models);
        const added = merged.models.filter(m => !currentSet.has(m));
        const removed = currentModels.filter(m => !mergedSet.has(m));

        let updatedStore;
        if (target) {
            const shouldDefaultName = body.fromQuickCard === true
                && (!target.name || target.name === '默认配置' || /^NVIDIA\s*免费/i.test(target.name) || /^Gemini\s*·/i.test(target.name));
            const nextName = String(body.name || '').trim() || (shouldDefaultName ? 'NVIDIA 免费模型' : target.name);
            updatedStore = await repo.saveSettings({
                profileId: target.id,
                name: nextName,
                category: 'chat',
                provider: 'openai-compatible',
                authMode: 'bearer',
                verifySsl: typeof body.verifySsl === 'boolean' ? body.verifySsl : (target.verifySsl !== false),
                apiBaseUrl: baseUrl,
                model: merged.model,
                models: merged.models,
                ...(trimmedKey ? { apiKey: trimmedKey } : {})
            });
            if (body.activate === true) {
                updatedStore = await repo.activateProfile(target.id);
            }
        } else {
            updatedStore = await repo.createProfile({
                name: String(body.name || '').trim() || 'NVIDIA 免费模型',
                category: 'chat',
                provider: 'openai-compatible',
                authMode: 'bearer',
                verifySsl: body.verifySsl !== false,
                apiBaseUrl: baseUrl,
                model: merged.model,
                models: merged.models,
                apiKey: trimmedKey,
                activate: body.activate !== false
            });
        }

        res.json({
            ...updatedStore,
            synced: {
                mode: syncMode,
                officialCount: catalog.allCount,
                chatModelCount: catalog.chatModels.length,
                model: merged.model,
                models: merged.models,
                added,
                removed,
                fetchedAt: catalog.fetchedAt
            }
        });
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message || '同步 NVIDIA 官方模型失败' });
    }
});

router.get('/usage', async (req, res) => {
    try {
        res.json(await aiUsageRepo.getUsageStats({ dimension: req.query.dimension }));
    } catch (err) {
        res.status(500).json({ error: err.message || '读取 AI 用量失败' });
    }
});

router.delete('/usage', async (req, res) => {
    try {
        const { key, provider, model, profileId, clearAll } = req.query || {};
        const result = await aiUsageRepo.clearUsageStats({
            key,
            provider,
            model,
            profileId,
            clearAll: clearAll === 'true' || clearAll === true || key === 'all'
        });
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ error: err.message || '清空用量统计失败' });
    }
});

router.post('/usage/clear', async (req, res) => {
    try {
        const { key, provider, model, profileId, clearAll } = req.body || {};
        const result = await aiUsageRepo.clearUsageStats({
            key,
            provider,
            model,
            profileId,
            clearAll: clearAll === 'true' || clearAll === true || key === 'all'
        });
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ error: err.message || '清空用量统计失败' });
    }
});

router.put('/', zeroOneGuard, async (req, res) => {
    try {
        res.json(await repo.saveSettings(req.body || {}));
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message || '保存 AI 助手设置失败' });
    }
});

// Retired setting: old clients receive an explicit response instead of silently saving aliases.
router.put('/model-aliases', (_req, res) => {
    res.status(410).json({ code: 'MODEL_ALIASES_REMOVED', error: '已取消模型名称映射，对话直接显示真实模型名称' });
});

router.post('/profiles', zeroOneGuard, async (req, res) => {
    try {
        res.status(201).json(await repo.createProfile(req.body || {}));
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message || '创建 AI 配置失败' });
    }
});

router.put('/profiles/:profileId', zeroOneGuard, async (req, res) => {
    try {
        res.json(await repo.saveSettings({ ...(req.body || {}), profileId: req.params.profileId }));
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message || '保存 AI 配置失败' });
    }
});

router.post('/profiles/:profileId/activate', async (req, res) => {
    try {
        res.json(await repo.activateProfile(req.params.profileId));
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message || '激活 AI 配置失败' });
    }
});

router.delete('/profiles/:profileId', async (req, res) => {
    try {
        res.json(await repo.deleteProfile(req.params.profileId));
    } catch (err) {
        res.status(err.statusCode || 500).json({ error: err.message || '删除 AI 配置失败' });
    }
});

async function runConnectionTest(req, res, { profileId = null } = {}) {
    const startedAt = Date.now();
    let settings = null;
    let requestSummary = {};
    try {
        const input = profileId ? { ...(req.body || {}), profileId } : (req.body || {});
        settings = await repo.buildRuntimeSettings(input);
        if (settings.authMode === 'custom' && !settings.customAuthHeader) {
            return res.status(400).json({
                success: false,
                error: '选择 custom 认证方式时，请填写自定义认证头名称（如 X-API-Key）。',
                details: {
                    provider: settings.provider,
                    model: settings.model,
                    endpoint: expectedEndpointForSettings(settings),
                    httpStatus: 400,
                    upstreamStatus: null,
                    errorCode: 'CUSTOM_AUTH_HEADER_MISSING',
                    durationMs: Date.now() - startedAt,
                    hint: '请在「自定义认证头名称」中填入网关要求的 HTTP 请求头名称（例如 X-API-Key），或改用 bearer / x-api-key 等预设方式。',
                    timestamp: new Date().toISOString()
                }
            });
        }
        if (settings.authMode !== 'none' && (!settings.hasApiKey || !settings.keyLooksValid)) {
            const missing = !settings.hasApiKey;
            return res.status(400).json({
                success: false,
                error: missing ? 'API Token 未配置或为空。' : 'API Token 格式疑似无效（长度不足 12 位或格式异常）。',
                details: {
                    provider: settings.provider,
                    model: settings.model,
                    endpoint: expectedEndpointForSettings(settings),
                    httpStatus: 400,
                    upstreamStatus: null,
                    errorCode: missing ? 'API_KEY_MISSING' : 'API_KEY_INVALID',
                    durationMs: Date.now() - startedAt,
                    hint: missing
                        ? '请填写当前供应商对应的 API Token；若网关无需认证，可将「认证方式」切换为 none。'
                        : '请核对 API Token 是否复制完整，避免包含多余空格、换行或占位文本。',
                    timestamp: new Date().toISOString()
                }
            });
        }
        const testMaxTokens = Math.min(Math.max(Math.round(Number(settings.maxOutputTokens || 512)), 512), 2048);
        const testTemperature = Number.isFinite(Number(settings.temperature)) ? Number(settings.temperature) : undefined;
        requestSummary = {
            protocol: settings.provider,
            authMode: settings.authMode,
            ...(settings.customAuthHeader ? { customAuthHeader: settings.customAuthHeader } : {}),
            verifySsl: settings.verifySsl === true,
            model: settings.model,
            stream: (settings.provider === 'openai' || settings.provider === 'openai-compatible') ? false : undefined,
            maxOutputTokens: testMaxTokens,
            temperature: testTemperature ?? null,
            hasCustomHeaders: Boolean(settings.headers && Object.keys(settings.headers).length),
            hasExtraBody: Boolean(settings.extraBody && Object.keys(settings.extraBody).length)
        };
        const controller = new AbortController();
        const trial = req.body?.testGeneration === true && ['image', 'video'].includes(settings.category);
        const timeoutMs = trial ? (settings.category === 'video' ? 300000 : 180000) : TEST_TIMEOUT_MS;
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let result;
        const ascendMediaTest = !trial && isAscendMediaTest(settings);
        const imageTest = trial ? settings.category === 'image' : isImageConnectionTest(settings);
        const videoTest = trial && settings.category === 'video';
        // Gemini 视频模型不支持 generateContent，普通「测试连接」只查模型信息，不生成（避免扣费）
        const geminiVideoProbe = !trial && settings.category === 'video' && aiProviderClient.normalizeProvider(settings.provider) === 'gemini';
        try {
            const client = aiProviderClient.createClient(settings);
            if (ascendMediaTest) {
                result = await client.probeAscendMedia({ signal: controller.signal });
            } else if (geminiVideoProbe) {
                result = await client.probeGeminiModel({ signal: controller.signal });
            } else if (videoTest) {
                result = await client.generateVideo({ prompt: 'A blue circle moving across a white background', signal: controller.signal });
            } else if (imageTest) {
                result = await client.generateImage({
                    prompt: 'A clean minimal geometric blue circle on white background',
                    aspectRatio: '1:1',
                    signal: controller.signal
                });
            } else {
                result = await client.generateText({
                    systemInstruction: '你是模型连通性测试助手。请只回复 OK，不要输出多余内容。',
                    prompt: '请回复：OK',
                    maxOutputTokens: testMaxTokens,
                    temperature: testTemperature,
                    signal: controller.signal
                });
            }
        } finally {
            clearTimeout(timer);
        }
        let replyText = String(result?.text || '').trim();
        if (imageTest) replyText = result?.images?.length ? `已生成 ${result.images.length} 张测试图片` : '';
        if (videoTest) replyText = result?.videos?.length ? `已生成 ${result.videos.length} 个测试视频` : '';
        if (!replyText) {
            const err = new Error(result?.reasoningOnly
                ? '模型已连通但本次输出仅包含思考过程（reasoning），未返回最终正文。'
                : '模型接口已响应（HTTP 200），但返回正文为空。');
            err.upstreamStatus = 200;
            err.statusCode = 502;
            err.endpoint = result?.endpoint || expectedEndpointForSettings(settings);
            err.providerCode = result?.reasoningOnly ? 'AI_REASONING_ONLY' : 'AI_EMPTY_RESPONSE';
            err.rawBody = JSON.stringify({
                finishReason: result?.finishReason || '',
                reasoningOnly: Boolean(result?.reasoningOnly),
                usage: result?.usage || {},
                raw: result?.raw || null
            }, null, 2);
            throw err;
        }
        res.json({
            success: true,
            ...(ascendMediaTest || geminiVideoProbe ? { probeOnly: true } : {}),
            provider: settings.provider,
            authMode: settings.authMode,
            customAuthHeader: settings.customAuthHeader || '',
            verifySsl: settings.verifySsl === true,
            anthropicAuthType: settings.anthropicAuthType,
            apiBaseUrl: settings.apiBaseUrl,
            model: settings.model,
            endpoint: result.endpoint || expectedEndpointForSettings(settings),
            durationMs: Date.now() - startedAt,
            finishReason: result.finishReason || '',
            reply: replyText.slice(0, 300),
            usage: result.usage || {}
        });
    } catch (err) {
        const repoSecrets = await repo.getRedactionSecrets().catch(() => []);
        const extraHeaderSecrets = settings?.headers && typeof settings.headers === 'object'
            ? Object.values(settings.headers).filter(v => typeof v === 'string' && v.trim().length >= 4)
            : [];
        const secrets = [...new Set([...repoSecrets, settings?.apiKey, ...extraHeaderSecrets].filter(Boolean))];
        const payload = formatFailurePayload(err, settings || {}, {
            durationMs: Date.now() - startedAt,
            requestSummary,
            secrets
        });
        console.warn(`[AI] Connection test failed (${payload.httpStatus}${payload.body.details.upstreamStatus ? `/${payload.body.details.upstreamStatus}` : ''}) model=${settings?.model || '-'} endpoint=${payload.body.details.endpoint || '-'}: ${payload.body.error}`);
        res.status(browserStatus(payload.httpStatus)).json(payload.body);
    }
}

router.post('/test', zeroOneGuard, (req, res) => runConnectionTest(req, res));

router.post('/profiles/:profileId/test', zeroOneGuard, (req, res) => runConnectionTest(req, res, { profileId: req.params.profileId }));

module.exports = router;
