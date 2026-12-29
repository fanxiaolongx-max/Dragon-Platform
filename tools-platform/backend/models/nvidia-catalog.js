// NVIDIA Build (integrate.api.nvidia.com/v1) 官方免费模型目录动态拉取、智能筛选与并发连通性探测。
// 自动跟进 NVIDIA 官方新增/下线模型，避免写死模型名导致过时或单模型排队引发 504 超时。
const aiProviderClient = require('./ai-provider-client');

const NVIDIA_DEFAULT_BASE_URL = 'https://integrate.api.nvidia.com/v1';
const NVIDIA_HOST_RE = /(^|\.)integrate\.api\.nvidia\.com$/i;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CATALOG_TIMEOUT_MS = 10000;
const PROBE_MODEL_TIMEOUT_MS = 11000;

const FALLBACK_RECOMMENDED_MODELS = [
    'z-ai/glm-5.3-flash',
    'moonshotai/kimi-k3.1-pro',
    'minimaxai/minimax-m3.1-flash',
    'qwen/qwen4-35b-a3b',
    'stepfun-ai/step-5-preview',
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3-ultra-550b-a55b'
];

// 排除非对话模型（向量嵌入、安全审核、PII 检测、视频检测、纯翻译、路由判定、语音、图像生成等）
const NON_CHAT_MODEL_RE = /(?:embed|retriever|nvclip|rerank|bge-|e5-|nemoguard|safety-guard|shield|guardrail|gliner|pii|video-detector|synthetic-video|decider|decision|calibration|riva-translate|whisper|parakeet|canary|fastpitch|hifigan|magpie|tts|asr|speech|diffusion|flux|sdxl|cosmos-predict|cosmos-transfer|deplot|neva|paligemma|grounding|reward|ocr|parse)/i;

// 主力中文/通用/推理对话家族优先级（同家族内按版本号降序）
const FAMILY_RULES = [
    { key: 'glm', re: /(?:^|\/)glm[-_.\d]/i, rank: 10 },
    { key: 'kimi', re: /(?:^|\/)kimi[-_.\d]/i, rank: 15 },
    { key: 'minimax', re: /(?:^|\/)minimax[-_.\d]/i, rank: 20 },
    { key: 'qwen', re: /(?:^|\/)qwen[-_.\d]/i, rank: 25 },
    { key: 'deepseek', re: /(?:^|\/)deepseek[-_.\d]/i, rank: 28 },
    { key: 'step', re: /(?:^|\/)step[-_.\d]/i, rank: 32 },
    { key: 'nemotron-super', re: /nemotron.*(?:super|ultra)/i, rank: 36 },
    { key: 'nemotron-fast', re: /nemotron.*(?:lightning|bolt|nano|flash)/i, rank: 40 },
    { key: 'llama', re: /(?:^|\/)llama[-_.\d]/i, rank: 45 },
    { key: 'gemma', re: /(?:^|\/)gemma[-_.\d]/i, rank: 55 },
    { key: 'mistral', re: /(?:^|\/)(?:mistral|mixtral|codestral|devstral)/i, rank: 58 },
    { key: 'inkling', re: /inkling/i, rank: 65 },
    { key: 'laguna', re: /laguna/i, rank: 70 },
    { key: 'code', re: /starcoder|codellama/i, rank: 75 },
    { key: 'cosmos', re: /cosmos-reason/i, rank: 80 }
];

let catalogCache = null; // { key, fetchedAt, data }

function isNvidiaBaseUrl(rawUrl) {
    try {
        const raw = String(rawUrl || '').trim();
        if (!raw) return false;
        const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
        return NVIDIA_HOST_RE.test(parsed.hostname);
    } catch {
        return false;
    }
}

