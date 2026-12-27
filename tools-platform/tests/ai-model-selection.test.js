const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-ai-model-selection-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'report-data');

const repo = require('../backend/models/ai-settings-repository');
const tenantPool = require('../backend/models/tenant-sqlite-pool');

const root = path.join(__dirname, '..');
const read = relPath => fs.readFileSync(path.join(root, relPath), 'utf8');

test.after(async () => {
    await tenantPool.closeAll();
    fs.rmSync(sandbox, { recursive: true, force: true });
});

const store = {
    activeProfileId: 'main',
    profiles: [
        { id: 'main', name: 'Main', provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'main-token-1234567890' },
        { id: 'pro', name: 'Pro', provider: 'openai-compatible', model: 'deep-model', apiKey: 'pro-token-1234567890' },
        { id: 'empty', name: 'No key', provider: 'minimax', model: 'MiniMax-M3', apiKey: '' }
    ]
};

test('chat choices always expose real model names, ignoring legacy aliases', () => {
    const choices = repo.buildModelChoices(store, [{ id: 'aragon', name: 'Aragon', profileId: '' }]);
    assert.equal(choices.mode, 'direct');
    assert.deepEqual(choices.models.map(item => item.name), ['gemini-2.5-flash', 'deep-model']);
    assert.equal(choices.defaultId, 'profile:main');
    assert.equal(repo.pickModelChoice(choices, 'profile:pro').profileId, 'pro');
    assert.equal(repo.pickModelChoice(choices, 'profile:empty').profileId, 'main');
    const publicView = repo.publicModelChoices(choices);
    assert.equal(publicView.models[1].provider, 'openai-compatible');
    assert.equal(publicView.models[1].description, 'Pro');
    assert.ok(!JSON.stringify(publicView).includes('token-'));
    assert.ok(!Object.hasOwn(publicView.models[0], 'apiKey'));
    assert.ok(!Object.hasOwn(publicView.models[0], 'apiBaseUrl'));
});

test('turned-off models leave the chat list, but the default model always stays usable', () => {
    const profiles = [
        { id: 'main', name: 'Main', provider: 'openai', model: 'a1', models: ['a1', 'a2', 'a3'], disabledModels: ['a1', 'a2'], apiKey: 'main-token-1234567890' },
        { id: 'pro', name: 'Pro', provider: 'openai', model: 'b1', models: ['b1', 'b2'], disabledModels: ['b1'], apiKey: 'pro-token-1234567890' },
        { id: 'off', name: 'Off', provider: 'openai', model: 'c1', models: ['c1'], disabledModels: ['c1'], apiKey: 'off-token-1234567890' }
    ];
    const choices = repo.buildModelChoices({ activeProfileId: 'main', profiles });
    assert.deepEqual(choices.models.map(item => item.name), ['a1', 'a3', 'b2']);
    assert.equal(choices.defaultId, 'profile:main');
    // 对话里还记着已停用的模型：换成同一配置里还能用的，整套都停用时回到默认模型
    assert.equal(repo.pickModelChoice(choices, 'profile:pro').name, 'b2');
    assert.equal(repo.pickModelChoice(choices, 'profile:main:a2').name, 'a1');
    assert.equal(repo.pickModelChoice(choices, 'profile:off').name, 'a1');
});

test('turning a model off is saved, skipped by failover and background work, and undone when it becomes the default', async () => {
    const { runWithTenant } = require('../backend/models/tenant-context');
    await runWithTenant('switches', async () => {
        const key = 'sk-0123456789abcdefghij';
        const first = await repo.createProfile({ name: 'First', provider: 'openai', model: 'a1', models: ['a1', 'a2'], apiKey: key, activate: true });
        const second = await repo.createProfile({ name: 'Second', provider: 'openai', model: 'b1', models: ['b1', 'b2'], apiKey: key });
        const [one, two] = [first.createdProfileId, second.createdProfileId];
        const find = (settings, id) => settings.profiles.find(item => item.id === id);

        await assert.rejects(repo.saveSettings({ profileId: one, disabledModels: ['a1'] }), { code: 'AI_DEFAULT_MODEL_REQUIRED', statusCode: 409 });
        let settings = await repo.saveSettings({ profileId: two, disabledModels: ['b1', 'ghost'], autoSwitchEnabled: true });
        assert.deepEqual(find(settings, two).disabledModels, ['b1'], 'unknown names are dropped');
        settings = await repo.saveSettings({ profileId: two, temperature: 0.3 });
        assert.deepEqual(find(settings, two).disabledModels, ['b1'], 'other edits keep the switch');
        const runtime = await repo.getRuntimeSettings();
        assert.deepEqual(runtime.fallbackProfiles.filter(item => item.profileId === two).map(item => item.model), ['b2']);

        await repo.saveSettings({ profileId: two, disabledModels: ['b1', 'b2'] });
        assert.ok(!(await repo.getRuntimeSettings()).fallbackProfiles.some(item => item.profileId === two));
        assert.ok(!(await repo.getBackgroundRuntimeSettings()).candidates.some(item => item.profileId === two));
        assert.ok(!(await repo.getModelChoices()).models.some(item => item.profileId === two));

        settings = await repo.activateProfile(two);
        assert.deepEqual(find(settings, two).disabledModels, ['b2'], 'the default model is on again');
        assert.equal((await repo.getRuntimeSettings()).model, 'b1');
        await repo.deleteProfile(one);
    });
});

