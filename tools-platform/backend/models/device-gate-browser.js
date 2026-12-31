'use strict';
// 传送门用的浏览器：每次开一个全新的 Chrome，配置放临时目录，关掉就删，和 Dragon 浏览器的登录互不相干。
// 只能经给定的代理上网（device-gate-link.js），不能打开本机文件，不能下载和上传。
// 画面大小跟着看的人的屏幕走；动的时候送小图，停下来补一张清楚的。网页里的输入框在哪由 probe 报给看的人，手机才弹得出键盘。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const TABS = 8, STILL_MS = 280, DIALOG_MS = 60000;
const KEYS = { Enter: [13, '\r'], Backspace: [8], Tab: [9], Escape: [27], Delete: [46], ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40], Home: [36], End: [35], PageUp: [33], PageDown: [34] };
const COMMANDS = { a: 'selectAll', z: 'undo', y: 'redo' };
const ENGINES = { bing: 'https://www.bing.com/search?q=', google: 'https://www.google.com/search?q=', baidu: 'https://www.baidu.com/s?wd=' };
const WHY = [[/NAME_NOT_RESOLVED/, '找不到这个网址'], [/TIMED_OUT/, '连接超时'], [/CONNECTION_REFUSED|TUNNEL_CONNECTION_FAILED|PROXY/, '连不上这个网站'], [/CERT/, '这个网站的证书不受信任'], [/EMPTY_RESPONSE|CONNECTION_(RESET|CLOSED)/, '对方断开了连接']];
const clamp = (value, low, high) => Math.min(high, Math.max(low, Number(value) || 0));

/** 写成网址的变成网址；只要 http 和 https。没写协议的当 http：路由器、内网系统多半是它。 */
function address(text) {
    let value = String(text || '').trim();
    if (!value || value.length > 2000) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;
    try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch (_error) { return null; }
}
/** 地址栏里写的东西：像网址就打开，不像就搜索。 */
function locate(text, engine = 'bing') {
    const value = String(text || '').trim();
    if (!value || value.length > 2000) return null;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /^(javascript|data|file|chrome|about|blob|view-source|vbscript):/i.test(value)) return address(value);
    if (/^(\[[0-9a-f:.]+\]|localhost|[^\s/?#:@]+\.[^\s/?#:@.]{2,}|\d+(\.\d+){3}|[\w-]+(?=:\d+|\/))(:\d+)?([/?#]\S*)?$/i.test(value)) return address(value);
    return (ENGINES[engine] || ENGINES.bing) + encodeURIComponent(value);
}

/** 服务被强行结束时留下的临时资料：开它的进程已经不在了就删掉。 */
function sweep() {
    for (const name of fs.readdirSync(os.tmpdir())) {
        const pid = Number(/^dragon-gate-(\d+)-\w{6}$/.exec(name)?.[1]);
        if (!pid) continue;
        try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true }); }
    }
}

