'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const {
    DEFAULT_JUMP_PORT,
    DEFAULT_JUMP_USER,
    detectJumpHint,
    parsePrivateIpsFromSshConfig
} = require('../backend/models/terminal-jump-hint');

test('detectJumpHint returns found=false immediately on non-macOS hosts', async () => {
    let called = false;
    const resWin = await detectJumpHint({
        platform: 'win32',
        allowLocalConfig: true,
        dnsLookup: async () => { called = true; return []; },
        probeTcp: async () => { called = true; return true; },
        readSshConfig: () => { called = true; return 'HostName 192.168.100.174'; }
    });
    assert.deepEqual(resWin, { found: false, platform: 'win32' });
    assert.equal(called, false);

    const resLinux = await detectJumpHint({ platform: 'linux', allowLocalConfig: true });
    assert.deepEqual(resLinux, { found: false, platform: 'linux' });
});

test('detectJumpHint resolves debian.local on macOS, prefers same-subnet IP with port 2222, and returns labops without password', async () => {
    const res = await detectJumpHint({
        platform: 'darwin',
        allowLocalConfig: false,
        networkInterfaces: () => ({
            en0: [{ address: '192.168.100.8', netmask: '255.255.255.0', family: 'IPv4', internal: false }]
        }),
        dnsLookup: async host => {
            if (host === 'debian.local') {
                return [
                    { address: '192.168.1.108', family: 4 },
                    { address: '192.168.100.189', family: 4 }
                ];
            }
            throw new Error('ENOTFOUND');
        },
        probeTcp: async (ip, port) => ip === '192.168.100.189' && (port === 2222 || port === 22)
    });

    assert.equal(res.found, true);
    assert.equal(res.platform, 'darwin');
    assert.equal(res.ip, '192.168.100.189');
    assert.equal(res.port, DEFAULT_JUMP_PORT);
    assert.equal(res.user, DEFAULT_JUMP_USER);
    assert.equal(res.source, 'mdns:debian.local');
    assert.equal(res.sameSubnet, true);
    assert.equal(res.port2222Open, true);
    assert.equal(res.port22Open, true);
    assert.equal('pass' in res, false);
    assert.equal('password' in res, false);
});

test('detectJumpHint still returns current Debian mDNS IP when port 2222 VM is stopped (port2222Open=false)', async () => {
    const res = await detectJumpHint({
        platform: 'darwin',
        allowLocalConfig: false,
        networkInterfaces: () => ({
            en0: [{ address: '192.168.100.8', netmask: '255.255.255.0', family: 'IPv4', internal: false }]
        }),
        dnsLookup: async host => host === 'debian.local' ? [{ address: '192.168.100.174', family: 4 }] : [],
        probeTcp: async (ip, port) => ip === '192.168.100.174' && port === 22
    });

    assert.equal(res.found, true);
    assert.equal(res.ip, '192.168.100.174');
    assert.equal(res.port, 2222);
    assert.equal(res.user, 'labops');
    assert.equal(res.port2222Open, false);
    assert.equal(res.port22Open, true);
});

test('detectJumpHint falls back to ~/.ssh/config only when allowed and port 2222 is open', async () => {
    const sshCfg = [
        'Host kindle',
        '    HostName 192.168.100.207',
        '    User root',
        'Host NewAPI',
        '    HostName 192.168.100.174',
        '    User root',
        'Host remote-pub',
        '    HostName 8.8.8.8'
    ].join('\n');

    assert.deepEqual(parsePrivateIpsFromSshConfig(sshCfg), ['192.168.100.207', '192.168.100.174']);

    const blocked = await detectJumpHint({
        platform: 'darwin',
        allowLocalConfig: false,
        dnsLookup: async () => { throw new Error('ENOTFOUND'); },
        readSshConfig: () => sshCfg,
        probeTcp: async () => true
    });
    assert.equal(blocked.found, false);

    // Only 192.168.100.174 has 2222 open; kindle only has 22 open and must not be chosen
    const fallback = await detectJumpHint({
        platform: 'darwin',
        allowLocalConfig: true,
        networkInterfaces: () => ({
            en0: [{ address: '192.168.100.8', netmask: '255.255.255.0', family: 'IPv4', internal: false }]
        }),
        dnsLookup: async () => { throw new Error('ENOTFOUND'); },
        readSshConfig: () => sshCfg,
        probeTcp: async (ip, port) => (ip === '192.168.100.174' && port === 2222) || (ip === '192.168.100.207' && port === 22)
    });
    assert.equal(fallback.found, true);
    assert.equal(fallback.ip, '192.168.100.174');
    assert.equal(fallback.port, 2222);
    assert.equal(fallback.user, 'labops');
    assert.equal(fallback.source, 'ssh-config');

    // If neither ssh-config host has 2222 open, do not falsely match a random SSH host
    const no2222 = await detectJumpHint({
        platform: 'darwin',
        allowLocalConfig: true,
        networkInterfaces: () => ({
            en0: [{ address: '192.168.100.8', netmask: '255.255.255.0', family: 'IPv4', internal: false }]
        }),
        dnsLookup: async () => { throw new Error('ENOTFOUND'); },
        readSshConfig: () => sshCfg,
        probeTcp: async (_ip, port) => port === 22
    });
    assert.equal(no2222.found, false);
});

