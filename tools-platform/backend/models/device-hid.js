'use strict';
// 键鼠遥控：在网页上打字、动鼠标，经卡片变成蓝牙键盘鼠标，送给卡片旁边的电脑。
//   卡片   wss …/api/device/hid/link   用设备钥匙（只认真卡片）
//   操作的人 …/hid/#<口令> → wss …/api/hid/view，第一条消息交口令；口令和通行证见 device-ticket.js。主人登录后打开 …/hid/ 就行
// 送给卡片（类型 1 字节、0、内容，和固件的 main/hid_logic.h 一致）：
//   K 修饰键+6 个键；M 鼠标键、x、y（各 2 字节，低位在前）、竖滚、横滚；C 媒体键；T 一串"修饰键、键"；X 全部松开
//   L 分享网址；V 操作的人数；N 没有内容，只为了让卡片的 Wi-Fi 别打盹
// 卡片发来：H 网络名称；S 蓝牙状态、是否暂停；A 上一串字打完了
// 网页发来 JSON：{a:'k',m,k}、{a:'m',b,x,y,w,h}、{a:'c',u}、{a:'t',s}、{a:'x'}。按着不放时网页每 0.4 秒重发一次，卡片 1.5 秒没收到就自己松开。
// 这里不记录任何按键内容，日志里也没有。
const { WebSocketServer } = require('ws');
const { Tickets } = require('./device-ticket');

const LINK = '/api/device/hid/link', VIEW = '/api/hid/view';
const LIMITS = { graceMs: 30 * 1000, viewers: 3, authMs: 5000, cards: 5, codeMs: 60 * 1000, oldCodeMs: 20 * 1000, passes: 50, text: 5000, chunk: 20, ackMs: 8000, awakeMs: 5000 };
const BLE = ['starting', 'waiting', 'pairing', 'ready', 'failed'];
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 32 * 1024 });
const cards = new Map();             // 卡片编号 → 键鼠

/** 美式键盘上打得出来的字 → [修饰键, 键]。 */
const KEYS = new Map();
for (let i = 0; i < 26; i++) { KEYS.set(String.fromCharCode(97 + i), [0, 4 + i]); KEYS.set(String.fromCharCode(65 + i), [2, 4 + i]); }
[...'1234567890'].forEach((c, i) => KEYS.set(c, [0, 30 + i]));
[...'!@#$%^&*()'].forEach((c, i) => KEYS.set(c, [2, 30 + i]));
[['\n', 40], ['\t', 43], [' ', 44]].forEach(([c, key]) => KEYS.set(c, [0, key]));
[['-_', 45], ['=+', 46], ['[{', 47], [']}', 48], ['\\|', 49], [';:', 51], ['\'"', 52], ['`~', 53], [',<', 54], ['.>', 55], ['/?', 56]].forEach(([pair, key]) => { KEYS.set(pair[0], [0, key]); KEYS.set(pair[1], [2, key]); });
// 手机会自己换成弯引号和长横，换回来
const PLAIN = { '“': '"', '”': '"', '‘': '\'', '’': '\'', '—': '-', '–': '-', '…': '...', '\u00a0': ' ', '，': ',', '。': '.', '？': '?', '！': '!', '：': ':', '；': ';', '（': '(', '）': ')' };
/** 一段字 → 按键，打不出来的挑出来。 */
function typed(text) {
    const pairs = [], lost = new Set();
    for (const raw of String(text).replace(/\r\n?/g, '\n')) for (const c of PLAIN[raw] || raw) { const key = KEYS.get(c); if (key) pairs.push(key); else lost.add(c); }
    return { pairs, lost: [...lost] };
}

const whole = (value, max, min = -max) => Math.max(min, Math.min(max, Math.round(Number(value)) || 0));
/** 网页的一条操作 → 给卡片的消息；不认识的返回 null。 */
function pack(m) {
    if (m.a === 'k') { const keys = Array.isArray(m.k) ? m.k.slice(0, 6) : []; return Buffer.from([0x4B, 0, whole(m.m, 255, 0), ...Array.from({ length: 6 }, (_, i) => whole(keys[i], 101, 0))]); }
    if (m.a === 'c') { const b = Buffer.from([0x43, 0, 0, 0]); b.writeUInt16LE(whole(m.u, 0x3FF, 0), 2); return b; }
    if (m.a !== 'm') return null;
    const b = Buffer.alloc(9); b[0] = 0x4D; b[2] = whole(m.b, 31, 0);
    b.writeInt16LE(whole(m.x, 32767), 3); b.writeInt16LE(whole(m.y, 32767), 5); b.writeInt8(whole(m.w, 127), 7); b.writeInt8(whole(m.h, 127), 8);
    return b;
}

