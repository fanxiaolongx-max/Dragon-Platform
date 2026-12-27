const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createPortableUpdater, completePortableSwap, cleanupPortableLeftovers, compareVersions, SWAP_ARG, WAIT_ARG } = require('../desktop-portable-updater');

const RELEASE_URL = 'https://github.com/fanxiaolongx-max/Dragon-Platform/releases/latest';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'portable-updater-'));
const payload = Buffer.from('MZ new portable build '.repeat(2000));
const sha = crypto.createHash('sha256').update(payload).digest('hex');

function releaseJson({ version = '1.0.600', digest = `sha256:${sha}`, size = payload.length } = {}) {
    return {
        tag_name: `v${version}`,
        body: '- 修复绿色版更新\n- 新增进度条',
        assets: [
            { name: `Dragon-Platform-Setup-${version}.exe`, browser_download_url: 'https://example.invalid/setup.exe', size: 1 },
            { name: `Dragon-Platform-Portable-${version}.exe`, browser_download_url: 'https://example.invalid/portable.exe', size, digest }
        ]
    };
}
function fakeFetch({ release = releaseJson(), body = payload, chunk = 4096, status = 200 } = {}) {
    const calls = [];
    const impl = async (url, init) => {
        calls.push({ url, init });
        if (url.includes('api.github.com')) return { ok: status < 400, status, json: async () => release };
        let offset = 0;
        return {
            ok: true, status: 200, headers: { get: name => (name === 'content-length' ? String(body.length) : null) },
            body: { getReader: () => ({ read: async () => (offset >= body.length ? { done: true } : { done: false, value: new Uint8Array(body.subarray(offset, (offset += chunk))) }) }) }
        };
    };
    impl.calls = calls;
    return impl;
}
function setup(overrides = {}) {
    const dir = tmp(), userData = tmp();
    const exePath = path.join(dir, 'Dragon-Platform-Portable-1.0.546.exe');
    fs.writeFileSync(exePath, 'old build');
    const statuses = [], spawns = [];
    let quits = 0;
    const updater = createPortableUpdater({
        exePath, currentVersion: '1.0.546', releaseUrl: RELEASE_URL, userDataDir: userData,
        fetchImpl: fakeFetch(overrides.fetch), onStatus: s => statuses.push(s),
        spawnImpl: (file, args, options) => { spawns.push({ file, args, options }); return { unref() {} }; },
        quit: () => { quits += 1; }, pid: 111, ppid: 222, ...(overrides.updater || {})
    });
    return { dir, userData, exePath, statuses, spawns, updater, quits: () => quits };
}

test('versions compare numerically, ignoring a leading v', () => {
    assert.equal(compareVersions('v1.0.600', '1.0.546'), 1);
    assert.equal(compareVersions('1.0.546', '1.0.546'), 0);
    assert.equal(compareVersions('1.0.99', '1.0.546'), -1);
    assert.equal(compareVersions('2.0.0', '1.99.99'), 1);
});

test('check reads the latest GitHub release and offers the portable asset with its notes', async () => {
    const { updater, statuses } = setup();
    await updater.check();
    assert.deepEqual(statuses.map(s => s.state), ['checking', 'available']);
    assert.equal(statuses[1].latestVersion, '1.0.600');
    assert.match(statuses[1].releaseNotes, /新增进度条/);
    assert.equal(updater.release.url, 'https://example.invalid/portable.exe', 'portable asset, not the installer');
    assert.equal(updater.release.sha256, sha);
});

test('check reports up to date when the release is not newer or has no portable build, and throws on HTTP errors', async () => {
    for (const release of [releaseJson({ version: '1.0.546' }), { tag_name: 'v9.0.0', assets: [{ name: 'Dragon-Platform-Setup-9.0.0.exe' }] }]) {
        const { updater, statuses } = setup({ fetch: { release } });
        await updater.check();
        assert.equal(statuses.at(-1).state, 'not-available');
        await assert.rejects(updater.download(), /先检查/);
    }
    const { updater } = setup({ fetch: { status: 403 } });
    await assert.rejects(updater.check(), /HTTP 403/);
});

