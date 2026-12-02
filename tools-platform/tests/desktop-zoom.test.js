// 桌面端主窗口缩放：默认按窗口大小自动适配（系统显示缩放很大时也能看全），手动缩放会记住，Ctrl+0 回到自动。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-zoom-'));
const statePath = path.join(sandbox, 'window-state.json');

// ── 假 electron ──
const handlers = {};
const screenEvents = new EventEmitter();
class FakeContents extends EventEmitter {
    constructor() { super(); this.zoom = 1; this.sent = []; this.mainFrame = {}; }
    setZoomFactor(value) { this.zoom = value; }
    getZoomFactor() { return this.zoom; }
    send(channel, payload) { this.sent.push([channel, payload]); }
    setVisualZoomLevelLimits() { return Promise.resolve(); }
    setWindowOpenHandler() {}
    getURL() { return ''; }
    isDestroyed() { return false; }
    reload() {}
}
let lastWindow = null;
class FakeWindow extends EventEmitter {
    constructor(options) { super(); this.options = options; this.size = [options.width, options.height]; this.webContents = new FakeContents(); lastWindow = this; }
    static fromWebContents(contents) { return lastWindow && lastWindow.webContents === contents ? lastWindow : null; }
    getContentSize() { return this.size; }
    isDestroyed() { return false; }
    isMaximized() { return false; }
    isFullScreen() { return false; }
    getBounds() { return { x: 0, y: 0, width: this.size[0], height: this.size[1] }; }
    getNormalBounds() { return this.getBounds(); }
    setMenu() {}
    loadURL() { return Promise.resolve(); }
    once() {}
    show() {}
    hide() {}
    isFocused() { return true; }
    focus() {}
}
const fakeElectron = {
    BrowserWindow: FakeWindow,
    BrowserView: class {},
    Menu: { buildFromTemplate: () => ({ popup() {} }) },
    ipcMain: { on: (name, fn) => { handlers[name] = fn; }, handle: (name, fn) => { handlers[name] = fn; } },
    screen: Object.assign(screenEvents, { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 680 } }), getAllDisplays: () => [] }),
    shell: { openExternal: () => Promise.resolve() },
    app: { getVersion: () => '0.0.0' }
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? fakeElectron : originalLoad.call(this, request, ...rest); };
const { createMainWindowController } = require('../desktop-main-window');
Module._load = originalLoad;

test.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

const lastZoomEvent = contents => contents.sent.filter(([channel]) => channel === 'desktop-window:zoom').at(-1)?.[1];
const flush = () => new Promise(resolve => setTimeout(resolve, 160));

async function openWindow(size) {
    fs.rmSync(statePath, { force: true });
    const controller = createMainWindowController({ getBaseUrl: () => 'http://127.0.0.1:3030', getIconPath: () => '', statePath, isQuitting: () => false, preloadPath: '' });
    controller.registerIpc();
    controller.open('/');
    const win = controller.window;
    win.size = size;
    win.webContents.emit('did-finish-load');
    return { controller, win, contents: win.webContents, ipc: action => handlers['desktop-window:zoom']({ sender: win.webContents }, { action }) };
}

test('auto mode shrinks the page to fit small windows (high Windows display scaling) and never enlarges', async () => {
    // 1920×1080 @ 150%：最大化后内容区约 1280×680 → 按高度 680/800 = 0.85
    const { win, contents } = await openWindow([1280, 680]);
    assert.equal(contents.zoom, 0.85);
    assert.deepEqual(lastZoomEvent(contents), { mode: 'auto', factor: 0.85, auto: 0.85 });

    // 1920×1080 @ 175%：约 1097×580 → 580/800 按 5% 取整为 70%
    win.size = [1097, 580];
    win.emit('resize');
    await flush();
    assert.equal(contents.zoom, 0.7);

    // 极小窗口也不低于 67%
    win.size = [900, 500];
    win.emit('resize');
    await flush();
    assert.equal(contents.zoom, 0.67);

    // 大屏：保持 100%，不自动放大
    win.size = [2560, 1400];
    win.emit('maximize');
    await flush();
    assert.equal(contents.zoom, 1);

    // 系统显示缩放改变后重算
    win.size = [1280, 680];
    screenEvents.emit('display-metrics-changed');
    await flush();
    assert.equal(contents.zoom, 0.85);
});

test('manual zoom via buttons or Ctrl+= / Ctrl+- sticks across resizes and restarts; Ctrl+0 returns to auto', async () => {
    const { win, contents, ipc } = await openWindow([1280, 680]);
    assert.equal(contents.zoom, 0.85);
    assert.deepEqual(ipc('in'), { mode: 'manual', factor: 0.9, auto: 0.85 });
    assert.equal(contents.zoom, 0.9);

    // 键盘：Ctrl + = 再放大一级；终端获得焦点时不拦截（留给终端调字号）
    let prevented = false;
    contents.emit('before-input-event', { preventDefault: () => { prevented = true; } }, { type: 'keyDown', key: '=', control: true, meta: true });
    assert.ok(prevented);
    assert.equal(contents.zoom, 1);
    contents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: '-', control: true, meta: true });
    assert.equal(contents.zoom, 0.9);

    // 手动模式下窗口变化不改缩放
    win.size = [1000, 560];
    win.emit('resize');
    await flush();
    assert.equal(contents.zoom, 0.9);

    // 记住手动缩放：重新打开窗口仍是 90%
    win.emit('close', { preventDefault() {} });
    const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    assert.deepEqual(saved.zoom, { mode: 'manual', factor: 0.9 });
    const reopened = createMainWindowController({ getBaseUrl: () => 'http://127.0.0.1:3030', getIconPath: () => '', statePath, isQuitting: () => false, preloadPath: '' });
    reopened.open('/');
    reopened.window.size = [1280, 680];
    reopened.window.webContents.emit('did-finish-load');
    assert.equal(reopened.window.webContents.zoom, 0.9);

    // Ctrl + 0：回到自动适配
    const { contents: c2 } = { contents: reopened.window.webContents };
    c2.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: '0', control: true, meta: true });
    assert.equal(lastZoomEvent(c2).mode, 'auto');
});
