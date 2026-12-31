'use strict';
// 卡片 VPN：哪些地址能到、从哪里出去。sing-box 是真的（没装就跳过那几项），手机换成本机的 socks 入口，卡片是假的。
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
process.env.TOOLS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vpn-test-'));
const WebSocket = require('../backend/node_modules/ws');
const vpn = require('../backend/models/device-vpn');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, ms = 8000) { for (const end = Date.now() + ms; Date.now() < end; await pause(20)) { const value = await check(); if (value) return value; } throw new Error('等不到：' + check); }
const has = ['/opt/homebrew/bin/sing-box', '/usr/local/bin/sing-box', '/usr/bin/sing-box'].some(file => fs.existsSync(file));
const keys = { authenticate: async key => key === 'card' ? { device: { id: 'c1' }, user: {} } : key === 'web' ? { device: { id: 'c1:web', web: true }, user: {} } : null };
let server, base, site, sitePort, socks;
test.before(async () => {
    vpn.LIMITS.settleMs = 100;
    server = http.createServer(); server.on('upgrade', (req, socket, head) => vpn.handleUpgrade(req, socket, head, { keys }) || socket.destroy());
    site = net.createServer(socket => { socket.on('error', () => {}); socket.once('data', data => String(data).startsWith('GET') ? socket.end('HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello') : socket.write('echo ' + data)); });
    for (const one of [server, site]) await new Promise(resolve => one.listen(0, '127.0.0.1', resolve));
    base = `ws://127.0.0.1:${server.address().port}`; sitePort = site.address().port;
    const free = net.createServer(); await new Promise(resolve => free.listen(0, '127.0.0.1', resolve)); socks = free.address().port; await new Promise(resolve => free.close(resolve));
    vpn.inbound = { type: 'socks', tag: 'phone', listen: '127.0.0.1', listen_port: socks };
});
test.after(async () => { vpn.closeAll(); server.close(); site.close(); await pause(300); fs.rmSync(process.env.TOOLS_DATA_DIR, { recursive: true, force: true }); });

async function card() {
    const ws = new WebSocket(`${base}/api/device/vpn/link`, { headers: { authorization: 'Bearer card' } });
    const it = { ws, asked: [], open: new Map(), state: -1, all: null, url: null, send: (type, id = 0, data = '') => ws.send(Buffer.concat([Buffer.from([type.charCodeAt(0), id]), Buffer.from(data)])) };
    const drop = id => { it.open.get(id)?.destroy(); if (it.open.delete(id)) it.send('C', id); };
    ws.on('message', raw => {
        const type = String.fromCharCode(raw[0]), id = raw[1], data = raw.subarray(2);
        if (type === 'S') it.state = id; else if (type === 'V') it.all = Boolean(data[0]); else if (type === 'L') it.url = data.toString();
        else if (type === 'O') {
            it.asked.push(`${data.subarray(2)}:${data.readUInt16BE()}`);
            const socket = net.connect(sitePort, '127.0.0.1'); it.open.set(id, socket);
            socket.on('connect', () => it.send('K', id)); socket.on('data', part => it.send('D', id, part)); socket.on('close', () => drop(id)); socket.on('error', () => drop(id));
        } else if (type === 'D') { it.open.get(id)?.write(data); const n = Buffer.alloc(2); n.writeUInt16BE(data.length); it.send('A', id, n); }
        else if (type === 'C') drop(id);
    });
    await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
    it.send('H', 0, '1\t办公室\t10.0.0.5\t10.0.0.1\t10.0.0.1\t8');
    return it;
}
const ask = url => new Promise(resolve => execFile('curl', ['-s', '-m', '4', '-g', '--socks5', `127.0.0.1:${socks}`, url], (error, out) => resolve(error ? `x${error.code}` : out)));
const ready = it => until(async () => it.state === vpn.STATES.ready && new Promise(resolve => { const s = net.connect(socks, '127.0.0.1', () => { s.destroy(); resolve(true); }); s.on('error', () => resolve(false)); }));

test('只认卡片自己的钥匙', async () => {
    for (const key of ['', 'web']) {
        const ws = new WebSocket(`${base}/api/device/vpn/link`, { headers: { authorization: `Bearer ${key}` } });
        assert.equal(await new Promise(resolve => { ws.on('open', () => resolve('open')); ws.on('unexpected-response', (_req, res) => resolve(res.statusCode)); ws.on('error', () => resolve('error')); }), 401);
    }
});

