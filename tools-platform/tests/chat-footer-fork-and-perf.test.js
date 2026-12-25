const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const acorn = require('acorn');

const root = path.join(__dirname, '..');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-footer-perf-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');
process.env.LAN_SHARE = '1';
process.env.LAN_SHARE_ADDRESS = '127.0.0.1';

const repo = require('../backend/models/ai-chat-repository');
const lanShare = require('../backend/models/lan-share');
const logoRuntime = require('../backend/models/platform-logo-runtime');
const appDb = require('../backend/models/app-db');
const platformDb = require('../backend/models/platform-db');
const controlDb = require('../backend/models/control-db');
const pool = require('../backend/models/tenant-sqlite-pool');

test.after(async () => {
    lanShare.stopAll();
    await pool.closeAll();
    await appDb.closeDatabase();
    await platformDb.closeDatabase();
    await controlDb.closeDatabase();
    try { fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* ignore */ }
});

test('ai-chat-repository: setMessageFeedback, forkSession and forkFromMessages persist and enforce ownership', async () => {
    await repo.ensureReady();
    const sid = await repo.addMessage({ owner: 'alice', pagePath: '/', role: 'user', content: '第一问：如何排查卡顿？' });
    await repo.addMessage({ sessionId: sid, owner: 'alice', pagePath: '/', role: 'model', content: '第一步：检查阻塞请求。', modelName: 'gpt-test' });
    await repo.addMessage({ sessionId: sid, owner: 'alice', pagePath: '/', role: 'user', content: '第二问：还有什么？' });
    await repo.addMessage({ sessionId: sid, owner: 'alice', pagePath: '/', role: 'model', content: '第二步：收敛 MutationObserver。', modelName: 'gpt-test' });

    const msgs = await repo.listMessages(sid, { owner: 'alice' });
    assert.equal(msgs.length, 4);
    const firstAi = msgs[1];

    // Save thumbs up, reject foreign owner, then clear
    const up = await repo.setMessageFeedback({ sessionId: sid, messageId: firstAi.id, owner: 'alice', rating: 'up' });
    assert.equal(up.rating, 'up');
    assert.equal(up.feedback, 'up');
    let afterUp = await repo.listMessages(sid, { owner: 'alice' });
    assert.equal(afterUp[1].feedback, 'up');

    await assert.rejects(
        () => repo.setMessageFeedback({ sessionId: sid, messageId: firstAi.id, owner: 'bob', rating: 'down' }),
        err => err.code === 'AI_SESSION_FORBIDDEN'
    );

    const cleared = await repo.setMessageFeedback({ sessionId: sid, messageId: firstAi.id, owner: 'alice', rating: '' });
    assert.equal(cleared.feedback, '');
    afterUp = await repo.listMessages(sid, { owner: 'alice' });
    assert.equal(afterUp[1].feedback, '');

    // Fork up to first AI message (should copy only first 2 messages and reset feedback)
    await repo.setMessageFeedback({ sessionId: sid, messageId: firstAi.id, owner: 'alice', rating: 'up' });
    const forked = await repo.forkSession({ sessionId: sid, upToMessageId: firstAi.id, owner: 'alice', titleSuffix: '分支' });
    assert.ok(forked.sessionId && forked.sessionId !== sid);
    assert.equal(forked.copiedCount, 2);
    assert.match(forked.title, /· 分支$/);

    const forkedMsgs = await repo.listMessages(forked.sessionId, { owner: 'alice' });
    assert.equal(forkedMsgs.length, 2);
    assert.equal(forkedMsgs[0].content, '第一问：如何排查卡顿？');
    assert.equal(forkedMsgs[1].content, '第一步：检查阻塞请求。');
    assert.equal(forkedMsgs[1].feedback, '', 'forked copy should start without old vote state');

    // Forking a foreign session is rejected
    await assert.rejects(
        () => repo.forkSession({ sessionId: sid, upToMessageId: firstAi.id, owner: 'bob' }),
        err => err.code === 'AI_SESSION_FORBIDDEN'
    );

    // Fork from external messages (e.g. Desktop Agent / WeLink thread)
    const extFork = await repo.forkFromMessages({
        owner: 'alice',
        title: 'Codex · 性能优化',
        messages: [
            { role: 'user', content: '分析启动耗时' },
            { role: 'assistant', content: '发现 welink-cli 阻塞 6 秒', modelName: 'o3' }
        ],
        titleSuffix: 'Branch'
    });
    assert.equal(extFork.copiedCount, 2);
    assert.equal(extFork.title, 'Codex · 性能优化 · Branch');
    const extMsgs = await repo.listMessages(extFork.sessionId, { owner: 'alice' });
    assert.equal(extMsgs.length, 2);
    assert.equal(extMsgs[1].role, 'model');
    assert.equal(extMsgs[1].model_name, 'o3');
});

