// 设备上看的书、听的歌：读入、排版、念书的缓存和变速、放歌、归属。协议见 docs/device-voice.md。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'device-library-')));
process.env.TOOLS_DATA_DIR = path.join(temp, 'tools');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
process.env.TOOLS_AGENT_BROWSER = 'off';
const express = require('../backend/node_modules/express');
const JSZip = require('../backend/node_modules/jszip');
const adpcm = require('../backend/models/device-adpcm');
const books = require('../backend/models/device-books');
const fonts = require('../backend/models/book-font');
const music = require('../backend/models/device-music');
const voice = require('../backend/models/device-voice');
const { createBookAudio } = require('../backend/models/device-book-audio');
const { createDeviceRouter, createLibraryRouter } = require('../backend/routes/device-library');

const noFont = fonts.available().length ? false : 'no Chinese system font here';
const ffmpeg = music.ffmpegPath();
const noFfmpeg = ffmpeg ? false : 'ffmpeg not installed';
const servers = [];
test.after(async () => {
    servers.forEach(server => server.close());
    await require('../backend/models/app-db').closeDatabase().catch(() => {});
    await require('../backend/models/control-db').closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const PARA = '　　清晨的山谷里飘着一层薄雾，溪水从石头间流过，声音很轻。他说：“今天要把信送到。”\r\n　　老人答道：“还有 12.5 公里，要过 Green River。”\r\n';
const novel = (chapters = 6) => `开头的话\r\n\r\n${Array.from({ length: chapters }, (_, i) => `第${'一二三四五六'[i]}章 远方来信\r\n\r\n${PARA.repeat(8)}`).join('')}`;
const text = async book => fs.promises.readFile(path.join(process.env.TOOLS_DATA_DIR, 'device-books', `${book.id}.txt`), 'utf8');

test('a TXT in any usual encoding becomes clean paragraphs with chapters', async () => {
    const gbk = Buffer.from([0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x0d, 0x0a, 0xc4, 0xe3, 0xba, 0xc3, 0xa1, 0xa3]);   // 第一章\r\n你好。
    const old = await books.add({ username: 'ann', name: '旧书.txt', data: gbk });
    assert.equal(await text(old), '第一章\n你好。');
    assert.deepEqual(old.chapters, [{ at: 0, title: '第一章' }]);
    const wide = await books.add({ username: 'ann', name: 'w.TXT', data: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('你好。', 'utf16le')]) });
    assert.equal(await text(wide), '你好。');
    // 每行固定字数硬换行的，接回一段
    const wrapped = Array.from({ length: 30 }, () => '　　这是一段被固定字数截断了的文字它在这里换\n了行，然后结束了。').join('\n');
    const joined = (await text(await books.add({ username: 'ann', name: 'b.txt', data: Buffer.from(wrapped) }))).split('\n');
    assert.equal(joined.length, 30);
    assert.equal(joined[0], '这是一段被固定字数截断了的文字它在这里换了行，然后结束了。');
    await assert.rejects(books.add({ username: 'ann', name: 'c.pdf', data: gbk }), { statusCode: 415 });
    await assert.rejects(books.add({ username: 'ann', name: 'c.txt', data: Buffer.from(' \n ') }), { statusCode: 422 });
});

test('an EPUB is read in spine order with titles from its table of contents', async () => {
    const zip = new JSZip();
    zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>');
    zip.file('OPS/book.opf', '<package><metadata><dc:title>山 &amp; 水</dc:title></metadata><manifest><item id="n" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="b" href="text/b.xhtml"/><item id="a" href="text/a.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>');
    zip.file('OPS/nav.xhtml', '<nav><a href="text/a.xhtml">起</a><a href="text/b.xhtml#x">承</a></nav>');
    zip.file('OPS/text/a.xhtml', '<html><head><title>不要</title><style>p{}</style></head><body><h1>起</h1><p>第一<b>段</b>&#x3002;</p><p>第二段&hellip;</p></body></html>');
    zip.file('OPS/text/b.xhtml', '<html><body><p>没有<ruby>标<rt>biao</rt></ruby>题。</p></body></html>');
    const book = await books.add({ username: 'ann', name: 'x.epub', data: await zip.generateAsync({ type: 'nodebuffer' }) });
    assert.equal(book.title, '山 & 水');
    assert.equal(await text(book), '起\n第一段。\n第二段…\n承\n没有标题。');
    assert.deepEqual(book.chapters, [{ at: 0, title: '起' }, { at: 12, title: '承' }]);
    await assert.rejects(books.add({ username: 'ann', name: 'x.epub', data: Buffer.from('not a zip') }), { statusCode: 422 });
});