test('download streams into the update cache with rising progress and verifies the hash', async () => {
    const { updater, statuses, userData } = setup();
    await updater.check();
    const file = await updater.download();
    assert.equal(file, path.join(userData, 'portable-updates', 'Dragon-Platform-Portable-1.0.600.update.exe'));
    assert.deepEqual(fs.readFileSync(file), payload);
    assert.equal(fs.existsSync(`${file}.part`), false);
    const progress = statuses.filter(s => s.state === 'downloading').map(s => s.progress);
    assert.ok(progress.length > 5, 'several progress updates');
    assert.deepEqual(progress, [...progress].sort((a, b) => a - b), 'progress never goes backwards');
    assert.ok(progress.at(-1) <= 99);
    const done = statuses.at(-1);
    assert.equal(done.state, 'downloaded');assert.equal(done.progress, 100);assert.equal(done.transferred, payload.length);
});

test('a corrupted or truncated download is rejected and removed', async () => {
    for (const release of [releaseJson({ digest: `sha256:${'0'.repeat(64)}` }), releaseJson({ size: payload.length + 1, digest: '' })]) {
        const { updater, userData } = setup({ fetch: { release } });
        await updater.check();
        await assert.rejects(updater.download(), /校验失败/);
        assert.deepEqual(fs.readdirSync(path.join(userData, 'portable-updates')), [], 'no partial or staged file left');
        assert.throws(() => updater.install(), /尚未下载完成/);
    }
});

