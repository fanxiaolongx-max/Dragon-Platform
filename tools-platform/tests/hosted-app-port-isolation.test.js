const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'hosted-port-isolation-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
fs.mkdirSync(process.env.TOOLS_DATA_DIR, { recursive: true });

const runtime = require('../backend/models/hosted-apps/runtime');
const proxy = require('../backend/models/hosted-apps/proxy');
const appPackage = require('../backend/models/hosted-apps/package');
const tenant = require('../backend/models/tenant-context');
const JSZip = require('jszip');

test.after(() => {
    runtime.shutdownAll();
    fs.rmSync(sandbox, { recursive: true, force: true });
});

async function zipOf(files) {
    const zip = new JSZip();
    for (const [name, content] of Object.entries(files)) zip.file(name, content);
    return zip.generateAsync({ type: 'nodebuffer' });
}

test('reservePort atomically avoids duplicate ports under concurrency and skips already-listening ports', async () => {
    const occupiedServer = net.createServer();
    await new Promise(resolve => occupiedServer.listen(0, '127.0.0.1', resolve));
    const occupiedPort = occupiedServer.address().port;

    const freeA = await runtime.freePort();
    const freeB = await runtime.freePort();
    const freeC = await runtime.freePort();
    // 模拟 Windows 短时间内反复分配出同一个已关闭或已监听端口的场景
    const sequence = [occupiedPort, freeA, freeA, freeB, freeA, freeB, freeC];
    let index = 0;
    const probePort = async () => sequence[index++] || runtime.freePort();

    let reserved = [];
    try {
        assert.equal(await runtime.isPortOccupied(occupiedPort), true);
        reserved = await Promise.all([
            runtime.reservePort(new Set(), { probePort }),
            runtime.reservePort(new Set(), { probePort }),
            runtime.reservePort(new Set(), { probePort })
        ]);
        assert.equal(new Set(reserved).size, 3, 'concurrent reservations must never share a port');
        assert.ok(!reserved.includes(occupiedPort), 'must skip port with an active listener');
    } finally {
        reserved.forEach(port => runtime.releasePort(port));
        await new Promise(resolve => occupiedServer.close(resolve));
    }
});

