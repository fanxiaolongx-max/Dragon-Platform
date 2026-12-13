// 把 Office 文件渲染成 PDF 和图片：生成后给模型看总览图自查（文字溢出、重叠、空白页），
// 也给对话里的文件预览用。依赖 LibreOffice（soffice）+ Poppler（pdftoppm）；缺任一个时返回 available=false，生成照常。
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { pathToFileURL } = require('url');
const JSZip = require('jszip');
const { PNG } = require('pngjs');
const electronRaster = require('./electron-raster');

const execFileAsync = promisify(execFile);

function baseDir() {
    return path.join(process.env.TOOLS_DATA_DIR || path.join(__dirname, '../../data'), 'office-render');
}

function findOnPath(name) {
    for (const dir of String(process.env.PATH || '').split(path.delimiter).concat(['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'])) {
        if (!dir) continue;
        const file = path.join(dir, name);
        try { fs.accessSync(file, fs.constants.X_OK); return file; } catch (_error) { /* 继续找 */ }
    }
    return '';
}

function sofficePath() {
    if (process.env.SOFFICE_PATH && fs.existsSync(process.env.SOFFICE_PATH)) return process.env.SOFFICE_PATH;
    const downloaded = require('./runtime-installer').installedSoffice(); // 桌面端一键下载到用户目录的
    if (downloaded) return downloaded;
    const candidates = process.platform === 'darwin'
        ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice', path.join(os.homedir(), 'Applications/LibreOffice.app/Contents/MacOS/soffice')]
        : process.platform === 'win32'
            ? windowsCandidates()
            : ['/usr/bin/soffice', '/usr/lib/libreoffice/program/soffice', '/opt/libreoffice/program/soffice'];
    return candidates.find(file => fs.existsSync(file)) || findOnPath(process.platform === 'win32' ? 'soffice.exe' : 'soffice');
}

// Windows：常规安装（含按用户安装）、PortableApps 便携版，以及放在绿色版 exe 旁边的 LibreOffice 便携版
function windowsCandidates() {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.ProgramW6432, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
    const list = [];
    for (const root of roots) {
        list.push(path.join(root, 'LibreOffice', 'program', 'soffice.exe'));
        try {
            for (const name of fs.readdirSync(root)) if (/^LibreOffice/i.test(name)) list.push(path.join(root, name, 'program', 'soffice.exe'));
        } catch (_error) { /* 目录不可读 */ }
    }
    const nearby = [process.env.PORTABLE_EXECUTABLE_DIR, path.dirname(process.env.TOOLS_APP_EXEC_PATH || process.execPath)].filter(Boolean);
    for (const dir of nearby) {
        list.push(path.join(dir, 'LibreOfficePortable', 'App', 'libreoffice', 'program', 'soffice.exe'));
        list.push(path.join(dir, 'LibreOffice', 'program', 'soffice.exe'));
    }
    for (const drive of ['C:', 'D:', 'E:']) list.push(path.join(drive + path.sep, 'PortableApps', 'LibreOfficePortable', 'App', 'libreoffice', 'program', 'soffice.exe'));
    return list;
}

function popplerPath(name) {
    const exe = process.platform === 'win32' ? `${name}.exe` : name;
    if (process.env.POPPLER_HOME) {
        for (const sub of ['bin', path.join('Library', 'bin')]) {
            const file = path.join(process.env.POPPLER_HOME, sub, exe);
            if (fs.existsSync(file)) return file;
        }
    }
    return findOnPath(exe);
}

let statusCache = null;
function status() {
    if (!statusCache || Date.now() - statusCache.at > 60 * 1000) {
        const soffice = sofficePath();
        const pdftoppm = popplerPath('pdftoppm');
        // 没有 Poppler 时，桌面端用 Electron 内置的 Chromium + pdf.js 出图
        const preferElectron = process.env.OFFICE_RASTER === 'electron' && electronRaster.supported();
        const raster = pdftoppm && !preferElectron ? 'poppler' : (electronRaster.supported() ? 'electron' : '');
        statusCache = { at: Date.now(), soffice, pdftoppm, raster, available: Boolean(soffice && raster), canPdf: Boolean(soffice) };
    }
    return statusCache;
}

function resetStatus() { statusCache = null; }

