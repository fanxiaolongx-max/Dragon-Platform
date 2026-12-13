// 预览组件（LibreOffice）按需下载：只在 Windows 桌面端（含绿色版）提供，不随安装包分发。
// 从 LibreOffice 官方下载站取最新稳定版 MSI，按官方公布的 SHA-256 校验，再用系统自带的 msiexec 做“管理员解压”
// 到用户数据目录（不写注册表、不需要管理员权限、不影响电脑上已装的 Office）。
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');

const OFFICIAL = 'https://download.documentfoundation.org/libreoffice/stable/';

function dataDir() {
    return path.join(process.env.TOOLS_DATA_DIR || path.join(__dirname, '../../data'), 'office-runtime');
}

function supported() {
    if (process.env.OFFICE_RUNTIME_INSTALLER === '1') return true; // 测试用
    return process.platform === 'win32' && Boolean(process.versions.electron);
}

/** 已下载解压好的 soffice.exe；没有或被删了返回空 */
function installedSoffice() {
    try {
        const info = JSON.parse(fs.readFileSync(path.join(dataDir(), 'installed.json'), 'utf8'));
        return info.soffice && fs.existsSync(info.soffice) ? info.soffice : '';
    } catch (_error) { return ''; }
}

function fetcher() {
    // 桌面端走 Electron 的网络栈：跟随系统代理设置
    try {
        const { net, app } = require('electron');
        // 主进程：app 就绪后可用；后端独立进程（utilityProcess）：net 直接可用，同样跟随系统代理
        if (net?.fetch && (app?.isReady?.() || process.type === 'utility')) return (url, init) => net.fetch(url, init);
    } catch (_error) { /* 非 Electron */ }
    return (url, init) => fetch(url, init);
}

function compareVersions(a, b) {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    return 0;
}

/** 稳定版目录里的版本号，新的在前 */
function parseVersions(html) {
    return [...new Set([...String(html).matchAll(/href="(\d+\.\d+\.\d+)\/"/g)].map(match => match[1]))].sort((a, b) => compareVersions(b, a));
}

function parseSha256(text, fileName) {
    const line = String(text).split(/\r?\n/).find(item => item.includes(fileName)) || String(text);
    const hash = (line.match(/\b[a-f0-9]{64}\b/i) || [])[0];
    return hash ? hash.toLowerCase() : '';
}

let state = { status: 'idle' };
let running = null;

function getState() {
    return { ...state, installed: Boolean(installedSoffice()), supported: supported() };
}

function setState(patch) {
    state = { ...state, ...patch, updatedAt: Date.now() };
}

async function resolveRelease({ base, fetchImpl, arch }) {
    const listing = await fetchImpl(base, { redirect: 'follow' });
    if (!listing.ok) throw new Error(`无法访问 LibreOffice 官方下载站（HTTP ${listing.status}）`);
    const folder = arch === 'arm64' ? 'aarch64' : 'x86_64';
    const fileArch = arch === 'arm64' ? 'aarch64' : 'x86-64';
    for (const version of parseVersions(await listing.text()).slice(0, 4)) {
        const fileName = `LibreOffice_${version}_Win_${fileArch}.msi`;
        const url = `${base}${version}/win/${folder}/${fileName}`;
        const shaResponse = await fetchImpl(`${url}.sha256`, { redirect: 'follow' }).catch(() => null);
        if (!shaResponse?.ok) continue;
        const sha256 = parseSha256(await shaResponse.text(), fileName);
        if (sha256) return { version, fileName, url, sha256 };
    }
    throw new Error('官方下载站上没有找到可用的 Windows 版本');
}

async function sha256Of(file) {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
}

