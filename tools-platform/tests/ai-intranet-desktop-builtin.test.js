const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-intranet-builtin-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'report-data');

const tenantPool = require('../backend/models/tenant-sqlite-pool');
const { runWithTenant } = require('../backend/models/tenant-context');
const { writeKV, readKV } = require('../backend/models/kv-store');
const repo = require('../backend/models/ai-settings-repository');
const { createClient } = require('../backend/models/ai-provider-client');

const ORIGINAL_DESKTOP = process.env.TOOLS_DESKTOP_RUNTIME;
const ORIGINAL_INTRANET = process.env.HUAWEI_INTRANET;

test.after(async () => {
    if (ORIGINAL_DESKTOP === undefined) delete process.env.TOOLS_DESKTOP_RUNTIME;
    else process.env.TOOLS_DESKTOP_RUNTIME = ORIGINAL_DESKTOP;
    if (ORIGINAL_INTRANET === undefined) delete process.env.HUAWEI_INTRANET;
    else process.env.HUAWEI_INTRANET = ORIGINAL_INTRANET;
    await tenantPool.closeAll();
    fs.rmSync(sandbox, { recursive: true, force: true });
});

test('non-desktop or extranet environment does not inject intranet desktop builtin models', async () => {
    delete process.env.TOOLS_DESKTOP_RUNTIME;
    process.env.HUAWEI_INTRANET = '1';
    await runWithTenant('extranet-or-web', async () => {
        const pub = await repo.getPublicSettings();
        assert.equal(pub.profiles.some(p => p.builtin), false);
    });

    process.env.TOOLS_DESKTOP_RUNTIME = '1';
    process.env.HUAWEI_INTRANET = '0';
    await runWithTenant('desktop-extranet', async () => {
        const pub = await repo.getPublicSettings();
        assert.equal(pub.profiles.some(p => p.builtin), false);
    });
});

test('fresh install on intranet desktop auto-defaults to aigateway builtin models out-of-the-box and protects key', async () => {
    process.env.TOOLS_DESKTOP_RUNTIME = '1';
    process.env.HUAWEI_INTRANET = '1';

    await runWithTenant('fresh-intranet-desktop', async () => {
        const pub = await repo.getPublicSettings();
        assert.equal(pub.activeProfileId, repo.INTRANET_BUILTIN_PROFILE_ID);
        assert.equal(pub.provider, 'openai-compatible');
        assert.equal(pub.apiBaseUrl, 'https://aigateway.huawei.com/v1');
        assert.equal(pub.model, 'dfa_self_deepseek_v4.1_flash_1017');
        assert.deepEqual(pub.models, [
            'dfa_self_deepseek_v4.1_flash_1017',
            'dfa_Qwen-V3_6-27B',
            'dfa_self_deepseek_v4_flash'
        ]);
        assert.equal(pub.hasApiKey, true);
        assert.equal(pub.keyLooksValid, true);
        assert.equal(pub.apiKeySource, 'builtin');
        assert.equal(pub.maskedApiKey, 'sk-b****eb91');
        assert.doesNotMatch(JSON.stringify(pub), /sk-b1db00e9855c4206c13c276ead23eb91/);

        const builtinCard = pub.profiles.find(p => p.id === repo.INTRANET_BUILTIN_PROFILE_ID);
        assert.ok(builtinCard);
        assert.equal(builtinCard.builtin, true);
        assert.equal(builtinCard.locked, true);
        assert.equal(builtinCard.isActive, true);

        const runtime = await repo.getRuntimeSettings();
        assert.equal(runtime.apiBaseUrl, 'https://aigateway.huawei.com/v1');
        assert.equal(runtime.apiKey, 'sk-b1db00e9855c4206c13c276ead23eb91');
        assert.equal(runtime.model, 'dfa_self_deepseek_v4.1_flash_1017');

        const secrets = await repo.getRedactionSecrets();
        assert.ok(secrets.includes('sk-b1db00e9855c4206c13c276ead23eb91'));

        const choices = await repo.getModelChoices();
        assert.equal(choices.defaultId, `profile:${repo.INTRANET_BUILTIN_PROFILE_ID}`);
        assert.deepEqual(choices.models.map(m => m.name), [
            'dfa_self_deepseek_v4.1_flash_1017',
            'dfa_Qwen-V3_6-27B',
            'dfa_self_deepseek_v4_flash'
        ]);
        const pickedQwen = await repo.resolveModelChoice(`profile:${repo.INTRANET_BUILTIN_PROFILE_ID}:dfa_Qwen-V3_6-27B`);
        assert.equal(pickedQwen.modelName, 'dfa_Qwen-V3_6-27B');

        await assert.rejects(
            () => repo.saveSettings({ profileId: repo.INTRANET_BUILTIN_PROFILE_ID, model: 'hacked' }),
            err => err.statusCode === 403 && err.code === 'AI_PROFILE_BUILTIN'
        );
        await assert.rejects(
            () => repo.deleteProfile(repo.INTRANET_BUILTIN_PROFILE_ID),
            err => err.statusCode === 403 && err.code === 'AI_PROFILE_BUILTIN'
        );
    });

    // Also verify default tenant fresh install (inDefaultTenant() === true) works identically
    const defaultPub = await repo.getPublicSettings();
    assert.equal(defaultPub.activeProfileId, repo.INTRANET_BUILTIN_PROFILE_ID);
    assert.equal(defaultPub.apiBaseUrl, 'https://aigateway.huawei.com/v1');
    assert.equal(defaultPub.model, 'dfa_self_deepseek_v4.1_flash_1017');
    assert.equal(defaultPub.apiKeySource, 'builtin');
});

