'use strict';
// 电子书排版用的字体：直接读电脑自带的 TrueType 字体（.ttf / .ttc），算字宽、把字画成灰度点阵。
// 不带字体文件、不装画图组件；哪种字体在这台电脑上找不到，设备上就不列出来。
const fs = require('fs');
const path = require('path');

/** 苹果把楷体放在按编号命名的下载目录里，要找一遍。 */
function assetFonts(name) {
    const root = '/System/Library/AssetsV2';
    try {
        return fs.readdirSync(root).filter(dir => /Font/.test(dir)).flatMap(dir => fs.readdirSync(path.join(root, dir)).map(asset => path.join(root, dir, asset, 'AssetData', name))).filter(file => fs.existsSync(file));
    } catch (_) { return []; }
}
const windows = name => path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', name);
// 每种字体按顺序找第一个有的：[文件, 字体集里的英文名]
const FACES = [
    { id: 'hei', name: '黑体', files: () => [['/System/Library/Fonts/STHeiti Medium.ttc', 'Heiti SC Medium'], ['/System/Library/Fonts/STHeiti Light.ttc', 'Heiti SC Light'], [windows('msyh.ttc'), 'Microsoft YaHei'], [windows('simhei.ttf'), ''], ['/usr/share/fonts/truetype/wqy/wqy-microhei.ttc', ''], ['/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', ''], ['/Library/Fonts/Arial Unicode.ttf', '']] },
    { id: 'song', name: '宋体', files: () => [['/System/Library/Fonts/Supplemental/Songti.ttc', 'Songti SC Regular'], [windows('simsun.ttc'), 'SimSun']] },
    { id: 'kai', name: '楷体', files: () => [...assetFonts('Kaiti.ttc').map(file => [file, 'Kaiti SC Regular']), [windows('simkai.ttf'), '']] }
];

function readTables(data, base) {
    const tables = {};
    for (let i = 0, count = data.readUInt16BE(base + 4); i < count; i++) {
        const at = base + 12 + i * 16;
        tables[data.toString('latin1', at, at + 4)] = data.readUInt32BE(at + 8);
    }
    return tables;
}

function fullName(data, tables) {
    const base = tables.name;
    const strings = base + data.readUInt16BE(base + 4);
    for (let i = 0, count = data.readUInt16BE(base + 2); i < count; i++) {
        const at = base + 6 + i * 12;
        if (data.readUInt16BE(at) !== 3 || data.readUInt16BE(at + 6) !== 4 || data.readUInt16BE(at + 4) !== 0x409) continue;
        const start = strings + data.readUInt16BE(at + 10);
        return Buffer.from(data.subarray(start, start + data.readUInt16BE(at + 8))).swap16().toString('utf16le');
    }
    return '';
}

/** 字符 → 字形编号。先用覆盖全部字符的格式 12，没有才用格式 4。 */
function readCmap(data, base) {
    const found = {};
    for (let i = 0, count = data.readUInt16BE(base + 2); i < count; i++) {
        const at = base + data.readUInt32BE(base + 8 + i * 8);
        found[data.readUInt16BE(at)] = at;
    }
    if (found[12]) {
        const at = found[12];
        const groups = data.readUInt32BE(at + 12);
        return code => {
            let low = 0, high = groups - 1;
            while (low <= high) {
                const mid = (low + high) >> 1, group = at + 16 + mid * 12;
                if (code < data.readUInt32BE(group)) high = mid - 1;
                else if (code > data.readUInt32BE(group + 4)) low = mid + 1;
                else return data.readUInt32BE(group + 8) + code - data.readUInt32BE(group);
            }
            return 0;
        };
    }
    const at = found[4];
    if (!at) throw new Error('unsupported font');
    const size = data.readUInt16BE(at + 6);
    return code => {
        if (code > 0xffff) return 0;
        for (let i = 0; i < size; i += 2) {
            if (code > data.readUInt16BE(at + 14 + i)) continue;
            const start = data.readUInt16BE(at + 16 + size + i);
            if (code < start) return 0;
            const delta = data.readUInt16BE(at + 16 + size * 2 + i), slot = at + 16 + size * 3 + i, offset = data.readUInt16BE(slot);
            if (!offset) return (code + delta) & 0xffff;
            const glyph = data.readUInt16BE(slot + offset + (code - start) * 2);
            return glyph ? (glyph + delta) & 0xffff : 0;
        }
        return 0;
    };
}

