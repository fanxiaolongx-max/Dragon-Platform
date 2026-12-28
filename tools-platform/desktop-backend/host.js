// 桌面端后端进程入口（Electron utilityProcess）。
// 主进程 fork 本文件 → 收到 boot（含保险箱主密钥）→ 装好各类桥接 → require('../backend/server.js')。
// 后端在这里卡住或崩溃，不会冻结窗口 / 托盘，也不会带崩整个应用；主进程会自动拉起。
const { createRpc } = require('./rpc');
const { createBridgedFetch } = require('./fetch-bridge');
const { createRemoteBrowserController } = require('./browser-bridge');
const { REMOTE_MODULES } = require('./link');

const port = process.parentPort;
if (!port) {
    console.error('[BackendHost] 只能作为 Electron utilityProcess 运行');
    process.exit(2);
}

const log = (...args) => console.log('[BackendHost]', ...args);
const handlers = {};
let bridgedFetch = null;
let browserBridge = null;

const rpc = createRpc({
    post: message => port.postMessage(message),
    handlers,
    onEvent: (name, payload) => { if (browserBridge) browserBridge.onEvent(name, payload); },
    onStream: message => { if (bridgedFetch) bridgedFetch.onStream(message); },
    log
});
bridgedFetch = createBridgedFetch({ rpc });
browserBridge = createRemoteBrowserController({ rpc });
Object.assign(handlers, browserBridge.handlers);
handlers['nightwatch.quota'] = () => require('../desktop-pet/nightwatch/quota').readBoundQuota(); // 屏保角落的额度，只有名称和百分比
handlers['nightwatch.activity'] = () => require('../desktop-pet/nightwatch/activity').readActivity(); // 屏保的 Agent 活动，只有两个数字

// 主进程调用后端数据（只开放 link.js 清单里的方法）
const localModules = {
    'auth-sessions': () => require('../backend/models/auth-sessions-repository'),
    vault: () => require('../backend/models/password-vault').vault(),
    'promotions-desktop': () => require('../backend/models/platform-promotions-desktop')
};
handlers['module.call'] = (name, method, args) => {
    if (!REMOTE_MODULES[name] || !REMOTE_MODULES[name].includes(method)) throw new Error(`不允许调用 ${name}.${method}`);
    const target = localModules[name]();
    return target[method](...(Array.isArray(args) ? args : []));
};
handlers['backend.ping'] = () => ({ pid: process.pid, uptime: process.uptime(), memory: process.memoryUsage().rss });

// 与拆分前一致：未捕获的异常只记日志，不让整个后端退出
process.on('uncaughtException', error => {
    console.error('[Backend] Uncaught Exception:', error);
});
process.on('unhandledRejection', reason => {
    console.error('[Backend] Unhandled Rejection:', reason);
});

function configurePromotions() {
    const methods = ['status', 'sync', 'frame', 'open', 'listSiteScripts', 'putSiteScript', 'runSiteScript', 'runUivMacro', 'uivRun'];
    const controller = {};
    for (const method of methods) controller[method] = (...args) => rpc.call(`promotions.${method}`, args);
    // 推广画面是 JPEG：结构化克隆后变成 Uint8Array，转回 Buffer 让 express 按二进制发送
    controller.frame = async id => { const data = await rpc.call('promotions.frame', [id]); return data ? Buffer.from(data) : data; };
    require('../backend/models/platform-promotions-desktop').configureDesktopPromotions(controller);
    require('../backend/models/agent-browser').configureDesktopBrowser(browserBridge.controller);
}

function configureVault(payload) {
    const vault = require('../backend/models/password-vault');
    const key = payload && payload.vault;
    if (!key || !key.available) {
        vault.configureProtector(() => null); // 与系统密码库不可用时一致
        return;
    }
    vault.configureProtector(() => ({
        isEncryptionAvailable: () => true,
        getSelectedStorageBackend: () => key.backend || 'unknown',
        decryptString: () => {
            if (!key.plaintext) throw new Error('主进程没有解开保险箱密钥');
            return key.plaintext;
        },
        encryptString: () => { throw new Error('保险箱密钥需要在主进程生成，请重启 Dragon Claw'); }
    }));
}

function configureNetwork() {
    let utilityNet = null;
    try { utilityNet = require('electron').net; } catch (_error) { utilityNet = null; }
    const directNet = utilityNet && typeof utilityNet.fetch === 'function'
        ? (url, init) => utilityNet.fetch(url, init)
        : (url, init) => bridgedFetch.fetch(url, init);
    // 推广视频：大文件，直接在本进程用 Electron 网络栈下载（跟随系统代理），不经过主进程
    require('../backend/models/home-promo-videos').configurePromoVideoFetch(directNet);
    // 模型接口：交给主进程用专用会话分区执行（系统代理 / PAC / 可选跳过证书校验），与拆分前一致
    if (process.env.TOOLS_AI_DIRECT_FETCH !== '1') {
        require('../backend/models/ai-provider-client').configureUpstreamFetch((url, init = {}, options = {}) =>
            bridgedFetch.fetch(url, init, { verifySsl: options && options.verifySsl === true }));
    }
    // PDF 转图片需要隐藏窗口：转给主进程
    require('../backend/models/office/electron-raster').configureRemote((pdf, opts) => rpc.call('raster.run', [pdf, opts], { timeoutMs: 150000 }));
}

function forwardEvents() {
    require('../backend/models/desktop-language').events.on('change', language => rpc.emit('desktop.language', language));
    require('../backend/models/platform-logo-runtime').events.on('change', () => rpc.emit('desktop.logo', null));
}

let booted = false;
function boot(payload) {
    if (booted) return;
    booted = true;
    const started = Date.now();
    try {
        configureVault(payload);
        configureNetwork();
        configurePromotions();
        forwardEvents();
    } catch (error) {
        console.error('[BackendHost] 桥接初始化失败：', error);
        rpc.emit('host.error', { stage: 'bridge', message: error.message || String(error) });
    }
    rpc.emit('host.booted', { pid: process.pid, bridgeMs: Date.now() - started });
    log(`后端进程 pid=${process.pid} 已就绪，开始加载 server.js`);
    require('../backend/server.js');
}

// 保险：主进程意外消失（被强杀）时自行退出，避免孤儿后端继续占着端口和数据库，导致下次启动失败
const appPid = Number(process.env.TOOLS_APP_PID) || 0;
if (appPid) {
    setInterval(() => {
        try { process.kill(appPid, 0); }
        catch (error) {
            if (error && error.code === 'ESRCH') {
                console.error(`[BackendHost] 主进程 ${appPid} 已不存在，后端退出`);
                process.exit(0);
            }
        }
    }, 5000).unref();
}

port.on('message', event => {
    const message = event && event.data;
    if (!message || typeof message !== 'object') return;
    if (message.t === 'boot') { boot(message.payload || {}); return; }
    if (message.t === 'shutdown') {
        log('收到退出指令');
        // 给正在写的日志一点时间
        setTimeout(() => process.exit(0), 50);
        return;
    }
    rpc.receive(message);
});
