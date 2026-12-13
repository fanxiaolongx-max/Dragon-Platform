const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { createRpc } = require('../desktop-backend/rpc');
const { createFetchServer, createBridgedFetch } = require('../desktop-backend/fetch-bridge');
const { createBrowserServer, createRemoteBrowserController } = require('../desktop-backend/browser-bridge');
const { createBackendSupervisor, createLineSplitter } = require('../desktop-backend/supervisor');
const { resolveBackendMode, writeBackendMode, normalizeMode } = require('../desktop-backend/mode');
const { prepareVaultKey } = require('../desktop-backend/vault-key');
const link = require('../desktop-backend/link');

const root = path.join(__dirname, '..');
const tick = () => new Promise(resolve => setImmediate(resolve));

// 两个 RPC 端点用异步队列相连（模拟进程间消息，结构化克隆）
function pair({ mainHandlers = {}, childHandlers = {}, onMainEvent, onChildEvent, onChildStream } = {}) {
    const ends = {};
    const deliver = (target, message) => setImmediate(() => ends[target].receive(structuredClone(message)));
    ends.main = createRpc({ post: message => deliver('child', message), handlers: mainHandlers, onEvent: (...args) => onMainEvent?.(...args) });
    ends.child = createRpc({ post: message => deliver('main', message), handlers: childHandlers, onEvent: (...args) => onChildEvent?.(...args), onStream: message => onChildStream?.(message) });
    return ends;
}

test('rpc: 调用、错误、事件和断开', async () => {
    const events = [];
    const { main, child } = pair({
        mainHandlers: {
            add: (a, b) => a + b,
            fail: () => { const error = new Error('坏了'); error.code = 'BAD'; error.statusCode = 418; throw error; },
            bytes: () => Buffer.from('jpeg')
        },
        onMainEvent: (name, payload) => events.push([name, payload])
    });
    assert.equal(await child.call('add', [2, 3]), 5);
    await assert.rejects(child.call('fail'), error => error.message === '坏了' && error.code === 'BAD' && error.statusCode === 418);
    await assert.rejects(child.call('missing'), /未知的 RPC 方法/);
    assert.equal(Buffer.from(await child.call('bytes')).toString(), 'jpeg');
    child.emit('desktop.language', 'en-US');
    await tick(); await tick();
    assert.deepEqual(events, [['desktop.language', 'en-US']]);
    const hanging = createRpc({ post: () => {} });
    const waiting = hanging.call('never');
    hanging.close('后端进程已退出');
    await assert.rejects(waiting, error => error.code === 'RPC_CLOSED');
    await assert.rejects(hanging.call('again'), error => error.code === 'RPC_CLOSED');
});

test('rpc: 超时', async () => {
    const rpc = createRpc({ post: () => {} });
    await assert.rejects(rpc.call('slow', [], { timeoutMs: 20 }), error => error.code === 'RPC_TIMEOUT');
});

test('fetch 桥: 流式响应体、请求体、头和证书选项原样转到主进程', async () => {
    const seen = [];
    let ends;
    let bridged;
    const server = createFetchServer({
        getRpc: () => ends.main,
        fetchFor: async (url, init, options) => {
            seen.push({ url, method: init.method, body: init.body, headers: init.headers, options, hasSignal: Boolean(init.signal) });
            const stream = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode('data: 1\n\n'));
                    controller.enqueue(new TextEncoder().encode('data: 2\n\n'));
                    controller.close();
                }
            });
            return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream', 'x-up': 'yes' } });
        }
    });
    ends = pair({
        mainHandlers: server.handlers,
        onMainEvent: (name, payload) => server.onEvent(name, payload),
        onChildStream: message => bridged.onStream(message)
    });
    bridged = createBridgedFetch({ rpc: ends.child, prefix: 't' });
    const response = await bridged.fetch('https://api.example.com/v1/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer k' }, body: JSON.stringify({ a: 1 })
    }, { verifySsl: true });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-up'), 'yes');
    assert.equal(response.url, 'https://api.example.com/v1/chat');
    assert.equal(await response.text(), 'data: 1\n\ndata: 2\n\n');
    assert.equal(seen[0].method, 'POST');
    assert.equal(seen[0].body, '{"a":1}');
    assert.deepEqual(seen[0].options, { verifySsl: true });
    assert.ok(seen[0].hasSignal);
    assert.ok(seen[0].headers.some(([key, value]) => key === 'authorization' && value === 'Bearer k'));
    assert.equal(bridged.openStreams(), 0);
});