async function download({ url, target, fetchImpl, signal }) {
    const partial = `${target}.part`;
    let start = (await fsp.stat(partial).catch(() => null))?.size || 0;
    const response = await fetchImpl(url, { redirect: 'follow', headers: start ? { Range: `bytes=${start}-` } : {}, signal });
    if (response.status === 416) start = 0;
    if (!response.ok && response.status !== 206) throw new Error(`下载失败（HTTP ${response.status}）`);
    if (response.status !== 206) start = 0; // 镜像不支持续传：从头下载
    const length = Number(response.headers.get('content-length') || 0);
    const total = length ? start + length : 0;
    setState({ status: 'downloading', received: start, total });
    const out = fs.createWriteStream(partial, { flags: start ? 'a' : 'w' });
    let received = start;
    let lastReport = 0;
    try {
        for await (const chunk of response.body) {
            if (!out.write(chunk)) await new Promise(resolve => out.once('drain', resolve));
            received += chunk.length;
            if (Date.now() - lastReport > 300) { setState({ received }); lastReport = Date.now(); }
        }
    } finally {
        await new Promise(resolve => out.end(resolve));
    }
    setState({ received });
    await fsp.rename(partial, target);
}

function findSoffice(dir, depth = 0) {
    if (depth > 5) return '';
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_error) { return ''; }
    const direct = entries.find(entry => entry.isFile() && entry.name.toLowerCase() === 'soffice.exe');
    if (direct && path.basename(dir).toLowerCase() === 'program') return path.join(dir, direct.name);
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const found = findSoffice(path.join(dir, entry.name), depth + 1);
        if (found) return found;
    }
    return direct ? path.join(dir, direct.name) : '';
}

function msiExtract(msi, targetDir) {
    return new Promise((resolve, reject) => {
        execFile('msiexec', ['/a', msi, '/qn', `TARGETDIR=${targetDir}`], { windowsHide: true, timeout: 20 * 60 * 1000 }, error => {
            if (error) reject(new Error(`解压安装包失败：${error.message}`));
            else resolve();
        });
    });
}

/**
 * 开始（或继续）下载安装；同一时间只跑一个。返回当前状态，进度用 getState() 轮询。
 * options 仅供测试注入：base、fetchImpl、extract、arch。
 */
function install(options = {}) {
    if (!supported()) throw Object.assign(new Error('只有 Windows 桌面端可以一键下载预览组件'), { code: 'OFFICE_RUNTIME_UNSUPPORTED' });
    if (installedSoffice()) return Promise.resolve(getState());
    if (running) return running;
    const base = options.base || OFFICIAL;
    const fetchImpl = options.fetchImpl || fetcher();
    const extract = options.extract || msiExtract;
    const arch = options.arch || process.arch;
    setState({ status: 'resolving', error: '', received: 0, total: 0 });
    running = (async () => {
        const root = dataDir();
        await fsp.mkdir(path.join(root, 'downloads'), { recursive: true });
        const release = await resolveRelease({ base, fetchImpl, arch });
        setState({ version: release.version });
        const msi = path.join(root, 'downloads', release.fileName);
        if (!fs.existsSync(msi)) await download({ url: release.url, target: msi, fetchImpl });
        setState({ status: 'verifying' });
        const actual = await sha256Of(msi);
        if (actual !== release.sha256) {
            await fsp.rm(msi, { force: true });
            throw new Error('安装包校验失败（与官方 SHA-256 不一致），已删除，请重试');
        }
        setState({ status: 'extracting' });
        const target = path.join(root, `libreoffice-${release.version}`);
        await fsp.rm(target, { recursive: true, force: true });
        await fsp.mkdir(target, { recursive: true });
        await extract(msi, target);
        const soffice = findSoffice(target);
        if (!soffice) throw new Error('解压完成但没有找到 soffice.exe');
        await fsp.writeFile(path.join(root, 'installed.json'), JSON.stringify({ version: release.version, soffice, sha256: release.sha256, installedAt: new Date().toISOString() }));
        await fsp.rm(msi, { force: true }).catch(() => {}); // 解压后安装包没用了，省下约 370MB
        require('./render').resetStatus?.();
        setState({ status: 'done' });
        return getState();
    })().catch(error => {
        setState({ status: 'error', error: error.message || String(error) });
        return getState();
    }).finally(() => { running = null; });
    return Promise.resolve(getState());
}

module.exports = { supported, installedSoffice, install, getState, parseVersions, parseSha256, findSoffice, dataDir };