test('pages cover the whole book once, chapters start a page, and the place survives a new font size', { skip: noFont }, async () => {
    const book = await books.add({ username: 'ann', name: '小说.txt', data: Buffer.from(novel()) });
    const starts = [];
    for (let at = 0; at >= 0;) {
        const page = await books.page(book, { size: 18 }, at);
        assert.equal(page.start, at);
        assert.equal(page.prev, starts.length ? starts[starts.length - 1] : -1);
        assert.equal(page.image.length, 240 * 320 / 4);
        starts.push(at);
        at = page.next;
    }
    for (const chapter of book.chapters) assert.ok(starts.includes(chapter.at), chapter.title);
    const middle = starts[5];
    const bigger = await books.page(book, { size: 28 }, middle);
    assert.ok(bigger.start <= middle && bigger.next > middle);
    // 画面真的有字，四角的圆角里没有
    const { image } = await books.page(book, { size: 16 }, starts[2]);
    assert.ok(image.filter(Boolean).length > 1000);
    assert.equal(image[0] | image[59] | image[319 * 60] | image[319 * 60 + 59], 0);
    // 网页要的清楚版：同一页放大四倍，字在同样的地方
    const both = await books.page(book, { size: 16 }, starts[2], true), { clear } = both;
    assert.deepEqual(both.image, image);
    assert.equal(clear.toString('latin1', 1, 4), 'PNG');
    assert.deepEqual([clear.readUInt32BE(16), clear.readUInt32BE(20)], [960, 1280]);
    const dots = require('node:zlib').inflateSync(clear.subarray(41, 41 + clear.readUInt32BE(33)));
    let near = 0, far = 0;
    for (let y = 0; y < 1280; y += 3) for (let x = 0; x < 960; x += 3) {
        if (dots[y * 1921 + 2 + x * 2] < 200) continue;
        const cx = x >> 2, cy = y >> 2;
        const inked = [-1, 0, 1].some(dy => [-1, 0, 1].some(dx => { const i = Math.min(319, Math.max(0, cy + dy)) * 240 + Math.min(239, Math.max(0, cx + dx)); return image[i >> 2] >> (6 - (i & 3) * 2) & 3; }));
        if (inked) near++; else far++;
    }
    assert.ok(near > 1000 && far < near / 100, `${near} ${far}`);
    const packed = books.compress(image), out = [];
    for (let i = 0; i < packed.length;) {
        const n = packed[i++];
        if (n < 128) { out.push(...packed.subarray(i, i + n + 1)); i += n + 1; } else { for (let k = 0; k < 257 - n; k++) out.push(packed[i]); i++; }
    }
    assert.deepEqual(Buffer.from(out), image);
});

test('speech: every sentence is read exactly once across pages', { skip: noFont }, async () => {
    const book = await books.add({ username: 'ann', name: '听.txt', data: Buffer.from(novel(2)) });
    let all = '', cont = false;
    for (let at = 0; at >= 0; cont = true) {
        all += await books.speech(book, { size: 24 }, at, cont);
        at = (await books.page(book, { size: 24 }, at)).next;
    }
    assert.equal(all.replace(/。/g, ''), (await text(book)).replace(/[\n。]/g, ''));
});

test('narration is synthesised once, whatever the speed', { skip: noFfmpeg }, async () => {
    const audio = createBookAudio();
    let calls = 0;
    const tone = Buffer.alloc(32000 * 2);                              // 2 秒
    for (let i = 0; i < tone.length / 2; i++) tone.writeInt16LE(Math.round(8000 * Math.sin(i * 0.17)), i * 2);
    const synth = async ({ onPcm }) => { calls++; onPcm(tone); return tone.length; };
    const listen = async speed => { let bytes = 0; await audio.speak({ text: '一句话。', voiceId: 'v', speed, synth, onPcm: data => { bytes += data.length; } }); return bytes / 32000; };
    assert.ok(Math.abs(await listen(1) - 2) < 0.01);
    while (!fs.readdirSync(path.join(process.env.TOOLS_DATA_DIR, 'device-books', 'audio')).some(name => name.endsWith('.adpcm'))) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(Math.abs(await listen(2) - 1) < 0.1);
    assert.ok(Math.abs(await listen(0.5) - 4) < 0.2);
    await audio.prepare({ text: '一句话。', voiceId: 'v', synth });
    assert.equal(calls, 1);
    await assert.rejects(audio.speak({ text: '另一句。', speed: 1, synth: async () => { throw new Error('quota'); }, onPcm() {} }), /quota/);
});

