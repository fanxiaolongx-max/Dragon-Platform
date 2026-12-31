'use strict';
// 传送门：卡片和服务器之间的转发、口令和权限。这里用假卡片和假浏览器；协议见 models/device-gate-link.js。
const test = require('node:test');
process.env.TOOLS_DATA_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'gate-test-'));
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const WebSocket = require('ws');

const browser = require('../backend/models/device-gate-browser');
const acts = [], sizes = [];
let shows;
browser.GateBrowser = class { constructor({ proxy, onFrame }) { Object.assign(this, { proxy, state: { tab: 1 }, frame: null }); shows = onFrame; } async start() {} async resize(m) { sizes.push(m); } async act(m) { acts.push(m); return m.a === 'copy' ? { t: 'copied', text: 'x' } : undefined; } close() { this.closed = true; } };
const gate = require('../backend/models/device-gate');
const home = require('../backend/models/device-gate-home');
home.news = async () => [{ title: '新闻', url: 'https://a.b/', from: 'x', at: 0 }];
const { STREAMS, WINDOW } = require('../backend/models/device-gate-link');

const keys = { authenticate: async key => key === 'card' ? { device: { id: 'c1' }, user: { username: 'owner' } } : key === 'web' ? { device: { id: 'c1', web: true } } : null };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async check => { for (let i = 0; i < 100; i++) { const value = await check(); if (value) return value; await pause(20); } throw new Error('等不到'); };
let server, base;
test.before(async () => {
    server = http.createServer();
    server.on('upgrade', (req, socket, head) => gate.handleUpgrade(req, socket, head, { keys, publicUrl: async () => 'https://dragon.test' }) || socket.destroy());
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `ws://127.0.0.1:${server.address().port}`;
});
test.after(() => { gate.closeAll(); server.close(); require('node:fs').rmSync(process.env.TOOLS_DATA_DIR, { recursive: true, force: true }); });
test.afterEach(async () => { gate.closeAll(); acts.length = 0; await pause(30); });

/** 假卡片：每个 O 都连到 where（空 = 不回应）。 */
async function card({ where = null, max = STREAMS } = {}) {
    const ws = new WebSocket(`${base}/api/device/gate/link`, { headers: { authorization: 'Bearer card' } });
    const it = { ws, asked: [], open: new Map(), most: 0, url: '', viewers: 0, control: false, send: (type, id = 0, data = '') => ws.send(Buffer.concat([Buffer.from([type.charCodeAt(0), id]), Buffer.from(data)])) };
    const drop = (id, why = '') => { it.open.get(id)?.destroy?.(); if (it.open.delete(id)) it.send('C', id, why); };
    ws.on('message', raw => {
        const type = String.fromCharCode(raw[0]), id = raw[1], data = raw.subarray(2);
        if (type === 'L') it.url = data.toString();
        else if (type === 'V') { it.viewers = data[0]; it.control = Boolean(data[1]); }
        else if (type === 'O') {
            it.asked.push(`${data.subarray(2)}:${data.readUInt16BE()}`); it.open.set(id, {}); it.most = Math.max(it.most, it.open.size);
            if (!where) return;
            const socket = net.connect(where, '127.0.0.1'); it.open.set(id, socket);
            socket.on('connect', () => it.send('K', id)); socket.on('data', part => it.send('D', id, part));
            socket.on('close', () => drop(id)); socket.on('error', () => drop(id, '连不上'));
        } else if (type === 'D') { it.open.get(id).write?.(data); const n = Buffer.alloc(2); n.writeUInt16BE(data.length); it.send('A', id, n); }
        else if (type === 'C') drop(id);
    });
    await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
    it.send('H', 0, `1\t办公室\t10.0.0.5\t10.0.0.1\t10.0.0.1\t${max}`);
    await until(() => it.url);
    it.gate = gate.gates.get('c1');
    await until(() => it.gate.ready);
    it.gate.link.used = true;
    return it;
}
function viewer(token, headers = {}) {
    const ws = new WebSocket(`${base}/api/gate/view`, { headers });
    const it = { ws, state: null, home: null, frames: 0, got: [], said: '', code: 0, act: m => ws.send(typeof m === 'string' ? m : JSON.stringify(m)) };
    ws.on('open', () => it.act({ t: 'auth', token }));
    ws.on('message', (raw, binary) => { if (binary) return void it.frames++; const m = JSON.parse(raw); it.got.push(m.t); if (m.t === 'pass') it.pass = m.pass; else if (m.t === 'say') it.said = m.text; else if (m.t === 'home') it.home = m; else if (m.t === 'state') it.state = m; });
    ws.on('close', code => { it.code ||= code; }); ws.on('error', () => { it.code = -1; });
    return it;
}
const get = (proxy, url) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: new URL(proxy).port, path: url, headers: { host: new URL(url).host }, agent: false }, res => { let text = ''; res.on('data', part => { text += part; }); res.on('end', () => resolve({ status: res.statusCode, text })); res.on('error', reject); }).on('error', reject));

