// Dragon 浏览器 ↔ 后端 agent-browser 的 CDP 桥。
// 后端（agent-browser.js 的 createDesktopBrowser）照旧拿到 { id, webContents: { debugger, on, once, setZoomFactor }, close, ... }，
// 只是这些对象是代理：命令经 RPC 交给主进程里真正的 webContents.debugger 执行，事件再推回后端。

// ── 主进程侧 ────────────────────────────────────────────
function createBrowserServer({ getRpc, getController, log = () => {} }) {
    const handles = new Map();
    const emit = (name, payload) => { const rpc = getRpc(); if (rpc) rpc.emit(name, payload); };
    const handleOf = id => {
        const handle = handles.get(String(id));
        if (!handle) { const error = new Error('浏览器标签页已关闭'); error.code = 'BROWSER_TAB_CLOSED'; throw error; }
        return handle;
    };

    async function openPage(options) {
        const controller = getController();
        if (!controller || typeof controller.openAgentPage !== 'function') throw new Error('Dragon 浏览器不可用');
        const handle = await controller.openAgentPage({ ...(options || {}), revealReason: 'automatic' });
        const id = String(handle.id);
        handles.set(id, handle);
        const wc = handle.webContents;
        const dbg = wc.debugger;
        if (!dbg.isAttached()) dbg.attach('1.3');
        dbg.on('message', (_event, method, params) => emit('browser.cdp', { id, method, params }));
        wc.on('dom-ready', () => emit('browser.domReady', { id }));
        wc.once('destroyed', () => { handles.delete(id); emit('browser.destroyed', { id }); });
        handle.setOperatorHandler?.(action => {
            const rpc = getRpc();
            return rpc ? rpc.call('browser.operator', [id, action]).catch(() => {}) : undefined;
        });
        return { id };
    }

    return {
        handlers: {
            'browser.openPage': openPage,
            'browser.send': (id, method, params) => handleOf(id).webContents.debugger.sendCommand(method, params || {}),
            'browser.close': id => { const handle = handles.get(String(id)); if (handle) handle.close?.(); return true; },
            'browser.setOperatorState': (id, value) => { handleOf(id).setOperatorState?.(value); return true; },
            'browser.setZoom': (id, level) => { handleOf(id).webContents.setZoomFactor(level); return true; }
        },
        openCount: () => handles.size
    };
}

// ── 后端进程侧 ──────────────────────────────────────────
function createRemoteBrowserController({ rpc }) {
    const pages = new Map();

    function makeHandle(id) {
        const entry = { message: new Set(), domReady: new Set(), destroyed: new Set(), operator: null, gone: false };
        pages.set(id, entry);
        const ignore = () => {};
        const webContents = {
            debugger: {
                isAttached: () => true,
                attach() {},
                sendCommand: (method, params = {}) => rpc.call('browser.send', [id, method, params]),
                on(name, listener) { if (name === 'message') entry.message.add(listener); return this; }
            },
            on(name, listener) { if (name === 'dom-ready') entry.domReady.add(listener); return this; },
            once(name, listener) { if (name === 'destroyed') entry.destroyed.add(listener); return this; },
            setZoomFactor: level => { rpc.call('browser.setZoom', [id, level]).catch(ignore); },
            isDestroyed: () => entry.gone
        };
        return {
            id,
            webContents,
            close: () => { rpc.call('browser.close', [id]).catch(ignore); },
            setOperatorState: value => { rpc.call('browser.setOperatorState', [id, value]).catch(ignore); },
            setOperatorHandler: handler => { entry.operator = handler; }
        };
    }

    function onEvent(name, payload) {
        const entry = payload && pages.get(String(payload.id));
        if (!entry) return;
        if (name === 'browser.cdp') for (const listener of entry.message) listener({}, payload.method, payload.params);
        else if (name === 'browser.domReady') for (const listener of entry.domReady) listener();
        else if (name === 'browser.destroyed') {
            entry.gone = true;
            pages.delete(String(payload.id));
            for (const listener of entry.destroyed) listener();
        }
    }

    return {
        controller: { openPage: async options => makeHandle(String((await rpc.call('browser.openPage', [options || {}])).id)) },
        handlers: { 'browser.operator': (id, action) => { const entry = pages.get(String(id)); return entry && entry.operator ? entry.operator(action) : undefined; } },
        onEvent
    };
}

module.exports = { createBrowserServer, createRemoteBrowserController };
