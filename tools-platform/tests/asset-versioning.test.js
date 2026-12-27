const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
    createFrontendHtmlMiddleware,
    createImmutableAssetMiddleware,
    fileHash,
    versionAssetUrls
} = require('../backend/models/asset-versioning');

const root = path.join(__dirname, '..');

function makeSandbox(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-asset-versioning-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, 'js/shared'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'css'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'pages'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'js/shared/platform-core.js'), 'console.log(1);');
    fs.writeFileSync(path.join(dir, 'css/shared.css'), 'body{}');
    fs.writeFileSync(path.join(dir, 'pages/local.js'), 'void 0;');
    return dir;
}

function fakeRes() {
    const headers = {};
    return {
        headers,
        body: null,
        getHeader: name => headers[name.toLowerCase()],
        setHeader(name, value) { headers[name.toLowerCase()] = value; },
        type(value) { headers['content-type'] = value; return this; },
        status() { return this; },
        send(body) { this.body = body; return this; }
    };
}

test('versionAssetUrls appends content hashes and replaces stale manual versions', t => {
    const dir = makeSandbox(t);
    const navHash = fileHash(path.join(dir, 'js/shared/platform-core.js'));
    const html = [
        '<link rel="stylesheet" href="/css/shared.css">',
        '<script src="/js/shared/platform-core.js?v=20261013-02"></script>',
        "<script src='local.js'></script>",
        '<script src="https://cdnjs.cloudflare.com/x.js"></script>',
        '<script src="/js/missing.js"></script>',
        '<script src="/../outside.js"></script>'
    ].join('\n');
    const out = versionAssetUrls(html, { publicDir: dir, baseDir: path.join(dir, 'pages') });

    assert.match(out, new RegExp(`/js/shared/platform-core\\.js\\?v=${navHash}"`));
    assert.match(out, /href="\/css\/shared\.css\?v=[0-9a-f]{10}"/);
    assert.match(out, /src='local\.js\?v=[0-9a-f]{10}'/);
    assert.match(out, /src="https:\/\/cdnjs\.cloudflare\.com\/x\.js"/);
    assert.match(out, /src="\/js\/missing\.js"/);
    assert.match(out, /src="\/\.\.\/outside\.js"/);
});

test('content hash changes when the file changes', t => {
    const dir = makeSandbox(t);
    const file = path.join(dir, 'js/shared/platform-core.js');
    const before = fileHash(file);
    fs.writeFileSync(file, 'console.log("changed, longer");');
    assert.notEqual(fileHash(file), before);
});

function importMap(html) {
    return JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]).imports;
}

test('module dependency maps version nested imports, re-exports, dynamic imports and cycles by content', t => {
    const dir = makeSandbox(t);
    const baseDir = path.join(dir, 'pages');
    fs.mkdirSync(path.join(baseDir, 'nested'));
    fs.writeFileSync(path.join(baseDir, 'entry.js'), "import './nested/child.js'; export * from './shared.js'; import('./lazy.js');");
    fs.writeFileSync(path.join(baseDir, 'nested/child.js'), "import '../shared.js'; import '../entry.js';");
    fs.writeFileSync(path.join(baseDir, 'shared.js'), 'export const version = 1;');
    fs.writeFileSync(path.join(baseDir, 'lazy.js'), "export { version } from './shared.js';");
    const html = '<script type="module" src="./entry.js"></script>';
    const served = versionAssetUrls(html, { publicDir: dir, baseDir });
    const map = importMap(served);
    for (const name of ['nested/child.js', 'shared.js', 'lazy.js']) {
        assert.equal(map['./' + name], `./${name}?v=${fileHash(path.join(baseDir, name))}`);
    }
    assert.ok(served.indexOf('type="importmap"') < served.indexOf('type="module"'));
    const entryHash = fileHash(path.join(baseDir, 'entry.js'));
    fs.writeFileSync(path.join(baseDir, 'shared.js'), 'export const version = "new release";');
    const after = versionAssetUrls(html, { publicDir: dir, baseDir });
    assert.equal(fileHash(path.join(baseDir, 'entry.js')), entryHash, 'entry did not change');
    assert.notEqual(importMap(after)['./shared.js'], map['./shared.js'], 'updated dependency gets a new URL even when its parents stay unchanged');
});

