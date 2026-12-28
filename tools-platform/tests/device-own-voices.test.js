'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createOwnVoices, shortName } = require('../backend/models/device-own-voices');
const { OFFICIAL_VOICES } = require('../backend/models/voice-creator-agent');
const { fishStreamPcm } = require('../backend/routes/device');

const id = n => String(n).repeat(32);
const boss = { username: 'boss', role: 'admin', isSuper: true };
const item = (n, extra = {}) => ({ _id: id(n), title: `声音${n}`, state: 'trained', type: 'tts', ...extra });

test('names fit the device', () => {
    assert.equal(shortName('亲切随性女性音nico'), 'nico');
    assert.equal(shortName('一二三四五六七'), '一二三四五');
    assert.equal(shortName('My\tvoice\n'), 'My voice');
    assert.equal(shortName(''), '');
});

test('own voices are only for the super admin, limited, and survive an outage', async () => {
    let clock = 0;
    let calls = 0;
    let answer = () => new Response(JSON.stringify({ items: [item(1), item(2, { state: 'training' }), item(3), item(4), item(5), item(6), { ...item(7), _id: OFFICIAL_VOICES[0].id }] }));
    const own = createOwnVoices({ now: () => clock, getApiKey: async () => 'k', fetchImpl: async () => { calls++; return answer(); } });
    assert.deepEqual(await own.list({ username: 'x', role: 'admin' }), []);
    assert.equal(calls, 0, 'other accounts never reach the key');
    assert.deepEqual((await own.list(boss)).map(voice => voice.id), [1, 3, 4, 5].map(id));
    await own.list(boss);
    assert.equal(calls, 1);
    clock += 61_000;
    answer = () => new Response('', { status: 500 });
    assert.equal((await own.list(boss)).length, 4, 'keeps the last list');
    clock += 61_000;
    answer = () => new Response('{"items":[]}');
    assert.deepEqual(await own.list(boss), []);
});

test('a chosen own voice is spoken, and a deleted one falls back to the default', async () => {
    const creator = { canUseVoiceCreator: async () => true, getApiKey: async () => 'k', OFFICIAL_VOICES };
    const used = [];
    let gone = false;
    const fetchImpl = async (_url, init) => {
        const { reference_id: reference } = JSON.parse(init.body);
        used.push([init.headers.model, reference]);
        return gone && reference === id(1) ? new Response('{"message":"Reference not found","status":400}', { status: 400 }) : new Response(Buffer.alloc(320));
    };
    const say = voiceId => fishStreamPcm({ text: '好', user: boss, onPcm: () => {}, voiceId }, { creator, fetchImpl });
    await say(id(1));
    gone = true;
    await say(id(1));
    await say('');
    const model = used[0][0];
    assert.deepEqual(used, [[model, id(1)], [model, id(1)], [model, OFFICIAL_VOICES[0].id], [model, OFFICIAL_VOICES[0].id]], 'the model is not put to rest');
});