test('fetch 桥: FormData 序列化为 multipart，网络错误是 TypeError，中止会通知主进程', async () => {
    let ends;
    let bridged;
    let aborted = false;
    const bodies = [];
    const server = createFetchServer({
        getRpc: () => ends.main,
        fetchFor: async (url, init) => {
            if (url.includes('fail')) throw new Error('ECONNREFUSED');
            if (url.includes('slow')) {
                return new Response(new ReadableStream({ start() {}, cancel() {} }), { status: 200 });
            }
            bodies.push({ body: Buffer.from(init.body).toString(), headers: init.headers });
            init.signal.addEventListener('abort', () => { aborted = true; });
            return new Response('ok', { status: 201 });
        }
    });
    ends = pair({
        mainHandlers: server.handlers,
        onMainEvent: (name, payload) => { server.onEvent(name, payload); if (name === 'fetch.abort') aborted = true; },
        onChildStream: message => bridged.onStream(message)
    });
    bridged = createBridgedFetch({ rpc: ends.child, prefix: 'f' });
    const form = new FormData();
    form.append('file', new Blob(['hello']), 'a.txt');
    const ok = await bridged.fetch('https://x/upload', { method: 'POST', body: form });
    assert.equal(ok.status, 201);
    assert.match(bodies[0].body, /hello/);
    assert.ok(bodies[0].headers.some(([key, value]) => key === 'content-type' && /multipart\/form-data; boundary=/.test(value)));
    await assert.rejects(bridged.fetch('https://x/fail'), error => error instanceof TypeError && /ECONNREFUSED/.test(error.cause.message));
    const controller = new AbortController();
    const slow = await bridged.fetch('https://x/slow', { signal: controller.signal });
    const reading = slow.text();
    controller.abort();
    await assert.rejects(reading, error => error.name === 'AbortError');
    await tick(); await tick();
    assert.equal(aborted, true);
    const early = new AbortController();
    early.abort();
    await assert.rejects(bridged.fetch('https://x/never', { signal: early.signal }), error => error.name === 'AbortError');
});

test('CDP 桥: 后端拿到的标签页代理能发命令、收事件、响应接管和销毁', async () => {
    const dbg = Object.assign(new EventEmitter(), { attached: false, isAttached() { return this.attached; }, attach() { this.attached = true; }, sendCommand: async (method, params) => ({ method, params }) });
    const wc = Object.assign(new EventEmitter(), { debugger: dbg, zoom: 1, setZoomFactor(level) { this.zoom = level; } });
    const tab = { id: 'dragon-tab-7', webContents: wc, closed: false, close() { this.closed = true; }, setOperatorState(value) { this.state = value; }, setOperatorHandler(handler) { this.handler = handler; } };
    const opened = [];
    let ends;
    const server = createBrowserServer({ getRpc: () => ends.main, getController: () => ({ openAgentPage: async options => { opened.push(options); return tab; } }) });
    let remote;
    const childHandlers = {};
    ends = pair({ mainHandlers: server.handlers, childHandlers, onChildEvent: (name, payload) => remote.onEvent(name, payload) });
    remote = createRemoteBrowserController({ rpc: ends.child });
    Object.assign(childHandlers, remote.handlers);

    const handle = await remote.controller.openPage({ url: 'about:blank', name: 'Dragon Claw' });
    assert.equal(handle.id, 'dragon-tab-7');
    assert.equal(opened[0].revealReason, 'automatic');
    assert.equal(dbg.attached, true);
    assert.deepEqual(await handle.webContents.debugger.sendCommand('Page.navigate', { url: 'https://example.com' }), { method: 'Page.navigate', params: { url: 'https://example.com' } });
    const messages = [];
    handle.webContents.debugger.on('message', (_event, method, params) => messages.push([method, params]));
    let domReady = 0;
    handle.webContents.on('dom-ready', () => { domReady += 1; });
    dbg.emit('message', {}, 'Page.loadEventFired', { timestamp: 1 });
    wc.emit('dom-ready');
    await tick(); await tick();
    assert.deepEqual(messages, [['Page.loadEventFired', { timestamp: 1 }]]);
    assert.equal(domReady, 1);
    const actions = [];
    handle.setOperatorHandler(action => { actions.push(action); return 'taken'; });
    assert.equal(await tab.handler('takeover'), 'taken');
    assert.deepEqual(actions, ['takeover']);
    handle.webContents.setZoomFactor(1.5);
    handle.setOperatorState({ active: true });
    handle.close();
    await tick(); await tick(); await tick();
    assert.equal(wc.zoom, 1.5);
    assert.deepEqual(tab.state, { active: true });
    assert.equal(tab.closed, true);
    let destroyed = false;
    handle.webContents.once('destroyed', () => { destroyed = true; });
    wc.emit('destroyed');
    await tick(); await tick();
    assert.equal(destroyed, true);
    await assert.rejects(handle.webContents.debugger.sendCommand('Runtime.evaluate'), /标签页已关闭/);
});