test('dependency maps preserve authored import maps and leave external, bare, missing and out-of-root imports alone', t => {
    const dir = makeSandbox(t);
    const baseDir = path.join(dir, 'pages');
    fs.writeFileSync(path.join(baseDir, 'entry.js'), "import 'bare-package'; import 'https://example.test/module.js'; import './missing.js'; import '../../outside.js'; import '/js/shared/platform-core.js';");
    const html = '<script src="./entry.js" type="module"></script>';
    const map = importMap(versionAssetUrls(html, { publicDir: dir, baseDir }));
    assert.deepEqual(Object.keys(map).filter(key => !key.includes('entry.js')), ['/js/shared/platform-core.js']);
    assert.equal(map['/js/shared/platform-core.js'], `/js/shared/platform-core.js?v=${fileHash(path.join(dir, 'js/shared/platform-core.js'))}`);
    const authored = '<script type="importmap">{"imports":{"bare-package":"/vendor.js"}}</script>' + html;
    const served = versionAssetUrls(authored, { publicDir: dir, baseDir });
    assert.equal((served.match(/type="importmap"/g) || []).length, 1);
    assert.match(served, /"bare-package":"\/vendor.js"/);
});

test('datacom entry and its note video dependency are versioned together when served as a custom tool', () => {
    const baseDir = path.join(root, 'backend/builtin-tools/datacom-protocol-expert');
    const served = versionAssetUrls(fs.readFileSync(path.join(baseDir, 'index.html'), 'utf8'), { publicDir: path.join(root, 'frontend'), baseDir });
    const map = importMap(served);
    assert.equal(map['./assets/note-video.js'], './assets/note-video.js?v=' + fileHash(path.join(baseDir, 'assets/note-video.js')));
    assert.ok(Object.keys(map).length > 15, 'transitive teaching and vendor modules are also covered');
    assert.equal(versionAssetUrls(served, { publicDir: path.join(root, 'frontend'), baseDir }), served, 'serving twice does not duplicate the map');
});

test('frontend html middleware serves versioned pages and skips non-html paths', t => {
    const dir = makeSandbox(t);
    fs.writeFileSync(path.join(dir, 'pages/a.html'), '<script src="/js/shared/platform-core.js"></script>');
    const middleware = createFrontendHtmlMiddleware(dir);

    const res = fakeRes();
    middleware({ method: 'GET', path: '/pages/a.html' }, res, () => assert.fail('should serve'));
    assert.match(res.body, /platform-core\.js\?v=[0-9a-f]{10}/);
    assert.equal(res.headers['cache-control'], 'no-cache');

    let passed = 0;
    middleware({ method: 'GET', path: '/js/shared/platform-core.js' }, fakeRes(), () => passed++);
    middleware({ method: 'GET', path: '/pages/missing.html' }, fakeRes(), () => passed++);
    middleware({ method: 'POST', path: '/pages/a.html' }, fakeRes(), () => passed++);
    assert.equal(passed, 3);
});

test('only requests carrying the current hash get long-lived caching', t => {
    const dir = makeSandbox(t);
    const middleware = createImmutableAssetMiddleware(dir);
    const hash = fileHash(path.join(dir, 'js/shared/platform-core.js'));

    const fresh = fakeRes();
    middleware({ method: 'GET', path: '/js/shared/platform-core.js', query: { v: hash } }, fresh, () => {});
    assert.match(fresh.headers['cache-control'], /immutable/);

    const stale = fakeRes();
    middleware({ method: 'GET', path: '/js/shared/platform-core.js', query: { v: '20261013-02' } }, stale, () => {});
    assert.equal(stale.headers['cache-control'], undefined);
});

test('frontend html no longer carries hand-maintained ?v= on local js/css', () => {
    const offenders = [];
    const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.html')) {
                const matches = fs.readFileSync(full, 'utf8')
                    .match(/(?:src|href)=["'](?![a-z]+:|\/\/)[^"'?#\s]+\.(?:m?js|css)\?v=[^"']*["']/gi) || [];
                matches.forEach(match => offenders.push(`${path.relative(root, full)}: ${match}`));
            }
        }
    };
    walk(path.join(root, 'frontend'));
    assert.deepEqual(offenders, [], 'Versions are added by backend/models/asset-versioning.js; drop the manual ?v=');
});

const f12ToolDir = path.join(root, 'backend/builtin-tools/f12-to-extension');

