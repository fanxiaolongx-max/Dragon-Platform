'use strict';
// 设备上听的歌：网页上传音乐和 .lrc 歌词，存在本机数据目录 device-music/ 下，只有本人能听。
// 设备没有地方存歌：播放时由 ffmpeg 转成 24 kHz 单声道，边转边传，声音的节奏由设备决定（docs/device-voice.md）。
const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const { getDataDir } = require('./tenant-context');

const RATE = 24000;
const MAX_BYTES = 200 * 1024 * 1024;
const MAX_SONGS = 1000;
const FORMATS = ['.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.opus', '.wma', '.aiff', '.ape'];
const MAX_LYRICS = 300;            // 设备一次全放进内存
const MAX_LYRIC_BYTES = 6000;
const INPUT = ['-nostdin', '-hide_banner', '-protocol_whitelist', 'file,pipe'];

const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const validId = id => /^[0-9a-f]{16}$/.test(String(id || ''));
const directory = () => path.join(getDataDir(), 'device-music');
const file = (id, ext) => path.join(directory(), `${id}.${ext}`);
const ffmpegPath = () => require('./local-speech').capability().ffmpeg;
const nameOf = name => path.basename(String(name || ''), path.extname(String(name || ''))).replace(/\s+/g, ' ').trim();

/** ffmpeg 自己打印的文件信息：时长和标签（不要求另装 ffprobe）。 */
function parseInfo(output) {
    const [, h, m, s] = /Duration: (\d+):(\d+):([\d.]+)/.exec(output) || [];
    const tags = {};
    let last = '';
    for (const line of output.slice(0, output.search(/^\s*Stream #/m) >>> 0).split('\n')) {
        const found = /^\s{4,}([\w-]+)\s*: ?(.*)$/.exec(line);
        if (found) { last = found[1].toLowerCase(); tags[last] ??= found[2]; } else if (last && /^\s*: /.test(line)) tags[last] += `\n${line.replace(/^\s*: /, '')}`;
    }
    const lyrics = Object.keys(tags).find(key => /^(?:unsynced)?lyrics/.test(key));
    return { audio: /Stream #.*Audio:/.test(output), ms: h ? Math.round((h * 3600 + m * 60 + Number(s)) * 1000) : 0, title: tags.title || '', artist: tags.artist || tags.album_artist || '', lyrics: lyrics ? tags[lyrics] : '' };
}
const probe = (ffmpeg, target) => new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, [...INPUT, '-i', target], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let output = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
    child.stderr.on('data', data => { if (output.length < 300000) output += data; });
    child.on('error', reject);
    child.on('close', () => { clearTimeout(timer); resolve(parseInfo(output)); });
});

/** LRC → [{ ms, text }]，按时间排好。没有时间的歌词跟不上播放，返回空。 */
function parseLyrics(raw) {
    const source = String(raw || '');
    const offset = Number(/\[offset:\s*([+-]?\d+)\s*\]/i.exec(source)?.[1] || 0);
    const lines = [];
    for (const line of source.split(/\r?\n/)) {
        const text = line.replace(/\[[^\]]*\]|<\d+:[\d.]+>/g, '').replace(/[\t\u0000-\u001f]/g, ' ').trim();
        for (const [, m, s, part] of line.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)) {
            lines.push({ ms: Math.max(0, (Number(m) * 60 + Number(s)) * 1000 + Number((part || '0').padEnd(3, '0')) - offset), text });
        }
    }
    return lines.sort((a, b) => a.ms - b.ms);
}

