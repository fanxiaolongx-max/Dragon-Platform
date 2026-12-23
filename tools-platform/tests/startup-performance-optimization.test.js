const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');
const supertest = require('supertest');
const sqlite3 = require('sqlite3');

const rootDir = path.join(__dirname, '..');
const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tools-perf-opt-')));
const makeTempDir = prefix => fs.mkdtempSync(path.join(sandbox, prefix));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');
process.env.TOOLS_BUILTIN_TOOLS_DIR = path.join(sandbox, 'builtin-src');

const sqliteRepair = require('../backend/models/sqlite-integrity-repair');
const welinkNetwork = require('../backend/models/channels/welink-network');
const builtinSync = require('../backend/models/builtin-tools-sync');
const { initializeTenantBuiltinTools } = require('../backend/models/builtin-tools-startup');
const artifacts = require('../backend/models/agent-artifacts');
const agentFilesRouter = require('../backend/routes/agent-files');
const { closeDatabase } = require('../backend/models/app-db');
const tenantPool = require('../backend/models/tenant-sqlite-pool');
const { getDataDir } = require('../backend/models/tenant-context');

test.after(async () => {
    welinkNetwork.setOverridesForTest();
    delete process.env.HUAWEI_INTRANET;
    await closeDatabase();
    await tenantPool.closeAll();
    fs.rmSync(sandbox, { recursive: true, force: true });
});

function createSampleDb(dbPath) {
    return new Promise((resolve, reject) => {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        const db = new sqlite3.Database(dbPath, err => {
            if (err) return reject(err);
            db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, val TEXT); INSERT INTO items (val) VALUES ("hello");', execErr => {
                db.close(() => execErr ? reject(execErr) : resolve());
            });
        });
    });
}

test('sqlite-integrity-repair caches clean unchanged DBs, defers large healthy DBs, and still flags corrupt files', async () => {
    const dbPath = path.join(sandbox, 'db-test', 'sample.db');
    await createSampleDb(dbPath);

    const first = await sqliteRepair.repairSqliteFile({ label: 'sample', dbPath, quickCheck: true, skipIfUnchanged: true });
    assert.equal(first.status, 'ok');

    const second = await sqliteRepair.repairSqliteFile({ label: 'sample', dbPath, quickCheck: true, skipIfUnchanged: true });
    assert.equal(second.status, 'cached-ok');

    const deferred = await sqliteRepair.repairSqliteFile({ label: 'sample', dbPath, quickCheck: true, skipIfUnchanged: false, deferIfLargerThan: 100 });
    assert.equal(deferred.status, 'deferred');
    assert.ok(deferred.size >= 100);

    // Background deferred check completes without throwing
    sqliteRepair.scheduleDeferredIntegrityChecks([deferred], { delayMs: 10 });
    await new Promise(resolve => setTimeout(resolve, 60));

    // Corrupt file must fail fastProbe immediately (never silently deferred)
    const corruptPath = path.join(sandbox, 'db-test', 'corrupt.db');
    fs.writeFileSync(corruptPath, Buffer.alloc(4096, 0x55));
    const probe = await sqliteRepair.fastProbe(corruptPath);
    assert.equal(probe.ok, false);
});

test('initializeTenantBuiltinTools offMainThread installs in worker and warms startup preview cache', async () => {
    const srcDir = path.join(process.env.TOOLS_BUILTIN_TOOLS_DIR, 'demo-tool');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'index.html'), '<h1>Demo</h1>');
    fs.writeFileSync(path.join(srcDir, '.tool-manifest.json'), JSON.stringify({
        version: 1,
        tool: { slug: 'demo-tool', name: 'Demo Tool', updatedAt: '2026-12-22T00:00:00.000Z' }
    }));

    const logs = [];
    const result = await initializeTenantBuiltinTools('worker-tenant', {
        offMainThread: true,
        logger: { log: m => logs.push(m), warn: m => logs.push(m) }
    });
    assert.deepEqual(result.installed, ['demo-tool']);
    assert.ok(logs.some(line => line.includes('内置工具自动同步')));

    const cacheOpts = {
        sourceDir: process.env.TOOLS_BUILTIN_TOOLS_DIR,
        targetDir: path.join(getDataDir('worker-tenant'), 'custom-tools'),
        stateFile: path.join(getDataDir('worker-tenant'), 'builtin-tools-sync-decisions.json'),
        includeSkipped: false,
        preserveInstalledRelease: true
    };
    const cached = builtinSync.getCachedBuiltinPreview(cacheOpts);
    assert.ok(cached, 'startup worker populates preview cache');
    assert.deepEqual(cached.pending, []);

    builtinSync.invalidateCachedBuiltinPreview(cacheOpts.targetDir);
    assert.equal(builtinSync.getCachedBuiltinPreview(cacheOpts), null);
});

