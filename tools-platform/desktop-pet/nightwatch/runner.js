// PM2 场景的 Electron 子进程入口：由 host.js 带起，随主服务启停。
'use strict';
const { app, Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const { createNightwatch } = require('./manager');

const log = message => { try { process.stderr.write(`[nightwatch] ${message}\n`); } catch (_) {} };
process.stderr.on('error', () => {});
if (process.platform === 'darwin') app.setActivationPolicy('accessory');   // 不占程序坞
app.setPath('userData', path.join(app.getPath('appData'), 'dragon-nightwatch', 'runtime'));
app.on('window-all-closed', () => {});   // 收起画面后继续待命
process.on('disconnect', () => app.quit());   // 主服务退出（含被强杀）时一起退出
if (process.send && !process.connected) app.quit();

let tray = null, nightwatch = null;
const language = () => /^zh/i.test(app.getLocale()) ? 'zh-CN' : 'en-US';
function refreshTray() {
    if (!nightwatch || !nightwatch.active()) return;
    if (!tray) {
        const mac = process.platform === 'darwin';
        tray = new Tray(mac ? nativeImage.createEmpty() : path.join(__dirname, '../../frontend/assets/icon-windows.ico'));
        if (mac) tray.setTitle('✦');
        tray.setToolTip(language() === 'zh-CN' ? '动态屏保' : 'Animated Screen Saver');
    }
    tray.setContextMenu(Menu.buildFromTemplate(nightwatch.menu()));
}
// 额度由主服务读取（与网页额度栏同一份），这里只收百分比
function ask(type, empty, timeoutMs) {
    return new Promise((resolve, reject) => {
        if (!process.connected) return resolve(empty);
        const done = message => { if (message?.type !== type) return; clearTimeout(timer); process.off('message', done); resolve(message.rows); };
        const timer = setTimeout(() => { process.off('message', done); reject(new Error('主服务没有回应')); }, timeoutMs);
        process.on('message', done);
        process.send({ type });
    });
}
const readQuota = () => ask('quota', [], 45000), readActivity = () => ask('activity', null, 10000);
app.whenReady().then(() => {
    nightwatch = createNightwatch({ getLanguage: language, readQuota, readActivity, fast: process.env.NIGHTWATCH_DEMO === '1', directory: process.env.NIGHTWATCH_DIR || null, log, onChange: refreshTray });
    nightwatch.start();
    setInterval(refreshTray, 60000);
});
app.on('before-quit', () => { if (nightwatch) nightwatch.stop(); });