// 假的 utilityProcess：可控制退出
function fakeFork({ bootOk = true } = {}) {
    const procs = [];
    let nextPid = 100;
    const fork = (entry, args, options) => {
        const proc = new EventEmitter();
        proc.pid = nextPid++;
        proc.entry = entry;
        proc.options = options;
        proc.stdout = new EventEmitter();
        proc.stderr = new EventEmitter();
        proc.sent = [];
        proc.killed = false;
        proc.postMessage = message => {
            proc.sent.push(message);
            if (message.t === 'boot' && bootOk) setImmediate(() => proc.emit('message', { t: 'event', name: 'host.booted', payload: { pid: proc.pid } }));
            if (message.t === 'shutdown') setImmediate(() => proc.emit('exit', 0));
        };
        proc.kill = () => { proc.killed = true; setImmediate(() => proc.emit('exit', 1)); };
        procs.push(proc);
        setImmediate(() => proc.emit('spawn'));
        return proc;
    };
    return { fork, procs };
}

test('监督器: 启动传 env 和保险箱密钥、日志带前缀、崩溃后自动重启', async () => {
    const { fork, procs } = fakeFork();
    const logs = [];
    const supervisor = createBackendSupervisor({
        fork, entry: '/app/desktop-backend/host.js', env: { PORT: '5000' },
        getBootPayload: async () => ({ vault: { available: true, plaintext: 'k' } }),
        onLog: (kind, line) => logs.push([kind, line]),
        delays: [5]
    });
    supervisor.start();
    await tick(); await tick(); await tick();
    assert.equal(procs.length, 1);
    assert.equal(procs[0].options.env.PORT, '5000');
    assert.equal(procs[0].options.stdio, 'pipe');
    assert.deepEqual(procs[0].sent[0], { t: 'boot', payload: { vault: { available: true, plaintext: 'k' } } });
    assert.equal(supervisor.status.state, 'running');
    procs[0].stdout.emit('data', Buffer.from('hello\nwor'));
    procs[0].stdout.emit('data', Buffer.from('ld\n'));
    procs[0].stderr.emit('data', Buffer.from('boom\n'));
    assert.ok(logs.some(([kind, line]) => kind === 'out' && line === '[Backend] hello'));
    assert.ok(logs.some(([kind, line]) => kind === 'out' && line === '[Backend] world'));
    assert.ok(logs.some(([kind, line]) => kind === 'error' && line === '[Backend] boom'));
    procs[0].emit('exit', 9);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(procs.length, 2, 'restarted after crash');
    assert.equal(supervisor.status.restarts, 1);
    assert.equal(supervisor.status.lastExit.code, 9);
    assert.deepEqual(supervisor.stderrTail(), ['boom']);
    await supervisor.stop();
    assert.equal(supervisor.status.state, 'stopped');
    assert.equal(procs.length, 2, 'stop does not restart');
});

test('监督器: 短时间内连续崩溃后停止重启并上报', async () => {
    const { fork, procs } = fakeFork();
    let gaveUp = null;
    const supervisor = createBackendSupervisor({ fork, entry: 'x', env: {}, delays: [1], maxCrashes: 3, onGiveUp: info => { gaveUp = info; } });
    supervisor.start();
    for (let i = 0; i < 3; i++) {
        await new Promise(resolve => setTimeout(resolve, 15));
        procs[procs.length - 1].emit('exit', 1);
    }
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(procs.length, 3);
    assert.equal(supervisor.status.state, 'failed');
    assert.equal(gaveUp.crashes, 3);
    supervisor.resetCrashes();
    await supervisor.restart();
    await tick();
    assert.equal(procs.length, 4);
});

