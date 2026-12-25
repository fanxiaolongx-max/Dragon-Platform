// 批脚本「专题分析」分类：在抓 CSV 的同一次站点访问里顺带抓专题全量 JSON，
// 经自动导入会话暂存，数据导入页处理时按类型分流到专题分析数据库，不进 CSV 分流。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-uiv-capture-extras-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'report-data');

const express = require('express');
const request = require('supertest');
const captureExtras = require('../backend/models/uiv-capture-extras');

const ORIGIN = 'http://localhost:3030';
const SESSION = 'd'.repeat(32), TOKEN = 'e'.repeat(32);

test.after(async () => {
    await require('../backend/models/app-db').closeDatabase().catch(() => {});
    fs.rmSync(sandbox, { recursive: true, force: true });
});

function netcareSnapshot(note = 'ok') {
    return {
        schema: 'uivf12-topic-snapshot', version: 1, platform: 'netcare',
        capturedAt: '2026-11-30T09:00:00.000Z', exportedAt: '2026-11-30T09:05:00.000Z', scope: { regionCode: 'X' }, settings: { note },
        data: {
            certificate: [{ need_reduce_cnt: 4, reduced_cnt: 1 }], eosProduct: [], eosVersion: [],
            change: { currentYear: 2026, previousYear: 2025, currentMonth: 11, rows: [] },
            interception: { currentYear: 2026, previousYear: 2025, currentMonth: 11, rows: [] },
            sr: { currentYear: 2026, previousYear: 2025, currentMonth: 11, summary: [], monthly: [] }
        }
    };
}

/** 在 VM 里加载 capture-extras.js + copy.js；专题运行时用一个桩代替真实的 NetCare 运行时 */
function loadBatchBuilder(runtimeSource) {
    const handler = { get: (target, key) => (key in target ? target[key] : new Proxy(function () {}, handler)), apply: () => new Proxy(function () {}, handler) };
    const context = { console, crypto: require('node:crypto').webcrypto, URL, setTimeout, clearTimeout, UIVT: key => key };
    context.window = context;
    context.location = { origin: ORIGIN };
    context.document = new Proxy({}, handler);
    context.localStorage = { getItem: () => null, setItem: () => {} };
    context.UIVNetCareAnalysis = { getRuntimeSource: () => runtimeSource };
    vm.createContext(context);
    for (const file of ['capture-extras.js', 'copy.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../frontend/js/uivf12', file), 'utf8'), context);
    }
    return context.buildUivBatchMacro;
}

/** 最小的目标站点页面：记录下载与发往本机平台的上传 */
function sitePage(uploads, downloads, hostname = 'netcare.huawei.com') {
    class HTMLAnchorElement { click() { downloads.push(this.download); } }
    const element = () => Object.assign(new HTMLAnchorElement(), { style: {}, setAttribute() {}, remove() {} });
    const context = {
        console: { log() {}, info() {}, warn() {}, error() {} },
        JSON, Promise, Blob, Date, Math, Object, Array, String, Number, Error, Map, Set, Uint8Array,
        crypto: require('node:crypto').webcrypto,
        setTimeout, clearTimeout, setInterval, clearInterval, HTMLAnchorElement, AbortController,
        URL: { createObjectURL: () => 'blob:site/' + Math.random(), revokeObjectURL() {} },
        location: { origin: 'https://' + hostname, hostname },
        name: '',
        document: { cookie: '', createElement: element, body: { appendChild() {}, removeChild() {} }, addEventListener() {} },
        fetch: async (url, init) => {
            if (String(url).startsWith(ORIGIN)) {
                uploads.push({ url: String(url), body: JSON.parse(init.body) });
                return { ok: true, status: 200, json: async () => ({ success: true }) };
            }
            return { ok: true, json: async () => ({}) };
        }
    };
    context.window = context;
    vm.createContext(context);
    return { context, run: source => vm.runInContext(`(async function(){\n${source}\n}).call(window)`, context) };
}