function unavailableHint() {
    const s = status();
    const missing = [!s.soffice && 'LibreOffice', !s.raster && 'Poppler（pdftoppm）'].filter(Boolean).join('、');
    if (!missing) return '';
    const how = !s.soffice
        ? (require('./runtime-installer').supported()
            ? '用户点开文件卡片，在预览面板点「一键下载预览组件」即可（仅需一次），之后就能预览和自查。'
            : '安装 LibreOffice（免费，https://www.libreoffice.org/download/）后即可预览，无需重启。')
        : '';
    return `本机未安装 ${missing}，暂时无法渲染预览图；文件已正常生成，可下载用 Office 打开。${how}`;
}

// macOS 上无界面的 LibreOffice 通过 fontconfig 找字体，不显式列出系统字体目录时只认得自带的几款英文字体，中文全成方框。
// 苹方不在常规字体目录，而在系统资源目录（AssetsV2）里，找到就一并加入。
function pingFangDir() {
    const root = '/System/Library/AssetsV2';
    try {
        for (const bucket of fs.readdirSync(root).filter(name => /^com_apple_MobileAsset_Font/.test(name))) {
            for (const asset of fs.readdirSync(path.join(root, bucket))) {
                const dir = path.join(root, bucket, asset, 'AssetData');
                if (fs.existsSync(path.join(dir, 'PingFang.ttc'))) return dir;
            }
        }
    } catch (_error) { /* 没有就用冬青黑体 */ }
    return '';
}

let fontConfigFile = '';
function fontConfig() {
    if (process.platform !== 'darwin') return '';
    if (fontConfigFile && fs.existsSync(fontConfigFile)) return fontConfigFile;
    const dirs = ['/System/Library/Fonts', '/System/Library/Fonts/Supplemental', '/Library/Fonts', path.join(os.homedir(), 'Library/Fonts'), PINGFANG_DIR].filter(dir => dir && fs.existsSync(dir));
    const esc = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const file = path.join(baseDir(), 'fonts.conf');
    fs.mkdirSync(path.join(baseDir(), 'font-cache'), { recursive: true });
    fs.writeFileSync(file, `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">\n<fontconfig>\n${dirs.map(dir => `  <dir>${esc(dir)}</dir>`).join('\n')}\n  <cachedir>${esc(path.join(baseDir(), 'font-cache'))}</cachedir>\n</fontconfig>\n`);
    fontConfigFile = file;
    return file;
}

// 渲染预览时把 Windows 常见字体换成本机同类字体，字宽接近，预览才可信（只改临时副本，不动原文件）
const PINGFANG_DIR = process.platform === 'darwin' ? pingFangDir() : '';
const MAC_SANS = PINGFANG_DIR ? 'PingFang SC' : 'Hiragino Sans GB';
const FONT_SUBSTITUTES = process.platform === 'darwin'
    ? { 'Microsoft YaHei': MAC_SANS, '微软雅黑': MAC_SANS, 'SimHei': 'Heiti SC', '黑体': 'Heiti SC', 'SimSun': 'Songti SC', '宋体': 'Songti SC', 'FangSong': 'STFangsong', '仿宋': 'STFangsong', 'KaiTi': 'Kaiti SC', '楷体': 'Kaiti SC', 'Huawei Sans': MAC_SANS, 'HuaweiSans': MAC_SANS, '方正兰亭黑简体': MAC_SANS, 'Consolas': 'Menlo', 'Segoe UI': 'Helvetica Neue', 'Calibri': 'Helvetica Neue', 'Arial': 'Helvetica' }
    : process.platform === 'win32'
        ? {}
        : { 'Microsoft YaHei': 'Noto Sans CJK SC', '微软雅黑': 'Noto Sans CJK SC', 'SimHei': 'Noto Sans CJK SC', 'SimSun': 'Noto Serif CJK SC', '宋体': 'Noto Serif CJK SC', 'Huawei Sans': 'Noto Sans CJK SC', 'Consolas': 'DejaVu Sans Mono' };

function substituteFonts(xml) {
    return xml.replace(/(typeface|w:ascii|w:hAnsi|w:eastAsia|w:cs|style:font-name|svg:font-family|w:name)="([^"]+)"/g, (match, attr, name) => {
        const replacement = FONT_SUBSTITUTES[name];
        return replacement ? `${attr}="${replacement}"` : match;
    });
}

