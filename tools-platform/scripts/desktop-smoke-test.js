#!/usr/bin/env node
// 打包产物冒烟测试：在 CI 构建机上真正启动打包好的桌面程序，只通过 HTTP / 文件观察结果，
// 不关心后端是在主进程里 require 还是在独立进程（utilityProcess）里运行。
//
// 阶段一（完整启动）：启动打包程序（绿色版 / 安装版 exe）。
//   设置了 DRAGON_CI_LICENSE_SECRET 时，先用构建机的机器码向授权服务器换一张 2 小时短期 License 写进 userData，
//   程序必须越过激活界面、启动内置服务（后端须在独立进程里运行），再按阶段二的标准检查 HTTP。
//   没有密钥（如 fork 仓库）或换授权失败时退回旧标准：停在激活窗口、进程存活、写出授权状态文件即通过。
// 阶段二（打包后端）：用打包内的 Electron 以 Node 模式运行 app.asar 里的 backend/server.js，
//   检查 /api/health、首页、/monthly（AI 月报）及页面引用的本地脚本与样式都能返回，
//   覆盖「打包漏文件」「原生模块 ABI 不匹配」「asar 路径」这类只在打包后出现的问题。
//
// 用法：node scripts/desktop-smoke-test.js --app "<打包程序 exe>" [--unpacked "<win-unpacked 目录>"] [--timeout 180]
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const FATAL_PATTERNS = [
    /Cannot find module/i,
    /NODE_MODULE_VERSION/,
    /was compiled against a different Node\.js version/i,
    /Error: The specified module could not be found/i,
    /Server Startup Failed/i,
    /Uncaught Exception/i,
    /EADDRINUSE/
];
const PAGES = ['/', '/monthly'];

function parseArgs(argv) {
    const args = { timeout: 180 };
    for (let i = 0; i < argv.length; i += 1) {
        const key = argv[i];
        const value = argv[i + 1];
        if (key === '--app') { args.app = value; i += 1; }
        else if (key === '--unpacked') { args.unpacked = value; i += 1; }
        else if (key === '--timeout') { args.timeout = Number(value) || args.timeout; i += 1; }
        else if (key === '--skip-full-launch') args.skipFullLaunch = true;
    }
    return args;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function log(...parts) {
    console.log(`[smoke ${new Date().toISOString().slice(11, 19)}]`, ...parts);
}

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}

function request(url, { method = 'GET', headers = {}, body = null, timeoutMs = 15000 } = {}) {
    return new Promise(resolve => {
        const req = http.request(url, { method, headers, timeout: timeoutMs }, res => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.on('error', error => resolve({ status: 0, error: error.message, body: '' }));
        req.end(body);
    });
}

const get = (url, timeoutMs = 15000, headers = {}) => request(url, { timeoutMs, headers });

// 全新数据库的初始管理员由 INITIAL_ADMIN_* 决定（见 auth-users-repository）；登录后才能真正打开首页与 /monthly
async function login(base, credentials) {
    if (!credentials) return undefined; // 不登录：页面检查不判断是否被重定向到登录页
    const body = JSON.stringify(credentials);
    const res = await request(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
        body
    });
    let token = '';
    try { token = JSON.parse(res.body).token || ''; } catch (_) {}
    log(`POST /api/auth/login → ${res.status}`);
    return token ? { Cookie: `tools_token=${token}` } : null;
}

async function waitForHealth(base, deadline, isAlive) {
    while (Date.now() < deadline) {
        if (isAlive && !isAlive()) return false;
        const res = await get(`${base}/api/health`, 3000);
        if (res.status === 200) {
            try { if (JSON.parse(res.body).status === 'ok') return true; } catch (_) {}
        }
        await sleep(1000);
    }
    return false;
}

