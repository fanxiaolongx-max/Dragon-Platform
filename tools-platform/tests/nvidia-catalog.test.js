const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-nvidia-catalog-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'report-data');

const nvidiaCatalog = require('../backend/models/nvidia-catalog');
const repo = require('../backend/models/ai-settings-repository');
const tenantPool = require('../backend/models/tenant-sqlite-pool');
const appDb = require('../backend/models/app-db');

const SAMPLE_OFFICIAL_IDS = [
    'z-ai/glm-5.3-flash',
    'z-ai/glm-4.5',
    'moonshotai/kimi-k3.1-pro',
    'minimaxai/minimax-m3.1-flash',
    'qwen/qwen4-35b-a3b',
    'stepfun-ai/step-5-preview',
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-bolt-e4b',
    'nvidia/nemotron-3-ultra-550b-a55b',
    'google/gemma-3-12b-it',
    'bigcode/starcoder2-15b',
    'nvidia/cosmos-reason2-8b',
    // 非对话模型（应被过滤）
    'nvidia/llama-nemotron-embed-1b-v2',
    'nvidia/nvclip',
    'nvidia/nemoguard-content-safety',
    'nvidia/gliner-pii',
    'nvidia/synthetic-video-detector',
    'nvidia/riva-translate-4b-instruct',
    'nvidia/llama-3.1-nemoguard-8b-topic-control'
];

test.after(async () => {
    await tenantPool.closeAll();
    await appDb.closeDatabase();
    fs.rmSync(sandbox, { recursive: true, force: true });
});