async function previewCopy(source, target) {
    const ext = path.extname(source).toLowerCase();
    if (!Object.keys(FONT_SUBSTITUTES).length || !['.pptx', '.docx', '.xlsx'].includes(ext)) {
        await fsp.copyFile(source, target);
        return;
    }
    try {
        const zip = await JSZip.loadAsync(await fsp.readFile(source));
        const names = Object.keys(zip.files).filter(name => /\.xml$/i.test(name) && /^(ppt\/(slides|slideLayouts|slideMasters|theme)|word\/|xl\/(styles|theme))/i.test(name));
        for (const name of names) {
            const xml = await zip.file(name).async('string');
            const next = substituteFonts(xml);
            if (next !== xml) zip.file(name, next);
        }
        await fsp.writeFile(target, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 1 } }));
    } catch (_error) {
        await fsp.copyFile(source, target);
    }
}

// soffice 同一个用户配置目录不能并发：串行执行
let queue = Promise.resolve();
function serial(task) {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
}

/** 转换格式（pdf / xlsx 等），返回输出文件路径 */
async function convert(source, format, { timeoutMs = 120000 } = {}) {
    const { soffice } = status();
    if (!soffice) throw Object.assign(new Error(unavailableHint()), { code: 'OFFICE_RENDER_UNAVAILABLE' });
    return serial(async () => {
        const root = baseDir();
        const work = path.join(root, 'work', `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`);
        await fsp.mkdir(work, { recursive: true });
        const profile = path.join(root, 'profile');
        await fsp.mkdir(profile, { recursive: true });
        const ext = path.extname(source).toLowerCase();
        const input = path.join(work, `input${ext}`);
        await previewCopy(source, input);
        const outDir = path.join(work, 'out');
        await fsp.mkdir(outDir, { recursive: true });
        try {
            await execFileAsync(soffice, [`-env:UserInstallation=${pathToFileURL(profile).href}`, '--headless', '--norestore', '--nologo', '--convert-to', format, '--outdir', outDir, input], {
                timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: { ...process.env, TMPDIR: work, TEMP: work, TMP: work, ...(fontConfig() ? { FONTCONFIG_FILE: fontConfig() } : {}) }
            });
        } catch (error) {
            await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
            throw Object.assign(new Error(`LibreOffice 转换失败：${String(error.message || '').split('\n')[0].slice(0, 200)}`), { code: 'OFFICE_RENDER_FAILED' });
        }
        const out = (await fsp.readdir(outDir)).find(name => name.toLowerCase().endsWith(`.${format.split(':')[0].toLowerCase()}`));
        if (!out) {
            await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
            throw Object.assign(new Error('LibreOffice 没有生成输出文件'), { code: 'OFFICE_RENDER_FAILED' });
        }
        return { file: path.join(outDir, out), work };
    });
}

async function pdfPages(pdf) {
    if (status().raster === 'electron') return electronRaster.pageCount(pdf).catch(() => 0);
    const pdfinfo = popplerPath('pdfinfo');
    if (!pdfinfo) return 0;
    try {
        const { stdout } = await execFileAsync(pdfinfo, [pdf], { timeout: 20000, windowsHide: true });
        return Number(String(stdout).match(/^Pages:\s+(\d+)/m)?.[1] || 0);
    } catch (_error) { return 0; }
}