// 页面里引用的本地 js/css：打包漏文件时页面本身 200，但脚本 404，用户看到的就是白屏或按钮无反应
function localAssets(html) {
    const refs = new Set();
    const pattern = /<(?:script[^>]*\ssrc|link[^>]*\shref)=["']([^"'#]+)["']/gi;
    let match;
    while ((match = pattern.exec(html))) {
        const ref = match[1].trim();
        if (/^(?:[a-z]+:)?\/\//i.test(ref) || ref.startsWith('data:')) continue;
        if (!/\.(?:js|mjs|css)(?:\?|$)/i.test(ref)) continue;
        refs.add(ref);
    }
    return [...refs];
}

async function checkHttp(base, credentials = null) {
    const failures = [];
    const headers = await login(base, credentials);
    if (credentials && !headers) failures.push('初始管理员登录失败');
    const health = await get(`${base}/api/health`);
    log(`GET /api/health → ${health.status}`);
    if (health.status !== 200) failures.push(`/api/health 返回 ${health.status} ${health.error || ''}`);
    for (const page of PAGES) {
        let res = await get(`${base}${page}`, 30000, headers || {});
        let finalUrl = `${base}${page}`;
        for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400 && res.headers.location; hop += 1) {
            finalUrl = new URL(res.headers.location, finalUrl).toString();
            log(`GET ${page} → ${res.status} → ${res.headers.location}`);
            res = await get(finalUrl, 30000, headers || {});
        }
        log(`GET ${page} → ${res.status} (${res.body.length} bytes)`);
        if (headers && /\/login(?:\.html)?(?:\?|$)/.test(new URL(finalUrl).pathname + new URL(finalUrl).search)) {
            failures.push(`${page} 登录后仍被重定向到登录页`);
        }
        if (res.status !== 200 || !/<html/i.test(res.body)) {
            failures.push(`${page} 返回 ${res.status} ${res.error || ''}`.trim());
            continue;
        }
        const assets = localAssets(res.body);
        let missing = 0;
        for (const ref of assets) {
            const url = new URL(ref, finalUrl).toString();
            const asset = await get(url, 30000, headers || {});
            if (asset.status !== 200) {
                missing += 1;
                failures.push(`${page} 引用的 ${ref} 返回 ${asset.status} ${asset.error || ''}`.trim());
            }
        }
        log(`  ${page}: ${assets.length} 个本地脚本/样式，缺失 ${missing} 个`);
    }
    return failures;
}

function fatalLines(text) {
    return String(text || '').split(/\r?\n/).filter(line => FATAL_PATTERNS.some(pattern => pattern.test(line)));
}

function killTree(child) {
    if (!child || child.exitCode !== null) return;
    if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (_) { try { child.kill('SIGKILL'); } catch (__) {} }
    }
}

// 绿色版启动器解压后拉起的主进程叫「<productName>.exe」，不是启动器子进程树的一部分，按名字一并结束
function killByImageName(...names) {
    if (process.platform !== 'win32') return;
    for (const name of names.filter(Boolean)) spawnSync('taskkill', ['/IM', name, '/T', '/F'], { stdio: 'ignore' });
}

function productExeName() {
    try { return `${require(path.join(__dirname, '..', 'package.json')).build.productName}.exe`; } catch (_) { return ''; }
}

// 桌面版 userData 目录：Windows 在 %APPDATA% 下，由 productName/name 决定；不猜名字，找本次启动后写出的授权状态文件
function findUserDataDirs(startedAt) {
    const roots = [];
    if (process.env.APPDATA) roots.push(process.env.APPDATA);
    if (process.platform === 'darwin') roots.push(path.join(os.homedir(), 'Library', 'Application Support'));
    if (process.platform === 'linux') roots.push(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'));
    const found = [];
    for (const root of roots) {
        let entries = [];
        try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (_) { continue; }
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const dir = path.join(root, entry.name);
            for (const marker of ['desktop-license-public-status.json', 'local-port.json', path.join('logs', 'runtime-status.json')]) {
                try {
                    if (fs.statSync(path.join(dir, marker)).mtimeMs >= startedAt - 2000) { found.push(dir); break; }
                } catch (_) {}
            }
        }
    }
    return found;
}

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

function collectLogs(dir) {
    const logRoot = path.join(dir, 'logs');
    const out = [];
    const walk = current => {
        let entries = [];
        try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch (_) { return; }
        for (const entry of entries) {
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (/\.log$/i.test(entry.name)) out.push(full);
        }
    };
    walk(logRoot);
    return out;
}

function dumpLogs(dirs) {
    for (const dir of dirs) {
        for (const file of collectLogs(dir)) {
            const text = fs.readFileSync(file, 'utf8');
            console.log(`----- ${file} (末尾 120 行) -----`);
            console.log(text.split(/\r?\n/).slice(-120).join('\n'));
        }
    }
}