async function load(username, id) {
    if (!validId(id)) return null;
    try {
        const song = JSON.parse(await fsp.readFile(file(id, 'json'), 'utf8'));
        return song.owner === username ? song : null;
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}
async function save(song) {
    const temp = file(song.id, `${crypto.randomBytes(4).toString('hex')}.tmp`);
    await fsp.writeFile(temp, JSON.stringify(song), { mode: 0o600 });
    await fsp.rename(temp, file(song.id, 'json'));
}
/** 本人的歌，先加的在前。 */
async function list(username) {
    const names = await fsp.readdir(directory()).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    const songs = await Promise.all(names.filter(name => /^[0-9a-f]{16}\.json$/.test(name)).map(name => load(username, name.slice(0, 16)).catch(() => null)));
    return songs.filter(Boolean).sort((a, b) => a.addedAt - b.addedAt || (a.id < b.id ? -1 : 1));
}

/** 上传先落到临时文件，读得出声音才留下。 */
const tempFile = async () => {
    await fsp.mkdir(directory(), { recursive: true, mode: 0o700 });
    return path.join(directory(), `upload-${crypto.randomBytes(8).toString('hex')}.tmp`);
};
async function add({ username, name, temp }, ffmpeg = ffmpegPath()) {
    const ext = path.extname(String(name || '')).toLowerCase();
    if (!FORMATS.includes(ext)) throw failure(415, 'MUSIC_FORMAT', '不支持这种文件，请用 MP3、M4A、FLAC、WAV、OGG 等');
    if (!ffmpeg) throw failure(503, 'MUSIC_NO_FFMPEG', '电脑上没有装 ffmpeg，放不了音乐');
    if ((await list(username)).length >= MAX_SONGS) throw failure(409, 'MUSIC_FULL', `最多放 ${MAX_SONGS} 首，请先删掉一些`);
    const info = await probe(ffmpeg, temp);
    if (!info.audio || !info.ms) throw failure(422, 'MUSIC_BROKEN', '这个文件里没有能播放的声音');
    const clean = text => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const song = { id: crypto.randomBytes(8).toString('hex'), owner: username, file: nameOf(name).slice(0, 200), title: clean(info.title) || clean(nameOf(name)) || '没有名字的歌', artist: clean(info.artist), ms: info.ms, lyrics: parseLyrics(info.lyrics), addedAt: Date.now() };
    await fsp.rename(temp, file(song.id, 'audio'));
    await save(song);
    return song;
}
async function setLyrics(username, id, raw) {
    const song = await load(username, id);
    if (!song) throw failure(404, 'MUSIC_UNKNOWN', '没有这首歌');
    const lyrics = parseLyrics(raw);
    if (!lyrics.length) throw failure(422, 'MUSIC_LYRICS', '歌词里没有时间，跟不上播放。请用 .lrc 歌词');
    await save({ ...song, lyrics });
    return { ...song, lyrics };
}
async function remove(username, id) {
    if (!await load(username, id)) throw failure(404, 'MUSIC_UNKNOWN', '没有这首歌');
    await fsp.rm(file(id, 'json'), { force: true });
    await fsp.rm(file(id, 'audio'), { force: true });
}

/** 从 id 往后（by 1）或往前（-1）几首。shuffle 每台设备每天一个固定的乱序，这样也能往回听。 */
async function step({ username, id, by = 0, shuffle = false, seed = '' }) {
    let songs = await list(username);
    if (!songs.length) return null;
    if (shuffle) {
        const rank = song => crypto.createHash('sha256').update(`${seed} ${song.id}`).digest('hex');
        songs = songs.map(song => [rank(song), song]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(item => item[1]);
    }
    const at = songs.findIndex(song => song.id === id);
    if (at < 0) return songs[0];
    return songs[((at + by) % songs.length + songs.length) % songs.length];
}

/** 给设备的歌词：太多时截掉后面的。 */
function lyricLines(song) {
    let bytes = 0;
    return (song.lyrics || []).slice(0, MAX_LYRICS).map(line => `L\t${line.ms}\t${line.text.slice(0, 60)}\n`).filter(line => (bytes += Buffer.byteLength(line)) <= MAX_LYRIC_BYTES);
}

/** 从 ms 开始转成 PCM（24 kHz 单声道 16 位），一块块交给 onPcm；它返回 Promise 时等它。小喇叭放不出的低音去掉，免得破音。 */
async function stream({ song, ms = 0, signal, onPcm }, ffmpeg = ffmpegPath()) {
    if (!ffmpeg) throw failure(503, 'MUSIC_NO_FFMPEG', '电脑上没有装 ffmpeg，放不了音乐');
    const child = spawn(ffmpeg, [...INPUT, '-loglevel', 'error', '-ss', String(ms / 1000), '-i', file(song.id, 'audio'), '-vn', '-ac', '1', '-ar', String(RATE), '-af', 'highpass=f=150', '-f', 's16le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const stop = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    let problem = '', bytes = 0;
    child.stderr.on('data', data => { if (problem.length < 500) problem += data; });
    const closed = new Promise(resolve => { child.on('error', error => { problem ||= error.message; resolve(-1); }); child.on('close', resolve); });
    try {
        for await (const chunk of child.stdout) {
            bytes += chunk.length;
            await onPcm(chunk);
            if (signal?.aborted) break;
        }
    } finally {
        if (child.exitCode === null && signal?.aborted) stop();
        signal?.removeEventListener('abort', stop);
    }
    const code = await closed;
    if (code !== 0 && !signal?.aborted) throw new Error(`ffmpeg ${code}: ${problem.trim().slice(0, 200)}`);
    return bytes;
}

const exists = id => fs.existsSync(file(id, 'audio'));
module.exports = { MAX_BYTES, FORMATS, RATE, add, exists, ffmpegPath, list, load, lyricLines, nameOf, parseInfo, parseLyrics, remove, setLyrics, step, stream, tempFile };
