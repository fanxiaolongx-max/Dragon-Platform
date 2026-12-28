const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-remote-recording-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
const express = require('../backend/node_modules/express');
const { createRemoteRecording } = require('../backend/models/device-remote-recording');
const { createDeviceRouter } = require('../backend/routes/device-recordings');
const { createKeysRouter } = require('../backend/routes/device');

const servers = [];
test.after(async () => {
    servers.forEach(server => server.close());
    await require('../backend/models/control-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true });
});

test('a request expires, a recording pauses, stops and is adopted after a restart', () => {
    let now = 1_800_000_000_000;
    const remote = createRemoteRecording({ now: () => now });
    assert.deepEqual(remote.status('d'), { state: 'idle', online: false });
    assert.equal(remote.poll('d'), '0');
    assert.equal(remote.start('d').state, 'waiting');
    const id = Number(remote.poll('d'));
    assert.ok(id > 0);
    assert.equal(remote.start('d').state, 'waiting');
    assert.equal(Number(remote.poll('d')), id, 'clicking again keeps the same request');
    now += 61_000;
    assert.equal(remote.poll('d'), '0', 'an old request never starts a recording later');
    assert.equal(remote.status('d').state, 'timeout');
    now += 11_000;
    assert.equal(remote.status('d').state, 'idle');

    remote.start('d');
    const next = Number(remote.poll('d'));
    assert.ok(next > id);
    assert.equal(remote.uploaded('d', next, 16000), null);
    assert.equal(remote.poll('d'), '0', 'already recording');
    assert.deepEqual(remote.status('d'), { state: 'recording', online: true, seconds: 1 });
    now += 9_000;
    assert.equal(remote.status('d').state, 'paused');
    assert.equal(remote.uploaded('d', next, 48000), null);
    assert.equal(remote.stop('d').state, 'stopping');
    assert.equal(remote.uploaded('d', next, 64000), 'stop');
    remote.finished('d', next, 'done');
    assert.deepEqual(remote.status('d'), { state: 'done', online: true, seconds: 4 });

    remote.start('d');
    assert.equal(remote.stop('d').state, 'cancelled');
    assert.equal(remote.poll('d'), '0');
    const restarted = createRemoteRecording({ now: () => now });
    assert.equal(restarted.uploaded('d', next, 16000), null);
    assert.equal(restarted.status('d').state, 'recording');
    restarted.stop('d');
    assert.equal(restarted.uploaded('d', next, 32000), 'stop');
    assert.equal(remote.uploaded('d', 0, 16000), null, 'recordings started on the device are not touched');
});

test('only the owner can start it, and the device hears about it', async () => {
    const remote = createRemoteRecording();
    const devices = [{ id: 'dev-1', name: '卧室', kind: '' }, { id: 'dev-2', name: '眼镜', kind: 'glasses' }, { id: 'dev-3', name: '旧的', kind: '', disabled: true }];
    const keys = {
        authenticate: async key => key === 'dck_bob' ? { device: devices[0], user: { username: 'bob', role: 'user', tenantId: 'team-b' } } : null,
        listKeys: async username => username === 'bob' ? devices : []
    };
    const app = express();
    app.use(express.json());
    app.use('/api/device/recording', createDeviceRouter({ keys, remote }));
    app.use('/api/device-keys', (req, _res, next) => { if (req.headers['x-user']) req.user = { username: req.headers['x-user'] }; next(); }, createKeysRouter({ keys, remote }));
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const web = async (user, target, body) => {
        const res = await fetch(`${base}/api/device-keys${target}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(user ? { 'x-user': user } : {}) }, body: body && JSON.stringify(body) });
        return { status: res.status, data: await res.json() };
    };
    const device = async (target, body) => {
        const res = await fetch(`${base}/api/device/recording${target}`, { method: body !== undefined ? 'POST' : 'GET', headers: { Authorization: 'Bearer dck_bob' }, body });
        return `${res.status} ${await res.text()}`;
    };
    const block = Buffer.concat([Buffer.from([0, 0, 0, 0]), Buffer.alloc(8000)]);
    const id = '0123456789abcdef';

    assert.equal((await web('', '/recording')).status, 401);
    assert.equal((await web('eve', '/dev-1/recording', { on: true })).status, 404);
    assert.equal((await web('bob', '/dev-2/recording', { on: true })).status, 404);
    assert.equal((await web('bob', '/dev-3/recording', { on: true })).status, 404);
    assert.equal((await web('bob', '/dev-1/recording', { on: 'yes' })).status, 400);
    assert.deepEqual((await web('bob', '/recording')).data.devices.map(item => item.id), ['dev-1']);
    assert.equal(await device('/command'), '200 0');
    assert.equal((await web('bob', '/dev-1/recording', { on: true })).data.state, 'waiting');
    const cmd = (await device('/command')).split(' ')[1];
    assert.notEqual(cmd, '0');
    assert.equal(await device(`?id=${id}&at=0&cmd=${cmd}&total=16000`, block), '200 ok');
    assert.equal((await web('bob', '/recording')).data.devices[0].state, 'recording');
    assert.equal((await web('bob', '/dev-1/recording', { on: false })).data.state, 'stopping');
    assert.equal(await device(`?id=${id}&at=16000&cmd=${cmd}&total=32000`, block.subarray(0, 804)), '200 stop');
    assert.equal(await device('/finish?id=ffffffffffffffff&samples=0&cmd=1', ''), '404 {"code":"DEVICE_RECORDING_UNKNOWN","error":"没有这个录音"}');
    assert.equal((await web('bob', '/recording')).data.devices[0].state, 'stopping');
});