function normalizeBaseUrl(rawUrl) {
    const clean = String(rawUrl || NVIDIA_DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
    if (!clean) return NVIDIA_DEFAULT_BASE_URL;
    return /\/v\d+$/i.test(clean) ? clean : `${clean}/v1`;
}

function isOfficialChatModel(id) {
    const value = String(id || '').trim();
    if (!value || value.length > 160) return false;
    return !NON_CHAT_MODEL_RE.test(value);
}

function extractVersionScore(id) {
    const tail = String(id || '').split('/').pop() || '';
    const match = tail.match(/(\d+(?:\.\d+)?)/);
    return match ? Number.parseFloat(match[1]) || 0 : 0;
}

function extractParamBillions(id) {
    const tail = String(id || '').split('/').pop() || '';
    const match = tail.match(/(?:^|[-_a-z])(\d+(?:\.\d+)?)b(?=$|[-_.])/i);
    return match ? Number.parseFloat(match[1]) || 0 : 0;
}

function familyOf(id) {
    const matched = FAMILY_RULES.find(rule => rule.re.test(id));
    return matched || { key: 'other', rank: 90 };
}

function rankChatModels(ids) {
    return [...new Set((ids || []).map(v => String(v || '').trim()).filter(Boolean))].sort((a, b) => {
        const fa = familyOf(a);
        const fb = familyOf(b);
        if (fa.rank !== fb.rank) return fa.rank - fb.rank;
        const va = extractVersionScore(a);
        const vb = extractVersionScore(b);
        if (va !== vb) return vb - va;
        const pa = extractParamBillions(a);
        const pb = extractParamBillions(b);
        if (pa !== pb) return pb - pa;
        return a.localeCompare(b);
    });
}

function pickRecommendedModels(rankedChatModels, limit = 8) {
    const list = Array.isArray(rankedChatModels) ? rankedChatModels : [];
    const chosen = [];
    const seenFamily = new Set();
    // 第一轮：每个主力家族挑最新版本 1 个，兼顾多样性与高可用
    for (const id of list) {
        if (chosen.length >= limit) break;
        const fam = familyOf(id);
        if (fam.rank <= 50 && !seenFamily.has(fam.key)) {
            seenFamily.add(fam.key);
            chosen.push(id);
        }
    }
    // 第二轮：未满则按优先级补齐（如同时纳入 nemotron-super 与 nemotron-ultra）
    for (const id of list) {
        if (chosen.length >= limit) break;
        if (!chosen.includes(id)) chosen.push(id);
    }
    return chosen;
}

function diffProfileModels(currentModels, officialAllIds, recommendedIds, officialChatIds = null) {
    const current = [...new Set((currentModels || []).map(v => String(v || '').trim()).filter(Boolean))];
    const officialSet = new Set(officialAllIds || []);
    const currentSet = new Set(current);
    const removed = current.filter(id => officialSet.size > 0 && !officialSet.has(id));
    const kept = current.filter(id => officialSet.size === 0 || officialSet.has(id));
    const added = (recommendedIds || []).filter(id => !currentSet.has(id));
    const chatList = Array.isArray(officialChatIds) ? officialChatIds : (recommendedIds || []);
    const addedAll = chatList.filter(id => !currentSet.has(id));
    return {
        kept,
        removed,
        added,
        addedAll,
        hasChanges: removed.length > 0 || added.length > 0
    };
}

function mergeSyncedModels(currentModels, officialChatIds, recommendedIds, { mode = 'recommended', preferredDefault = '' } = {}) {
    const officialChatSet = new Set(officialChatIds || []);
    const targetList = mode === 'all' ? (officialChatIds || []) : (recommendedIds || []);
    const cleanedCurrent = (currentModels || []).map(v => String(v || '').trim()).filter(Boolean);
    const kept = cleanedCurrent.filter(id => officialChatSet.has(id));
    const merged = [...new Set([...targetList, ...kept])];
    const finalModels = merged.length ? merged : [...FALLBACK_RECOMMENDED_MODELS];
    const currentPrimary = cleanedCurrent[0] || '';
    const primary = (preferredDefault && finalModels.includes(preferredDefault))
        ? preferredDefault
        : (currentPrimary && finalModels.includes(currentPrimary) ? currentPrimary : finalModels[0]);
    const ordered = [primary, ...finalModels.filter(m => m !== primary)];
    return { model: primary, models: ordered };
}

async function fetchOfficialCatalog({
    apiKey = '',
    apiBaseUrl = NVIDIA_DEFAULT_BASE_URL,
    refresh = false,
    fetchImpl = globalThis.fetch
} = {}) {
    const baseUrl = normalizeBaseUrl(apiBaseUrl);
    const cacheKey = baseUrl;
    if (!refresh && catalogCache && catalogCache.key === cacheKey && Date.now() - catalogCache.fetchedAt < CACHE_TTL_MS) {
        return { ...catalogCache.data, cached: true };
    }
    const startedAt = Date.now();
    // /v1/models 在 NVIDIA 官方公开可查；先不带 Key 请求（防止过期 Key 阻断目录拉取），仅当返回 401/403 且调用方提供了 Key 时再带 Key 重试。
    const doFetch = withKey => {
        const headers = { Accept: 'application/json' };
        if (withKey && String(apiKey || '').trim()) {
            headers.Authorization = `Bearer ${String(apiKey).trim()}`;
        }
        return fetchImpl(`${baseUrl}/models`, {
            method: 'GET',
            headers,
            signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS)
        });
    };
    let res = await doFetch(false);
    if ((res.status === 401 || res.status === 403) && String(apiKey || '').trim()) {
        res = await doFetch(true);
    }
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`拉取 NVIDIA 官方模型目录失败（HTTP ${res.status}）${text ? `：${text.slice(0, 160)}` : ''}`);
        err.statusCode = res.status === 401 || res.status === 403 ? res.status : 502;
        throw err;
    }
    const json = await res.json();
    const rawItems = Array.isArray(json?.data) ? json.data : [];
    const allIds = [...new Set(rawItems.map(item => String(item?.id || '').trim()).filter(Boolean))].sort();
    const chatModels = rankChatModels(allIds.filter(isOfficialChatModel));
    const recommendedModels = pickRecommendedModels(chatModels, 8);
    const data = {
        baseUrl,
        fetchedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        allCount: allIds.length,
        allIds,
        chatModels,
        recommendedModels
    };
    catalogCache = { key: cacheKey, fetchedAt: Date.now(), data };
    return { ...data, cached: false };
}