// 真实 HTTP 服务：先跳转（GitHub 也这样），再按 plan 决定每次连接断在哪里、是否支持续传
async function releaseServer(plan) {
    const ranges = [];
    const server = require('node:http').createServer((req, res) => {
        if (req.url === '/portable.exe') return res.writeHead(302, { Location: '/blob' }).end();
        const step = plan[Math.min(ranges.length, plan.length - 1)];
        ranges.push(req.headers.range || '');
        if (step.status) return res.writeHead(step.status).end();
        const from = step.ignoreRange ? 0 : Number(/^bytes=(\d+)-/.exec(req.headers.range || '')?.[1] || 0);
        const body = payload.subarray(from);
        res.writeHead(from ? 206 : 200, { 'Content-Length': body.length, ...(from ? { 'Content-Range': `bytes ${from}-${payload.length - 1}/${payload.length}` } : {}) });
        if (step.send === undefined) return res.end(body);
        res.write(body.subarray(0, step.send));
        if (!step.hang) setTimeout(() => res.destroy(), 30);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/portable.exe`;
    const release = releaseJson();
    release.assets[1].browser_download_url = url;
    const realFetch = globalThis.dragonTestFetch || fetch;
    const fetchImpl = (target, init) => (target.includes('api.github.com') ? Promise.resolve({ ok: true, status: 200, json: async () => release }) : realFetch(target, init));
    return { ranges, release, fetchImpl, close: () => { server.closeAllConnections(); server.close(); } };
}

test('a dropped or stalled download reconnects and continues from where it stopped', async () => {
    const server = await releaseServer([{ send: 10000 }, { send: 5000, hang: true }, { status: 503 }, {}]);
    try {
        const { updater, statuses } = setup({ updater: { fetchImpl: server.fetchImpl, sleep: async () => {}, stallMs: 300 } });
        await updater.check();
        const file = await updater.download();
        assert.deepEqual(fs.readFileSync(file), payload);
        assert.deepEqual(server.ranges, ['', 'bytes=10000-', 'bytes=15000-', 'bytes=15000-']);
        assert.ok(statuses.some(item => /重新连接/.test(item.message)));
        const progress = statuses.filter(item => item.state === 'downloading').map(item => item.progress);
        assert.deepEqual(progress, [...progress].sort((a, b) => a - b), 'progress never goes backwards');
    } finally { server.close(); }
});

test('progress survives a restart, and a server without range support starts over cleanly', async () => {
    const server = await releaseServer([{ send: 12000 }, { status: 503 }]);
    const options = { updater: { fetchImpl: server.fetchImpl, sleep: async () => {} } };
    const first = setup(options);
    try {
        await first.updater.check();
        await assert.rejects(first.updater.download(), /HTTP 503.*已保留下载进度/);
    } finally { server.close(); }
    const part = path.join(first.userData, 'portable-updates', 'Dragon-Platform-Portable-1.0.600.update.exe.part');
    assert.equal(fs.statSync(part).size, 12000);
    fs.writeFileSync(path.join(path.dirname(part), 'Dragon-Platform-Portable-1.0.599.update.exe.part'), 'old');
    for (const [plan, range] of [[{}, 'bytes=12000-'], [{ ignoreRange: true }, 'bytes=12000-']]) {
        fs.writeFileSync(part, payload.subarray(0, 12000));
        const next = await releaseServer([plan]);
        try {
            const { updater } = setup({ updater: { fetchImpl: next.fetchImpl, userDataDir: first.userData } });
            await updater.check();
            const file = await updater.download();
            assert.deepEqual(fs.readFileSync(file), payload);
            assert.deepEqual(next.ranges, [range]);
            assert.deepEqual(fs.readdirSync(path.dirname(part)), [path.basename(file)], 'parts of other versions are gone');
        } finally { next.close(); }
    }
});

test('a missing file fails at once instead of retrying', async () => {
    const server = await releaseServer([{ status: 404 }]);
    try {
        const { updater } = setup({ updater: { fetchImpl: server.fetchImpl } });
        await updater.check();
        await assert.rejects(updater.download(), /HTTP 404/);
        assert.equal(server.ranges.length, 1);
    } finally { server.close(); }
});

test('updates from a legacy chained EXE name use only the next release name for staging', async () => {
    const exePath = path.join(tmp(), 'Dragon-Platform-Portable-1.0.400.update-1.0.546.update.exe');
    fs.writeFileSync(exePath, 'old build');
    const { updater, userData, spawns } = setup({ updater: { exePath } });
    await updater.check();
    assert.equal(await updater.download(), path.join(userData, 'portable-updates', 'Dragon-Platform-Portable-1.0.600.update.exe'));
    updater.install();
    const result = completePortableSwap({ argv: spawns[0].args, selfPath: spawns[0].file, alive: () => false });
    assert.deepEqual(result, { swapped: true, target: exePath });
    assert.deepEqual(fs.readFileSync(exePath), payload);
});

test('install launches the staged EXE detached with the pids to wait for and the original path, then quits', async () => {
    const { updater, spawns, exePath, statuses, quits } = setup();
    await updater.check();
    await updater.download();
    updater.install();
    assert.equal(statuses.at(-1).state, 'installing');
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].file, updater.downloadedPath);
    assert.equal(spawns[0].options.detached, true);
    assert.ok(spawns[0].args.includes(`${WAIT_ARG}111,222`), 'waits for the app and its NSIS launcher');
    const swap = spawns[0].args.find(arg => arg.startsWith(SWAP_ARG));
    assert.equal(Buffer.from(swap.slice(SWAP_ARG.length), 'base64url').toString(), exePath);
    assert.equal(quits(), 1);
});

test('the new build waits for the old processes, then replaces the original EXE and keeps the old one aside', () => {
    const dir = tmp();
    const target = path.join(dir, 'Dragon Claw 绿色版.exe'), self = path.join(dir, 'Dragon-Platform-Portable-1.0.600.update.exe');
    fs.writeFileSync(target, 'old build');fs.writeFileSync(self, 'new build');
    let polls = 0;
    const result = completePortableSwap({
        argv: ['app', `${WAIT_ARG}111,222`, `${SWAP_ARG}${Buffer.from(target).toString('base64url')}`], selfPath: self,
        alive: pid => { polls += 1; return polls <= 4 && pid === 111; }, sleep: () => {}
    });
    assert.deepEqual(result, { swapped: true, target });
    assert.ok(polls > 2, 'waited while the old app was alive');
    assert.equal(fs.readFileSync(target, 'utf8'), 'new build');
    assert.equal(fs.readFileSync(`${target}.old`, 'utf8'), 'old build');
    // Ordinary launches and self-targets do nothing.
    assert.equal(completePortableSwap({ argv: ['app'], selfPath: self }), null);
    assert.equal(completePortableSwap({ argv: ['app', `${SWAP_ARG}${Buffer.from(self).toString('base64url')}`], selfPath: self, alive: () => false }).swapped, false);
});

test('a timeout leaves the original EXE untouched while an old process is still running', () => {
    const dir = tmp();
    const target = path.join(dir, 'Dragon.exe'), selfPath = path.join(dir, 'cached.exe');
    fs.writeFileSync(target, 'old build');
    fs.writeFileSync(selfPath, 'new build');
    let waited = 0;
    const result = completePortableSwap({
        argv: [`${WAIT_ARG}111`, `${SWAP_ARG}${Buffer.from(target).toString('base64url')}`],
        selfPath, alive: () => true, sleep: ms => { waited += ms; }, limitMs: 1050
    });
    assert.equal(waited, 1050);
    assert.deepEqual(result, { swapped: false, target, stage: 'wait', code: 'ETIMEDOUT', error: '等待旧进程退出超时' });
    assert.equal(fs.readFileSync(target, 'utf8'), 'old build');
    assert.deepEqual(fs.readdirSync(dir).sort(), ['Dragon.exe', 'cached.exe']);
});

test('a transient sharing conflict during rename is retried', () => {
    const dir = tmp();
    const target = path.join(dir, 'Dragon.exe'), selfPath = path.join(dir, 'cached.exe');
    fs.writeFileSync(target, 'old build');
    fs.writeFileSync(selfPath, 'new build');
    let retries = 0;
    const fsImpl = { ...fs, renameSync(source, destination) {
        if (source === target && retries < 2) throw Object.assign(new Error('file in use'), { code: 'EBUSY' });
        fs.renameSync(source, destination);
    } };
    const result = completePortableSwap({
        argv: [`${SWAP_ARG}${Buffer.from(target).toString('base64url')}`],
        selfPath, fsImpl, sleep: () => { retries += 1; }
    });
    assert.equal(retries, 2);
    assert.deepEqual(result, { swapped: true, target });
    assert.equal(fs.readFileSync(target, 'utf8'), 'new build');
});

test('a failed replacement restores the original EXE and can be retried', () => {
    const dir = tmp();
    const target = path.join(dir, 'Dragon.exe'), selfPath = path.join(dir, 'cached.exe');
    fs.writeFileSync(target, 'old build');
    fs.writeFileSync(selfPath, 'new build');
    const options = { argv: [`${SWAP_ARG}${Buffer.from(target).toString('base64url')}`], selfPath, alive: () => false, sleep: () => {} };
    const fsImpl = { ...fs, renameSync(source, destination) {
        if (source.endsWith('.part')) throw Object.assign(new Error('access denied'), { code: 'EACCES' });
        fs.renameSync(source, destination);
    } };
    assert.deepEqual(completePortableSwap({ ...options, fsImpl }), { swapped: false, target, stage: 'replace', code: 'EACCES', error: 'access denied' });
    assert.equal(fs.readFileSync(target, 'utf8'), 'old build');
    assert.deepEqual(fs.readdirSync(dir).sort(), ['Dragon.exe', 'cached.exe']);
    assert.deepEqual(completePortableSwap(options), { swapped: true, target });
    assert.equal(fs.readFileSync(target, 'utf8'), 'new build');
});

test('cleanup removes the target backup and cached files while preserving running and neighboring EXEs', () => {
    const dir = tmp(), userData = tmp();
    const exe = path.join(dir, 'Dragon-Platform-Portable-1.0.546.exe');
    for (const name of ['Dragon-Platform-Portable-1.0.546.exe', 'Dragon-Platform-Portable-1.0.546.exe.old', 'Dragon-Platform-Portable-1.0.600.update.exe', 'Dragon-Platform-Portable-1.0.600.update.exe.part', 'notes.txt']) fs.writeFileSync(path.join(dir, name), 'x');
    const cacheDir = path.join(userData, 'portable-updates');
    const runningExePath = path.join(cacheDir, 'Dragon-Platform-Portable-1.0.600.update.exe');
    const cachedPart = path.join(cacheDir, 'Dragon-Platform-Portable-1.0.650.update.exe.part');
    fs.mkdirSync(cacheDir);
    fs.writeFileSync(runningExePath, 'x');
    fs.writeFileSync(cachedPart, 'x');
    assert.deepEqual(cleanupPortableLeftovers({ exePath: `${exe}.none`, runningExePath, userDataDir: userData }), [], 'a recent partial download is kept so it can resume');
    fs.utimesSync(cachedPart, new Date(), new Date(Date.now() - 8 * 24 * 3600e3));
    const removed = cleanupPortableLeftovers({ exePath: exe, runningExePath, userDataDir: userData });
    assert.deepEqual(removed.sort(), [`${exe}.old`, cachedPart].sort());
    assert.ok(fs.existsSync(exe));
    assert.ok(fs.existsSync(runningExePath));
    assert.ok(fs.existsSync(path.join(dir, 'Dragon-Platform-Portable-1.0.600.update.exe')));
    assert.deepEqual(cleanupPortableLeftovers({ exePath: exe, userDataDir: userData }), [runningExePath]);
});

test('every root module electron-main.js requires is packaged (a missing file once broke 1.0.544)', () => {
    const root = path.join(__dirname, '..');
    const main = fs.readFileSync(path.join(root, 'electron-main.js'), 'utf8');
    const files = require('../package.json').build.files;
    const rootModules = [...new Set([...main.matchAll(/require\('\.\/([\w.-]+?)(?:\.js)?'\)/g)].map(m => `${m[1]}.js`))];
    assert.ok(rootModules.includes('desktop-portable-updater.js'));
    for (const file of rootModules) {
        assert.ok(fs.existsSync(path.join(root, file)), `${file} exists`);
        assert.ok(files.includes(file), `${file} is listed in package.json build.files`);
    }
});

test('a portable copy started straight from its unpack folder is recognised and points back to the original exe', () => {
    const { detectExtractedPortable, rememberPortableExe, rememberedPortableExe, extractedPortableHint } = require('../desktop-portable-updater');
    const resources = tmp();
    const base = { platform: 'win32', packaged: true, portableEnv: '', resourcesPath: resources };
    assert.equal(detectExtractedPortable(base), true, '没有启动器环境变量、也没有 app-update.yml → 绕过启动器运行');
    assert.equal(detectExtractedPortable({ ...base, portableEnv: 'C:\\Apps\\Dragon-Platform-Portable-1.0.700.exe' }), false);
    assert.equal(detectExtractedPortable({ ...base, platform: 'darwin' }), false);
    assert.equal(detectExtractedPortable({ ...base, packaged: false }), false);
    fs.writeFileSync(path.join(resources, 'app-update.yml'), 'provider: github');
    assert.equal(detectExtractedPortable(base), false, '安装版有 app-update.yml，照常走 electron-updater');

    const userData = tmp();
    assert.equal(rememberedPortableExe(userData), '');
    assert.match(extractedPortableHint(''), /Dragon-Platform-Portable-x\.x\.x\.exe/);
    const exe = path.join(tmp(), 'Dragon-Platform-Portable-1.0.700.exe');
    fs.writeFileSync(exe, 'MZ');
    rememberPortableExe(userData, exe);
    assert.equal(rememberedPortableExe(userData), exe);
    assert.ok(extractedPortableHint(exe).includes(exe), '提示里给出原 EXE 的完整路径');
    fs.unlinkSync(exe);
    assert.equal(rememberedPortableExe(userData), '', '原文件已被移走时不再给出过期路径');
});

test('electron-main checks versions but never downloads for an extracted portable copy, and keeps file paths in errors', () => {
    const main = fs.readFileSync(path.join(__dirname, '../electron-main.js'), 'utf8');
    assert.match(main, /const isExtractedPortable = portableHelpers\.detectExtractedPortable\(/);
    assert.match(main, /if \(isExtractedPortable\) return runExtractedPortableCheck\(\);/);
    assert.match(main, /if \(isExtractedPortable\) return extractedPortableBlocked\(\);/);
    assert.match(main, /rememberPortableExe\(userDataPath, portableExePath\)/);
    assert.match(main, /state: 'portable-manual'/);
    assert.match(main, /ENOENT\|EACCES/);
    const api = fs.readFileSync(path.join(__dirname, '../frontend/js/shared/api.js'), 'utf8');
    assert.match(api, /function statusDetail\(next\)/);
});