test('只认卡片自己的钥匙，网页版的通行证不行', async () => {
    for (const key of ['', 'nope', 'web']) {
        const ws = new WebSocket(`${base}/api/device/gate/link`, { headers: { authorization: `Bearer ${key}` } });
        assert.equal(await new Promise(resolve => { ws.on('open', () => resolve('open')); ws.on('unexpected-response', (_req, res) => resolve(res.statusCode)); ws.on('error', () => resolve('error')); }), 401);
    }
    assert.equal(gate.gates.size, 0);
});

test('网址里的口令才能看；默认只能看，卡片打开以后才能操作', async () => {
    const it = await card();
    assert.match(it.url, /^https:\/\/dragon\.test\/gate\/#[\w-]{22}$/);
    const token = it.url.split('#')[1], wrong = viewer('A'.repeat(22)), foreign = viewer(token, { origin: 'https://evil.test' });
    await until(() => foreign.code === -1);
    const who = viewer(token);
    await until(() => who.state && it.viewers === 1);
    assert.equal(who.state.ssid, '办公室');
    await until(() => wrong.code === 4401 && foreign.code === -1);
    who.act({ a: 'go', url: 'http://10.0.0.1' });
    await until(() => who.said);
    assert.deepEqual(acts, []);
    it.send('T');
    await until(() => who.state.control && it.control);
    for (const bad of ['null', '1', '{', '[]']) who.act(bad);
    who.act({ a: 'go', url: 'http://10.0.0.1' });
    await until(() => acts.some(m => m.a === 'go'));
    // 画面：没收到就不多送，收到以后补最新的一张
    for (let i = 0; i < 6; i++) shows({ jpeg: Buffer.from(`jpeg${i}`), head: { tab: 1, x: 0, y: i, still: false } });
    await until(() => who.frames === gate.LIMITS.frames); await pause(60);
    assert.equal(who.frames, gate.LIMITS.frames);
    who.act({ a: 'f' });
    await until(() => who.frames === gate.LIMITS.frames + 1);
    who.act({ a: 'copy' });
    await until(() => who.got.includes('copied'));
    it.ws.close(1000);
    await until(() => who.code === 4410 && !gate.gates.size);
    const late = viewer(token), kept = viewer(who.pass);
    await until(() => late.code === 4401 && kept.code === 4401);
});

test('二维码只能用一次：转发的打不开，扫过的那台能再进来，下一个人扫新的', async t => {
    const it = await card(), first = it.url, code = url => url.split('#')[1], a = viewer(code(first));
    await until(() => a.pass && a.state && it.url !== first);
    assert.match(a.pass, /^[\w-]{22}$/); assert.ok(![code(first), code(it.url)].includes(a.pass));
    const shared = viewer(code(first)); await until(() => shared.code === 4401); assert.equal(shared.state, null);
    a.ws.close(); const again = viewer(a.pass); await until(() => again.state); assert.equal(again.pass, undefined);
    const second = it.url, b = viewer(code(second)); await until(() => b.pass && it.url !== second); assert.notEqual(b.pass, a.pass);
    // 同一个码同时打开两次，只有一个进得来
    const third = code(it.url), two = [viewer(third), viewer(third)]; await until(() => two.some(v => v.state) && two.some(v => v.code === 4401));
    // 人满时不浪费这个码
    const c = viewer(code(it.url)); await until(() => c.state); const full = it.url, no = viewer(code(full)); await until(() => no.code === 4429); assert.equal(it.url, full);
    a.ws.close(); c.ws.close(); await until(() => it.viewers < 4);
    // 没人扫也会换；刚换下来的还能用一小会儿，过了就不行
    const { codeMs, oldCodeMs } = gate.LIMITS; t.after(() => Object.assign(gate.LIMITS, { codeMs, oldCodeMs }));
    gate.LIMITS.codeMs = 0; await until(() => it.url !== full); gate.LIMITS.codeMs = codeMs;
    const now = it.url, d = viewer(code(full)); await until(() => d.state); assert.equal(it.url, now); d.ws.close();
    gate.LIMITS.oldCodeMs = 0; it.gate.newCode(false); const gone = viewer(code(now)); await until(() => gone.code === 4401);
});

test('到时间就关', async t => {
    const life = gate.LIMITS.lifeMs; gate.LIMITS.lifeMs = 900; t.after(() => { gate.LIMITS.lifeMs = life; });
    const it = await card(), who = viewer(it.url.split('#')[1]); let closed = false;
    it.ws.on('close', () => { closed = true; });
    await until(() => who.code === 4410 && closed);
    assert.equal(gate.gates.size, 0);
});

test('网页的请求都交给卡片去连，卡片不在时失败，不从服务器这边出去', async t => {
    let hits = 0;
    const site = http.createServer((_req, res) => { hits++; res.end('来自卡片的网络'); });
    await new Promise(resolve => site.listen(0, '127.0.0.1', resolve)); t.after(() => site.close());
    const it = await card({ where: site.address().port }), proxy = it.gate.browser.proxy, port = site.address().port;
    // 地址就是服务器自己够得着的：绕过卡片的话也会成功，所以要看卡片有没有收到
    assert.deepEqual(await get(proxy, `http://127.0.0.1:${port}/a`), { status: 200, text: '来自卡片的网络' });
    assert.deepEqual(it.asked, [`127.0.0.1:${port}`]);
    const socket = net.connect(new URL(proxy).port, '127.0.0.1'); let text = '';
    socket.on('data', part => { text += part; }); socket.write('CONNECT router.lan:443 HTTP/1.1\r\n\r\nGET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
    await until(() => text.includes('来自卡片的网络')); assert.match(text, /^HTTP\/1\.1 200/); assert.equal(it.asked[1], 'router.lan:443');
    const before = hits;
    it.ws.terminate();
    await until(() => !it.gate.link.online);
    assert.equal((await get(proxy, `http://127.0.0.1:${port}/b`)).status, 502);
    assert.equal(hits, before);
});

test('乱回答的网站不会让服务退出', async t => {
    const site = net.createServer(socket => { socket.on('error', () => {}); socket.once('data', () => socket.end('HTTP/1.1 099 \x01\x02\r\nX: 1\r\n\r\n')); });
    await new Promise(resolve => site.listen(0, '127.0.0.1', resolve)); t.after(() => site.close());
    const it = await card({ where: site.address().port });
    const result = await get(it.gate.browser.proxy, 'http://router.lan/').catch(() => ({ status: 0 }));
    assert.notEqual(result.status, 200);
    assert.ok(it.gate.link.online);
});

test('同时的连接数听卡片的，多的排队，编号等卡片确认后才再用；没收下的不多送', async () => {
    const it = await card({ max: 3 }), link = it.gate.link;
    const made = Array.from({ length: 6 }, () => { const s = link.open('x.lan', 80); s.on('error', () => {}); return s; });
    await until(() => it.asked.length === 3); await pause(60);
    assert.equal(it.asked.length, 3); assert.equal(link.queue.length, 3);
    made[0].destroy();
    await until(() => it.asked.length === 4);
    assert.equal(it.most, 3);
    const sent = []; const send = link.send.bind(link); link.send = (type, id, data) => { if (type === 'D') sent.push(data.length); return send(type, id, data); };
    it.ws.removeAllListeners('message');
    const [id] = [...it.open.keys()]; it.send('K', id);
    await until(() => !link.streams.get(id).connecting);
    link.streams.get(id).write(Buffer.alloc(20000));
    await pause(60);
    assert.equal(sent.reduce((a, b) => a + b, 0), WINDOW);
    it.send('A', id, Buffer.from([0x03, 0xE8]));
    await until(() => sent.reduce((a, b) => a + b, 0) === WINDOW + 1000);
});

test('地址栏只收 http 和 https', () => {
    assert.equal(browser.address('192.168.1.1'), 'http://192.168.1.1/');
    assert.equal(browser.address(' https://a.b/c '), 'https://a.b/c');
    for (const bad of ['', 'file:///etc/passwd', 'chrome://settings', 'javascript:alert(1)', 'http://u:p@a.b', 'data://x']) assert.equal(browser.address(bad), null, bad);
});

test('写的不像网址就去搜索，网页里的脚本地址不收', () => {
    const { locate } = browser;
    for (const [text, want] of [['192.168.1.1', 'http://192.168.1.1/'], ['router:8080/a', 'http://router:8080/a'], ['localhost', 'http://localhost/'], ['example.com/x y', 'https://www.bing.com/search?q=example.com%2Fx%20y'], ['开罗天气', 'https://www.bing.com/search?q=%E5%BC%80%E7%BD%97%E5%A4%A9%E6%B0%94'], ['https://a.b/c', 'https://a.b/c']]) assert.equal(locate(text), want, text);
    assert.match(locate('你好', 'google'), /^https:\/\/www\.google\.com\/search\?q=/);
    for (const bad of ['', ' ', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'chrome://settings']) assert.equal(locate(bad), null, bad);
});

test('收藏跟着卡片走，只能看的人看不到；画面大小跟着操作的人', async () => {
    const it = await card(), token = it.url.split('#')[1], a = viewer(token);
    await until(() => a.home);
    assert.deepEqual(a.home.marks, []); assert.equal(a.home.news.length, 1); assert.ok(a.home.quote.text);
    a.act({ a: 'mark', url: 'http://10.0.0.1', title: '路由器', on: true });
    await until(() => a.said.includes('只能看'));
    it.send('T'); await until(() => a.state.control);
    a.act({ a: 'mark', url: 'http://10.0.0.1', title: '路由器', on: true });
    await until(() => a.home.marks.length === 1);
    assert.deepEqual(a.home.marks, [{ url: 'http://10.0.0.1/', title: '路由器' }]);
    a.act({ a: 'mark', url: 'javascript:alert(1)', on: true });
    await until(() => a.said.includes('不能收藏'));
    it.send('T'); await until(() => a.home.marks.length === 0);
    it.send('T'); await until(() => a.home.marks.length === 1);
    a.act({ a: 'mark', url: 'http://10.0.0.1/', on: false });
    await until(() => a.home.marks.length === 0);
    sizes.length = 0;
    a.act({ a: 'screen', w: 390, h: 700 }); await until(() => sizes.length === 1);
    const b = viewer(it.url.split('#')[1]); await until(() => b.state);
    b.act({ a: 'screen', w: 1200, h: 800 }); await pause(60);
    assert.equal(sizes.length, 1);
    b.act({ a: 'tap', x: 0, y: 0 }); await until(() => sizes.length === 2);
    assert.equal(sizes[1].w, 1200);
});

test('开着的传送门只告诉卡片的主人', async () => {
    const it = await card(), router = require('../backend/routes/device-sim').createGateRouter({ keys: { listKeys: async () => [{ id: 'c1' }, { id: 'g', kind: 'glasses' }, { id: 'old', revoked: true }] } });
    const ask = user => new Promise(resolve => { const res = { code: 200, setHeader() {}, status(n) { this.code = n; return this; }, json(value) { resolve({ code: this.code, value }); } }; router.handle({ method: 'GET', url: '/', user, headers: {} }, res, () => {}); });
    const mine = (await ask({ username: 'owner' })).value;
    assert.equal(mine.cards, 1); assert.notEqual(mine.gates[0].token, it.url.split('#')[1]); assert.equal(mine.gates[0].ssid, '办公室');
    const before = it.url, who = viewer(mine.gates[0].token); await until(() => who.state); assert.equal(it.url, before);
    assert.deepEqual((await ask({ username: 'other' })).value.gates, []);
    assert.equal((await ask(null)).code, 401);
});

test('新闻只取标题和网址，怪内容不进来', () => {
    const list = home.parse('<rss><item><title><![CDATA[A &amp; <b>B</b>]]></title><link>https://x.y/1</link><pubDate>Thu, 31 Dec 2026 10:00:00 GMT</pubDate></item><item><title>坏</title><link>javascript:alert(1)</link></item><item><title></title><link>https://x.y/2</link></item></rss>', '源');
    assert.deepEqual(list, [{ title: 'A & B', url: 'https://x.y/1', at: Date.UTC(2026, 11, 31, 10), from: '源' }]);
});

test('页面里样式和脚本的地址跟着内容变，也不让 Cloudflare 存旧的', async t => {
    const express = require('../backend/node_modules/express');
    const app = express(); app.use('/gate', require('../backend/routes/device-sim').createGatePageRouter());
    const server = app.listen(0, '127.0.0.1'); t.after(() => server.close());
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const at of ['/gate', '/gate/', '/gate/index.html', '/gate/?x=1']) {
        const page = await fetch(base + at), html = await page.text();
        assert.equal(page.headers.get('cache-control'), 'private, no-cache');
        assert.match(html, /href="gate\.css\?v=\w+"/); assert.match(html, /src="gate\.js\?v=\w+"/);
        if (at === '/gate') assert.match(page.url, /\/gate\/$/);
        const css = await fetch(new URL(/href="(gate\.css[^"]+)"/.exec(html)[1], page.url));
        assert.equal(css.status, 200); assert.equal(css.headers.get('cache-control'), 'private, no-cache');
    }
});
