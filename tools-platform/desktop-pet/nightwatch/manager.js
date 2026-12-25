// 动态屏保控制器（Electron 主进程）：检测闲置，在每块显示器上铺开屏保窗口。桌面端与 PM2 子进程共用。
'use strict';
const electron = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { normalizeSettings, phaseFor, macDisplayBlocker, windowsDisplayBlocker } = require('./rules');
const { themes, scenes } = require('./art');
const { lockAddress, acquire, notify } = require('./lock');

const WINDOWS_STATE_SCRIPT = `Add-Type -Namespace N -Name S -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int s);'; $s = 0; [void][N.S]::SHQueryUserNotificationState([ref]$s); $s`;

const { version } = require('../../package.json');
const QUOTA_EVERY_MS = 60000, QUOTA_KEEP_MS = 15 * 60000;

function createNightwatch({ getLanguage = () => 'zh-CN', readQuota = null, directory = null, fast = false, log = () => {}, onChange = () => {} } = {}) {
    const { app, BrowserWindow, powerMonitor, screen } = electron;
    const home = directory || path.join(app.getPath('appData'), 'dragon-nightwatch');
    const settingsPath = path.join(home, 'settings.json'), address = lockAddress(home);
    let windows = [], phase = 'off', timer = null, retry = null, server = null, stopped = true;
    let manualSince = 0, pausedUntil = 0, locked = false, closeTimer = null;
    let agents = [], agentsAt = 0, quotaTriedAt = 0, quotaPending = false;
    let blocker = null, blockerAt = 0, blockerPending = false;

    // 每次读取文件：桌面端和 PM2 子进程共用一份设置，任何一边修改都立即生效
    function settings() {
        let raw = null;
        try { raw = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch (_) {}
        const value = normalizeSettings(raw);
        return fast ? { ...value, patrolMinutes: 3 / 60, deepExtraMinutes: 9 / 60 } : value;
    }
    function update(patch) {
        let raw = {};
        try { raw = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) || {}; } catch (_) {}
        try {
            fs.mkdirSync(home, { recursive: true });
            fs.writeFileSync(settingsPath, JSON.stringify({ ...raw, ...patch }, null, 2));
        } catch (error) { log(`设置保存失败：${error.message}`); }
        onChange();
    }

    function refreshBlocker(ignoredApps) {
        if (blockerPending || Date.now() - blockerAt < 5000) return;
        blockerPending = true;
        const mac = process.platform === 'darwin';
        const done = (error, stdout) => {
            blockerPending = false; blockerAt = Date.now();
            blocker = error ? null : mac ? macDisplayBlocker(stdout, ignoredApps) : windowsDisplayBlocker(stdout);
        };
        if (mac) execFile('/usr/bin/pmset', ['-g', 'assertions'], { timeout: 4000 }, done);
        else if (process.platform === 'win32') execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_STATE_SCRIPT], { timeout: 8000, windowsHide: true }, done);
        else done(null, '');
    }

    function evaluate() {
        const config = settings(), idle = powerMonitor.getSystemIdleTime();
        let next = 'off', shownIdle = idle;
        if (locked) manualSince = 0;
        else if (manualSince) {
            // 点菜单本身也是输入，留几秒把手拿开
            const elapsed = (Date.now() - manualSince) / 1000;
            if (elapsed - idle > 3.5) manualSince = 0;
            else { next = phaseFor(config.patrolMinutes * 60 + elapsed, config); shownIdle = elapsed; }
        } else if (config.enabled && Date.now() >= pausedUntil) {
            next = phaseFor(idle, config);
            if (next !== 'off') {
                // Windows 会把屏保窗口本身算作全屏应用，所以出场后不再检查
                if (process.platform !== 'win32' || phase === 'off') refreshBlocker(config.ignoredApps);
                if (phase === 'off' && (blockerPending || Date.now() - blockerAt > 15000)) next = 'off';   // 等检查结果再出场
                else if (blocker && (process.platform !== 'win32' || phase === 'off')) next = 'off';
            }
        }
        if (next === phase) return;
        log(`${phase} → ${next}（闲置 ${idle} 秒）`);
        const previous = phase;
        phase = next;
        if (next === 'off') leave();
        else if (previous === 'off') open(shownIdle, config);
        else send(shownIdle);
    }

    function send(idle) {
        const code = `window.nightwatchPhase && window.nightwatchPhase(${JSON.stringify(phase)}, ${Number(idle) || 0})`;
        for (const win of windows) if (!win.isDestroyed()) win.webContents.executeJavaScript(code).catch(() => {});
    }
    // 角落小字：时间在画面里自己走，这里只送版本和额度。额度读取较慢，先显示上一次的
    function sendInfo(targets = windows) {
        const info = settings().cornerInfo ? { version, agents: Date.now() - agentsAt < QUOTA_KEEP_MS ? agents : [] } : null;
        for (const win of targets) if (!win.isDestroyed()) win.webContents.executeJavaScript(`window.nightwatchInfo && window.nightwatchInfo(${JSON.stringify(info)})`).catch(() => {});
    }
    function refreshQuota() {
        if (!readQuota || quotaPending || phase !== 'patrol' || Date.now() - quotaTriedAt < QUOTA_EVERY_MS || !settings().cornerInfo) return;
        quotaPending = true; quotaTriedAt = Date.now();
        Promise.resolve().then(readQuota)
            .then(rows => { agents = Array.isArray(rows) ? rows : []; agentsAt = Date.now(); })
            .catch(error => log(`额度读取失败：${error.message}`))
            .finally(() => { quotaPending = false; if (phase !== 'off') sendInfo(); });
    }
    function closeWindows() {
        clearTimeout(closeTimer); closeTimer = null;
        for (const win of windows) if (!win.isDestroyed()) win.destroy();
        windows = [];
    }
    function leave() {
        send(0);
        clearTimeout(closeTimer);
        closeTimer = setTimeout(closeWindows, 600);
    }
    function open(idle, config) {
        closeWindows();
        const mac = process.platform === 'darwin';
        windows = screen.getAllDisplays().map((display, index) => {
            const win = new BrowserWindow({
                ...display.bounds, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, roundedCorners: false,
                resizable: false, movable: false, minimizable: false, maximizable: false, focusable: false, skipTaskbar: true, enableLargerThanScreen: true,
                title: getLanguage() === 'en-US' ? 'Animated Screen Saver' : '动态屏保',
                webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
            });
            win.setIgnoreMouseEvents(true);   // 从不拦截点击
            win.setAlwaysOnTop(true, 'screen-saver');
            // skipTransformProcessType：否则 macOS 会切换应用类型，让程序坞图标闪一下
            if (mac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
            win.webContents.on('did-finish-load', () => {
                if (win.isDestroyed() || phase === 'off') return;
                win.webContents.executeJavaScript(`window.nightwatchPhase(${JSON.stringify(phase)}, ${Number(idle) || 0})`).catch(() => {});
                sendInfo([win]);
                win.showInactive();
                win.setBounds(display.bounds);   // Windows 多屏缩放不同，显示后再校准一次
            });
            win.loadFile(path.join(__dirname, 'nightwatch.html'), { query: { index: String(index), lang: getLanguage() === 'en-US' ? 'en' : 'zh', scene: config.scene, theme: config.theme } })
                .catch(error => log(`画面加载失败：${error.message}`));
            return win;
        });
    }
    function reset() { if (phase !== 'off') { phase = 'off'; manualSince = 0; closeWindows(); } }

    let ticks = 0;
    function tick() {
        // 出场时每 0.2 秒看一次输入，平时每 2 秒一次
        if (phase !== 'off' || manualSince || fast || ++ticks % 10 === 0) {
            try { evaluate(); refreshQuota(); } catch (error) { log(error.message); }
        }
    }
    async function claim() {
        try { fs.mkdirSync(home, { recursive: true }); } catch (_) {}
        const acquired = await acquire(address, message => { if (message === 'now') manualSince = Date.now(); });
        if (stopped) { if (acquired) acquired.close(); return; }
        if (acquired) {
            server = acquired;
            timer = setInterval(tick, 200);
            log(`已就绪：${screen.getAllDisplays().length} 块屏幕，闲置 ${Math.round(settings().patrolMinutes * 60)} 秒开始屏保`);
            onChange();
        } else retry = setTimeout(claim, 30000);
    }
    const onLock = () => { locked = true; }, onUnlock = () => { locked = false; };

    function start() {
        if (!stopped) return;
        stopped = false;
        for (const name of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(name, reset);
        powerMonitor.on('lock-screen', onLock); powerMonitor.on('unlock-screen', onUnlock);
        claim();
    }
    function stop() {
        if (stopped) return;
        stopped = true;
        clearInterval(timer); clearTimeout(retry);
        for (const name of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(name, reset);
        powerMonitor.removeListener('lock-screen', onLock); powerMonitor.removeListener('unlock-screen', onUnlock);
        if (server) { server.close(); server = null; }
        phase = 'off';
        closeWindows();
    }

    function menu() {
        const t = (zh, en) => getLanguage() === 'en-US' ? en : zh, config = settings(), paused = Date.now() < pausedUntil;
        const duration = value => value % 60 ? t(`${value} 分钟`, `${value} min`) : t(`${value/60} 小时`, `${value/60} h`);
        const choices = (key, list) => list.map(value => ({ label: duration(value), type: 'radio', checked: config[key] === value, click: () => update({ [key]: value }) }));
        return [
            { label: t('闲置时自动启动', 'Start when idle'), type: 'checkbox', checked: config.enabled, click: item => update({ enabled: item.checked }) },
            { label: t('立即启动屏保', 'Start now'), click: () => { if (server) manualSince = Date.now(); else notify(address, 'now'); } },
            { label: paused ? t('结束暂停', 'Resume') : t('暂停 1 小时', 'Pause for 1 hour'), enabled: Boolean(server), click: () => { pausedUntil = paused ? 0 : Date.now() + 3600000; onChange(); } },
            { label: t('角落显示时间、版本和额度', 'Show time, version and quotas'), type: 'checkbox', checked: config.cornerInfo, click: item => { update({ cornerInfo: item.checked }); sendInfo(); } },
            { type: 'separator' },
            { label: t('启动等待时间', 'Start after'), submenu: choices('patrolMinutes', [1, 3, 5, 10, 15, 30]) },
            { label: t('屏保启动后调暗', 'Dim after'), submenu: choices('deepExtraMinutes', [5, 10, 30, 60, 180, 360]) },
            { label: t('屏保场景', 'Scene'), submenu: Object.entries(scenes).map(([key, scene]) => ({ label: t(scene.zh, scene.en), type: 'radio', checked: config.scene === key, click: () => update({ scene: key }) })) },
            { label: t('屏保配色', 'Palette'), submenu: Object.entries(themes).map(([key, theme]) => ({ label: t(theme.zh, theme.en), type: 'radio', checked: config.theme === key, click: () => update({ theme: key }) })) }
        ];
    }
    return { start, stop, menu, active: () => Boolean(server) };
}

module.exports = { createNightwatch };
