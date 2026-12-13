// 桌面端（Electron）把 PDF 页转成 PNG：用隐藏窗口里的 pdf.js 画到 canvas 上。
// Windows 绿色版通常没有 Poppler（pdftoppm），有了这个，只要装了 LibreOffice 就能出预览图和总览图。
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

// 后端在独立进程（utilityProcess）里时没有 BrowserWindow：转给主进程执行
let remote = null;
function configureRemote(fn) { remote = typeof fn === 'function' ? fn : null; }

function electron() {
    if (!process.versions.electron) return null;
    try {
        const mod = require('electron');
        return mod && mod.BrowserWindow && mod.app ? mod : null;
    } catch (_error) { return null; }
}

function pdfjsDir() {
    try { return path.dirname(path.dirname(require.resolve('pdfjs-dist/build/pdf.min.js'))); } catch (_error) { return ''; }
}

function supported() {
    if (remote) return Boolean(pdfjsDir());
    const e = electron();
    return Boolean(e && e.app.isReady() && pdfjsDir());
}

const PAGE_SCRIPT = `
window.__raster = async (opts) => {
    pdfjsLib.GlobalWorkerOptions.workerSrc = opts.worker;
    const doc = await pdfjsLib.getDocument({ url: opts.pdf, cMapUrl: opts.cmaps, cMapPacked: true, standardFontDataUrl: opts.fonts, isEvalSupported: false }).promise;
    const total = doc.numPages;
    const last = Math.min(opts.last || total, total);
    const images = [];
    for (let n = Math.max(1, opts.first || 1); n <= last && opts.render; n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: opts.scaleTo / Math.max(base.width, base.height) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        images.push(canvas.toDataURL('image/png'));
        page.cleanup();
    }
    await doc.destroy();
    return { total, images };
};`;

// 同一时间只开一个隐藏窗口
let queue = Promise.resolve();
function run(pdf, opts) {
    if (remote) return remote(pdf, opts);
    const task = queue.then(() => runNow(pdf, opts));
    queue = task.catch(() => {});
    return task;
}

async function runNow(pdf, { first = 1, last = 0, scaleTo = 480, render = true } = {}) {
    const { BrowserWindow } = electron();
    const dir = pdfjsDir();
    const win = new BrowserWindow({
        show: false, width: 800, height: 600, skipTaskbar: true, focusable: false,
        webPreferences: { sandbox: true, contextIsolation: false, nodeIntegration: false, offscreen: false, backgroundThrottling: false, javascript: true }
    });
    const timer = setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 120000);
    try {
        // 本地空白页（file://），能直接读 PDF、worker 和字体映射
        await win.loadFile(path.join(__dirname, 'pdf-raster.html'));
        const lib = path.join(dir, 'build', 'pdf.min.js');
        await win.webContents.executeJavaScript(`new Promise((ok, fail) => { const s = document.createElement('script'); s.src = ${JSON.stringify(pathToFileURL(lib).href)}; s.onload = () => ok(true); s.onerror = () => fail(new Error('pdf.js load failed')); (document.head || document.documentElement).appendChild(s); })`);
        await win.webContents.executeJavaScript(`${PAGE_SCRIPT}\ntrue;`);
        const result = await win.webContents.executeJavaScript(`window.__raster(${JSON.stringify({
            pdf: pathToFileURL(pdf).href,
            worker: pathToFileURL(path.join(dir, 'build', 'pdf.worker.min.js')).href,
            cmaps: pathToFileURL(path.join(dir, 'cmaps')).href + '/',
            fonts: pathToFileURL(path.join(dir, 'standard_fonts')).href + '/',
            first, last, scaleTo, render
        })})`);
        return { total: result.total, images: result.images.map(url => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')) };
    } finally {
        clearTimeout(timer);
        if (!win.isDestroyed()) win.destroy();
    }
}

async function pageCount(pdf) {
    return (await run(pdf, { render: false })).total;
}

/** 与 pdftoppm 相同的输出约定：outDir/page-N.png */
async function toPngs(pdf, outDir, { first = 1, last = 0, scaleTo = 480 } = {}) {
    const { images } = await run(pdf, { first, last, scaleTo });
    const files = [];
    for (let i = 0; i < images.length; i++) {
        const file = path.join(outDir, `page-${first + i}.png`);
        await fs.promises.writeFile(file, images[i]);
        files.push(file);
    }
    return files;
}

module.exports = { supported, pageCount, toPngs, configureRemote, _run: run };