test('F12 packer scripts are versioned by content when the tool page is served', () => {
    // server.js serves custom-tool pages through versionAssetUrls with the tool directory as baseDir.
    const html = fs.readFileSync(path.join(f12ToolDir, 'index.html'), 'utf8');
    const local = [...html.matchAll(/<script src="(\.\/[^"]+)"/g)].map(match => match[1]);
    assert.ok(local.includes('./netcare-settings.js') && local.includes('./packer-core.js'));
    assert.deepEqual(local.filter(src => src.includes('?')), [], 'Drop the manual ?v=; content hashes are added when served');
    const served = versionAssetUrls(html, { publicDir: path.join(root, 'frontend'), baseDir: f12ToolDir });
    for (const src of local) {
        const hash = fileHash(path.join(f12ToolDir, src));
        assert.ok(hash, `${src} is missing`);
        assert.ok(served.includes(`src="${src}?v=${hash}"`), `${src} is not versioned by content`);
    }
});

test('F12 built-in catalog points at existing scripts without hand-maintained versions', () => {
    const catalog = require(path.join(f12ToolDir, 'builtin-catalog.js'));
    for (const [id, preset] of Object.entries(catalog)) {
        if (!preset.file) continue;
        // The packer fetches these with a cache-busting query, so they need no version of their own.
        assert.match(preset.file, /^\.\/[\w.-]+\.js$/, id);
        assert.ok(fs.existsSync(path.join(f12ToolDir, preset.file)), `${id}: ${preset.file} is missing`);
    }
    assert.match(fs.readFileSync(path.join(f12ToolDir, 'index.html'), 'utf8'), /fetch\(preset\.file \+ '\?t=' \+ Date\.now\(\)\)/);
});

test('versionAssetUrls mirrors common CDN vendor libraries to local copies with hashes and strips SRI', () => {
    const publicDir = path.join(root, 'frontend');
    const html = [
        '<script src="https://cdn.tailwindcss.com"></script>',
        '<link href="https://cdnjs.cloudflare.com/ajax/libs/bootstrap/5.3.0/css/bootstrap.min.css" rel="stylesheet" integrity="sha384-fake" crossorigin="anonymous">',
        '<script src="https://cdnjs.cloudflare.com/ajax/libs/bootstrap/5.3.0/js/bootstrap.bundle.min.js" integrity="sha384-fake" crossorigin="anonymous"></script>',
        '<script src="https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js"></script>',
        '<script src="https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js"></script>',
        '<script src="https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js"></script>',
        '<script src="https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js"></script>',
        '<script src="https://cdnjs.cloudflare.com/ajax/libs/FileSaver.js/2.0.5/FileSaver.min.js"></script>',
        '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.9/dist/chart.umd.min.js"></script>',
        '<script src="https://cdn.jsdelivr.net/npm/sortablejs@latest/Sortable.min.js"></script>',
        '<script src="https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js"></script>',
        '<script src="https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js"></script>',
        '<script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js"></script>',
        '<script src="https://cdnjs.cloudflare.com/ajax/libs/echarts/5.4.3/echarts.min.js"></script>',
        '<script src="https://example.invalid/custom-unmapped.js"></script>'
    ].join('\n');

    const served = versionAssetUrls(html, { publicDir });
    const expectedPaths = [
        '/js/vendor/tailwindcss-3.4.17.js',
        '/js/vendor/bootstrap-5.3.0.min.css',
        '/js/vendor/bootstrap-5.3.0.bundle.min.js',
        '/js/shared/xlsx.full.min.js',
        '/js/vendor/xlsx-js-style.bundle.js',
        '/js/shared/exceljs.min.js',
        '/js/shared/jszip.min.js',
        '/js/vendor/FileSaver.min.js',
        '/js/vendor/chart.umd.min.js',
        '/js/vendor/Sortable.min.js',
        '/js/vendor/pptxgen.bundle.js',
        '/js/shared/html2canvas.min.js',
        '/js/shared/jspdf.umd.min.js',
        '/js/vendor/echarts.min.js'
    ];
    for (const rel of expectedPaths) {
        const hash = fileHash(path.join(publicDir, rel));
        assert.ok(hash, `local vendor file must exist: ${rel}`);
        assert.ok(served.includes(`${rel}?v=${hash}`), `expected rewritten & versioned URL for ${rel}`);
    }
    assert.doesNotMatch(served, /integrity=|crossorigin=/);
    assert.match(served, /https:\/\/example\.invalid\/custom-unmapped\.js/);
    assert.equal(versionAssetUrls(served, { publicDir }), served, 'local mirror rewrite must be idempotent');

    // Core platform pages must reference local vendor assets directly
    for (const page of ['bigscreen.html', 'monthly.html', 'report.html', 'sla.html', 'frt.html']) {
        const content = fs.readFileSync(path.join(publicDir, 'pages', page), 'utf8');
        assert.doesNotMatch(content, /cdnjs\.cloudflare\.com/, `${page} should not depend on external cdnjs`);
    }
});