test('probeHealthWithIdentity rejects responses from another app even on HTTP 200 or 404', async () => {
    const server = http.createServer((req, res) => {
        if (req.url === '/health') {
            res.writeHead(200, {
                [runtime.HOST_SLUG_HEADER]: 'aiops-report',
                [runtime.HOST_INSTANCE_HEADER]: 'inst-report-1'
            });
            return res.end('ok');
        }
        res.writeHead(404, {
            [runtime.HOST_SLUG_HEADER]: 'aiops-report',
            [runtime.HOST_INSTANCE_HEADER]: 'inst-report-1'
        });
        res.end('not found');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
        // 正确应用与实例 → 通过
        const ok = await runtime.probeHealthWithIdentity(port, '/health', {
            expectedSlug: 'aiops-report',
            expectedInstance: 'inst-report-1'
        });
        assert.equal(ok.ok, true);
        assert.equal(ok.mismatch, false);

        // 其他应用（如 aiops-risk / hostedapptestkit）命中 aiops-report 的端口 → 即使 200 或 404 也必须判为 mismatch
        const riskOnReport = await runtime.probeHealthWithIdentity(port, '/health', {
            expectedSlug: 'aiops-risk',
            expectedInstance: 'inst-risk-1'
        });
        assert.equal(riskOnReport.ok, false);
        assert.equal(riskOnReport.mismatch, true);
        assert.equal(riskOnReport.actualSlug, 'aiops-report');

        const testkit404 = await runtime.probeHealthWithIdentity(port, '/api/healthz', {
            expectedSlug: 'hostedapptestkit',
            expectedInstance: 'inst-kit-1'
        });
        assert.equal(testkit404.ok, false);
        assert.equal(testkit404.mismatch, true);
        assert.equal(testkit404.statusCode, 404);

        // 旧实例（残留孤儿进程）→ instance 不匹配，也必须拒绝
        const staleInstance = await runtime.probeHealthWithIdentity(port, '/health', {
            expectedSlug: 'aiops-report',
            expectedInstance: 'inst-report-2'
        });
        assert.equal(staleInstance.ok, false);
        assert.equal(staleInstance.mismatch, true);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test('proxy strips internal host identity headers and blocks cross-app port hijacking with auto-restart', async () => {
    await tenant.runWithTenant('default', async () => {
        const inspected = await appPackage.inspectArchive(await zipOf({
            'requirements.txt': 'uvicorn\n',
            'main.py': 'from fastapi import FastAPI\napp = FastAPI()\n'
        }));
        runtime.createApp('aiops-risk', inspected, { name: 'AiOps-Risk' });
    });

    let upstreamSlug = 'aiops-risk';
    let upstreamInstance = 'inst-risk-ok';
    const upstream = http.createServer((req, res) => {
        res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            [runtime.HOST_SLUG_HEADER]: upstreamSlug,
            [runtime.HOST_INSTANCE_HEADER]: upstreamInstance
        });
        res.end(`<!doctype html><html><head><title>${upstreamSlug}</title></head><body>${upstreamSlug}</body></html>`);
    });
    await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamPort = upstream.address().port;

    const proxyServer = http.createServer((req, res) => {
        req.url = req.url.replace(/^\/apps/, '');
        return proxy.handler(req, res);
    });
    await new Promise(resolve => proxyServer.listen(0, '127.0.0.1', resolve));
    const proxyPort = proxyServer.address().port;

    const originalTarget = runtime.target;
    const originalRestart = runtime.restart;
    const restarted = [];
    runtime.target = slug => (slug === 'aiops-risk'
        ? { port: upstreamPort, secret: 'sec', instanceId: 'inst-risk-ok' }
        : null);
    runtime.restart = async slug => { restarted.push(slug); };

    try {
        const { token } = proxy.issueToken({ tenantId: 'default', slug: 'aiops-risk', username: 'admin', role: 'admin' });
        const base = `http://127.0.0.1:${proxyPort}/apps/aiops-risk/~${token}`;

        // 身份匹配：正常返回并剥离内部身份头
        const okRes = await fetch(`${base}/`);
        assert.equal(okRes.status, 200);
        assert.equal(okRes.headers.get(runtime.HOST_SLUG_HEADER), null);
        assert.equal(okRes.headers.get(runtime.HOST_INSTANCE_HEADER), null);
        assert.match(await okRes.text(), /aiops-risk/);
        assert.deepEqual(restarted, []);

        // 模拟端口串台：上游返回的实际上是 aiops-report → 代理拒绝并返回 502，同时触发自愈重启
        upstreamSlug = 'aiops-report';
        upstreamInstance = 'inst-report-wrong';
        const badHtml = await fetch(`${base}/`);
        assert.equal(badHtml.status, 502);
        const badHtmlBody = await badHtml.text();
        assert.doesNotMatch(badHtmlBody, /aiops-report/);
        assert.match(badHtmlBody, /实例不匹配|自动恢复/);
        assert.deepEqual(restarted, ['aiops-risk']);

        const badApi = await fetch(`${base}/api/status`);
        assert.equal(badApi.status, 502);
        const badJson = await badApi.json();
        assert.equal(badJson.code, 502);
        assert.match(badJson.error, /实例校验不匹配/);
    } finally {
        runtime.target = originalTarget;
        runtime.restart = originalRestart;
        await new Promise(resolve => proxyServer.close(resolve));
        await new Promise(resolve => upstream.close(resolve));
        await tenant.runWithTenant('default', () => runtime.removeApp('aiops-risk'));
    }
});

test('HOST_SOURCE enforces Windows SO_EXCLUSIVEADDRUSE and injects identity headers in both ASGI and WSGI paths', () => {
    assert.match(runtime.HOST_SOURCE, /SO_EXCLUSIVEADDRUSE/);
    assert.match(runtime.HOST_SOURCE, new RegExp(`_BIND_CONFLICT_EXIT_CODE\\s*=\\s*${runtime.BIND_CONFLICT_EXIT_CODE}`));
    assert.match(runtime.HOST_SOURCE, /x-platform-host-slug/);
    assert.match(runtime.HOST_SOURCE, /x-platform-host-instance/);
    assert.match(runtime.HOST_SOURCE, /server\.run\(sockets=\[_sock\]\)|_active_server\.run\(sockets=\[_sock\]\)/);
});

test('HOST_SOURCE runner emits identity headers for ASGI/WSGI, exits 48 on port conflict, and stops on stdin EOF', async (t) => {
    const repoVenvPy = path.join(__dirname, '../backend/data/hosted-apps/hostedapptestkit/venv',
        process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    if (!fs.existsSync(repoVenvPy)) {
        t.skip('no local hosted-app uvicorn venv available');
        return;
    }

    const workDir = fs.mkdtempSync(path.join(sandbox, 'host-py-'));
    const hostFile = path.join(workDir, '_platform_host.py');
    fs.writeFileSync(hostFile, runtime.HOST_SOURCE, 'utf8');
    fs.writeFileSync(path.join(workDir, 'asgi_demo.py'), [
        'async def app(scope, receive, send):',
        '    if scope["type"] == "lifespan":',
        '        while True:',
        '            msg = await receive()',
        '            if msg["type"] == "lifespan.startup":',
        '                await send({"type": "lifespan.startup.complete"})',
        '            elif msg["type"] == "lifespan.shutdown":',
        '                await send({"type": "lifespan.shutdown.complete"})',
        '                return',
        '    await send({"type": "http.response.start", "status": 200, "headers": [(b"content-type", b"text/plain")]})',
        '    await send({"type": "http.response.body", "body": b"hello-asgi"})'
    ].join('\n'));
    fs.writeFileSync(path.join(workDir, 'wsgi_demo.py'), [
        'def app(environ, start_response):',
        '    start_response("200 OK", [("Content-Type", "text/plain")])',
        '    return [b"hello-wsgi"]'
    ].join('\n'));

    const startHost = (extraEnv) => spawn(repoVenvPy, [hostFile], {
        cwd: workDir,
        env: { ...process.env, HOST: '127.0.0.1', ...extraEnv },
        stdio: ['pipe', 'pipe', 'pipe']
    });

    const portAsgi = await runtime.freePort();
    const procAsgi = startHost({
        PORT: String(portAsgi),
        PLATFORM_APP_SLUG: 'demo-asgi',
        PLATFORM_HOST_INSTANCE: 'inst-asgi-1',
        PLATFORM_APP_ENTRY: 'asgi_demo:app',
        PLATFORM_APP_FACTORY: '0',
        PLATFORM_APP_INTERFACE: 'asgi'
    });
    const portWsgi = await runtime.freePort();
    const procWsgi = startHost({
        PORT: String(portWsgi),
        PLATFORM_APP_SLUG: 'demo-wsgi',
        PLATFORM_HOST_INSTANCE: 'inst-wsgi-1',
        PLATFORM_APP_ENTRY: 'wsgi_demo:app',
        PLATFORM_APP_FACTORY: '0',
        PLATFORM_APP_INTERFACE: 'wsgi'
    });

    try {
        const waitReady = async (port, slug, inst) => {
            const deadline = Date.now() + 10000;
            while (Date.now() < deadline) {
                const probe = await runtime.probeHealthWithIdentity(port, '/', { expectedSlug: slug, expectedInstance: inst });
                if (probe.ok) return probe;
                await new Promise(r => setTimeout(r, 150));
            }
            throw new Error(`host ${slug} failed to become ready on ${port}`);
        };
        await Promise.all([
            waitReady(portAsgi, 'demo-asgi', 'inst-asgi-1'),
            waitReady(portWsgi, 'demo-wsgi', 'inst-wsgi-1')
        ]);

        // 同端口再起第二个宿主进程：必须以 BIND_CONFLICT_EXIT_CODE (48) 立即退出，而不是静默共用端口
        const conflictProc = startHost({
            PORT: String(portAsgi),
            PLATFORM_APP_SLUG: 'demo-conflict',
            PLATFORM_HOST_INSTANCE: 'inst-conflict-1',
            PLATFORM_APP_ENTRY: 'asgi_demo:app',
            PLATFORM_APP_FACTORY: '0',
            PLATFORM_APP_INTERFACE: 'asgi'
        });
        const conflictCode = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => { conflictProc.kill('SIGKILL'); reject(new Error('conflict process did not exit')); }, 5000);
            conflictProc.once('exit', code => { clearTimeout(timer); resolve(code); });
        });
        assert.equal(conflictCode, runtime.BIND_CONFLICT_EXIT_CODE);

        // 关闭 stdin 后宿主进程优雅退出并释放端口
        const exited = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('procAsgi did not exit on stdin EOF')), 5000);
            procAsgi.once('exit', code => { clearTimeout(timer); resolve(code); });
        });
        procAsgi.stdin.end();
        await exited;
        assert.equal(await runtime.isPortOccupied(portAsgi), false);
    } finally {
        for (const p of [procAsgi, procWsgi]) {
            try { p.stdin.end(); } catch (_) {}
            if (p.exitCode === null) { try { p.kill('SIGKILL'); } catch (_) {} }
        }
    }
});