test('welinkNetwork.checkIntranet uses stale-while-revalidate when cache expires', async () => {
    delete process.env.HUAWEI_INTRANET;
    let probeCalls = 0;
    welinkNetwork.setOverridesForTest({
        lookup: async () => {
            probeCalls += 1;
            if (probeCalls === 1) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
            await new Promise(resolve => setTimeout(resolve, 120));
            return { address: '10.0.0.2' };
        },
        connect: async () => {}
    });

    const first = await welinkNetwork.checkIntranet({ refresh: true });
    assert.equal(first.intranet, false);
    assert.equal(probeCalls, 1);

    // Advance Date.now past CACHE_FAIL_MS (20s) to trigger SWR
    const realNow = Date.now;
    Date.now = () => realNow() + 60_000;
    try {
        const t0 = realNow();
        const swr = await welinkNetwork.checkIntranet();
        const elapsed = realNow() - t0;
        assert.equal(swr.intranet, false, 'returns cached result immediately without blocking');
        assert.ok(elapsed < 80, `SWR should return immediately, took ${elapsed}ms`);

        // Wait for background refresh to finish
        await new Promise(resolve => setTimeout(resolve, 180));
        const refreshed = await welinkNetwork.checkIntranet();
        assert.equal(refreshed.intranet, true, 'background probe refreshed cache');
        assert.equal(probeCalls, 2);
    } finally {
        Date.now = realNow;
        welinkNetwork.setOverridesForTest();
    }
});

test('POST /api/agent-files/stat-batch returns batched stats and per-item errors safely', async () => {
    const f1 = await artifacts.saveUpload('default::alice', { originalname: 'a.txt', buffer: Buffer.from('hello') });
    const f2 = await artifacts.saveUpload('default::alice', { originalname: 'b.json', buffer: Buffer.from('{"ok":true}') });
    const foreign = await artifacts.saveUpload('default::bob', { originalname: 'secret.txt', buffer: Buffer.from('secret') });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { username: 'alice', role: 'user' }; next(); });
    app.use('/api/agent-files', agentFilesRouter);

    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    try {
        const res = await supertest(server)
            .post('/api/agent-files/stat-batch')
            .send({ paths: [f1.path, f2.path, foreign.path, f1.path] })
            .expect(200);
        assert.equal(res.body.items[f1.path].size, 5);
        assert.equal(res.body.items[f2.path].size, 11);
        assert.ok(res.body.items[foreign.path].error, 'foreign upload returns per-item error');
    } finally {
        server.closeAllConnections?.();
        await new Promise(resolve => server.close(resolve));
    }
});