// 在网页里跑：输入框、下拉框、能自己滚动的块在哪，顶上和底下有没有固定不动的条。位置都是占画面的比例。
const PROBE = `(() => {
    const v = visualViewport, W = v.width, H = v.height, r4 = n => Math.round(n * 1e4) / 1e4;
    const box = e => { const r = e.getBoundingClientRect(), x = (r.left - v.offsetLeft) / W, y = (r.top - v.offsetTop) / H; return [x, y, r.width / W, r.height / H].map(r4); };
    const seen = b => b[2] > 0 && b[3] > 0 && b[0] < 1 && b[1] < 1 && b[0] + b[2] > 0 && b[1] + b[3] > 0;
    const kind = e => {
        if (!e || e.disabled || e.readOnly) return '';
        if (e.isContentEditable) return 'text';
        if (e.tagName === 'TEXTAREA') return 'area';
        if (e.tagName === 'SELECT') return 'select';
        if (e.tagName !== 'INPUT') return '';
        const m = (e.inputMode || '').toLowerCase();
        if (/^(numeric|decimal|tel)$/.test(m)) return m;
        return { text: 'text', search: 'search', email: 'email', url: 'url', tel: 'tel', number: 'decimal', password: 'password', date: 'text', time: 'text', '': 'text' }[e.type] || '';
    };
    let on = document.activeElement; while (on && on.shadowRoot && on.shadowRoot.activeElement) on = on.shadowRoot.activeElement;
    const fields = [], inner = [], all = document.querySelectorAll('input,textarea,select,[contenteditable]:not([contenteditable=false])');
    for (let i = 0; i < all.length && i < 500 && fields.length < 60; i++) { const k = kind(all[i]); if (!k) continue; const b = box(all[i]); if (seen(b)) fields.push(k === 'select' ? [...b, k, i] : [...b, k]); }
    const root = document.scrollingElement || document.documentElement, list = document.body ? document.body.getElementsByTagName('*') : [];
    for (let i = 0; i < list.length && i < 2500 && inner.length < 20; i++) { const e = list[i]; if (e.scrollHeight > e.clientHeight + 4 && e.clientHeight > 40 && e !== root && /auto|scroll/.test(getComputedStyle(e).overflowY)) { const b = box(e); if (seen(b)) inner.push(b); } }
    const bar = (y, top) => { let e = document.elementFromPoint(innerWidth / 2, y), edge = 0; for (; e && e !== root && e !== document.body; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') { const b = box(e); if (b[2] > .9 && b[3] < .4) edge = top ? b[1] + b[3] : 1 - b[1]; } } return r4(Math.max(0, edge)); };
    const f = kind(on);
    return { title: document.title.slice(0, 120), max: Math.max(0, root.scrollHeight - innerHeight), fields, inner, top: bar(2, true), foot: bar(innerHeight - 3, false),
        focus: f ? [...box(on), f] : on && on.tagName === 'IFRAME' ? [...box(on), 'frame'] : null, bg: getComputedStyle(document.body || root).backgroundColor };
})()`;

