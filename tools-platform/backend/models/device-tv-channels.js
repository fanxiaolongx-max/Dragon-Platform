'use strict';
// 每个账号自己的电视频道表：在网页「全局设置 › 硬件设备」里加台、试播、排序、删除，卡片下次打开电视就用新的。
// 没改过的账号直接用 device-tv.js 自带的；改过的存在数据目录 device-tv-channels.json。自带的台只存编号（和改过的名字），地址跟着程序更新。
const crypto = require('crypto');
const fsp = require('fs/promises');
const dns = require('dns/promises');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { getDataDir } = require('./tenant-context');
const { isPrivateIp } = require('./friend-links-service');

const MAX = 60;                      // 卡片一次最多收 6 KB 的表
const NAME_MAX = 12;
const TRY_S = 8;                     // 试播收这么长一段
const TRY_TIMEOUT_MS = 35 * 1000;
const TRIED_MS = 30 * 60 * 1000;     // 试过能放的，这么久内保存不用再试
const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

const builtIn = () => require('./device-tv').CHANNELS;
const fileOf = () => path.join(getDataDir(), 'device-tv-channels.json');
async function readAll(file) {
    try { return JSON.parse(await fsp.readFile(file, 'utf8')) || {}; } catch (error) {
        if (error.code === 'ENOENT') return {};
        throw error;                 // 读坏了就报错，不能当成空的再写回去
    }
}
const fresh = () => ({ often: true, list: builtIn().map(([id]) => ({ id })) });
const mineOf = (all, username) => (Object.hasOwn(all, username) ? all[username] : fresh());
/** 存着的一条 → [编号, 台名, 地址, 每秒几幅]；程序里已经去掉的自带台没有地址，跳过。 */
const resolve = ({ list }) => list.map(item => {
    const known = builtIn().find(([id]) => id === item.id);
    return known ? [known[0], item.name || known[1], known[2], known[3]] : item.url ? [item.id, item.name, item.url, item.fps] : null;
}).filter(Boolean);

async function load(username) {
    const mine = mineOf(await readAll(fileOf()), username);
    return { often: mine.often !== false, channels: resolve(mine) };
}

let work = Promise.resolve();
/** 改一次存一次，排着队写，不会互相盖掉。 */
function change(username, edit) {
    const file = fileOf();
    const task = work.then(async () => {
        const all = await readAll(file), mine = structuredClone(mineOf(all, username));
        const result = edit(mine);
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(`${file}.tmp`, JSON.stringify({ ...all, [username]: mine }), { mode: 0o600 });
        await fsp.rename(`${file}.tmp`, file);
        return result;
    });
    work = task.catch(() => {});
    return task;
}

// 卡片的字库是 GB2312 加上英文：繁体和生僻字会显示成方框。
let glyphs = null;
function unreadable(text) {
    if (!glyphs) {
        const decoder = new TextDecoder('gbk');
        glyphs = new Set();
        for (let high = 0xa1; high <= 0xf7; high++) for (let low = 0xa1; low <= 0xfe; low++) glyphs.add(decoder.decode(Uint8Array.of(high, low)));
        glyphs.delete('\ufffd');
    }
    return [...text].filter(ch => !(ch >= ' ' && ch <= '~') && !glyphs.has(ch));
}
function nameFrom(value) {
    const name = String(value || '').replace(/\s+/g, ' ').trim();
    if (!name) throw failure(400, 'TV_NAME_EMPTY', '请填台名');
    if ([...name].length > NAME_MAX) throw failure(400, 'TV_NAME_LONG', `台名最多 ${NAME_MAX} 个字`);
    const bad = unreadable(name);
    if (bad.length) throw failure(400, 'TV_NAME_GLYPH', `卡片上没有这些字：${[...new Set(bad)].join('')}，请换成常用的简体字`);
    return name;
}
/** 不让服务器去连内网。198.18/15 是代理软件给域名用的假地址，放行。 */
async function publicOnly({ hostname }) {
    const host = hostname.replace(/^\[|\]$/g, '');
    const found = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map(item => item.address);
    if (!found.length || found.some(ip => isPrivateIp(ip) && !(net.isIP(host) === 0 && /^198\.1[89]\./.test(ip)))) throw new Error('private');
}
async function urlFrom(value, check = publicOnly) {
    let url;
    try { url = new URL(String(value || '').trim()); } catch (_) { throw failure(400, 'TV_URL_BAD', '直播地址不对，要以 http:// 或 https:// 开头'); }
    if (!/^https?:$/.test(url.protocol) || url.username || url.href.length > 2000) throw failure(400, 'TV_URL_BAD', '直播地址不对，要以 http:// 或 https:// 开头');
    try { await check(url); } catch (_) { throw failure(400, 'TV_URL_BLOCKED', '找不到这个地址，或者它在内网里'); }
    return url.href;
}

function reason(output) {
    const status = /Server returned (4\d\d|5\w\w)|HTTP error (\d{3})/.exec(output);
    const code = status?.[1] || status?.[2] || '';
    if (code === '403' || code === '401') return '电视台不让这里的网络看，或者地址过期了';
    if (code === '404') return '这个地址已经没有直播了';
    if (code) return `电视台的服务器出错了（${code}）`;
    if (/matches no streams/.test(output)) return /Video:/.test(output) ? '这个直播没有声音，卡片放不了' : '这个直播没有画面';
    if (/Invalid data found/.test(output)) return '这不是直播地址，或者加了密';
    return '连不上，或者没有内容';
}
/** 卡片按 25 或 30 幅的整数分之一取画面。50、60 的减半。 */
const fpsOf = output => {
    const fps = Number(/Video:.*?([\d.]+) fps/.exec(output)?.[1]) || 25;
    const near = Math.round(fps > 40 ? fps / 2 : fps);
    return near >= 28 && near <= 31 ? 30 : 25;
};