class Hid {
    constructor(id, base, owner) {
        Object.assign(this, { id, base, owner, ws: null, viewers: new Set(), ssid: '', ble: 'starting', paused: false, line: [], waiting: null, awakeTo: 0, awake: null });
        this.tickets = new Tickets(LIMITS, () => this.showCode());
        this.timer = setInterval(() => this.tickets.tick(), 1000);
        this.beat = setInterval(() => {
            for (const ws of this.viewers) { if (ws.dead) { ws.terminate(); continue; } ws.dead = true; ws.ping(); }
            if (!this.online) return;
            if (this.ws.dead) return this.ws.terminate();
            this.ws.dead = true; this.ws.ping();
        }, 20000);
    }
    get online() { return this.ws?.readyState === 1; }
    send(type, data = []) { if (this.online) this.ws.send(Buffer.concat([Buffer.from([type.charCodeAt(0), 0]), Buffer.from(data)])); }
    showCode() { this.send('L', `${this.base}/hid/#${this.tickets.code}`); }
    attach(ws) {
        clearTimeout(this.gone);
        const old = this.ws; this.ws = ws; old?.terminate();
        this.clear();
        ws.on('pong', () => { ws.dead = false; });
        ws.on('message', raw => { ws.dead = false; if (this.ws === ws && raw.length >= 2) this.receive(raw); });
        // 正常退出发 1000；断网时等一会儿，回来接着用
        ws.on('close', code => { if (this.ended || this.ws !== ws) return; this.ws = null; this.clear(); this.tell(); if (code === 1000) return this.close('卡片退出了键鼠遥控'); clearTimeout(this.gone); this.gone = setTimeout(() => this.close('卡片断开了'), LIMITS.graceMs); });
        this.showCode();
        this.tell();
    }
    receive(raw) {
        const type = String.fromCharCode(raw[0]);
        if (type === 'H') this.ssid = raw.subarray(2).toString('utf8').split('\t')[1] || '';
        else if (type === 'S' && raw.length >= 4) { this.ble = BLE[raw[2]] || 'failed'; this.paused = raw[3] !== 0; if (this.paused || this.ble !== 'ready') this.clear(); }
        else if (type === 'A') return this.next();
        else return;
        this.tell();
    }
    status() { return { t: 'state', online: this.online, ssid: this.ssid, ble: this.ble, paused: this.paused, viewers: this.viewers.size, left: this.line.reduce((n, item) => n + (item.pairs?.length || 0), 0) }; }
    tell() { const text = JSON.stringify(this.status()); for (const ws of this.viewers) ws.send(text); this.send('V', [this.viewers.size]); }
    /** 正在打一串字时，后面的按键排队，不能插到中间。卡片打完一段才给下一段。 */
    put(item) { this.line.push(item); if (!this.waiting) this.next(); }
    next() {
        clearTimeout(this.waiting); this.waiting = null;
        const before = this.line.length;
        while (this.line.length) {
            const item = this.line[0];
            if (!item.pairs) { this.line.shift(); this.ws?.send(item); continue; }
            this.send('T', item.pairs.splice(0, LIMITS.chunk).flat());
            if (!item.pairs.length) this.line.shift();
            this.waiting = setTimeout(() => { this.clear(); this.tell(); }, LIMITS.ackMs);
            break;
        }
        if (before) this.tell();
    }
    clear() { clearTimeout(this.waiting); this.waiting = null; this.line = []; }
    /** 卡片开着蓝牙时 Wi-Fi 必须省电，没东西收就会睡约 0.1 秒。有人在操作时不断给它一点，动起来才跟手。 */
    stir() {
        this.awakeTo = Date.now() + LIMITS.awakeMs;
        this.awake ||= setInterval(() => { if (Date.now() < this.awakeTo) return this.send('N'); clearInterval(this.awake); this.awake = null; }, 40);
    }
    act(ws, m) {
        const say = text => ws.send(JSON.stringify({ t: 'say', text }));
        if (!this.online) return;
        if (m.a === 'x') { this.clear(); this.send('X'); return this.tell(); }
        if (this.paused || this.ble !== 'ready') return;
        this.stir();
        if (m.a === 't') {
            const { pairs, lost } = typed(m.s ?? '');
            if (lost.length) say(`打不出来：${lost.slice(0, 8).join('')}\n中文请用电脑上的输入法打拼音`);
            if (pairs.length + this.status().left > LIMITS.text) return say(`一次最多 ${LIMITS.text} 个字`);
            if (pairs.length) this.put({ pairs });
            return;
        }
        const msg = pack(m);
        if (!msg) return;
        ws.held = m.a === 'm' ? { ...ws.held, m: msg[2] } : { ...ws.held, [m.a]: msg.subarray(2).some(Boolean) };
        if (m.a === 'm') this.ws.send(msg); else this.put(msg);
    }
    join(ws) {
        if (this.viewers.size >= LIMITS.viewers) return ws.close(4429, '操作的人太多了');
        this.viewers.add(ws); this.tell();
        ws.on('pong', () => { ws.dead = false; });
        ws.on('close', () => { this.viewers.delete(ws); if (Object.values(ws.held || {}).some(Boolean)) this.send('X'); this.tell(); });
        ws.on('message', raw => { ws.dead = false; let m; try { m = JSON.parse(raw); } catch (_error) { return; } if (m && typeof m === 'object') this.act(ws, m); });
    }
    close(why) {
        if (this.ended) return;
        this.ended = true;
        this.clear(); clearInterval(this.timer); clearInterval(this.beat); clearInterval(this.awake); clearTimeout(this.gone);
        if (cards.get(this.id) === this) cards.delete(this.id);
        for (const ws of this.viewers) ws.close(4410, why);
        this.ws?.close(); this.ws = null;
    }
}

