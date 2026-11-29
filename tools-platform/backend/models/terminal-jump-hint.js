// Mac 局域网实验跳板机（Debian + 2222 labops）动态探测：
// - 仅在 macOS (darwin) 宿主环境下运行；Windows / Linux 宿主直接返回 { found: false }。
// - 优先通过 mDNS (debian.local) 动态解析 Debian 当前 IP（适配 DHCP 变更），结合本机网卡同网段判断与 TCP 端口探测选出正确 IP。
// - 若 mDNS 暂不可用且当前为非受限管理员，可兜底检测 ~/.ssh/config 中的局域网私有 IPv4（要求 2222 端口实测连通，避免误命中其它设备）。
'use strict';

const dns = require('dns').promises;
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const DEFAULT_JUMP_PORT = 2222;
const FALLBACK_SSH_PORT = 22;
const DEFAULT_JUMP_USER = 'labops';
const MDNS_CANDIDATE_HOSTS = ['debian.local', 'debian'];

function isPrivateIpv4(ip) {
    const parts = String(ip || '').trim().split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
}

function ipv4ToInt(ip) {
    const parts = String(ip || '').trim().split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    return (((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + parts[3]) >>> 0;
}

function sameIpv4Subnet(ip, localIface) {
    const target = ipv4ToInt(ip);
    const local = ipv4ToInt(localIface?.address);
    const mask = ipv4ToInt(localIface?.netmask);
    if (target === null || local === null || mask === null) return false;
    return ((target & mask) >>> 0) === ((local & mask) >>> 0);
}

function getLocalIpv4Interfaces(networkInterfaces = os.networkInterfaces) {
    const result = [];
    const map = networkInterfaces() || {};
    for (const entries of Object.values(map)) {
        for (const item of entries || []) {
            if (!item || item.internal) continue;
            if (item.family === 'IPv4' || item.family === 4) {
                if (item.address && item.netmask) {
                    result.push({ address: item.address, netmask: item.netmask });
                }
            }
        }
    }
    return result;
}

function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('timeout')), ms);
            timer.unref?.();
        })
    ]).finally(() => clearTimeout(timer));
}

function defaultProbeTcp(host, port, timeoutMs = 450) {
    return new Promise(resolve => {
        let settled = false;
        const finish = ok => {
            if (settled) return;
            settled = true;
            socket.destroy();
            resolve(ok);
        };
        const socket = net.connect({ host, port, timeout: timeoutMs });
        socket.once('connect', () => finish(true));
        socket.once('timeout', () => finish(false));
        socket.once('error', () => finish(false));
    });
}

function parsePrivateIpsFromSshConfig(content) {
    const ips = [];
    const seen = new Set();
    for (const rawLine of String(content || '').split(/\r?\n/)) {
        const line = rawLine.replace(/#.*$/, '').trim();
        const match = /^HostName\s+(\S+)$/i.exec(line);
        if (!match) continue;
        const ip = match[1].trim();
        if (isPrivateIpv4(ip) && !seen.has(ip)) {
            seen.add(ip);
            ips.push(ip);
        }
    }
    return ips;
}

function defaultReadSshConfig() {
    try {
        const configPath = path.join(os.homedir(), '.ssh', 'config');
        return fs.readFileSync(configPath, 'utf8');
    } catch (_error) {
        return '';
    }
}

async function resolveHostIpv4s(hostname, dnsLookup, timeoutMs) {
    try {
        const records = await withTimeout(dnsLookup(hostname, { all: true, family: 4 }), timeoutMs);
        return (Array.isArray(records) ? records : [])
            .map(r => (typeof r === 'string' ? r : r?.address))
            .filter(isPrivateIpv4);
    } catch (_error) {
        return [];
    }
}

function scoreCandidate(c) {
    const isMdns = String(c.source || '').startsWith('mdns:');
    if (c.port2222Open && c.sameSubnet) return isMdns ? 100 : 90;
    if (c.port2222Open) return isMdns ? 80 : 70;
    if (isMdns && c.port22Open && c.sameSubnet) return 60;
    if (isMdns && c.sameSubnet) return 50;
    if (isMdns && c.port22Open) return 40;
    if (isMdns) return 30;
    return 0;
}

async function detectJumpHint({
    platform = process.platform,
    allowLocalConfig = false,
    dnsLookup = dns.lookup,
    networkInterfaces = os.networkInterfaces,
    probeTcp = defaultProbeTcp,
    readSshConfig = defaultReadSshConfig,
    dnsTimeoutMs = 1500,
    tcpTimeoutMs = 450
} = {}) {
    if (platform !== 'darwin') {
        return { found: false, platform };
    }

    const localIfaces = getLocalIpv4Interfaces(networkInterfaces);
    const localIpSet = new Set(localIfaces.map(i => i.address));
    const candidates = new Map(); // ip -> { ip, source }
    const addCandidate = (ip, source) => {
        if (!isPrivateIpv4(ip) || localIpSet.has(ip) || candidates.has(ip)) return;
        candidates.set(ip, { ip, source });
    };

    for (const host of MDNS_CANDIDATE_HOSTS) {
        const ips = await resolveHostIpv4s(host, dnsLookup, dnsTimeoutMs);
        for (const ip of ips) addCandidate(ip, `mdns:${host}`);
        if (candidates.size > 0) break;
    }

    const evaluateCandidates = async list => Promise.all(list.map(async item => {
        const sameSubnet = localIfaces.some(iface => sameIpv4Subnet(item.ip, iface));
        const [port2222Open, port22Open] = await Promise.all([
            probeTcp(item.ip, DEFAULT_JUMP_PORT, tcpTimeoutMs),
            probeTcp(item.ip, FALLBACK_SSH_PORT, tcpTimeoutMs)
        ]);
        return { ...item, sameSubnet, port2222Open, port22Open };
    }));

    let evaluated = await evaluateCandidates([...candidates.values()]);

    // 若 mDNS 未解析到带 2222 端口的宿主，且允许读取本机 ~/.ssh/config，则兜底探查其中的私有 IPv4（仅采信 2222 端口连通者）
    if (allowLocalConfig && !evaluated.some(c => c.port2222Open)) {
        const extra = [];
        for (const ip of parsePrivateIpsFromSshConfig(readSshConfig())) {
            if (!localIpSet.has(ip) && !candidates.has(ip)) {
                const entry = { ip, source: 'ssh-config' };
                candidates.set(ip, entry);
                extra.push(entry);
            }
        }
        if (extra.length > 0) {
            evaluated = evaluated.concat(await evaluateCandidates(extra));
        }
    }

    const ranked = evaluated
        .map(item => ({ ...item, score: scoreCandidate(item) }))
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score);

    if (!ranked.length) {
        return { found: false, platform };
    }

    const best = ranked[0];
    return {
        found: true,
        platform,
        ip: best.ip,
        port: DEFAULT_JUMP_PORT,
        user: DEFAULT_JUMP_USER,
        source: best.source,
        sameSubnet: best.sameSubnet,
        port2222Open: best.port2222Open,
        port22Open: best.port22Open
    };
}

module.exports = {
    DEFAULT_JUMP_PORT,
    DEFAULT_JUMP_USER,
    detectJumpHint,
    isPrivateIpv4,
    sameIpv4Subnet,
    parsePrivateIpsFromSshConfig
};
