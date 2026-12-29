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
const { runWithTenant } = require('../models/tenant-context');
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

/** 挂在登录鉴权之前：/api/device/library */
function createDeviceRouter({ keys = require('../models/device-keys-repository'), books = require('../models/device-books'), music = require('../models/device-music'), fonts = require('../models/book-font'), streamTts = fishStreamPcm, audio = require('../models/device-book-audio').createBookAudio() } = {}) {
    const router = express.Router();
    const { SPEEDS } = require('../models/device-book-audio');
    const route = work => async (req, res) => {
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
        const page = await books.page(book, styleOf(req.query), at);
        const now = page.next < 0 ? page.start : whole(req.query.now);   // 最后一页之后没有下一次预取，现在就记下
        if (now !== undefined) await books.setPosition(username, book.id, now);
        res.type('application/octet-stream').send(pageBody(page));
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
function createLibraryRouter({ books = require('../models/device-books'), music = require('../models/device-music') } = {}) {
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
    // 跳到某一章：{ at }
    router.post('/books/:id', answer(async (req, username) => {
        await books.setPosition(username, req.params.id, req.body?.at);
        const book = await books.load(username, req.params.id);
        if (!book) throw Object.assign(new Error('没有这本书'), { statusCode: 404, code: 'BOOK_UNKNOWN' });
        return bookView(book);
    }));
    router.delete('/books/:id', answer(async (req, username) => { await books.remove(username, req.params.id); return { ok: true }; }));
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
    return router;
}

module.exports = { createDeviceRouter, createLibraryRouter };