test('the script repository lists the built-in 专题分析 tasks and they cannot be stored as user scripts', () => {
    const scripts = captureExtras.listBuiltinCaptureScripts();
    assert.deepEqual(scripts.map(script => [script.category, script.captureExtra.platform]), [['专题分析', 'netcare'], ['专题分析', 'datafab']]);
    assert.ok(scripts.every(script => script.builtin && captureExtras.isBuiltinCaptureScriptId(script.id)));
    assert.equal(captureExtras.isBuiltinCaptureScriptId('user-script-1'), false);
    assert.equal(captureExtras.resolveKind('', netcareSnapshot()), 'topic-snapshot', 'the payload is recognised even without a declared kind');
    assert.equal(captureExtras.resolveKind('topic-snapshot', { rows: [] }), '');
});

test('a batch captures the topic JSON on the same site visit, after the CSV tasks, and sends it to the extras channel', async () => {
    const stubRuntime = `(function (root) {
        if (window.location.hostname !== 'netcare.huawei.com') return null;
        return { captureSnapshot: async function () { return ${JSON.stringify(netcareSnapshot('x'.repeat(300 * 1024) + '😀'))}; }, destroy: function () { window.__destroyed = true; } };
    })`;
    const build = loadBatchBuilder(stubRuntime);
    const [topic] = captureExtras.listBuiltinCaptureScripts();
    const csvTask = { name: 'cases.csv', url: 'https://netcare.huawei.com/api/cases', code: 'return "csv";' };
    const macro = build([topic, csvTask], 'all', { speed: 1, autoImportSessionId: SESSION, autoImportToken: TOKEN });
    const commands = macro.Commands;
    const at = description => commands.findIndex(command => command.Description === description);
    assert.equal(commands.filter(command => command.Command === 'open').length, 1, 'one visit to the site');
    assert.ok(at(`Run controllable UIVF12 script: ${csvTask.name}`) < at(`Run controllable UIVF12 script: ${topic.name}`), 'topic capture runs after the CSV tasks');

    const uploads = [], downloads = [];
    const page = sitePage(uploads, downloads);
    await page.run(commands[at('Install UIVF12 download recorder on the current site.')].Target);
    const result = await page.run(commands[at(`Run controllable UIVF12 script: ${topic.name}`)].Target);
    assert.match(result, /^topic-captured:NetCare专题全量数据_\d{14}\.json · 已进入自动导入$/);
    assert.equal(page.context.__destroyed, true, 'the hidden runtime is torn down');
    assert.equal(downloads.length, 1, 'a local JSON copy is still downloaded');
    assert.ok(uploads.every(upload => upload.url === `${ORIGIN}/api/uiv-auto-import/${SESSION}/extras?token=${TOKEN}`), 'never posted as CSV rows');
    assert.ok(uploads.length >= 2, 'large payloads are chunked');
    const text = uploads.map(upload => upload.body.text).join('');
    assert.deepEqual(JSON.parse(text), netcareSnapshot('x'.repeat(300 * 1024) + '😀'), 'chunks never split a surrogate pair');
    assert.ok(uploads.every(upload => upload.body.kind === 'topic-snapshot' && upload.body.chunkCount === uploads.length));

    // 在别的站点上执行时只跳过，不报错
    const other = sitePage([], [], 'other.example');
    await other.run(commands[at('Install UIVF12 download recorder on the current site.')].Target);
    assert.match(await other.run(commands[at(`Run controllable UIVF12 script: ${topic.name}`)].Target), /^topic-skipped:/);
});

