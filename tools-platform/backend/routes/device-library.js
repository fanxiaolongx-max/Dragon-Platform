'use strict';
// 设备上看的书、听的歌：设备读取（钥匙鉴权）和网页管理（登录鉴权）。
// 内容见 models/device-books.js、device-book-audio.js、device-music.js，协议见 docs/device-voice.md。
const express = require('express');
const fs = require('fs');
const fsp = require('fs/promises');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const adpcm = require('../models/device-adpcm');
const { createMusicEncoder } = require('../models/device-adpcm-music');
const voice = require('../models/device-voice');
const { runWithTenant, DEFAULT_TENANT_ID } = require('../models/tenant-context');
const { claimDevice, fishStreamPcm, readPcmBody } = require('./device');

const LIST_MAX = 60;               // 设备一次全放进内存
const line = (value, max = 40) => [...String(value || '').replace(/[\t\r\n]+/g, ' ')].slice(0, max).join('');
const whole = value => /^\d{1,9}$/.test(value || '') ? Number(value) : undefined;
const styleOf = query => ({ font: query.font, size: query.size, gap: query.gap });

/** 一帧帧地写，网络慢时等设备收走再继续；声音按 4 KB 一帧。 */
function frameWriter(res, signal) {
    const state = adpcm.createState();
    let odd = Buffer.alloc(0);
    const write = async (type, payload) => {
        if (signal.aborted || res.destroyed || res.writableEnded || res.write(voice.frame(type, payload))) return;
        await new Promise(resolve => {
            const done = () => { res.off('drain', done); signal.removeEventListener('abort', done); resolve(); };
            res.once('drain', done);
            signal.addEventListener('abort', done, { once: true });
        });
    };
    // ADPCM 一字节装两个采样：凑不够的留到下一次，不能中途补静音
    const audio = async (data, last = false) => {
        const pcm = odd.length ? Buffer.concat([odd, data]) : data;
        const use = last ? pcm.length & ~1 : pcm.length & ~3;
        odd = Buffer.from(pcm.subarray(use));
        for (let at = 0; at < use; at += voice.AUDIO_FRAME_BYTES * 2) await write('A', adpcm.encode(state, pcm.subarray(at, Math.min(use, at + voice.AUDIO_FRAME_BYTES * 2))));
    };
    // 音乐换一种更细的编码，设备照常解码；每次编不超过约 0.17 秒，不让别的请求久等
    const encodeMusic = createMusicEncoder();
    const musicAudio = async (pcm, last = false) => {
        for (let at = 0; at < pcm.length || last; at += voice.AUDIO_FRAME_BYTES * 2) {
            const end = at + voice.AUDIO_FRAME_BYTES * 2 >= pcm.length;
            const data = encodeMusic(pcm.subarray(at, at + voice.AUDIO_FRAME_BYTES * 2), last && end);
            if (data.length) await write('A', data);
            if (end) break;
        }
    };
    return { write, audio, musicAudio };
}

/** 用设备钥匙鉴权，并切到钥匙所属账号的团队；设备走开时 controller 中止。 */
const deviceRoute = keys => work => async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    req.resume();
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
        const header = String(req.headers.authorization || '');
        const identity = await keys.authenticate(header.startsWith('Bearer ') ? header.slice(7).trim() : '');
        if (!identity) return res.status(401).json({ code: 'DEVICE_AUTH_REQUIRED', error: '设备钥匙无效或已作废' });
        await runWithTenant(identity.user.tenantId, () => work({ req, res, controller, username: identity.user.username, ...identity }));
    } catch (error) {
        if (!error.statusCode) console.error('[device] library failed:', error.message);
        if (!res.headersSent) res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_LIBRARY_ERROR', error: error.statusCode ? error.message : '读取失败' });
    } finally {
        if (!res.writableEnded && res.headersSent) res.end();
    }
};
/** 出声音的一轮：和对话共用“一台设备同时只有一轮”。 */
const playing = async ({ res, device, controller }, work) => {
    const release = await claimDevice(device.id, controller);
    if (!release) return res.status(429).json({ code: 'DEVICE_BUSY', error: '上一轮还没结束' });
    try {
        res.status(200).type('application/x-device-voice-frames');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();
        const out = frameWriter(res, controller.signal);
        await work(out);
        await out.audio(Buffer.alloc(0), true);
        await out.write('D', JSON.stringify({ ok: true }));
    } finally { release(); }
};