async function startTestApp(t) {
    const app = express();
    app.use(express.json());
    app.use('/api/ai-settings', require('../backend/routes/ai-settings'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

test('isNvidiaBaseUrl strictly accepts only integrate.api.nvidia.com hosts and rejects SSRF lookalikes', () => {
    assert.equal(nvidiaCatalog.isNvidiaBaseUrl('https://integrate.api.nvidia.com/v1'), true);
    assert.equal(nvidiaCatalog.isNvidiaBaseUrl('https://integrate.api.nvidia.com'), true);
    assert.equal(nvidiaCatalog.isNvidiaBaseUrl('integrate.api.nvidia.com/v1'), true);
    assert.equal(nvidiaCatalog.isNvidiaBaseUrl('https://integrate.api.nvidia.com.evil.test/v1'), false);
    assert.equal(nvidiaCatalog.isNvidiaBaseUrl('http://127.0.0.1:3030/v1'), false);
    assert.equal(nvidiaCatalog.isNvidiaBaseUrl('https://api.openai.com/v1'), false);
    assert.equal(nvidiaCatalog.isNvidiaBaseUrl(''), false);
});

test('isOfficialChatModel, rankChatModels, and pickRecommendedModels filter non-chat models and pick diverse latest families', () => {
    const chatModels = nvidiaCatalog.rankChatModels(SAMPLE_OFFICIAL_IDS.filter(nvidiaCatalog.isOfficialChatModel));
    assert.ok(chatModels.includes('qwen/qwen4-35b-a3b'));
    assert.ok(chatModels.includes('stepfun-ai/step-5-preview'));
    assert.ok(chatModels.includes('nvidia/nemotron-3.5-super-vl-120b-a12b'));
    assert.ok(chatModels.includes('nvidia/nemotron-3.5-lightning-30b-a3b'));
    assert.ok(chatModels.includes('nvidia/cosmos-reason2-8b'));
    // 排除所有非对话模型
    for (const nonChat of [
        'nvidia/llama-nemotron-embed-1b-v2',
        'nvidia/nvclip',
        'nvidia/nemoguard-content-safety',
        'nvidia/gliner-pii',
        'nvidia/synthetic-video-detector',
        'nvidia/riva-translate-4b-instruct'
    ]) {
        assert.equal(chatModels.includes(nonChat), false, `${nonChat} should be excluded`);
    }
    // 同家族内新版本排前面
    assert.ok(chatModels.indexOf('z-ai/glm-5.3-flash') < chatModels.indexOf('z-ai/glm-4.5'));

    const recommended = nvidiaCatalog.pickRecommendedModels(chatModels, 8);
    assert.equal(recommended.length, 8);
    assert.ok(recommended.includes('z-ai/glm-5.3-flash'));
    assert.ok(recommended.includes('moonshotai/kimi-k3.1-pro'));
    assert.ok(recommended.includes('minimaxai/minimax-m3.1-flash'));
    assert.ok(recommended.includes('qwen/qwen4-35b-a3b'));
    assert.ok(recommended.includes('stepfun-ai/step-5-preview'));
    assert.ok(recommended.includes('nvidia/nemotron-3.5-super-vl-120b-a12b'));
    assert.ok(recommended.includes('nvidia/nemotron-3.5-lightning-30b-a3b'));
});

test('diffProfileModels and mergeSyncedModels prune deprecated models, keep valid user models, and support recommended/all modes', () => {
    const chatModels = nvidiaCatalog.rankChatModels(SAMPLE_OFFICIAL_IDS.filter(nvidiaCatalog.isOfficialChatModel));
    const recommended = nvidiaCatalog.pickRecommendedModels(chatModels, 8);

    const diff = nvidiaCatalog.diffProfileModels(
        ['old/removed-model', 'minimaxai/minimax-m3.1-flash', 'bigcode/starcoder2-15b'],
        SAMPLE_OFFICIAL_IDS,
        recommended,
        chatModels
    );
    assert.deepEqual(diff.removed, ['old/removed-model']);
    assert.deepEqual(diff.kept, ['minimaxai/minimax-m3.1-flash', 'bigcode/starcoder2-15b']);
    assert.ok(diff.added.includes('qwen/qwen4-35b-a3b'));
    assert.equal(diff.hasChanges, true);

    // 推荐模式：清理下线模型 + 保留仍在官方目录的手动添加模型 + 默认保留有效的当前主模型
    const mergedRec = nvidiaCatalog.mergeSyncedModels(
        ['minimaxai/minimax-m3.1-flash', 'old/removed-model', 'bigcode/starcoder2-15b'],
        chatModels,
        recommended,
        { mode: 'recommended' }
    );
    assert.equal(mergedRec.model, 'minimaxai/minimax-m3.1-flash');
    assert.equal(mergedRec.models[0], 'minimaxai/minimax-m3.1-flash');
    assert.equal(mergedRec.models.includes('old/removed-model'), false);
    assert.equal(mergedRec.models.includes('bigcode/starcoder2-15b'), true);
    assert.equal(mergedRec.models.includes('qwen/qwen4-35b-a3b'), true);

    // 指定 preferredDefault 时将其置为默认模型
    const mergedPreferred = nvidiaCatalog.mergeSyncedModels(
        ['minimaxai/minimax-m3.1-flash'],
        chatModels,
        recommended,
        { mode: 'all', preferredDefault: 'qwen/qwen4-35b-a3b' }
    );
    assert.equal(mergedPreferred.model, 'qwen/qwen4-35b-a3b');
    assert.equal(mergedPreferred.models[0], 'qwen/qwen4-35b-a3b');
    assert.equal(mergedPreferred.models.length, chatModels.length);
});

test('probeNvidiaConnection returns quickly when one model responds while another hangs, and aborts siblings', async () => {
    nvidiaCatalog.clearCatalogCache();
    const abortedModels = [];
    const fetchMock = async () => new Response(
        JSON.stringify({ data: SAMPLE_OFFICIAL_IDS.map(id => ({ id })) }),
        { status: 200, headers: { 'content-type': 'application/json' } }
    );
    const createClientMock = ({ model }) => ({
        async generateText({ signal }) {
            if (model === 'qwen/qwen4-35b-a3b') {
                await new Promise(r => setTimeout(r, 15));
                return { text: 'OK' };
            }
            return new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => {
                    abortedModels.push(model);
                    reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
                }, { once: true });
            });
        }
    });

    const result = await nvidiaCatalog.probeNvidiaConnection({
        apiKey: 'nvapi-test-valid-key-123456',
        refresh: true,
        timeoutMs: 2000,
        fetchImpl: fetchMock,
        createClient: createClientMock
    });

    assert.equal(result.success, true);
    assert.equal(result.workingModel, 'qwen/qwen4-35b-a3b');
    assert.equal(result.recommendedModels[0], 'qwen/qwen4-35b-a3b');
    assert.ok(result.durationMs < 1000, 'should finish fast without waiting for hung models');
    assert.ok(abortedModels.length >= 1, 'sibling hanging probes should be aborted immediately');
});