class GateBrowser {
    constructor({ proxy, onFrame, onState, onEvent = () => {} }) {
        Object.assign(this, { proxy, onFrame, onState, onEvent, child: null, ws: null, calls: new Map(), seq: 0, tabs: new Map(), active: null, nextTab: 1, dir: '', frame: null, probe: null, screen: { w: 390, h: 700, dpr: 2, mobile: true, dark: false }, dialog: null, waiting: [] });
    }
    get state() { const now = this.active; return { tab: now?.id || 0, url: now?.url || '', title: now?.title || '', loading: Boolean(now?.loading), failed: Boolean(now?.failed), why: now?.why || '', cert: now?.failed && now.cert || '', back: Boolean(now?.back), forward: Boolean(now?.forward), wide: Boolean(this.desktop), pw: (now?.size?.w || 0) / (now?.scale || 1), ph: (now?.size?.h || 0) / (now?.scale || 1), tabs: [...this.tabs.values()].map(({ id, url, title, loading }) => ({ id, url, title, loading })) }; }
    send(method, params = {}, sessionId = this.active?.session) {
        return new Promise((resolve, reject) => {
            if (this.ws?.readyState !== 1) return reject(new Error('浏览器已关闭'));
            const id = ++this.seq; this.calls.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        });
    }
    async start() {
        const exe = require('./agent-browser').findChrome();
        if (!exe) throw new Error('电脑上没有找到 Chrome');
        try { sweep(); } catch (_error) { /* 下次再清 */ }
        this.dir = fs.mkdtempSync(path.join(os.tmpdir(), `dragon-gate-${process.pid}-`));
        const container = process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
        const child = this.child = spawn(exe, [`--user-data-dir=${this.dir}`, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--headless=new',
            `--proxy-server=${this.proxy}`, '--proxy-bypass-list=<-loopback>', '--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
            '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--disable-component-extensions-with-background-pages', '--disable-client-side-phishing-detection', '--disable-domain-reliability', '--metrics-recording-only', '--no-pings', '--disable-smooth-scrolling', '--hide-scrollbars',
            '--disable-features=HttpsUpgrades,HttpsFirstBalancedMode,HttpsFirstBalancedModeAutoEnable,OptimizationHints,MediaRouter,Translate,InterestFeedContentSuggestions', '--mute-audio', '--force-device-scale-factor=2', '--window-size=1280,900', ...container, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
        child.once('exit', () => { this.ws?.terminate(); try { fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 }); } catch (_error) { /* 系统会清理临时目录 */ } });
        const url = await new Promise((resolve, reject) => {
            let text = ''; const timer = setTimeout(() => reject(new Error('浏览器启动超时')), 30000);
            child.stderr.on('data', part => { text = (text + part).slice(-8192); const match = /DevTools listening on (ws:\/\/\S+)/.exec(text); if (match) { clearTimeout(timer); resolve(match[1]); } });
            child.once('exit', () => { clearTimeout(timer); reject(new Error('浏览器没有启动')); });
            child.once('error', error => { clearTimeout(timer); reject(error); });
        });
        this.ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 });
        await new Promise((resolve, reject) => { this.ws.once('open', resolve); this.ws.once('error', reject); });
        this.ws.on('error', () => {});
        this.ws.on('message', raw => this.message(JSON.parse(raw)));
        this.ws.on('close', () => { clearInterval(this.looker); clearTimeout(this.stillTimer); for (const call of this.calls.values()) call.reject(new Error('浏览器已关闭')); this.calls.clear(); });
        this.agent = (await this.send('Browser.getVersion', {}, '')).userAgent;
        await this.send('Browser.setDownloadBehavior', { behavior: 'deny' }, '');
        const first = new Promise((resolve, reject) => { this.waiting.push(resolve); setTimeout(() => reject(new Error('浏览器启动超时')), 15000).unref(); });
        // 新开的页面先停住，设置好了再让它走
        await this.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'page' }] }, '');
        await first;
        this.looker = setInterval(() => this.look(), 250); this.looker.unref?.();
    }
    message(data) {
        if (data.id) { const call = this.calls.get(data.id); this.calls.delete(data.id); return void (data.error ? call?.reject(new Error(data.error.message)) : call?.resolve(data.result)); }
        const { method, params } = data, quiet = promise => promise.catch(() => {});
        if (method === 'Target.attachedToTarget') return void quiet(this.adopt(params));
        if (method === 'Target.detachedFromTarget') return void quiet(this.gone([...this.tabs.values()].find(item => item.session === params.sessionId)));
        const tab = [...this.tabs.values()].find(item => item.session === data.sessionId);
        if (!tab) return;
        if (method === 'Page.screencastFrame') {
            quiet(this.send('Page.screencastFrameAck', { sessionId: params.sessionId }, tab.session));
            if (tab !== this.active) return;
            // 补清楚画面时的截图会让它再送一张一样的，不理
            const m = params.metadata;
            if (params.data === tab.cast) return;
            tab.cast = params.data;
            // 也可能正好真的变了：再截一次，和上次一样就不送
            if (Date.now() - (tab.shotAt || 0) < 120 && Math.abs(m.scrollOffsetY - (this.frame?.head.y || 0)) < 1) return this.still(tab);
            // 没适配手机的网页会被整个缩小，点的位置要按缩小前的算
            if (m.pageScaleFactor && m.pageScaleFactor !== tab.scale) { tab.scale = m.pageScaleFactor; this.changed(); }
            this.dirty = true;
            this.show(Buffer.from(params.data, 'base64'), { x: m.scrollOffsetX, y: m.scrollOffsetY });
            this.still(tab);
        } else if (method === 'Page.javascriptDialogOpening') this.ask(tab, params);
        else if (method === 'Page.javascriptDialogClosed') { if (this.dialog?.tab === tab) { clearTimeout(this.dialog.timer); this.dialog = null; this.onEvent({ t: 'dialog' }); } }
        else if (method === 'Page.frameNavigated' && !params.frame.parentId) {
            const { unreachableUrl, url } = params.frame, real = unreachableUrl || (url === 'about:blank' ? '' : url);
            Object.assign(tab, { url: real, failed: Boolean(unreachableUrl), cert: '', title: '' }); if (unreachableUrl) quiet(this.explain(tab)); else tab.why = '';
            this.changed(); quiet(this.history(tab));
        } else if (method === 'Page.navigatedWithinDocument') quiet(this.history(tab));
        else if (method === 'Page.frameStartedLoading' && params.frameId === tab.target) { tab.loading = true; this.changed(); }
        else if (method === 'Page.frameStoppedLoading' && params.frameId === tab.target) { tab.loading = false; this.changed(); quiet(this.history(tab)); if (tab.failed) quiet(this.explain(tab)); }
    }
    changed() { this.onState(this.state); }
    show(jpeg, where, still = false) { this.frame = { jpeg, head: { tab: this.active.id, x: where.x || 0, y: where.y || 0, still } }; this.onFrame(this.frame); }

    // ---- 标签页 ----
    async adopt({ sessionId, targetInfo, waitingForDebugger }) {
        const run = () => waitingForDebugger && this.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
        if (targetInfo.type !== 'page') { await run(); return; }
        if (this.tabs.size >= TABS) { await run(); await this.send('Target.closeTarget', { targetId: targetInfo.targetId }, ''); return this.onEvent({ t: 'say', text: `最多开 ${TABS} 个标签页` }); }
        const from = [...this.tabs.values()].find(item => item.target === targetInfo.openerId);
        const tab = { id: this.nextTab++, target: targetInfo.targetId, session: sessionId, from: from?.id, url: '', title: '', loading: false, failed: false };
        this.tabs.set(tab.id, tab);
        // 停住的页面要等走起来才回话：先把设置都送过去，再让它走，最后一起等
        const ready = [this.send('Page.enable', {}, sessionId), this.send('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId).catch(() => {}), this.fit(tab)];
        void run();
        await Promise.all(ready);
        await this.pick(tab);
        this.waiting.splice(0).forEach(done => done(tab));
    }
    async gone(tab) {
        if (!tab) return;
        this.tabs.delete(tab.id);
        if (this.active !== tab) return this.changed();
        this.active = null; this.frame = null;
        const next = this.tabs.get(tab.from) || [...this.tabs.values()].pop();
        if (next) await this.pick(next); else await this.send('Target.createTarget', { url: 'about:blank' }, '');
    }
    async pick(tab) {
        const old = this.active;
        if (old === tab) return;
        this.active = tab; this.frame = null; this.probe = null; this.dirty = true; clearTimeout(this.stillTimer);
        if (old) await this.send('Page.stopScreencast', {}, old.session).catch(() => {});
        if (this.active !== tab) return;
        await this.send('Target.activateTarget', { targetId: tab.target }, '').catch(() => {});
        await this.fit(tab); await this.film(tab);
        this.changed(); await this.history(tab);
    }
    async history(tab) {
        const { currentIndex, entries } = await this.send('Page.getNavigationHistory', {}, tab.session), now = entries[currentIndex];
        const first = entries[0]?.url === 'about:blank' ? 1 : 0;
        Object.assign(tab, { url: now.url === 'about:blank' ? '' : now.url.startsWith('chrome-error:') ? tab.url : now.url, title: String(now.title).slice(0, 120), back: currentIndex > first, forward: currentIndex < entries.length - 1 });
        this.changed();
    }

    // ---- 画面 ----
    async fit(tab) {
        const { w, h, dpr, mobile, dark } = this.screen, send = (method, params) => this.send(method, params, tab.session);
        const wide = this.desktop && mobile, width = wide ? 1180 : w, height = wide ? Math.round(1180 * h / w) : h;
        tab.size = { w: width, h: height };
        const all = [send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: wide ? 1.5 : dpr, mobile: mobile && !wide }),
            send('Emulation.setTouchEmulationEnabled', { enabled: mobile && !wide, maxTouchPoints: 5 }),
            // 手机版网页要看浏览器标识里有没有 Android 和 Mobile；只改系统这一段，浏览器自己的名字照实写
            send('Emulation.setUserAgentOverride', { userAgent: mobile && !wide ? this.agent.replace(/\([^)]*\)/, '(Linux; Android 10; K)').replace(/ Safari\//, ' Mobile Safari/') : this.agent, acceptLanguage: 'zh-CN,zh,en' }),
            send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] })];
        await Promise.all(all);
    }
    film(tab) {
        const { w, h } = tab.size, scale = this.desktop && this.screen.mobile ? 1.5 : Math.min(this.screen.dpr, 2);
        return this.send('Page.startScreencast', { format: 'jpeg', quality: 55, maxWidth: Math.round(w * scale), maxHeight: Math.round(h * scale), everyNthFrame: 1 }, tab.session);
    }
    async resize({ w, h, dpr, mobile, dark }) {
        const next = { w: Math.round(clamp(w, 280, 2200)), h: Math.round(clamp(h, 200, 1600)), dpr: clamp(dpr, 1, 3), mobile: Boolean(mobile), dark: Boolean(dark) };
        if (JSON.stringify(next) === JSON.stringify(this.screen)) return;
        this.screen = next;
        await this.refit();
    }
    async refit() {
        const tab = this.active; if (!tab) return;
        await this.send('Page.stopScreencast', {}, tab.session).catch(() => {});
        await this.fit(tab); await this.film(tab); this.changed();
    }
    /** 画面停下来以后补一张清楚的。截图本身也可能带出一帧，内容没变就不再截。 */
    still(tab) {
        clearTimeout(this.stillTimer);
        this.stillTimer = setTimeout(async () => {
            if (tab !== this.active || !tab.url || this.dialog) return;
            const seen = this.frame;
            try {
                const where = await this.scrolled(tab), { data } = await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, optimizeForSpeed: true }, tab.session);
                tab.shotAt = Date.now();
                if (tab !== this.active || this.frame !== seen || data === tab.last) return;
                tab.last = data; this.show(Buffer.from(data, 'base64'), where, true);
            } catch (_error) { /* 下一帧再补 */ }
        }, STILL_MS);
        this.stillTimer.unref?.();
    }
    async scrolled(tab) { const { cssVisualViewport: v } = await this.send('Page.getLayoutMetrics', {}, tab.session); return { x: v.pageX, y: v.pageY }; }
    /** 画面变过才去看一次输入框和滚动的位置。 */
    async look() {
        const tab = this.active;
        if (!this.dirty || this.looking || this.dialog || !tab?.url) return;
        this.looking = true; this.dirty = false;
        try {
            const { result } = await this.send('Runtime.evaluate', { expression: PROBE, returnByValue: true, timeout: 1000 }, tab.session);
            const { title, ...found } = result.value || {}, text = JSON.stringify(found);
            if (typeof title === 'string' && title !== tab.title) { tab.title = title; this.changed(); }   // 网页自己改了标题
            if (tab === this.active && text !== JSON.stringify(this.probe) && text.length < 30000) { this.probe = found; this.onEvent({ t: 'probe', tab: tab.id, ...this.probe }); }
        } catch (_error) { /* 网页正在换 */ } finally { this.looking = false; }
    }
    /** 网页弹出的提示：交给看的人，没人理就按"取消"处理。 */
    ask(tab, { type, message, defaultPrompt }) {
        const answer = (accept, text) => this.send('Page.handleJavaScriptDialog', { accept, ...(text === undefined ? {} : { promptText: String(text).slice(0, 2000) }) }, tab.session).catch(() => {});
        if (type === 'beforeunload' || tab !== this.active) return answer(type === 'beforeunload');
        this.dialog = { tab, answer, event: { t: 'dialog', type, message: String(message).slice(0, 2000), text: defaultPrompt || '' }, timer: setTimeout(() => answer(type === 'alert'), DIALOG_MS) };
        this.onEvent(this.dialog.event);
    }

    // ---- 操作 ----
    async go(url, tab = this.active) {
        Object.assign(tab, { loading: true, failed: false, why: '', url }); this.changed();
        const { errorText } = await this.send('Page.navigate', { url }, tab.session);
        if (errorText && !/ABORTED/.test(errorText)) { tab.why = WHY.find(([match]) => match.test(errorText))?.[1] || '没有打开'; this.changed(); }
    }
    /** 打不开时从 Chrome 自己的提示页看原因。cert：ask = 证书不受信任但可以继续访问，no = 这个网站不许跳过。 */
    async explain(tab) {
        const { result: { value } } = await this.send('Runtime.evaluate', { expression: `({ code: document.querySelector('#error-code,.error-code')?.textContent || '', skip: Boolean(document.getElementById('proceed-link')) })`, returnByValue: true, timeout: 1000 }, tab.session);
        if (!tab.failed || !value?.code) return;
        tab.why = WHY.find(([match]) => match.test(value.code))?.[1] || tab.why;
        tab.cert = /CERT/.test(value.code) ? value.skip ? 'ask' : 'no' : ''; this.changed();
    }
    async evaluate(expression) { return (await this.send('Runtime.evaluate', { expression, returnByValue: true, userGesture: true, timeout: 1000 })).result.value; }
    async press(key, more = {}) {
        const [code, text] = KEYS[key] || [key.toUpperCase().charCodeAt(0)], it = { key, code: KEYS[key] ? key : `Key${key.toUpperCase()}`, windowsVirtualKeyCode: code, ...(text ? { text } : {}), ...more };
        await this.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...it });
        await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: it.key, code: it.code, windowsVirtualKeyCode: code });
    }
    /** 看的人送来的操作；坐标是画面里的比例 0..1。 */
    async act(m) {
        const tab = this.active;
        if (m.a === 'answer') return this.dialog?.answer(Boolean(m.ok), m.text);
        if (m.a === 'newtab') { if (this.tabs.size >= TABS) throw new Error(`最多开 ${TABS} 个标签页`); const made = new Promise(resolve => this.waiting.push(resolve)); await this.send('Target.createTarget', { url: 'about:blank' }, ''); const now = await made; if (m.url) await this.open(m, now); return; }
        if (m.a === 'closetab') { const it = this.tabs.get(m.id); if (it) await this.send('Target.closeTarget', { targetId: it.target }, ''); return; }
        if (m.a === 'tab') { const it = this.tabs.get(m.id); if (it) await this.pick(it); return; }
        if (!tab) return;
        const scale = tab.scale || 1, touch = this.screen.mobile && !this.desktop, x = clamp(m.x, 0, 1) * tab.size.w / scale, y = clamp(m.y, 0, 1) * tab.size.h / scale;
        if (m.a === 'go') return this.open(m, tab);
        if (m.a === 'back' || m.a === 'forward') {
            const { currentIndex, entries } = await this.send('Page.getNavigationHistory'), to = entries[currentIndex + (m.a === 'back' ? -1 : 1)];
            if (to && to.url !== 'about:blank') await this.send('Page.navigateToHistoryEntry', { entryId: to.id });
            else if (m.a === 'back' && this.tabs.has(tab.from)) await this.send('Target.closeTarget', { targetId: tab.target }, '');
            return;
        }
        // 相当于在 Chrome 的提示页上点"继续前往"：由它放行并记住这个网站，关掉传送门就忘掉
        if (m.a === 'trust') return tab.failed && tab.cert === 'ask' ? this.evaluate(`document.getElementById('proceed-link').click()`) : undefined;
        if (m.a === 'reload') return tab.failed ? this.go(tab.url) : this.send('Page.reload');
        if (m.a === 'stop') return this.send('Page.stopLoading');
        if (m.a === 'desktop') { this.desktop = Boolean(m.on); await this.refit(); return tab.url && this.send('Page.reload'); }
        if (m.a === 'tap') {
            if (touch) { await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
            else for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
        } else if (['down', 'up', 'move'].includes(m.a)) await this.send('Input.dispatchMouseEvent', { type: { down: 'mousePressed', up: 'mouseReleased', move: 'mouseMoved' }[m.a], x, y, button: m.a === 'move' && !m.held ? 'none' : m.right ? 'right' : 'left', buttons: m.a === 'down' || m.held ? 1 : 0, clickCount: m.a === 'move' ? 0 : clamp(m.n, 1, 3) });
        else if (m.a === 'drag') await this.send(touch ? 'Input.dispatchTouchEvent' : 'Input.dispatchMouseEvent', touch ? { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[m.p] || 'touchCancel', touchPoints: m.p === 'down' || m.p === 'move' ? [{ x, y }] : [] } : { type: 'mouseWheel', x, y, deltaX: clamp(m.dx, -2000, 2000), deltaY: 0 });
        else if (m.a === 'scroll') await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: clamp(m.dx, -4000, 4000), deltaY: clamp(m.dy, -4000, 4000) });
        else if (m.a === 'text') await this.send('Input.insertText', { text: String(m.text || '').slice(0, 5000) });
        else if (m.a === 'compose') { const text = String(m.text || '').slice(0, 500); await this.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }); }
        else if (m.a === 'erase') for (let i = clamp(m.n, 1, 200); i > 0; i--) await this.press('Backspace');
        else if (m.a === 'key' && COMMANDS[m.key] && m.mod) await this.press(m.key, { modifiers: process.platform === 'darwin' ? 4 : 2, commands: [COMMANDS[m.key]] });
        else if (m.a === 'key' && Object.hasOwn(KEYS, m.key)) await this.press(m.key, m.shift ? { modifiers: 8 } : {});
        else if (m.a === 'blur') await this.evaluate('document.activeElement?.blur()');
        else if (m.a === 'copy') { const text = await this.evaluate('String(getSelection()||"").slice(0,20000)'); return { t: 'copied', text: String(text || '') }; }
        else if (m.a === 'hold') {
            const hit = await this.evaluate(`(()=>{const e=document.elementFromPoint(${x},${y}),a=e&&e.closest('a[href]');return {url:a?a.href:'',text:((a||e)?.innerText||'').trim().slice(0,2000)}})()`);
            return { t: 'held', url: address(hit?.url) || '', text: String(hit?.text || '') };
        } else if (m.a === 'options') {
            const list = await this.evaluate(`(()=>{const e=document.querySelectorAll('input,textarea,select,[contenteditable]:not([contenteditable=false])')[${Math.trunc(clamp(m.i, 0, 500))}];return e?.tagName==='SELECT'?[...e.options].slice(0,300).map((o,i)=>[i,o.text.slice(0,100),o.selected,o.disabled]):null})()`);
            return list && { t: 'options', i: m.i, list };
        } else if (m.a === 'choose') await this.evaluate(`(()=>{const e=document.querySelectorAll('input,textarea,select,[contenteditable]:not([contenteditable=false])')[${Math.trunc(clamp(m.i, 0, 500))}];if(e?.tagName!=='SELECT')return;e.selectedIndex=${Math.trunc(clamp(m.n, 0, 300))};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        this.dirty = true;
    }
    async open(m, tab) { const url = locate(m.url, m.engine); if (!url) throw new Error('网址不对，只能打开 http 和 https'); await this.go(url, tab); }
    close() { this.ws?.terminate(); this.child?.kill(); const child = this.child; setTimeout(() => { if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, 3000).unref(); }
}

module.exports = { GateBrowser, address, locate };
