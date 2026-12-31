'use strict';
// 传送门：在手机或电脑上打开服务器里的浏览器，但网络用的是卡片连着的那个 Wi-Fi。
//   卡片   wss …/api/device/gate/link   用设备钥匙（只认真卡片，不认网页版）；连接方式见 device-gate-link.js
//   看的人 …/gate/#<口令> → wss …/api/gate/view，第一条消息交口令。口令在网址 # 后面，不会进服务器日志
//          二维码里的口令只能用一次：谁先打开就换成谁的通行证（{t:'pass'}，存在那台手机里，不进网址），卡片马上换新的二维码。
//          所以转发出去的网址打不开。没人扫时每分钟也换一次，拍下来的照片很快失效
//          登录了 DragonClaw 的主人打开 …/gate/ 就行，通行证用 GET /api/device-gate 取（只给这张卡片的主人）
// 送给看的人：文本 = {t:'state'|'probe'|'home'|'dialog'|'say'…}；画面 = 4 字节头长度 + JSON 头 + JPEG，收到后回 {a:'f'}
// 通行证 30 分钟到期，卡片关掉应用就作废。默认只能看，要在卡片上打开"可操作"才收操作。
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Link } = require('./device-gate-link');
const { GateBrowser } = require('./device-gate-browser');
const home = require('./device-gate-home');

const LINK = '/api/device/gate/link', VIEW = '/api/gate/view';
const LIMITS = { lifeMs: 30 * 60 * 1000, graceMs: 30 * 1000, viewers: 4, authMs: 5000, gates: 5, frames: 3, codeMs: 60 * 1000, oldCodeMs: 20 * 1000, passes: 50 };
const secret = () => crypto.randomBytes(16).toString('base64url');
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 16 * 1024 });
const gates = new Map();             // 卡片编号 → 传送门