test('existing user without configured chat model auto-defaults to builtin; existing configured user keeps active and gains non-deletable runtime failover', async () => {
    process.env.TOOLS_DESKTOP_RUNTIME = '1';
    process.env.HUAWEI_INTRANET = '1';

    await runWithTenant('unconfigured-old-user', async () => {
        await writeKV('sys', 'ai_settings_profiles', {
            version: 5,
            activeProfileId: 'default',
            autoSwitchEnabled: false,
            profiles: [{ id: 'default', name: 'Sample', provider: 'gemini', model: 'gemini-2.5-flash', apiKey: '', apiBaseUrl: '' }]
        });
        const pub = await repo.getPublicSettings();
        assert.equal(pub.activeProfileId, repo.INTRANET_BUILTIN_PROFILE_ID);
        assert.equal(pub.model, 'dfa_self_deepseek_v4.1_flash_1017');
    });

    await runWithTenant('configured-old-user', async () => {
        await writeKV('sys', 'ai_settings_profiles', {
            version: 5,
            activeProfileId: 'user-main',
            autoSwitchEnabled: false,
            profiles: [{
                id: 'user-main',
                name: 'User Custom',
                provider: 'openai-compatible',
                apiBaseUrl: 'https://user-gateway.example/v1',
                model: 'user-primary-model',
                models: ['user-primary-model'],
                apiKey: 'sk-user-custom-token-123456'
            }]
        });

        const pub = await repo.getPublicSettings();
        assert.equal(pub.activeProfileId, 'user-main');
        assert.equal(pub.model, 'user-primary-model');
        assert.equal(pub.profiles.some(p => p.id === repo.INTRANET_BUILTIN_PROFILE_ID && p.builtin && p.locked), true);

        // Plaintext built-in key must not be persisted into KV store on writes
        await repo.saveSettings({ profileId: 'user-main', temperature: 0.5 });
        const rawStored = await readKV('sys', 'ai_settings_profiles', null);
        assert.doesNotMatch(JSON.stringify(rawStored), /sk-b1db00e9855c4206c13c276ead23eb91/);

        // Even with autoSwitchEnabled=false, built-in intranet profile acts as runtime failover
        const runtime = await repo.getRuntimeSettings();
        assert.equal(runtime.model, 'user-primary-model');
        assert.equal(runtime.fallbackProfiles.length, 1);
        assert.equal(runtime.fallbackProfiles[0].profileId, repo.INTRANET_BUILTIN_PROFILE_ID);
        assert.equal(runtime.fallbackProfiles[0].model, 'dfa_self_deepseek_v4.1_flash_1017');
        assert.equal(runtime.fallbackProfiles[0].isBuiltinFallback, true);

        const client = createClient(runtime);
        assert.ok(Array.isArray(client.candidates) && client.candidates.length === 2);
        assert.equal(client.candidates[0].model, 'user-primary-model');
        assert.equal(client.candidates[1].model, 'dfa_self_deepseek_v4.1_flash_1017');
        assert.equal(client.candidates[1].baseUrl, 'https://aigateway.huawei.com/v1');

        // Built-in profile cannot be deleted, whereas deleting user's own profile falls back cleanly to built-in
        await assert.rejects(
            () => repo.deleteProfile(repo.INTRANET_BUILTIN_PROFILE_ID),
            err => err.statusCode === 403 && err.code === 'AI_PROFILE_BUILTIN'
        );
        const afterDelete = await repo.deleteProfile('user-main');
        assert.equal(afterDelete.activeProfileId, repo.INTRANET_BUILTIN_PROFILE_ID);
        assert.equal(afterDelete.model, 'dfa_self_deepseek_v4.1_flash_1017');
    });
});