test('内网只从卡片出去；这台电脑和别的设备碰不到；关掉就停', { skip: !has && '没有装 sing-box' }, async () => {
    const it = await card(); await ready(it);
    assert.equal(it.all, false); assert.equal(it.url, '');
    assert.equal(await ask('http://10.0.0.1/'), 'hello'); assert.deepEqual(it.asked, ['10.0.0.1:80']);
    // 这台电脑所在的局域网也是内网：交给卡片，不从这里出去
    const lan = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal && /^(10|192\.168|172)\./.test(i.address))?.address;
    if (lan) { assert.equal(await ask(`http://${lan}:${sitePort}/`), 'hello'); assert.equal(it.asked.at(-1), `${lan}:${sitePort}`); }
    // 这台电脑自己和 Tailscale 里的其他设备
    const before = it.asked.length;
    for (const host of ['127.0.0.1', '127.1.2.3', '0.0.0.0', '[::1]', '[::ffff:127.0.0.1]', '100.100.100.100', '100.64.0.1', '169.254.169.254', '[fd7a:115c:a1e0::1]']) assert.match(await ask(`http://${host}:${sitePort}/`), /^x/, host);
    assert.equal(it.asked.length, before);
    // 换成全部：外网也从卡片出去
    it.send('T'); await until(() => it.all === true); await until(() => it.state === 0); await ready(it);
    assert.equal(await ask('http://1.2.3.4/'), 'hello'); assert.equal(it.asked.at(-1), '1.2.3.4:80');
    // 卡片断了：失败，不改走这台电脑的网络
    it.ws.terminate(); await until(() => !vpn.vpns.get('c1').link.online);
    assert.match(await ask('http://10.0.0.1/'), /^x/); assert.match(await ask('http://1.2.3.4/'), /^x/);
    const back = await card(); await ready(back);
    const child = vpn.vpns.get('c1').child, dir = vpn.vpns.get('c1').dir;
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    back.ws.close(1000); await child.done; assert.equal(vpn.vpns.size, 0);
});

test('SSH 闲着也不让位，别的连接会', async () => {
    const { Link } = require('../backend/models/device-gate-link'), link = new Link(); link.used = true; link.max = 2; link.keep = new Set([22]);
    link.ws = { readyState: 1, send() {}, close() {}, terminate() {} };
    const [ssh, web] = [link.open('a', 22), link.open('b', 80)]; for (const s of [ssh, web]) { s.on('error', () => {}); s.connecting = false; s.usedAt = Date.now() - 60000; }
    const third = link.open('c', 80); third.on('error', () => {}); link.tidy();
    assert.equal(ssh.destroyed, false); assert.equal(web.destroyed, true); link.close();
});

test('要登录时给出网址，登录信息存下来以后才算好', () => {
    const one = Object.create(vpn.Vpn.prototype), said = [], dir = fs.mkdtempSync(path.join(process.env.TOOLS_DATA_DIR, 's-')), b64 = text => Buffer.from(text).toString('base64');
    const save = (id, key) => fs.writeFileSync(path.join(dir, 'tailscaled.state'), JSON.stringify({ '_current-profile': b64('profile-1'), 'profile-1': b64(JSON.stringify({ Config: { UserProfile: { ID: id }, key } })) }));
    Object.assign(one, { dir, child: {}, state: 'starting', set(state, text, url) { this.state = state; said.push([state, url]); } });
    const old = vpn.inbound; vpn.inbound = null;
    try {
        one.read('INFO sing-box started (0.03s)'); one.startedAt = Date.now() - 5000; one.look(); assert.deepEqual(said, []);
        one.read('INFO endpoint/tailscale[phone]: Waiting for authentication: https://login.tailscale.com/a/1a2b3c');
        assert.deepEqual(said.pop(), ['login', 'https://login.tailscale.com/a/1a2b3c']);
        save(0, 'a'); one.look(); assert.equal(one.state, 'login');
        save(7, 'a'); one.look(); assert.equal(one.state, 'ready');
        // 过期了要重新登录：旧的登录信息还在，不能当成好了
        one.state = 'starting'; one.read('Waiting for authentication: https://login.tailscale.com/a/2'); one.look(); assert.equal(one.state, 'login');
        save(7, 'b'); one.look(); assert.equal(one.state, 'ready');
    } finally { vpn.inbound = old; }
});
