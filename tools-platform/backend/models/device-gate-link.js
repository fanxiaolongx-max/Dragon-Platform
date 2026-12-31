'use strict';
// 传送门的出口：卡片用一条 WebSocket 连上来，这里把很多条 TCP 连接合在它上面传，由卡片在它所在的网络里真正去连。
// 浏览器只能经本机的代理上网，代理只会把连接交给卡片：卡片不在线就失败，绝不改走服务器自己的网络。
//
// 每条消息是二进制：类型 1 字节、连接编号 1 字节、内容。
//   服务器 → 卡片  O 端口(2 字节)+地址：去连；D 内容；C 关闭；V 看的人数、能否操作；L 分享网址
//   卡片 → 服务器  K 连上了；C 关了（内容是原因，也用来回应服务器的 C）；D 内容；A 又收下多少字节(2 字节)；H 网络信息和最多几条连接（连上后先发它）；T 切换能否操作
// 卡片内存小：每条连接最多有 WINDOW 字节还没被收下，最多同时 STREAMS 条（卡片可以说得更少），多出来的在这里排队。
const http = require('http');
const net = require('net');
const { Duplex } = require('stream');

const WINDOW = 4096, CHUNK = 2048, STREAMS = 8, QUEUE_MAX = 200;
const IDLE_MS = 2000;                // 有人排队时，闲了这么久的连接让位（keep 里的端口不让，如 SSH）
const OPEN_MS = 15000, WAIT_MS = 45000;

class Stream extends Duplex {
    constructor(link, host, port) {
        super({ allowHalfOpen: false });
        Object.assign(this, { link, host, port, id: 0, connecting: true, room: WINDOW, left: null, after: null, usedAt: Date.now() });
        // 当成 net.Socket 用时会被调用的几个
        this.setTimeout = this.setNoDelay = this.setKeepAlive = () => this;
        this.ref = this.unref = () => this;
    }
    _read() {}
    _write(data, _encoding, done) { this.left = data; this.after = done; this.flush(); }
    flush() {
        if (this.connecting || !this.id) return;
        while (this.left?.length && this.room > 0) {
            const part = this.left.subarray(0, Math.min(CHUNK, this.room));
            if (!this.link.send('D', this.id, part)) return;
            this.left = this.left.subarray(part.length); this.room -= part.length; this.usedAt = Date.now();
        }
        if (this.left && !this.left.length) { const done = this.after; this.left = this.after = null; done(); }
    }
    _destroy(error, done) { this.link.closed(this); done(error); }
}

class Link {
    constructor({ onHello = () => {}, onToggle = () => {} } = {}) {
        Object.assign(this, { onHello, onToggle, ws: null, streams: new Map(), queue: [], closing: new Set(), next: 0, down: 0, up: 0, proxy: null, used: false, keep: new Set(), max: STREAMS, why: '' });
        this.timer = setInterval(() => this.tidy(), 500); this.timer.unref();
    }
    get online() { return this.ws?.readyState === 1; }
    attach(ws) {
        this.reset('卡片重新连接');
        const old = this.ws; this.ws = ws; old?.terminate();
        ws.isAlive = true;
        ws.on('pong', () => { ws.isAlive = true; });
        ws.on('message', raw => { ws.isAlive = true; if (this.ws === ws && raw.length >= 2) this.receive(raw); });
        ws.on('error', () => {});
        ws.on('close', () => { if (this.ws === ws) { this.ws = null; this.reset('卡片断开了'); } });
        this.pump();
    }
    send(type, id = 0, data = Buffer.alloc(0)) {
        if (!this.online) return false;
        this.ws.send(Buffer.concat([Buffer.from([type.charCodeAt(0), id]), Buffer.from(data)]));
        if (type === 'D') this.up += data.length;
        return true;
    }
    receive(raw) {
        const type = String.fromCharCode(raw[0]), id = raw[1], data = raw.subarray(2), stream = this.streams.get(id);
        if (type === 'H') { const parts = data.toString('utf8').split('\t'); this.max = Math.min(STREAMS, Math.max(1, Number(parts[5]) || STREAMS)); this.onHello(parts); return this.pump(); }
        if (type === 'T') return this.onToggle();
        if (type === 'C') {
            this.closing.delete(id);
            if (stream) {
                this.streams.delete(id); stream.id = 0;
                if (stream.connecting) this.why = data.toString('utf8') || '连不上';
                if (stream.connecting) stream.destroy(Object.assign(new Error(data.toString('utf8') || '连不上'), { code: 'GATE_REFUSED' }));
                else { stream.push(null); stream.end(); setTimeout(() => stream.destroy(), 1000).unref(); }
            }
            return this.pump();
        }
        if (!stream) return;
        stream.usedAt = Date.now();
        if (type === 'K') { stream.connecting = false; stream.emit('connect'); stream.flush(); }
        else if (type === 'D') { this.down += data.length; stream.push(Buffer.from(data)); }
        else if (type === 'A' && data.length === 2) { stream.room = Math.min(WINDOW, stream.room + data.readUInt16BE(0)); stream.flush(); }
    }
    open(host, port) {
        const stream = new Stream(this, host, port);
        // used：Chrome 一启动就会自己联系几个网站，还没人打开过网页时不放行，不占卡片的流量
        if (!this.online || !this.used || this.queue.length >= QUEUE_MAX) { process.nextTick(() => stream.destroy(new Error('卡片不在线'))); return stream; }
        stream.queuedAt = Date.now();
        this.queue.push(stream); this.pump();
        return stream;
    }
    pump() {
        this.queue = this.queue.filter(stream => !stream.destroyed);
        while (this.queue.length && this.online && this.streams.size + this.closing.size < this.max) {
            do this.next = this.next % 255 + 1; while (this.streams.has(this.next) || this.closing.has(this.next));
            const stream = this.queue.shift(), head = Buffer.alloc(2);
            head.writeUInt16BE(stream.port);
            stream.id = this.next; stream.usedAt = Date.now();
            this.streams.set(stream.id, stream);
            this.send('O', stream.id, Buffer.concat([head, Buffer.from(stream.host)]));
        }
    }
    closed(stream) {
        if (stream.id && this.streams.get(stream.id) === stream) {
            this.streams.delete(stream.id);
            if (this.send('C', stream.id)) this.closing.add(stream.id);   // 卡片回应以后编号才能再用
        }
        this.pump();
    }
    tidy() {
        const now = Date.now();
        for (const stream of this.streams.values()) if (stream.connecting && now - stream.usedAt > OPEN_MS) { this.why = '连接超时'; stream.destroy(new Error(this.why)); }
        for (const stream of [...this.queue]) if (now - stream.queuedAt > WAIT_MS) stream.destroy(new Error('排队太久'));
        if (!this.queue.length || this.streams.size + this.closing.size < this.max) return;
        const idle = [...this.streams.values()].filter(s => !s.connecting && !s.left && !this.keep.has(s.port) && now - s.usedAt > IDLE_MS).sort((a, b) => a.usedAt - b.usedAt)[0];
        idle?.destroy();
    }
    reset(why) {
        const all = [...this.streams.values(), ...this.queue];
        this.streams.clear(); this.queue = []; this.closing.clear();
        for (const stream of all) { stream.id = 0; stream.destroy(new Error(why)); }
    }
    ping() { if (!this.online) return; if (!this.ws.isAlive) return this.ws.terminate(); this.ws.isAlive = false; this.ws.ping(); }