function createFace(data, base) {
    const tables = readTables(data, base);
    if (!tables.glyf) throw new Error('unsupported font');
    const unitsPerEm = data.readUInt16BE(tables.head + 18);
    const longLoca = data.readInt16BE(tables.head + 50) === 1;
    const metrics = data.readUInt16BE(tables.hhea + 34);
    const glyphOf = readCmap(data, tables.cmap);
    const advances = new Map();
    const bitmaps = new Map();

    const has = char => glyphOf(char.codePointAt(0)) > 0;
    /** 一个字占的宽度，以字号为 1。 */
    function advance(char) {
        let value = advances.get(char);
        if (value === undefined) {
            const glyph = glyphOf(char.codePointAt(0));
            value = data.readUInt16BE(tables.hmtx + Math.min(glyph, metrics - 1) * 4) / unitsPerEm;
            advances.set(char, value);
        }
        return value;
    }

    /** 字形的轮廓：每条是 [{ x, y, on }]。depth 防止损坏的组合字形互相引用。 */
    function contours(glyph, depth = 0) {
        const loca = i => longLoca ? data.readUInt32BE(tables.loca + i * 4) : data.readUInt16BE(tables.loca + i * 2) * 2;
        let at = tables.glyf + loca(glyph);
        if (loca(glyph + 1) === loca(glyph) || depth > 4) return [];
        const count = data.readInt16BE(at);
        at += 10;
        if (count < 0) {
            const parts = [];
            for (let flags = 0x20; flags & 0x20;) {
                flags = data.readUInt16BE(at);
                const child = data.readUInt16BE(at + 2);
                at += 4;
                const words = flags & 1;
                const dx = words ? data.readInt16BE(at) : data.readInt8(at), dy = words ? data.readInt16BE(at + 2) : data.readInt8(at + 1);
                at += words ? 4 : 2;
                let [a, b, c, d] = [1, 0, 0, 1];
                const f = () => { at += 2; return data.readInt16BE(at - 2) / 16384; };
                if (flags & 8) a = d = f();
                else if (flags & 0x40) { a = f(); d = f(); } else if (flags & 0x80) { a = f(); b = f(); c = f(); d = f(); }
                for (const contour of contours(child, depth + 1)) parts.push(contour.map(p => ({ x: p.x * a + p.y * c + (flags & 2 ? dx : 0), y: p.x * b + p.y * d + (flags & 2 ? dy : 0), on: p.on })));
            }
            return parts;
        }
        const ends = Array.from({ length: count }, (_, i) => data.readUInt16BE(at + i * 2));
        at += count * 2;
        at += 2 + data.readUInt16BE(at);
        const total = count ? ends[count - 1] + 1 : 0;
        const flags = [];
        while (flags.length < total) {
            const flag = data[at++];
            flags.push(flag);
            if (flag & 8) for (let repeat = data[at++]; repeat > 0; repeat--) flags.push(flag);
        }
        const axis = (short, same) => {
            let value = 0;
            return flags.slice(0, total).map(flag => {
                if (flag & short) value += flag & same ? data[at++] : -data[at++];
                else if (!(flag & same)) { value += data.readInt16BE(at); at += 2; }
                return value;
            });
        };
        const xs = axis(2, 16), ys = axis(4, 32);
        return ends.map((end, i) => {
            const out = [];
            for (let k = i ? ends[i - 1] + 1 : 0; k <= end; k++) out.push({ x: xs[k], y: ys[k], on: (flags[k] & 1) === 1 });
            return out;
        });
    }

    /** 画成灰度：{ x, y, w, h, data }，x、y 是相对基线起点的左上角（y 向下）。空白字返回 null。 */
    function bitmap(char, size) {
        const key = `${size}${char}`;
        if (bitmaps.has(key)) return bitmaps.get(key);
        const scale = size / unitsPerEm;
        const shapes = contours(glyphOf(char.codePointAt(0))).filter(contour => contour.length > 1).map(contour => contour.map(p => ({ x: p.x * scale, y: -p.y * scale, on: p.on })));
        let result = null;
        const points = shapes.flat();
        if (points.length) {
            const left = Math.floor(Math.min(...points.map(p => p.x))), top = Math.floor(Math.min(...points.map(p => p.y)));
            const w = Math.ceil(Math.max(...points.map(p => p.x))) - left + 1, h = Math.ceil(Math.max(...points.map(p => p.y))) - top + 1;
            result = { x: left, y: top, w, h, data: fill(shapes, left, top, w, h) };
        }
        if (bitmaps.size > 6000) bitmaps.clear();
        bitmaps.set(key, result);
        return result;
    }
    return { has, advance, bitmap };
}