class Gate {
    constructor(id, base, owner) {
        Object.assign(this, { id, base, owner, lead: null, code: secret(), codeAt: Date.now(), old: null, passes: new Set(), ownerPass: secret(), control: false, viewers: new Set(), info: {}, error: '', browser: null, starting: null, gone: null, endsAt: Date.now() + LIMITS.lifeMs, last: { down: 0, up: 0 } });
        this.link = new Link({
            onHello: ([, ssid = '', ip = '', gateway = '', dns = '']) => { this.info = { ssid, ip, gateway, dns }; this.tell(); },
            onToggle: () => { this.control = !this.control; this.tell(); void this.home(); }
        });
        this.timer = setInterval(() => this.tick(), 1000);
        this.beat = setInterval(() => { this.link.ping(); for (const ws of this.viewers) ws.ping(); }, 20000);
    }
    attach(ws) {
        clearTimeout(this.gone);
        this.link.attach(ws);
        this.showCode();
        this.tell();
        // 正常关应用发 1000；断网时等一会儿，回来接着用
        ws.on('close', code => { if (this.ended || this.link.ws) return; this.tell(); if (code === 1000) return this.close('卡片关掉了传送门'); clearTimeout(this.gone); this.gone = setTimeout(() => this.close('卡片断开了'), LIMITS.graceMs); });
        this.starting ||= this.start();
    }
    showCode() { this.link.send('L', 0, `${this.base}/gate/#${this.code}`); }
    /** 换新的二维码。没被用过的旧码再留一会儿：有人可能正举着手机在扫。 */
    newCode(used) { this.old = used ? null : { code: this.code, until: Date.now() + LIMITS.oldCodeMs }; this.code = secret(); this.codeAt = Date.now(); this.showCode(); }
    /** 口令换通行证；本来就是通行证时原样返回，都不是返回空；人满了返回 'full'，不浪费这个码。 */
    admit(token) {
        if (same(token, this.ownerPass) || [...this.passes].some(pass => same(token, pass))) return token;
        const old = this.old && Date.now() < this.old.until && same(token, this.old.code);
        if (!old && !same(token, this.code)) return '';
        if (this.viewers.size >= LIMITS.viewers) return 'full';
        if (old) this.old = null; else this.newCode(true);
        if (this.passes.size >= LIMITS.passes) this.passes.delete(this.passes.values().next().value);
        const pass = secret(); this.passes.add(pass); return pass;
    }
    async start() {
        const browser = new GateBrowser({ proxy: await this.link.listen(), onFrame: frame => this.show(frame), onState: () => this.tell(), onEvent: event => this.all(event) });
        this.browser = browser;
        try { await browser.start(); if (this.ended) return browser.close(); this.ready = true; if (this.lead) this.size(this.lead); this.tell(); } catch (error) { browser.close(); this.error = error.message; console.error('[device] gate browser:', error.message); this.tell(); }
    }
    // 看的人收到一张才算送到：网慢时跳过中间的，画面不会越落越远
    show(frame) {
        const head = Buffer.from(JSON.stringify(frame.head)), size = Buffer.alloc(4); size.writeUInt32BE(head.length);
        frame.packed ||= Buffer.concat([size, head, frame.jpeg]);
        for (const ws of this.viewers) this.feed(ws, frame);
    }
    feed(ws, frame) { if (ws.flying >= LIMITS.frames && Date.now() - ws.flewAt < 4000) { ws.next = frame; return; } ws.next = null; ws.flying = ws.flying >= LIMITS.frames ? 1 : ws.flying + 1; ws.flewAt = Date.now(); ws.send(frame.packed); }
    all(event) { const text = JSON.stringify(event); for (const ws of this.viewers) ws.send(text); }
    /** 收藏只给能操作的人看：只能看的人可能是陌生人。 */
    async home(who = this.viewers) {
        const marks = this.control ? await home.marks(this.id).catch(() => []) : [], news = await home.news().catch(() => []);
        const text = JSON.stringify({ t: 'home', marks, news, quote: home.quote(), max: home.MARKS });
        for (const ws of who) if (ws.readyState === 1) ws.send(text);
    }
    status() {
        return { t: 'state', online: this.link.online, ready: Boolean(this.ready), control: this.control, viewers: this.viewers.size, error: this.error, why: this.link.why, endsAt: this.endsAt, ...this.info, page: this.browser?.state || {},
            down: this.link.down - this.last.down, up: this.link.up - this.last.up, total: this.link.down + this.link.up, open: this.link.streams.size, waiting: this.link.queue.length };
    }
    tell() {
        const text = JSON.stringify(this.status());
        for (const ws of this.viewers) ws.send(text);
        const seen = `${this.viewers.size}${this.control}`;
        if (seen !== this.told || this.toldTo !== this.link.ws) { this.told = seen; this.toldTo = this.link.ws; this.link.send('V', 0, Buffer.from([this.viewers.size, this.control ? 1 : 0])); }
    }
    tick() {
        if (Date.now() > this.endsAt) return this.close('时间到了，请在卡片上重新打开');
        if (Date.now() - this.codeAt > LIMITS.codeMs) this.newCode(false);
        this.tell();
        this.last = { down: this.link.down, up: this.link.up };
    }
    join(ws) {
        if (this.viewers.size >= LIMITS.viewers) return ws.close(4429, '看的人太多了');
        this.viewers.add(ws); ws.flying = 0; this.tell(); void this.home([ws]);
        if (this.browser?.probe) ws.send(JSON.stringify({ t: 'probe', tab: this.browser.state.tab, ...this.browser.probe }));
        if (this.browser?.dialog) ws.send(JSON.stringify(this.browser.dialog.event));
        if (this.browser?.frame) this.show(this.browser.frame);
        ws.on('close', () => { this.viewers.delete(ws); this.yield(ws); this.tell(); });
        ws.on('message', raw => {
            let m; try { m = JSON.parse(raw); } catch (_error) { return; }
            if (!m || typeof m !== 'object') return;
            if (m.a === 'f') { ws.flying = Math.max(0, ws.flying - 1); if (ws.next) this.feed(ws, ws.next); return; }
            // 画面大小跟着正在操作的人；只有一个人时就跟着这个人
            if (m.a === 'away') { ws.screen = null; return this.yield(ws); }
            if (m.a === 'screen') { ws.screen = m; if (!this.lead) this.lead = ws; return this.size(ws); }
            if (!this.control || !this.browser) return ws.send(JSON.stringify({ t: 'say', text: '现在只能看。要操作，请在卡片上打开"可操作"' }));
            if (!this.ready) return ws.send(JSON.stringify({ t: 'say', text: '浏览器还在启动，请稍等' }));
            const reply = value => value && ws.readyState === 1 && ws.send(JSON.stringify(value));
            const failed = error => reply({ t: 'say', text: error.message });
            if (m.a === 'mark') return (m.on ? home.mark(this.id, m) : home.unmark(this.id, m.url)).then(() => this.home(), failed);
            if (m.a === 'go' || (m.a === 'newtab' && m.url)) this.link.used = true;
            if (this.lead !== ws && ws.screen) { this.lead = ws; this.size(ws); }
            // 按送来的顺序做：点了再打字，字不能跑到前面去。关网页弹出的提示不能排队，前一个操作可能正等着它
            if (m.a === 'answer') return void this.browser.act(m).catch(failed);
            const wait = ['go', 'back', 'forward', 'reload', 'trust'].includes(m.a) ? 50 : 2000;   // 打开网页要很久，后面的操作不等它
            this.doing = (this.doing || Promise.resolve()).then(() => { const work = this.browser.act(m).then(reply, failed); return Promise.race([work, new Promise(resolve => setTimeout(resolve, wait))]); });
        });
    }
    /** 走开了（关掉或切到后台）：画面大小改跟别人。 */
    yield(ws) { if (this.lead !== ws) return; this.lead = [...this.viewers].find(one => one !== ws && one.screen) || null; if (this.lead) this.size(this.lead); }
    size(ws) { if (this.lead === ws && this.ready && ws.screen) this.browser.resize(ws.screen).catch(() => {}); }
    close(why) {
        if (this.ended) return;
        this.ended = true;
        clearInterval(this.timer); clearInterval(this.beat); clearTimeout(this.gone);
        if (gates.get(this.id) === this) gates.delete(this.id);
        for (const ws of this.viewers) ws.close(4410, why);
        this.link.close(); this.browser?.close();
    }
}

