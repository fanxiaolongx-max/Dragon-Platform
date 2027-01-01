'use strict';
// 卡片的小应用：发布、签名清单、数据和声音。协议见 docs/device-voice.md。
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'device-apps-')));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
process.env.TOOLS_AGENT_BROWSER = 'off';
const express = require('../backend/node_modules/express');
const adpcm = require('../backend/models/device-adpcm');
const store = require('../backend/models/device-apps');
const data = require('../backend/models/device-app-data');
const voice = require('../backend/models/device-voice');
const { hashKey } = require('../backend/models/device-keys-repository');
const { createDeviceRouter } = require('../backend/routes/device-apps');

const servers = [];
test.after(async () => {
    servers.forEach(server => { server.closeAllConnections(); server.close(); });
    await require('../backend/models/app-db').closeDatabase().catch(() => {});
    await require('../backend/models/control-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
/** 和 tools/build_apps.py 的输出一样的目录。 */
function built(name, apps, { abi = 1 } = {}) {
    const dir = path.join(temp, name), catalog = Buffer.alloc(8 + apps.length * 864);
    fs.mkdirSync(dir);
    catalog.writeUInt32LE(0x54414344, 0);
    catalog.writeUInt16LE(abi, 4);
    catalog.writeUInt16LE(apps.length, 6);
    apps.forEach(([id, title, code], i) => {
        const at = 8 + i * 864;
        catalog.write(id, at); catalog.write(title, at + 12);
        Buffer.from(sha256(code), 'hex').copy(catalog, at + 36);
        catalog.writeUInt32LE(code.length, at + 68);
        fs.writeFileSync(path.join(dir, sha256(code)), code);
    });
    fs.writeFileSync(path.join(dir, 'catalog.bin'), catalog);
    return dir;
}
async function serve(extra = {}) {
    const app = express();
    const keys = { authenticate: async key => key === 'ann' ? { device: { id: 'd-ann', voiceId: 'v' }, user: { username: 'ann' } } : null };
    app.use('/api/device/apps', createDeviceRouter({ keys, ...extra }));
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    servers.push(server);
    return (url, key = 'ann', options = {}) => fetch(`http://127.0.0.1:${server.address().port}/api/device/apps${url}`, { headers: { Authorization: `Bearer ${key}` }, ...options });
}

test('publishing checks the bundle, signs the catalog, and keeps the previous release', async () => {
    const get = await serve(), nonce = 'ab'.repeat(16);
    const first = Buffer.alloc(16, 1), second = Buffer.alloc(20, 2), third = Buffer.alloc(24, 3);
    assert.equal((await get(`/?abi=1&nonce=${nonce}`)).status, 404);
    await store.publish(built('a', [['snake', '贪吃蛇', first]]));
    const manifest = await get(`/?abi=1&nonce=${nonce}`);
    assert.equal(manifest.status, 200);
    const [mac, size, hash] = (await manifest.text()).split('\n');
    assert.equal(mac, crypto.createHmac('sha256', Buffer.from(hashKey('ann'), 'hex')).update(`dragon-apps-v1|${nonce}|1|${size}|${hash}`).digest('hex'));
    const catalog = await get(`/image?sha256=${hash}`);
    assert.equal(catalog.headers.get('content-length'), size);
    assert.equal(sha256(Buffer.from(await catalog.arrayBuffer())), hash);
    assert.deepEqual(Buffer.from(await (await get(`/image?sha256=${sha256(first)}`)).arrayBuffer()), first);

    assert.equal((await get(`/?abi=1&nonce=${nonce}`, 'who')).status, 401);
    for (const bad of [`/?abi=1&nonce=x`, `/?abi=2&nonce=${nonce}`, `/?abi=__proto__&nonce=${nonce}`, '/image?sha256=../current.json', `/image?sha256=${'0'.repeat(64)}`]) assert.equal((await get(bad)).status, 404, bad);

    await store.publish(built('b', [['snake', '贪吃蛇', second]]));
    assert.ok(await store.image(sha256(first)), 'a card that is still on the old catalog can finish');
    await store.publish(built('c', [['snake', '贪吃蛇', third]]));
    assert.equal(await store.image(sha256(first)), null);
    assert.ok(await store.image(sha256(second)));

    const broken = built('d', [['snake', '贪吃蛇', first]]);
    fs.writeFileSync(path.join(broken, sha256(first)), 'other');
    await assert.rejects(store.publish(broken), /对不上/);
    await assert.rejects(store.publish(built('e', [['Snake!', '坏名字', first]])), /信息不对/);
    await assert.rejects(store.publish(built('f', [['a', '甲', first], ['a', '乙', second]])), /重复/);
    assert.equal((await store.current(1)).apps.length, 1, 'a refused bundle changes nothing');
});

test('weather: line format, cache, last answer when the service is down', async () => {
    let calls = 0;
    const body = { current: { time: '2026-12-30T14:45', temperature_2m: -0.4, apparent_temperature: -6.2, relative_humidity_2m: 48, weather_code: 71, wind_speed_10m: 11.8 },
        daily: { time: ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'], weather_code: [71, 3, 0, 95], temperature_2m_min: [-7, -8.4, 1, 2], temperature_2m_max: [1, 2.6, 3, 4], precipitation_probability_max: [80, null, 0, 100] } };
    const fetcher = async url => { calls++; assert.match(url, /latitude=39\.9&/); return { ok: true, json: async () => body }; };
    const text = await data.weather({ city: '0' }, { fetcher, now: 1000, zone: 'Asia/Shanghai' });
    const total = data.cities().length;
    assert.equal(text, `北京\t14:45\t${total}\t0\n0°\t5\t小雪\t-6\t48\t12\n今天\t5\t小雪\t-7\t1\t80\n周四\t2\t阴\t-8\t3\t0\n周五\t0\t晴\t1\t3\t0\n周六\t6\t雷雨\t2\t4\t100\n`);
    assert.equal(await data.weather({ city: total }, { fetcher, now: 2000, zone: 'Asia/Shanghai' }), text, 'wraps around and is cached');
    assert.equal(calls, 1);
    const down = async () => { throw new Error('offline'); };
    assert.equal(await data.weather({ city: 0 }, { fetcher: down, now: 1e9, zone: 'Asia/Shanghai' }), text);
    await assert.rejects(data.weather({ city: 1 }, { fetcher: down, zone: 'Asia/Shanghai' }), { statusCode: 502 });
    assert.equal(data.cities('Africa/Cairo')[0][0], '开罗');
});

test('calendar: lunar days, festivals, and other months', () => {
    const now = new Date(2026, 11, 30, 9);
    const rows = month => data.calendar({ month }, now).trimEnd().split('\n').map(line => line.split('\t'));
    const december = rows(0);
    assert.deepEqual(december[0], ['2026 年 12 月', '1', '31', '30', '今天是农历冬月廿二']);
    assert.equal(december.length, 32);
    const february = rows('2');
    assert.deepEqual(february[0].slice(0, 4), ['2027 年 2 月', '0', '28', '0']);
    assert.deepEqual([february[5], february[6]], [['除夕', '1'], ['春节', '1']]);
    assert.deepEqual(rows(-3)[25], ['中秋', '1']);
    assert.deepEqual(rows(4)[5], ['清明', '1']);
    assert.equal(data.lunar(2025, 6, 25).leap, true, 'leap sixth month');
    assert.equal(rows(-17)[25][0], '六月');
    assert.equal(data.today(new Date(2026, 11, 31)) - data.today(now), 1);
});

test('small texts fit the card and use only what it can show', async () => {
    assert.match(data.world(Date.UTC(2026, 11, 30, 8), 'Africa/Cairo'), /^开罗\t0\n北京\t360\n/);
    assert.match(data.world(Date.UTC(2026, 6, 1), 'Asia/Shanghai'), /\n新德里\t-150\n$/);
    assert.equal(data.poem({ at: -1 }), data.poem({ at: data.POEMS.length - 1 }));
    assert.match(data.poem({ at: 'x' }), /^静夜思\t唐·李白\t0\n/);
    assert.equal(data.words({ from: data.WORDS.length - 1 }).trimEnd().split('\n').length, 10);
    for (const poem of data.POEMS) assert.ok(poem.lines.length <= 8 && poem.lines.every(line => line.length <= 8), poem.title);
    assert.ok(data.WORDS.every(word => word.length === 4 && /^[a-zæðŋɑɔəɜɡɪʃʊʌʒθˈˌː]+$/.test(word[3]) && !word.join('').includes('\t')));
    for (const line of (await data.read('tv', {})).trimEnd().split('\n')) assert.match(line, /^[a-z0-9]{1,23}\t[^\t]{1,12}$/);
    const stations = data.radioList().trimEnd().split('\n');
    for (const line of stations) assert.match(line, /^[a-z0-9]{1,23}\t[^\t]{1,22}\t[^\t]{1,12}\t[nmrjc]$/);
    assert.equal(new Set(stations.map(line => line.split('\t')[0])).size, stations.length);
    assert.ok(stations.length < 99 && Buffer.byteLength(data.radioList()) < 6000, 'the card keeps 6 KB and counts to 99');
    assert.equal(await data.read('constructor', {}), null);
});

test('noise is loud enough, never clips hard, and stops with the card', async () => {
    for (const kind of data.NOISES) {
        const samples = data.createNoise(kind)(data.RATE * 4).slice(data.RATE);
        const rms = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
        assert.ok(rms > 0.02 && rms < 0.35, `${kind} ${rms}`);
        assert.ok(samples.every(x => Math.abs(x) < 1), kind);
    }
    let stopped;
    const ended = new Promise(resolve => { stopped = resolve; });
    const get = await serve({ data: { ...data, noise: async options => { await data.noise(options); stopped(); } } });
    const controller = new AbortController();
    const response = await get('/play/noise?kind=rain', 'ann', { signal: controller.signal });
    const { value } = await response.body.getReader().read();
    assert.equal(voice.parseFrames(Buffer.from(value)).frames[0]?.type ?? 'A', 'A');
    controller.abort();
    await ended;
    for (const bad of ['/play/noise?kind=x', '/play/radio?id=x', '/play/tv?id=x', '/play/snake', '/data/snake', '/data/__proto__']) assert.equal((await get(bad)).status, 404, bad);
});

test('16 kHz speech becomes 24 kHz however it is cut', () => {
    const pcm = Buffer.alloc(3200);
    for (let i = 0; i < 1600; i++) pcm.writeInt16LE(Math.round(10000 * Math.sin(2 * Math.PI * 400 * i / 16000)), i * 2);
    const whole = data.createUpsampler()(pcm);
    assert.ok(Math.abs(whole.length / 2 - 2400) <= 2);
    for (let i = 10; i < 2390; i++) assert.ok(Math.abs(whole.readInt16LE(i * 2) - 10000 * Math.sin(2 * Math.PI * 400 * (i / 24000 - 2 / 16000))) < 30, String(i));
    const up = data.createUpsampler(), parts = [];
    for (let at = 0; at < pcm.length; at += 37) parts.push(up(pcm.subarray(at, at + 37)));
    assert.deepEqual(Buffer.concat(parts), whole);
});

test('a word is read with its example, and the next one is made ready', async () => {
    const said = [];
    const get = await serve({ streamTts: async ({ text, onPcm }) => { said.push(text); await onPcm(Buffer.alloc(4800, 1)); } });
    const frames = voice.parseFrames(Buffer.from(await (await get('/play/words?soft=1&at=171')).arrayBuffer())).frames;
    assert.equal(frames.at(-1).type, 'D');
    assert.match(said.join(' '), /ability.*She has the ability to learn fast/s);
    for (let i = 0; i < 100 && !/studied/.test(said.join(' ')); i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(said.join(' '), /abroad.*He studied abroad/s);
});

test('a poem is read in the voice of the card; a broken station just ends', async () => {
    const said = [];
    const streamTts = async ({ text, voiceId, onPcm }) => { said.push([text, voiceId]); await onPcm(Buffer.alloc(4800, 1)); };
    const get = await serve({ streamTts, data: { ...data, radio: async ({ onPcm }) => { await onPcm(Buffer.alloc(9600)); throw new Error('gone'); } } });
    const poem = voice.parseFrames(Buffer.from(await (await get('/play/poem?at=0')).arrayBuffer())).frames;
    assert.equal(poem.at(-1).type, 'D');
    assert.ok(adpcm.decode(adpcm.createState(), Buffer.concat(poem.filter(item => item.type === 'A').map(item => item.payload))).length > 0);
    assert.match(said.map(item => item[0]).join(''), /静夜思.*唐，李白.*床前明月光/s);
    assert.ok(said.every(item => item[1] === 'v'));
    const radio = await get(`/play/radio?id=zgzs`);
    assert.equal(radio.status, 200);
    assert.ok(!voice.parseFrames(Buffer.from(await radio.arrayBuffer())).frames.some(item => item.type === 'D'), 'the card sees the stream break and can say so');
});

test('television frames only carry what changed and stay within the budget', () => {
    const { createVideoEncoder, W, H, FRAME_BYTES, PACKET_MAX } = require('../backend/models/device-video');
    const frame = Buffer.alloc(FRAME_BYTES, 128), encode = createVideoEncoder({ bytesPerFrame: 4000 });
    const size = packets => packets.reduce((sum, packet) => sum + packet.length, 0);
    const cells = packets => packets.reduce((sum, packet) => sum + packet[6], 0);
    assert.equal(cells(encode(frame, 0)), W * H / 256);
    assert.deepEqual(encode(frame, 100), []);
    for (let y = 20; y < 30; y++) frame.fill(230, y * W + 100, y * W + 110);
    const small = encode(frame, 200);
    assert.equal(cells(small), 1);
    assert.deepEqual([small[0].readUInt32LE(0), small[0][5]], [200, 26]);
    // 满屏都在变的杂乱画面：平均不超预算，每包都放得进卡片的缓冲
    let seed = 1, sum = 0;
    for (let n = 0; n < 40; n++) {
        for (let i = 0; i < W * H; i++) frame[i] = (seed = seed * 1103515245 + 12345 & 0x7fffffff) >> 16;
        const packets = encode(frame, 300 + n * 100);
        sum += size(packets);
        assert.ok(packets.every(packet => packet.length <= PACKET_MAX));
    }
    assert.ok(sum / 40 < 4000 * 1.5, `${sum / 40}`);
});

test('moving cells go out coarse and are sharpened once they rest', () => {
    const { createVideoEncoder, W, FRAME_BYTES } = require('../backend/models/device-video');
    const encode = createVideoEncoder({ bytesPerFrame: 2700, coarse: true }), frame = Buffer.alloc(FRAME_BYTES, 128);
    const size = packets => packets.reduce((sum, packet) => sum + packet.length, 0);
    const paint = shift => { for (let y = 0; y < 176; y++) for (let x = 0; x < W; x++) frame[y * W + x] = 128 + 60 * Math.sin((x + shift) / 3) * Math.cos(y / 4); };
    let sum = 0;
    for (let n = 0; n < 30; n++) { paint(n * 5); const packets = encode(frame, n * 80); assert.ok(packets.every(packet => packet[4] & 0x80)); sum += size(packets); }
    assert.ok(sum / 30 < 2700 * 1.3, `${sum / 30}`);
    let rest = 0;
    for (let n = 30; n < 110; n++) rest = size(encode(frame, n * 80));
    assert.equal(rest, 0, 'nothing more to send once everything is sharp');
});

test('with a remembered picture a pan stays sharp on the same budget', () => {
    const { createMotionEncoder } = require('../backend/models/device-video3');
    const { W, H, FRAME_BYTES } = require('../backend/models/device-video');
    const encode = createMotionEncoder({ bytesPerFrame: 2700 }), frame = Buffer.alloc(FRAME_BYTES, 128);
    const paint = shift => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) frame[y * W + x] = 128 + 50 * Math.sin((x + shift) / 5) * Math.cos(y / 7) + 30 * Math.sin((x + shift + y) / 11); };
    const size = packets => packets.reduce((sum, packet) => sum + packet.length, 0);
    let sum = 0;
    for (let n = 0; n < 25; n++) {
        paint(n * 3);
        const packets = encode(frame, n * 80);
        assert.ok(packets.every(packet => packet.length <= 3072 && packet[4] && packet[5] + packet[6] <= 220));
        if (n > 4) sum += size(packets);
    }
    assert.ok(sum / 20 < 2700 * 1.3, `${sum / 20}`);
    let error = 0;
    for (let i = 0; i < W * H; i++) error += (frame[i] - encode.shown[i]) ** 2;
    assert.ok(error / (W * H) < 40, `${error / (W * H)}`);
    let rest = 0;
    for (let n = 25; n < 90; n++) rest = size(encode(frame, n * 80));
    assert.equal(rest, 0, 'nothing more to send once everything is sharp');
});

test('television plays at normal speed with the sound ahead of the picture', async context => {
    const ffmpeg = require('../backend/models/device-music').ffmpegPath();
    if (!ffmpeg) return context.skip('no ffmpeg');
    const tv = require('../backend/models/device-tv');
    const controller = new AbortController(), began = Date.now();
    let sound = 0, late = 0, picture = 0;
    const out = {
        musicAudio: async pcm => { sound += pcm.length / 32; },
        write: async (type, packet) => { assert.equal(type, 'V'); picture = packet.readUInt32LE(0); if (sound < picture + 1000) late++; if (picture >= 3500) controller.abort(); },
    };
    const input = ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=440'];
    await tv.play({ id: 'x', level: '0', version: 3, signal: controller.signal, out, input }).catch(error => { if (!controller.signal.aborted) throw error; });
    assert.equal(late, 0);
    assert.ok(Date.now() - began >= 1800, 'not faster than real time beyond the head start');
    await assert.rejects(tv.play({ id: 'x', out, input: ['-i', '/nonexistent'] }), /电视断了/);
});

test('television tells the card the original shape, and when the station is the slow one', async context => {
    const ffmpeg = require('../backend/models/device-music').ffmpegPath();
    if (!ffmpeg) return context.skip('no ffmpeg');
    const tv = require('../backend/models/device-tv');
    const watch = async (input, { version = 4, until = 1500, stopAfter = 60000 } = {}) => {
        const controller = new AbortController(), notes = [], order = [];
        const timer = setTimeout(() => controller.abort(), stopAfter);
        const out = { musicAudio: async () => {}, write: async (_type, packet) => {
            if (packet.length === 7) { assert.equal(packet[4], 0); notes.push([packet.readUInt32LE(0), packet[5]]); order.push('note'); } else order.push('picture');
            if (packet.length > 7 && packet.readUInt32LE(0) >= until) controller.abort();
        } };
        await tv.play({ id: 'x', level: '0', version, signal: controller.signal, out, input }).catch(error => { if (!controller.signal.aborted) throw error; });
        clearTimeout(timer);
        return { notes, order };
    };
    const picture = (size, extra = '') => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=25${extra}`, '-f', 'lavfi', '-i', 'sine=440'];
    const [wide, narrow, old, tagged] = await Promise.all([watch(picture('640x360')), watch(picture('640x480')), watch(picture('640x480'), { version: 3 }), watch(picture('720x576', ',setsar=16/15'))]);
    assert.deepEqual(wide.notes, []);
    assert.deepEqual([narrow.notes, narrow.order[0]], [[[0, 1]], 'note'], 'before the first picture');
    assert.deepEqual(old.notes, [], 'older firmware is not told');
    assert.deepEqual(tagged.notes, [[0, 1]]);
    // 电视台比正常速度慢：说一次；卡片自己收得慢时不怪电视台
    const slow = await watch(['-readrate', '0.4', ...picture('640x360').slice(0, 4), '-readrate', '0.4', ...picture('640x360').slice(4)], { until: 60000, stopAfter: 6000 });
    assert.deepEqual(slow.notes[0], [0, 2]);
    // 一直没有内容：5 秒后说一次
    const silent = await watch(['-f', 'lavfi', '-i', 'testsrc2=size=64x36:rate=25,realtime=speed=0.001', '-f', 'lavfi', '-i', 'sine=440,arealtime=speed=0.001'], { stopAfter: 6500 });
    assert.deepEqual(silent.notes, [[0, 2]]);
    const controller = new AbortController(), heard = [];
    setTimeout(() => controller.abort(), 4000);
    await tv.play({ id: 'x', level: '0', version: 4, signal: controller.signal, input: picture('640x360'), out: { musicAudio: () => new Promise(resolve => setTimeout(resolve, 200)), write: async (_type, packet) => { if (packet.length === 7) heard.push(packet[5]); } } }).catch(() => {});
    assert.deepEqual(heard, []);
});

test('the web card gets whole high-definition JPEG pictures, never enlarged, smaller on a slow line', async context => {
    const ffmpeg = require('../backend/models/device-music').ffmpegPath();
    if (!ffmpeg) return context.skip('no ffmpeg');
    const tv = require('../backend/models/device-tv');
    const sizeOf = jpeg => { for (let i = 2; i < jpeg.length;) { const kind = jpeg[i + 1]; if (kind === 0xC0) return [jpeg.readUInt16BE(i + 7), jpeg.readUInt16BE(i + 5)]; i += 2 + jpeg.readUInt16BE(i + 2); } return null; };
    const watch = async (size, level, extra = '') => {
        const controller = new AbortController(), times = [];
        let shape;
        const out = { musicAudio: async () => {}, write: async (_type, packet) => {
            assert.equal(packet[4], 1);
            const jpeg = packet.subarray(7);
            assert.deepEqual([jpeg.readUInt16BE(0), jpeg.readUInt16BE(jpeg.length - 2)], [0xFFD8, 0xFFD9]);
            shape = sizeOf(jpeg);
            times.push(packet.readUInt32LE(0));
            if (times.length === 12) controller.abort();
        } };
        const input = ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=25${extra}`, '-f', 'lavfi', '-i', 'sine=440'];
        await tv.play({ id: 'x', level, version: 5, signal: controller.signal, out, input }).catch(error => { if (!controller.signal.aborted) throw error; });
        return { shape, step: times[2] - times[1] };
    };
    assert.deepEqual(await Promise.all([watch('1920x1080', '3'), watch('640x360', '3'), watch('1920x1080', '0'), watch('720x576', '3', ',setsar=16/15')]), [
        { shape: [1280, 720], step: 40 }, { shape: [640, 360], step: 40 }, { shape: [480, 270], step: 80 }, { shape: [768, 576], step: 40 }
    ]);
});

test('a moment on television: the picture the card was showing, and what was said', async context => {
    const ffmpeg = require('../backend/models/device-music').ffmpegPath();
    if (!ffmpeg) return context.skip('no ffmpeg');
    const tv = require('../backend/models/device-tv'), moment = require('../backend/models/device-tv-moment');
    const controller = new AbortController();
    const out = { musicAudio: async () => {}, write: async (_type, packet) => { if (packet.readUInt32LE(0) >= 6000) controller.abort(); } };
    // 越来越亮：10 秒从黑到白，看亮度就知道是第几秒的
    const input = ['-f', 'lavfi', '-i', 'color=white:size=1280x720:rate=25,fade=in:st=0:d=10', '-f', 'lavfi', '-i', 'sine=440'];
    await tv.play({ id: 'x', level: '0', version: 3, signal: controller.signal, out, input, owner: 'card-m' }).catch(error => { if (!controller.signal.aborted) throw error; });
    const light = jpeg => require('node:child_process').execFileSync(ffmpeg, ['-loglevel', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', 'pipe:1'], { input: jpeg })[0] / 25.5;
    const found = moment.take('card-m', 5000);
    assert.deepEqual(found.images.map(({ jpeg }) => Math.round(light(jpeg))), [5, 1]);
    assert.ok(Math.abs(found.pcm.length / 32 - 5900) <= 200, `${found.pcm.length / 32}`);
    assert.equal(moment.take('someone', 5000), null);
    // 听不清、识别太慢都照样问
    const saved = [];
    const save = async (name, jpeg) => { saved.push([name, jpeg.length]); return { name, path: `/up/${name}` }; };
    const slow = await moment.ask({ question: '怎么回事？', moment: { ...found, pcm: Buffer.alloc(32000) }, recognize: async () => assert.fail('silence'), save });
    assert.match(slow, /^怎么回事？\n\n[^]*没听清[^]*📎 附件：\n- \[x 这一幕\.jpg\]\(<\/up\/x 这一幕\.jpg>\)\n- \[x 4秒前\.jpg\]/);
    assert.equal(saved.length, 2);
    const talk = Buffer.alloc(64000);
    for (let i = 8000; i < 24000; i++) talk.writeInt16LE(Math.round(9000 * Math.sin(i / 5)), i * 2);
    assert.match(await moment.ask({ question: '？', moment: { ...found, pcm: talk }, recognize: async () => ({ text: '今天 下雨' }), save }), /"今天 下雨"/);
    assert.match(await moment.ask({ question: '？', moment: { ...found, pcm: talk }, recognize: () => new Promise(() => {}), save, waitMs: 20 }), /没听清/);
});

test('channels watched often come first for that card only', async () => {
    const habits = require('../backend/models/device-tv-habits'), tv = require('../backend/models/device-tv');
    const day = 86400000, now = Date.now();
    await habits.watched('card-h', 'nhk', 5 * 60000, now);
    await habits.watched('card-h', 'dw', 9 * 60000, now);
    await habits.watched('card-h', 'cna', 10000, now);            // 路过
    await habits.watched('card-h', 'f24', 60000, now);            // 还不算常看
    await habits.watched('card-h', 'sptv', 5 * 60000, now - 30 * day);   // 很久没看了
    const request = await serve();
    const often = (await (await request('/data/tv?often=1')).text()).split('\n');
    assert.match(often[0], /^gzzh\t/, 'another card');
    const text = await tv.listFor('card-h');
    assert.deepEqual(text.split('\n').slice(0, 3).map(row => row.split('\t')[0]), ['dw', 'nhk', 'gzzh']);
    assert.equal(text.split('\n').length, tv.list().split('\n').length);
    assert.deepEqual(tv.near('card-h', 'nhk', 1).map(n => tv.CHANNELS[n][0]), ['gzzh', 'dw']);
    assert.deepEqual(tv.near('old-card', 'nhk', 1).map(n => tv.CHANNELS[n][0]), ['dw', 'cgtnd']);
});

test('each account keeps its own channels, and the card gets them', async context => {
    const mine = require('../backend/models/device-tv-channels'), tv = require('../backend/models/device-tv');
    const check = async () => {}, attempt = async () => {};
    const names = async user => (await mine.load(user)).channels.map(item => item[1]);
    const total = tv.CHANNELS.length;
    const { id } = await mine.add('ann', { name: ' 我的台 ', url: 'https://tv.example.com/live.m3u8' }, { check, attempt });
    assert.match(id, /^u[0-9a-f]{8}$/);
    assert.equal((await names('ann')).length, total + 1);
    assert.equal((await names('bob')).length, total, 'only for that account');
    await assert.rejects(mine.add('ann', { name: '又一个', url: 'https://tv.example.com/live.m3u8' }, { check, attempt }), /「我的台」就是这个地址/);
    await assert.rejects(mine.add('ann', { name: '鳳凰', url: 'https://tv.example.com/2.m3u8' }, { check, attempt }), /没有这些字：鳳/);
    for (const url of ['file:///etc/passwd', 'http://127.0.0.1/a.m3u8', 'http://[::1]/a.m3u8', 'http://192.168.1.1/a.flv', 'nothing']) await assert.rejects(mine.add('ann', { name: '台', url }, { attempt }), { statusCode: 400 });
    await assert.rejects(mine.add('ann', { name: '台', url: 'https://tv.example.com/3.m3u8' }, { check, attempt: async () => { throw new Error('放不了'); } }), /放不了/);

    // 同时改也都留下；没提到的排在后面
    await Promise.all([mine.sort('ann', [id, 'nhk']), mine.rename('ann', 'nhk', 'NHK'), mine.remove('ann', 'dw'), mine.setOften('ann', false)]);
    assert.deepEqual((await names('ann')).slice(0, 3), ['我的台', 'NHK', '广州综合']);
    const request = await serve();
    const rows = (await (await request('/data/tv?often=1')).text()).trimEnd().split('\n').map(row => row.split('\t')[0]);
    assert.deepEqual([rows.slice(0, 2), rows.length, rows.includes('dw')], [[id, 'nhk'], total, false]);
    assert.equal((await request('/play/tv?id=dw&v=3')).status, 404);
    const { channels } = await mine.load('ann');
    assert.deepEqual(tv.near('d-ann', id, 1, channels).map(n => channels[n][0]), ['nhk', channels.at(-1)[0]]);
    assert.deepEqual(tv.near('d-ann', id, 1, channels.slice(0, 3)).map(n => channels[n][0]), ['nhk', 'gzzh'], 'a channel removed meanwhile is skipped');
    assert.equal(mine.missing(channels), 1);
    await mine.restore('ann');
    assert.equal((await names('ann')).at(-1), '德国之声');
    for (const [other] of (await mine.load('ann')).channels.slice(1)) await mine.remove('ann', other);
    await assert.rejects(mine.remove('ann', id), /至少留一个台/);

    const file = path.join(process.env.TOOLS_DATA_DIR, 'device-tv-channels.json'), saved = fs.readFileSync(file);
    fs.writeFileSync(file, '{坏了');
    await assert.rejects(mine.remove('bob', 'dw'));
    assert.equal(fs.readFileSync(file, 'utf8'), '{坏了', 'an unreadable table is never overwritten');
    assert.equal((await tv.settings('ann')).channels, tv.CHANNELS);
    fs.writeFileSync(file, saved);

    if (!require('../backend/models/device-music').ffmpegPath()) return context.diagnostic('no ffmpeg');
    const good = await mine.tryUrl('test', { input: ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=440'] });
    assert.deepEqual([good.width, good.height, good.slow, Buffer.from(good.video, 'base64').toString('latin1', 4, 8)], [1280, 720, false, 'ftyp']);
    await assert.rejects(mine.tryUrl('bad', { input: ['-i', '/nonexistent', '-i', '/nonexistent'] }), { statusCode: 422 });
});

const lavfi = (ffmpeg, live) => () => live.openSource(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=440:sample_rate=16000', '-ac', '1', '-f', 's16le', 'pipe:1'],
    [{ fd: 1, size: 3200, stepMs: 100, most: 64000 }]);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('neighbours are kept ready, reused on a change, and let go afterwards', async context => {
    const ffmpeg = require('../backend/models/device-music').ffmpegPath();
    if (!ffmpeg) return context.skip('no ffmpeg');
    const live = require('../backend/models/device-live');
    let room = 1, opened = 0;
    const open = () => { opened++; return lavfi(ffmpeg, live)(); };
    const near = at => count => live.around(6, at, count).map(n => [`k${n}`, open]);
    const pool = live.createPool({ spare: async () => room, idleMs: 150, firstMs: 20, checkMs: 50 });
    const first = pool.play('card', 'k0', open, near(0));
    assert.equal(first.warm, false);
    await pause(700);
    assert.deepEqual(pool.keys('card').sort(), ['k1', 'k5']);
    // 换到收好的台：马上有内容，而且是现在的，不是刚打开时的
    first.end(true);
    const second = pool.play('card', 'k1', open, near(1));
    assert.equal(second.warm, true);
    assert.equal(second.source.outs[0].ready, true);
    assert.ok(second.source.outs[0].ms >= 200, `${second.source.outs[0].ms}`);
    await pause(150);
    assert.deepEqual(pool.keys('card').sort(), ['k0', 'k2']);
    assert.equal(opened, 4, 'the channel just left is not opened again');
    // 电脑忙了就只留正在看的
    room = 0;
    await pause(150);
    assert.deepEqual(pool.keys('card'), []);
    room = 2;
    await pause(150);
    assert.equal(pool.count(), 4);
    second.end(true);
    await pause(400);
    assert.equal(pool.count(), 0);
});

test('a channel that cannot be received is not tried again and again', async context => {
    const ffmpeg = require('../backend/models/device-music').ffmpegPath();
    if (!ffmpeg) return context.skip('no ffmpeg');
    const live = require('../backend/models/device-live');
    let tries = 0;
    const bad = () => { tries++; return live.openSource(ffmpeg, ['-loglevel', 'error', '-i', '/nonexistent', '-f', 's16le', 'pipe:1'], [{ fd: 1, size: 3200, stepMs: 100, most: 64000 }]); };
    const pool = live.createPool({ spare: async () => 1, idleMs: 50, firstMs: 10, checkMs: 60 });
    const { end } = pool.play('card', 'k0', lavfi(ffmpeg, live), () => [['bad', bad]]);
    await pause(700);
    end(true);
    assert.equal(tries, 1);
    await pause(200);
    assert.equal(pool.count(), 0);
});

test('how many neighbours to keep follows the load of the computer', async () => {
    const { createSpare, around } = require('../backend/models/device-live');
    let idle = 0, busy = 0, tight = 0;
    const spare = createSpare({ cpus: () => [{ times: { idle, user: busy, nice: 0, sys: 0, irq: 0 } }], pressure: async () => tight });
    const after = async part => { let room; for (let i = 0; i < 6; i++) { idle += part * 100; busy += (1 - part) * 100; room = await spare(); } return room; };
    assert.equal(await spare(), 0);
    assert.equal(await after(0.9), 2);
    assert.equal(await after(0.45), 2);
    assert.equal(await after(0.3), 1);
    assert.equal(await after(0.45), 1);
    assert.equal(await after(0.02), 0);
    assert.equal(await after(0.9), 2);
    tight = 1;
    assert.equal(await after(0.9), 1);
    tight = 2;
    assert.equal(await after(0.9), 0);
    assert.deepEqual(around(6, 0, 2), [1, 5, 2, 4]);
    assert.deepEqual(around(2, 0, 2), [1]);
    assert.deepEqual(around(1, 0, 2), []);
});

test('each account arranges and hides the apps on its home screen', async () => {
    const desk = require('../backend/models/device-desk'), { createLibraryRouter } = require('../backend/routes/device-library');
    const code = Buffer.alloc(16, 9), nonce = 'cd'.repeat(16), get = await serve();
    await store.publish(built('desk', [['snake', '贪吃蛇', code], ['words', '单词', Buffer.alloc(20, 8)], ['poem', '古诗', Buffer.alloc(24, 7)]]));
    const plain = await store.current(1);
    const manifest = async (query = '') => (await (await get(`/?abi=1&nonce=${nonce}${query}`)).text()).trim().split('\n');
    const fetchCatalog = async query => {
        const [mac, size, sha] = await manifest(query);
        assert.equal(mac, store.signature(hashKey('ann'), nonce, 1, { size, sha256: sha }));
        const data = Buffer.from(await (await get(`/image?sha256=${sha}`)).arrayBuffer());
        assert.equal(sha256(data), sha);
        assert.equal(data.length, Number(size));
        return Array.from({ length: data.readUInt16LE(6) }, (_, i) => { const at = 8 + i * 864; return data.subarray(at, at + 12).toString().replace(/\0.*$/s, ''); });
    };
    assert.equal((await manifest('&desk=1'))[2], plain.sha256, 'an untouched account gets the published catalog');

    const before = await desk.hint('ann', '1'), view = await desk.load('ann');
    assert.equal(before, `D\t${plain.sha256.slice(0, 16)}\n`);
    assert.equal(view.items.length, 18);
    assert.ok(view.items.every(item => !item.hidden && Buffer.from(item.glyph, 'base64').length === 784 && /^[0-9A-F]{6}$/.test(item.color)));

    await desk.save('ann', { order: ['words', 'tv', 'gone', 'tv'], hidden: ['snake', 'web', 'settings'] });
    assert.deepEqual(await fetchCatalog('&desk=1'), ['words', 'tv', 'quick', 'watch', 'info', 'settings', 'resume', 'remote', 'timer', 'stopwatch', 'pomodoro', 'torch', 'gate', 'vpn', 'hid', 'poem']);
    assert.deepEqual(await fetchCatalog(''), ['words', 'poem'], 'older firmware only gets downloadable apps');
    assert.notEqual(await desk.hint('ann', '1'), before);
    assert.equal((await desk.load('bob')).changed, false, 'other accounts are untouched');
    assert.equal(await desk.image('bob', (await manifest('&desk=1'))[2]), null);

    await store.publish(built('desk2', [['snake', '贪吃蛇', code], ['water', '喝水', Buffer.alloc(28, 6)]]));
    assert.deepEqual((await fetchCatalog('&desk=1')).slice(-2), ['hid', 'water'], 'a new app shows up at the end');

    const web = express(), user = { username: 'ann', role: 'admin' };
    web.use('/desk', express.json(), (req, _res, next) => { req.user = user; next(); }, createLibraryRouter());
    const server = await new Promise(resolve => { const s = web.listen(0, '127.0.0.1', () => resolve(s)); });
    servers.push(server);
    const call = (method, body) => fetch(`http://127.0.0.1:${server.address().port}/desk/desk`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    assert.equal((await call('POST', { order: 'x' })).status, 400);
    user.role = 'user';
    assert.equal((await call('POST', { order: [], hidden: [] })).status, 403);
    assert.equal((await (await call('GET')).json()).canEdit, false);
    user.role = 'admin';
    assert.equal((await (await call('DELETE')).json()).changed, false);
    assert.equal((await manifest('&desk=1'))[2], (await store.current(1)).sha256);
});

test('apps used on many days move to the front, slowly and at most once a day', async () => {
    const desk = require('../backend/models/device-desk'), habits = require('../backend/models/device-desk-habits');
    const start = new Date(2026, 0, 5, 12).getTime(), at = (day, hour = 0) => { const d = new Date(start); d.setDate(d.getDate() + day); d.setHours(12 + hour); return d.getTime(); };
    const use = (day, ...ids) => habits.used('cat', ids, at(day)), top = (day, hour) => habits.top('cat', at(day, hour));
    assert.deepEqual(await top(0), []);
    for (let i = 0; i < 30; i++) await use(0, 'tv');
    assert.deepEqual(await top(1), [], 'one busy day is not a habit');
    await use(1, 'tv');
    await use(2, 'tv');
    assert.deepEqual(await top(2, 11), [], 'nothing moves during the day');
    assert.deepEqual(await top(2, 15), [], 'or before four in the morning');
    assert.deepEqual(await top(3), ['tv']);
    for (let day = 3; day < 8; day++) await use(day, 'words', 'poem', 'radio');
    assert.deepEqual((await top(8)).slice(0, 1), ['tv'], 'earlier ones keep their place');
    assert.equal((await top(8)).length, 4);
    for (let day = 8; day < 11; day++) await use(day, 'water', 'words', 'poem', 'radio');
    assert.ok((await top(11)).includes('tv') && !(await top(11)).includes('water'), 'a slightly busier app does not push one out');
    for (let day = 11; day < 16; day++) await use(day, 'water', 'words', 'poem', 'radio');
    assert.equal((await top(16))[0], 'water', 'a clearly busier one takes that place, the others stay put');
    assert.deepEqual(await top(100), [], 'long unused: back to normal');
    assert.deepEqual(habits.choose({ snake: [0, 7, 14, 21, 28] }, [], 29), [], 'once a week is not often enough');

    const now = habits.dayOf(Date.now());
    fs.writeFileSync(path.join(process.env.TOOLS_DATA_DIR, 'device-desk-habits.json'), JSON.stringify({ ann: { days: { water: [now - 3, now - 2, now - 1], tv: [now - 3, now - 2, now - 1] }, top: [], day: now - 1 } }));
    const names = async full => { const { data } = await desk.catalog('ann', 1, full); return Array.from({ length: data.readUInt16LE(6) }, (_, i) => data.subarray(8 + i * 864, 20 + i * 864).toString().replace(/\0.*$/s, '')); };
    assert.deepEqual((await names(true)).slice(0, 3), ['tv', 'water', 'quick']);
    assert.deepEqual(await names(false), ['water', 'snake']);
    await desk.save('ann', { order: ['info', 'snake'], hidden: ['tv'] });
    assert.deepEqual((await names(true)).slice(0, 3), ['water', 'info', 'snake'], 'hidden apps stay hidden');
    await desk.setOften('ann', false);
    assert.equal((await names(true))[0], 'info');
    await desk.reset('ann');
    assert.deepEqual([(await desk.load('ann')).often, (await desk.load('ann')).changed], [false, false]);
    assert.equal((await desk.catalog('ann', 1, true)).data, undefined);
    await desk.setOften('ann', true);
    await desk.used('ann', 'snake.../../x.__proto__.snake');
    const saved = JSON.parse(fs.readFileSync(path.join(process.env.TOOLS_DATA_DIR, 'device-desk-habits.json'))).ann;
    assert.deepEqual(saved.days.snake, [now]);
    assert.ok(Object.keys(saved.days).every(id => /^[a-z0-9]+$/.test(id)));
});
