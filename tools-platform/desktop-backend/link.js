// 主进程访问后端数据的唯一入口（桌宠 token、Dragon 浏览器保险箱归属 / 密码、推广点击）。
// 进程内模式：直接 require 后端模块（与拆分前完全一致）；
// 独立进程模式：经 RPC 调用后端进程，主进程自己不打开任何后端数据库，避免两个进程抢 SQLite 锁。

// 后端进程里允许被主进程调用的方法（host.js 用同一份清单校验）
const REMOTE_MODULES = {
    'auth-sessions': ['getSession', 'saveSession'],
    vault: ['find', 'save', 'credentials', 'neverSave', 'setNeverSave', 'remove'],
    'promotions-desktop': ['recordCardClick']
};

let remoteCall = null;

/** 独立进程模式下由 electron-main 注册：call(name, method, args) → Promise */
function configureRemote(call) { remoteCall = typeof call === 'function' ? call : null; }
function isRemote() { return Boolean(remoteCall); }

function loadLocal(name) {
    if (name === 'auth-sessions') return require('../backend/models/auth-sessions-repository');
    if (name === 'vault') return require('../backend/models/password-vault').vault();
    if (name === 'promotions-desktop') return require('../backend/models/platform-promotions-desktop');
    throw new Error(`未知的后端模块：${name}`);
}

function proxy(name) {
    const target = {};
    for (const method of REMOTE_MODULES[name]) target[method] = (...args) => remoteCall(name, method, args);
    return target;
}

function module_(name) { return remoteCall ? proxy(name) : loadLocal(name); }

module.exports = {
    REMOTE_MODULES,
    configureRemote,
    isRemote,
    authSessions: () => module_('auth-sessions'),
    vault: () => module_('vault'),
    promotions: () => module_('promotions-desktop')
};
