'use strict';
// 网页上看电视：把电视台原来的直播直接给浏览器，不重新压缩，所以比卡片清楚得多。
// 能直接连的由浏览器自己连（frontend/js/home/tv-window.js）；电视台不许跨站、或者网页是 https 而直播是 http 的，从这里转一道：
// 播放列表里的地址都换成带签名的本站地址，只有这里给出的地址才转，签名跟着账号走。
// FLV 之类不是 HLS 的，用 ffmpeg 原样换个包装（不转码）切成几段。
const crypto = require('crypto');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const LIST_MAX = 1024 * 1024;
const OPEN_MS = 15 * 1000;
const HOPS = 4;
const IDLE_MS = 30 * 1000;           // 换包装的没人看了这么久就停
const PACKED_MAX = 4;
const secret = crypto.randomBytes(32);
const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

const sign = (user, url) => crypto.createHmac('sha256', secret).update(`${user}\n${url}`).digest('base64url').slice(0, 32);
const linkOf = (user, url) => `/api/device-tv/media?u=${Buffer.from(url).toString('base64url')}&s=${sign(user, url)}`;
function urlOf(user, { u, s }) {
    const url = Buffer.from(String(u || ''), 'base64url').toString(), want = Buffer.from(sign(user, url)), got = Buffer.from(String(s || ''));
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw failure(403, 'TV_LINK_BAD', '地址已经失效');
    return url;
}
/** 播放列表里的每个地址（单独一行的，和 URI="…" 里的）都换成本站的。 */
function rewrite(text, base, user) {
    const local = href => { try { const url = new URL(href, base); return /^https?:$/.test(url.protocol) ? linkOf(user, url.href) : href; } catch (_) { return href; } };
    return text.split(/\r?\n/).map(line => (line.startsWith('#') ? line.replace(/\bURI="([^"]+)"/g, (_all, href) => `URI="${local(href)}"`) : line.trim() ? local(line.trim()) : line)).join('\n');
}

/** 连电视台。每跳一次都重新查是不是内网。 */
async function connect(from, { check, fetcher, range, signal }) {
    let url = from;
    for (let hop = 0; hop <= HOPS; hop++) {
        try { await check(new URL(url)); } catch (_) { throw failure(502, 'TV_BLOCKED', '找不到这个地址'); }
        const response = await fetcher(url, { redirect: 'manual', signal, headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*', ...(range ? { Range: range } : {}) } });
        const next = response.status >= 300 && response.status < 400 && response.headers.get('location');
        if (!next) return { response, url };
        await response.body?.cancel().catch(() => {});
        url = new URL(next, url).href;
        if (!/^https?:/.test(url)) break;
    }
    throw failure(502, 'TV_REDIRECTS', '电视台的地址跳转太多次');
}

function createTvWeb({ check = url => require('./device-tv-channels').publicOnly(url), fetcher = fetch, ffmpeg = () => require('./device-music').ffmpegPath() } = {}) {
    const packed = new Map();        // 编号 → { dir, child, used, closed }

    async function drop(key) {
        const item = packed.get(key);
        if (!item) return;
        packed.delete(key);
        item.child.kill('SIGKILL');
        await item.closed;
        await fsp.rm(item.dir, { recursive: true, force: true }).catch(() => {});
    }
    const sweep = setInterval(() => { for (const [key, item] of packed) if (Date.now() - item.used > IDLE_MS) drop(key); }, 5000);
    sweep.unref?.();
    process.on('exit', () => { for (const item of packed.values()) { item.child.kill('SIGKILL'); try { require('fs').rmSync(item.dir, { recursive: true, force: true }); } catch (_) { /* 系统会清 */ } } });

    async function pack(url) {
        const key = crypto.createHmac('sha256', secret).update(url).digest('hex').slice(0, 24);
        let item = packed.get(key);
        if (!item || item.dead) {
            await drop(key);
            while (packed.size >= PACKED_MAX) await drop([...packed].sort((a, b) => a[1].used - b[1].used)[0][0]);
            const bin = ffmpeg();
            if (!bin) throw failure(503, 'TV_NO_FFMPEG', '电脑上没有装 ffmpeg，放不了这个台');
            const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dragon-tv-'));
            const child = spawn(bin, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'http,https,tcp,tls,crypto,hls', '-rw_timeout', '15000000', '-i', url,
                '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-f', 'hls', '-hls_time', '2', '-hls_list_size', '6', '-hls_flags', 'delete_segments+temp_file', '-hls_segment_filename', path.join(dir, '%d.ts'), path.join(dir, 'live.m3u8')], { stdio: 'ignore', windowsHide: true });
            item = { dir, child, used: Date.now(), dead: false };
            item.closed = new Promise(resolve => { const done = () => { item.dead = true; resolve(); }; child.on('close', done); child.on('error', done); });
            packed.set(key, item);
        }
        for (const until = Date.now() + OPEN_MS; Date.now() < until && !item.dead;) {
            item.used = Date.now();
            const text = await fsp.readFile(path.join(item.dir, 'live.m3u8'), 'utf8').catch(() => '');
            if (/\.ts/.test(text)) return text.replace(/^(\d+)\.ts$/gm, `/api/device-tv/part/${key}/$1`);
            await new Promise(resolve => setTimeout(resolve, 200));
        }
        await drop(key);
        throw failure(502, 'TV_NO_SIGNAL', '电视台现在没有信号');
    }
    /** 换包装切出来的一段，在哪个文件。 */
    function part(key, name) {
        const item = packed.get(key);
        if (!item || !/^\d{1,9}$/.test(name)) throw failure(404, 'TV_PART_GONE', '这一段已经过去了');
        item.used = Date.now();
        return path.join(item.dir, `${name}.ts`);
    }

    /** 把电视台的一个地址转给浏览器。whole = 这是频道本身的地址，不是 HLS 时换包装。 */
    async function relay(url, { user, res, range, whole = false }) {
        const stop = new AbortController();
        const timer = setTimeout(() => stop.abort(), OPEN_MS);
        res.on('close', () => stop.abort());
        const list = text => res.status(200).type('application/vnd.apple.mpegurl').send(text);
        if (whole && /\.flv(?:$|\?)/i.test(url)) { clearTimeout(timer); return list(await pack(url)); }
        try {
            const { response, url: at } = await connect(url, { check, fetcher, range, signal: stop.signal });
            const type = response.headers.get('content-type') || '';
            if (!response.ok) { await response.body?.cancel().catch(() => {}); throw failure(response.status === 404 ? 404 : 502, 'TV_UPSTREAM', `电视台回了 ${response.status}`); }
            if (/mpegurl/i.test(type) || /\.m3u8$/i.test(new URL(at).pathname)) {
                let text = '';
                const decoder = new TextDecoder();
                for await (const chunk of response.body) { text += decoder.decode(chunk, { stream: true }); if (text.length > LIST_MAX) throw failure(502, 'TV_LIST_LONG', '电视台给的列表太长'); }
                if (text.trimStart().startsWith('#EXTM3U')) return list(rewrite(text, at, user));
                throw failure(502, 'TV_LIST_BAD', '电视台给的不是直播');
            }
            if (whole) { await response.body?.cancel().catch(() => {}); clearTimeout(timer); return list(await pack(at)); }
            clearTimeout(timer);
            res.status(response.status);
            // 只当数据给：外面来的内容不能在本站当网页打开
            res.setHeader('Content-Type', /^(?:video|audio)\//i.test(type) ? type : 'application/octet-stream');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            for (const name of ['content-range', 'accept-ranges']) if (response.headers.get(name)) res.setHeader(name, response.headers.get(name));
            if (!response.headers.get('content-encoding') && response.headers.get('content-length')) res.setHeader('Content-Length', response.headers.get('content-length'));
            await pipeline(Readable.fromWeb(response.body), res);
        } catch (error) {
            if (res.destroyed || res.headersSent) { res.destroy(); return; }
            throw error.statusCode ? error : failure(504, 'TV_NO_ANSWER', '电视台没有回应');
        } finally { clearTimeout(timer); }
    }
    const close = () => { clearInterval(sweep); return Promise.all([...packed.keys()].map(drop)); };
    return { relay, part, close };
}

module.exports = { createTvWeb, rewrite, linkOf, urlOf };
