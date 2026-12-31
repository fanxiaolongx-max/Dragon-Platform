'use strict';
// 卡片 VPN：在 Tailscale 里替卡片登记一台设备（出口节点），手机选它以后，连接由卡片在它所在的 Wi-Fi 里连出去。
//   手机 → Tailscale → 这台电脑上的 sing-box → 本机代理（device-gate-link.js）→ 卡片
// 不走本站的域名：Cloudflare 的条款不许拿它做 VPN。
//
//   卡片 wss …/api/device/vpn/link，消息格式和传送门一样，另有
//     服务器 → 卡片  S 状态(1 字节，见 STATES)+一句话；V 范围(1 字节，0 只有局域网，1 全部)；L 登录 Tailscale 的网址，空 = 不用登录
//     卡片 → 服务器  T 换范围
// 卡片关掉应用就停下 sing-box；登录信息留在 data/device-vpn/<卡片>，下次不用再登录。
//
// 手机碰得到什么（config 里的顺序就是规则的顺序）：
//   这台电脑自己、Tailscale 里的其他设备：一律拒绝
//   内网地址：只交给卡片，绝不走这台电脑所在的局域网；卡片不在就失败
//   外网地址：范围是"全部"时交给卡片；"只有局域网"时从这台电脑出去
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');
const { Link } = require('./device-gate-link');

const LINK = '/api/device/vpn/link';
const STATES = { starting: 0, login: 1, ready: 2, failed: 3 };
const LIMITS = { graceMs: 30 * 1000, helloMs: 5000, settleMs: 3000, cards: 3, retryMs: 3000, retryMaxMs: 60000 };
const KEEP = [22, 23, 3389, 5900];       // 人在用的长连接：闲着也不给别的连接让位
const NEVER = ['0.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '224.0.0.0/3', '::/127', '::ffff:0:0/96', '64:ff9b::/96', 'fe80::/10', 'fd7a:115c:a1e0::/48', 'ff00::/8'];
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 16 * 1024 });
const vpns = new Map();                  // 卡片编号 → VPN

const dataDir = () => path.join(process.env.TOOLS_DATA_DIR || path.join(__dirname, '../data'), 'device-vpn');
const program = () => [process.env.SING_BOX, '/opt/homebrew/bin/sing-box', '/usr/local/bin/sing-box', '/usr/bin/sing-box'].find(file => file && fs.existsSync(file));
const isIp = text => /^\d{1,3}(\.\d{1,3}){3}$/.test(text || '');

function config({ dir, port, all, dns, inbound }) {
    const names = isIp(dns) && dns !== '0.0.0.0';
    const lanNames = { domain_suffix: ['lan', 'local', 'home', 'internal', 'intranet', 'corp', 'home.arpa'], domain_regex: ['^[^.]+$'], server: 'card' };
    return {
        log: { level: 'info', timestamp: false },
        dns: {
            servers: [{ type: 'local', tag: 'here' }, ...(names ? [{ type: 'tcp', tag: 'card', server: dns, detour: 'card' }] : [])],
            rules: names && !all ? [lanNames] : [], final: names && all ? 'card' : 'here', strategy: all ? 'ipv4_only' : 'prefer_ipv4'
        },
        // inbound 只在测试里用
        ...(inbound ? { inbounds: [inbound] } : { endpoints: [{ type: 'tailscale', tag: 'phone', state_directory: dir, hostname: 'passport-card', advertise_exit_node: true, accept_routes: false }] }),
        outbounds: [{ type: 'http', tag: 'card', server: '127.0.0.1', server_port: port }, { type: 'direct', tag: 'here' }],
        route: {
            rules: [
                { port: 53, action: 'hijack-dns' },
                { ip_cidr: NEVER, action: 'reject' },
                { ip_is_private: true, network: 'tcp', outbound: 'card' },
                { ip_is_private: true, action: 'reject' },
                ...(all ? [{ network: 'tcp', outbound: 'card' }, { network: 'udp', action: 'reject' }] : [])
            ],
            final: all ? 'card' : 'here', default_domain_resolver: 'here'
        }
    };
}