test('lyrics: repeated times, offset, and nothing without times', () => {
    assert.deepEqual(music.parseLyrics('[ti:歌]\n[offset:500]\n[00:10.50][01:00]副歌\n[00:02.5]开头<00:03.00>一句\n没有时间'), [{ ms: 2000, text: '开头一句' }, { ms: 10000, text: '副歌' }, { ms: 59500, text: '副歌' }]);
    assert.deepEqual(music.parseLyrics('只有文字'), []);
    assert.deepEqual(music.parseInfo("  Metadata:\n    title           : 山歌\n    artist          : 某人\n    lyrics-eng      : [00:01.00]一\n                    : [00:02.00]二\n  Duration: 00:03:04.50, start: 0.0\n  Stream #0:0: Audio: mp3"), { audio: true, ms: 184500, title: '山歌', artist: '某人', lyrics: '[00:01.00]一\n[00:02.00]二' });
});

async function serve(extra = {}) {
    const app = express();
    const keys = { authenticate: async key => (key === 'ann' || key === 'bob' ? { device: { id: `d-${key}`, voiceId: '' }, user: { username: key } } : null) };
    app.use('/api/device/library', createDeviceRouter({ keys, ...extra }));
    app.use('/api/device-library', express.json(), (req, _res, next) => { req.user = { username: req.headers['x-user'] }; next(); }, createLibraryRouter());
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    servers.push(server);
    const base = `http://127.0.0.1:${server.address().port}`;
    return {
        device: (url, key = 'ann') => fetch(`${base}/api/device/library${url}`, { headers: { Authorization: `Bearer ${key}` } }),
        web: async (method, url, body, user = 'ann') => {
            const raw = Buffer.isBuffer(body);
            const res = await fetch(`${base}/api/device-library${url}`, { method, body: raw ? body : body && JSON.stringify(body), headers: { 'x-user': user, 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } });
            return { status: res.status, ...await res.json() };
        }
    };
}
const framesOf = async res => voice.parseFrames(Buffer.from(await res.arrayBuffer())).frames;

test('books over HTTP: list, pages, saved place, chapters, narration, and only one\'s own', { skip: noFont }, async () => {
    const spoken = [];
    const { device, web } = await serve({ streamTts: async ({ text: part, onPcm }) => { spoken.push(part); onPcm(Buffer.alloc(6402)); return 6402; } });
    const book = await web('POST', `/books?name=${encodeURIComponent('网页传的.txt')}`, Buffer.from(novel()));
    assert.equal(book.title, '网页传的');
    assert.equal((await device('/books', 'nobody')).status, 401);
    const list = await (await device('/books')).text();
    assert.match(list, /^F\t\w+\t.+\n/);
    assert.match(list, new RegExp(`\nB\t${book.id}\t0\t网页传的\n`));
    assert.ok(!(await (await device('/books', 'bob')).text()).includes(book.id));
    assert.equal((await device(`/page?id=${book.id}`, 'bob')).status, 404);
    assert.equal((await web('DELETE', `/books/${book.id}`, undefined, 'bob')).status, 404);

    const page = async query => { const res = await device(`/page?id=${book.id}&size=18${query}`); assert.equal(res.status, 200); return (await res.text()).split('\n')[0].split('\t').map(Number); };
    const [first, next] = await page('');
    assert.equal(first, 0);
    const [second, , prev] = await page(`&at=${next}&now=0`);
    assert.deepEqual([second, prev], [next, 0]);
    await page(`&at=0&now=${next}`);
    assert.equal((await page(''))[0], next, 'resumes at the saved place');
    const { chapters } = await web('GET', `/books/${book.id}`);
    assert.equal((await page(`&at=${chapters[1].at}&jump=1`))[0], chapters[2].at);
    assert.equal((await page(`&at=${chapters[1].at}&jump=-1`))[0], chapters[0].at);
    assert.equal((await web('POST', `/books/${book.id}`, { at: chapters[3].at })).at, chapters[3].at);

    const res = await device(`/read?id=${book.id}&size=18&at=${chapters[0].at}&page=1`);
    assert.equal(res.headers.get('content-type'), 'application/x-device-voice-frames');
    const frames = await framesOf(res);
    assert.equal(frames[frames.length - 1].type, 'D');
    const following = await (await device(`/page?id=${book.id}&size=18&at=${(await page(`&at=${chapters[0].at}`))[1]}`)).arrayBuffer();
    assert.deepEqual(frames[0], { type: 'I', payload: Buffer.from(following) }, 'the next page comes along');
    assert.ok(frames.slice(1, -1).every(frame => frame.type === 'A') && frames.length > 2);
    assert.match(spoken[0], /^第一章 远方来信/);
    assert.equal((await web('GET', `/books/${book.id}`)).at, chapters[0].at);
    assert.equal((await web('DELETE', `/books/${book.id}`)).ok, true);
    assert.equal((await device(`/page?id=${book.id}`)).status, 404);
});

