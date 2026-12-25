// 同一用户只允许一处出场：桌面端和 PM2 服务同时运行时，谁先占住本地套接字谁负责画面，另一方待命接替。
'use strict';
const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function lockAddress(directory, platform = process.platform) {
    if (platform !== 'win32') return path.join(directory, 'show.sock');
    return `\\\\.\\pipe\\dragon-nightwatch-${crypto.createHash('sha256').update(directory.toLowerCase()).digest('hex').slice(0, 16)}`;
}

/** 占用成功返回 server，已被占用返回 null。收到 "now" 表示另一方点了“立即启动屏保”。 */
function acquire(address, onMessage, retried = false) {
    return new Promise(resolve => {
        const server = net.createServer(socket => {
            socket.on('error', () => {});
            socket.setTimeout(2000, () => socket.destroy());
            socket.once('data', data => { onMessage(String(data).trim()); socket.end(); });
        });
        server.once('error', error => {
            if (error.code !== 'EADDRINUSE') return resolve(null);
            const probe = net.connect(address);
            probe.once('connect', () => { probe.destroy(); resolve(null); });
            probe.once('error', probeError => {
                // 进程被强杀会留下无人监听的套接字文件，清掉后重试一次
                if (retried || probeError.code !== 'ECONNREFUSED') return resolve(null);
                try { fs.unlinkSync(address); } catch (_) {}
                resolve(acquire(address, onMessage, true));
            });
        });
        server.listen(address, () => resolve(server));
    });
}

function notify(address, message) {
    const socket = net.connect(address, () => socket.end(message));
    socket.on('error', () => {});
}

module.exports = { lockAddress, acquire, notify };
