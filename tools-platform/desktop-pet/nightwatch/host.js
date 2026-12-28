// 由主服务（Node）带起屏保子进程。不单独占用 PM2 条目；任何失败都只记日志，不影响主服务。
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const { shouldHost } = require('./rules');

function startNightwatchHost({ env = process.env, platform = process.platform, log = message => console.log(`[nightwatch] ${message}`), readQuota = require('./quota').readBoundQuota, readActivity = require('./activity').readActivity } = {}) {
    if (!shouldHost(env, platform, process.versions.electron)) return null;
    let binary;
    try { binary = require('electron'); } catch (_) { binary = null; }
    if (typeof binary !== 'string') {
        log('未安装 Electron，跳过闲置屏保。需要时在 tools-platform 目录运行 npm install（不要加 --omit=dev）');
        return null;
    }
    const childEnv = { ...env };
    delete childEnv.ELECTRON_RUN_AS_NODE; delete childEnv.NODE_OPTIONS;
    let child = null, failures = 0, stopped = false;
    const launch = () => {
        const startedAt = Date.now();
        child = spawn(binary, [path.join(__dirname, 'runner.js')], { env: childEnv, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
        child.stderr.on('data', data => {
            for (const line of String(data).split('\n')) if (line.startsWith('[nightwatch]')) log(line.slice(13));
        });
        const asker = child;
        asker.on('message', async message => {
            if (message?.type === 'activity') {
                const value = await Promise.resolve().then(readActivity).catch(() => null);
                if (asker.connected) asker.send({ type: 'activity', rows: value }, () => {});
                return;
            }
            if (message?.type !== 'quota') return;
            let rows = [];
            try { rows = await readQuota(); } catch (error) { log(`额度读取失败：${error.message}`); }
            if (asker.connected) asker.send({ type: 'quota', rows }, () => {});
        });
        child.once('error', error => log(`启动失败：${error.message}`));
        child.once('close', code => {
            child = null;
            if (stopped) return;
            // 无图形会话等环境会反复失败，最多重试 3 次
            failures = Date.now() - startedAt > 60000 ? 1 : failures + 1;
            if (failures > 3) return log(`多次退出（${code}），本次不再重试`);
            setTimeout(() => { if (!stopped) launch(); }, 5000 * failures).unref();
        });
        // 不阻止主服务正常退出
        child.unref(); child.channel?.unref(); child.stderr.unref?.();
    };
    launch();
    const stop = () => { stopped = true; if (child) child.kill(); };
    process.once('exit', stop);
    return { stop, pid: () => child?.pid };
}

module.exports = { startNightwatchHost };
