'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'device-favorites-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
const express = require('../backend/node_modules/express');
const { createFavoriteVoices, parseVoiceId } = require('../backend/models/device-favorite-voices');
const { OFFICIAL_VOICES } = require('../backend/models/voice-creator-agent');
const { createKeysRouter, createVoiceRouter } = require('../backend/routes/device');

const id = n => String(n).repeat(32);
const servers = [];
test.after(() => { servers.forEach(server => server.close()); fs.rmSync(temp, { recursive: true, force: true }); });
const model = (n, extra = {}) => ({ _id: id(n), type: 'tts', state: 'trained', visibility: 'public', title: `嘉岚${n}.0`, author: { nickname: '作者' }, samples: [{ audio: 'https://platform.r2.fish.audio/a.mp3' }], ...extra });
const fish = (extra = {}) => async url => {
    const n = url.at(-1);
    return extra[n] === 404 ? new Response('{}', { status: 404 }) : new Response(JSON.stringify(model(n, extra[n])));
};
let folder = 0;
const make = extra => { const dir = path.join(temp, `v${folder++}`); return createFavoriteVoices({ fetchImpl: fish(extra), directory: () => dir }); };

test('links from fish.audio are understood, others are not', () => {
    assert.equal(parseVoiceId(id('a')), id('a'));
    assert.equal(parseVoiceId(`https://fish.audio/zh-CN/m/${id('a')}/`), id('a'));
    assert.equal(parseVoiceId(`fish.audio/zh-CN/app/text-to-speech/?modelId=${id('b')}&entry=voice-card`), id('b'));
    for (const bad of ['', '嘉岚', `https://evil.example/m/${id('a')}`, `https://notfish.audio/m/${id('a')}`, 'https://fish.audio/m/123']) assert.equal(parseVoiceId(bad), '', bad);
});

test('only public, usable voices are found', async () => {
    const voices = make({ 2: { visibility: 'private' }, 3: { state: 'training' }, 4: 404, 5: { samples: [{ audio: 'https://evil.example/a.mp3' }] } });
    assert.deepEqual(await voices.find(id(1)), { id: id(1), name: '嘉岚1.0', title: '嘉岚1.0', author: '作者', sample: 'https://platform.r2.fish.audio/a.mp3' });
    for (const n of [2, 3, 4]) await assert.rejects(voices.find(id(n)), { statusCode: 404 });
    assert.equal((await voices.find(id(5))).sample, '');
    await assert.rejects(voices.find(OFFICIAL_VOICES[0].id), { code: 'VOICE_OFFICIAL' });
});

test('own and saved voices share four places, one list per account', async () => {
    const voices = make();
    const own = [{ id: id(8), name: 'nico' }, { id: id(9), name: 'nico 2' }];
    await assert.rejects(voices.add('boss', id(8), own), { code: 'VOICE_EXISTS' });
    const results = await Promise.allSettled([1, 2, 3].map(n => voices.add('boss', id(n), own)));
    assert.equal(results.filter(item => item.status === 'fulfilled').length, 2, 'adding at the same time cannot pass the limit');
    assert.equal((await voices.list('boss')).length, 2);
    assert.deepEqual(await voices.list('other'), []);
    assert.equal(await voices.remove('other', (await voices.list('boss'))[0].id), false);
});

test('the web page adds a voice, the device lists it, removing it resets the device', async () => {
    const favorites = make();
    const ownVoices = { list: async () => [8, 9, 6, 7].map(n => ({ id: id(n), name: `n${n}`, own: true })) };
    const device = { id: 'd1', voiceId: '' };
    const user = { username: 'boss', tenantId: 'default' };
    const keys = { authenticate: async () => ({ device, user }), listKeys: async () => [device], setVoice: async (_id, voice) => { device.voiceId = voice; } };
    const app = express();
    app.use('/api/device', createVoiceRouter({ keys, ownVoices, favorites }));
    app.use('/api/device-keys', express.json(), (req, _res, next) => { req.user = user; next(); }, createKeysRouter({ keys, ownVoices: { list: async () => [] }, favorites }));
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (method, url, body) => fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });

    const link = `https://fish.audio/m/${id(1)}`;
    assert.equal((await (await call('GET', `/api/device-keys/voices/find?link=${encodeURIComponent(link)}`)).json()).name, '嘉岚1.0');
    assert.equal((await call('POST', '/api/device-keys/voices', { link })).status, 201);
    assert.equal((await call('POST', '/api/device-keys/voices', { link: 'x' })).status, 400);
    device.voiceId = id(1);
    const lines = (await (await call('GET', '/api/device/voices')).text()).trim().split('\n');
    assert.equal(lines.length, OFFICIAL_VOICES.length + 4, 'never more than the device can show');
    assert.equal(lines.at(-1), `*${id(1)}\t嘉岚1.0\t收藏的声音`);
    assert.equal((await call('DELETE', `/api/device-keys/voices/${id(1)}`)).status, 200);
    assert.equal(device.voiceId, '');
    assert.equal((await call('DELETE', `/api/device-keys/voices/${id(1)}`)).status, 404);
});