class Vpn {
    constructor(id) {
        Object.assign(this, { id, all: false, info: {}, state: 'starting', text: '', url: '', child: null, gone: null, tries: 0, dir: path.join(dataDir(), crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 16)) });
        this.link = new Link({ onHello: parts => this.hello(parts), onToggle: () => { this.all = !this.all; this.tell(); this.restart(); } });
        this.link.used = true; this.link.keep = new Set(KEEP);
        this.eye = setInterval(() => this.look(), 1000);
        this.beat = setInterval(() => this.link.ping(), 20000);
    }
    attach(ws) {
        clearTimeout(this.gone);
        this.link.attach(ws);
        ws.on('close', code => { if (this.ended || this.link.ws) return; if (code === 1000) return this.close(); clearTimeout(this.gone); this.gone = setTimeout(() => this.close(), LIMITS.graceMs); });
    }
    hello([, ssid = '', ip = '', gateway = '', dns = '']) {
        const moved = !this.child || dns !== this.info.dns;
        this.info = { ssid, ip, gateway, dns };
        this.tell();
        if (moved) this.restart();
    }
    set(state, text = '', url = '') { if (this.state === state && this.text === text && this.url === url) return; Object.assign(this, { state, text, url }); this.tell(); }
    tell() {
        this.link.send('V', 0, Buffer.from([this.all ? 1 : 0]));
        this.link.send('L', 0, this.url);
        this.link.send('S', STATES[this.state], this.text);
    }
    /** 设置变了就重新开一个；登录信息在文件夹里，不用再登录。 */
    restart() {
        this.starting = (this.starting || Promise.resolve()).then(() => this.start()).catch(error => { console.error('[device] vpn:', error.message); this.set('failed', '没有启动起来'); });
        return this.starting;
    }
    async start() {
        clearTimeout(this.again);
        await this.stop();
        if (this.ended) return;
        const file = program();
        if (!file) return this.set('failed', '电脑上没有装 sing-box');
        this.proxy ||= Number(new URL(await this.link.listen()).port);
        await fs.promises.mkdir(this.dir, { recursive: true, mode: 0o700 }); await fs.promises.chmod(this.dir, 0o700);
        if (this.ended) return;
        const made = config({ dir: this.dir, port: this.proxy, all: this.all, dns: this.info.dns, inbound: module.exports.inbound });
        const child = this.child = spawn(file, ['run', '--disable-color', '-c', 'stdin'], { stdio: ['pipe', 'ignore', 'pipe'], cwd: this.dir });
        child.done = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
        child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify(made));
        let left = '';
        child.stderr.on('data', part => { const lines = (left + part).split('\n'); left = lines.pop().slice(-4000); for (const line of lines) this.read(line); });
        this.startedAt = 0; this.set('starting');
        child.done.then(() => {
            if (this.child !== child) return;
            this.child = null;
            if (this.ended) return;
            this.set('failed', '停下来了，正在重试');
            this.again = setTimeout(() => this.restart(), Math.min(LIMITS.retryMaxMs, LIMITS.retryMs * 2 ** this.tries++));
        });
    }
    /** 日志里可能有访问过的地址，不往外写，只看状态。 */
    read(line) {
        const url = /https:\/\/login\.tailscale\.com\/[\w/-]+/.exec(line)?.[0];
        if (url) { this.waiting = this.account(); return this.set('login', '', url); }
        if (/sing-box started/.test(line)) { this.startedAt = Date.now(); this.waiting = null; }
    }
    /** 登录信息的指纹；没登录时是空的。sing-box 不报告登录好了没有，只能看它存下来的文件。 */
    account() {
        try {
            const saved = JSON.parse(fs.readFileSync(path.join(this.dir, 'tailscaled.state'), 'utf8')), text = key => Buffer.from(saved[key] || '', 'base64').toString('utf8');
            const profile = text(text('_current-profile'));
            return JSON.parse(profile).Config?.UserProfile?.ID ? crypto.createHash('sha256').update(profile).digest('hex') : '';
        } catch (_error) { return ''; }
    }
    /** 没要求登录，或者要求以后登录信息变了，就是好了。 */
    look() {
        if (!this.child || !this.startedAt || !['starting', 'login'].includes(this.state) || Date.now() - this.startedAt < LIMITS.settleMs) return;
        const now = module.exports.inbound ? 'test' : this.account();
        if (now && now !== this.waiting) { this.tries = 0; this.set('ready'); }
    }
    async stop() {
        const child = this.child; this.child = null;
        if (!child) return;
        child.kill('SIGTERM');
        const hard = setTimeout(() => child.kill('SIGKILL'), 4000);
        await child.done; clearTimeout(hard);
    }
    close() {
        if (this.ended) return;
        this.ended = true;
        clearInterval(this.beat); clearInterval(this.eye); clearTimeout(this.gone); clearTimeout(this.again);
        if (vpns.get(this.id) === this) vpns.delete(this.id);
        this.link.close();
        this.child?.kill('SIGTERM');
    }
}

const refuse = (socket, line) => { socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\n\r\n`); return true; };
function handleUpgrade(req, socket, head, { keys = require('./device-keys-repository') } = {}) {
    if (String(req.url || '').split('?')[0] !== LINK) return false;
    const header = String(req.headers.authorization || '');
    socket.on('error', () => {});
    keys.authenticate(header.startsWith('Bearer ') ? header.slice(7).trim() : '').then(who => {
        if (!who || who.device.web) return refuse(socket, '401 Unauthorized');
        const id = who.device.id;
        if (!vpns.has(id) && vpns.size >= LIMITS.cards) return refuse(socket, '503 Service Unavailable');
        wss.handleUpgrade(req, socket, head, ws => {
            ws.on('error', () => {});
            const timer = setTimeout(() => ws.terminate(), LIMITS.helloMs);
            ws.once('close', () => clearTimeout(timer));
            ws.once('message', first => {
                clearTimeout(timer);
                if (first[0] !== 0x48) return ws.terminate();
                hookExit();
                if (!vpns.has(id)) vpns.set(id, new Vpn(id));
                vpns.get(id).attach(ws);
                vpns.get(id).link.receive(first);
            });
        });
    }).catch(error => { console.error('[device] vpn failed:', error.message); refuse(socket, '500 Internal Server Error'); });
    return true;
}
const closeAll = () => { for (const vpn of [...vpns.values()]) vpn.close(); };
let hooked = false;
function hookExit() {
    if (hooked) return;
    hooked = true;
    process.once('exit', closeAll);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { closeAll(); if (process.listenerCount(signal) === 0) process.kill(process.pid, signal); });
}

module.exports = { handleUpgrade, closeAll, config, Vpn, vpns, LIMITS, STATES, inbound: null };