const refuse = (socket, line) => { socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`); return true; };
/** HTTP 服务器的 upgrade 事件；不是这两条路径时返回 false。 */
function handleUpgrade(req, socket, head, { keys = require('./device-keys-repository'), publicUrl = require('./device-hello').getPublicUrl } = {}) {
    const path = String(req.url || '').split('?')[0];
    if (path === LINK) {
        const header = String(req.headers.authorization || '');
        socket.on('error', () => {});
        Promise.all([keys.authenticate(header.startsWith('Bearer ') ? header.slice(7).trim() : ''), publicUrl()]).then(([who, url]) => {
            if (!who || who.device.web) return refuse(socket, '401 Unauthorized');
            const id = who.device.id;
            if (!cards.has(id) && cards.size >= LIMITS.cards) return refuse(socket, '503 Service Unavailable');
            wss.handleUpgrade(req, socket, head, ws => {
                ws.on('error', () => {});
                // 等卡片先开口，理由见 device-gate.js
                const timer = setTimeout(() => ws.terminate(), LIMITS.authMs);
                ws.once('close', () => clearTimeout(timer));
                ws.once('message', first => {
                    clearTimeout(timer);
                    if (first[0] !== 0x48) return ws.terminate();
                    if (!cards.has(id)) cards.set(id, new Hid(id, url || `http://${req.headers.host}`, who.user?.username || ''));
                    cards.get(id).attach(ws);
                    cards.get(id).receive(first);
                });
            });
        }).catch(error => { console.error('[device] hid failed:', error.message); refuse(socket, '500 Internal Server Error'); });
        return true;
    }
    if (path !== VIEW) return false;
    if (!require('./agent-workspace-access').originMatches(req)) return refuse(socket, '403 Forbidden');
    wss.handleUpgrade(req, socket, head, ws => {
        ws.on('error', () => {});
        const timer = setTimeout(() => ws.close(4401, '没有收到口令'), LIMITS.authMs);
        ws.once('message', raw => {
            clearTimeout(timer);
            let m; try { m = JSON.parse(raw); } catch (_error) { m = null; }
            let pass = ''; const hid = m?.t === 'auth' && typeof m.token === 'string' && [...cards.values()].find(item => (pass = item.tickets.admit(m.token, item.viewers.size >= LIMITS.viewers)));
            if (!hid) return ws.close(4401, '请扫一下卡片上的二维码。\n链接只能用一次，转发的打不开。');
            if (pass === 'full') return ws.close(4429, '操作的人太多了，等有人离开再扫');
            if (pass !== m.token) ws.send(JSON.stringify({ t: 'pass', pass }));
            hid.join(ws);
        });
        ws.once('close', () => clearTimeout(timer));
    });
    return true;
}
/** 这个账号的卡片现在开着的键鼠遥控。 */
const mine = username => username ? [...cards.values()].filter(hid => hid.owner === username && hid.online).map(({ tickets, ssid }) => ({ token: tickets.ownerPass, ssid })) : [];
const closeAll = () => { for (const hid of [...cards.values()]) hid.close('服务器重启了'); };

module.exports = { handleUpgrade, mine, closeAll, typed, pack, cards, LIMITS };