    /** 只监听本机的代理；浏览器的每一条连接都从这里进来，再交给卡片。 */
    async listen() {
        // 明文网页连不上时，浏览器会把这一页显示出来；原因只来自卡片，仍然转义
        const page = why => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>没有打开</title><h2 style="font-family:sans-serif;margin:2em">没有打开：${String(why).replace(/[<>&]/g, '')}</h2>`;
        const fail = stream => { if (stream.writable) stream.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'); };
        this.proxy = http.createServer((req, res) => {
            let url; try { url = new URL(req.url); } catch (_error) { return res.writeHead(400).end(); }
            if (url.protocol !== 'http:') return res.writeHead(400).end();
            const headers = { ...req.headers }; delete headers['proxy-connection']; delete headers['proxy-authorization'];
            let target;
            try { target = http.request({ host: url.hostname, port: url.port || 80, path: url.pathname + url.search, method: req.method, headers: { ...headers, connection: 'close' },
                // 不能写 agent：写了（哪怕是 false）Node 就不理 createConnection，会从服务器自己的网络直接连出去
                createConnection: () => this.open(url.hostname.replace(/^\[|\]$/g, ''), Number(url.port) || 80) }); } catch (_error) { return res.writeHead(400).end(); }
            target.on('response', from => {
                // 网站给的状态和头可能不合规矩，写不出去就断开，不能让整个服务跟着退出
                try { res.writeHead(from.statusCode, from.statusMessage, from.rawHeaders); } catch (_error) { from.destroy(); return res.destroy(); }
                from.pipe(res); from.on('error', () => res.destroy()); });
            target.on('error', error => { if (res.headersSent) res.destroy(); else res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' }).end(page(error.message)); });
            res.on('close', () => target.destroy());
            req.pipe(target);
        });
        this.proxy.on('connect', (req, client, head) => {
            const match = /^(\[[0-9a-f:.]+\]|[^:]+):(\d+)$/i.exec(req.url || ''), port = Number(match?.[2]);
            client.on('error', () => {});
            if (!match || port < 1 || port > 65535) return fail(client);
            const stream = this.open(match[1].replace(/^\[|\]$/g, ''), port);
            let up = false;
            stream.once('connect', () => { up = true; client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); if (head.length) stream.write(head); client.pipe(stream); stream.pipe(client); });
            stream.on('error', () => up ? client.destroy() : fail(client));
            stream.on('close', () => up && client.end());
            client.on('close', () => stream.destroy());
        });
        // 明文的 WebSocket 也走 CONNECT，浏览器自己会这么做
        this.proxy.on('clientError', (_error, socket) => socket.destroy());
        await new Promise((resolve, reject) => { this.proxy.once('error', reject); this.proxy.listen(0, '127.0.0.1', resolve); });
        return `http://127.0.0.1:${this.proxy.address().port}`;
    }
    close() { clearInterval(this.timer); this.reset('已关闭'); this.ws?.close(); this.ws = null; this.proxy?.close(); this.proxy?.closeAllConnections(); }
}

module.exports = { Link, WINDOW, CHUNK, STREAMS };