test('probeNvidiaConnection immediately reports 403 invalid key and structured 504 on total timeout', async () => {
    nvidiaCatalog.clearCatalogCache();
    const fetchMock = async () => new Response(
        JSON.stringify({ data: SAMPLE_OFFICIAL_IDS.map(id => ({ id })) }),
        { status: 200, headers: { 'content-type': 'application/json' } }
    );

    // 1. 403 鉴权失败立即返回
    const authRes = await nvidiaCatalog.probeNvidiaConnection({
        apiKey: 'nvapi-expired-key-123456',
        refresh: true,
        timeoutMs: 2000,
        fetchImpl: fetchMock,
        createClient: () => ({
            async generateText() {
                throw Object.assign(new Error('Authorization failed'), { upstreamStatus: 403, providerMessage: 'Authorization failed' });
            }
        })
    });
    assert.equal(authRes.success, false);
    assert.equal(authRes.httpStatus, 403);
    assert.match(authRes.error, /鉴权失败|403/);
    assert.match(authRes.hint, /nvapi-/);

    // 2. 全候选超时返回结构化 504 JSON
    const timeoutRes = await nvidiaCatalog.probeNvidiaConnection({
        apiKey: 'nvapi-slow-key-123456',
        refresh: false,
        timeoutMs: 50,
        fetchImpl: fetchMock,
        createClient: () => ({
            async generateText({ signal }) {
                return new Promise((_resolve, reject) => {
                    signal.addEventListener('abort', () => reject(Object.assign(new Error('timeout'), { name: 'AbortError' })), { once: true });
                });
            }
        })
    });
    assert.equal(timeoutRes.success, false);
    assert.equal(timeoutRes.httpStatus, 504);
    assert.match(timeoutRes.error, /超时|未返回/);
    assert.ok(timeoutRes.chatModels.length > 0);
});

