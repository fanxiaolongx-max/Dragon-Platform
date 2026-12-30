'use strict';
// 设备上看的电子书：网页上传 TXT / EPUB，书和进度都存在本机数据目录 device-books/ 下，只有本人能看。
// 设备没有地方存书，也没有大字库：每一页在这里排好、画成 240×320 的四级灰度图再传过去（docs/device-voice.md）。
// 位置一律用“第几个字符”表示，换字号后还在同一句话上。
const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const { getDataDir } = require('./tenant-context');
const { decodeUtf8Strict } = require('./safe-utf8');
const fonts = require('./book-font');

const WIDTH = 240, HEIGHT = 320;
const LEFT = 14, RIGHT = 226, TOP = 14, BOTTOM = 294;   // 屏幕四角是 30 像素圆角
const FOOT_Y = 311, FOOT_SIZE = 11, FOOT_LEFT = 22, FOOT_RIGHT = 218;
const SIZES = [14, 16, 18, 20, 24, 28];
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_CHARS = 12 * 1000 * 1000;
const MAX_BOOKS = 300;
const CHAPTER_RE = /^(?:第\s*[0-9０-９零〇一二两三四五六七八九十百千万]+\s*[章回节卷集部篇幕]|chapter\s+[0-9ivxlc]+|(?:序章|序言|前言|引子|楔子|尾声|后记|番外|终章)(?=$|[\s:：.·、]))/i;
const NO_START = '，。、；：？！）】》〉」』”’…—～·,.;:?!)]}%℃°';
const NO_END = '（【《〈「『“‘([{';
const SENTENCE_RE = /[。！？!?…]+[”’」』）)]*|\n/gu;

const failure = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const validId = id => /^[0-9a-f]{16}$/.test(String(id || ''));
const directory = () => path.join(getDataDir(), 'device-books');
const file = (id, ext) => path.join(directory(), `${id}.${ext}`);

// ---------- 读入 ----------

function decodeText(data) {
    if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
    if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
    return decodeUtf8Strict(data) ?? new TextDecoder('gb18030').decode(data);
}

/** 整理成一行一段。有的 TXT 每行固定字数硬换行，要接回去。 */
function cleanText(raw) {
    const lines = String(raw).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\ufeff]/g, '').split('\n').map(line => ({ indent: /^[\s\u3000]/.test(line), text: line.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '') }));
    const long = lines.filter(line => line.text.length > 15);
    const wrapped = long.length > 20 && long.filter(line => !/[。！？!?…”’」』）)：:；;.]$/.test(line.text)).length > long.length / 2;
    const out = [];
    let open = false;
    for (const line of lines) {
        if (!line.text) { open = false; continue; }
        if (wrapped && open && !line.indent && !CHAPTER_RE.test(line.text)) out[out.length - 1] += (/[a-z,]$/i.test(out[out.length - 1]) && /^[a-z]/i.test(line.text) ? ' ' : '') + line.text;
        else out.push(line.text);
        open = line.text.length > 15 && !CHAPTER_RE.test(line.text);
    }
    return out;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', emsp: ' ', ensp: ' ', mdash: '—', ndash: '–', hellip: '…', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', middot: '·' };
const unescape = text => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
const attribute = (tag, name) => unescape(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1] || '');
const stripTags = html => unescape(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

function htmlLines(html) {
    const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(head|script|style|rt|rp)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/\s+/g, ' ')
        .replace(/<(?:br|hr)\b[^>]*>|<\/?(?:p|div|h[1-6]|li|tr|section|article|blockquote|table|ul|ol|title)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '');
    return cleanText(unescape(body));
}

