'use strict';
// 网页的电视小窗：转发电视台的直播、跟随卡片、遥控卡片。
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createTvRemote } = require('../backend/models/device-tv-remote');
const { createTvWeb, rewrite, linkOf, urlOf } = require('../backend/models/device-tv-web');
const { createRouter } = require('../backend/routes/device-tv');

const listen = app => new Promise(resolve => { const server = http.createServer(app).listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })); });

test('卡片在看时指令夹在画面流里，没在看时等它来问', async () => {
    let now = 1e6;
    const remote = createTvRemote({ now: () => now }), sent = [];
    await assert.rejects(remote.command('c', { what: 'tv', id: 'cna' }), { code: 'TV_CARD_OFFLINE' });
    assert.equal(remote.poll('c', false), '');
    await assert.rejects(remote.command('c', { what: 'tv', id: 'cna' }), { code: 'TV_CARD_OLD' });
    remote.poll('c', true);
    await assert.rejects(remote.command('c', { what: 'off' }), { code: 'TV_CARD_IDLE' });
    await remote.command('c', { what: 'tv', id: 'cna' });
    assert.deepEqual(remote.state('c'), { online: true, can: true, watching: '', pending: 'cna' });
    assert.equal(remote.poll('c', true), 'tv cna');
    assert.equal(remote.poll('c', true), '', '只给一次');
    const leave = remote.sit('c', 'cna', async text => { sent.push(text); });
    assert.deepEqual(remote.state('c'), { online: true, can: true, watching: 'cna', pending: '' });
    await remote.command('c', { what: 'vol', by: -1 });
    await remote.command('c', { what: 'tv', id: 'dw' });
    assert.deepEqual(sent, ['vol -', 'tv dw']);
    assert.equal(remote.state('c').pending, 'dw');
    // 换台：新的先开始，旧的后结束，不能把新的当成停了
    const leaveNew = remote.sit('c', 'dw', async text => { sent.push(text); });
    leave();
    now += 60000;
    assert.equal(remote.state('c').watching, 'dw');
    leaveNew();
    assert.equal(remote.state('c').watching, 'dw', '断一小会儿还算在看');
    await remote.command('c', { what: 'tv', id: 'nhk' });       // 正换着台
    now += 1000;
    remote.sit('c', 'dw', async text => { sent.push(text); })();
    assert.equal(sent.at(-1), 'tv nhk');
    now += 9000;
    assert.equal(remote.state('c').watching, '');
    await remote.command('c', { what: 'tv', id: 'cna' });
    now += 31000;
    assert.equal(remote.poll('c', true), '', '太久没来取就作废');
    const stop = remote.sit('c', 'cna', async () => {});
    await remote.command('c', { what: 'off' });
    stop();
    assert.equal(remote.state('c').watching, '', '让它关的马上就算关了');
    now += 60000;
    assert.equal(remote.state('c').online, false);
});

test('指令是画面流里认得的一种帧', () => {
    const { frame, parseFrames } = require('../backend/models/device-voice');
    const [got] = parseFrames(frame('C', 'tv cna')).frames;
    assert.deepEqual([got.type, got.payload.toString()], ['C', 'tv cna']);
});

test('广播跟随只读取当前的电台，旧的播放结束不会清掉新播放', () => {
    const remote = createTvRemote();
    const leaveOld = remote.listen('card', 'one');
    const leaveNew = remote.listen('card', 'two');
    leaveOld();
    assert.equal(remote.listening('card'), 'two');
    assert.equal(remote.listening('another-card'), '');
    assert.equal(remote.state('card').watching, '');
    leaveNew();
    assert.equal(remote.listening('card'), '');
});

test('播放列表里的地址都换成带签名的，别的账号和改过的不认', () => {
    const text = rewrite('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k.bin"\n#EXT-X-MEDIA:TYPE=AUDIO,URI="https://b.tv/a.m3u8"\nlow/1.ts?x=1\nhttp://c.tv/2.ts\n', 'https://a.tv/live/x.m3u8', 'me').split('\n');
    const back = link => urlOf('me', Object.fromEntries(new URL(link, 'http://x').searchParams));
    assert.equal(back(/URI="([^"]+)"/.exec(text[1])[1]), 'https://a.tv/live/k.bin');
    assert.equal(back(/URI="([^"]+)"/.exec(text[2])[1]), 'https://b.tv/a.m3u8');
    assert.equal(back(text[3]), 'https://a.tv/live/low/1.ts?x=1');
    assert.equal(back(text[4]), 'http://c.tv/2.ts');
    const query = Object.fromEntries(new URL(linkOf('me', 'https://a.tv/1.ts'), 'http://x').searchParams);
    assert.throws(() => urlOf('you', query), { code: 'TV_LINK_BAD' });
    assert.throws(() => urlOf('me', { ...query, u: Buffer.from('http://127.0.0.1/').toString('base64url') }), { code: 'TV_LINK_BAD' });
    assert.throws(() => urlOf('me', {}), { code: 'TV_LINK_BAD' });
});