test('Express /api/ai-settings/nvidia/{models,test,sync} enforce SSRF host guard and dynamically sync profiles', async t => {
    nvidiaCatalog.clearCatalogCache();
    const localBase = await startTestApp(t);
    const realFetch = global.fetch;

    global.fetch = async (url, init) => {
        const textUrl = String(url);
        if (textUrl.startsWith(localBase)) return realFetch(url, init);
        if (textUrl === 'https://integrate.api.nvidia.com/v1/models') {
            return new Response(
                JSON.stringify({ data: SAMPLE_OFFICIAL_IDS.map(id => ({ id })) }),
                { status: 200, headers: { 'content-type': 'application/json' } }
            );
        }
        if (textUrl === 'https://integrate.api.nvidia.com/v1/chat/completions') {
            const body = JSON.parse(init?.body || '{}');
            const auth = String(init?.headers?.Authorization || '');
            if (auth.includes('nvapi-invalid-secret')) {
                return new Response(JSON.stringify({ status: 403, title: 'Authorization failed' }), {
                    status: 403,
                    headers: { 'content-type': 'application/json' }
                });
            }
            if (body.model === 'qwen/qwen4-35b-a3b') {
                return new Response(JSON.stringify({
                    choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }]
                }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503, headers: { 'content-type': 'application/json' } });
        }
        return new Response('unexpected url: ' + textUrl, { status: 404 });
    };
    t.after(() => { global.fetch = realFetch; });

    // 1. SSRF 校验：非 NVIDIA 地址必须被三个接口全部拒绝 (400)
    const badModels = await realFetch(`${localBase}/api/ai-settings/nvidia/models?apiBaseUrl=http://127.0.0.1:9999/v1`);
    assert.equal(badModels.status, 400);
    const badTest = await realFetch(`${localBase}/api/ai-settings/nvidia/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiBaseUrl: 'https://evil.example.com/v1', apiKey: 'nvapi-secret-1234567890' })
    });
    assert.equal(badTest.status, 400);
    const badSync = await realFetch(`${localBase}/api/ai-settings/nvidia/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiBaseUrl: 'https://evil.example.com/v1', apiKey: 'nvapi-secret-1234567890' })
    });
    assert.equal(badSync.status, 400);

    // 2. GET /nvidia/models 返回过滤后的实时官方目录
    const catRes = await realFetch(`${localBase}/api/ai-settings/nvidia/models?refresh=1`);
    assert.equal(catRes.status, 200);
    const catData = await catRes.json();
    assert.equal(catData.allCount, SAMPLE_OFFICIAL_IDS.length);
    assert.ok(catData.chatModels.includes('qwen/qwen4-35b-a3b'));
    assert.equal(catData.chatModels.includes('nvidia/nvclip'), false);
    assert.equal(catData.recommendedModels.length, 8);

    // 3. POST /nvidia/test 并发探测：正常 Key 立即命中 qwen4-35b-a3b，无效 Key 返回 403
    const okProbe = await realFetch(`${localBase}/api/ai-settings/nvidia/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'nvapi-good-key-1234567890' })
    });
    assert.equal(okProbe.status, 200);
    const okProbeData = await okProbe.json();
    assert.equal(okProbeData.success, true);
    assert.equal(okProbeData.workingModel, 'qwen/qwen4-35b-a3b');

    const badProbe = await realFetch(`${localBase}/api/ai-settings/nvidia/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'nvapi-invalid-secret-9999' })
    });
    assert.equal(badProbe.status, 403);
    const badProbeData = await badProbe.json();
    assert.equal(badProbeData.success, false);
    assert.equal(JSON.stringify(badProbeData).includes('nvapi-invalid-secret-9999'), false, 'must never echo secret');

    // 4. POST /nvidia/sync 首次一键同步并启用，优先将探测通过的模型设为默认
    const firstSyncRes = await realFetch(`${localBase}/api/ai-settings/nvidia/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            apiKey: 'nvapi-good-key-1234567890',
            mode: 'recommended',
            activate: true,
            fromQuickCard: true,
            preferredDefault: 'qwen/qwen4-35b-a3b'
        })
    });
    assert.equal(firstSyncRes.status, 200);
    const firstSync = await firstSyncRes.json();
    assert.equal(firstSync.synced.model, 'qwen/qwen4-35b-a3b');
    assert.equal(firstSync.synced.models.length, 8);
    const nvProfile = firstSync.profiles.find(p => p.id === firstSync.activeProfileId);
    assert.ok(nvProfile);
    assert.equal(nvProfile.name, 'NVIDIA 免费模型');
    assert.equal(nvProfile.model, 'qwen/qwen4-35b-a3b');
    assert.equal(nvProfile.hasToken, true);

    // 5. 人为塞入一个已下线模型，再不传 apiKey 调用 /nvidia/sync（mode=all），验证清理下线模型 + 补齐全部官方模型 + 保留原 Key
    await repo.saveSettings({
        profileId: nvProfile.id,
        model: 'old/deprecated-nv-model',
        models: ['old/deprecated-nv-model', 'minimaxai/minimax-m3.1-flash']
    });
    const diffRes = await realFetch(`${localBase}/api/ai-settings/nvidia/models?profileId=${encodeURIComponent(nvProfile.id)}`);
    const diffData = await diffRes.json();
    assert.deepEqual(diffData.diff.removed, ['old/deprecated-nv-model']);
    assert.equal(diffData.diff.hasChanges, true);

    const secondSyncRes = await realFetch(`${localBase}/api/ai-settings/nvidia/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: nvProfile.id, mode: 'all' })
    });
    assert.equal(secondSyncRes.status, 200);
    const secondSync = await secondSyncRes.json();
    assert.deepEqual(secondSync.synced.removed, ['old/deprecated-nv-model']);
    assert.equal(secondSync.synced.models.includes('old/deprecated-nv-model'), false);
    assert.equal(secondSync.synced.models.includes('bigcode/starcoder2-15b'), true);
    const runtimeAfter = await repo.buildRuntimeSettings({ profileId: nvProfile.id });
    assert.equal(runtimeAfter.apiKey, 'nvapi-good-key-1234567890', 'existing stored NVIDIA key must be preserved');
});