async function readEpub(data) {
    const zip = await require('jszip').loadAsync(data).catch(() => { throw failure(422, 'BOOK_BROKEN', '这个 EPUB 打不开，可能损坏了'); });
    let budget = MAX_CHARS * 4;
    const read = async name => {
        const entry = zip.file(name) || zip.file(decodeURIComponent(name));
        if (!entry) return '';
        budget -= entry._data?.uncompressedSize || 0;
        if (budget < 0) throw failure(413, 'BOOK_TOO_LONG', '这本书太长了');
        return entry.async('string');
    };
    const opfPath = attribute(/<rootfile\b[^>]*>/i.exec(await read('META-INF/container.xml'))?.[0] || '', 'full-path');
    const opf = opfPath && await read(opfPath);
    if (!opf) throw failure(422, 'BOOK_BROKEN', '这个 EPUB 打不开，可能损坏了');
    const resolve = (base, href) => path.posix.normalize(path.posix.join(path.posix.dirname(base), decodeURIComponent(href.split('#')[0])));
    const items = new Map([...opf.matchAll(/<(?:\w+:)?item\b[^>]*>/gi)].map(([tag]) => [attribute(tag, 'id'), { href: resolve(opfPath, attribute(tag, 'href')), type: attribute(tag, 'media-type'), nav: /\bnav\b/.test(attribute(tag, 'properties')) }]));
    const names = new Map();
    for (const item of items.values()) {
        if (!item.nav && item.type !== 'application/x-dtbncx+xml') continue;
        const toc = await read(item.href);
        const links = item.nav ? [...toc.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map(m => [attribute(m[1], 'href'), stripTags(m[2])])
            : [...toc.matchAll(/<navLabel>([\s\S]*?)<\/navLabel>\s*(<content\b[^>]*>)/gi)].map(m => [attribute(m[2], 'src'), stripTags(m[1])]);
        for (const [href, title] of links) if (href && title && !names.has(resolve(item.href, href))) names.set(resolve(item.href, href), title);
    }
    const lines = [], chapters = [];
    let at = 0;
    for (const [tag] of opf.matchAll(/<(?:\w+:)?itemref\b[^>]*>/gi)) {
        const item = items.get(attribute(tag, 'idref'));
        if (!item || item.nav) continue;
        const html = await read(item.href);
        const part = htmlLines(html);
        if (!part.length) continue;
        const title = names.get(item.href) || stripTags(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html)?.[1] || '');
        if (title) {
            if (part[0].replace(/\s/g, '') !== title.replace(/\s/g, '')) part.unshift(title);
            chapters.push({ at, title: part[0].slice(0, 60) });
        }
        for (const line of part) { lines.push(line); at += line.length + 1; }
    }
    return { title: stripTags(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opf)?.[1] || ''), lines, chapters };
}

function readText(data) {
    const lines = cleanText(decodeText(data)), chapters = [];
    let at = 0;
    for (const line of lines) {
        if (line.length <= 40 && CHAPTER_RE.test(line)) chapters.push({ at, title: line });
        at += line.length + 1;
    }
    return { title: '', lines, chapters };
}

// ---------- 存放 ----------

