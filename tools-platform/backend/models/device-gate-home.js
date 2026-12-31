'use strict';
// 传送门的首页：收藏（控制库 device_gate_marks，跟着卡片走）、每日一句、新闻标题。
// 新闻由服务器去取，只有标题和网址；点开以后的网页才走卡片的网络。取不到就不显示。
const { run, all } = require('./control-db');
const { address } = require('./device-gate-browser');

const MARKS = 60, KEEP_MS = 15 * 60 * 1000, EACH = 5;
const FEEDS = [['中新网', 'https://www.chinanews.com.cn/rss/scroll-news.xml'], ['BBC 中文', 'https://feeds.bbci.co.uk/zhongwen/simp/rss.xml'], ['IT之家', 'https://www.ithome.com/rss/']];
const QUOTES = [
    ['千里之行，始于足下。', '老子'], ['知人者智，自知者明。', '老子'], ['大直若屈，大巧若拙。', '老子'], ['合抱之木，生于毫末。', '老子'],
    ['学而不思则罔，思而不学则殆。', '孔子'], ['己所不欲，勿施于人。', '孔子'], ['知之者不如好之者，好之者不如乐之者。', '孔子'], ['岁寒，然后知松柏之后凋也。', '孔子'], ['君子和而不同。', '孔子'],
    ['不积跬步，无以至千里。', '荀子'], ['锲而不舍，金石可镂。', '荀子'], ['吾生也有涯，而知也无涯。', '庄子'], ['天行健，君子以自强不息。', '《周易》'], ['穷则变，变则通，通则久。', '《周易》'],
    ['苟日新，日日新，又日新。', '《礼记》'], ['博学之，审问之，慎思之，明辨之，笃行之。', '《中庸》'], ['业精于勤，荒于嬉。', '韩愈'], ['纸上得来终觉浅，绝知此事要躬行。', '陆游'],
    ['山重水复疑无路，柳暗花明又一村。', '陆游'], ['长风破浪会有时，直挂云帆济沧海。', '李白'], ['会当凌绝顶，一览众山小。', '杜甫'], ['欲穷千里目，更上一层楼。', '王之涣'],
    ['问渠那得清如许？为有源头活水来。', '朱熹'], ['不畏浮云遮望眼，自缘身在最高层。', '王安石'], ['不识庐山真面目，只缘身在此山中。', '苏轼'], ['路漫漫其修远兮，吾将上下而求索。', '屈原'],
    ['静以修身，俭以养德。', '诸葛亮'], ['非淡泊无以明志，非宁静无以致远。', '诸葛亮'], ['我思故我在。', '笛卡尔'], ['未经审视的人生不值得过。', '苏格拉底'], ['知识就是力量。', '培根']
];
const quote = (now = Date.now()) => { const [text, from] = QUOTES[Math.floor(now / 86400000) % QUOTES.length]; return { text, from }; };

const plain = text => String(text || '').replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').replace(/<[^>]*>/g, '')
    .replace(/&#(x?)([0-9a-f]+);/gi, (_all, hex, code) => { const n = parseInt(code, hex ? 16 : 10); return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' '; })
    .replace(/&(lt|gt|quot|apos|nbsp|amp);/g, (_all, name) => ({ lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', amp: '&' }[name])).replace(/\s+/g, ' ').trim();
function parse(xml, from) {
    const pick = (item, name) => plain(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(item)?.[1]);
    return [...String(xml).matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].slice(0, EACH)
        .map(([item]) => ({ title: pick(item, 'title').slice(0, 120), url: address(pick(item, 'link')), at: Date.parse(pick(item, 'pubDate')) || 0, from })).filter(item => item.title && item.url);
}
async function fetchFeed([from, url]) {
    try {
        const response = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0 (RSS reader)' } });
        return response.ok ? parse((await response.text()).slice(0, 1024 * 1024), from) : [];
    } catch (_error) { return []; }
}
let cache = { at: 0, list: [], going: null };
/** 几家轮流排；15 分钟内不重复去取，取不到时用上次的。 */
function news({ load = fetchFeed } = {}) {
    if (Date.now() - cache.at < KEEP_MS && cache.list.length) return Promise.resolve(cache.list);
    return cache.going ||= Promise.all(FEEDS.map(load)).then(lists => {
        const list = Array.from({ length: EACH }, (_x, i) => lists.map(one => one[i])).flat().filter(Boolean);
        cache = { at: Date.now(), list: list.length ? list : cache.list, going: null };
        return cache.list;
    }, error => { cache.going = null; throw error; });
}

let ready = null;
const ensureReady = () => ready ||= run('CREATE TABLE IF NOT EXISTS device_gate_marks (device_id TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (device_id, url))').catch(error => { ready = null; throw error; });
async function marks(id) { await ensureReady(); return (await all('SELECT url, title FROM device_gate_marks WHERE device_id = ? ORDER BY created_at, rowid', [id])); }
async function mark(id, { url, title }) {
    const real = address(url), name = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!real) throw new Error('这个网址不能收藏');
    const now = await marks(id);
    if (!now.some(item => item.url === real) && now.length >= MARKS) throw new Error(`最多收藏 ${MARKS} 个`);
    await run('INSERT INTO device_gate_marks (device_id, url, title, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(device_id, url) DO UPDATE SET title = excluded.title', [id, real, name || new URL(real).host, Date.now()]);
}
async function unmark(id, url) { await ensureReady(); await run('DELETE FROM device_gate_marks WHERE device_id = ? AND url = ?', [id, String(url || '')]); }

module.exports = { quote, news, parse, marks, mark, unmark, MARKS };
