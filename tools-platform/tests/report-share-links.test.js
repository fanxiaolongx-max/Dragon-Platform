// 一键催办发出去的报表链接：内网同事在有效期内免登录下载；过期、改动、公网访问都不行。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'report-share-links-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.LAN_SHARE = '1';
process.env.LAN_SHARE_ADDRESS = '10.1.2.3';
const express = require('express');
const tenant = require('../backend/models/tenant-context');
const links = require('../backend/models/report-share-links');

const FILE = 'demo-snapshot-1_12.xlsx', DAY = 86400000;
const put = (team, name, text) => {
    const dir = path.join(tenant.getReportDataDir(team), 'images');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
};
let server, base;
test.before(async () => {
    put('default', FILE, 'default report'); put('team-b', FILE, 'team b report'); put('default', 'manual-adjust-1_12.xlsx', 'private');
    const app = express();
    app.use(links.PUBLIC_PATH, links.publicRouter());
    app.get('/api/db/share-links', (req, res, next) => tenant.runWithTenant('default', () => links.handleCreate(req, res).catch(next)));
    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); fs.rmSync(sandbox, { recursive: true, force: true }); });

test('a colleague on the intranet downloads the report without signing in until the link expires', async () => {
    const url = links.createPath('default', FILE, 7);
    const res = await fetch(base + url);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /attachment; filename="Report_demo-snapshot-1_12\.xlsx"/);
    assert.equal(await res.text(), 'default report');
    assert.equal((await fetch(base + links.createPath('default', FILE, 7, Date.now() - 6.9 * DAY))).status, 200);
    const late = await fetch(base + links.createPath('default', FILE, 7, Date.now() - 7.1 * DAY));
    assert.equal(late.status, 410);
    assert.match(await late.text(), /下载链接已过期/);
});

test('a link opens only its own file of its own team', async () => {
    const url = links.createPath('default', FILE, 7), token = new URL(url, base).searchParams.get('token');
    const status = async target => (await fetch(base + target)).status;
    assert.equal(await status(`${links.PUBLIC_PATH}/${FILE}`), 403);
    assert.equal(await status(`${links.PUBLIC_PATH}/other_12.xlsx?token=${token}`), 403);
    assert.equal(await status(`${url}&team=team-b`), 403);
    assert.equal(await status(url.replace(/token=[^.]+/, `token=${Math.floor(Date.now() / 1000 + 9e6).toString(36)}`)), 403, 'the expiry cannot be extended');
    assert.equal(await status(`${links.PUBLIC_PATH}/..%2F..%2Freport.db?token=${token}`), 403);
    assert.equal(await (await fetch(base + links.createPath('team-b', FILE, 1))).text(), 'team b report');
    assert.equal(links.createPath('default', 'manual-adjust-1_12.xlsx', 7), '');
    assert.equal(links.createPath('default', FILE, 365), '');
});

test('requests from outside the intranet are refused, including those through a public tunnel', async () => {
    const url = base + links.createPath('default', FILE, 7);
    for (const headers of [{ 'cf-connecting-ip': '8.8.8.8' }, { 'cf-ray': 'x' }, { 'x-forwarded-for': '8.8.8.8' }]) assert.equal((await fetch(url, { headers })).status, 403);
    assert.equal(links.fromIntranet({ socket: { remoteAddress: '8.8.8.8' }, headers: {} }), false);
    assert.equal(links.fromIntranet({ socket: { remoteAddress: '::ffff:10.2.3.4' }, headers: {} }), true);
});

test('links use an address colleagues can open and only cover report files', async () => {
    const wanted = `/api/db/images/${FILE}`;
    const ask = (query, headers) => fetch(`${base}/api/db/share-links?${query}`, { headers });
    const data = await (await ask(new URLSearchParams([['days', '3'], ['path', wanted], ['path', '/api/db/images/manual-adjust-1_12.xlsx']]))).json();
    assert.deepEqual(Object.keys(data.links), [wanted]);
    assert.match(data.links[wanted], /^http:\/\/10\.1\.2\.3:\d+\/api\/public\/report-file\/demo-snapshot-1_12\.xlsx\?token=/);
    assert.equal((await ask('days=365&path=x')).status, 400);
    assert.deepEqual((await (await ask(`days=3&path=${wanted}`, { 'cf-connecting-ip': '8.8.8.8' })).json()).links, {}, 'no link when the page itself is opened from outside');
});

test('the page replaces its own link, keeps a hand-written one, and honours the sign-in choice', async () => {
    const original = `/api/db/images/${FILE}`, elements = {
        'expedite-link-days': { value: '7', hidden: true, options: ['1', '7', '0'].map(value => ({ value })), addEventListener(_type, fn) { this.change = fn; } },
        'manual-excel-link': { value: `http://127.0.0.1:3030${original}` }
    };
    const store = {}, asked = [];
    const context = {
        URL, URLSearchParams, Headers, console, setTimeout,
        location: { origin: 'http://127.0.0.1:3030', hostname: '127.0.0.1' }, _currentExcelPath: original,
        document: { readyState: 'complete', getElementById: id => elements[id] || null, addEventListener() {} },
        localStorage: { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; } },
        fetch: async url => {
            if (!url.startsWith('/api/db/share-links')) return { ok: false };
            const days = new URL(url, 'http://x').searchParams.get('days'); asked.push(days);
            return { ok: true, json: async () => ({ links: { [original]: `http://10.1.2.3:3030/api/public/report-file/${FILE}?token=${days}` } }) };
        }
    };
    context.window = context; vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../frontend/js/expedite-welink-send.js'), 'utf8'), context);
    const settle = () => new Promise(resolve => setTimeout(resolve, 10));
    const input = elements['manual-excel-link'], select = elements['expedite-link-days'];
    await settle();
    assert.match(input.value, /10\.1\.2\.3.*token=7$/);
    assert.equal(select.hidden, false);
    assert.equal(context.expediteShareUrl(`http://127.0.0.1:3030${original}`), input.value);
    select.value = '1'; select.change({ target: select }); await settle();
    assert.match(input.value, /token=1$/);
    select.value = '0'; select.change({ target: select }); await settle();
    assert.equal(input.value, `http://127.0.0.1:3030${original}`);
    assert.equal(select.hidden, false, 'the choice stays available');
    input.value = 'https://files.example/report.xlsx';
    select.value = '7'; select.change({ target: select }); await settle();
    assert.equal(input.value, 'https://files.example/report.xlsx');
    assert.deepEqual(asked, ['7', '1', '7', '7']);
});