test('taisha index.html has valid inline script syntax and wires Mac Debian jump auto-fill', () => {
    const htmlPath = path.join(__dirname, '..', 'backend', 'builtin-tools', 'taisha', 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    const scriptMatches = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
    assert.ok(scriptMatches.length >= 1, 'taisha/index.html should contain inline script');
    for (const m of scriptMatches) {
        assert.doesNotThrow(() => new vm.Script(m[1]), 'inline script must parse cleanly');
    }
    assert.match(html, /id="dcBtnDetectDebianJump"/);
    assert.match(html, /dcApiFetch\("\/jump-hint"\)/);
    assert.match(html, /window\.autoFillMacDebianJump\s*=\s*async function/);
    assert.match(html, /String\(hint\.user \|\| "labops"\)/);
    assert.match(html, /String\(hint\.port \|\| 2222\)/);
});

test('GET /api/terminal/jump-hint enforces admin auth and isolates allowLocalConfig for temp tokens and team users', async () => {
    const http = require('node:http');
    const express = require('express');
    const jumpHintModel = require('../backend/models/terminal-jump-hint');
    const originalDetect = jumpHintModel.detectJumpHint;
    const calls = [];
    jumpHintModel.detectJumpHint = async opts => {
        calls.push(opts);
        return { found: true, platform: 'darwin', ip: '192.168.100.174', port: 2222, user: 'labops', port2222Open: true, port22Open: true };
    };

    try {
        const terminalRoutePath = require.resolve('../backend/routes/terminal');
        delete require.cache[terminalRoutePath];
        const terminalRouter = require('../backend/routes/terminal');
        const tenantContext = require('../backend/models/tenant-context');

        let currentUser = null;
        let currentTenant = tenantContext.DEFAULT_TENANT_ID;
        const app = express();
        app.use((req, _res, next) => {
            if (currentUser) req.user = currentUser;
            tenantContext.runWithTenant(currentTenant, () => next());
        });
        app.use('/api/terminal', terminalRouter);

        const server = http.createServer(app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const base = `http://127.0.0.1:${server.address().port}`;
        try {
            // Unauthenticated / non-admin -> 403 from requireAdmin
            const unauth = await fetch(`${base}/api/terminal/jump-hint`);
            assert.equal(unauth.status, 403);

            // Superadmin -> allowLocalConfig: true
            currentUser = { username: 'admin', role: 'admin', isSuper: true };
            currentTenant = tenantContext.DEFAULT_TENANT_ID;
            const superRes = await fetch(`${base}/api/terminal/jump-hint`);
            assert.equal(superRes.status, 200);
            const superJson = await superRes.json();
            assert.equal(superJson.ip, '192.168.100.174');
            assert.equal(superJson.port, 2222);
            assert.equal(superJson.user, 'labops');
            assert.equal(calls.at(-1).allowLocalConfig, true);

            // Scoped temp tool token -> allowLocalConfig: false
            currentUser = { username: 'temp-tool:taisha', role: 'admin', isSuper: false, tempToolToken: { id: 'tok1', slug: 'taisha' } };
            const tempRes = await fetch(`${base}/api/terminal/jump-hint`);
            assert.equal(tempRes.status, 200);
            assert.equal(calls.at(-1).allowLocalConfig, false);

            // Confined team admin -> allowLocalConfig: false
            currentUser = { username: 'bob', role: 'admin', isSuper: false };
            currentTenant = 'bob';
            const teamRes = await fetch(`${base}/api/terminal/jump-hint`);
            assert.equal(teamRes.status, 200);
            assert.equal(calls.at(-1).allowLocalConfig, false);
        } finally {
            await new Promise(resolve => server.close(resolve));
            delete require.cache[terminalRoutePath];
        }
    } finally {
        jumpHintModel.detectJumpHint = originalDetect;
    }
});

test('taisha autoFillMacDebianJump fills IP/2222/labops without password on Mac, updates DHCP IP, respects manual custom bastion, and skips Windows', async () => {
    const htmlPath = path.join(__dirname, '..', 'backend', 'builtin-tools', 'taisha', 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    const fnStart = html.indexOf('    function dcGetJumpConfig() {');
    const fnEnd = html.indexOf('    function dcMaskSecrets(text, cfg) {');
    assert.ok(fnStart > 0 && fnEnd > fnStart, 'jump helper block should be locatable');
    const snippet = html.slice(fnStart, fnEnd);

    const makeHarness = ({ platform = 'darwin', hintImpl }) => {
        const elems = {
            dcJumpEnabled: { checked: false },
            dcJumpIp: { value: '' },
            dcJumpPort: { value: '22' },
            dcJumpUser: { value: 'root' },
            dcJumpPass: { value: '' },
            dcJumpFields: { style: { display: 'none' } },
            dcJumpBadge: { textContent: '', className: '' },
            dcBtnDetectDebianJump: { style: { display: 'none' }, disabled: false },
            dcLabNicFallback: { checked: false },
            dcSolFastPaste: { checked: false }
        };
        const toasts = [];
        const storage = new Map();
        const apiCalls = [];
        const sandbox = {
            location: { hostname: 'localhost' },
            el: id => elems[id] || null,
            dcEnvInfo: { available: true, platform },
            dcEnvProbedOnce: true,
            fetch: async () => ({}),
            localStorage: {
                getItem: k => storage.has(k) ? storage.get(k) : null,
                setItem: (k, v) => storage.set(k, String(v))
            },
            showToast: msg => toasts.push(msg),
            dcApiFetch: async subPath => {
                apiCalls.push(subPath);
                if (subPath === '/jump-hint') return hintImpl();
                return {};
            }
        };
        sandbox.window = sandbox;
        sandbox.window.probeDragonClawTerminal = async () => sandbox.dcEnvInfo;
        vm.runInNewContext(snippet, sandbox);
        return { elems, toasts, storage, apiCalls, win: sandbox };
    };

    // 1) Mac scenario: manual check auto-fills Debian IP, port 2222, user labops, leaves password empty
    let currentDebianIp = '192.168.100.174';
    const mac = makeHarness({
        platform: 'darwin',
        hintImpl: async () => ({ found: true, platform: 'darwin', ip: currentDebianIp, port: 2222, user: 'labops', port2222Open: true, port22Open: true })
    });
    mac.elems.dcJumpEnabled.checked = true;
    mac.win.onDcJumpToggle();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(mac.elems.dcJumpIp.value, '192.168.100.174');
    assert.equal(mac.elems.dcJumpPort.value, '2222');
    assert.equal(mac.elems.dcJumpUser.value, 'labops');
    assert.equal(mac.elems.dcJumpPass.value, '');
    assert.equal(mac.elems.dcBtnDetectDebianJump.style.display, 'inline-flex');
    assert.match(mac.toasts.at(-1), /labops@192\.168\.100\.174:2222/);

    // 2) Debian DHCP IP changes -> uncheck and re-check auto-updates IP cleanly
    mac.elems.dcJumpEnabled.checked = false;
    mac.win.onDcJumpToggle();
    currentDebianIp = '192.168.100.195';
    mac.elems.dcJumpEnabled.checked = true;
    mac.win.onDcJumpToggle();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(mac.elems.dcJumpIp.value, '192.168.100.195');
    assert.equal(mac.elems.dcJumpPort.value, '2222');
    assert.equal(mac.elems.dcJumpUser.value, 'labops');
    assert.equal(mac.elems.dcJumpPass.value, '');

    // 3) User manually enters a custom bastion IP -> toggling does NOT clobber it, but force button does
    mac.elems.dcJumpIp.value = '10.20.30.40';
    mac.win.onDcJumpFieldInput('ip');
    mac.elems.dcJumpEnabled.checked = false;
    mac.win.onDcJumpToggle();
    mac.elems.dcJumpEnabled.checked = true;
    mac.win.onDcJumpToggle();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(mac.elems.dcJumpIp.value, '10.20.30.40');
    await mac.win.autoFillMacDebianJump({ force: true });
    assert.equal(mac.elems.dcJumpIp.value, '192.168.100.195');
    assert.equal(mac.elems.dcJumpPass.value, '');

    // 4) Windows scenario: manual check does NOT call /jump-hint and leaves default root/22/empty IP untouched
    const win = makeHarness({
        platform: 'win32',
        hintImpl: async () => { throw new Error('must not be called on Windows'); }
    });
    win.elems.dcJumpEnabled.checked = true;
    win.win.onDcJumpToggle();
    await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(win.apiCalls, []);
    assert.equal(win.elems.dcJumpIp.value, '');
    assert.equal(win.elems.dcJumpPort.value, '22');
    assert.equal(win.elems.dcJumpUser.value, 'root');
    assert.equal(win.elems.dcJumpPass.value, '');
    assert.equal(win.elems.dcBtnDetectDebianJump.style.display, 'none');
});
