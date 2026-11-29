const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-ai-media-chat-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'report-data');

const repo = require('../backend/models/ai-settings-repository');
const { writeKV } = require('../backend/models/kv-store');
const agentLoop = require('../backend/models/agent-loop');
const agentMediaTools = require('../backend/models/agent-media-tools');
const tenantPool = require('../backend/models/tenant-sqlite-pool');
const appDb = require('../backend/models/app-db');

test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 150));
    await tenantPool.closeAll();
    await appDb.closeDatabase();
    try {
        fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 15, retryDelay: 100 });
    } catch (_) {}
});

async function startSettingsApp(t) {
    const app = express();
    app.use(express.json());
    app.use('/api/ai-settings', require('../backend/routes/ai-settings'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
}

test('v5 upgrade automatically fills missing 01 Platform image/video profiles and moves misplaced minimax-h3 into video', async () => {
    // 模拟旧版 v4 配置：只配了 01 平台文字模型 qwen3.8-27b，以及一条被误放在 chat 里的 minimax-h3（漏配了 qwen-image-2.1）
    await writeKV('sys', 'ai_settings_profiles', {
        version: 4,
        activeProfileId: 'p-chat',
        activeImageProfileId: '',
        autoSwitchEnabled: false,
        profiles: [
            {
                id: 'p-chat',
                name: '01 平台 · qwen3.8-27b',
                category: 'chat',
                provider: 'openai-compatible',
                authMode: 'bearer',
                verifySsl: true,
                apiBaseUrl: 'http://models.ascend.huawei.com/v1',
                model: 'qwen3.8-27b',
                models: ['qwen3.8-27b'],
                apiKey: 'sk-ascend-legacy-token-123456'
            },
            {
                id: 'p-misplaced-vid',
                name: '01 平台 · minimax-h3',
                category: 'chat',
                provider: 'minimax',
                authMode: 'bearer',
                verifySsl: true,
                apiBaseUrl: 'http://models.ascend.huawei.com/v1',
                model: 'minimax-h3',
                models: ['minimax-h3'],
                apiKey: 'sk-ascend-legacy-token-123456'
            }
        ]
    });

    const pub = await repo.getPublicSettings();
    const chats = pub.profiles.filter(p => p.category === 'chat');
    const images = pub.profiles.filter(p => p.category === 'image');
    const videos = pub.profiles.filter(p => p.category === 'video');

    assert.equal(chats.length, 1, 'misplaced minimax-h3 moved out of chat');
    assert.equal(chats[0].model, 'qwen3.8-27b');
    assert.equal(images.length, 1, 'missing qwen-image-2.1 automatically filled');
    assert.equal(images[0].model, 'qwen-image-2.1');
    assert.equal(images[0].isActive, true);
    assert.equal(videos.length, 1, 'misplaced minimax-h3 moved into video without duplicating');
    assert.equal(videos[0].id, 'p-misplaced-vid');
    assert.equal(videos[0].model, 'minimax-h3');
    assert.equal(videos[0].isActive, true);
});

test('POST /api/ai-settings/quick-connect/apply is strictly idempotent and deduplicates redundant 01 profiles', async t => {
    const localBase = await startSettingsApp(t);
    const welinkNet = require('../backend/models/channels/welink-network');
    const origCheckIntranet = welinkNet.checkIntranet;
    welinkNet.checkIntranet = async () => ({ intranet: true });
    t.after(() => { welinkNet.checkIntranet = origCheckIntranet; });

    // 人为制造历史冗余副本 + 一条第三方自定义模型（不应被误删）
    await writeKV('sys', 'ai_settings_profiles', {
        version: 5,
        activeProfileId: 'c1',
        activeImageProfileId: 'i1',
        activeVideoProfileId: '',
        autoSwitchEnabled: false,
        profiles: [
            { id: 'custom-other', name: '第三方模型', category: 'chat', provider: 'openai-compatible', authMode: 'bearer', apiBaseUrl: 'https://other.example/v1', model: 'gpt-4o-mini', models: ['gpt-4o-mini'], apiKey: 'sk-other-key-123456' },
            { id: 'c1', name: '01 平台 · qwen3.8-27b', category: 'chat', provider: 'openai-compatible', authMode: 'bearer', apiBaseUrl: 'http://models.ascend.huawei.com/v1', model: 'qwen3.8-27b', models: ['qwen3.8-27b'], apiKey: 'sk-old-token-123456' },
            { id: 'c2', name: '01 平台 · qwen3.8-27b', category: 'chat', provider: 'openai-compatible', authMode: 'bearer', apiBaseUrl: 'http://models.ascend.huawei.com/v1', model: 'qwen3.8-27b', models: ['qwen3.8-27b'], apiKey: 'sk-old-token-123456' },
            { id: 'i1', name: '01 平台 · qwen-image-2.1', category: 'image', provider: 'openai-compatible', authMode: 'bearer', apiBaseUrl: 'http://models.ascend.huawei.com/v1', model: 'qwen-image-2.1', models: ['qwen-image-2.1'], apiKey: 'sk-old-token-123456' },
            { id: 'i2', name: '01 平台 · qwen-image-2.1', category: 'image', provider: 'openai-compatible', authMode: 'bearer', apiBaseUrl: 'http://models.ascend.huawei.com/v1', model: 'qwen-image-2.1', models: ['qwen-image-2.1'], apiKey: 'sk-old-token-123456' }
        ]
    });

    const applyOnce = async token => {
        const res = await fetch(`${localBase}/api/ai-settings/quick-connect/apply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ apiBaseUrl: 'http://models.ascend.huawei.com', apiKey: token, verifySsl: true })
        });
        assert.equal(res.status, 200);
        return res.json();
    };

    const first = await applyOnce('sk-fresh-token-111111');
    assert.equal(first.quickConnectSummary.deduplicated, 2);
    assert.equal(first.profiles.length, 4, 'keeps custom-other + exactly 3 Ascend profiles');
    assert.equal(first.profiles.find(p => p.id === first.activeProfileId)?.model, 'qwen3.8-27b');
    assert.equal(first.profiles.find(p => p.id === first.activeImageProfileId)?.model, 'qwen-image-2.1');
    assert.equal(first.profiles.find(p => p.id === first.activeVideoProfileId)?.model, 'minimax-h3');

    // 再次点击一键接入：原地更新，绝不增加数量
    const second = await applyOnce('sk-fresh-token-222222');
    assert.equal(second.profiles.length, 4, 'second apply does not create duplicates');
    assert.equal(second.quickConnectSummary.created.length, 0);
    assert.deepEqual(second.quickConnectSummary.updated, ['chat', 'image', 'video']);
    const videoRuntime = await repo.getVideoRuntimeSettings();
    assert.equal(videoRuntime.model, 'minimax-h3');
    assert.equal(videoRuntime.apiKey, 'sk-fresh-token-222222');
});

test('chat runToolLoop automatically exposes and executes generate_image & generate_video when configured', async () => {
    const realFetch = global.fetch;
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
    const mp4Bytes = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    const upstreamCalls = [];

    try {
        await repo.upsertZeroOneQuickProfiles({
            apiBaseUrl: 'http://models.ascend.huawei.com',
            apiKey: 'sk-media-chat-token-999999',
            verifySsl: true
        });

        global.fetch = async (url, init = {}) => {
            const textUrl = String(url);
            const method = String(init.method || 'GET').toUpperCase();
            const body = init.body ? JSON.parse(init.body) : null;
            upstreamCalls.push({ url: textUrl, method, body });

            if (textUrl === 'http://models.ascend.huawei.com/v1/videos' && method === 'POST') {
                const id = body.model === 'qwen-image-2.1' ? 'img-task-1' : 'vid-task-1';
                return new Response(JSON.stringify({ platform_id: id }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (textUrl === 'http://models.ascend.huawei.com/v1/tasks/img-task-1') {
                return new Response(JSON.stringify({ status: 'completed', artifacts: [{ id: 'a1' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (textUrl === 'http://models.ascend.huawei.com/v1/tasks/img-task-1/artifacts/a1/content') {
                return new Response(pngBytes, { status: 200, headers: { 'content-type': 'image/png' } });
            }
            if (textUrl === 'http://models.ascend.huawei.com/v1/tasks/vid-task-1') {
                return new Response(JSON.stringify({ status: 'completed', progress: 100 }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (textUrl === 'http://models.ascend.huawei.com/v1/videos/vid-task-1/content') {
                return new Response(mp4Bytes, { status: 200, headers: { 'content-type': 'video/mp4' } });
            }
            return new Response('not found', { status: 404 });
        };

        const media = await agentMediaTools.forTurn();
        assert.ok(media && media.canImage && media.canVideo);

        const offeredTools = [];
        let turn = 0;
        const fakeChatClient = {
            model: 'qwen3.8-27b',
            settings: { contextWindowTokens: 32000 },
            async generateText({ tools, messages }) {
                offeredTools.push(tools.map(t => t.name));
                turn += 1;
                if (turn === 1) {
                    return {
                        text: '',
                        toolCalls: [
                            { id: 'c-img', name: 'generate_image', args: { prompt: 'A blue origami dragon', aspect_ratio: '16:9' } },
                            { id: 'c-vid', name: 'generate_video', args: { prompt: 'Waves crashing at sunset', seconds: 6, size: '720p-16:9' } }
                        ]
                    };
                }
                const toolText = messages.filter(m => m.role === 'tool').flatMap(m => m.toolResults.map(r => r.content)).join('\n');
                return { text: `完成！产物：\n${toolText}` };
            }
        };

        const result = await agentLoop.runToolLoop({
            client: fakeChatClient,
            systemPrompt: '你是助手',
            messages: [{ role: 'user', content: '帮我画一条折纸龙，再生成一段海浪日落视频' }],
            media,
            artifactOwner: 'default::tester',
            artifactSession: 'sess-1',
            executeCall: async () => ({ content: 'unused', summary: 'unused' })
        });

        assert.ok(offeredTools[0].includes('generate_image'));
        assert.ok(offeredTools[0].includes('generate_video'));

        const imgPathMatch = result.text.match(/\/[^\s（]+\.png/);
        const vidPathMatch = result.text.match(/\/[^\s（]+\.mp4/);
        assert.ok(imgPathMatch && fs.existsSync(imgPathMatch[0]), 'generated png file exists on disk');
        assert.ok(vidPathMatch && fs.existsSync(vidPathMatch[0]), 'generated mp4 file exists on disk');
        assert.deepEqual(fs.readFileSync(imgPathMatch[0]), pngBytes);
        assert.deepEqual(fs.readFileSync(vidPathMatch[0]), mp4Bytes);

        // 验证 ChatFiles 前端会把 .mp4 路径渲染成内嵌 <video controls> 播放器
        const chatFilesSource = fs.readFileSync(path.join(__dirname, '../frontend/js/shared/chat-files.js'), 'utf8');
        const sandboxWin = {
            localStorage: { getItem: () => 'zh' },
            document: {
                documentElement: { lang: 'zh' },
                head: { appendChild: () => {} },
                createElement: () => ({ textContent: '' }),
                addEventListener: () => {},
                querySelectorAll: () => []
            },
            MutationObserver: class { observe() {} }
        };
        sandboxWin.window = sandboxWin;
        sandboxWin.globalThis = sandboxWin;
        vm.runInNewContext(chatFilesSource, sandboxWin);
        const videoCard = sandboxWin.ChatFiles.chipHtml(vidPathMatch[0]);
        assert.match(videoCard, /<video controls playsinline preload="metadata" src="\/api\/agent-files\/raw\?path=/);
        assert.match(videoCard, /download=/);
    } finally {
        global.fetch = realFetch;
    }
});