// CI 短期授权：绑定构建机机器码，2 小时过期；拿不到时返回 null（退回到激活界面标准）
async function provisionCiLicense() {
    const secret = String(process.env.DRAGON_CI_LICENSE_SECRET || '').trim();
    if (!secret) { log('未配置 DRAGON_CI_LICENSE_SECRET：阶段一只检查到激活界面'); return null; }
    try {
        const root = path.join(__dirname, '..');
        const config = JSON.parse(fs.readFileSync(path.join(root, 'frontend', 'desktop-license-client-config.json'), 'utf8'));
        const url = String(process.env.DRAGON_CI_LICENSE_URL || config.validationUrl || '').replace(/\/validate\/?$/, '/ci-issue');
        const identity = await require(path.join(root, 'desktop-machine-id')).getDesktopMachineIdentity();
        const run = [process.env.GITHUB_REPOSITORY, process.env.GITHUB_RUN_ID, process.env.GITHUB_SHA && process.env.GITHUB_SHA.slice(0, 8)].filter(Boolean).join(' ');
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
            body: JSON.stringify({ machineCode: identity.machineCode, run }),
            signal: AbortSignal.timeout(20000)
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok || !body.token) throw new Error(`HTTP ${response.status} ${body.code || ''} ${body.error || ''}`.trim());
        // 打包版 userData 目录名取自 productName；两个候选都写，找不到的那个不会被读取
        const roots = process.platform === 'win32' ? [process.env.APPDATA]
            : process.platform === 'darwin' ? [path.join(os.homedir(), 'Library', 'Application Support')]
                : [process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')];
        for (const base of roots.filter(Boolean)) {
            for (const name of ['Dragon Claw', 'tools-platform']) {
                const dir = path.join(base, name);
                fs.mkdirSync(dir, { recursive: true });
                fs.writeFileSync(path.join(dir, 'desktop-license.json'), JSON.stringify({ token: body.token }), 'utf8');
            }
        }
        log(`已为构建机签发 CI 短期 License ${body.licenseId}（机器 ${identity.machineId.slice(0, 8)}…，${identity.source}，有效至 ${new Date(body.expiresAt).toISOString()}）`);
        return { licenseId: body.licenseId };
    } catch (error) {
        log(`申请 CI 短期 License 失败，阶段一退回到激活界面标准：${error.message || error}`);
        return null;
    }
}

// 后端应当运行在独立进程（utilityProcess）里；兼容模式由环境变量显式指定时不检查
function checkBackendProcess(dir) {
    if (process.env.TOOLS_BACKEND_MODE) return [];
    const status = readJson(path.join(dir, 'logs', 'runtime-status.json'));
    const backend = status && status.backend;
    if (!backend) return ['runtime-status.json 里没有后端进程状态'];
    log(`后端进程：模式 ${backend.mode}（${backend.modeSource}），状态 ${backend.state}，pid ${backend.pid}，自动重启 ${backend.restarts || 0} 次`);
    const failures = [];
    if (backend.mode !== 'utility') failures.push(`后端没有在独立进程运行（mode=${backend.mode}，可能是 utilityProcess 启动失败后自动退回了进程内模式）`);
    else if (backend.state !== 'running') failures.push(`后端进程状态异常：${backend.state}`);
    if (backend.restarts) failures.push(`后端进程启动期间自动重启了 ${backend.restarts} 次：${(backend.stderrTail || []).slice(-3).join(' | ')}`);
    return failures;
}

