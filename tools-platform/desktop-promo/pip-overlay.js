'use strict';
// 画中画镜像：Dragon 浏览器页面是原生 BrowserView，会盖住宿主网页里的小窗。
// 这里在它上面再放一小块视图，显示宿主网页同一位置的实时画面，并把鼠标操作转交回宿主网页处理。
const path = require('path');

const SHADOW = 14;          // 四周留白，用来画投影
const REFRESH_MS = 1000;
const FIRST_FRAME_MS = 600;

function createPipOverlay({ getHost, onEvent = () => {} }) {
    let view = null, ready = null, attachedTo = null, rect = null, timer = null, busy = false, epoch = 0;

    const usable = () => view && !view.webContents.isDestroyed();
    function ensureView() {
        if (usable()) return ready;
        const { BrowserView } = require('electron');
        view = new BrowserView({ webPreferences: { preload: path.join(__dirname, 'pip-overlay-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
        view.setBackgroundColor('#00000000');
        const wc = view.webContents;
        wc.setWindowOpenHandler(() => ({ action: 'deny' }));
        wc.on('will-navigate', event => event.preventDefault());
        wc.on('ipc-message', (event, channel, payload) => {
            if (event.senderFrame !== wc.mainFrame || channel !== 'dragon-pip:pointer' || !rect || !payload) return;
            if (!['down', 'move', 'up', 'cancel'].includes(payload.type) || ![payload.x, payload.y, payload.dx, payload.dy].every(Number.isFinite)) return;
            onEvent({ type: payload.type, x: payload.x, y: payload.y, dx: payload.dx, dy: payload.dy });
        });
        ready = wc.loadFile(path.join(__dirname, 'pip-overlay.html')).catch(() => {});
        return ready;
    }
    function detach() {
        if (view && attachedTo && !attachedTo.isDestroyed()) { try { attachedTo.removeBrowserView(view); } catch (_) { /* 宿主已关闭 */ } }
        attachedTo = null;
    }
    function place() {
        const host = getHost();
        if (!rect || !usable() || !host || host.isDestroyed()) return detach();
        const zoom = host.webContents.getZoomFactor() || 1;
        if (attachedTo !== host) { detach(); host.addBrowserView(view); attachedTo = host; }
        if (Math.abs(view.webContents.getZoomFactor() - zoom) > .001) view.webContents.setZoomFactor(zoom);
        view.setBounds({ x: Math.round((rect.x - SHADOW) * zoom), y: Math.round((rect.y - SHADOW) * zoom), width: Math.round((rect.width + SHADOW * 2) * zoom), height: Math.round((rect.height + SHADOW * 2) * zoom) });
        host.setTopBrowserView(view);
    }
    // 截的是宿主网页自己的画面，不含盖在上面的原生视图
    async function mirror() {
        const host = getHost();
        if (busy || !rect || !usable() || !host || host.isDestroyed()) return;
        busy = true;
        const zoom = host.webContents.getZoomFactor() || 1, area = rect;
        try {
            const image = await host.webContents.capturePage({ x: Math.round(area.x * zoom), y: Math.round(area.y * zoom), width: Math.round(area.width * zoom), height: Math.round(area.height * zoom) }, { stayHidden: true });
            // 拖动途中截到的位置已经过时，丢掉
            if (rect && rect.x === area.x && rect.y === area.y && !image.isEmpty() && usable()) await view.webContents.executeJavaScript(`DragonPip.paint(${JSON.stringify('data:image/jpeg;base64,' + image.toJPEG(85).toString('base64'))})`);
        } catch (_) { /* 下一次再试 */ } finally { busy = false; }
    }
    function hide() { epoch++; rect = null; clearInterval(timer); timer = null; detach(); }

    return {
        /** 传入宿主网页里的 CSS 坐标；首帧画好后才显示，避免闪一下空白。null 收起。 */
        async set(value) {
            if (!value) { hide(); return false; }
            const showing = Boolean(rect && attachedTo);
            rect = { x: value.x, y: value.y, width: value.width, height: value.height };
            if (showing) { place(); return true; }
            const current = ++epoch;
            await ensureView();
            if (current !== epoch) return false;
            let wait;
            await Promise.race([mirror(), new Promise(resolve => { wait = setTimeout(resolve, FIRST_FRAME_MS); })]);
            clearTimeout(wait);
            if (current !== epoch) return false;
            place();
            clearInterval(timer);
            timer = setInterval(mirror, REFRESH_MS);
            timer.unref?.();
            return true;
        },
        raise() { if (attachedTo && usable() && !attachedTo.isDestroyed()) attachedTo.setTopBrowserView(view); },
        hide,
        destroy() { hide(); if (usable()) view.webContents.close(); view = null; },
        get view() { return attachedTo ? view : null; }
    };
}

module.exports = { createPipOverlay, SHADOW };
