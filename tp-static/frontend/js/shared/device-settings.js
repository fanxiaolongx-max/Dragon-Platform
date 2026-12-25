// 全局设置 › 硬件设备：本人的语音设备（设备钥匙），丢了可以停用，找回来再恢复。
// 切换到该页签时按需加载；数据来自 /api/device-keys（backend/routes/device.js），只返回当前账号自己的设备，不含钥匙明文。
(function () {
    'use strict';
    if (window.ToolsDeviceSettings) return;

    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
    const view = { content: null, devices: [], notice: null, error: '', busy: false, seq: 0 };

    async function api(method, path = '', body) {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        const res = await fetch(`/api/device-keys${path}`, {
            method, cache: 'no-store', body: body ? JSON.stringify(body) : undefined,
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }

    function ensureStyle() {
        if (document.getElementById('tools-device-settings-style')) return;
        const style = document.createElement('style');
        style.id = 'tools-device-settings-style';
        style.textContent = `
.nds{display:flex;flex-direction:column;gap:14px;color:var(--nsw-ink,#0f172a);font-size:13px}
.nds-card{border:1px solid var(--nsw-line,#e2e8f0);border-radius:12px;background:var(--nsw-side,#fff);padding:14px 16px}
.nds-desc,.nds-meta{color:var(--nsw-ink3,#64748b);font-size:12px;line-height:1.7;margin:0}
.nds-row{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--nsw-line,#f1f5f9)}
.nds-row:first-child{border-top:0}
.nds-name{font-weight:800;overflow-wrap:anywhere}
.nds-off{color:#dc2626}
.nds-btn{height:32px;padding:0 12px;border:1px solid var(--nsw-line,#cbd5e1);border-radius:8px;background:var(--nsw-bg,#fff);color:var(--nsw-ink,#0f172a);font-size:12px;font-weight:700;cursor:pointer}
.nds-btn.is-danger{color:#dc2626}.nds-btn:disabled{opacity:.55;cursor:not-allowed}
.nds-notice{padding:8px 12px;border-radius:8px;font-size:12px;background:#ecfdf5;color:#047857}
.nds-notice.is-error{background:#fef2f2;color:#b91c1c}`;
        document.head.appendChild(style);
    }

    const when = at => at ? new Date(at).toLocaleString(L('zh-CN', 'en-US'), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : L('从未使用', 'never');

    function render() {
        if (!view.content?.isConnected) return;
        const active = view.devices.filter(item => !item.revoked);
        const rows = active.map(item => `<div class="nds-row" data-id="${esc(item.id)}"><div>
                <div class="nds-name">${esc(item.name)}${item.disabled ? ` <span class="nds-off">${L('已停用', 'Disabled')}</span>` : ''}</div>
                <p class="nds-meta">${L('最近使用', 'Last used')}：${esc(when(item.lastUsedAt))}</p></div>
                <button type="button" class="nds-btn ${item.disabled ? '' : 'is-danger'}" data-device="toggle" ${view.busy ? 'disabled' : ''}>${item.disabled ? L('恢复使用', 'Enable') : L('停用这台设备', 'Disable device')}</button></div>`).join('');
        view.content.innerHTML = `<div class="nds">
            ${view.notice ? `<div class="nds-notice ${view.notice.ok ? '' : 'is-error'}" role="status">${esc(view.notice.text)}</div>` : ''}
            <div class="nds-card">${view.error ? `<p class="nds-desc">${esc(view.error)}</p>` : rows || `<p class="nds-desc">${L('还没有设备。', 'No devices yet.')}</p>`}</div>
            <p class="nds-desc">${L('设备丢了就先停用：它会立刻连不上你的账号，找回来再恢复，不用重新配置。', 'Lost a device? Disable it: it loses access to your account at once. Enable it again when it turns up; no setup needed.')}</p>
            ${active.some(item => !item.disabled) ? `<div><button type="button" class="nds-btn" data-device="test" ${view.busy ? 'disabled' : ''}>${L('发一条测试提醒', 'Send a test alert')}</button></div>` : ''}
        </div>`;
    }

    async function load() {
        try { view.devices = (await api('GET')).devices || []; view.error = ''; } catch (error) { view.error = error.message; }
    }

    async function act(work, done) {
        view.busy = true; render();
        try { await work(); view.notice = { ok: true, text: done }; } catch (error) { view.notice = { ok: false, text: error.message }; }
        await load();
        view.busy = false; render();
    }

    async function onClick(event) {
        const action = event.target.closest?.('[data-device]')?.dataset.device;
        if (!action || view.busy) return;
        if (action === 'test') return act(() => api('POST', '/test-alert'), L('已发出，设备在一分钟内会响。', 'Sent. The device will chime within a minute.'));
        const item = view.devices.find(device => device.id === event.target.closest('[data-id]')?.dataset.id);
        if (!item) return;
        await act(() => api('POST', `/${encodeURIComponent(item.id)}/disabled`, { disabled: !item.disabled }), item.disabled ? L('已恢复。', 'Enabled.') : L('已停用，设备现在连不上你的账号了。', 'Disabled. The device can no longer reach your account.'));
    }

    async function renderInto(content) {
        ensureStyle();
        if (view.content !== content) { view.content = content; content.addEventListener('click', onClick); }
        view.notice = null;
        const seq = ++view.seq;
        content.innerHTML = `<div class="nav-settings-empty">${esc(L('正在加载…', 'Loading…'))}</div>`;
        await load();
        if (seq !== view.seq || (typeof window.__isCurrentNavSettingsRender === 'function' && !window.__isCurrentNavSettingsRender('devices', content))) return;
        render();
    }

    window.ToolsDeviceSettings = { render: renderInto };
})();