// 阶段一：启动真实打包程序
async function fullLaunch(appPath, timeoutSec, { licensed = false } = {}) {
    log(`阶段一：启动打包程序 ${appPath}`);
    const startedAt = Date.now();
    let output = '';
    // 全新构建机上的数据目录没有账号：与阶段二一样给一次性随机的初始管理员，授权通过后登录检查页面
    const credentials = { username: 'smoke-admin', password: require('crypto').randomBytes(18).toString('base64url') };
    const child = spawn(appPath, [], {
        cwd: path.dirname(appPath),
        env: {
            ...process.env,
            ELECTRON_ENABLE_LOGGING: '1',
            ELECTRON_NO_ATTACH_CONSOLE: '1',
            INITIAL_ADMIN_USERNAME: credentials.username,
            INITIAL_ADMIN_PASSWORD: credentials.password
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: false
    });
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    let exited = null;
    child.on('exit', (code, signal) => { exited = { code, signal }; });

    const deadline = startedAt + timeoutSec * 1000;
    const result = { ok: false, reached: '', failures: [], userDataDirs: [] };
    // 绿色版启动器先解压再拉起真正的主进程后自己退出，所以不能只看启动器进程；以 userData 里的状态文件为准
    while (Date.now() < deadline) {
        await sleep(2000);
        const dirs = findUserDataDirs(startedAt);
        result.userDataDirs = dirs;
        for (const dir of dirs) {
            const portState = readJson(path.join(dir, 'local-port.json'));
            if (portState && portState.port) {
                const base = `http://127.0.0.1:${portState.port}`;
                if (await waitForHealth(base, Math.min(deadline, Date.now() + 90000))) {
                    log(`内置服务已在 ${base} 就绪（已授权，完整启动）`);
                    result.failures.push(...await checkHttp(base, credentials));
                    result.failures.push(...checkBackendProcess(dir));
                    result.reached = 'server';
                }
            }
            const license = readJson(path.join(dir, 'desktop-license-public-status.json'));
            if (!result.reached && license && license.valid === false && !licensed) {
                // 停在激活窗口：再观察 15 秒确认没有随后崩溃
                log(`已到达 License 激活界面（${license.reasonCode || 'unlicensed'}），观察 15 秒…`);
                await sleep(15000);
                result.reached = 'license-gate';
            }
            if (result.reached) break;
        }
        if (result.reached) break;
        if (exited && !result.userDataDirs.length && Date.now() - startedAt > 60000) break;
    }

    const logText = result.userDataDirs.map(dir => collectLogs(dir).map(file => fs.readFileSync(file, 'utf8')).join('\n')).join('\n');
    const fatal = [...fatalLines(output), ...fatalLines(logText)];
    if (fatal.length) result.failures.push(...fatal.slice(0, 20).map(line => `日志致命错误：${line.trim()}`));
    if (!result.reached && licensed) {
        const license = result.userDataDirs.map(dir => readJson(path.join(dir, 'desktop-license-public-status.json'))).find(Boolean);
        result.failures.push(`已注入 CI License，但 ${timeoutSec}s 内内置服务没有就绪（授权状态：${license ? `${license.valid ? '有效' : '无效'} ${license.reasonCode || ''}` : '未写出'}；启动器退出：${exited ? JSON.stringify(exited) : '否'}）`);
    } else if (!result.reached) result.failures.push(`${timeoutSec}s 内程序既没有到达激活界面，也没有启动内置服务（启动器退出：${exited ? JSON.stringify(exited) : '否'}）`);
    if (result.failures.length) {
        if (output.trim()) console.log(`----- 程序输出 -----\n${output.split(/\r?\n/).slice(-120).join('\n')}`);
        dumpLogs(result.userDataDirs);
    }
    killTree(child);
    killByImageName(path.basename(appPath), productExeName());
    await sleep(2000);
    result.ok = result.failures.length === 0;
    return result;
}

// 阶段二：用打包内的 Electron（Node 模式）运行打包后的后端
async function packagedBackend(unpackedDir, timeoutSec) {
    const exe = fs.readdirSync(unpackedDir).find(name => /\.exe$/i.test(name) && !/uninstall|elevate/i.test(name))
        || fs.readdirSync(unpackedDir).find(name => fs.statSync(path.join(unpackedDir, name)).isFile() && fs.statSync(path.join(unpackedDir, name)).mode & 0o111);
    const resources = path.join(unpackedDir, 'resources');
    const asar = path.join(resources, 'app.asar');
    const appRoot = fs.existsSync(asar) ? asar : path.join(resources, 'app');
    const entry = path.join(appRoot, 'backend', 'server.js');
    if (!exe) return { ok: false, failures: [`${unpackedDir} 里找不到程序 exe`] };
    log(`阶段二：以 Node 模式运行打包后端 ${entry}`);

    const home = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'dragon-smoke-'));
    const port = await freePort();
    const credentials = { username: 'smoke-admin', password: require('crypto').randomBytes(18).toString('base64url') };
    // 桌面运行时的业务页面要看 Electron 写出的授权状态；冒烟环境里由本脚本扮演「已校验通过」的主进程
    const licenseStatusPath = path.join(home, 'desktop-license-public-status.json');
    fs.writeFileSync(licenseStatusPath, JSON.stringify({
        enabled: true, valid: true, licenseId: 'ci-smoke', expiresAt: Date.now() + 3600 * 1000,
        trustedNow: Date.now(), online: false, reasonCode: null, updatedAt: new Date().toISOString()
    }));
    let output = '';
    const child = spawn(path.join(unpackedDir, exe), [entry], {
        cwd: unpackedDir, // app.asar 里的目录不是真实目录，不能当工作目录（spawn 会报 ENOENT）
        env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: '1',
            NODE_ENV: 'production',
            PORT: String(port),
            TOOLS_DESKTOP_RUNTIME: '1',
            TOOLS_DATA_DIR: path.join(home, 'data'),
            TOOLS_BRANDING_DIR: path.join(home, 'branding'),
            TOOLS_PROMO_CACHE_DIR: path.join(home, 'cache', 'home-videos'),
            TOOLS_MEDIA_DIR: path.join(home, 'media'),
            TOOLS_DESKTOP_LICENSE_STATUS_PATH: licenseStatusPath,
            INITIAL_ADMIN_USERNAME: credentials.username,
            INITIAL_ADMIN_PASSWORD: credentials.password
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true
    });
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    let exited = null;
    child.on('exit', (code, signal) => { exited = { code, signal }; });

    const failures = [];
    const base = `http://127.0.0.1:${port}`;
    const healthy = await waitForHealth(base, Date.now() + timeoutSec * 1000, () => !exited);
    if (!healthy) {
        failures.push(exited ? `后端进程提前退出 ${JSON.stringify(exited)}` : `${timeoutSec}s 内 /api/health 未就绪`);
    } else {
        log(`打包后端已在 ${base} 就绪`);
        failures.push(...await checkHttp(base, credentials));
        await sleep(5000); // 启动后的定时任务（备份、配置监控等）也跑一下
        if (exited) failures.push(`检查后后端进程退出 ${JSON.stringify(exited)}`);
    }
    failures.push(...fatalLines(output).slice(0, 20).map(line => `后端输出致命错误：${line.trim()}`));
    if (failures.length) console.log(`----- 后端输出（末尾 200 行） -----\n${output.split(/\r?\n/).slice(-200).join('\n')}`);
    killTree(child);
    try { fs.rmSync(home, { recursive: true, force: true }); } catch (_) {}
    return { ok: failures.length === 0, failures };
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (!args.app && !args.unpacked) {
        console.error('用法：node scripts/desktop-smoke-test.js --app <exe> [--unpacked <win-unpacked 目录>] [--timeout 180]');
        process.exit(2);
    }
    const failures = [];
    if (args.app && !args.skipFullLaunch) {
        const licensed = Boolean(await provisionCiLicense());
        const full = await fullLaunch(path.resolve(args.app), args.timeout, { licensed });
        log(`阶段一结果：${full.ok ? '通过' : '失败'}（${full.reached || '未就绪'}）`);
        failures.push(...full.failures.map(item => `[完整启动] ${item}`));
    }
    const unpacked = args.unpacked ? path.resolve(args.unpacked) : (args.app ? path.dirname(path.resolve(args.app)) : '');
    if (unpacked && fs.existsSync(path.join(unpacked, 'resources'))) {
        const backend = await packagedBackend(unpacked, args.timeout);
        log(`阶段二结果：${backend.ok ? '通过' : '失败'}`);
        failures.push(...backend.failures.map(item => `[打包后端] ${item}`));
    } else {
        failures.push(`[打包后端] 找不到解包目录（需要包含 resources/）：${unpacked || '(未指定)'}`);
    }
    if (failures.length) {
        console.error('\n冒烟测试失败：');
        for (const item of failures) console.error(`  ✗ ${item}`);
        process.exit(1);
    }
    log('冒烟测试全部通过');
    process.exit(0);
}

main().catch(error => {
    console.error('冒烟测试异常：', error && error.stack || error);
    process.exit(1);
});
