// 全局设置 › 硬件设备 里的固件版本：现在用哪一版、设备最近下载的是哪一版、历史和更新说明，可以换回旧版。
// 由 shared/device-settings.js 按需加载；数据来自 /api/device-library/firmware（backend/routes/device-library.js）。
(function () {
    'use strict';
    if (window.ToolsDeviceFirmware) return;

    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
    const view = { slot: null, data: null, error: '', notice: null, asking: '', busy: false };

    async function api(method, path = '', body) {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        const res = await fetch(`/api/device-library/firmware${path}`, {
            method, cache: 'no-store', credentials: 'same-origin', body: body && JSON.stringify(body),
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }
    const when = at => new Date(at).toLocaleString(L('zh-CN', 'en-US'), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
    const btn = (action, text, extra = '') => `<button type="button" class="nds-btn ${extra}" data-fw="${action}" ${view.busy ? 'disabled' : ''}>${text}</button>`;

    function deviceLine(item) {
        const live = view.data.current;
        const text = L(`${esc(item.name)}：${when(item.at)} 下载了 ${esc(item.version)}`, `${esc(item.name)}: downloaded ${esc(item.version)} on ${when(item.at)}`);
        return item.sha256 === live?.sha256 ? text : `${text}${L(`，还没装 ${esc(live.version)}`, `, ${esc(live.version)} not installed yet`)}`;
    }
    function row(item) {
        const { data } = view, live = item.sha256 === data.current?.sha256;
        const actions = live ? `<span class="nds-meta" style="color:#0f766e;font-weight:800">${L('正在使用', 'In use')}</span>`
            : !data.canEdit ? '' : view.asking === item.sha256
                ? `<span class="nds-meta">${L(`让所有卡片都换成 ${esc(item.version)}？`, `Switch every device to ${esc(item.version)}?`)}</span>${btn('cancel', L('取消', 'Cancel'))}${btn('switch', L('确定换', 'Switch'), 'is-main')}`
                : btn('ask', L('换成这一版', 'Use this version'));
        return `<div class="nds-row" data-fw-item="${esc(item.sha256)}"><div style="min-width:0;flex:1 1 220px"><div class="nds-name">${esc(item.version)}</div>
            <p class="nds-meta">${L(`${when(item.publishedAt)} 发布`, `Published ${when(item.publishedAt)}`)} · ${(item.size / 1048576).toFixed(1)} MB</p>
            ${item.notes ? `<p class="nds-desc" style="overflow-wrap:anywhere">${esc(item.notes)}</p>` : ''}</div><div class="nds-actions">${actions}</div></div>`;
    }
    function render() {
        const { slot, data } = view;
        if (!slot?.isConnected) return;
        const scroll = slot.querySelector('[data-scroll]')?.scrollTop || 0;
        slot.innerHTML = `<div class="nds-card"><h3 class="nds-title">${L('固件版本', 'Firmware versions')}</h3>
            <p class="nds-desc">${data ? L(`AI Passport 发布过的固件，留最近 ${data.keep} 版。换版本后，开着自动更新的卡片会在亮着、没人用、电量够 20% 时自己装；也可以在卡片上选「在线更新」。`, `Firmware published for AI Passport; the last ${data.keep} are kept. After a switch, devices with automatic updates install it while awake, idle and above 20% battery, or choose Online update on the device.`) : ''}</p>
            ${view.error ? `<p class="nds-desc nds-off">${esc(view.error)}</p>` : ''}
            ${data?.current ? data.devices.map(item => `<p class="nds-meta">📟 ${deviceLine(item)}</p>`).join('') : ''}
            ${view.notice ? `<div class="nds-notice ${view.notice.ok ? '' : 'is-error'}" role="status" style="margin:8px 0">${esc(view.notice.text)}</div>` : ''}
            ${data ? `<div data-scroll style="max-height:420px;overflow:auto;margin-top:8px">${data.items.map(row).join('') || `<p class="nds-desc">${L('还没有发布过固件。', 'Nothing published yet.')}</p>`}</div>` : ''}
            ${data && !data.canEdit && data.items.length ? `<p class="nds-desc">${L('只有管理员能换版本。', 'Only administrators can switch versions.')}</p>` : ''}</div>`;
        const list = slot.querySelector('[data-scroll]');
        if (list) list.scrollTop = scroll;
    }

    async function onClick(event) {
        const action = event.target.closest?.('[data-fw]')?.dataset.fw;
        if (!action || view.busy) return;
        const sha256 = event.target.closest('[data-fw-item]').dataset.fwItem;
        const focus = name => [...view.slot.querySelectorAll('[data-fw-item]')].find(item => item.dataset.fwItem === sha256)?.querySelector(`[data-fw="${name}"]`)?.focus({ preventScroll: true });
        if (action === 'ask') { view.asking = sha256; view.notice = null; render(); return focus('cancel'); }
        view.asking = '';
        if (action === 'cancel') { render(); return focus('ask'); }
        const { version } = view.data.items.find(item => item.sha256 === sha256);
        view.busy = true;
        render();
        try {
            view.data = await api('POST', '/restore', { sha256 });
            view.notice = { ok: true, text: L(`已换成 ${version}，卡片空闲时会自己装。`, `Switched to ${version}. Devices install it when idle.`) };
        } catch (error) { view.notice = { ok: false, text: error.message }; }
        view.busy = false;
        render();
    }

    /** slot 每次重画都是新的元素；内容留在这里，不用每次重新读。 */
    async function renderInto(slot, { refresh = false } = {}) {
        view.slot = slot;
        slot.addEventListener('click', onClick);
        if (refresh && !view.busy) { view.asking = ''; view.notice = null; }
        if (view.data) render();
        if (refresh || !view.data) {
            try { view.data = await api('GET'); view.error = ''; } catch (error) { view.error = error.message; }
            render();
        }
    }

    window.ToolsDeviceFirmware = { render: renderInto };
})();