const tried = new Map();             // 地址 → { fps, at }
let trying = 0;
/** 真的收一小段：能放就返回一段 MP4 给网页看。input 只在测试里换。 */
async function tryUrl(url, { input, ffmpeg = require('./device-music').ffmpegPath(), timeoutMs = TRY_TIMEOUT_MS } = {}) {
    if (!ffmpeg) throw failure(503, 'MUSIC_NO_FFMPEG', '电脑上没有装 ffmpeg，放不了电视');
    if (trying >= 2) throw failure(429, 'TV_TRY_BUSY', '还有别的台在试播，请稍等');
    trying++;
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'device-tv-try-')).catch(error => { trying--; throw error; });
    try {
        const file = path.join(dir, 'try.mp4');
        const child = spawn(ffmpeg, ['-hide_banner', '-nostdin', ...(input || ['-protocol_whitelist', 'http,https,tcp,tls,crypto,hls', '-rw_timeout', '15000000', '-i', url]),
            '-t', String(TRY_S), '-map', '0:v:0', '-map', input ? '1:a:0' : '0:a:0', '-vf', "scale='min(640,iw)':-2", '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-ac', '2', '-b:a', '96k', '-movflags', '+faststart', file], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
        let output = '', opened = 0, late = false;
        const began = Date.now();
        child.stderr.on('data', data => { if (output.length < 200000) output += data; if (!opened && output.includes('Output #0')) opened = Date.now(); });
        const timer = setTimeout(() => { late = true; child.kill('SIGKILL'); }, timeoutMs);
        const code = await new Promise(done => { child.on('error', () => done(-1)); child.on('close', done); });
        clearTimeout(timer);
        const size = (await fsp.stat(file).catch(() => null))?.size || 0;
        if (code !== 0 || !size) throw failure(422, 'TV_TRY_FAILED', late ? (opened ? '收得太慢，放起来会一直卡' : '等了半分钟也没有打开') : reason(output));
        // 直播没有总长度；有的是一段录好的，放完就没了
        const ended = !input && /Duration: \d\d:\d\d:\d\d/.test(output);
        if (ended) throw failure(422, 'TV_NOT_LIVE', '这是一段录像，不是直播');
        const [, width, height] = /Video:.*?\b(\d{2,5})x(\d{2,5})\b/.exec(output) || [];
        const fps = fpsOf(output);
        tried.delete(url);
        tried.set(url, { fps, at: Date.now() });
        if (tried.size > 100) tried.delete(tried.keys().next().value);
        return { width: Number(width) || 0, height: Number(height) || 0, openMs: opened - began, slow: Date.now() - opened > TRY_S * 1000 + 3000, video: (await fsp.readFile(file)).toString('base64') };
    } finally {
        trying--;
        await fsp.rm(dir, { recursive: true, force: true });
    }
}

const find = (mine, id) => mine.list.find(item => item.id === id) || (() => { throw failure(404, 'CHANNEL_UNKNOWN', '没有这个频道'); })();

/** 加一个台：没试过的先试，放不了的不收。 */
async function add(username, { name, url }, { check, attempt = tryUrl } = {}) {
    const title = nameFrom(name), address = await urlFrom(url, check);
    if (!(tried.get(address)?.at > Date.now() - TRIED_MS)) await attempt(address);
    const { fps = 25 } = tried.get(address) || {};
    return change(username, mine => {
        const now = resolve(mine);
        const same = now.find(item => item[2] === address);
        if (same) throw failure(409, 'TV_SAME', `「${same[1]}」就是这个地址`);
        if (now.length >= MAX) throw failure(409, 'TV_FULL', `最多 ${MAX} 个台，请先删掉几个`);
        const id = `u${crypto.randomBytes(4).toString('hex')}`;      // 卡片存得下 11 个字符
        mine.list.push({ id, name: title, url: address, fps });
        return { id };
    });
}
const rename = async (username, id, value) => { const name = nameFrom(value); return change(username, mine => { find(mine, id).name = name; }); };
const remove = (username, id) => change(username, mine => {
    find(mine, id);
    if (resolve(mine).length <= 1) throw failure(409, 'TV_LAST', '至少留一个台');
    mine.list = mine.list.filter(item => item.id !== id);
});
/** ids 里没有提到的（别的窗口刚加的）留在最后。 */
const sort = (username, ids) => change(username, mine => {
    const wanted = (Array.isArray(ids) ? ids : []).map(String);
    const at = item => { const n = wanted.indexOf(item.id); return n < 0 ? wanted.length : n; };
    mine.list = mine.list.map((item, n) => [item, n]).sort((a, b) => at(a[0]) - at(b[0]) || a[1] - b[1]).map(([item]) => item);
});
const setOften = (username, on) => change(username, mine => { mine.often = Boolean(on); });
const missing = channels => builtIn().filter(([id]) => !channels.some(item => item[0] === id)).length;
/** 把删掉的自带台加回最后，自己加的不动。 */
const restore = username => change(username, mine => {
    for (const [id] of builtIn()) if (!mine.list.some(item => item.id === id) && resolve(mine).length < MAX) mine.list.push({ id });
});

module.exports = { MAX, NAME_MAX, load, add, rename, remove, sort, setOften, restore, missing, tryUrl, urlFrom, publicOnly, unreadable };
