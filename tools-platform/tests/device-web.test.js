'use strict';
// 网页版卡片：登录、程序发布和下载。协议见 docs/device-voice.md。
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'device-web-')));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
process.env.TOOLS_AGENT_BROWSER = 'off';
const express = require('../backend/node_modules/express');
const keys = require('../backend/models/device-keys-repository');
const users = require('../backend/models/auth-users-repository');
const web = require('../backend/models/device-web');
const sim = require('../backend/models/device-sim');
const routes = require('../backend/routes/device-sim');

const servers = [];
test.after(async () => {
    servers.forEach(server => { server.closeAllConnections(); server.close(); });
    await require('../backend/models/app-db').closeDatabase().catch(() => {});
    await require('../backend/models/control-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});
let base, card, account;
const post = (url, body = {}, token = '') => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
/** 卡片做的事：用钥匙摘要给网页拿来的数签名（固件 server_link_sign）。 */
const sign = (key, nonce) => crypto.createHmac('sha256', crypto.createHash('sha256').update(key).digest()).update(`dragon-web-v1|${nonce}`).digest('hex');
const enter = async key => { const { nonce } = await (await post('/api/device/web/challenge')).json(); return post('/api/device/web/open', { nonce, signature: sign(key, nonce) }); };

test.before(async () => {
    await users.ensureReady();
    account = (await users.listUsers?.())?.[0]?.username || 'admin';
    card = await keys.createKey({ username: account, name: '测试卡片' });
    const app = express();
    app.use(express.json());
    app.use('/card', routes.createPageRouter());
    app.use('/api/device', routes.createDeviceRouter({ publicUrl: async () => 'https://claw.example.com' }));
    app.use('/api/device-web', (req, _res, next) => { if (req.headers['x-user']) req.user = { username: req.headers['x-user'] }; next(); }, routes.createOwnerRouter());
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    servers.push(server);
    base = `http://127.0.0.1:${server.address().port}`;
});

test('a card signs the browser in without handing over its key', async () => {
    const response = await enter(card.key);
    assert.equal(response.status, 200);
    const pass = await response.json();
    assert.equal(pass.publicUrl, 'https://claw.example.com');
    assert.ok(!JSON.stringify(pass).includes(card.key) && !JSON.stringify(pass).includes(keys.hashKey(card.key)));
    const { device, user } = await keys.authenticate(pass.token);
    assert.equal(user.username, account);
    assert.equal(device.id, `${card.device.id}:web`);
    assert.equal((await keys.authenticate(card.key)).device.id, card.device.id);
    // 换一张新的
    const renewed = await post('/api/device/web/renew', {}, pass.token);
    assert.equal(renewed.status, 200);
    assert.ok(await keys.authenticate((await renewed.json()).token));
    assert.equal((await post('/api/device/web/renew', {}, card.key)).status, 401);   // 钥匙不能拿来换
});

test('a challenge works once, only with the right key and in time', async () => {
    const { nonce } = await (await post('/api/device/web/challenge')).json();
    assert.equal((await post('/api/device/web/open', { nonce, signature: sign('dck_wrong', nonce) })).status, 401);
    assert.equal((await post('/api/device/web/open', { nonce, signature: sign(card.key, nonce) })).status, 401);   // 试错一次就作废
    const made = 'ab'.repeat(16);
    assert.equal((await post('/api/device/web/open', { nonce: made, signature: sign(card.key, made) })).status, 401);
    assert.equal((await post('/api/device/web/open', {})).status, 401);
    const hash = keys.hashKey(card.key), old = web.challenge(0);
    assert.equal(web.redeem({ nonce: old, signature: sign(card.key, old) }, [hash], 3 * 60 * 1000), null);
});

test('a pass cannot be altered, expires, and dies with the key', async () => {
    const { token } = await (await enter(card.key)).json();
    const [head, id, until, mac] = token.split('_');
    for (const bad of [[head, id, (parseInt(until, 36) + 1).toString(36), mac], [head, crypto.randomUUID().replace(/-/g, ''), until, mac], [head, id, until, mac.replace(/^./, c => c === '0' ? '1' : '0')]]) assert.equal(await keys.authenticate(bad.join('_')), null);
    assert.ok(web.read(token));
    assert.equal(web.read(token, Date.now() + 25 * 3600 * 1000), null);
    await keys.setDisabled({ id: card.device.id, username: account, disabled: true });
    assert.equal(await keys.authenticate(token), null);
    assert.equal((await enter(card.key)).status, 401);
    await keys.setDisabled({ id: card.device.id, username: account, disabled: false });
    assert.ok(await keys.authenticate(token));
});

test('the web card keeps its own chat and alerts, and shares the voice', async () => {
    const { token } = await (await enter(card.key)).json();
    const id = `${card.device.id}:web`;
    await keys.setChatSession(card.device.id, 'from-card');
    await keys.setChatSession(id, 'from-web');
    await keys.setAlertSeen(id, 7);
    await keys.setVoice(id, 'some-voice');
    const [onWeb, onCard] = await Promise.all([keys.authenticate(token), keys.authenticate(card.key)]);
    assert.equal(onWeb.device.chatSessionId, 'from-web');
    assert.equal(onCard.device.chatSessionId, 'from-card');
    assert.equal(onWeb.device.alertSeen, 7);
    assert.equal(onCard.device.alertSeen, 0);
    assert.equal(onWeb.device.voiceId, 'some-voice');
    assert.equal(onCard.device.voiceId, 'some-voice');
});

test('a signed-in owner opens only their own card', async () => {
    const ask = (user, body) => fetch(`${base}/api/device-web`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { 'x-user': user } : {}) }, body: JSON.stringify(body || {}) });
    assert.equal((await ask('')).status, 401);
    const mine = await ask(account);
    assert.equal(mine.status, 200);
    assert.equal((await keys.authenticate((await mine.json()).token)).device.name, '测试卡片');
    assert.equal((await ask(account, { id: crypto.randomUUID() })).status, 404);
    assert.equal((await ask('someone-else', { id: card.device.id })).status, 404);
});