/** 有向面积累加：每条边把自己盖住的面积记进格子，再从左到右求和就是覆盖率。 */
function fill(shapes, left, top, w, h) {
    const area = new Float32Array(w * h + 2);
    const line = (x0, y0, x1, y1) => {
        if (y0 === y1) return;
        const dir = y0 < y1 ? 1 : -1;
        if (dir < 0) [x0, y0, x1, y1] = [x1, y1, x0, y0];
        const slope = (x1 - x0) / (y1 - y0);
        let x = x0;
        for (let row = Math.floor(y0); row < Math.min(h, Math.ceil(y1)); row++) {
            const dy = Math.min(row + 1, y1) - Math.max(row, y0);
            const next = x + slope * dy;
            const d = dy * dir;
            const [a, b] = x < next ? [x, next] : [next, x];
            const first = Math.floor(a), last = Math.ceil(b), at = row * w + first;
            if (last <= first + 1) {
                const mid = (a + b) / 2 - first;
                area[at] += d * (1 - mid);
                area[at + 1] += d * mid;
            } else {
                const s = 1 / (b - a), part = first + 1 - a, head = 0.5 * s * part * part, tail = b - last + 1, end = 0.5 * s * tail * tail;
                area[at] += d * head;
                if (last === first + 2) area[at + 1] += d * (1 - head - end);
                else {
                    const second = s * (1.5 - (a - first));
                    area[at + 1] += d * (second - head);
                    for (let k = first + 2; k < last - 1; k++) area[row * w + k] += d * s;
                    area[row * w + last - 1] += d * (1 - (second + (last - first - 3) * s) - end);
                }
                area[row * w + last] += d * end;
            }
            x = next;
        }
    };
    for (const contour of shapes) {
        const p = contour.map(point => ({ x: point.x - left, y: point.y - top, on: point.on }));
        const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
        const start = p[0].on ? p[0] : p[p.length - 1].on ? p[p.length - 1] : middle(p[0], p[p.length - 1]);
        let from = start, control = null;
        const to = point => {
            if (!control) line(from.x, from.y, point.x, point.y);
            else {
                const steps = Math.max(2, Math.min(8, Math.ceil(Math.hypot(point.x - from.x, point.y - from.y) / 2)));
                let last = from;
                for (let i = 1; i <= steps; i++) {
                    const t = i / steps, u = 1 - t;
                    const next = { x: u * u * from.x + 2 * u * t * control.x + t * t * point.x, y: u * u * from.y + 2 * u * t * control.y + t * t * point.y };
                    line(last.x, last.y, next.x, next.y);
                    last = next;
                }
            }
            from = point;
            control = null;
        };
        for (const point of p) {
            if (point === start) continue;
            if (point.on) to(point);
            else {
                if (control) to(middle(control, point));
                control = point;
            }
        }
        to(start);
    }
    const out = new Uint8Array(w * h);
    for (let row = 0; row < h; row++) {
        let sum = 0;
        for (let x = 0; x < w; x++) {
            sum += area[row * w + x];
            out[row * w + x] = Math.round(Math.min(1, Math.abs(sum)) * 255);
        }
    }
    return out;
}

const loaded = new Map();
function load(id) {
    if (loaded.has(id)) return loaded.get(id);
    let face = null;
    for (const [file, name] of FACES.find(item => item.id === id)?.files() || []) {
        try {
            if (!fs.existsSync(file)) continue;
            const data = fs.readFileSync(file);
            const bases = data.toString('latin1', 0, 4) === 'ttcf' ? Array.from({ length: data.readUInt32BE(8) }, (_, i) => data.readUInt32BE(12 + i * 4)) : [0];
            const base = bases.find(at => name && fullName(data, readTables(data, at)) === name) ?? bases[0];
            face = createFace(data, base);
            if (face.has('中')) break;
            face = null;
        } catch (error) {
            face = null;
            console.warn(`[device] font ${path.basename(file)} not usable:`, error.message);
        }
    }
    loaded.set(id, face);
    return face;
}
/** 这台电脑上有的字体：[{ id, name }]。 */
const available = () => FACES.filter(face => face.files().some(([file]) => fs.existsSync(file))).map(({ id, name }) => ({ id, name }));

module.exports = { available, load };