test('extras are staged by the session and routed into topic snapshots by the logged-in import page', async () => {
    const { runWithTenant } = require('../backend/models/tenant-context');
    const topicRepo = require('../backend/models/topic-snapshots-repository');
    const app = express();
    app.use(express.json({ limit: '50mb' }));
    app.use('/api/uiv-auto-import', require('../backend/routes/uiv-auto-import'));
    app.use('/api/upload', (req, _res, next) => { req.user = { username: 'admin', role: 'admin' }; runWithTenant('team-topic', next); }, require('../backend/routes/upload'));
    const base = `/api/uiv-auto-import/${SESSION}`;
    const text = JSON.stringify(netcareSnapshot());
    const half = Math.ceil(text.length / 2);
    const chunk = (index, extra = {}) => ({ kind: 'topic-snapshot', name: 'NetCare专题全量数据_1.json', text: index ? text.slice(half) : text.slice(0, half), clientUploadId: '0123456789abcdef', chunkIndex: index, chunkCount: 2, ...extra });

    await request(app).post(`${base}/extras?token=${TOKEN}`).send(chunk(0)).expect(200);
    await request(app).post(`${base}/extras?token=${TOKEN}`).send(chunk(0)).expect(200); // 重试的分块不重复计入
    const done = (await request(app).post(`${base}/extras?token=${TOKEN}`).send(chunk(1)).expect(200)).body;
    assert.equal(done.complete, true);
    // 桌面端补传同名文件：跳过
    assert.equal((await request(app).post(`${base}/extras?token=${TOKEN}`).send(chunk(0, { clientUploadId: 'fedcba9876543210', fallback: true })).expect(200)).body.skipped, true);
    // 不认识的内容被拒绝
    await request(app).post(`${base}/extras?token=${TOKEN}`).send({ name: 'x.json', text: '{"rows":[]}', clientUploadId: '1111111111111111', chunkIndex: 0, chunkCount: 1 }).expect(400);
    await request(app).post(`${base}/extras?token=wrong`).send(chunk(0)).expect(400);

    const session = (await request(app).get(`${base}?token=${TOKEN}`).expect(200)).body;
    assert.deepEqual(session.extras.filter(extra => extra.status === 'staged').map(extra => [extra.kind, extra.name]), [['topic-snapshot', 'NetCare专题全量数据_1.json']]);
    assert.ok(session.extras.every(extra => !('text' in extra)), 'the session listing does not carry payloads');

    const first = (await request(app).post('/api/upload/auto-import-extras').send({ sessionId: SESSION, token: TOKEN }).expect(200)).body.extras;
    const imported = first.find(extra => extra.status === 'imported');
    assert.equal(imported.result.created, true);
    assert.equal(imported.result.target, '/topic-analysis');
    const again = (await request(app).post('/api/upload/auto-import-extras').send({ sessionId: SESSION, token: TOKEN }).expect(200)).body.extras;
    assert.equal(again.find(extra => extra.status === 'imported').result.id, imported.result.id, 'importing twice does not write twice');

    const saved = await runWithTenant('team-topic', () => topicRepo.listSnapshots({ platform: 'netcare' }));
    assert.equal(saved.items.length, 1, 'stored in the logged-in team space');
    assert.equal(saved.items[0].name, 'NetCare专题全量数据_1');
    await request(app).post('/api/upload/auto-import-extras').send({ sessionId: SESSION, token: 'f'.repeat(32) }).expect(404);

    await request(app).post(`${base}/status?token=${TOKEN}`).send({ status: 'completed' }).expect(200);
    assert.equal(fs.existsSync(path.join(process.env.TOOLS_DATA_DIR, 'tmp/uiv-auto-import', SESSION, 'extras')), false, 'staged payloads are removed once imported');
});

test('a built-in task can be viewed and run on its own: both forms download the JSON without an import session', async () => {
    const runtime = `function (root) { return { destroy() {}, captureSnapshot: async () => (${JSON.stringify(netcareSnapshot('standalone'))}) }; }`;
    const context = { window: {} };
    context.window.UIVNetCareAnalysis = { getRuntimeSource: () => runtime };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../frontend/js/uivf12/capture-extras.js'), 'utf8'), context);
    const api = context.window.UIVCaptureExtras, script = captureExtras.listBuiltinCaptureScripts()[0];
    const built = api.buildStandaloneCode(script);
    for (const [form, wrap] of [['code', source => `(function(){${source}})()`], ['consoleCode', source => source]]) {
        const uploads = [], downloads = [], page = sitePage(uploads, downloads);
        const result = await vm.runInContext(wrap(built[form]), page.context);
        assert.equal(uploads.length, 0);
        assert.match(downloads[0], /^NetCare专题全量数据_.*\.json$/);
        if (form === 'code') assert.match(result, /^topic-captured:.*仅本地下载$/);
    }
    assert.equal(api.buildStandaloneCode({ name: 'user script' }), null);
});