/** PDF 指定页转 PNG：scaleTo 是长边像素 */
async function pdfToPngs(pdf, outDir, { first = 1, last = 0, scaleTo = 480 } = {}) {
    const { pdftoppm, raster } = status();
    if (raster === 'electron') return electronRaster.toPngs(pdf, outDir, { first, last, scaleTo });
    if (!pdftoppm) return [];
    const prefix = path.join(outDir, 'page');
    const args = ['-png', '-scale-to', String(scaleTo), '-f', String(first)];
    if (last) args.push('-l', String(last));
    await execFileAsync(pdftoppm, [...args, pdf, prefix], { timeout: 120000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
    return (await fsp.readdir(outDir)).filter(name => /^page-\d+\.png$/.test(name))
        .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
        .map(name => path.join(outDir, name));
}

// ── 总览图：多页拼成一张，左上角标页码，模型一次就能看完整份文档 ─────────
const DIGITS = {
    0: ['111', '101', '101', '101', '111'], 1: ['010', '110', '010', '010', '111'], 2: ['111', '001', '111', '100', '111'],
    3: ['111', '001', '111', '001', '111'], 4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'],
    6: ['111', '100', '111', '101', '111'], 7: ['111', '001', '010', '010', '010'], 8: ['111', '101', '111', '101', '111'],
    9: ['111', '101', '111', '001', '111']
};

function fillRect(png, x, y, w, h, [r, g, b]) {
    for (let yy = Math.max(0, y); yy < Math.min(png.height, y + h); yy += 1) {
        for (let xx = Math.max(0, x); xx < Math.min(png.width, x + w); xx += 1) {
            const i = (png.width * yy + xx) << 2;
            png.data[i] = r; png.data[i + 1] = g; png.data[i + 2] = b; png.data[i + 3] = 255;
        }
    }
}

function drawNumber(png, x, y, number, scale = 4) {
    const text = String(number);
    const w = text.length * 4 * scale + scale * 2;
    const h = 7 * scale;
    fillRect(png, x, y, w, h, [31, 41, 55]);
    [...text].forEach((digit, index) => {
        DIGITS[digit].forEach((row, ry) => [...row].forEach((bit, rx) => {
            if (bit === '1') fillRect(png, x + scale * 2 + index * 4 * scale + rx * scale, y + scale + ry * scale, scale, scale, [255, 255, 255]);
        }));
    });
}

// 页码画在每页上方的空白条里，不压住页面内容
function contactSheet(files, { cols, gap = 16, startNumber = 1 } = {}) {
    const images = files.map(file => PNG.sync.read(fs.readFileSync(file)));
    if (!images.length) return null;
    const label = 34;
    const cellW = Math.max(...images.map(img => img.width));
    const cellH = Math.max(...images.map(img => img.height)) + label;
    const columns = cols || (images.length <= 4 ? 2 : images.length <= 9 ? 3 : 4);
    const rows = Math.ceil(images.length / columns);
    const sheet = new PNG({ width: columns * cellW + (columns + 1) * gap, height: rows * cellH + (rows + 1) * gap });
    fillRect(sheet, 0, 0, sheet.width, sheet.height, [226, 232, 240]);
    images.forEach((img, index) => {
        const x0 = gap + (index % columns) * (cellW + gap);
        const y0 = gap + Math.floor(index / columns) * (cellH + gap);
        drawNumber(sheet, x0, y0 + 2, startNumber + index);
        // 页面加一圈细边框，白底页面在浅灰底上也能分清边界
        fillRect(sheet, x0 - 1, y0 + label - 1, img.width + 2, img.height + 2, [148, 163, 184]);
        PNG.bitblt(img, sheet, 0, 0, img.width, img.height, x0, y0 + label);
    });
    return PNG.sync.write(sheet);
}

function previewDir(owner) {
    const artifacts = require('../agent-artifacts');
    const dir = path.join(artifacts.ownerDir(owner || 'default::local'), 'office-previews');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
}

function stampName(file) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
    const stem = path.basename(file, path.extname(file)).replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40) || 'doc';
    return `${stamp}-${stem}-${crypto.randomBytes(2).toString('hex')}`;
}

/**
 * 渲染预览：返回 { available, pages, sheets: [总览图路径], pageImages: [单页大图], hint }。
 * pages 指定时（如 [3, 5]）额外输出这些页的大图，便于看细节。
 */