/** 挂在登录鉴权之前：/api/device/library */
function createDeviceRouter({ keys = require('../models/device-keys-repository'), books = require('../models/device-books'), music = require('../models/device-music'), fonts = require('../models/book-font'), streamTts = fishStreamPcm, audio = require('../models/device-book-audio').createBookAudio() } = {}) {
    const router = express.Router();
    const { SPEEDS } = require('../models/device-book-audio');
    const route = deviceRoute(keys);

    // 字体每行“F、编号、名字”，书每行“B、编号、看到百分之几、书名”，最近看的在前。
    router.get('/books', route(async ({ res, username }) => {
        const items = (await books.list(username)).slice(0, LIST_MAX);
        res.type('text/plain').send(fonts.available().map(font => `F\t${font.id}\t${font.name}\n`).join('')
            + items.map(book => `B\t${book.id}\t${Math.floor(book.at * 100 / book.chars)}\t${line(book.title, 24)}\n`).join('') || '\n');
    }));
    const bookOf = async (username, id) => {
        const book = await books.load(username, id);
        if (!book) throw Object.assign(new Error('没有这本书'), { statusCode: 404, code: 'BOOK_UNKNOWN' });
        return book;
    };
    // 一页：第一行“本页、下一页、上一页的位置，第几页、共几页”，后面是 PackBits 压缩的 240×320 四级灰度图。
    // 不带 at 从上次看到的地方开始；jump=1/-1 去下一章/上一章；now= 设备正显示的位置，存成进度（预取下一页时顺便带上）。
    router.get('/page', route(async ({ req, res, username }) => {
        const book = await bookOf(username, req.query.id);
        let at = whole(req.query.at) ?? book.at;
        const jump = Number(req.query.jump) || 0;
        if (jump && book.chapters.length) {
            const index = books.chapterAt(book, at) + (jump > 0 ? 1 : -1);
            at = index < 0 ? 0 : book.chapters[Math.min(index, book.chapters.length - 1)].at;
        } else if (jump) {
            at = Math.max(0, Math.min(book.chars - 1, at + Math.sign(jump) * Math.ceil(book.chars / 10)));   // 没有目录：一次走十分之一
        }
        const sharp = req.query.sharp;          // 网页版卡片要清楚的：1 = 接在后面，only = 只要它
        const page = await books.page(book, styleOf(req.query), at, Boolean(sharp));
        if (sharp === 'only') return res.type('image/png').send(page.clear);
        const now = page.next < 0 ? page.start : whole(req.query.now);   // 最后一页之后没有下一次预取，现在就记下
        if (now !== undefined) await books.setPosition(username, book.id, now);
        const body = pageBody(page);
        if (sharp) res.set({ 'X-Page-Length': String(body.length), 'Access-Control-Expose-Headers': 'X-Page-Length' });
        res.type('application/octet-stream').send(sharp ? Buffer.concat([body, page.clear]) : body);
    }));
    const pageBody = page => Buffer.concat([Buffer.from(`${page.start}\t${page.next}\t${page.prev}\t${page.page}\t${page.pages}\n`), books.compress(page.image)]);
    // 念一页。page=1 时先附带下一页的图（I 帧，格式同 /page），念完马上能翻。cont=1 表示上一页刚念完：跨页的那句已经念过了。下一页同时先合成好。
    router.get('/read', route(async context => {
        const { req, device, user, controller, username } = context;
        const book = await bookOf(username, req.query.id);
        const at = whole(req.query.at) ?? book.at;
        const speed = SPEEDS.includes(Number(req.query.speed)) ? Number(req.query.speed) : 1;
        const look = styleOf(req.query);
        const text = await books.speech(book, look, at, req.query.cont === '1');
        const synth = ({ text: part, signal, onPcm }) => runWithTenant(user.tenantId, () => streamTts({ text: part, user, signal, onPcm, voiceId: device.voiceId }));
        await books.setPosition(username, book.id, at);
        const { next } = await books.page(book, look, at);
        await playing(context, async out => {
            if (next >= 0 && req.query.page === '1') await out.write('I', pageBody(await books.page(book, look, next)));
            if (/[\p{L}\p{N}]/u.test(text)) await audio.speak({ text, voiceId: device.voiceId, speed, synth, signal: controller.signal, onPcm: out.audio });
            if (controller.signal.aborted) return;
            const coming = next >= 0 ? await books.speech(book, look, next, true) : '';
            if (/[\p{L}\p{N}]/u.test(coming)) audio.prepare({ text: coming, voiceId: device.voiceId, synth }).catch(() => {});
        });
    }));
    // 歌：每行“M、编号、秒数、歌手、歌名”
    router.get('/songs', route(async ({ res, username }) => {
        res.type('text/plain').send((await music.list(username)).slice(0, LIST_MAX).map(song => `M\t${song.id}\t${Math.round(song.ms / 1000)}\t${line(song.artist, 12)}\t${line(song.title, 24)}\n`).join('') || '\n');
    }));
    // 放一首。by=1/-1 是 id 的下一首/上一首（连按几下就是几），shuffle=1 按随机顺序，ms= 从哪里接着放。
    // 先是一帧 I：第一行“S、编号、毫秒、歌手、歌名”，之后每行一句歌词“L、毫秒、文字”；然后是 24 kHz 的声音。
    router.get('/play', route(async context => {
        const { req, device, controller, username } = context;
        const song = await music.step({ username, id: req.query.id, by: Math.trunc(Number(req.query.by)) || 0, shuffle: req.query.shuffle === '1', seed: `${device.id} ${new Date().toDateString()}` });
        if (!song || !music.exists(song.id)) throw Object.assign(new Error('没有这首歌'), { statusCode: 404, code: 'MUSIC_UNKNOWN' });
        if (!music.ffmpegPath()) throw Object.assign(new Error('电脑上没有装 ffmpeg，放不了音乐'), { statusCode: 503, code: 'MUSIC_NO_FFMPEG' });
        const ms = Math.min(whole(req.query.ms) || 0, Math.max(0, song.ms - 1000));
        await playing(context, async out => {
            await out.write('I', `S\t${song.id}\t${song.ms}\t${line(song.artist)}\t${line(song.title)}\n${music.lyricLines(song).join('')}`);
            await music.stream({ song, ms, signal: controller.signal, onPcm: out.musicAudio });
            await out.musicAudio(Buffer.alloc(0), true);
        });
    }));
    return router;
}