test('songs over HTTP: tags, lyrics, order, resuming in the middle', { skip: noFfmpeg }, async () => {
    const { device, web } = await serve();
    const make = (name, seconds, title) => {
        const file = path.join(temp, name);
        execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, ...(title ? ['-metadata', `title=${title}`, '-metadata', 'artist=某人'] : []), file]);
        return fs.readFileSync(file);
    };
    const one = await web('POST', '/songs?name=one.mp3', make('one.mp3', 3, '山歌'));
    const two = await web('POST', '/songs?name=two.wav', make('two.wav', 2));
    assert.deepEqual([one.title, one.artist, two.title, two.file], ['山歌', '某人', 'two', 'two']);
    assert.equal((await web('POST', '/songs?name=bad.mp3', Buffer.from('nothing'))).status, 422);
    assert.ok(!fs.readdirSync(path.join(process.env.TOOLS_DATA_DIR, 'device-music')).some(name => name.endsWith('.tmp')), 'no leftovers');
    assert.equal((await web('POST', `/songs/${one.id}/lyrics`, { text: '没有时间' })).status, 422);
    assert.equal((await web('POST', `/songs/${one.id}/lyrics`, { text: '[00:01.00]第一句\n[00:02.00]第二句' })).lyrics, 2);
    assert.equal(await (await device('/songs')).text(), `M\t${one.id}\t3\t某人\t山歌\nM\t${two.id}\t2\t\ttwo\n`);
    assert.equal(await (await device('/songs', 'bob')).text(), '\n');

    const play = async query => {
        const frames = await framesOf(await device(`/play?${query}`));
        const info = frames.find(frame => frame.type === 'I').payload.toString();
        return { info, seconds: adpcm.decode(adpcm.createState(), Buffer.concat(frames.filter(frame => frame.type === 'A').map(frame => frame.payload))).length / 2 / music.RATE };
    };
    const full = await play(`id=${one.id}`);
    assert.match(full.info, new RegExp(`^S\t${one.id}\t\\d+\t某人\t山歌\nL\t1000\t第一句\nL\t2000\t第二句\n$`));
    assert.ok(Math.abs(full.seconds - 3) < 0.15, String(full.seconds));
    assert.ok(Math.abs((await play(`id=${one.id}&ms=2000`)).seconds - 1) < 0.15);
    assert.match((await play(`id=${one.id}&by=1`)).info, new RegExp(two.id));
    assert.match((await play(`id=${one.id}&by=-1`)).info, new RegExp(two.id));
    assert.match((await play(`id=${two.id}&by=1&shuffle=1`)).info, new RegExp(one.id), 'shuffle still visits the other one');
    assert.equal((await device(`/play?id=${one.id}`, 'bob')).status, 404);
});