const refuse = (socket, line) => { socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`); return true; };
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** HTTP 服务器的 upgrade 事件；不是这两条路径时返回 false。 */
function handleUpgrade(req, socket, head, { keys = require('./device-keys-repository'), publicUrl = require('./device-hello').getPublicUrl } = {}) {
    const path = String(req.url || '').split('?')[0];
    if (path === LINK) {
        const header = String(req.headers.authorization || '');
        socket.on('error', () => {});
        Promise.all([keys.authenticate(header.startsWith('Bearer ') ? header.slice(7).trim() : ''), publicUrl()]).then(([who, url]) => {
            if (!who || who.device.web) return refuse(socket, '401 Unauthorized');
            const id = who.device.id;
            if (!gates.has(id) && gates.size >= LIMITS.gates) return refuse(socket, '503 Service Unavailable');
            wss.handleUpgrade(req, socket, head, ws => {
                ws.on('error', () => {});
                // 等卡片先开口：跟着握手一起到的消息，卡片那边要到下一次有动静才看得到
                const timer = setTimeout(() => ws.terminate(), LIMITS.authMs);
                ws.once('close', () => clearTimeout(timer));
                ws.once('message', first => {
                    clearTimeout(timer);
                    if (first[0] !== 0x48) return ws.terminate();
                    hookExit();
                    if (!gates.has(id)) gates.set(id, new Gate(id, url || `http://${req.headers.host}`, who.user?.username || ''));
                    gates.get(id).attach(ws);
                    gates.get(id).link.receive(first);
                });
            });
        }).catch(error => { console.error('[device] gate failed:', error.message); refuse(socket, '500 Internal Server Error'); });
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
            let pass = ''; const gate = m?.t === 'auth' && typeof m.token === 'string' && [...gates.values()].find(item => (pass = item.admit(m.token)));
            if (!gate) return ws.close(4401, '请自己扫一下卡片上的二维码。\n链接只能用一次，转发的打不开。');
            if (pass === 'full') return ws.close(4429, '看的人太多了，等有人离开再扫');
            if (pass !== m.token) ws.send(JSON.stringify({ t: 'pass', pass }));
            gate.join(ws);
        });
        ws.once('close', () => clearTimeout(timer));
    });
    return true;
}
/** 这个账号的卡片现在开着的传送门。 */
const mine = username => username ? [...gates.values()].filter(gate => gate.owner === username && gate.link.online).map(({ ownerPass, info, control, endsAt }) => ({ token: ownerPass, ssid: info.ssid || '', control, endsAt })) : [];
const closeAll = () => { for (const gate of [...gates.values()]) gate.close('服务器重启了'); };
// 服务退出时把浏览器一起关掉，再按原来的信号退出（做法和 agent-browser.js 一样）
let hooked = false;
function hookExit() {
    if (hooked) return;
    hooked = true;
    process.once('exit', closeAll);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { closeAll(); if (process.listenerCount(signal) === 0) process.kill(process.pid, signal); });
}

module.exports = { handleUpgrade, mine, closeAll, gates, LIMITS };