test('channel with multiple models expands choices and resolves individual models cleanly', () => {
    const multiStore = {
        activeProfileId: 'chan1',
        profiles: [
            {
                id: 'chan1',
                name: 'DragonAPI',
                provider: 'openai',
                model: 'gpt-5.6-luna',
                models: ['gpt-5.6-luna', 'grok-4.7'],
                apiKey: 'api-token-1234567890'
            }
        ]
    };
    const choices = repo.buildModelChoices(multiStore);
    assert.equal(choices.models.length, 2);
    assert.equal(choices.models[0].name, 'gpt-5.6-luna');
    assert.equal(choices.models[0].id, 'profile:chan1');
    assert.equal(choices.models[1].name, 'grok-4.7');
    assert.equal(choices.models[1].id, 'profile:chan1:grok-4.7');

    const primaryPick = repo.pickModelChoice(choices, 'profile:chan1');
    assert.equal(primaryPick.modelName, 'gpt-5.6-luna');
    assert.equal(primaryPick.profileId, 'chan1');

    const secondPick = repo.pickModelChoice(choices, 'profile:chan1:grok-4.7');
    assert.equal(secondPick.modelName, 'grok-4.7');
    assert.equal(secondPick.profileId, 'chan1');
});

test('unconfigured profiles still identify the real active model and never show image models', () => {
    const choices = repo.buildModelChoices({ ...store, profiles: store.profiles.map(item => ({ ...item, apiKey: '' })) });
    assert.equal(choices.models[0].name, 'gemini-2.5-flash');
    const withImage = repo.buildModelChoices({ ...store, profiles: [...store.profiles, { id: 'image', category: 'image', model: 'gpt-image-1', apiKey: 'image-token-12345' }] });
    assert.equal(withImage.models.some(item => item.profileId === 'image'), false);
});

test('legacy selections keep the underlying profile, while all public names are real', async () => {
    const { writeKV } = require('../backend/models/kv-store');
    assert.deepEqual(await repo.getModelAliases(), []);
    assert.equal((await repo.getModelChoices()).models[0].name, 'gemini-2.5-flash');
    const created = await repo.createProfile({ name: 'Pro', provider: 'openai', model: 'gpt-4o', apiKey: 'pro-token-1234567890' });
    const proId = created.createdProfileId;
    await writeKV('sys', 'ai_model_aliases', { aliases: [{ id: 'aragon-pro', name: 'Aragon Pro', profileId: proId }] });
    const choice = await repo.resolveModelChoice('aragon-pro');
    assert.equal(choice.id, `profile:${proId}`);
    assert.equal(choice.name, 'gpt-4o');
    assert.equal((await repo.getRuntimeSettings({ profileId: choice.profileId })).model, 'gpt-4o');
    assert.deepEqual((await repo.getPublicSettings()).modelAliases, []);
    assert.ok((await repo.getModelChoices()).models.every(item => !item.name.includes('Aragon')));
    assert.equal((await repo.resolveModelChoice('unknown')).id, (await repo.getModelChoices()).defaultId);
});

test('real model choices and legacy selection resolution remain tenant isolated', async () => {
    const { runWithTenant } = require('../backend/models/tenant-context');
    await runWithTenant('other-model-tenant', async () => {
        const choices = await repo.getModelChoices();
        assert.ok(choices.models.every(item => item.name !== 'gpt-4o'));
        assert.equal((await repo.resolveModelChoice('aragon-pro')).id, choices.defaultId);
    });
});

test('retired model mapping endpoint returns an explicit error without writing', async t => {
    const express = require('express');
    const app = express(); app.use(express.json());
    app.use('/api/ai-settings', require('../backend/routes/ai-settings'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/ai-settings/model-aliases`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aliases: [] }) });
    assert.equal(response.status, 410);
    assert.equal((await response.json()).code, 'MODEL_ALIASES_REMOVED');
});

test('chat route and model list use real model choices', () => {
    const ai = read('backend/routes/ai.js');
    assert.match(ai, /router\.get\('\/models', checkAuth/);
    assert.match(ai, /resolveModelChoice\(req\.body\.modelId\)/);
    assert.match(ai, /getRuntimeSettings\(\{ profileId: modelChoice\?\.profileId \}\)/);
});

test('Dragon Claw composer offers a remembered model picker that applies from the next message', () => {
    const html = read('frontend/index.html');
    const agent = read('frontend/js/home/dragon-claw.js');
    ['dcModel', 'dcModelBtn', 'dcModelName', 'dcModelMenu', 'dcToast'].forEach(id => assert.match(html, new RegExp(`id="${id}"`), `${id} exists`));
    assert.match(agent, /fetch\('\/api\/ai\/models'/);
    assert.match(agent, /MODEL_STORAGE_KEY/);
    assert.match(agent, /modelId: model\.id/);
    assert.ok(agent.indexOf('const model = currentModel();') < agent.indexOf('api.requestStreamingChat('), 'model is locked when the message is sent');
    assert.match(agent, /modelNextMessage: '已切换到 \{name\}，从下一条消息开始生效'/);
    assert.match(agent, /modelNextMessage: 'Switched to \{name\}\. Applies from your next message\.'/);
});

test('global settings removes editable model mappings in both languages', () => {
    const navbar = require('./helpers/platform-source.cjs').readPlatformSource() + '\n' + read('frontend/js/shared/platform-settings.js');
    assert.doesNotMatch(navbar, /navAiAliasPanel|addAiModelAlias|resetAiModelAliases/);
    assert.equal((navbar.match(/'nav\.ai\.modelIdentityHelp':/g) || []).length, 2);
});