async function load(username, id) {
    if (!validId(id)) return null;
    try {
        const book = JSON.parse(await fsp.readFile(file(id, 'json'), 'utf8'));
        return book.owner === username ? book : null;
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}
async function save(book) {
    const temp = file(book.id, `${crypto.randomBytes(4).toString('hex')}.tmp`);
    await fsp.writeFile(temp, JSON.stringify(book), { mode: 0o600 });
    await fsp.rename(temp, file(book.id, 'json'));
}

/** 本人的书，最近看过或新加的在前。 */
async function list(username) {
    const names = await fsp.readdir(directory()).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    const books = await Promise.all(names.filter(name => /^[0-9a-f]{16}\.json$/.test(name)).map(name => load(username, name.slice(0, 16)).catch(() => null)));
    return books.filter(Boolean).sort((a, b) => (b.readAt || b.addedAt) - (a.readAt || a.addedAt));
}

async function add({ username, name, data }) {
    const ext = path.extname(String(name || '')).toLowerCase();
    if (!['.txt', '.epub'].includes(ext)) throw failure(415, 'BOOK_FORMAT', '只支持 TXT 和 EPUB');
    if ((await list(username)).length >= MAX_BOOKS) throw failure(409, 'BOOK_FULL', `最多放 ${MAX_BOOKS} 本书，请先删掉一些`);
    const { title, lines, chapters } = ext === '.epub' ? await readEpub(data) : readText(data);
    const text = lines.join('\n');
    if (!/[\p{L}\p{N}]/u.test(text)) throw failure(422, 'BOOK_EMPTY', '这个文件里没有文字');
    if (text.length > MAX_CHARS) throw failure(413, 'BOOK_TOO_LONG', '这本书太长了');
    const book = { id: crypto.randomBytes(8).toString('hex'), owner: username, title: (title || path.basename(String(name), path.extname(String(name)))).replace(/\s+/g, ' ').trim().slice(0, 80) || '没有名字的书', chars: text.length, chapters, at: 0, addedAt: Date.now(), readAt: 0 };
    await fsp.mkdir(directory(), { recursive: true, mode: 0o700 });
    await fsp.writeFile(file(book.id, 'txt'), text, { mode: 0o600 });
    await save(book);
    return book;
}

async function remove(username, id) {
    if (!await load(username, id)) throw failure(404, 'BOOK_UNKNOWN', '没有这本书');
    texts.delete(id);
    for (const key of layouts.keys()) if (key.startsWith(id)) layouts.delete(key);
    await fsp.rm(file(id, 'json'), { force: true });
    await fsp.rm(file(id, 'txt'), { force: true });
}

const EXCERPT = 900;
/** 网页上试看的一屏文字，从段首开始；不改阅读进度。back 为真时取 at 之前的那一屏。 */
async function excerpt(book, at, back = false) {
    const text = await textOf(book.id);
    let end = text.length, start = Number.isSafeInteger(at) ? Math.max(0, Math.min(at, end - 1)) : 0;
    if (back) { end = start; start = Math.max(0, end - EXCERPT); if (start) start = text.indexOf('\n', start) + 1 || start; if (start >= end) start = Math.max(0, end - EXCERPT); }
    else if (start) start = text.lastIndexOf('\n', start - 1) + 1 > start - EXCERPT ? text.lastIndexOf('\n', start - 1) + 1 : start;
    if (end - start > EXCERPT) {
        const cut = text.lastIndexOf('\n', start + EXCERPT);
        end = cut > start ? cut + 1 : start + EXCERPT;
        if (/[\ud800-\udbff]/.test(text[end - 1])) end--;
    }
    return { at: start, next: end < text.length ? end : null, first: start === 0, text: text.slice(start, end), chapter: book.chapters[chapterAt(book, start)]?.title || '', percent: Math.floor(start * 100 / text.length) };
}

async function setPosition(username, id, at) {
    const book = await load(username, id);
    if (!book || !Number.isSafeInteger(at) || at < 0 || at >= book.chars) return;
    await save({ ...book, at, readAt: Date.now() });
}

// ---------- 排版 ----------

/** 最近用过的几份留在内存里。 */
async function remember(map, key, limit, make) {
    if (!map.has(key)) map.set(key, make());
    const value = map.get(key);
    map.delete(key);
    map.set(key, value);
    if (map.size > limit) map.delete(map.keys().next().value);
    try { return await value; } catch (error) { map.delete(key); throw error; }
}
const texts = new Map(), layouts = new Map();
const textOf = id => remember(texts, id, 4, () => fsp.readFile(file(id, 'txt'), 'utf8'));

/** 设备传来的字体和字号，不认识的换成默认。 */
function style({ font, size, gap } = {}, have = fonts.available()) {
    const face = have.find(item => item.id === font) || have[0];
    if (!face) throw failure(503, 'BOOK_NO_FONT', '电脑上没有能用的中文字体');
    const px = SIZES.includes(Number(size)) ? Number(size) : 16;
    return { font: face.id, size: px, pitch: Math.round(px * ({ 1: 1.35, 3: 1.8 }[Number(gap)] || 1.55)) };
}

const isWord = char => /[A-Za-z0-9\u00c0-\u024f'’-]/.test(char);
/** 从 at 断开会不会拆开一个单词或小数。 */
const insideWord = (text, at) => (isWord(text[at]) && isWord(text[at - 1])) || (/[.,]/.test(text[at] || '') && /\d/.test(text[at - 1]) && /\d/.test(text[at + 1] || '')) || (/[.,]/.test(text[at - 1] || '') && /\d/.test(text[at] || '') && /\d/.test(text[at - 2] || ''));

/** 从 start 起排一页：{ lines: [{ from, to, x, y, extra, heading }], next }。 */
function layoutPage({ text, heads, face, size, pitch, start }) {
    const lines = [];
    const width = RIGHT - LEFT;
    let at = start, y = TOP;
    while (at < text.length) {
        const fresh = at === 0 || text[at - 1] === '\n';
        const heading = heads.has(at) || (lines.length && lines[lines.length - 1].heading && !fresh);
        if (fresh && heads.has(at) && lines.length) break;                // 新的一章从新的一页开始
        if (fresh && lines.length) y += heading || lines[lines.length - 1].heading ? Math.round(pitch * 0.6) : Math.round(pitch * 0.15);
        if (y + pitch > BOTTOM + 2) break;
        const indent = fresh && !heading ? size * 2 : 0;
        let used = indent, to = at;
        while (to < text.length && text[to] !== '\n') {
            const char = String.fromCodePoint(text.codePointAt(to));
            const w = face.advance(char) * size;
            if (used + w > width && to > at) break;
            used += w;
            to += char.length;
        }
        const ended = to >= text.length || text[to] === '\n';
        if (!ended) {
            // 标点不放行首，左引号不放行尾，英文单词不拆开
            let cut = to;
            for (let i = 0; i < 3 && cut > at + 1 && NO_START.includes(text[cut]); i++) cut--;
            while (cut > at + 1 && NO_END.includes(text[cut - 1])) cut--;
            if (insideWord(text, cut)) {
                let word = cut;
                while (word > at && insideWord(text, word)) word--;
                if (word > at && cut - word < 24) cut = word;
            }
            if (cut > at) to = cut;
            while (to < text.length && text[to] === ' ') to++;
        }
        lines.push({ from: at, to, x: LEFT + indent, y, fill: !ended, heading: Boolean(heading) });
        y += pitch;
        at = ended ? to + 1 : to;
    }
    return { lines, next: Math.min(at, text.length) };
}

/** 整本书每一页从哪里开始。隔一会儿让一让别的请求。 */
async function paginate(book, look) {
    const text = await textOf(book.id);
    const face = fonts.load(look.font);
    if (!face) throw failure(503, 'BOOK_NO_FONT', '这种字体读不出来，请换一种');
    const heads = new Map(book.chapters.map(chapter => [chapter.at, chapter.title]));
    const starts = [];
    for (let start = 0; start < text.length;) {
        starts.push(start);
        start = Math.max(start + 1, layoutPage({ text, heads, face, ...look, start }).next);
        if (starts.length % 100 === 0) await new Promise(setImmediate);
    }
    return { text, face, heads, starts };
}
const layoutOf = (book, look) => remember(layouts, `${book.id} ${look.font} ${look.size} ${look.pitch}`, 4, () => paginate(book, look));

function lastIndex(items, wanted) {
    let low = 0, high = items.length - 1, found = -1;
    while (low <= high) {
        const mid = (low + high) >> 1;
        if (items[mid] <= wanted) { found = mid; low = mid + 1; } else high = mid - 1;
    }
    return found;
}
const chapterAt = (book, at) => lastIndex(book.chapters.map(chapter => chapter.at), at);

// ---------- 画成图 ----------

/** times：按几倍大小画（网页上用），坐标还是按 240×320 给。 */
function drawText(page, face, text, { x, y, size, extra = 0, level = 1, times = 1 }) {
    const width = WIDTH * times, height = HEIGHT * times;
    x *= times; y *= times; size *= times; extra *= times;
    let pen = x;
    for (const char of text) {
        const glyph = face.bitmap(char, size);
        if (glyph) {
            const left = Math.round(pen) + glyph.x, top = Math.round(y) + glyph.y;
            for (let row = 0; row < glyph.h; row++) {
                if (top + row < 0 || top + row >= height) continue;
                for (let col = 0; col < glyph.w; col++) {
                    const value = glyph.data[row * glyph.w + col];
                    if (!value || left + col < 0 || left + col >= width) continue;
                    const at = (top + row) * width + left + col;
                    // 小字笔画细，照实画会发灰：中间的灰度提亮一些
                    page[at] = Math.max(page[at], Math.pow(value / 255, times > 1 ? 0.85 : 0.7) * level);
                }
            }
        }
        pen += face.advance(char) * size + extra;
    }
    return pen - x;
}
const widthOf = (face, text, size) => [...text].reduce((sum, char) => sum + face.advance(char) * size, 0);

/** 四级灰度，每字节 4 个点，高位在左。 */
function pack(page) {
    const out = Buffer.alloc(WIDTH * HEIGHT / 4);
    for (let i = 0; i < page.length; i++) out[i >> 2] |= Math.round(page[i] * 3) << (6 - (i & 3) * 2);
    return out;
}

/** PackBits：n < 128 后面跟 n+1 个原样字节；n > 128 表示下一个字节重复 257-n 次。 */
function compress(data) {
    const out = [];
    for (let at = 0; at < data.length;) {
        let run = 1;
        while (run < 128 && data[at + run] === data[at]) run++;
        if (run >= 3) { out.push(257 - run, data[at]); at += run; continue; }
        let end = at;
        while (end < data.length && end - at < 128 && !(data[end] === data[end + 1] && data[end] === data[end + 2])) end++;
        out.push(end - at - 1, ...data.subarray(at, end));
        at = end;
    }
    return Buffer.from(out);
}

/** 清楚版：一张只有透明度的 PNG，字的颜色由网页上。 */
const SHARP = 4;
function png(page, width) {
    const height = page.length / width, rows = Buffer.alloc((width * 2 + 1) * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows[y * (width * 2 + 1) + 2 + x * 2] = Math.round(page[y * width + x] * 255);
    const chunk = (type, data) => {
        const out = Buffer.alloc(12 + data.length);
        out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8);
        out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
        return out;
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 4;      // 每点两个字节：灰度（都是 0）和透明度
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows, { level: 4 })), chunk('IEND', Buffer.alloc(0))]);
}

