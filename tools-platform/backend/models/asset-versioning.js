const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

// 按文件内容自动给 HTML 中引用的本地 js/css 追加 ?v=<hash>，取代手工维护版本号。
// 哈希按 mtime+size 缓存，文件变化后自动失效。

const hashCache = new Map();
const moduleImportCache = new Map();

// <script src="..."> / <link href="...">，仅匹配无查询串或只带 ?v= 的本地 js/css。
const ASSET_REF_RE = /(<(?:script|link)\b[^>]*?\s(?:src|href)=)(["'])([^"'?#\s]+\.(?:m?js|css))(?:\?v=[^"'#&\s]*)?\2/gi;
const EXTERNAL_TAG_RE = /<(script|link)\b[^>]*?\s(?:src|href)=(["'])(https?:\/\/[^"'#\s]+)\2[^>]*>/gi;

// 常见公共 CDN 库本地镜像：在线服务返回页面时优先切到本地静态副本（消除内网限流/断网首屏报错），
// 仅当本地文件存在时生效，且自动剥离外网 SRI integrity 以免小版本差异被浏览器拦截；独立下载导出不经此路径。
const CDN_LOCAL_MIRRORS = [
    { re: /^https?:\/\/cdn\.tailwindcss\.com(?:\/(?:3(?:\.\d+){0,2})?)?(?:\/|\?[^"'#]*)?$/i, local: '/js/vendor/tailwindcss-3.4.17.js' },
    { re: /^https?:\/\/(?:cdnjs\.cloudflare\.com\/ajax\/libs\/bootstrap\/5\.[^/]+\/css\/bootstrap\.min\.css|cdn\.jsdelivr\.net\/npm\/bootstrap@5[^/]*\/dist\/css\/bootstrap\.min\.css|unpkg\.com\/bootstrap@5[^/]*\/dist\/css\/bootstrap\.min\.css)$/i, local: '/js/vendor/bootstrap-5.3.0.min.css' },
    { re: /^https?:\/\/(?:cdnjs\.cloudflare\.com\/ajax\/libs\/bootstrap\/5\.[^/]+\/js\/bootstrap\.bundle\.min\.js|cdn\.jsdelivr\.net\/npm\/bootstrap@5[^/]*\/dist\/js\/bootstrap\.bundle\.min\.js|unpkg\.com\/bootstrap@5[^/]*\/dist\/js\/bootstrap\.bundle\.min\.js)$/i, local: '/js/vendor/bootstrap-5.3.0.bundle.min.js' },
    { re: /^https?:\/\/(?:cdnjs\.cloudflare\.com\/ajax\/libs\/echarts\/5\.[^/]+\/echarts\.min\.js|cdn\.jsdelivr\.net\/npm\/echarts@5[^/]*\/dist\/echarts\.min\.js|unpkg\.com\/echarts@5[^/]*\/dist\/echarts\.min\.js)$/i, local: '/js/vendor/echarts.min.js' },
    { re: /^https?:\/\/(?:cdnjs\.cloudflare\.com\/ajax\/libs\/xlsx\/[^/]+\/xlsx\.full\.min\.js|cdn\.sheetjs\.com\/xlsx-[^/]+\/package\/dist\/xlsx\.full\.min\.js|cdn\.jsdelivr\.net\/npm\/xlsx@[^/]+\/dist\/xlsx\.full\.min\.js|unpkg\.com\/xlsx@[^/]+\/dist\/xlsx\.full\.min\.js)$/i, local: '/js/shared/xlsx.full.min.js' },
    { re: /^https?:\/\/(?:cdn\.jsdelivr\.net\/npm\/xlsx-js-style@[^/]+\/dist\/xlsx\.bundle\.js|unpkg\.com\/xlsx-js-style@[^/]+\/dist\/xlsx\.bundle\.js)$/i, local: '/js/vendor/xlsx-js-style.bundle.js' },
    { re: /^https?:\/\/(?:cdnjs\.cloudflare\.com\/ajax\/libs\/exceljs\/4\.[^/]+\/exceljs\.min\.js|cdn\.jsdelivr\.net\/npm\/exceljs@4[^/]*\/dist\/exceljs\.min\.js|unpkg\.com\/exceljs@4[^/]*\/dist\/exceljs\.min\.js)$/i, local: '/js/shared/exceljs.min.js' },
    { re: /^https?:\/\/(?:cdnjs\.cloudflare\.com\/ajax\/libs\/jszip\/3\.[^/]+\/jszip\.min\.js|cdn\.jsdelivr\.net\/npm\/jszip@3[^/]*\/dist\/jszip\.min\.js|unpkg\.com\/jszip@3[^/]*\/dist\/jszip\.min\.js)$/i, local: '/js/shared/jszip.min.js' },
    { re: /^https?:\/\/(?:cdnjs\.cloudflare\.com\/ajax\/libs\/FileSaver\.js\/2\.[^/]+\/FileSaver\.min\.js|cdn\.jsdelivr\.net\/npm\/file-saver@2[^/]*\/dist\/FileSaver\.min\.js|unpkg\.com\/file-saver@2[^/]*\/dist\/FileSaver\.min\.js)$/i, local: '/js/vendor/FileSaver.min.js' },
    { re: /^https?:\/\/(?:cdnjs\.cloudflare\.com\/ajax\/libs\/html2canvas\/1\.[^/]+\/html2canvas\.min\.js|cdn\.jsdelivr\.net\/npm\/html2canvas@1[^/]*\/dist\/html2canvas\.min\.js|unpkg\.com\/html2canvas@1[^/]*\/dist\/html2canvas\.min\.js)$/i, local: '/js/shared/html2canvas.min.js' },
    { re: /^https?:\/\/(?:cdnjs\.cloudflare\.com\/ajax\/libs\/jspdf\/2\.[^/]+\/jspdf\.umd\.min\.js|cdn\.jsdelivr\.net\/npm\/jspdf@2[^/]*\/dist\/jspdf\.umd\.min\.js|unpkg\.com\/jspdf@2[^/]*\/dist\/jspdf\.umd\.min\.js)$/i, local: '/js/shared/jspdf.umd.min.js' },
    { re: /^https?:\/\/(?:cdn\.jsdelivr\.net\/npm\/chart\.js@4[^/]*\/dist\/chart\.umd\.min\.js|cdnjs\.cloudflare\.com\/ajax\/libs\/Chart\.js\/4\.[^/]+\/chart\.umd\.min\.js|unpkg\.com\/chart\.js@4[^/]*\/dist\/chart\.umd\.min\.js)$/i, local: '/js/vendor/chart.umd.min.js' },
    { re: /^https?:\/\/(?:cdn\.jsdelivr\.net\/npm\/sortablejs@[^/]+\/Sortable\.min\.js|cdnjs\.cloudflare\.com\/ajax\/libs\/Sortable\/1\.[^/]+\/Sortable\.min\.js|unpkg\.com\/sortablejs@[^/]+\/Sortable\.min\.js)$/i, local: '/js/vendor/Sortable.min.js' },
    { re: /^https?:\/\/(?:cdn\.jsdelivr\.net\/npm\/pptxgenjs@3[^/]*\/dist\/pptxgen\.bundle\.js|unpkg\.com\/pptxgenjs@3[^/]*\/dist\/pptxgen\.bundle\.js)$/i, local: '/js/vendor/pptxgen.bundle.js' }
];

function isInside(dir, filePath) {
    const rel = path.relative(dir, filePath);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function fileHash(absPath) {
    let stat;
    try {
        stat = fs.statSync(absPath);
    } catch {
        return null;
    }
    if (!stat.isFile()) return null;
    const cached = hashCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.hash;
    const hash = crypto.createHash('sha1').update(fs.readFileSync(absPath)).digest('hex').slice(0, 10);
    hashCache.set(absPath, { mtimeMs: stat.mtimeMs, size: stat.size, hash });
    return hash;
}

function resolveAssetPath(url, { publicDir, baseDir }) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) return null;
    let decoded;
    try {
        decoded = decodeURI(url);
    } catch {
        return null;
    }
    if (decoded.startsWith('/')) {
        const absPath = path.join(publicDir, decoded);
        return isInside(publicDir, absPath) ? absPath : null;
    }
    if (!baseDir) return null;
    const absPath = path.resolve(baseDir, decoded);
    return isInside(baseDir, absPath) ? absPath : null;
}

function moduleImports(file) {
    const hash = fileHash(file);
    if (!hash) return [];
    const cached = moduleImportCache.get(file);
    if (cached?.hash === hash) return cached.imports;
    const imports = new Set();
    try {
        const ast = acorn.parse(fs.readFileSync(file, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module' });
        const walk = node => {
            if (!node || typeof node !== 'object') return;
            if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type)
                && typeof node.source?.value === 'string') imports.add(node.source.value);
            for (const value of Object.values(node)) {
                if (Array.isArray(value)) value.forEach(walk);
                else if (value && typeof value === 'object') walk(value);
            }
        };
        walk(ast);
    } catch (_) { /* 非标准模块保持原有加载行为 */ }
    const result = [...imports];
    moduleImportCache.set(file, { hash, imports: result });
    return result;
}

// HTML 中的入口带版本还不够：浏览器会单独缓存它导入的每一个模块。
// 在页面里生成依赖映射，文件任意层级更新都会拿到自己的新内容版本。
// 使用 import map 而不改写 JS 响应，保留循环依赖、相对路径和文件哈希的语义。
function versionModuleDependencies(html, { publicDir, baseDir }) {
    if (!baseDir || /<script\b[^>]*\btype\s*=\s*["']?importmap\b/i.test(html)) return html;
    const entries = [...html.matchAll(/<script\b[^>]*>/gi)].filter(match => /\btype\s*=\s*(?:["']module["']|module(?=\s|>))/i.test(match[0]));
    if (!entries.length) return html;
    const imports = {};
    const visited = new Set();
    const cleanUrl = url => url.replace(/[?#].*$/, '');
    const localUrl = url => !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)
        && (!url.includes('?') || /\?v=[^&#]*$/.test(url));
    const visit = (file, url) => {
        const hash = fileHash(file);
        if (!hash) return;
        const key = url.startsWith('/') || url.startsWith('.') ? url : './' + url;
        imports[key] = `${cleanUrl(key)}?v=${hash}`;
        if (visited.has(file)) return;
        visited.add(file);
        for (const specifier of moduleImports(file)) {
            if (!localUrl(specifier) || !/^(?:\.?\.?\/)/.test(specifier)) continue;
            const name = cleanUrl(specifier);
            let target;
            try {
                target = name.startsWith('/') ? resolveAssetPath(name, { publicDir, baseDir }) : path.resolve(path.dirname(file), decodeURI(name));
            } catch (_) { continue; }
            if (!target || !(isInside(baseDir, target)
                || ((name.startsWith('/') || isInside(publicDir, file)) && isInside(publicDir, target)))) continue;
            const nextUrl = name.startsWith('/') ? specifier
                : path.posix.join(path.posix.dirname(cleanUrl(url)), specifier);
            visit(target, nextUrl);
        }
    };
    for (const entry of entries) {
        const src = /\bsrc\s*=\s*(["'])(.*?)\1/i.exec(entry[0])?.[2];
        if (!src || !localUrl(src)) continue;
        const file = resolveAssetPath(cleanUrl(src), { publicDir, baseDir });
        if (file) visit(file, src);
    }
    if (!Object.keys(imports).length) return html;
    const json = JSON.stringify({ imports }).replace(/</g, '\\u003c');
    const index = entries[0].index;
    return html.slice(0, index) + `<script type="importmap">${json}</script>\n` + html.slice(index);
}

function matchLocalVendorMirror(url, publicDir) {
    if (!publicDir) return null;
    for (const entry of CDN_LOCAL_MIRRORS) {
        if (!entry.re.test(url)) continue;
        const absPath = resolveAssetPath(entry.local, { publicDir });
        if (absPath && fileHash(absPath)) return entry.local;
    }
    return null;
}

function rewriteExternalVendorUrls(html, { publicDir } = {}) {
    if (!publicDir) return String(html);
    return String(html).replace(EXTERNAL_TAG_RE, (tag, _name, quote, url) => {
        const local = matchLocalVendorMirror(url, publicDir);
        if (!local) return tag;
        return tag
            .replace(`${quote}${url}${quote}`, `${quote}${local}${quote}`)
            .replace(/\s+integrity=(["'])[^"']*\1/gi, '')
            .replace(/\s+crossorigin(?:=(["'])[^"']*\1)?/gi, '');
    });
}

function versionAssetUrls(html, { publicDir, baseDir } = {}) {
    const localized = rewriteExternalVendorUrls(html, { publicDir });
    const versioned = localized.replace(ASSET_REF_RE, (match, prefix, quote, url) => {
        const absPath = resolveAssetPath(url, { publicDir, baseDir });
        const hash = absPath && fileHash(absPath);
        return hash ? `${prefix}${quote}${url}?v=${hash}${quote}` : match;
    });
    return versionModuleDependencies(versioned, { publicDir, baseDir });
}

// 工具采用固定主题，平台首页切换只影响外层。原生暗色展示页按设计保留暗色。
const NATIVE_DARK_TOOL_PATHS = new Set([
    'pages/bigscreen.html', 'pages/project-evolution.html', 'pages/storage.html',
    'pages/privacy.html', 'pages/terms.html',
    'custom-tools/particle-effects', 'custom-tools/tool-msh8aro4'
]);
function toolThemeForPath(toolPath = '', html = '') {
    for (const [tag] of String(html).matchAll(/<meta\b[^>]*>/gi)) {
        if (!/\bname\s*=\s*["']tools-tool-theme["']/i.test(tag)) continue;
        const explicit = /\bcontent\s*=\s*["'](dark|light)["']/i.exec(tag);
        if (explicit) return explicit[1].toLowerCase();
    }
    const key = String(toolPath).replace(/\\/g, '/').replace(/^\/+/, '');
    return [...NATIVE_DARK_TOOL_PATHS].some(p => key === p || key.startsWith(p + '/')) ? 'dark' : 'light';
}
function injectPlatformTheme(html, { toolPath = '' } = {}) {
    let source = String(html);
    const theme = toolThemeForPath(toolPath, source);
    const mobileLayout = require('./tool-mobile-layout').classifyToolMobileLayout(source);
    // 已自行引用运行时的页面也要传入主题，并统一提前到 head 首部，避免旧偏好先影响首屏。
    source = source
        .replace(/<script\b[^>]*src=["'][^"']*\/js\/shared\/platform-theme\.js(?:\?[^"']*)?["'][^>]*>\s*<\/script>/gi, '')
        .replace(/<meta\b[^>]*name=["']tools-detected-mobile-layout["'][^>]*>/gi, '');
    const tags = versionAssetUrls(`<meta name="tools-detected-mobile-layout" content="${mobileLayout}"><script src="/js/shared/platform-theme.js" data-tool-theme="${theme}"></script>` +
        (source.includes('/js/shared/tool-navigation.js') ? '' : '<script src="/js/shared/tool-navigation.js"></script>') +
        (source.includes('/js/shared/elegant-scrollbars.js') ? '' : '<script src="/js/shared/elegant-scrollbars.js"></script>'),
        { publicDir: path.join(__dirname, '../../frontend') });
    const head = /<head\b[^>]*>/i.exec(source);
    return head ? source.slice(0, head.index + head[0].length) + tags + source.slice(head.index + head[0].length) : tags + source;
}
// 首页、登录页及自主管理明暗主题的页面
const THEME_EXEMPT = new Set(['index.html', 'login.html', 'pages/login.html', 'pages/startup.html', 'pages/cinema.html']);

function createFrontendHtmlSender(publicDir) {
    return function sendFrontendHtml(res, relPath) {
        const absPath = path.join(publicDir, relPath);
        let html;
        try {
            html = fs.readFileSync(absPath, 'utf8');
        } catch (error) {
            return res.status(404).send('Not found');
        }
        if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-cache');
        // Navigation applies even to theme-exempt pages.
        if (!html.includes('/js/shared/tool-navigation.js')) {
            const tag = '<script src="/js/shared/tool-navigation.js"></script>';
            html = /<head\b[^>]*>/i.test(html) ? html.replace(/<head\b[^>]*>/i, match => match + tag) : tag + html;
        }
        if (!THEME_EXEMPT.has(String(relPath).replace(/\\/g, '/').replace(/^\/+/, ''))) html = injectPlatformTheme(html, { toolPath: relPath });
        return res.type('html').send(versionAssetUrls(html, { publicDir, baseDir: path.dirname(absPath) }));
    };
}

// 拦截直接访问的 *.html，返回带内容版本号的页面。
function createFrontendHtmlMiddleware(publicDir) {
    const sendFrontendHtml = createFrontendHtmlSender(publicDir);
    return (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        let reqPath;
        try {
            reqPath = decodeURIComponent(req.path);
        } catch {
            return next();
        }
        if (!/\.html?$/i.test(reqPath)) return next();
        const absPath = path.join(publicDir, reqPath);
        if (!isInside(publicDir, absPath) || !fs.existsSync(absPath)) return next();
        return sendFrontendHtml(res, path.relative(publicDir, absPath));
    };
}

// 带当前内容哈希的 js/css 请求可以长期缓存；版本不匹配时交回默认的协商缓存。
function createImmutableAssetMiddleware(publicDir) {
    return (req, res, next) => {
        if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.query.v) return next();
        if (!/\.(?:m?js|css)$/i.test(req.path)) return next();
        const absPath = resolveAssetPath(req.path, { publicDir });
        if (absPath && fileHash(absPath) === String(req.query.v)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
        return next();
    };
}

module.exports = {
    injectPlatformTheme,
    toolThemeForPath,
    createFrontendHtmlMiddleware,
    createFrontendHtmlSender,
    createImmutableAssetMiddleware,
    fileHash,
    rewriteExternalVendorUrls,
    versionAssetUrls
};