/** 挂在登录鉴权之后：/api/device-library，网页上传、删除和看进度。 */
function createLibraryRouter({ books = require('../models/device-books'), music = require('../models/device-music'), tv = require('../models/device-tv-channels'), desk = require('../models/device-desk'), firmware = require('../models/device-firmware'), keys = require('../models/device-keys-repository') } = {}) {
    const router = express.Router();
    const answer = work => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        if (!req.user?.username) return res.status(401).json({ code: 'AUTH_REQUIRED', error: '请先登录' });
        try { res.json(await work(req, req.user.username)); } catch (error) {
            if (error.code === 'DEVICE_UPLOAD_ABORTED' || res.destroyed) return;
            if (!error.statusCode) console.error('[device] library failed:', error.message);
            res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_LIBRARY_ERROR', error: error.statusCode ? error.message : '处理失败，请重试' });
        }
    };
    const bookView = book => ({ id: book.id, title: book.title, chars: book.chars, at: book.at, percent: Math.floor(book.at * 100 / book.chars), addedAt: book.addedAt, readAt: book.readAt });
    const songView = song => ({ id: song.id, title: song.title, artist: song.artist, file: song.file, ms: song.ms, lyrics: song.lyrics.length });
    router.get('/', answer(async (_req, username) => ({ books: (await books.list(username)).map(bookView), songs: (await music.list(username)).map(songView), canPlay: Boolean(music.ffmpegPath()), limits: { book: books.MAX_BYTES, song: music.MAX_BYTES } })));
    router.get('/books/:id', answer(async (req, username) => {
        const book = await books.load(username, req.params.id);
        if (!book) throw Object.assign(new Error('没有这本书'), { statusCode: 404, code: 'BOOK_UNKNOWN' });
        return { ...bookView(book), chapters: book.chapters };
    }));
    router.post('/books', answer(async (req, username) => bookView(await books.add({ username, name: String(req.query.name || ''), data: await readPcmBody(req, books.MAX_BYTES, '这本书太大了，最大 50 MB') }))));
    // 试看一屏：?at=从哪里&back=1 往前翻。只看，不改设备上的进度
    router.get('/books/:id/text', answer(async (req, username) => {
        const book = await books.load(username, req.params.id);
        if (!book) throw Object.assign(new Error('没有这本书'), { statusCode: 404, code: 'BOOK_UNKNOWN' });
        return books.excerpt(book, whole(req.query.at) ?? book.at, req.query.back === '1');
    }));
    // 跳到某一章：{ at }
    router.post('/books/:id', answer(async (req, username) => {
        await books.setPosition(username, req.params.id, req.body?.at);
        const book = await books.load(username, req.params.id);
        if (!book) throw Object.assign(new Error('没有这本书'), { statusCode: 404, code: 'BOOK_UNKNOWN' });
        return bookView(book);
    }));
    router.delete('/books/:id', answer(async (req, username) => { await books.remove(username, req.params.id); return { ok: true }; }));
    const songOf = async req => {
        const song = await music.load(req.user.username, req.params.id);
        if (!song || !music.exists(song.id)) throw Object.assign(new Error('没有这首歌'), { statusCode: 404, code: 'MUSIC_UNKNOWN' });
        return song;
    };
    router.get('/songs/:id', answer(async req => { const song = await songOf(req); return { ...songView(song), lines: song.lyrics }; }));
    // 试播：原文件直接给浏览器（能拖进度）；放不了的格式或 ?convert=1 转成 MP3
    router.get('/songs/:id/audio', async (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        try {
            if (!req.user?.username) return res.status(401).json({ code: 'AUTH_REQUIRED', error: '请先登录' });
            const { id } = await songOf(req), type = req.query.convert === '1' ? '' : await music.webType(id);
            if (type) return res.type(type).sendFile(music.audioFile(id), { dotfiles: 'allow', cacheControl: false }, error => { if (error && !res.headersSent) res.status(404).end(); });
            const child = music.asMp3(id);
            res.on('close', () => child.kill('SIGKILL'));
            child.on('error', () => res.destroy());
            child.on('close', code => { if (code !== 0) res.destroy(); });
            child.stdout.pipe(res.type('audio/mpeg'));
        } catch (error) {
            if (!error.statusCode) console.error('[device] song play failed:', error.message);
            if (!res.headersSent) res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_LIBRARY_ERROR', error: error.statusCode ? error.message : '处理失败，请重试' });
        }
    });
    router.post('/songs', answer(async (req, username) => {
        const temp = await music.tempFile();
        try {
            let size = 0;
            await pipeline(req, new Transform({ transform(chunk, _encoding, done) {
                size += chunk.length;
                done(size > music.MAX_BYTES ? Object.assign(new Error('这首歌太大了，最大 200 MB'), { statusCode: 413, code: 'MUSIC_TOO_BIG' }) : null, chunk);
            } }), fs.createWriteStream(temp, { mode: 0o600 }));
            return songView(await music.add({ username, name: String(req.query.name || ''), temp }));
        } finally { await fsp.rm(temp, { force: true }); }
    }));
    router.post('/songs/:id/lyrics', answer(async (req, username) => songView(await music.setLyrics(username, req.params.id, String(req.body?.text || '').slice(0, 200000)))));
    router.delete('/songs/:id', answer(async (req, username) => { await music.remove(username, req.params.id); return { ok: true }; }));
    // 电视频道表：各账号自己的。改动要管理员：服务器会去连填的地址（server.js 里没有放行普通用户，这里再看一次）
    const tvView = async (req, username) => {
        const { channels, often } = await tv.load(username);
        return { channels: channels.map(([id, name, url]) => ({ id, name, url, own: /^u[0-9a-f]{8}$/.test(id) })), often, missing: tv.missing(channels), max: tv.MAX, nameMax: tv.NAME_MAX, canEdit: req.user.role === 'admin' };
    };
    const tvEdit = work => answer(async (req, username) => {
        if (req.user.role !== 'admin') throw Object.assign(new Error('只有管理员能改频道'), { statusCode: 403, code: 'ADMIN_REQUIRED' });
        const done = await work(req, username);
        return done?.video ? done : { ...done, ...await tvView(req, username) };
    });
    router.get('/tv', answer(tvView));
    // 试播：{ url } 或已有的 { id }，返回 8 秒 MP4（base64）
    router.post('/tv/try', tvEdit(async (req, username) => {
        const known = req.body?.id && (await tv.load(username)).channels.find(([id]) => id === req.body.id);
        return tv.tryUrl(known ? known[2] : await tv.urlFrom(req.body?.url));
    }));
    router.post('/tv/order', tvEdit((req, username) => tv.sort(username, req.body?.ids)));
    router.post('/tv/often', tvEdit((req, username) => tv.setOften(username, req.body?.on)));
    router.post('/tv/restore', tvEdit((_req, username) => tv.restore(username)));
    router.post('/tv', tvEdit((req, username) => tv.add(username, req.body || {})));
    router.post('/tv/:id', tvEdit((req, username) => tv.rename(username, req.params.id, req.body?.name)));
    router.delete('/tv/:id', tvEdit((req, username) => tv.remove(username, req.params.id)));
    // 卡片主界面：各账号自己的顺序和藏起来的。改动和频道一样要管理员
    const deskView = async (req, username) => ({ ...await desk.load(username), canEdit: req.user.role === 'admin' });
    const deskEdit = work => answer(async (req, username) => {
        if (req.user.role !== 'admin') throw Object.assign(new Error('只有管理员能改卡片主界面'), { statusCode: 403, code: 'ADMIN_REQUIRED' });
        await work(req, username);
        return deskView(req, username);
    });
    router.get('/desk', answer(deskView));
    router.post('/desk/often', deskEdit((req, username) => desk.setOften(username, req.body?.on)));
    router.post('/desk', deskEdit((req, username) => desk.save(username, req.body)));
    router.delete('/desk', deskEdit((_req, username) => desk.reset(username)));

    // 固件版本：整个平台的设备共用一份，所以只有主空间的管理员能换
    const canPublish = req => req.user.role === 'admin' && (req.user.tenantId || DEFAULT_TENANT_ID) === DEFAULT_TENANT_ID;
    const firmwareView = async (req, username) => {
        const [live, items, got, devices] = await Promise.all([firmware.current(), firmware.history(), firmware.downloads(), keys.listKeys(username)]);
        return {
            current: live && { version: live.version, sha256: live.sha256, at: live.publishedAt }, keep: firmware.KEEP, canEdit: canPublish(req),
            items: items.map(({ version, sha256, size, publishedAt, notes }) => ({ version, sha256, size, publishedAt, notes })),
            devices: devices.filter(item => !item.revoked && got[item.id]).map(item => ({ name: item.name, ...got[item.id] }))
        };
    };
    router.get('/firmware', answer(firmwareView));
    router.post('/firmware/restore', answer(async (req, username) => {
        if (!canPublish(req)) throw Object.assign(new Error('只有管理员能换固件版本'), { statusCode: 403, code: 'ADMIN_REQUIRED' });
        const info = await firmware.restore(String(req.body?.sha256 || ''));
        console.log(`[device] firmware switched to ${info.version} by ${username}`);
        return firmwareView(req, username);
    }));
    return router;
}

module.exports = { createDeviceRouter, createLibraryRouter, deviceRoute, playing };
