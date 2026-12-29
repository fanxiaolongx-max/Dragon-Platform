// 网页让 AI Passport 录音：开始、结束，录着的时候页面顶部有一条闪着红点的状态条。
// 入口有两处：对话输入框的“+”菜单（home/composer-controls.js）和 全局设置 › 硬件设备（shared/device-settings.js）。
// 数据来自 /api/device-keys/recording（backend/routes/device.js），只有本人的设备。
(function () {
    'use strict';
    if (window.ToolsDeviceRecorder) return;

    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const BUSY = ['waiting', 'recording', 'paused', 'stopping'];
    const FAST_MS = 1500, SLOW_MS = 30000;
    const view = { devices: [], shown: new Map(), bar: null, timer: 0, clock: 0, at: 0, listeners: new Set(), loading: null };

    const token = () => localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
    async function api(method, path, body) {
        const auth = token();
        const res = await fetch(`/api/device-keys${path}`, {
            method, cache: 'no-store', credentials: 'same-origin', body: body ? JSON.stringify(body) : undefined,
            headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }

    const active = device => BUSY.includes(device?.state);
    const time = seconds => {
        const s = Math.max(0, Math.floor(seconds || 0)), two = n => String(n).padStart(2, '0');
        return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
    };
    // 两次查询之间自己往前走，数字不会一跳一跳
    const secondsOf = device => (device.seconds || 0) + (device.state === 'recording' ? Math.min(3, (Date.now() - view.at) / 1000) : 0);

    /** 一句话说明现在怎样。 */
    function describe(device) {
        switch (device.state) {
        case 'waiting': return device.online ? L('正在叫设备开始录音…', 'Asking the device to start…') : L('设备没有联网或在休眠。按一下设备上的键叫醒它，一分钟内会自动开始', 'The device is asleep or offline. Press a key on it within a minute to start');
        case 'recording': return L(`正在录音 ${time(secondsOf(device))}`, `Recording ${time(secondsOf(device))}`);
        case 'paused': return L(`已录 ${time(device.seconds)}，设备在忙或断网，先停着，好了自动接着录`, `${time(device.seconds)} recorded. Paused while the device is busy or offline; it resumes by itself`);
        case 'stopping': return L('正在结束录音…', 'Ending the recording…');
        case 'done': return L(`录完了，共 ${time(device.seconds)}，总结好会出现在对话里`, `Done, ${time(device.seconds)}. The summary will appear as a chat`);
        case 'short': return L('录音太短，没有保存', 'Too short, not saved');
        case 'timeout': return L('设备没有回应，录音没有开始。请确认它开着并联网', 'The device did not answer, so nothing was recorded. Check that it is on and online');
        default: return '';
        }
    }

    function ensureStyle() {
        if (document.getElementById('tools-device-recorder-style')) return;
        const style = document.createElement('style');
        style.id = 'tools-device-recorder-style';
        style.textContent = `
.ndr-bar{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:9000;display:flex;flex-direction:column;gap:6px;max-width:calc(100vw - 24px)}
.ndr-row{display:flex;align-items:center;gap:10px;padding:8px 10px 8px 14px;border-radius:16px;background:#111827;color:#f9fafb;font-size:13px;line-height:1.5;box-shadow:0 6px 24px rgba(0,0,0,.28)}
.ndr-dot{flex:none;width:9px;height:9px;border-radius:50%;background:#6b7280}
.ndr-row[data-state=recording] .ndr-dot{background:#ff2d2d;animation:ndr-blink 1s steps(1) infinite}
.ndr-row[data-state=paused] .ndr-dot,.ndr-row[data-state=stopping] .ndr-dot{background:#ff2d2d}
.ndr-row[data-state=done] .ndr-dot{background:#22c55e}
.ndr-text{min-width:0;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.ndr-stop{flex:none;height:28px;padding:0 12px;border:0;border-radius:10px;background:#dc2626;color:#fff;font-size:12px;font-weight:700;cursor:pointer}
.ndr-stop.is-cancel{background:#374151}.ndr-stop:focus-visible{outline:2px solid #fff;outline-offset:2px}
@keyframes ndr-blink{50%{opacity:.2}}`;
        document.head.appendChild(style);
    }

    function draw() {
        // 结果只给在这个页面上看着它录的人看：刚打开网页时不冒出旧的
        const rows = view.devices.filter(device => active(device) || (view.shown.has(device.id) && describe(device)));
        for (const device of view.devices) {
            if (active(device)) view.shown.set(device.id, true);
            else if (!describe(device)) view.shown.delete(device.id);
        }
        if (!rows.length) { view.bar?.remove(); view.bar = null; return; }
        ensureStyle();
        if (!view.bar) {
            view.bar = document.createElement('div');
            view.bar.className = 'ndr-bar';
            view.bar.addEventListener('click', event => {
                const id = event.target.closest?.('[data-stop]')?.dataset.stop;
                if (id) set(id, false).catch(error => say(error.message));
            });
            document.body.appendChild(view.bar);
        }
        const keep = new Set(rows.map(device => device.id));
        [...view.bar.children].forEach(row => { if (!keep.has(row.dataset.id)) row.remove(); });
        for (const device of rows) {
            let row = [...view.bar.children].find(item => item.dataset.id === device.id);
            if (!row) {
                row = document.createElement('div');
                row.className = 'ndr-row';
                row.dataset.id = device.id;
                row.innerHTML = '<span class="ndr-dot" aria-hidden="true"></span><span class="ndr-text"></span><button type="button" class="ndr-stop"></button><span role="status" style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)"></span>';
                view.bar.appendChild(row);
            }
            const [, text, button, status] = row.children;
            text.textContent = `${device.name}：${describe(device)}`;
            if (row.dataset.state !== device.state) status.textContent = text.textContent;   // 读屏只在状态变化时念，不念秒数
            row.dataset.state = device.state;
            button.dataset.stop = device.id;
            button.hidden = !['waiting', 'recording', 'paused'].includes(device.state);
            button.textContent = device.state === 'waiting' ? L('取消', 'Cancel') : L('结束', 'Stop');
            button.classList.toggle('is-cancel', device.state === 'waiting');
        }
    }

    const say = text => window.DragonClawText?.toast?.(text);

    function changed() {
        draw();
        clearInterval(view.clock);
        view.clock = view.devices.some(device => device.state === 'recording') ? setInterval(draw, 500) : 0;
        view.listeners.forEach(listener => { try { listener(view.devices); } catch (_) { /* 别的页面自己的问题 */ } });
    }

    /** 查一次；录着的时候勤快，平时 30 秒一次（设备或别的网页也会开始、结束）。 */
    function refresh() {
        if (view.loading) return view.loading;
        clearTimeout(view.timer);
        view.loading = (async () => {
            let next = SLOW_MS;
            try {
                if (!token()) return view.devices;
                view.devices = (await api('GET', '/recording')).devices || [];
                view.at = Date.now();
                if (view.devices.some(device => device.state !== 'idle')) next = FAST_MS;
                else if (!view.devices.length) next = 0;   // 没有设备就不再查，打开菜单时再看
                changed();
            } catch (_) { if (view.devices.some(active)) next = FAST_MS * 2; }
            finally {
                view.loading = null;
                clearTimeout(view.timer);
                if (next && !(document.hidden && next === SLOW_MS)) view.timer = setTimeout(refresh, next);
            }
            return view.devices;
        })();
        return view.loading;
    }

    async function set(id, on) {
        const device = await api('POST', `/${encodeURIComponent(id)}/recording`, { on });
        if (view.loading) await view.loading.catch(() => {});
        view.devices = [...view.devices.filter(item => item.id !== id), device];
        view.at = Date.now();
        changed();
        clearTimeout(view.timer);
        view.timer = setTimeout(refresh, FAST_MS);
        return device;
    }

    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    window.addEventListener('tools:languagechange', draw);
    window.ToolsDeviceRecorder = {
        refresh, devices: () => view.devices, active, describe,
        start: id => set(id, true), stop: id => set(id, false),
        onChange(listener) { view.listeners.add(listener); return () => view.listeners.delete(listener); }
    };
    refresh();
})();