test('小窗的接口：只管本人的卡片，转直播，不连内网', async t => {
    const station = express();
    station.get('/hop.m3u8', (_req, res) => res.redirect('/live.m3u8'));
    station.get('/live.m3u8', (_req, res) => res.type('application/vnd.apple.mpegurl').send('#EXTM3U\n#EXTINF:2,\nseg.ts\n'));
    station.get('/inside.m3u8', (_req, res) => res.redirect('http://inside.test/x.m3u8'));
    station.get('/seg.ts', (_req, res) => res.type('text/html').send('<b>segment</b>'));
    station.get('/audio', (_req, res) => res.type('audio/mpeg').send(Buffer.from('fixture audio')));
    const source = await listen(station);
    const remote = createTvRemote(), web = createTvWeb({ check: async url => { if (url.hostname === 'inside.test') throw new Error('private'); } });
    const channels = [['a', '甲台', `${source.base}/hop.m3u8`], ['b', '乙台', `${source.base}/inside.m3u8`], ['c', '丙台', 'https://c.tv/x.flv']];
    const id = '11111111-1111-4111-8111-111111111111';
    const keys = { listKeys: async who => who === 'me' ? [{ id, name: '卡片' }, { id: 'g', name: '眼镜', kind: 'glasses' }, { id: 'r', name: '旧的', revoked: true }] : [] };
    const tv = { settings: async () => ({ channels }), channel: (want, list) => list.find(item => item[0] === want) };
    const radio = {
        radioChannels: () => [{ id: 'r1', name: '测试广播', hls: false }],
        station: want => want === 'r1' ? ['r1', '测试广播', '', '', `${source.base}/audio`] : null
    };
    const app = express();
    app.use(express.json(), (req, _res, next) => { if (req.headers.who) req.user = { username: req.headers.who }; next(); }, createRouter({ keys, tv, radio, habits: { lastOrder: () => ['b'] }, remote, web }));
    const site = await listen(app);
    t.after(async () => { await web.close(); site.server.close(); source.server.close(); });
    const get = (path, who = 'me') => fetch(site.base + path, { headers: who ? { who } : {} });
    const post = (path, body, who = 'me') => fetch(site.base + path, { method: 'POST', headers: { who, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await get('/', '')).status, 401);
    assert.deepEqual(await (await get('/', 'you')).json(), { cards: [], channels: [] });
    const all = await (await get('/')).json();
    assert.deepEqual(all.cards.map(card => card.id), [id]);
    assert.deepEqual(all.channels.map(item => [item.id, Boolean(item.direct)]), [['b', true], ['a', true], ['c', false]], '照卡片上的顺序');
    assert.equal((await (await get('/?state=1')).json()).channels, undefined);

    const list = await get('/live/a');
    assert.equal(list.status, 200);
    const link = (await list.text()).split('\n')[2].replace('/api/device-tv', '');
    const part = await get(link);
    assert.equal(await part.text(), '<b>segment</b>');
    assert.equal(part.headers.get('content-type'), 'application/octet-stream', '外面来的网页不能在本站打开');
    assert.equal((await get(link, 'you')).status, 403);
    assert.equal((await get('/live/b')).status, 502, '跳转到内网的不连');
    assert.equal((await get('/live/zzz')).status, 404);
    assert.equal((await get('/part/x/..%2f1')).status, 404);

    const leaveRadio = remote.listen(id, 'r1');
    assert.equal((await get('/radio', '')).status, 401);
    assert.deepEqual(await (await get('/radio', 'you')).json(), { cards: [], channels: [] });
    assert.deepEqual(await (await get('/radio')).json(), {
        cards: [{ id, name: '卡片', watching: 'r1' }], channels: radio.radioChannels()
    });
    assert.deepEqual(await (await get('/radio?state=1')).json(), { cards: [{ id, name: '卡片', watching: 'r1' }] });
    const audio = await get('/radio/live/r1');
    assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
    assert.equal(await audio.text(), 'fixture audio');
    assert.equal((await get('/radio/live/r1', 'you')).status, 404);
    assert.equal((await get('/radio/live/unknown')).status, 404);
    leaveRadio();

    assert.equal((await post(`/${id}`, { what: 'tv', id: 'a' })).status, 409);
    remote.poll(id, true);
    assert.equal((await (await post(`/${id}`, { what: 'tv', id: 'a' })).json()).card.pending, 'a');
    assert.equal((await post(`/${id}`, { what: 'tv', id: 'zzz' })).status, 404);
    assert.equal((await post(`/${id}`, { what: 'vol', by: 50 })).status, 400);
    assert.equal((await post(`/${id}`, { what: 'tv', id: 'a' }, 'you')).status, 404);
});

test('听得出网页那段声音是卡片的第几毫秒，卡片放空了会重新推算', async () => {
    const { createTvEar, levelsOf } = require('../backend/models/device-tv-ear');
    let now = 5000, seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const loud = Array.from({ length: 400 }, () => 50 + random() * 9000);                // 每 0.1 秒一个响度，共 40 秒
    const pcm = (from, count, gain = 1) => { const out = Buffer.alloc(count * 3200); for (let i = 0; i < count * 1600; i++) out.writeInt16LE(Math.round(Math.sin(i * 0.4) * loud[from + Math.floor(i / 1600)] * gain), i * 2); return out; };
    const ear = createTvEar({ now: () => now, hear: async body => levelsOf(body) }), one = ear.listen('c', 'cna', { far: true });
    one.sound(0, pcm(0, 5));
    assert.equal(ear.read('c', 'cna'), null, '没攒够 0.8 秒，还没开始放');
    one.sound(500, pcm(5, 5));
    now += 600;
    assert.equal(ear.read('c', 'cna').at, 450);
    assert.equal(ear.read('c', 'dw'), null);
    now += 2400;                                                                           // 只有 1 秒的声音：放空了
    one.sound(1000, pcm(10, 5));
    now += 300;
    assert.equal(ear.read('c', 'cna').at, 850, '重新攒，停在原处');
    one.sound(1500, pcm(15, 300));
    now += 1000;
    assert.equal(ear.read('c', 'cna').at, 1850);
    const { run } = ear.read('c', 'cna');
    assert.deepEqual(await ear.find('c', 'cna', pcm(123, 80, 0.5)), { run, from: 12300 }, '响度不同也认得');
    assert.equal(await ear.find('c', 'cna', pcm(330, 60)), null, '卡片还没收到的');
    assert.equal(await ear.find('c', 'cna', Buffer.alloc(3200 * 60)), null, '没有声音');
    ear.listen('c', 'cna');
    one.end();
    assert.equal(ear.read('c', 'cna'), null, '换了一次放，旧的不算');
});

test('从浏览器收到的 MP4 里读出声音从什么时候开始', () => {
    const { trackOf, startOf } = require('../frontend/js/home/tv-align');
    const box = (type, ...parts) => { const body = Buffer.concat(parts), head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
    const ints = (...values) => { const out = Buffer.alloc(values.length * 4); values.forEach((value, i) => out.writeUInt32BE(value, i * 4)); return out; };
    const trak = (id, scale, kind) => box('trak', box('tkhd', ints(0, 0, 0, id)), box('mdia', box('mdhd', ints(0, 0, 0, scale, 0)), box('hdlr', ints(0, 0), Buffer.from(kind))));
    const track = trackOf(new Uint8Array(Buffer.concat([box('ftyp', ints(0)), box('moov', trak(1, 90000, 'vide'), trak(2, 48000, 'soun'))])));
    assert.deepEqual(track, { id: 2, scale: 48000 });
    const traf = (id, ...time) => box('traf', box('tfhd', ints(0, id)), box('tfdt', ints(...time)));
    assert.equal(startOf(new Uint8Array(Buffer.concat([box('moof', traf(1, 0, 90000), traf(2, 0x01000000, 0, 120000)), box('mdat', ints(1, 2))])), track), 2.5);
    assert.equal(trackOf(new Uint8Array(box('moof', traf(2, 0, 1)))), null);
});