// 挑选响应最快且跨不同模型家族的候选并发探测：避开单模型/单厂商集群排队卡满 30s 导致网关 504，同时立刻识别无效 Key（401/403）
function pickProbeCandidates(catalog, preferredModels = []) {
    const officialChat = Array.isArray(catalog?.chatModels) ? catalog.chatModels : [];
    const officialSet = new Set(officialChat);
    const fastPool = officialChat.filter(id => /(?:bolt|lightning|flash|4b|12b|mini|35b|30b)/i.test(id));
    const orderedPool = [
        ...(preferredModels || []).filter(id => !officialSet.size || officialSet.has(id)),
        ...fastPool,
        ...(catalog?.recommendedModels || []),
        ...officialChat
    ];
    const chosen = [];
    const seenFamily = new Set();
    for (const id of orderedPool) {
        if (!id || chosen.includes(id)) continue;
        const fam = familyOf(id).key;
        if (!seenFamily.has(fam)) {
            seenFamily.add(fam);
            chosen.push(id);
            if (chosen.length >= 4) break;
        }
    }
    for (const id of orderedPool) {
        if (chosen.length >= 4) break;
        if (id && !chosen.includes(id)) chosen.push(id);
    }
    return chosen;
}

async function probeSingleModel({ apiBaseUrl, apiKey, model, verifySsl = true, timeoutMs = PROBE_MODEL_TIMEOUT_MS, externalController = null, createClient = aiProviderClient.createClient }) {
    const startedAt = Date.now();
    const controller = externalController || new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const client = createClient({
            provider: 'openai-compatible',
            authMode: 'bearer',
            verifySsl: verifySsl !== false,
            apiBaseUrl,
            apiKey,
            model,
            maxOutputTokens: 64
        });
        const result = await client.generateText({
            systemInstruction: 'Reply OK only.',
            prompt: 'Reply: OK',
            maxOutputTokens: 64,
            signal: controller.signal
        });
        const text = String(result?.text || '').trim();
        if (!text && !result?.reasoningOnly) {
            return { model, ok: false, status: 502, durationMs: Date.now() - startedAt, error: '返回正文为空' };
        }
        return {
            model,
            ok: true,
            status: 200,
            durationMs: Date.now() - startedAt,
            reply: (text || '(reasoning)').slice(0, 80)
        };
    } catch (err) {
        const isTimeout = err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
        const status = isTimeout ? 504 : (Number(err?.upstreamStatus || err?.statusCode || err?.status || 0) || 502);
        return {
            model,
            ok: false,
            status,
            isTimeout,
            durationMs: Date.now() - startedAt,
            error: isTimeout ? `等待超过 ${Math.round(timeoutMs / 1000)} 秒超时` : String(err?.providerMessage || err?.message || '请求失败').slice(0, 180)
        };
    } finally {
        clearTimeout(timer);
    }
}