test('监督器: 进程在加载 server.js 前就退出时交给上层兜底（不再自动重启）', async () => {
    const { fork, procs } = fakeFork({ bootOk: false });
    const failures = [];
    const supervisor = createBackendSupervisor({ fork, entry: 'x', env: {}, delays: [1], onBootFailure: info => { failures.push(info); return true; } });
    supervisor.start();
    await tick(); await tick();
    procs[0].emit('exit', 3);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(failures.length, 1);
    assert.equal(failures[0].reason, 'exit-before-boot');
    assert.equal(procs.length, 1);
    const throwing = createBackendSupervisor({ fork: () => { throw new Error('no utility'); }, entry: 'x', env: {}, onBootFailure: info => { failures.push(info); return true; } });
    assert.equal(throwing.start(), null);
    assert.equal(failures[1].reason, 'fork-failed');
});

test('监督器: 不响应退出指令时强制结束', async () => {
    const procs = [];
    const fork = () => {
        const proc = new EventEmitter();
        proc.pid = 1; proc.postMessage = () => {}; proc.kill = () => setImmediate(() => proc.emit('exit', null));
        procs.push(proc);
        return proc;
    };
    const supervisor = createBackendSupervisor({ fork, entry: 'x', env: {}, stopTimeoutMs: 20 });
    supervisor.start();
    const exit = await supervisor.stop();
    assert.equal(exit.reason, 'stopped');
    assert.equal(supervisor.status.state, 'stopped');
});

test('行拆分：超长无换行内容也会刷出', () => {
    const lines = [];
    const split = createLineSplitter(line => lines.push(line));
    split(Buffer.from('a\r\nb\n\nc'));
    split(Buffer.from('x'.repeat(70 * 1024)));
    assert.deepEqual(lines.slice(0, 2), ['a', 'b']);
    assert.equal(lines.length, 3);
});

test('运行模式：环境变量 > 文件 > 默认独立进程', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backend-mode-'));
    const file = path.join(dir, 'backend-mode.json');
    assert.deepEqual(resolveBackendMode({ env: {}, statePath: file }), { mode: 'utility', source: 'default' });
    writeBackendMode(file, 'inprocess', { reason: 'user' });
    assert.deepEqual(resolveBackendMode({ env: {}, statePath: file }), { mode: 'inprocess', source: 'file' });
    assert.deepEqual(resolveBackendMode({ env: { TOOLS_BACKEND_MODE: 'utility' }, statePath: file }), { mode: 'utility', source: 'env' });
    assert.deepEqual(resolveBackendMode({ env: { TOOLS_BACKEND_MODE: 'bogus' }, statePath: file }), { mode: 'inprocess', source: 'file' });
    fs.writeFileSync(file, '{broken');
    assert.equal(resolveBackendMode({ env: {}, statePath: file }).mode, 'utility');
    assert.equal(normalizeMode('compat'), 'inprocess');
    assert.throws(() => writeBackendMode(file, 'nope'), /未知的后端运行模式/);
});

test('保险箱主密钥：已有封存密钥解开、首次生成封存、系统密码库不可用时不交密钥', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-key-'));
    const fakeStorage = {
        isEncryptionAvailable: () => true,
        getSelectedStorageBackend: () => 'keychain',
        encryptString: text => Buffer.from(`sealed:${text}`),
        decryptString: buffer => { const text = buffer.toString(); if (!text.startsWith('sealed:')) throw new Error('bad'); return text.slice(7); }
    };
    const created = prepareVaultKey({ safeStorage: fakeStorage, dataDir: dir });
    assert.equal(created.available, true);
    assert.equal(Buffer.from(created.plaintext, 'base64').length, 32);
    const sealed = path.join(dir, 'vault', 'master.key.sealed');
    assert.equal(fs.readFileSync(sealed, 'utf8'), `sealed:${created.plaintext}`);
    assert.equal(prepareVaultKey({ safeStorage: fakeStorage, dataDir: dir }).plaintext, created.plaintext);
    fs.writeFileSync(sealed, 'garbage');
    assert.deepEqual(prepareVaultKey({ safeStorage: fakeStorage, dataDir: dir }), { available: true, backend: 'keychain', plaintext: null });
    assert.deepEqual(prepareVaultKey({ safeStorage: { ...fakeStorage, getSelectedStorageBackend: () => 'basic_text' }, dataDir: dir }), { available: false });
    assert.deepEqual(prepareVaultKey({ safeStorage: null, dataDir: dir }), { available: false });
});

