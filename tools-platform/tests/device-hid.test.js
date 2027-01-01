'use strict';
// 键鼠遥控：口令、送给卡片的消息、打字分段、断开时松开。协议见 models/device-hid.js。
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const WebSocket = require('ws');
const hid = require('../backend/models/device-hid');

const keys = { authenticate: async key => key === 'card' ? { device: { id: 'c1' }, user: { username: 'owner' } } : key === 'web' ? { device: { id: 'c1', web: true } } : null };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async check => { for (let i = 0; i < 100; i++) { const value = await check(); if (value) return value; await pause(20); } throw new Error('等不到'); };
let server, base;
test.before(async () => {
    server = http.createServer();
    server.on('upgrade', (req, socket, head) => hid.handleUpgrade(req, socket, head, { keys, publicUrl: async () => 'https://dragon.test' }) || socket.destroy());
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `ws://127.0.0.1:${server.address().port}`;
});
test.after(() => { hid.closeAll(); server.close(); });
test.afterEach(async () => { hid.closeAll(); await pause(30); });

async function card({ ready = true, ack = true } = {}) {
    const ws = new WebSocket(`${base}/api/device/hid/link`, { headers: { authorization: 'Bearer card' } });
    const it = { ws, url: '', viewers: 0, got: [], naps: 0, send: (type, data = '') => ws.send(Buffer.concat([Buffer.from([type.charCodeAt(0), 0]), Buffer.from(data)])) };
    ws.on('message', raw => {
        const type = String.fromCharCode(raw[0]), data = raw.subarray(2);
        if (type === 'L') it.url = data.toString(); else if (type === 'V') it.viewers = data[0]; else if (type === 'N') it.naps++;
        else { it.got.push(type + data.toString('hex')); if (type === 'T' && ack) it.send('A'); }
    });
    await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
    it.send('H', '1\t办公室'); it.send('S', [ready ? 3 : 1, 0]);
    await until(() => it.url && hid.cards.get('c1')?.ble === (ready ? 'ready' : 'waiting'));
    return it;
}
function viewer(token, headers = {}) {
    const ws = new WebSocket(`${base}/api/hid/view`, { headers });
    const it = { ws, state: null, said: '', code: 0, act: m => ws.send(JSON.stringify(m)) };
    ws.on('open', () => it.act({ t: 'auth', token }));
    ws.on('message', raw => { const m = JSON.parse(raw); if (m.t === 'pass') it.pass = m.pass; else if (m.t === 'say') it.said = m.text; else if (m.t === 'state') it.state = m; });
    ws.on('close', code => { it.code ||= code; }); ws.on('error', () => { it.code = -1; });
    return it;
}
const code = it => it.url.split('#')[1];

test('字换成美式键盘的按键，打不出来的挑出来', () => {
    assert.deepEqual(hid.typed('aZ1!\n\t ~?').pairs, [[0, 4], [2, 29], [0, 30], [2, 30], [0, 40], [0, 43], [0, 44], [2, 53], [2, 56]]);
    assert.deepEqual(hid.typed('“a”，'), { pairs: [[2, 52], [0, 4], [2, 52], [0, 54]], lost: [] });
    assert.deepEqual(hid.typed('你好你a😀').lost, ['你', '好', '😀']);
    const all = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
    assert.equal(new Set(hid.typed(all).pairs.map(String)).size, 95);
});

test('怪数字不会变成怪报告', () => {
    assert.equal(hid.pack({ a: 'm', b: 1, x: -5, y: 99999, w: -300, h: 'x' }).toString('hex'), '4d0001fbffff7f8100');
    assert.equal(hid.pack({ a: 'k', m: 8, k: [6, 999, null] }).toString('hex'), '4b0008066500000000');
    assert.equal(hid.pack({ a: 'c', u: 0xE9 }).toString('hex'), '4300e900');
    assert.equal(hid.pack({ a: 'zzz' }), null);
});

test('只认真卡片；口令只能用一次；别的网站连不上；卡片退出就作废', async () => {
    for (const key of ['', 'web']) {
        const ws = new WebSocket(`${base}/api/device/hid/link`, { headers: { authorization: `Bearer ${key}` } });
        assert.equal(await new Promise(resolve => { ws.on('open', () => resolve('open')); ws.on('unexpected-response', (_req, res) => resolve(res.statusCode)); ws.on('error', () => {}); }), 401);
    }
    const it = await card(), first = code(it);
    assert.match(it.url, /^https:\/\/dragon\.test\/hid\/#[\w-]{22}$/);
    const foreign = viewer(first, { origin: 'https://evil.test' }); await until(() => foreign.code === -1);
    const who = viewer(first); await until(() => who.pass && who.state && it.viewers === 1 && code(it) !== first);
    assert.equal(who.state.ssid, '办公室');
    const shared = viewer(first); await until(() => shared.code === 4401);
    assert.deepEqual(hid.mine('other'), []); assert.equal(hid.mine('owner').length, 1);
    const owner = viewer(hid.mine('owner')[0].token); await until(() => owner.state);
    it.ws.close(1000); await until(() => who.code === 4410 && !hid.cards.size);
    const kept = viewer(who.pass); await until(() => kept.code === 4401);
});

test('按键和鼠标送到卡片；人走了还按着就松开；有人操作时不让 Wi-Fi 打盹', async () => {
    const it = await card(), who = viewer(code(it)); await until(() => who.state);
    who.act({ a: 'k', m: 8, k: [6] }); who.act({ a: 'm', b: 1, x: 3, y: -1 });
    await until(() => it.got.length === 2);
    assert.deepEqual(it.got, ['K08060000000000', 'M010300ffff0000']);
    await until(() => it.naps > 2);
    who.ws.close(); await until(() => it.got.at(-1) === 'X' && it.viewers === 0);
    const calm = viewer(code(it)); await until(() => calm.state); calm.act({ a: 'k', m: 0, k: [] }); await until(() => it.got.at(-1)[0] === 'K');
    calm.ws.close(); await until(() => it.viewers === 0); assert.equal(it.got.at(-1)[0], 'K');
});

test('长的字分段送，等卡片打完再送下一段，后面的按键排在后面；可以停', async () => {
    const it = await card({ ack: false }), who = viewer(code(it)); await until(() => who.state);
    who.act({ a: 't', s: `${'a'.repeat(45)}你` }); who.act({ a: 'k', m: 0, k: [40] });
    await until(() => it.got.length === 1 && who.state.left === 25 && who.said.includes('你')); await pause(60);
    assert.equal(it.got[0], `T${'0004'.repeat(20)}`); assert.equal(it.got.length, 1);
    it.send('A'); await until(() => it.got.length === 2); it.send('A'); await until(() => it.got.length === 3); assert.equal(it.got[2], `T${'0004'.repeat(5)}`);
    it.send('A'); await until(() => it.got.length === 4); assert.equal(it.got[3], 'K00280000000000');
    who.act({ a: 't', s: 'b'.repeat(100) }); await until(() => who.state.left === 80);
    who.act({ a: 'x' }); await until(() => it.got.at(-1) === 'X' && who.state.left === 0);
    it.send('A'); await pause(60); assert.equal(it.got.at(-1), 'X');
});

test('暂停或没连电脑时什么都不送', async () => {
    const it = await card({ ready: false }), who = viewer(code(it)); await until(() => who.state?.ble === 'waiting');
    who.act({ a: 'k', m: 0, k: [4] }); who.act({ a: 't', s: 'abc' });
    it.send('S', [3, 1]); await until(() => who.state.paused);
    who.act({ a: 'm', b: 1 }); await pause(60);
    assert.deepEqual(it.got, []);
});
