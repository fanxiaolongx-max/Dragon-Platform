// 主进程侧：管理后端进程（Electron utilityProcess）——启动、日志、崩溃自动重启、优雅退出。
const { createRpc } = require('./rpc');

const DEFAULT_DELAYS = [1000, 2000, 5000, 10000];

function createLineSplitter(onLine) {
    let buffer = '';
    return chunk => {
        buffer += chunk.toString('utf8');
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, index).replace(/\r$/, '');
            buffer = buffer.slice(index + 1);
            if (line) onLine(line);
        }
        if (buffer.length > 64 * 1024) { onLine(buffer); buffer = ''; }
    };
}

/**
 * fork: (entry, args, options) => UtilityProcess（测试时可替换）
 * getBootPayload: async () => ({ vault }) 每次启动都会调用
 * onLog(kind, line): kind 为 'out' | 'error'
 * onStatus(status): 状态变化（写 runtime-status.json、刷新托盘）
 * onBootFailure(info): 进程在加载 server.js 之前就退出（utilityProcess 本身不可用）
 * onGiveUp(info): 短时间内连续崩溃，停止自动重启
 */
function createBackendSupervisor({
    fork, entry, env, handlers = {}, onEvent = () => {}, onStream = null, getBootPayload = async () => ({}),
    onLog = () => {}, onStatus = () => {}, onBootFailure = () => {}, onGiveUp = () => {},
    delays = DEFAULT_DELAYS, maxCrashes = 5, crashWindowMs = 120000, stopTimeoutMs = 3000,
    serviceName = 'Dragon Claw Backend', now = () => Date.now()
}) {
    let child = null;
    let rpc = null;
    let stopping = false;
    let restartTimer = null;
    let crashTimes = [];
    const exitWaiters = new Set();
    const stderrTail = [];
    const status = { state: 'idle', pid: null, starts: 0, restarts: 0, booted: false, startedAt: null, bootedAt: null, lastExit: null, everBooted: false };

    const publish = patch => { Object.assign(status, patch); try { onStatus({ ...status, stderrTail: stderrTail.slice(-20) }); } catch (_error) {} };
    const remember = line => { stderrTail.push(line); if (stderrTail.length > 50) stderrTail.shift(); };

    function start() {
        if (child) return child;
        clearTimeout(restartTimer);
        restartTimer = null;
        stopping = false;
        let proc;
        try {
            proc = fork(entry, [], { env, stdio: 'pipe', serviceName });
        } catch (error) {
            onLog('error', `[Backend] 无法创建后端进程：${error.stack || error.message || error}`);
            publish({ state: 'failed', lastExit: { code: null, reason: 'fork-failed', message: error.message || String(error), at: new Date(now()).toISOString() } });
            onBootFailure({ reason: 'fork-failed', error });
            return null;
        }
        child = proc;
        const startedAt = now();
        const thisRpc = createRpc({
            post: message => proc.postMessage(message),
            handlers,
            onEvent: (name, payload) => {
                if (name === 'host.booted') {
                    publish({ state: 'running', booted: true, everBooted: true, bootedAt: new Date(now()).toISOString(), pid: proc.pid });
                    onLog('out', `[Backend] 后端进程 pid=${proc.pid} 已启动（${now() - startedAt}ms），正在加载服务`);
                }
                onEvent(name, payload);
            },
            onStream,
            log: line => onLog('error', line)
        });
        rpc = thisRpc;
        publish({ state: 'starting', pid: null, booted: false, starts: status.starts + 1, startedAt: new Date(startedAt).toISOString() });

        proc.on('spawn', async () => {
            publish({ pid: proc.pid });
            onLog('out', `[Backend] 后端进程已创建 pid=${proc.pid}`);
            let payload = {};
            try { payload = await getBootPayload(); } catch (error) { onLog('error', `[Backend] 准备启动参数失败：${error.message || error}`); }
            try { proc.postMessage({ t: 'boot', payload }); } catch (error) { onLog('error', `[Backend] 无法发送启动参数：${error.message || error}`); }
        });
        proc.on('message', message => thisRpc.receive(message));
        if (proc.stdout) proc.stdout.on('data', createLineSplitter(line => onLog('out', `[Backend] ${line}`)));
        if (proc.stderr) proc.stderr.on('data', createLineSplitter(line => { remember(line); onLog('error', `[Backend] ${line}`); }));
        proc.on('exit', code => handleExit(proc, thisRpc, code));
        return proc;
    }

    function handleExit(proc, procRpc, code) {
        procRpc.close(`后端进程已退出（code=${code}）`);
        if (child !== proc) return;
        child = null;
        rpc = null;
        const wasBooted = status.booted;
        const exit = { code, reason: stopping ? 'stopped' : 'crashed', at: new Date(now()).toISOString(), uptimeMs: status.startedAt ? now() - Date.parse(status.startedAt) : 0 };
        for (const waiter of [...exitWaiters]) { try { waiter(exit); } catch (_error) {} }
        if (stopping) {
            onLog('out', `[Backend] 后端进程已退出（code=${code}）`);
            publish({ state: 'stopped', pid: null, booted: false, lastExit: exit });
            return;
        }
        onLog('error', `[Backend] 后端进程意外退出 code=${code}，运行了 ${Math.round(exit.uptimeMs / 1000)} 秒`);
        if (stderrTail.length) onLog('error', `[Backend] 最后的错误输出：\n${stderrTail.slice(-10).join('\n')}`);
        publish({ state: 'crashed', pid: null, booted: false, lastExit: exit });
        // 从未走到 server.js：utilityProcess 本身不可用，交给上层决定是否改用进程内模式
        if (!wasBooted && !status.everBooted) {
            const handled = onBootFailure({ reason: 'exit-before-boot', code, stderrTail: stderrTail.slice(-20) });
            if (handled) return;
        }
        const at = now();
        crashTimes = crashTimes.filter(time => at - time < crashWindowMs);
        crashTimes.push(at);
        if (crashTimes.length >= maxCrashes) {
            onLog('error', `[Backend] ${Math.round(crashWindowMs / 1000)} 秒内连续退出 ${crashTimes.length} 次，停止自动重启`);
            publish({ state: 'failed' });
            onGiveUp({ code, crashes: crashTimes.length, stderrTail: stderrTail.slice(-20) });
            return;
        }
        const delay = delays[Math.min(crashTimes.length - 1, delays.length - 1)];
        onLog('out', `[Backend] ${delay}ms 后自动重启后端（第 ${status.restarts + 1} 次）`);
        publish({ state: 'restarting', restarts: status.restarts + 1 });
        restartTimer = setTimeout(() => { restartTimer = null; start(); }, delay);
    }

    function waitForExit(timeoutMs) {
        return new Promise(resolve => {
            let timer = null;
            const done = exit => { exitWaiters.delete(done); if (timer) clearTimeout(timer); resolve(exit); };
            exitWaiters.add(done);
            if (timeoutMs) timer = setTimeout(() => done(null), timeoutMs);
        });
    }

    async function stop({ timeoutMs = stopTimeoutMs } = {}) {
        stopping = true;
        clearTimeout(restartTimer);
        restartTimer = null;
        const proc = child;
        if (!proc) { publish({ state: 'stopped' }); return null; }
        const exited = waitForExit(timeoutMs);
        try { proc.postMessage({ t: 'shutdown' }); } catch (_error) {}
        const exit = await exited;
        if (exit) return exit;
        onLog('error', `[Backend] 后端进程 ${timeoutMs}ms 内没有退出，强制结束`);
        const killed = waitForExit(2000);
        try { proc.kill(); } catch (_error) {}
        return killed;
    }

    // 退出应用时的同步兜底：不等待，直接结束
    function killNow() {
        stopping = true;
        clearTimeout(restartTimer);
        if (child) { try { child.kill(); } catch (_error) {} }
    }

    async function restart() {
        await stop();
        crashTimes = [];
        return start();
    }

    // 停止自动重启后，用户手动重试时清零计数
    function resetCrashes() { crashTimes = []; }

    return {
        start, stop, restart, killNow, resetCrashes, waitForExit,
        call: (method, args, options) => rpc ? rpc.call(method, args, options) : Promise.reject(Object.assign(new Error('后端进程未运行'), { code: 'BACKEND_DOWN' })),
        emit: (name, payload) => { if (rpc) rpc.emit(name, payload); },
        get rpc() { return rpc; },
        get pid() { return child ? child.pid : null; },
        get status() { return { ...status, stderrTail: stderrTail.slice(-20) }; },
        stderrTail: () => stderrTail.slice()
    };
}

module.exports = { createBackendSupervisor, createLineSplitter };
