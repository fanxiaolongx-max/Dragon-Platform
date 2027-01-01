// 衣橱手记独立注册审批：同步挂载到 Dragon Claw 左下角「消息中心」与侧栏「运维待办」，管理员可直接一键同意或拒绝。
(function () {
    'use strict';
    if (window.WardrobeApprovals) return;

    const API = '/api/custom-tools/wardrobe-journal/private/admin/registrations';
    const POLL_MS = 15000;
    const ACTIVE_POLL_MS = 4000;
    const en = () => /^(en|en-US)$/.test(window.ToolsI18n?.getLanguage?.() || localStorage.getItem('tools_lang') || '');
    const L = (zh, english) => (en() ? english : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const toast = message => (window.showToast ? window.showToast(message) : console.info(message));

    const state = {
        items: [],
        pendingCount: 0,
        canManage: false,
        busyId: '',
        inflight: false,
        timer: 0,
        hosts: new Set(),
        drawer: null,
        seen: new Set()
    };

    function authHeaders(json) {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        return {
            ...(json ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        };
    }

    async function request(method, path = '', body) {
        const res = await fetch(`${API}${path}`, {
            method,
            credentials: 'same-origin',
            cache: 'no-store',
            headers: authHeaders(body !== undefined),
            body: body === undefined ? undefined : JSON.stringify(body)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, code: data.code });
        return data;
    }

    function ensureStyle() {
        if (document.getElementById('wardrobeApprovalsStyle')) return;
        const style = document.createElement('style');
        style.id = 'wardrobeApprovalsStyle';
        style.textContent = `
.wreg-host{width:min(1060px,100% - 80px);margin:8px auto 6px}
.wreg-host[hidden]{display:none}
.ops-inbox-panel .wreg-host{width:100%;margin:0 0 12px}
.wreg-head{display:flex;align-items:center;gap:8px;margin:8px 0;font-size:12.5px;font-weight:600;color:var(--v2-ink2,#4b5563)}
.wreg-head b{background:var(--v2-danger,#ef4444);color:#fff;border-radius:999px;padding:0 7px;font-size:11px;line-height:18px}
.wreg-card{border:1px solid color-mix(in srgb,var(--v2-accent,#10a37f) 28%,var(--v2-line,#e5e7eb));border-radius:12px;padding:12px 14px;margin-bottom:8px;background:color-mix(in srgb,var(--v2-accent,#10a37f) 4%,var(--v2-bg,#fff));display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;transition:opacity .16s ease,transform .16s ease}
.wreg-card.is-leaving{opacity:.45;transform:translateX(6px)}
.wreg-info{display:grid;gap:4px;min-width:0;flex:1 1 240px}
.wreg-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13.5px;color:var(--v2-ink,#1f2328)}
.wreg-app{font-size:11px;font-weight:600;padding:1px 7px;border-radius:999px;background:color-mix(in srgb,var(--v2-accent,#10a37f) 14%,transparent);color:var(--v2-accent,#0f8f6e)}
.wreg-title code{font:500 12px ui-monospace,Menlo,monospace;padding:1px 6px;border-radius:6px;background:var(--v2-chip,#f2f2f4);color:var(--v2-ink2,#4b5563)}
.wreg-meta{font-size:12px;color:var(--v2-ink3,#8a9099);overflow-wrap:anywhere}
.wreg-note{font-size:12.5px;color:var(--v2-ink2,#374151);background:var(--v2-chip,#f2f2f4);padding:6px 9px;border-radius:8px;margin-top:2px;overflow-wrap:anywhere}
.wreg-actions{display:flex;align-items:center;gap:8px;flex:none;align-self:center}
.wreg-btn{border:1px solid var(--v2-line-strong,#d6d6db);background:var(--v2-bg,#fff);color:var(--v2-ink,#1f2328);border-radius:8px;padding:6px 12px;font-size:12.5px;font-weight:600;cursor:pointer;transition:background .15s,filter .15s}
.wreg-btn:hover{background:var(--v2-chip,#f2f2f4)}
.wreg-btn:disabled{opacity:.5;cursor:default}
.wreg-btn.primary{background:var(--v2-accent,#10a37f);border-color:var(--v2-accent,#10a37f);color:#fff}
.wreg-btn.primary:hover{filter:brightness(1.06)}
.wreg-btn.danger{color:var(--v2-danger,#ef4444);border-color:color-mix(in srgb,var(--v2-danger,#ef4444) 38%,var(--v2-line-strong,#d6d6db))}
.wreg-btn.danger:hover{background:color-mix(in srgb,var(--v2-danger,#ef4444) 9%,transparent)}
.wreg-overlay{position:fixed;inset:0;z-index:2420;background:rgba(15,17,21,.35);display:flex;justify-content:flex-end;opacity:0;transition:opacity .18s ease}
.wreg-overlay.show{opacity:1}
.wreg-drawer{width:min(460px,100vw);height:100%;background:var(--v2-bg,#fff);color:var(--v2-ink,#1f2328);border-left:1px solid var(--v2-line,#e7e7ea);display:flex;flex-direction:column;box-shadow:-12px 0 40px rgba(0,0,0,.14);transform:translateX(24px);transition:transform .2s cubic-bezier(.2,.8,.2,1)}
.wreg-overlay.show .wreg-drawer{transform:none}
.wreg-drawer-head{display:flex;align-items:center;gap:10px;padding:16px 18px 12px;border-bottom:1px solid var(--v2-line,#e7e7ea)}
.wreg-drawer-head h3{margin:0;font-size:15.5px;flex:1}
.wreg-drawer-body{flex:1;overflow:auto;padding:14px 16px 20px}
.wreg-drawer-empty{padding:36px 12px;text-align:center;color:var(--v2-ink3,#8a9099);font-size:13px;line-height:1.7}
.wreg-x{border:0;background:transparent;color:var(--v2-ink3,#8a9099);font-size:20px;line-height:1;cursor:pointer;padding:4px 7px;border-radius:8px}
.wreg-x:hover{background:var(--v2-chip,#f2f2f4)}
@media (max-width:700px){.wreg-host{width:calc(100% - 32px)}}
`;
        document.head.appendChild(style);
    }

    function relativeTime(ms) {
        if (!ms) return '';
        const diff = Math.max(0, Math.round((Date.now() - ms) / 1000));
        if (diff < 60) return L('刚刚', 'just now');
        if (diff < 3600) return L(`${Math.floor(diff / 60)} 分钟前`, `${Math.floor(diff / 60)}m ago`);
        if (diff < 86400) return L(`${Math.floor(diff / 3600)} 小时前`, `${Math.floor(diff / 3600)}h ago`);
        return new Date(ms).toLocaleString();
    }

    function summarizeDevice(ua) {
        const text = String(ua || '');
        if (!text) return '';
        const os = /iPhone|iPad/i.test(text) ? 'iOS'
            : /Android/i.test(text) ? 'Android'
            : /Mac OS X/i.test(text) ? 'macOS'
            : /Windows/i.test(text) ? 'Windows' : '';
        const browser = /MicroMessenger/i.test(text) ? L('微信内置浏览器', 'WeChat')
            : /Edg\//i.test(text) ? 'Edge'
            : /Chrome\//i.test(text) ? 'Chrome'
            : /Safari\//i.test(text) ? 'Safari' : '';
        return [os, browser].filter(Boolean).join(' · ');
    }

    function appNameOf(item) {
        return item?.appName || L('衣橱手记', 'Wardrobe Journal');
    }

    function cardHtml(item) {
        const busy = state.busyId === item.id;
        const name = item.displayName && item.displayName !== item.username ? item.displayName : item.username;
        const appName = appNameOf(item);
        const device = summarizeDevice(item.userAgent);
        const fullTime = item.createdAt ? new Date(item.createdAt).toLocaleString() : '';
        return `<div class="wreg-card" data-wreg-id="${esc(item.id)}">
            <div class="wreg-info">
                <div class="wreg-title"><span class="wreg-app">${esc(appName)}</span><strong>${esc(name)}</strong><code>@${esc(item.username)}</code></div>
                <div class="wreg-meta" title="${esc(fullTime)}">${esc(L('申请开通独立账号', 'Account registration request'))}${item.createdAt ? ` · ${esc(relativeTime(item.createdAt))}` : ''}${device ? ` · ${esc(device)}` : ''}</div>
                ${item.note ? `<div class="wreg-note">${esc(L('备注：', 'Note: '))}${esc(item.note)}</div>` : ''}
            </div>
            <div class="wreg-actions">
                <button type="button" class="wreg-btn primary" data-wreg-action="approve" ${busy ? 'disabled' : ''}>${esc(busy ? L('处理中…', 'Working…') : L('同意注册', 'Approve'))}</button>
                <button type="button" class="wreg-btn danger" data-wreg-action="reject" ${busy ? 'disabled' : ''}>${esc(L('拒绝', 'Reject'))}</button>
            </div>
        </div>`;
    }

    function emitChange() {
        const total = state.canManage ? state.pendingCount : 0;
        window.dispatchEvent(new CustomEvent('tools:wardrobe-approvals', { detail: { total, canManage: state.canManage } }));
    }

    function renderHost(host) {
        if (!host || !host.isConnected) {
            state.hosts.delete(host);
            return;
        }
        ensureStyle();
        host.classList.add('wreg-host');
        const list = state.canManage ? state.items : [];
        host.hidden = !list.length;
        if (!list.length) {
            host.innerHTML = '';
            return;
        }
        host.innerHTML = `<div class="wreg-head"><span>${esc(L('账号注册审批', 'Registration approvals'))}</span><b>${list.length}</b></div>${list.map(cardHtml).join('')}`;
    }

    function renderDrawer() {
        if (!state.drawer?.isConnected) return;
        const body = state.drawer.querySelector('.wreg-drawer-body');
        if (!body) return;
        const list = state.canManage ? state.items : [];
        body.innerHTML = list.length
            ? list.map(cardHtml).join('')
            : `<div class="wreg-drawer-empty">${esc(L('当前所有注册申请已处理完成。', 'All registration requests have been reviewed.'))}</div>`;
    }

    function renderAll() {
        for (const host of [...state.hosts]) renderHost(host);
        renderDrawer();
    }

    async function decide(id, action, cardEl) {
        if (!id || state.busyId) return;
        const item = state.items.find(entry => entry.id === id);
        state.busyId = id;
        cardEl?.classList.add('is-leaving');
        cardEl?.querySelectorAll('button').forEach(btn => { btn.disabled = true; });
        try {
            await request('POST', `/${encodeURIComponent(id)}/${action}`, {});
            state.items = state.items.filter(entry => entry.id !== id);
            state.pendingCount = state.items.length;
            const appName = appNameOf(item);
            toast(action === 'approve'
                ? L(`已同意「${item?.displayName || item?.username || id}」的注册申请（${appName}）`, `Approved "${item?.username || id}" (${appName})`)
                : L(`已拒绝「${item?.displayName || item?.username || id}」的注册申请（${appName}）`, `Declined "${item?.username || id}" (${appName})`));
            window.refreshAlertCenterBadge?.();
            emitChange();
            renderAll();
        } catch (error) {
            toast(error.message || L('审批处理失败', 'Action failed'));
            cardEl?.classList.remove('is-leaving');
            await refresh();
        } finally {
            state.busyId = '';
            renderAll();
        }
    }

    function bindClicks(container) {
        if (!container || container.dataset.wregBound) return;
        container.dataset.wregBound = '1';
        container.addEventListener('click', event => {
            const btn = event.target.closest('[data-wreg-action]');
            if (!btn || btn.disabled) return;
            const action = btn.dataset.wregAction;
            if (action === 'refresh') { refresh(); return; }
            if (action === 'close') { closeDrawer(); return; }
            if (action !== 'approve' && action !== 'reject') return;
            const card = btn.closest('[data-wreg-id]');
            const id = card?.dataset.wregId;
            if (id) decide(id, action, card);
        });
    }

    function closeDrawer() {
        if (!state.drawer) return;
        const node = state.drawer;
        state.drawer = null;
        node.classList.remove('show');
        setTimeout(() => node.remove(), 190);
    }

    function openDrawer() {
        ensureStyle();
        if (state.drawer?.isConnected) {
            refresh();
            renderDrawer();
            return;
        }
        const overlay = document.createElement('div');
        overlay.className = 'wreg-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', L('运维待办 · 注册审批', 'Ops tasks · Registration approvals'));
        overlay.innerHTML = `<div class="wreg-drawer">
            <header class="wreg-drawer-head">
                <h3>${esc(L('运维待办 · 注册审批', 'Ops · Registration approvals'))}</h3>
                <button type="button" class="wreg-btn" data-wreg-action="refresh">${esc(L('刷新', 'Refresh'))}</button>
                <button type="button" class="wreg-x" data-wreg-action="close" aria-label="${esc(L('关闭', 'Close'))}">×</button>
            </header>
            <div class="wreg-drawer-body"></div>
        </div>`;
        overlay.addEventListener('click', event => { if (event.target === overlay) closeDrawer(); });
        bindClicks(overlay);
        document.body.appendChild(overlay);
        state.drawer = overlay;
        renderDrawer();
        refresh();
        requestAnimationFrame(() => overlay.classList.add('show'));
    }

    function renderInto(host) {
        if (!host) return;
        ensureStyle();
        state.hosts.add(host);
        bindClicks(host);
        renderHost(host);
        refresh();
    }

    async function refresh() {
        if (state.inflight) return;
        state.inflight = true;
        try {
            const data = await request('GET', '?status=pending');
            state.canManage = data.canManage === true;
            const list = state.canManage && Array.isArray(data.items) ? data.items : [];
            const fresh = list.filter(item => !state.seen.has(item.id));
            if (state.seen.size > 0 && fresh.length && !state.drawer?.isConnected) {
                toast(L(`收到 ${fresh.length} 条新注册申请待审批，可在运维待办或消息中心处理`, `${fresh.length} new registration request(s) pending approval`));
            }
            list.forEach(item => state.seen.add(item.id));
            state.items = list;
            state.pendingCount = state.canManage ? (Number(data.pendingCount) || list.length) : 0;
        } catch (error) {
            if (error.status === 401 || error.status === 403) {
                state.canManage = false;
                state.items = [];
                state.pendingCount = 0;
            }
        } finally {
            state.inflight = false;
        }
        emitChange();
        renderAll();
    }

    function anyHostVisible() {
        if (state.drawer?.isConnected) return true;
        for (const host of state.hosts) {
            if (host.isConnected && !host.hidden && host.offsetParent !== null) return true;
        }
        return false;
    }

    function schedule() {
        clearTimeout(state.timer);
        const delay = window.HomeToolFrame?.isOpen?.() ? 30000 : (anyHostVisible() ? ACTIVE_POLL_MS : POLL_MS);
        state.timer = setTimeout(async () => {
            if (!document.hidden) await refresh();
            schedule();
        }, delay);
    }

    function init() {
        refresh().finally(schedule);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
        window.addEventListener('focus', () => { if (!window.HomeToolFrame?.isOpen?.()) refresh(); });
        window.addEventListener('keydown', event => { if (event.key === 'Escape' && state.drawer?.isConnected) closeDrawer(); });
        for (const ev of ['tools:languagechange', 'tools:custom-languagechange']) window.addEventListener(ev, renderAll);
        window.addEventListener('storage', event => {
            if (['tools_user', 'tools_tenant_id', 'tools_token'].includes(event.key)) refresh();
        });
    }

    window.WardrobeApprovals = {
        count: () => (state.canManage ? state.pendingCount : 0),
        available: () => state.canManage,
        items: () => state.items.slice(),
        refresh,
        renderInto,
        openDrawer,
        closeDrawer
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();