async function renderPreview(file, { owner, pages = [], maxSheetPages = 24 } = {}) {
    if (!status().available) return { available: false, hint: unavailableHint(), sheets: [], pageImages: [] };
    const isPdf = path.extname(file).toLowerCase() === '.pdf';
    const converted = isPdf ? { file, work: null } : await convert(file, 'pdf');
    const tmp = await fsp.mkdtemp(path.join(converted.work || path.join(baseDir(), 'work'), 'png-')).catch(async () => {
        await fsp.mkdir(path.join(baseDir(), 'work'), { recursive: true });
        return fsp.mkdtemp(path.join(baseDir(), 'work', 'png-'));
    });
    try {
        const total = await pdfPages(converted.file);
        const outDir = previewDir(owner);
        const name = stampName(file);
        const sheets = [];
        const thumbs = await pdfToPngs(converted.file, tmp, { first: 1, last: Math.min(total || maxSheetPages, maxSheetPages), scaleTo: 520 });
        // 一张总览图最多 12 页，页数多时分成几张
        for (let start = 0; start < thumbs.length; start += 12) {
            const buffer = contactSheet(thumbs.slice(start, start + 12), { startNumber: start + 1 });
            if (!buffer) continue;
            const target = path.join(outDir, `${name}-overview${thumbs.length > 12 ? `-${start / 12 + 1}` : ''}.png`);
            await fsp.writeFile(target, buffer, { mode: 0o600 });
            sheets.push(target);
        }
        const pageImages = [];
        for (const page of [...new Set(pages.map(Number).filter(n => Number.isInteger(n) && n >= 1 && (!total || n <= total)))].slice(0, 4)) {
            const dir = await fsp.mkdtemp(path.join(tmp, 'p'));
            const [big] = await pdfToPngs(converted.file, dir, { first: page, last: page, scaleTo: 1600 });
            if (!big) continue;
            const target = path.join(outDir, `${name}-p${page}.png`);
            await fsp.copyFile(big, target);
            pageImages.push(target);
        }
        if (Math.random() < 0.1) prune(outDir, 14).catch(() => {});
        return { available: true, pages: total || thumbs.length, sheets, pageImages, truncated: total > maxSheetPages };
    } finally {
        await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
        if (converted.work) await fsp.rm(converted.work, { recursive: true, force: true }).catch(() => {});
    }
}

async function prune(dir, keepDays) {
    const cutoff = Date.now() - keepDays * 86400000;
    for (const name of await fsp.readdir(dir).catch(() => [])) {
        const file = path.join(dir, name);
        const stat = await fsp.stat(file).catch(() => null);
        if (stat && stat.isFile() && stat.mtimeMs < cutoff) await fsp.unlink(file).catch(() => {});
    }
}

// ── 对话预览：Office 文件转成 PDF 缓存（按路径 + 修改时间 + 大小），交给现有的 PDF 预览 ─────────
const pending = new Map();
async function cachedPdf(abs, stat) {
    const key = crypto.createHash('sha1').update(`${abs}\n${stat.mtimeMs}\n${stat.size}`).digest('hex');
    const dir = path.join(baseDir(), 'cache');
    const target = path.join(dir, `${key}.pdf`);
    if (fs.existsSync(target)) return target;
    if (pending.has(key)) return pending.get(key);
    const job = (async () => {
        await fsp.mkdir(dir, { recursive: true });
        const converted = await convert(abs, 'pdf');
        try {
            await fsp.copyFile(converted.file, target);
        } finally {
            await fsp.rm(converted.work, { recursive: true, force: true }).catch(() => {});
        }
        if (Math.random() < 0.1) prune(dir, 7).catch(() => {});
        return target;
    })().finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
}

/**
 * 公式复核：让 LibreOffice 重算一遍，找出结果是错误值（#REF! #DIV/0! #NAME? #VALUE! #N/A）的单元格。
 * 返回 { checked, errors: [{ sheet, cell, formula, value }] }；不能渲染时 checked=false。
 */
async function checkFormulas(xlsxFile) {
    if (!status().canPdf) return { checked: false, errors: [] };
    const converted = await convert(xlsxFile, 'xlsx:Calc MS Excel 2007 XML');
    try {
        const ExcelJS = require('exceljs');
        const book = new ExcelJS.Workbook();
        await book.xlsx.readFile(converted.file);
        const errors = [];
        book.eachSheet(sheet => {
            sheet.eachRow(row => row.eachCell(cell => {
                const value = cell.value;
                const result = value && typeof value === 'object' && 'formula' in value ? value.result : value;
                const error = result && typeof result === 'object' && result.error ? result.error : (typeof result === 'string' && /^#(REF!|DIV\/0!|NAME\?|VALUE!|N\/A|NUM!|NULL!)$/.test(result) ? result : '');
                if (error && errors.length < 30) errors.push({ sheet: sheet.name, cell: cell.address, formula: value?.formula || '', value: error });
            }));
        });
        return { checked: true, errors };
    } finally {
        await fsp.rm(converted.work, { recursive: true, force: true }).catch(() => {});
    }
}

module.exports = { status, resetStatus, sofficePath, unavailableHint, convert, renderPreview, cachedPdf, checkFormulas, contactSheet, baseDir };