async function probeNvidiaConnection({
    apiKey,
    apiBaseUrl = NVIDIA_DEFAULT_BASE_URL,
    preferredModels = [],
    verifySsl = true,
    refresh = true,
    timeoutMs = PROBE_MODEL_TIMEOUT_MS,
    fetchImpl = globalThis.fetch,
    createClient = aiProviderClient.createClient
} = {}) {
    const startedAt = Date.now();
    const baseUrl = normalizeBaseUrl(apiBaseUrl);
    const catalog = await fetchOfficialCatalog({ apiKey, apiBaseUrl: baseUrl, refresh, fetchImpl });
    const candidates = pickProbeCandidates(catalog, preferredModels);
    if (!candidates.length) {
        const err = new Error('NVIDIA 官方目录当前未返回可用的对话模型');
        err.statusCode = 502;
        throw err;
    }

    // 并发探测候选模型：任一模型 200 OK 即立刻判定 Key 可用并中止其余并发探测（节省免费额度 RPM）；401/403 同理立刻结束
    const results = new Array(candidates.length);
    const controllers = candidates.map(() => new AbortController());
    let winner = null;
    await new Promise(resolve => {
        let settledCount = 0;
        let resolved = false;
        const done = () => {
            if (resolved) return;
            resolved = true;
            controllers.forEach(ctrl => {
                try { if (!ctrl.signal.aborted) ctrl.abort(); } catch { }
            });
            resolve();
        };
        candidates.forEach((model, idx) => {
            probeSingleModel({ apiBaseUrl: baseUrl, apiKey, model, verifySsl, timeoutMs, externalController: controllers[idx], createClient })
                .then(res => {
                    results[idx] = res;
                    if (res.ok && !winner) {
                        winner = res;
                        done();
                        return;
                    }
                    // 401/403 是 Key 本身无效，立刻结束无需等其他模型超时
                    if ((res.status === 401 || res.status === 403) && !winner) {
                        done();
                        return;
                    }
                })
                .catch(err => {
                    results[idx] = { model, ok: false, status: 502, durationMs: Date.now() - startedAt, error: err.message };
                })
                .finally(() => {
                    settledCount += 1;
                    if (settledCount >= candidates.length) done();
                });
        });
    });

    const completed = results.filter(Boolean);
    if (winner) {
        const recommended = [winner.model, ...catalog.recommendedModels.filter(m => m !== winner.model)].slice(0, 8);
        return {
            success: true,
            durationMs: Date.now() - startedAt,
            workingModel: winner.model,
            reply: winner.reply,
            probeResults: completed,
            officialCount: catalog.allCount,
            chatModels: catalog.chatModels,
            recommendedModels: recommended,
            fetchedAt: catalog.fetchedAt
        };
    }

    const authFail = completed.find(r => r.status === 401 || r.status === 403);
    const rateFail = completed.find(r => r.status === 429);
    const timeoutCount = completed.filter(r => r.isTimeout || r.status === 504).length;

    let errorMessage = 'NVIDIA 免费通道当前全部候选模型均未响应';
    let hint = '请稍后重试，或点击「同步官方模型」切换其他响应更快的模型。';
    let httpStatus = 502;
    if (authFail) {
        httpStatus = authFail.status;
        errorMessage = `NVIDIA API Key 鉴权失败（HTTP ${authFail.status}）：${authFail.error}`;
        hint = '请确认粘贴的是 build.nvidia.com 生成且未过期的 nvapi- 开头 API Key。';
    } else if (rateFail) {
        httpStatus = 429;
        errorMessage = `触发 NVIDIA 免费通道限流（HTTP 429）：${rateFail.error}`;
        hint = 'NVIDIA 免费额度有每分钟调用频率限制，请等待几十秒后再试。';
    } else if (timeoutCount === completed.length) {
        httpStatus = 504;
        errorMessage = `并发探测 ${completed.length} 个 NVIDIA 官方模型均超过 ${Math.round(timeoutMs / 1000)} 秒未返回`;
        hint = 'NVIDIA 官方免费推理集群当前排队较慢或本机出网链路延迟过高，请稍后重试。';
    }

    return {
        success: false,
        httpStatus,
        error: errorMessage,
        hint,
        durationMs: Date.now() - startedAt,
        probeResults: completed,
        officialCount: catalog.allCount,
        chatModels: catalog.chatModels,
        recommendedModels: catalog.recommendedModels,
        fetchedAt: catalog.fetchedAt
    };
}

function clearCatalogCache() {
    catalogCache = null;
}

module.exports = {
    FALLBACK_RECOMMENDED_MODELS,
    NVIDIA_DEFAULT_BASE_URL,
    clearCatalogCache,
    diffProfileModels,
    fetchOfficialCatalog,
    isNvidiaBaseUrl,
    isOfficialChatModel,
    mergeSyncedModels,
    normalizeBaseUrl,
    pickProbeCandidates,
    pickRecommendedModels,
    probeNvidiaConnection,
    rankChatModels
};
