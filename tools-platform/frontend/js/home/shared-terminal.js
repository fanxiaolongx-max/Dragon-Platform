// 共享终端隧道（前端）：
// - 共享者（共享对话里的任何成员；同一对话同一时刻只有一个共享终端）：在终端面板里把自己的一个终端「共享到当前共享对话」；终端上方的控制条显示谁在观看 / 控制、处理申请（同意 / 拒绝 / 不理会）、
//   随时「收回控制」或「停止共享」。页面每 1.5 秒上报终端是否在最前面（面板打开 + 该标签在前台 + 页面可见），不在最前面时远程输入自动暂停。
// - 其他成员：共享对话输入框上方出现「XX 共享了终端」，申请观看 / 控制；同意后在终端面板里打开对方的终端（行列数跟随对方），
//   有控制权时按键、快捷键、粘贴原样透传，否则只读观看；同一时刻只有一人控制，只有共享者能决定给谁。
(function () {
    'use strict';
    const API = '/api/shared-terminal';
    const L = (zh, en) => /^en/.test(window.ToolsI18n?.getLanguage?.() || localStorage.getItem('tools_lang') || '') ? en : zh;
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const HEARTBEAT_MS = 1500;
    const POLL_MS = 4000;
    const IDLE_POLL_MS = 10000;

    function headers(json) {
        const result = { ...(window.getAuthHeaderForNav?.() || {}) };
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        if (token && !result.Authorization) result.Authorization = `Bearer ${token}`;
        if (json) result['Content-Type'] = 'application/json';
        return result;
    }
    async function api(method, path, body) {
        const res = await fetch(`${API}${path}`, { method, headers: headers(body !== undefined), cache: 'no-store', body: body === undefined ? undefined : JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, code: data.code || '' });
        return data;
    }
    const ext = () => window.DragonTerminalSidebar?.ext || null;
    const toast = (message, type = 'info') => (typeof window.showToast === 'function' ? window.showToast(message, type) : ext()?.flash?.(message, type === 'error'));
    async function askConfirm({ title, message, tone = 'warning', confirmText, cancelText }) {
        if (window.AppDialog?.confirm) {
            return window.AppDialog.confirm(message, {
                title: title || L('请确认', 'Confirm'),
                tone,
                confirmText: confirmText || L('确定', 'Confirm'),
                cancelText: cancelText || L('取消', 'Cancel')
            });
        }
        if (typeof window.showPlatformConfirm === 'function') {
            return window.showPlatformConfirm({
                title: title || L('请确认', 'Confirm'),
                message,
                tone,
                confirmText: confirmText || L('确定', 'Confirm'),
                cancelText: cancelText || L('取消', 'Cancel')
            });
        }
        return window.confirm(message);
    }
    const currentSession = () => (window.DragonClaw?.isExternal?.() ? '' : (window.DragonClaw?.currentSessionId?.() || ''));
    const isShared = sid => Boolean(sid && window.HomeSharedConversations?.isShared?.(sid));
    const sessionPath = sid => `/session/${encodeURIComponent(sid)}`;
    // 只在内容变化时重绘：轮询 / 心跳每秒都会刷新状态，重绘按钮会吞掉正好落在那一刻的点击
    const setHtml = (node, html) => { if (node && node._dstHtml !== html) { node._dstHtml = html; node.innerHTML = html; } };
    const ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.75" y="2.5" width="12.5" height="11" rx="2"/><path d="m4.5 6 2.5 2-2.5 2M9 10.5h3"/></svg>';

    // ── 样式 ──
    function injectStyle() {
        if (document.getElementById('dst-style')) return;
        const style = document.createElement('style');
        style.id = 'dst-style';
        style.textContent = `
.dst-bar{padding:7px 10px 8px;font-size:12px;line-height:1.5;color:var(--v2-ink,#1f2328);display:grid;gap:6px}
.dst-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.dst-row .dst-grow{flex:1;min-width:8px}
.dst-dot{width:8px;height:8px;border-radius:50%;background:#1a7f37;box-shadow:0 0 0 3px rgba(26,127,55,.15);flex-shrink:0}
.dst-dot.is-off{background:#bf8700;box-shadow:0 0 0 3px rgba(191,135,0,.18)}
.dst-dot.is-idle{background:#8c959f;box-shadow:none}
.dst-tag{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;background:color-mix(in srgb,var(--v2-accent,#10a37f) 12%,transparent);color:var(--v2-accent,#0f7b5f);font-weight:600}
.dst-tag.is-warn{background:rgba(191,135,0,.14);color:#9a6700}
.dst-muted{color:var(--dc-term-muted,#57606a)}
.dst-btn{appearance:none;border:1px solid var(--dc-term-line,#d0d7de);background:var(--dc-term-bg,#fff);color:inherit;border-radius:7px;padding:2px 9px;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;line-height:1.6}
.dst-btn:hover{background:var(--dc-term-hover,#eaeef2)}
.dst-btn.is-primary{background:var(--v2-accent,#10a37f);border-color:var(--v2-accent,#10a37f);color:#fff}
.dst-btn.is-primary:hover{filter:brightness(1.06)}
.dst-btn.is-danger{color:#cf222e}
.dst-btn[disabled]{opacity:.55;cursor:default}
.dst-req{display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:8px;background:color-mix(in srgb,var(--v2-accent,#10a37f) 8%,transparent);border:1px solid color-mix(in srgb,var(--v2-accent,#10a37f) 26%,transparent);animation:dst-pop .22s ease}
.dst-req b{font-weight:600}
.dst-warn{padding:5px 8px;border-radius:8px;background:rgba(191,135,0,.12);color:#9a6700}
.dst-chips{display:flex;flex-wrap:wrap;gap:4px}
.dst-chip{display:inline-flex;align-items:center;gap:3px;padding:0 4px 0 8px;border-radius:999px;border:1px solid var(--dc-term-line,#d0d7de);font-size:11.5px}
.dst-chip.is-ctl{border-color:var(--v2-accent,#10a37f);color:var(--v2-accent,#0f7b5f)}
.dst-chip button{appearance:none;border:0;background:none;color:inherit;opacity:.6;cursor:pointer;padding:0 3px;font-size:13px;line-height:1}
.dst-chip button:hover{opacity:1}
.dst-pill{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 auto 8px;width:min(100%,860px);padding:7px 10px 7px 12px;border-radius:12px;font-size:12.5px;border:1px solid color-mix(in srgb,var(--v2-accent,#10a37f) 30%,var(--v2-line,#e5e7eb));background:color-mix(in srgb,var(--v2-accent,#10a37f) 6%,var(--v2-surface,#fff));color:var(--v2-ink,#1f2328);animation:dst-pop .22s ease}
.dst-pill[hidden],.dc-term-banner[hidden]{display:none!important}
.dst-pill .dst-ico{color:var(--v2-accent,#10a37f);display:inline-flex}
.dst-pill .dst-grow{flex:1;min-width:8px}
.dst-pill .dst-btn{background:var(--v2-surface,#fff);border-color:var(--v2-line,#d0d7de)}
.dst-pill .dst-btn.is-primary{background:var(--v2-accent,#10a37f);border-color:var(--v2-accent,#10a37f)}
.dc-term-actions .dst-share.is-on{color:var(--v2-accent,#10a37f)}
.dc-term-actions .dst-share.is-busy{color:var(--v2-accent,#10a37f);opacity:.85;cursor:wait}
.dc-term-actions .dst-share.is-busy svg{animation:dst-spin .85s linear infinite}
.dc-term-actions .dst-share{position:relative}
.dc-term-actions .dst-share i{position:absolute;top:3px;right:3px;width:7px;height:7px;border-radius:50%;background:#cf222e}
@keyframes dst-pop{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
@keyframes dst-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.dc-term-actions .dst-share.is-busy svg{animation:none}}
html[data-theme=dark] .dst-tag.is-warn,html[data-theme=dark] .dst-warn{color:#e3b341}
`;
        document.head.append(style);
    }

    // ══════════════════════ 共享者 ══════════════════════
    const owner = { sessionId: '', terminalId: '', state: null, timer: null, inflight: false, seen: new Set(), banner: null, busy: false, opening: '' };
    const ownerCtx = { sessionId: '', isOwner: false }; // isOwner：能共享终端（共享对话的任何成员都能）
    let shareButton = null;

    function terminalFocused() {
        const sidebar = window.DragonTerminalSidebar;
        return Boolean(sidebar?.isOpen?.() && ext()?.activeId?.() === owner.terminalId && document.visibilityState === 'visible');
    }

    function startOwner(sessionId, state) {
        const changedTerminal = owner.terminalId && owner.terminalId !== state.terminalId;
        if (changedTerminal) { ext()?.banner(owner.terminalId, null); ext()?.markShared(owner.terminalId, false); }
        Object.assign(owner, { sessionId, terminalId: state.terminalId, state });
        ext()?.markShared(owner.terminalId, true);
        renderOwner();
        clearInterval(owner.timer);
        owner.timer = setInterval(heartbeat, HEARTBEAT_MS);
        heartbeat();
    }
    function stopOwner(note) {
        clearInterval(owner.timer);
        owner.timer = null;
        if (owner.terminalId) { ext()?.banner(owner.terminalId, null); ext()?.markShared(owner.terminalId, false); }
        Object.assign(owner, { sessionId: '', terminalId: '', state: null });
        owner.seen.clear();
        if (note) toast(note);
        updateShareButton();
    }
    async function heartbeat() {
        if (!owner.sessionId || owner.inflight) return;
        owner.inflight = true;
        try {
            const state = await api('POST', `${sessionPath(owner.sessionId)}/owner/heartbeat`, { focused: terminalFocused() });
            owner.state = state;
            notifyNewRequests(state);
            renderOwner();
        } catch (error) {
            if (error.status === 404 || error.status === 403) stopOwner(L('共享终端已结束', 'Terminal sharing ended'));
        } finally {
            owner.inflight = false;
        }
    }
    let quickBeat = null;
    function heartbeatSoon() { clearTimeout(quickBeat); quickBeat = setTimeout(heartbeat, 60); }

    function notifyNewRequests(state) {
        const fresh = (state.requests || []).filter(request => !owner.seen.has(request.id));
        for (const request of state.requests || []) owner.seen.add(request.id);
        if (!fresh.length) return;
        const first = fresh[0];
        const what = first.kind === 'control' ? L('申请控制', 'requests control of') : L('申请观看', 'asks to watch');
        toast(`${first.name} ${what}${L('你的共享终端', ' your shared terminal')}${fresh.length > 1 ? L(`等 ${fresh.length} 个申请`, ` (+${fresh.length - 1})`) : ''}`, 'info');
        updateShareButton();
    }

    async function ownerAction(path, body, confirmOptions) {
        if (confirmOptions) {
            const opts = typeof confirmOptions === 'string' ? { message: confirmOptions } : confirmOptions;
            if (!await askConfirm(opts)) return;
        }
        if (owner.busy) return;
        owner.busy = true;
        try {
            const state = await api('POST', `${sessionPath(owner.sessionId)}/owner/${path}`, body || {});
            if (state.shared === false) { stopOwner(); return; }
            owner.state = state;
            renderOwner();
        } catch (error) {
            toast(error.message, 'error');
            heartbeat();
        } finally {
            owner.busy = false;
        }
    }

    const stopShareDialog = () => ({
        title: L('停止共享终端', 'Stop sharing terminal'),
        message: L('停止共享后，正在观看或远程控制的成员会立即断开连接。', 'Members watching or controlling this terminal will be disconnected immediately.'),
        tone: 'danger',
        confirmText: L('停止共享', 'Stop sharing'),
        cancelText: L('继续共享', 'Keep sharing')
    });

    function renderOwner() {
        const state = owner.state;
        const sidebar = ext();
        if (!sidebar || !owner.terminalId || !state?.shared) return;
        if (!owner.banner) {
            owner.banner = document.createElement('div');
            owner.banner.className = 'dst-bar';
            owner.banner.addEventListener('click', event => {
                const button = event.target.closest('button[data-dst]');
                if (!button) return;
                const action = button.dataset.dst;
                if (action === 'allow' || action === 'deny') ownerAction('decide', { requestId: button.dataset.id, action });
                else if (action === 'revoke') ownerAction('revoke');
                else if (action === 'kick') ownerAction('kick', { pid: button.dataset.pid });
                else if (action === 'stop') ownerAction('close', {}, stopShareDialog());
            });
        }
        const viewers = state.viewers || [];
        const controller = state.controller;
        const requests = state.requests || [];
        const focused = state.focused;
        setHtml(owner.banner, `
            <div class="dst-row">
                <span class="dst-dot${controller ? (focused ? '' : ' is-off') : ' is-idle'}" aria-hidden="true"></span>
                <span class="dst-tag">${esc(L('已共享到共享对话', 'Shared to conversation'))}</span>
                ${controller
                    ? `<span><b>${esc(controller.name)}</b> ${esc(L('正在控制', 'is in control'))}</span>`
                    : `<span class="dst-muted">${esc(L('你在控制', 'You are in control'))}</span>`}
                <span class="dst-muted">· ${esc(L(`${viewers.length} 人观看`, `${viewers.length} watching`))}</span>
                <span class="dst-grow"></span>
                ${controller ? `<button type="button" class="dst-btn is-primary" data-dst="revoke" aria-label="${esc(L('收回控制', 'Take back control'))}" title="${esc(L('对方降为观看，你接着用这个终端', 'They go back to watching; you take over'))}">${esc(L('收回控制', 'Take back control'))}</button>` : ''}
                <button type="button" class="dst-btn is-danger" data-dst="stop">${esc(L('停止共享', 'Stop sharing'))}</button>
            </div>
            ${controller && !focused ? `<div class="dst-warn">${esc(L('这个终端不在最前面，对方的远程输入已暂停；切回这个终端标签即可恢复', 'Remote input is paused while this terminal is not in front'))}</div>` : ''}
            ${requests.map(request => `<div class="dst-req"><span><b>${esc(request.name)}</b> ${esc(request.kind === 'control' ? L('申请控制这个终端', 'requests control') : L('申请观看这个终端', 'asks to watch'))}${request.kind === 'control' && controller ? esc(L(`（同意后 ${controller.name} 改为观看）`, ` (${controller.name} will go back to watching)`)) : ''}</span><span class="dst-grow"></span><button type="button" class="dst-btn is-primary" data-dst="allow" data-id="${esc(request.id)}">${esc(L('同意', 'Allow'))}</button><button type="button" class="dst-btn" data-dst="deny" data-id="${esc(request.id)}">${esc(L('拒绝', 'Deny'))}</button></div>`).join('')}
            ${viewers.length ? `<div class="dst-chips">${viewers.map(viewer => `<span class="dst-chip${viewer.controlling ? ' is-ctl' : ''}" title="${esc(viewer.controlling ? L('正在控制', 'In control') : L('观看中', 'Watching'))}">${viewer.controlling ? '⌨ ' : ''}${esc(viewer.name)}<button type="button" data-dst="kick" data-pid="${esc(viewer.pid)}" aria-label="${esc(L('移出', 'Remove'))}" title="${esc(L('移出（不再能观看）', 'Remove'))}">×</button></span>`).join('')}</div>` : ''}`);
        sidebar.banner(owner.terminalId, owner.banner);
        sidebar.markShared(owner.terminalId, true); // 刷新页面后终端标签是异步恢复的，每次都补上标记
        updateShareButton();
    }

    async function refreshOwnerContext() {
        const sid = currentSession();
        if (!isShared(sid)) { Object.assign(ownerCtx, { sessionId: sid, isOwner: false }); updateShareButton(); return; }
        try {
            const data = await api('GET', `${sessionPath(sid)}/owner`);
            Object.assign(ownerCtx, { sessionId: sid, isOwner: Boolean(data.owner) });
            // 刷新页面后接上之前的共享（服务端仍在共享）
            if (data.owner && data.shared && owner.sessionId !== sid) startOwner(sid, data);
        } catch (_error) {
            Object.assign(ownerCtx, { sessionId: sid, isOwner: false });
        }
        updateShareButton();
    }

    function updateShareButton() {
        const sidebar = ext();
        const actions = sidebar?.actionsNode?.();
        if (!actions) return;
        if (!shareButton) {
            shareButton = document.createElement('button');
            shareButton.type = 'button';
            shareButton.className = 'dst-share';
            shareButton.addEventListener('click', onShareClick);
            actions.prepend(shareButton);
        }
        const active = sidebar.tab(sidebar.activeId());
        const isMine = active?.kind === 'shell';
        const sharedHere = Boolean(owner.terminalId && active?.id === owner.terminalId);
        const busyHere = Boolean(owner.opening && active?.id === owner.opening);
        // 别人正在这个对话里共享终端时先不显示：同一时刻只有一个共享终端
        const othersSharing = Boolean(part.sessionId && part.sessionId === ownerCtx.sessionId && part.state?.shared);
        const canShare = ownerCtx.isOwner && isMine && !active.interactiveCommand && !active.exited && !othersSharing;
        shareButton.hidden = !(sharedHere || busyHere || canShare);
        shareButton.disabled = busyHere;
        shareButton.setAttribute('aria-busy', busyHere ? 'true' : 'false');
        shareButton.classList.toggle('is-busy', busyHere);
        shareButton.classList.toggle('is-on', sharedHere && !busyHere);
        const pending = (owner.state?.requests || []).length;
        const shareIcon = '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="10" r="2.2"/><circle cx="15" cy="5" r="2.2"/><circle cx="15" cy="15" r="2.2"/><path d="m7 9 6-3M7 11l6 3"/></svg>';
        const spinIcon = '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="6.5" stroke-opacity=".22"/><path d="M10 3.5A6.5 6.5 0 0 1 16.5 10"/></svg>';
        shareButton.innerHTML = busyHere ? spinIcon : `${shareIcon}${pending && sharedHere ? '<i aria-hidden="true"></i>' : ''}`;
        shareButton.title = busyHere
            ? L('正在开启共享…', 'Starting terminal share…')
            : sharedHere
                ? L('这个终端已共享到共享对话（点击停止共享）', 'Shared to the conversation (click to stop)')
                : L('共享这个终端到当前共享对话：成员可申请观看或控制；命令仍在这个终端原来的地方执行（桌面版是你的电脑，网页版是平台服务器）', 'Share this terminal to the current shared conversation; commands still run where this terminal runs');
        shareButton.setAttribute('aria-label', shareButton.title);
    }

    async function onShareClick() {
        const sidebar = ext();
        const active = sidebar?.tab(sidebar.activeId());
        if (!active || owner.opening) return;
        if (owner.terminalId && active.id === owner.terminalId) {
            ownerAction('close', {}, stopShareDialog());
            return;
        }
        const sid = ownerCtx.sessionId || currentSession();
        if (!ownerCtx.isOwner || !sid) return;
        if (owner.sessionId && owner.sessionId !== sid && !await askConfirm({
            title: L('切换共享终端', 'Switch shared terminal'),
            message: L('你已经在另一个共享对话里共享了终端，是否改为共享到当前对话？', 'You are already sharing a terminal in another conversation. Switch to this one?'),
            tone: 'warning',
            confirmText: L('切换共享', 'Switch'),
            cancelText: L('取消', 'Cancel')
        })) return;
        owner.opening = active.id;
        updateShareButton();
        try {
            if (owner.sessionId && owner.sessionId !== sid) await api('POST', `${sessionPath(owner.sessionId)}/owner/close`, {}).catch(() => {});
            const state = await api('POST', `${sessionPath(sid)}/owner/open`, { terminalId: active.id });
            owner.opening = '';
            startOwner(sid, state);
            toast(L('已共享：对话成员可以申请观看或控制，由你决定是否同意；控制期间请把这个终端保持在最前面', 'Shared. Members can request to watch or control; keep this terminal in front while someone controls it'), 'success');
        } catch (error) {
            owner.opening = '';
            updateShareButton();
            toast(error.message, 'error');
        }
    }

    // ══════════════════════ 其他成员 ══════════════════════
    const viewers = new Map(); // sessionId → { sessionId, tabId, state, controller(AbortController), queue, sending, ended, attempt }
    const part = { sessionId: '', state: null, timer: null, pill: null, autoOpened: new Set(), inflight: false, lastPollAt: 0 };

    function pillNode() {
        if (part.pill?.isConnected) return part.pill;
        const composer = document.getElementById('dcComposer');
        if (!composer) return null;
        part.pill = document.createElement('div');
        part.pill.className = 'dst-pill';
        part.pill.hidden = true;
        part.pill.addEventListener('click', event => {
            const button = event.target.closest('button[data-dst]');
            if (!button) return;
            const action = button.dataset.dst;
            if (action === 'watch' || action === 'control') requestAccess(part.sessionId, action);
            else if (action === 'cancel') participantAction(part.sessionId, 'cancel', {});
            else if (action === 'open') openRemote(part.sessionId);
        });
        composer.before(part.pill);
        return part.pill;
    }

    function renderPill() {
        const pill = pillNode();
        if (!pill) return;
        const state = part.state;
        if (!state?.shared || !part.sessionId || part.sessionId !== currentSession()) { pill.hidden = true; return; }
        const ownerName = esc(state.owner || L('共享者', 'The owner'));
        const title = state.terminal?.title ? ` <span class="dst-muted">「${esc(state.terminal.title)}」</span>` : '';
        let html;
        if (state.role === 'controller') {
            html = `<span class="dst-tag${state.paused ? ' is-warn' : ''}">${esc(state.paused ? L('已暂停', 'Paused') : L('你在控制', 'You are in control'))}</span><span>${ownerName} ${esc(L('的终端', '’s terminal'))}${title}</span><span class="dst-grow"></span><button type="button" class="dst-btn is-primary" data-dst="open">${esc(L('打开终端', 'Open terminal'))}</button>`;
        } else if (state.role === 'viewer') {
            html = `<span class="dst-tag">${esc(L('观看中', 'Watching'))}</span><span>${ownerName} ${esc(L('的终端', '’s terminal'))}${title}${state.controller ? ` <span class="dst-muted">· ${esc(state.controller.name)} ${esc(L('正在控制', 'in control'))}</span>` : ''}</span><span class="dst-grow"></span>${state.requested.control ? `<span class="dst-muted">${esc(L('已申请控制，等待共享者处理', 'Control requested'))}</span><button type="button" class="dst-btn" data-dst="cancel">${esc(L('撤回', 'Withdraw'))}</button>` : `<button type="button" class="dst-btn" data-dst="control">${esc(L('申请控制', 'Request control'))}</button>`}<button type="button" class="dst-btn is-primary" data-dst="open">${esc(L('打开终端', 'Open terminal'))}</button>`;
        } else if (state.requested.watch || state.requested.control) {
            html = `<span class="dst-ico">${ICON}</span><span>${esc(state.requested.control ? L('已申请控制', 'Control requested') : L('已申请观看', 'Watch requested'))} ${ownerName} ${esc(L('的终端，等待对方同意…', '’s terminal, waiting…'))}</span><span class="dst-grow"></span><button type="button" class="dst-btn" data-dst="cancel">${esc(L('撤回', 'Withdraw'))}</button>`;
        } else {
            html = `<span class="dst-ico">${ICON}</span><span>${ownerName} ${esc(L('共享了终端', 'shared a terminal'))}${title}${state.controller ? ` <span class="dst-muted">· ${esc(state.controller.name)} ${esc(L('正在控制', 'in control'))}</span>` : ''}</span><span class="dst-grow"></span><button type="button" class="dst-btn" data-dst="watch">${esc(L('申请观看', 'Ask to watch'))}</button><button type="button" class="dst-btn is-primary" data-dst="control">${esc(L('申请控制', 'Request control'))}</button>`;
        }
        setHtml(pill, html);
        pill.hidden = false;
    }

    async function pollParticipant({ force = false } = {}) {
        const sid = currentSession();
        if (sid !== part.sessionId) { part.sessionId = sid; part.state = null; part.lastPollAt = 0; renderPill(); }
        // 我自己正在这个对话里共享终端时不用看别人的；否则不管是谁发起的对话，都看看有没有成员在共享
        if (!isShared(sid) || owner.sessionId === sid) { part.state = null; renderPill(); updateShareButton(); return; }
        if (!force && document.visibilityState !== 'visible') return;
        if (part.inflight) return;
        if (!force && !part.state?.shared && Date.now() - part.lastPollAt < IDLE_POLL_MS) return;
        part.inflight = true;
        part.lastPollAt = Date.now();
        try {
            const state = await api('GET', `${sessionPath(sid)}/state`);
            if (sid !== currentSession()) return;
            applyParticipantState(sid, state.isOwner ? { shared: false } : state);
        } catch (_error) {
            part.state = null;
            renderPill();
        } finally {
            part.inflight = false;
        }
    }

    function applyParticipantState(sid, state) {
        if (sid === part.sessionId) { part.state = state; renderPill(); updateShareButton(); }
        const viewer = viewers.get(sid);
        if (viewer) applyViewerState(viewer, state);
        // 刚被同意：自动打开对方的终端（每次批准只自动打开一次）
        if (state?.shared && state.role !== 'none' && !viewer && !part.autoOpened.has(sid)) {
            part.autoOpened.add(sid);
            openRemote(sid);
        }
        if (state?.shared && state.role === 'none') part.autoOpened.delete(sid);
    }

    async function requestAccess(sid, kind) {
        try {
            const state = await api('POST', `${sessionPath(sid)}/request`, { kind });
            applyParticipantState(sid, state);
            toast(kind === 'control' ? L('已申请控制，等待共享者同意', 'Control requested') : L('已申请观看，等待共享者同意', 'Watch requested'));
        } catch (error) {
            toast(error.message, 'error');
        }
    }
    async function participantAction(sid, action, body) {
        try {
            const state = await api('POST', `${sessionPath(sid)}/${action}`, body || {});
            applyParticipantState(sid, state);
        } catch (error) {
            toast(error.message, 'error');
        }
    }

    // ── 打开对方的终端（终端面板里的一个标签）──
    async function openRemote(sid) {
        const sidebar = ext();
        if (!sidebar) return;
        let viewer = viewers.get(sid);
        if (!viewer) {
            const tabId = `shared-term:${sid}`;
            viewer = { sessionId: sid, tabId, state: null, queue: '', sending: false, ended: false, attempt: 0, banner: null };
            viewers.set(sid, viewer);
            const ownerName = part.sessionId === sid && part.state?.owner ? part.state.owner : L('共享者', 'Owner');
            await sidebar.addRemoteTab({
                id: tabId,
                title: L(`${ownerName} 的终端`, `${ownerName}’s terminal`),
                onInput: data => sendRemoteInput(viewer, data),
                onClose: () => closeViewer(viewer, { leave: true })
            });
            connectStream(viewer);
        }
        sidebar.select(viewer.tabId);
    }

    function closeViewer(viewer, { leave = false, removeTab = false } = {}) {
        viewer.ended = true;
        viewer.controller?.abort();
        viewers.delete(viewer.sessionId);
        if (removeTab) ext()?.removeTab(viewer.tabId);
        if (leave) api('POST', `${sessionPath(viewer.sessionId)}/leave`, {}).then(state => applyParticipantState(viewer.sessionId, state)).catch(() => {});
    }

    function applyViewerState(viewer, state) {
        viewer.state = state;
        const sidebar = ext();
        const tab = sidebar?.tab(viewer.tabId);
        if (!tab) return;
        if (!state?.shared || state.role === 'none') {
            sidebar.updateRemote(viewer.tabId, { writable: false, statusText: L('已不能观看这个终端', 'No longer watching') });
            return;
        }
        const controlling = state.role === 'controller';
        const ownerName = state.owner || L('共享者', 'Owner');
        sidebar.updateRemote(viewer.tabId, {
            title: L(`${ownerName} 的终端`, `${ownerName}’s terminal`),
            writable: controlling && !state.paused,
            readonlyHint: controlling && state.paused
                ? L('共享者的终端不在最前面，远程输入已暂停，等对方切回终端后自动恢复', 'Paused: the owner’s terminal is not in front')
                : L('你正在观看，不能输入；点上方「申请控制」，共享者同意后即可操作', 'You are watching; request control to type'),
            statusText: controlling
                ? (state.paused ? L('⏸ 远程输入已暂停（共享者切走了终端）', '⏸ Paused (owner switched away)') : L(`⌨ 你正在控制 ${ownerName} 的终端 · 按键、快捷键、粘贴原样发送`, `⌨ You control ${ownerName}’s terminal`))
                : L(`👁 观看中${state.controller ? ` · ${state.controller.name} 正在控制` : ` · ${ownerName} 在操作`}`, `👁 Watching`)
        });
        renderViewerBanner(viewer);
    }

    function renderViewerBanner(viewer) {
        const sidebar = ext();
        const state = viewer.state;
        if (!sidebar || !state?.shared) return;
        if (!viewer.banner) {
            viewer.banner = document.createElement('div');
            viewer.banner.className = 'dst-bar';
            viewer.banner.addEventListener('click', event => {
                const button = event.target.closest('button[data-dst]');
                if (!button) return;
                const action = button.dataset.dst;
                if (action === 'control') requestAccess(viewer.sessionId, 'control');
                else if (action === 'cancel') participantAction(viewer.sessionId, 'cancel', { kind: 'control' });
                else if (action === 'release') participantAction(viewer.sessionId, 'release', {});
                else if (action === 'leave') { closeViewer(viewer, { leave: true, removeTab: true }); }
            });
        }
        const controlling = state.role === 'controller';
        const ownerName = esc(state.owner || L('共享者', 'Owner'));
        setHtml(viewer.banner, `
            <div class="dst-row">
                <span class="dst-dot${controlling ? (state.paused ? ' is-off' : '') : ' is-idle'}" aria-hidden="true"></span>
                ${controlling
                    ? `<span class="dst-tag${state.paused ? ' is-warn' : ''}">${esc(state.paused ? L('已暂停', 'Paused') : L('你在控制', 'In control'))}</span><span>${ownerName} ${esc(L('的终端（命令在共享者那边执行）', '’s terminal (commands run on the owner’s side)'))}</span>`
                    : `<span class="dst-tag">${esc(L('观看中', 'Watching'))}</span><span>${ownerName} ${esc(L('的终端', '’s terminal'))}${state.controller ? ` <span class="dst-muted">· ${esc(state.controller.name)} ${esc(L('正在控制', 'in control'))}</span>` : ''}</span>`}
                <span class="dst-grow"></span>
                ${controlling ? `<button type="button" class="dst-btn" data-dst="release" aria-label="${esc(L('交还控制', 'Release control'))}" title="${esc(L('交还给共享者，你继续观看', 'Hand control back; keep watching'))}">${esc(L('交还控制', 'Release control'))}</button>`
                    : state.requested.control ? `<span class="dst-muted">${esc(L('已申请控制…', 'Requested…'))}</span><button type="button" class="dst-btn" data-dst="cancel">${esc(L('撤回', 'Withdraw'))}</button>`
                        : `<button type="button" class="dst-btn is-primary" data-dst="control">${esc(L('申请控制', 'Request control'))}</button>`}
                <button type="button" class="dst-btn" data-dst="leave">${esc(L('停止观看', 'Stop watching'))}</button>
            </div>
            ${controlling && state.paused ? `<div class="dst-warn">${esc(L('共享者的终端当前不在最前面，为安全起见远程输入已暂停，对方切回终端后自动恢复', 'Paused until the owner brings the terminal back to front'))}</div>` : ''}`);
        sidebar.banner(viewer.tabId, viewer.banner);
    }

    // 按顺序发送；请求在途时新按键合并成下一批，打字、方向键、粘贴都不会乱序
    function sendRemoteInput(viewer, data) {
        if (viewer.ended) return;
        viewer.queue += data;
        if (viewer.sending) return;
        viewer.sending = true;
        (async function drain() {
            while (viewer.queue && !viewer.ended) {
                const chunk = viewer.queue;
                viewer.queue = '';
                try {
                    await api('POST', `${sessionPath(viewer.sessionId)}/input`, { data: chunk });
                } catch (error) {
                    viewer.queue = '';
                    ext()?.flash?.(error.message, true);
                    if (error.status === 403 || error.status === 423) api('GET', `${sessionPath(viewer.sessionId)}/state`).then(state => applyParticipantState(viewer.sessionId, state)).catch(() => {});
                }
            }
            viewer.sending = false;
        })();
    }

    async function connectStream(viewer) {
        if (viewer.ended) return;
        viewer.controller?.abort();
        const controller = viewer.controller = new AbortController();
        const sidebar = ext();
        let gotSnapshot = false;
        let endReason = '';
        try {
            const res = await fetch(`${API}${sessionPath(viewer.sessionId)}/stream`, { headers: headers(), signal: controller.signal, cache: 'no-store' });
            if (!res.ok || !res.body) {
                const data = await res.json().catch(() => ({}));
                throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, code: data.code });
            }
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                let index;
                while ((index = buffer.indexOf('\n')) >= 0) {
                    const line = buffer.slice(0, index);
                    buffer = buffer.slice(index + 1);
                    if (!line) continue;
                    let event;
                    try { event = JSON.parse(line); } catch { continue; }
                    const tab = sidebar?.tab(viewer.tabId);
                    if (!tab?.term) continue;
                    if (event.type === 'snapshot') {
                        gotSnapshot = true;
                        viewer.attempt = 0;
                        tab.term.reset();
                        sidebar.setRemoteSize(viewer.tabId, event.session?.cols, event.session?.rows);
                        if (event.data) tab.term.write(event.data);
                    } else if (event.type === 'data') tab.term.write(event.data);
                    else if (event.type === 'resize') sidebar.setRemoteSize(viewer.tabId, event.cols, event.rows);
                    else if (event.type === 'state') applyParticipantState(viewer.sessionId, event.state);
                    else if (event.type === 'denied') toast(event.kind === 'control' ? L('共享者拒绝了你的控制申请', 'Control request denied') : L('共享者拒绝了你的观看申请', 'Watch request denied'), 'error');
                    else if (event.type === 'exit') tab.term.write(`\r\n\x1b[2m${L('[对方的终端已退出]', '[Remote terminal exited]')}\x1b[0m\r\n`);
                    else if (event.type === 'ended') endReason = event.reason || 'closed';
                    else if (event.type === 'error') throw Object.assign(new Error(event.error), { status: 403, code: event.code });
                }
            }
        } catch (error) {
            if (controller.signal.aborted || viewer.ended) return;
            if (error.status === 403 || error.status === 404 || error.status === 400) endReason = error.code === 'SHARED_TERMINAL_NONE' ? 'closed' : 'denied';
        }
        if (controller.signal.aborted || viewer.ended) return;
        if (endReason) {
            const tab = sidebar?.tab(viewer.tabId);
            const text = endReason === 'kicked' ? L('共享者已把你移出这个终端', 'The owner removed you from this terminal')
                : endReason === 'left' ? L('已停止观看', 'Stopped watching')
                    : endReason === 'denied' ? L('你已不能观看这个终端', 'You can no longer watch this terminal')
                        : L('共享者已停止共享终端', 'The owner stopped sharing the terminal');
            tab?.term?.write(`\r\n\x1b[33m${text}\x1b[0m\r\n`);
            sidebar?.updateRemote(viewer.tabId, { writable: false, statusText: text, exited: true });
            sidebar?.banner(viewer.tabId, null);
            viewer.ended = true;
            viewers.delete(viewer.sessionId);
            part.autoOpened.delete(viewer.sessionId);
            pollParticipant();
            return;
        }
        // 断线（网络抖动、对方电脑短暂不可达）：退避重连，回放会覆盖重复内容
        const delay = Math.min(8000, 400 * 2 ** Math.min(viewer.attempt, 4));
        viewer.attempt = gotSnapshot ? 0 : viewer.attempt + 1;
        sidebar?.updateRemote(viewer.tabId, { statusText: L('连接中断，正在重连…', 'Reconnecting…') });
        setTimeout(() => connectStream(viewer), delay);
    }

    // ══════════════════════ 启动 ══════════════════════
    let lastSession = null;
    function tick() {
        const sid = currentSession();
        if (sid !== lastSession) {
            lastSession = sid;
            refreshOwnerContext().then(pollParticipant);
        }
    }
    function init() {
        injectStyle();
        window.addEventListener('dragon-terminal:change', () => { updateShareButton(); if (owner.sessionId) heartbeatSoon(); });
        document.addEventListener('visibilitychange', () => { if (owner.sessionId) heartbeatSoon(); });
        window.addEventListener('blur', () => { if (owner.sessionId) heartbeatSoon(); });
        window.addEventListener('focus', () => { if (owner.sessionId) heartbeatSoon(); });
        const homeActive = () => document.visibilityState === 'visible' && !window.HomeToolFrame?.isOpen?.();
        setInterval(tick, 800);
        setInterval(() => { if (homeActive() && !viewers.has(part.sessionId)) pollParticipant(); }, POLL_MS);
        setInterval(() => { if (homeActive() && !owner.sessionId) refreshOwnerContext(); }, 20000);
        window.addEventListener('home:tool-frame', event => { if (!event.detail?.open && !viewers.has(part.sessionId)) { refreshOwnerContext().then(() => pollParticipant(true)); } });
        // 刷新页面不丢权限：服务端仍记得你在观看 / 控制，回到这个对话会自动重新打开对方的终端
        tick();
    }
    window.DragonSharedTerminal = { refresh: () => { lastSession = null; tick(); }, _owner: owner, _viewers: viewers };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