/** at 所在的一页：{ start, next, prev, page, pages, percent, chapter, image }，sharp 为真时另有 clear（清楚版，PNG）；start 之后没有了时 next 为 -1，第一页 prev 为 -1。 */
async function page(book, options, at, sharp = false) {
    const look = style(options);
    const { text, face, heads, starts } = await layoutOf(book, look);
    const index = Math.max(0, lastIndex(starts, Number.isSafeInteger(at) ? at : book.at));
    const start = starts[index];
    const { lines } = layoutPage({ text, heads, face, ...look, start });
    const foot = fonts.load('hei') || face;
    const percent = starts.length > 1 ? Math.floor(index * 1000 / (starts.length - 1)) / 10 : 100;
    const right = `${index + 1}/${starts.length}  ${percent}%`;
    const rightX = FOOT_RIGHT - widthOf(foot, right, FOOT_SIZE);
    const chapter = book.chapters[chapterAt(book, start)]?.title || book.title;
    let title = chapter;
    while (title && widthOf(foot, title, FOOT_SIZE) > rightX - FOOT_LEFT - 12) title = `${[...title.replace(/…$/, '')].slice(0, -1).join('')}…`.replace(/^…$/, '');
    const render = times => {
        const canvas = new Float32Array(WIDTH * HEIGHT * times * times);
        for (const line of lines) {
            const shown = text.slice(line.from, line.to).trimEnd();
            const count = [...shown].length;
            const extra = line.fill && count > 1 ? Math.min(look.size * 0.35, Math.max(-0.5, (RIGHT - line.x - widthOf(face, shown, look.size)) / (count - 1))) : 0;
            drawText(canvas, face, shown, { x: line.x, y: line.y + Math.round((look.pitch - look.size) / 2 + look.size * 0.86), size: look.size, extra, times });
        }
        drawText(canvas, foot, right, { x: rightX, y: FOOT_Y, size: FOOT_SIZE, level: 0.55, times });
        drawText(canvas, foot, title, { x: FOOT_LEFT, y: FOOT_Y, size: FOOT_SIZE, level: 0.55, times });
        return canvas;
    };
    return { start, next: starts[index + 1] ?? -1, prev: starts[index - 1] ?? -1, page: index + 1, pages: starts.length, percent, chapter, image: pack(render(1)), ...(sharp ? { clear: png(render(SHARP), WIDTH * SHARP) } : {}) };
}