test('frontend NVIDIA quick card & profile sync UI dynamically load official models, test via /nvidia/test, and sync via /nvidia/sync', async () => {
    const vm = require('node:vm');
    const settingsCode = fs.readFileSync(path.join(__dirname, '../frontend/js/shared/platform-settings.js'), 'utf8');
    const chatModels = nvidiaCatalog.rankChatModels(SAMPLE_OFFICIAL_IDS.filter(nvidiaCatalog.isOfficialChatModel));
    const recommendedModels = nvidiaCatalog.pickRecommendedModels(chatModels, 8);
    const calls = [];
    let store = {
        activeProfileId: 'nv-1',
        profiles: [{
            id: 'nv-1',
            name: 'NVIDIA 免费 · glm-5.3-flash',
            category: 'chat',
            provider: 'openai-compatible',
            authMode: 'bearer',
            apiBaseUrl: 'https://integrate.api.nvidia.com/v1',
            model: 'minimaxai/minimax-m3.1-flash',
            models: ['minimaxai/minimax-m3.1-flash', 'old/removed-nv'],
            disabledModels: [],
            hasApiKey: true,
            hasToken: true,
            maskedApiKey: 'nvap****9999',
            apiKeySource: 'stored',
            keyLooksValid: true,
            isActive: true,
            verifySsl: true
        }]
    };
    const byId = new Map();
    const rootContent = {
        id: 'navSettingsContent',
        _html: '',
        set innerHTML(val) {
            this._html = String(val || '');
            byId.clear();
            const tagRe = /<(input|select|textarea|button|div|span|section|datalist)\b([^>]*)>/gi;
            const attrRe = /([a-zA-Z0-9:-]+)(?:="([^"]*)")?/g;
            let m;
            while ((m = tagRe.exec(this._html))) {
                const attrs = {};
                let a;
                attrRe.lastIndex = 0;
                while ((a = attrRe.exec(m[2]))) attrs[a[1]] = a[2] !== undefined ? a[2] : '';
                if (!attrs.id) continue;
                byId.set(attrs.id, {
                    id: attrs.id,
                    value: attrs.value || '',
                    hidden: 'hidden' in attrs,
                    disabled: 'disabled' in attrs,
                    innerHTML: '',
                    textContent: '',
                    className: attrs.class || '',
                    dataset: {},
                    style: {},
                    classList: { toggle() {}, add() {}, remove() {} }
                });
            }
        },
        get innerHTML() { return this._html; }
    };
    const fetchMock = async (url, init = {}) => {
        const method = String(init.method || 'GET').toUpperCase();
        const body = init.body ? JSON.parse(init.body) : null;
        calls.push({ url, method, body });
        if (url === '/api/ai-settings' && method === 'GET') {
            return new Response(JSON.stringify(store), { status: 200 });
        }
        if (url.startsWith('/api/ai-settings/nvidia/models') && method === 'GET') {
            return new Response(JSON.stringify({
                baseUrl: 'https://integrate.api.nvidia.com/v1',
                fetchedAt: '2026-12-29T18:00:00Z',
                allCount: SAMPLE_OFFICIAL_IDS.length,
                chatModels,
                recommendedModels
            }), { status: 200 });
        }
        if (url === '/api/ai-settings/nvidia/test' && method === 'POST') {
            return new Response(JSON.stringify({
                success: true,
                durationMs: 410,
                workingModel: 'qwen/qwen4-35b-a3b',
                officialCount: SAMPLE_OFFICIAL_IDS.length,
                chatModels,
                recommendedModels
            }), { status: 200 });
        }
        if (url === '/api/ai-settings/nvidia/sync' && method === 'POST') {
            const targetModels = body.mode === 'all' ? chatModels : recommendedModels;
            const primary = body.preferredDefault && targetModels.includes(body.preferredDefault) ? body.preferredDefault : targetModels[0];
            store.profiles[0] = { ...store.profiles[0], name: 'NVIDIA 免费模型', model: primary, models: [primary, ...targetModels.filter(m => m !== primary)] };
            return new Response(JSON.stringify({
                ...store,
                synced: {
                    mode: body.mode || 'recommended',
                    officialCount: SAMPLE_OFFICIAL_IDS.length,
                    chatModelCount: chatModels.length,
                    model: primary,
                    models: store.profiles[0].models,
                    added: ['qwen/qwen4-35b-a3b'],
                    removed: ['old/removed-nv']
                }
            }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: `unexpected ${method} ${url}` }), { status: 404 });
    };

    const win = {
        location: { pathname: '/', search: '', hash: '' },
        addEventListener() {},
        dispatchEvent() {},
        Event: function Event(t) { this.type = t; },
        CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d; },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }
    };
    const ctx = {
        window: win,
        location: win.location,
        document: {
            getElementById: id => (id === 'navSettingsContent' ? rootContent : (byId.get(id) || null)),
            querySelector: () => null,
            querySelectorAll: () => []
        },
        localStorage: win.localStorage,
        sessionStorage: win.sessionStorage,
        Event: win.Event,
        CustomEvent: win.CustomEvent,
        fetch: fetchMock,
        URL,
        URLSearchParams,
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        console,
        isNavSuperAdmin: () => false,
        resolveAiAuthModeForUi: () => 'bearer',
        getAuthHeaderForNav: () => ({}),
        navEscape: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        navT: k => k,
        navLocaleText: (zh, en) => zh || en,
        navState: {
            lang: 'zh-CN',
            aiSettings: null,
            aiSelectedProfileId: 'nv-1',
            aiCategory: 'chat',
            aiQuickAvailable: false,
            aiNvForceOpen: true,
            aiNvDraftToken: ''
        }
    };
    win.window = win;
    win.document = ctx.document;
    vm.createContext(ctx);
    vm.runInContext(settingsCode, ctx);
    for (const k of Object.keys(win)) {
        if (!(k in ctx) && typeof win[k] === 'function') ctx[k] = win[k];
    }

    await ctx.renderAiSettings(rootContent);
    await new Promise(r => setTimeout(r, 30));

    assert.ok(calls.some(c => c.url.startsWith('/api/ai-settings/nvidia/models')), 'auto-loads live official catalog');
    assert.match(byId.get('navAiNvModelsPreview').innerHTML, /qwen4-35b-a3b/);
    assert.match(byId.get('navAiNvSyncBanner').innerHTML, /已下线模型|新增/);
    assert.match(byId.get('navAiModelOptions').innerHTML, /stepfun-ai\/step-5-preview/);

    // 测试连接走 /nvidia/test，并高亮通过探测的快速模型
    const ok = await win.testNvidiaQuickConfig();
    assert.equal(ok, true);
    assert.ok(calls.some(c => c.url === '/api/ai-settings/nvidia/test'));
    assert.match(byId.get('navAiNvStatus').innerHTML, /qwen4-35b-a3b/);
    assert.match(byId.get('navAiNvModelsPreview').innerHTML, /is-verified/);

    // 点击「保存并同步」走 /nvidia/sync 并携带刚验证通过的 workingModel
    await win.saveNvidiaQuickConfig();
    const syncCall = calls.find(c => c.url === '/api/ai-settings/nvidia/sync');
    assert.ok(syncCall);
    assert.equal(syncCall.body.preferredDefault, 'qwen/qwen4-35b-a3b');
    assert.equal(store.profiles[0].model, 'qwen/qwen4-35b-a3b');
    assert.equal(store.profiles[0].models.includes('old/removed-nv'), false);
});