test('lan-share: welinkIdentity returns persisted SQLite identity immediately without waiting for slow CLI probe', async () => {
    lanShare._setIdentityProbe(async () => ({
        cli: true,
        loggedIn: true,
        uid: 'dwx1545337',
        person: { name: '范晓龙', employeeNumber: 'wx1545337' }
    }));
    const seeded = await lanShare.welinkIdentity({ refresh: true });
    assert.equal(seeded.uid, 'dwx1545337');
    assert.equal(seeded.name, '范晓龙');

    // Simulate cold start with a fresh module load against the same SQLite DB
    delete require.cache[require.resolve('../backend/models/lan-share')];
    const freshLanShare = require('../backend/models/lan-share');
    let bgFinished = false;
    freshLanShare._setIdentityProbe(async () => {
        await new Promise(resolve => setTimeout(resolve, 350));
        bgFinished = true;
        return {
            cli: true,
            loggedIn: true,
            uid: 'dwx1545337',
            person: { name: '范晓龙-refreshed', employeeNumber: 'wx1545337' }
        };
    });
    const t1 = Date.now();
    const cold = await freshLanShare.welinkIdentity({ refresh: false });
    const coldElapsed = Date.now() - t1;
    assert.equal(cold.uid, 'dwx1545337');
    assert.equal(cold.name, '范晓龙');
    assert.ok(coldElapsed < 150, `expected cold-start saved identity fast return (<150ms), got ${coldElapsed}ms`);
    assert.equal(bgFinished, false, 'slow CLI probe should run asynchronously in background');

    // Wait for background refresh to complete cleanly before teardown
    await new Promise(resolve => setTimeout(resolve, 420));
    assert.equal(bgFinished, true);
    const updated = await freshLanShare.welinkIdentity({ refresh: false });
    assert.equal(updated.name, '范晓龙-refreshed');
    freshLanShare.stopAll();
});

test('platform-logo-runtime: ignores legacy built-in Oct 2026 shield overrides while preserving custom logos', () => {
    const dir = fs.mkdtempSync(path.join(sandbox, 'branding-check-'));
    const bundled = path.join(root, 'frontend/assets');
    const storage = { root, bundled, directory: dir, runtime: true };
    const overrideFile = path.join(dir, 'icon-windows.ico');
    const bundledIco = path.join(bundled, 'icon-windows.ico');

    assert.ok(logoRuntime.LEGACY_BUILTIN_SHIELD_HASHES instanceof Set);
    assert.ok(logoRuntime.LEGACY_BUILTIN_SHIELD_HASHES.size >= 8);
    assert.equal(logoRuntime.isLegacyBuiltinShieldOverride(bundledIco), false);

    // 1. Custom logo override MUST be honored
    fs.writeFileSync(overrideFile, Buffer.from('my-custom-company-logo-bytes'));
    assert.equal(logoRuntime.isLegacyBuiltinShieldOverride(overrideFile), false);
    assert.equal(logoRuntime.resolveLogoAsset('icon-windows.ico', storage), overrideFile);

    // 2. Legacy Oct 2026 shield override MUST be bypassed in favor of bundled dinosaur
    const fakeShield = Buffer.from('simulated-legacy-shield');
    fs.writeFileSync(overrideFile, fakeShield);
    const fakeHash = crypto.createHash('sha256').update(fakeShield).digest('hex');
    logoRuntime.LEGACY_BUILTIN_SHIELD_HASHES.add(fakeHash);
    try {
        assert.equal(logoRuntime.isLegacyBuiltinShieldOverride(overrideFile), true);
        assert.equal(logoRuntime.resolveLogoAsset('icon-windows.ico', storage), bundledIco);
    } finally {
        logoRuntime.LEGACY_BUILTIN_SHIELD_HASHES.delete(fakeHash);
    }
});

