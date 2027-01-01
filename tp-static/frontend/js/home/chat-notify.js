// 系统通知：离开页面（切到别的标签页 / 窗口）时，对话答完、出错或有操作等你审批就弹一条系统通知，点它回到那个对话。
// - 默认不开，账号菜单里有开关；第一次遇到较长的回复时问一次。开关跟着账号走，浏览器授权按设备各自给。
// - 消息来自 GET /api/ai/notices 长连接（backend/models/chat-notices.js），不受后台标签页的定时器降频影响；
//   多个标签页用 Web Locks 只留一个连接。只要有一个平台页面正在前台就不弹。
// - 桌面 Agent（Codex 等）只看离开时正打开、且还在运行的那个会话。
// - 系统通知只在 https 或本机地址下可用；手机浏览器不支持网页直接弹，入口不显示。
(function () {
    'use strict';
    if (window.ChatNotify) return;
    const PREF_KEY = 'dc_notify';          // 'on' | 'off'；没有值 = 还没问过
    const FOCUS_KEY = 'dc_notify_focus';   // 正在前台的页面：{ tab, at }
    const FOCUS_BEAT_MS = 15000, FOCUS_STALE_MS = 40000;
    const ASK_AFTER_MS = 15000;
    const AGENT_POLL_MS = 15000;
    const tab = Math.random().toString(36).slice(2);
    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
    const write = (key, value) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* 隐私模式 */ } };
    const token = () => read('tools_token') || (() => { try { return sessionStorage.getItem('tools_token'); } catch { return null; } })();
    const account = () => `${read('tools_user') || ''}:${read('tools_tenant_id') || ''}`;

    const supported = () => 'Notification' in window && window.isSecureContext && Boolean(navigator.locks) && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const denied = () => supported() && Notification.permission === 'denied';
    const enabled = () => supported() && Notification.permission === 'granted' && read(PREF_KEY) === 'on';
    let requesting = null;
    let wantedEnable = false;
    const pending = () => Boolean(requesting);

    // ── 是否有平台页面在前台 ──
    const focused = () => document.visibilityState === 'visible' && document.hasFocus();
    function markFocus() {
        if (focused()) write(FOCUS_KEY, JSON.stringify({ tab, at: Date.now() }));
        else {
            try { if (JSON.parse(read(FOCUS_KEY) || '{}').tab === tab) write(FOCUS_KEY, null); } catch { write(FOCUS_KEY, null); }
        }
    }
    function anyFocused() {
        if (focused()) return true;
        try {
            const mark = JSON.parse(read(FOCUS_KEY) || 'null');
            return Boolean(mark && mark.tab !== tab && Date.now() - mark.at < FOCUS_STALE_MS);
        } catch { return false; }
    }

    // ── 弹出 ──
    function goto(target) {
        window.focus();
        window.DragonWindow?.show?.();
        if (window.HomeToolFrame?.isOpen?.()) window.HomeToolFrame.close();
        if (target.agent) window.HomeDesktopAgents?.open?.(target.agent);
        else if (target.sessionId) window.DragonClaw?.openChat?.(target.sessionId);
    }
    function show(notice) {
        if (!enabled() || anyFocused()) return null;
        const heading = { done: L('回复完成', 'Reply ready'), error: L('回复出错', 'Reply failed'), approval: L('等你审批', 'Approval needed') }[notice.kind];
        if (!heading) return null;
        const body = [notice.title, notice.text].filter(Boolean).join('\n');
        let popup;
        try {
            popup = new Notification(`${heading} · Dragon Claw`, {
                body, icon: './tp-static/frontend/assets/icon.png', tag: `dc-${notice.kind}-${notice.runId || notice.sessionId}`, requireInteraction: notice.kind === 'approval'
            });
        } catch { return null; }
        popup.onclick = () => { popup.close(); goto(notice); };
        return popup;
    }

    // ── 长连接 ──
    let running = null, cursor = { boot: '', id: 0 };
    async function readStream(signal) {
        const res = await fetch(`/api/ai/notices?boot=${encodeURIComponent(cursor.boot)}&since=${cursor.id}`, { cache: 'no-store', credentials: 'same-origin', signal, headers: token() ? { Authorization: `Bearer ${token()}` } : {} });
        if (!res.ok || !res.body) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            const lines = (buffer + value).split('\n');
            buffer = lines.pop();
            for (const line of lines) {
                let event;
                try { event = JSON.parse(line); } catch { continue; }
                if (event.boot) { if (event.boot !== cursor.boot) cursor = { boot: event.boot, id: event.id }; continue; }
                if (!event.kind) continue;
                cursor.id = Math.max(cursor.id, event.id);
                show(event);
            }
        }
    }
    function pause(ms, signal) {
        return new Promise(resolve => {
            const timer = setTimeout(resolve, ms);
            signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
    }
    function sync() {
        const want = enabled() && token() ? account() : '';
        if (running?.account === want) return;
        running?.controller.abort();
        running = null;
        if (!want) return;
        const controller = new AbortController(), { signal } = controller;
        running = { account: want, controller };
        cursor = { boot: '', id: 0 };
        // 拿到锁的标签页负责连接；它关掉后下一个标签页自动接手
        navigator.locks.request(`dc-notify:${want}`, { signal }, async () => {
            let failures = 0;
            while (!signal.aborted) {
                const startedAt = Date.now();
                try { await readStream(signal); failures = 0; } catch { failures = Date.now() - startedAt > 60000 ? 0 : failures + 1; }
                if (!signal.aborted) await pause(Math.min(60000, 2000 * 2 ** Math.min(failures, 5)), signal);
            }
        }).catch(() => { /* 关闭通知或换账号时中止 */ });
    }

    // ── 桌面 Agent：离开时打开着的会话跑完时提醒 ──
    let agentTimer = 0;
    function watchAgent() {
        clearTimeout(agentTimer);
        if (!enabled() || focused()) return;
        const agent = window.HomeDesktopAgents?.activeSession?.();
        if (!agent || !(window.HomeDesktopAgents.isWorking?.() || window.HomeDesktopAgents.isBusy(agent.provider, agent.id))) return;
        const who = account();
        const poll = async () => {
            if (!enabled() || focused() || account() !== who) return;
            try {
                const res = await fetch('/api/desktop-agents/sessions', { cache: 'no-store', credentials: 'same-origin', headers: token() ? { Authorization: `Bearer ${token()}` } : {} });
                const item = res.ok && (await res.json()).items?.find(row => row.provider === agent.provider && row.id === agent.id);
                if (item && !item.busy) { show({ kind: 'done', title: item.title || agent.title, runId: `${agent.provider}-${agent.id}-${Date.now()}`, agent }); return; }
            } catch { /* 下次再试 */ }
            agentTimer = setTimeout(poll, AGENT_POLL_MS);
        };
        agentTimer = setTimeout(poll, AGENT_POLL_MS);
    }

    // ── 开关 ──
    const savePref = value => { write(PREF_KEY, value); window.ToolsAccountPrefs?.save({ notify: value }); };
    /** 该不该问：没选过，或账号里开着但这个浏览器还没授权 */
    let askDismissed = false;
    const shouldAsk = () => supported() && !denied() && !askDismissed && (!read(PREF_KEY) || (read(PREF_KEY) === 'on' && Notification.permission === 'default'));
    function changed() { sync(); window.dispatchEvent(new Event('home:chat-notify-changed')); }
    async function setEnabled(on) {
        if (!supported()) return false;
        if (!on) {
            wantedEnable = false;
            savePref('off');
            changed();
            window.showToast?.(L('已关闭完成通知', 'Completion notifications turned off'), 'info', 2200);
            return false;
        }
        if (requesting) {
            window.showToast?.(L('浏览器正在等待授权：请查看顶部地址栏附近的通知提示并点击「允许」。', 'Waiting for browser permission: click "Allow" on the prompt near the address bar.'), 'info', 5000);
            return requesting;
        }
        if (Notification.permission === 'default') {
            window.showToast?.(L('请在浏览器顶部地址栏弹出的提示中点击「允许」以开启通知。', 'Click "Allow" in the browser prompt near the address bar to enable notifications.'), 'info', 5000);
            const permPromise = (() => {
                try { return Promise.resolve(Notification.requestPermission()); } catch { return Promise.resolve(Notification.permission); }
            })();
            const job = permPromise.catch(() => Notification.permission).then(() => {
                requesting = null;
                return finishEnable();
            });
            requesting = job;
            changed();
            return job;
        }
        return finishEnable();
    }
    function finishEnable() {
        if (Notification.permission !== 'granted') {
            wantedEnable = true;
            if (Notification.permission === 'denied') {
                write(PREF_KEY, 'off');
                window.showToast?.(L('浏览器没有允许通知。请点地址栏左侧的图标，把“通知”改为允许后再打开。', 'Notifications are blocked. Click the icon left of the address bar, allow notifications, then turn this on again.'), 'error', 5500);
            } else {
                window.showToast?.(L('未完成通知授权。请点地址栏左侧图标或右侧铃铛图标，把“通知”改为允许。', 'Permission was not granted yet. Click the site icon or bell icon in the address bar and allow notifications.'), 'warning', 5500);
            }
            changed();
            return false;
        }
        wantedEnable = false;
        savePref('on');
        changed();
        window.showToast?.(L('已开启。离开页面时，回复完成或需要审批会通知你。', 'On. You will be notified about finished replies and approvals while you are away.'), 'success', 3500);
        return true;
    }

    // ── 第一次遇到较长的回复时问一次 ──
    let askTimer = 0;
    function closeAsk() { document.getElementById('dcNotifyAsk')?.remove(); }
    function ask() {
        if (!shouldAsk() || document.getElementById('dcNotifyAsk')) return;
        if (!document.getElementById('dcNotifyStyle')) {
            const style = document.createElement('style');
            style.id = 'dcNotifyStyle';
            style.textContent = `
.dc-notify-ask{display:flex;align-items:center;gap:8px;width:fit-content;max-width:100%;margin:0 auto 8px;padding:6px 6px 6px 14px;border:1px solid var(--v2-line,#e7e7ea);border-radius:999px;background:var(--v2-bg,#fff);color:var(--v2-ink2,#4b5563);font-size:13px;line-height:1.4;box-shadow:0 4px 18px rgba(15,23,42,.08);animation:dcNotifyIn .22s ease}
@keyframes dcNotifyIn{from{opacity:0;transform:translateY(4px)}}
.dc-notify-ask button{flex:none;border:0;border-radius:999px;padding:5px 12px;font:inherit;cursor:pointer;background:transparent;color:var(--v2-ink3,#8a9099)}
.dc-notify-ask button:hover{background:var(--v2-chip,#f2f2f4)}
.dc-notify-ask button.is-primary{background:var(--v2-accent,#10a37f);color:#fff}
.dc-notify-ask button:focus-visible{outline:2px solid var(--v2-accent,#10a37f);outline-offset:2px}
@media (prefers-reduced-motion:reduce){.dc-notify-ask{animation:none}}`;
            document.head.append(style);
        }
        const composer = document.getElementById('dcComposer');
        if (!composer) return;
        const bar = document.createElement('div');
        bar.id = 'dcNotifyAsk';
        bar.className = 'dc-notify-ask';
        bar.setAttribute('role', 'status');
        bar.innerHTML = `<span>${esc(L('答完时要通知你吗？可以先去忙别的', 'Notify you when the reply is ready?'))}</span><button type="button" class="is-primary" data-on>${esc(L('通知我', 'Notify me'))}</button><button type="button" data-off>${esc(L('不用', 'No thanks'))}</button>`;
        bar.addEventListener('click', event => {
            if (!event.target.closest('button')) return;
            bar.remove();
            const on = Boolean(event.target.closest('[data-on]'));
            // 账号里已经开着：在这个浏览器上先不授权，不影响其他设备
            if (!on && read(PREF_KEY) === 'on') askDismissed = true;
            else setEnabled(on);
        });
        composer.before(bar);
    }
    /** 一轮回复开始 / 结束（dragon-claw.js 的 streamReply） */
    function replyStarted() { clearTimeout(askTimer); if (shouldAsk()) askTimer = setTimeout(ask, ASK_AFTER_MS); }
    function replyEnded() { clearTimeout(askTimer); closeAsk(); }

    function init() {
        markFocus();
        setInterval(() => { if (focused()) markFocus(); }, FOCUS_BEAT_MS);
        for (const [target, name] of [[window, 'focus'], [window, 'blur'], [document, 'visibilitychange']]) target.addEventListener(name, () => { markFocus(); watchAgent(); });
        window.addEventListener('pagehide', () => { try { if (JSON.parse(read(FOCUS_KEY) || '{}').tab === tab) write(FOCUS_KEY, null); } catch { /* 忽略 */ } });
        window.addEventListener('tools:authchange', sync);
        window.addEventListener('storage', event => { if (!event.key || [PREF_KEY, 'tools_token', 'tools_user', 'tools_tenant_id'].includes(event.key)) changed(); });
        if (supported() && navigator.permissions?.query) {
            navigator.permissions.query({ name: 'notifications' }).then(status => {
                status.addEventListener?.('change', () => {
                    if (status.state === 'granted' && wantedEnable) {
                        wantedEnable = false;
                        savePref('on');
                        window.showToast?.(L('已开启。离开页面时，回复完成或需要审批会通知你。', 'On. You will be notified about finished replies and approvals while you are away.'), 'success', 3500);
                    }
                    changed();
                });
            }).catch(() => { /* 部分浏览器不支持 permissions.query('notifications') */ });
        }
        sync();
    }

    window.ChatNotify = { supported, enabled, denied, pending, setEnabled, replyStarted, replyEnded, _show: show };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})();