test('保险箱：后端进程用主进程交来的密钥，与 safeStorage 封存的文件互通', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-split-'));
    const fakeStorage = {
        isEncryptionAvailable: () => true,
        getSelectedStorageBackend: () => 'keychain',
        encryptString: text => Buffer.from(`sealed:${text}`),
        decryptString: buffer => buffer.toString().slice(7)
    };
    const key = prepareVaultKey({ safeStorage: fakeStorage, dataDir: dir });
    const vaultModule = require('../backend/models/password-vault');
    const childProtector = () => ({ isEncryptionAvailable: () => true, decryptString: () => key.plaintext, encryptString: () => { throw new Error('no'); } });
    const vault = vaultModule.createVault({ directory: path.join(dir, 'vault'), protector: childProtector });
    const saved = await vault.save('admin', { url: 'https://example.com/login', username: 'u1', password: 'p1' });
    const again = vaultModule.createVault({ directory: path.join(dir, 'vault'), protector: () => fakeStorage });
    const credentials = await again.credentials('admin', 'https://example.com', { id: saved.entry.id });
    assert.equal(credentials.password, 'p1');
    assert.equal(fs.existsSync(path.join(dir, 'vault', 'master.key')), false, '不会退回明文密钥');
});

test('link：默认直接用后端模块，注册远程后只走 RPC 且限定方法', async () => {
    link.configureRemote(null);
    assert.equal(link.isRemote(), false);
    assert.equal(typeof link.authSessions().getSession, 'function');
    const calls = [];
    link.configureRemote(async (name, method, args) => { calls.push([name, method, args]); return 'ok'; });
    try {
        assert.equal(await link.vault().find('admin', 'https://a'), 'ok');
        assert.equal(await link.promotions().recordCardClick({ id: 1 }), 'ok');
        assert.equal(link.authSessions().deleteSession, undefined);
        assert.deepEqual(calls, [['vault', 'find', ['admin', 'https://a']], ['promotions-desktop', 'recordCardClick', [{ id: 1 }]]]);
    } finally {
        link.configureRemote(null);
    }
});

test('主进程源码：后端在独立进程启动，保留兼容模式与托盘开关，绿色版更新等待后端进程', () => {
    const main = fs.readFileSync(path.join(root, 'electron-main.js'), 'utf8');
    assert.match(main, /resolveBackendMode\(\{ statePath: backendModeStatePath \}\)/);
    assert.match(main, /utilityProcess\.fork\(entry, args, options\)/);
    assert.match(main, /path\.join\(__dirname, 'desktop-backend', 'host\.js'\)/);
    assert.match(main, /function startBackendInProcess\(\) \{\s*configureInProcessBackend\(\);\s*require\('\.\/backend\/server\.js'\);/);
    assert.match(main, /兼容模式（后端在主进程运行，需重启）/);
    assert.match(main, /extraPids: \(\) => \(backendSupervisor && backendSupervisor\.pid \? \[backendSupervisor\.pid\] : \[\]\)/);
    assert.match(main, /TOOLS_APP_PID: String\(process\.pid\)/);
    // 独立进程模式下主进程不直接打开后端数据库
    assert.doesNotMatch(main, /require\('\.\/backend\/models\/auth-sessions-repository'\)/);
    assert.doesNotMatch(main, /require\('\.\/backend\/models\/password-vault'\)/);
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.ok(pkg.build.files.includes('desktop-backend/**/*'), '打包包含后端进程入口');
    const updater = fs.readFileSync(path.join(root, 'desktop-portable-updater.js'), 'utf8');
    assert.match(updater, /\[pid, ppid, \.\.\.others\]/);
});

test('后端进程入口：只开放清单内的方法，推广画面转回 Buffer', () => {
    const host = fs.readFileSync(path.join(root, 'desktop-backend', 'host.js'), 'utf8');
    assert.match(host, /REMOTE_MODULES\[name\]\.includes\(method\)/);
    assert.match(host, /Buffer\.from\(data\)/);
    assert.match(host, /configureProtector/);
    assert.match(host, /require\('\.\.\/backend\/server\.js'\)/);
});