test('electron-main: Windows taskbar icon unpacks and versions .ico path by content hash', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const unpack = pkg.build?.asarUnpack || [];
    for (const rel of [
        'frontend/assets/icon-windows.ico',
        'frontend/assets/icon-windows-portable.ico',
        'frontend/assets/icon.ico'
    ]) {
        assert.ok(unpack.includes(rel), `asarUnpack should include ${rel}`);
    }

    const source = fs.readFileSync(path.join(root, 'electron-main.js'), 'utf8');
    const ast = acorn.parse(source, { ecmaVersion: 'latest' });
    const wanted = new Set(['getAppIconPath', 'resolveVersionedTaskbarIcon', 'configurePortableTaskbar']);
    const snippet = ast.body
        .filter(n => n.type === 'FunctionDeclaration' && wanted.has(n.id.name))
        .map(n => source.slice(n.start, n.end))
        .join('\n');

    const userDataDir = fs.mkdtempSync(path.join(sandbox, 'userdata-'));
    const fakeLauncher = path.join(userDataDir, 'DragonClaw.exe');
    fs.writeFileSync(fakeLauncher, 'stub-exe');
    let notified = 0;
    const taskbarCalls = [];
    const ctx = {
        fs,
        path,
        require,
        crypto,
        __dirname: root,
        userDataPath: userDataDir,
        portableExePath: fakeLauncher,
        isPortableWindows: true,
        isExtractedPortable: true,
        WINDOWS_APP_ID: 'com.toolsplatform.app',
        app: { getName: () => 'Dragon Claw' },
        process: { platform: 'win32', execPath: fakeLauncher, env: { PORTABLE_EXECUTABLE_FILE: fakeLauncher } },
        console: { log() {}, warn() {} },
        notifyWindowsIconCacheRefresh() { notified += 1; }
    };
    vm.runInNewContext(snippet, ctx);

    const winDouble = {
        setAppDetails(details) { taskbarCalls.push(details); }
    };
    ctx.configurePortableTaskbar(winDouble);
    assert.equal(taskbarCalls.length, 1);
    assert.match(taskbarCalls[0].appIconPath, /dragon-claw-portable-[0-9a-f]{12}\.ico$/);
    assert.equal(fs.existsSync(taskbarCalls[0].appIconPath), true);
    assert.equal(notified, 1, 'first-time icon hash should trigger Windows icon cache refresh');

    // Second call with identical icon should NOT re-notify Shell
    ctx.configurePortableTaskbar(winDouble);
    assert.equal(notified, 1);
});

test('frontend contract: always-visible footer, relative time, sidebar compact time and observer optimizations', () => {
    const css = fs.readFileSync(path.join(root, 'frontend/css/dragon-claw.css'), 'utf8');
    const dcJs = fs.readFileSync(path.join(root, 'frontend/js/home/dragon-claw.js'), 'utf8');
    const chatFilesJs = fs.readFileSync(path.join(root, 'frontend/js/shared/chat-files.js'), 'utf8');
    const sharedJs = fs.readFileSync(path.join(root, 'frontend/js/home/shared-conversations.js'), 'utf8');
    const discJs = fs.readFileSync(path.join(root, 'frontend/js/home/agent-discussion.js'), 'utf8');

    assert.match(css, /\.dc-msg-tools\s*\{[^}]*opacity:\s*0\.78/);
    assert.match(css, /\.dc-msg--history\s*\{[^}]*animation:\s*none/);
    assert.match(dcJs, /function formatRelativeMsgTime\(/);
    assert.match(dcJs, /function formatCompactSidebarTime\(/);
    assert.match(dcJs, /function forkFromMessage\(/);
    assert.match(dcJs, /function toggleMessageVote\(/);
    assert.match(dcJs, /data-dc-sidebar-time=/);
    assert.match(dcJs, /syncAfterOpen/);
    assert.match(chatFilesJs, /requestAnimationFrame/);
    assert.match(chatFilesJs, /hydratingNow/);
    assert.match(sharedJs, /syncAfterOpen/);
    assert.match(sharedJs, /shcCmtObserved/);
    assert.match(discJs, /lastActivation/);
});