test('the program is published whole and served only to a signed-in page', async () => {
    const dir = path.join(temp, 'built');
    fs.mkdirSync(dir);
    const add = text => { const data = Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d]), Buffer.from(text)]), sha256 = crypto.createHash('sha256').update(data).digest('hex'); fs.writeFileSync(path.join(dir, sha256), data); return { sha256, size: data.length }; };
    const { token } = await (await enter(card.key)).json(), get = (url, pass = token) => fetch(base + url, { headers: { Authorization: `Bearer ${pass}` } });
    assert.equal((await get('/api/device/sim')).status, 404);
    const core = add('one'), snake = add('snake'), write = manifest => fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    write({ version: '1.2.3', core, apps: { snake } });
    await sim.publish(dir);
    assert.deepEqual(await (await get('/api/device/sim')).json(), { version: '1.2.3', core, apps: { snake } });
    const file = await get(`/api/device/sim/${core.sha256}`);
    assert.equal(file.headers.get('content-type'), 'application/wasm');
    assert.match(file.headers.get('cache-control'), /immutable/);
    assert.equal((await file.arrayBuffer()).byteLength, core.size);
    assert.equal((await get('/api/device/sim', 'nope')).status, 401);
    assert.equal((await get(`/api/device/sim/${'0'.repeat(64)}`)).status, 404);
    assert.equal((await get('/api/device/sim/manifest.json')).status, 404);
    // 再发两次：上一版还留着，更早的清掉
    // 清楚的图和字体是一份 JSON，跟着一起发布
    const art = add('art'), text = Buffer.from('{"icons":{}}');
    const drawn = { sha256: crypto.createHash('sha256').update(text).digest('hex'), size: text.length };
    fs.writeFileSync(path.join(dir, drawn.sha256), text);
    write({ version: '1.2.3', core, art: drawn, apps: { snake } });
    await sim.publish(dir);
    assert.deepEqual((await (await get('/api/device/sim')).json()).art, drawn);
    const picture = await get(`/api/device/sim/${drawn.sha256}`);
    assert.match(picture.headers.get('content-type'), /^application\/json/);
    assert.equal(await picture.text(), text.toString());
    write({ version: '1.2.3', core, art, apps: { snake } });
    await assert.rejects(sim.publish(dir), /对不上/);
    write({ version: '1.2.4', core: add('two'), apps: { snake } });
    await sim.publish(dir);
    assert.equal((await get(`/api/device/sim/${core.sha256}`)).status, 200);
    write({ version: '1.2.5', core: add('three'), apps: { snake } });
    await sim.publish(dir);
    assert.equal((await get(`/api/device/sim/${core.sha256}`)).status, 404);
    write({ version: '1.2.6', core: { ...core, size: 1 }, apps: {} });
    await assert.rejects(sim.publish(dir), /对不上/);
    assert.equal((await sim.current()).version, '1.2.5');
});

test('the page itself needs no sign-in and is always checked for a newer one', async () => {
    const page = await fetch(`${base}/card/`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'private, no-cache');
    for (const name of ['app.js', 'engine.js', 'style.css']) assert.equal((await fetch(`${base}/card/${name}`)).status, 200);
});