test('fetch-dedupe coalesces concurrent GETs across header/signal variations and invalidates short cache on writes', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../frontend/js/shared/fetch-dedupe.js'), 'utf8');
    let networkCalls = 0;
    const fakeWindow = {
        location: { href: 'http://127.0.0.1:3030/', origin: 'http://127.0.0.1:3030' },
        fetch: async (input, init) => {
            networkCalls += 1;
            if (String(input) === '/api/home/bootstrap') {
                return new Response(JSON.stringify({
                    results: {
                        '/api/channels/available': { status: 200, headers: { 'content-type': 'application/json' }, body: '{"items":["welink"]}' }
                    }
                }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            await new Promise(resolve => setTimeout(resolve, 25));
            return new Response(JSON.stringify({ n: networkCalls, method: init?.method || 'GET' }), {
                status: 200,
                headers: { 'content-type': 'application/json' }
            });
        }
    };
    vm.runInNewContext(source, { window: fakeWindow, URL, Headers, Response, DOMException, setTimeout, clearTimeout });

    // 1. Concurrent GETs with differing credentials / Content-Type / AbortSignal coalesce into 1 network call
    const ac = new AbortController();
    const [r1, r2, r3] = await Promise.all([
        fakeWindow.fetch('/api/channels/available', { headers: { Authorization: 'Bearer tok' } }),
        fakeWindow.fetch('/api/channels/available', { credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok' }, signal: ac.signal }),
        fakeWindow.fetch('/api/channels/available', { credentials: 'same-origin', headers: { Authorization: 'Bearer tok' } })
    ]);
    assert.equal(networkCalls, 1);
    assert.deepEqual(await r1.json(), { n: 1, method: 'GET' });
    assert.deepEqual(await r2.json(), { n: 1, method: 'GET' });
    assert.deepEqual(await r3.json(), { n: 1, method: 'GET' });

    // 2. Short cache serves rapid follow-up, and a mutating POST invalidates it immediately
    const r4 = await fakeWindow.fetch('/api/channels/available', { headers: { Authorization: 'Bearer tok' } });
    assert.equal(networkCalls, 1);
    assert.equal((await r4.json()).n, 1);

    await fakeWindow.fetch('/api/channels/welink/config', { method: 'POST', headers: { Authorization: 'Bearer tok' }, body: '{}' });
    assert.equal(networkCalls, 2);

    const r5 = await fakeWindow.fetch('/api/channels/available', { headers: { Authorization: 'Bearer tok' } });
    assert.equal(networkCalls, 3);
    assert.equal((await r5.json()).n, 3);

    // 3. Prefetched bootstrap results are reusable across multiple startup modules
    fakeWindow.ToolsFetchPrefetch(['/api/channels/available'], { Authorization: 'Bearer tok2' });
    const [p1, p2] = await Promise.all([
        fakeWindow.fetch('/api/channels/available', { headers: { Authorization: 'Bearer tok2' } }),
        fakeWindow.fetch('/api/channels/available', { credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok2' } })
    ]);
    assert.deepEqual(await p1.json(), { items: ['welink'] });
    assert.deepEqual(await p2.json(), { items: ['welink'] });
    assert.equal(networkCalls, 4, 'only 1 bootstrap call served both startup consumers');
});

test('electron-main uses buffered async logging instead of per-line fs.appendFileSync', () => {
    const electronSource = fs.readFileSync(path.join(__dirname, '../electron-main.js'), 'utf8');
    assert.match(electronSource, /async function flushElectronLogsAsync\(\)/);
    assert.match(electronSource, /function flushElectronLogsSync\(\)/);
    assert.match(electronSource, /fs\.promises\.appendFile/);
    assert.match(electronSource, /async function readRuntimeCommandAsync\(\)/);
    assert.match(electronSource, /recordMainActivity\(/);
    assert.match(electronSource, /preferOfflineOnFirstCheck:\s*true/);
    const fnStart = electronSource.indexOf('function appendElectronLog(');
    const fnEnd = electronSource.indexOf('function setupElectronFileLogging(');
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    assert.doesNotMatch(electronSource.slice(fnStart, fnEnd), /appendFileSync|mkdirSync/);
});

test('desktop-license-client preferOfflineOnFirstCheck skips blocking network on valid local v2 token while enforcing all security checks', async () => {
    const crypto = require('crypto');
    const dir = makeTempDir('license-fast-');
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    const machineA = { machineId: 'a1'.repeat(16), host: 'HOST-A', platform: 'win32', arch: 'x64', source: 'win32' };
    const machineB = { machineId: 'b2'.repeat(16), host: 'HOST-B', platform: 'win32', arch: 'x64', source: 'win32' };

    const sign = (prefix, payload) => {
        const part = Buffer.from(JSON.stringify(payload)).toString('base64url');
        const sig = crypto.sign('sha256', Buffer.from(part), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
        return `${prefix}.${part}.${sig}`;
    };

    const configPath = path.join(dir, 'config.json');
    const statePath = path.join(dir, 'state.json');
    const statusPath = path.join(dir, 'status.json');
    fs.writeFileSync(configPath, JSON.stringify({
        version: 1, productId: 'tools-platform-desktop', validationUrl: 'https://example.invalid/validate', publicKeyJwk: jwk
    }));

    const now = Date.now();
    const token = sign('DSKL1', {
        version: 2,
        productId: 'tools-platform-desktop',
        licenseId: 'lic-fast-1',
        machineId: machineA.machineId,
        issuedAt: now - 60000,
        notBefore: now - 60000,
        expiresAt: now + 30 * 86400000
    });
    fs.writeFileSync(statePath, JSON.stringify({ token }));

    let onlineHits = 0;
    const { createDesktopLicenseClient } = require('../desktop-license-client');
    const client = createDesktopLicenseClient({
        configPath, statePath, publicStatusPath: statusPath,
        machineIdentity: machineA,
        preferOfflineOnFirstCheck: true,
        fetchImpl: async () => {
            onlineHits += 1;
            throw new Error('network disabled in test');
        }
    });

    // 1. First startup check uses local cryptographic verification without blocking on network
    const first = await client.validateStored();
    assert.equal(first.valid, true);
    assert.equal(first.online, false);
    assert.equal(first.localSignature, true);
    assert.equal(onlineHits, 0, 'first startup check should not block on remote HTTP when local token is valid');

    // 2. Subsequent background refresh hits online server
    const second = await client.validateStored({ forceOnline: true });
    assert.equal(onlineHits, 1, 'forced background refresh must attempt online verification');
    assert.equal(second.valid, true, 'falls back to valid offline token when network fails');

    // 3. Cloned state on another machine is still strictly rejected without network
    const clonedClient = createDesktopLicenseClient({
        configPath, statePath, publicStatusPath: path.join(dir, 'status-b.json'),
        machineIdentity: machineB,
        preferOfflineOnFirstCheck: true,
        fetchImpl: async () => { onlineHits += 100; throw new Error('must not be called'); }
    });
    const badMachine = await clonedClient.validateStored();
    assert.equal(badMachine.valid, false);
    assert.equal(badMachine.reasonCode, 'MACHINE_MISMATCH');
    assert.equal(onlineHits, 1);

    // 4. Stored server-signed revocation attestation is strictly enforced even on preferOfflineOnFirstCheck
    const tokenDigest = crypto.createHash('sha256').update(token).digest('base64url');
    const revokedAtt = sign('DSKT1', {
        version: 1, productId: 'tools-platform-desktop', valid: false, reasonCode: 'REVOKED',
        machineId: machineA.machineId, tokenDigest,
        checkedAt: now, attestationExpiresAt: now + 86400000, offlineUntil: now + 86400000, expiresAt: now + 30 * 86400000
    });
    fs.writeFileSync(statePath, JSON.stringify({ token, attestation: revokedAtt, localCheckedAt: now, lastObservedLocalTime: now, lastTrustedTime: now }));
    const revokedClient = createDesktopLicenseClient({
        configPath, statePath, publicStatusPath: path.join(dir, 'status-r.json'),
        machineIdentity: machineA,
        preferOfflineOnFirstCheck: true,
        fetchImpl: async () => { throw new Error('offline'); }
    });
    const revokedRes = await revokedClient.validateStored();
    assert.equal(revokedRes.valid, false);
    assert.equal(revokedRes.reasonCode, 'REVOKED');
});

test('api.js coalesces short-window GET bursts for uiv/scripts and sla config/groups and invalidates on writes', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../frontend/js/shared/api.js'), 'utf8');
    let calls = 0;
    const store = new Map([['tools_token', 'tok'], ['tools_user', 'admin'], ['tools_tenant_id', 'default']]);
    const loc = { origin: 'http://127.0.0.1:3030', pathname: '/uivf12', search: '', href: 'http://127.0.0.1:3030/uivf12' };
    const ctx = {
        window: { location: loc, addEventListener() {} },
        location: loc,
        navigator: { userAgent: 'node' },
        document: { body: null, cookie: '', readyState: 'complete', addEventListener() {}, querySelectorAll: () => [] },
        localStorage: { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
        fetch: async (url, init = {}) => {
            calls += 1;
            const n = calls;
            await new Promise(r => setTimeout(r, 15));
            return new Response(JSON.stringify({ ok: true, n, url, method: init.method || 'GET' }), {
                status: 200,
                headers: { 'content-type': 'application/json' }
            });
        },
        URLSearchParams,
        Response,
        setTimeout,
        clearTimeout,
        console: { info() {}, warn() {}, error() {} }
    };
    vm.runInNewContext(source + '\nthis.__API = API;', ctx);
    const API = ctx.__API;

    const [a, b, c] = await Promise.all([
        API.get('/api/uiv/scripts'),
        API.get('/api/uiv/scripts'),
        API.get('/api/uiv/scripts')
    ]);
    assert.equal(calls, 1, '3 concurrent /api/uiv/scripts GETs coalesce into 1');
    assert.equal(a.n, 1);
    assert.equal(b.n, 1);
    assert.equal(c.n, 1);

    // Rapid sequential follow-up within 2s hits short cache
    const d = await API.get('/api/uiv/scripts');
    assert.equal(calls, 1);
    assert.equal(d.n, 1);

    // Mutating POST immediately invalidates the short cache
    await API.post('/api/uiv/scripts', { items: [] });
    assert.equal(calls, 2);
    const e = await API.get('/api/uiv/scripts');
    assert.equal(calls, 3);
    assert.equal(e.n, 3);
});

test('home pollers pause when HomeToolFrame is open and index.html removes unconditional desktop-agents/sessions prefetch', () => {
    const indexHtml = fs.readFileSync(path.join(__dirname, '../frontend/index.html'), 'utf8');
    assert.doesNotMatch(indexHtml, /'\/api\/desktop-agents\/sessions'/);
    assert.match(indexHtml, /'\/api\/ai\/sessions\?mine=1&pagePath=%2F&archived=0&limit=80&query='/);

    for (const rel of [
        'frontend/js/home/approval-inbox.js',
        'frontend/js/home/shared-terminal.js',
        'frontend/js/home/shared-conversations.js',
        'frontend/js/home/welink-threads.js',
        'frontend/js/home/agent-discussion.js',
        'frontend/js/shared/ops-inbox.js',
        'frontend/js/home/dragon-claw.js'
    ]) {
        const content = fs.readFileSync(path.join(rootDir, rel), 'utf8');
        assert.match(content, /HomeToolFrame\?\.isOpen\?\.\(\)/, `${rel} should guard polling when HomeToolFrame is open`);
    }
});

test('browser-extensions exposes async scanner and uses fs.promises in loadBundled/loadImported', async () => {
    const extMod = require('../desktop-promo/browser-extensions');
    assert.equal(typeof extMod.scanInstalledBrowserExtensionsAsync, 'function');
    const source = fs.readFileSync(path.join(__dirname, '../desktop-promo/browser-extensions.js'), 'utf8');
    assert.match(source, /async function hashDirAsync\(/);
    assert.match(source, /async function copyDirAsync\(/);
    assert.match(source, /await scanInstalledBrowserExtensionsAsync\(\)/);
});

test('lan-share terminal probe caches idle/unreachable peers without wiping miss cache on SHARED_TERMINAL_NONE', () => {
    const source = fs.readFileSync(path.join(__dirname, '../backend/models/lan-share.js'), 'utf8');
    assert.match(source, /const terminalPeerBackoff = new Map\(\)/);
    assert.match(source, /async function probeTerminalMembers\(/);
    assert.match(source, /if \(error\.code === 'SHARED_TERMINAL_NONE' && path === '\/state'\)/);
});

test('ai-settings-repository tracks healthy chat profile and demotes cooling profiles for background tasks', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../backend/models/ai-settings-repository.js'), 'utf8');
    assert.match(source, /function recordProfileHealth\(/);
    assert.match(source, /async function getBackgroundRuntimeSettings\(/);
    const repo = require('../backend/models/ai-settings-repository');
    assert.doesNotThrow(() => repo.recordProfileHealth('prof-test-ok', true));
    assert.doesNotThrow(() => repo.recordProfileHealth('prof-test-bad', false));
    const guides = fs.readFileSync(path.join(__dirname, '../backend/models/platform-tool-guides.js'), 'utf8');
    assert.match(guides, /getBackgroundRuntimeSettings/);
    assert.match(guides, /if \(autoUpdateState\.updated > 0\)/);
});