test('playing tames heavy bass and never clips, but leaves the rest alone', { skip: !music.ffmpegPath() }, async () => {
    // 前一秒 220 Hz 接近满幅，后一秒 1500 Hz 中等音量
    const rate = 48000, pcm = Buffer.alloc(rate * 2 * 4);
    for (let i = 0; i < rate * 2; i++) {
        const value = Math.round((i < rate ? 32767 * Math.sin(2 * Math.PI * 220 * i / rate) : 8000 * Math.sin(2 * Math.PI * 1500 * i / rate)));
        pcm.writeInt16LE(value, i * 4);
        pcm.writeInt16LE(value, i * 4 + 2);
    }
    const head = Buffer.alloc(44);
    head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22);
    head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
    const temp = await music.tempFile();
    require('node:fs').writeFileSync(temp, Buffer.concat([head, pcm]));
    const song = await music.add({ username: 'bass', name: 'bass.wav', temp });
    const parts = [];
    await music.stream({ song, onPcm: async chunk => { parts.push(chunk); } });
    const out = Buffer.concat(parts), level = (from, to) => {
        let sum = 0, peak = 0;
        for (let i = Math.round(from * music.RATE); i < to * music.RATE; i++) { const v = out.readInt16LE(i * 2); sum += v * v; peak = Math.max(peak, Math.abs(v)); }
        return { rms: Math.sqrt(sum / ((to - from) * music.RATE)), peak };
    };
    assert.ok(level(0, 1.9).peak < 30000, String(level(0, 1.9).peak));
    assert.ok(level(0.3, 0.9).rms < 23170 / 3, `bass ${level(0.3, 0.9).rms}`);
    assert.ok(Math.abs(level(1.3, 1.9).rms / (8000 / Math.SQRT2) - 1) < 0.1, `middle ${level(1.3, 1.9).rms}`);
    // 量过的记下来；低音不重的歌一点不动
    const saved = await music.load('bass', song.id);
    assert.ok(saved.bass > music.HEAVY_BASS, String(saved.bass));
    const light = [];
    await music.stream({ song: { ...saved, bass: -30 }, onPcm: async chunk => { light.push(chunk); } });
    const untouched = Buffer.concat(light);
    let sum = 0;
    for (let i = music.RATE * 0.3; i < music.RATE * 0.9; i++) sum += untouched.readInt16LE(i * 2) ** 2;
    assert.ok(Math.sqrt(sum / (music.RATE * 0.6)) > 18000, 'light songs keep their bass');
});

test('previewing a book on the web pages through all of it without moving the saved place', async () => {
    const { web } = await serve();
    const { id } = await web('POST', `/books?name=${encodeURIComponent('试看.txt')}`, Buffer.from(novel()));
    const whole = await text({ id }), parts = [];
    for (let at = 0; at !== null;) { const page = await web('GET', `/books/${id}/text?at=${at}`); assert.equal(page.at, at); parts.push(page.text); at = page.next; }
    assert.ok(parts.length > 2);
    assert.equal(parts.join(''), whole);
    let page = await web('GET', `/books/${id}/text?at=${whole.length - 1}`), turns = 0;
    while (!page.first && turns++ < 50) { const before = page.at; page = await web('GET', `/books/${id}/text?at=${before}&back=1`); assert.ok(page.at < before && page.at + page.text.length === before); }
    assert.equal(page.at, 0);
    assert.equal((await web('GET', `/books/${id}`)).at, 0);
    assert.equal((await web('GET', `/books/${id}/text`, undefined, 'bob')).status, 404);
});

test('previewing a song on the web: seekable original, conversion for other formats, only one\'s own', { skip: noFfmpeg }, async () => {
    const app = express();
    app.use((req, _res, next) => { req.user = { username: req.headers['x-user'] }; next(); }, createLibraryRouter());
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    servers.push(server);
    const get = (url, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}${url}`, { headers: { 'x-user': 'ann', ...headers } });
    const add = async (name, args) => { const temp = await music.tempFile(); require('node:child_process').execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=d=1', ...args, '-y', temp]); return (await music.add({ username: 'ann', name, temp })).id; };
    const wav = await add('a.wav', ['-f', 'wav']), aiff = await add('b.aiff', ['-f', 'aiff']);
    const part = await get(`/songs/${wav}/audio`, { Range: 'bytes=0-3' });
    assert.deepEqual([part.status, part.headers.get('content-type'), await part.text()], [206, 'audio/wav', 'RIFF']);
    for (const url of [`/songs/${aiff}/audio`, `/songs/${wav}/audio?convert=1`]) {
        const res = await get(url);
        assert.equal(res.headers.get('content-type'), 'audio/mpeg');
        assert.ok((await res.arrayBuffer()).byteLength > 5000);
    }
    assert.equal((await get(`/songs/${wav}/audio`, { 'x-user': 'bob' })).status, 404);
    assert.equal((await get(`/songs/${wav}`, { 'x-user': 'bob' })).status, 404);
});