/** 这一页要念的文字：从 start 起的第一句到最后一句结束，跨页的句子归上一页念。cont 表示上一页刚念完。 */
async function speech(book, options, at, cont) {
    const { text, heads, starts } = await layoutOf(book, style(options));
    const index = Math.max(0, lastIndex(starts, at));
    const sentenceEnd = from => {
        SENTENCE_RE.lastIndex = from;
        const found = SENTENCE_RE.exec(text);
        return Math.min(found ? found.index + found[0].length : text.length, from + 300);
    };
    const begins = from => from === 0 || /[。！？!?…”’」』）)\n]/.test(text[from - 1]);
    let from = starts[index], to = starts[index + 1] ?? text.length;
    if (cont && !begins(from)) from = sentenceEnd(from);
    if (to < text.length && !begins(to)) to = sentenceEnd(to);
    let out = '';
    for (let line = from; line < to;) {
        const end = Math.min(to, text.indexOf('\n', line) < 0 ? to : text.indexOf('\n', line));
        const part = text.slice(line, end).trim();
        if (part) out += heads.has(line) || !/[。！？!?…”’」』；;：:，,]$/.test(part) ? `${part}。` : part;
        line = end + 1;
    }
    return out;
}

module.exports = { MAX_BYTES, SIZES, add, chapterAt, compress, excerpt, list, load, page, remove, setPosition, speech, style };
