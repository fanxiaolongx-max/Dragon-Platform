// 全局设置 › 硬件设备 里的广播字幕：填一个免费项目的 Gemini key，网页广播小窗的字幕和翻译就变成实时的。
// 由 shared/device-settings.js 按需加载；数据来自 /api/device-library/captions（backend/routes/device-library.js）。key 存进去后只看得到最后四位。
(function () {
    'use strict';
    if (window.ToolsDeviceCaptions) return;
    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
    const view = { slot: null, data: null, error: '', notice: null, busy: false, removing: false };

    async function api(method, body) {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        const res = await fetch('/api/device-library/captions', {
            method, cache: 'no-store', credentials: 'same-origin', body: body && JSON.stringify(body),
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }
    const btn = (action, text, extra = '') => `<button type="button" class="nds-btn ${extra}" data-cap="${action}" ${view.busy ? 'disabled' : ''}>${text}</button>`;
    function render() {
        const { slot, data } = view;
        if (!slot?.isConnected) return;
        const state = !data ? '' : data.saved ? L(`正在用结尾是 ${esc(data.tail)} 的 key，字幕是实时的。`, `Using the key ending in ${esc(data.tail)}. Captions are live.`) : L('还没填，字幕用平台的模型，每 5–11 秒出一段。', 'No key yet. Captions use the platform model, one part every 5–11 seconds.');
        slot.innerHTML = `<div class="nds-card"><h3 class="nds-title">${L('广播实时字幕', 'Live radio captions')}</h3>
            <p class="nds-desc">${L('网页广播小窗的字幕和翻译专用的 Gemini key。填没有绑付款的项目的 key，就不花钱；只用来听电台，对话不会用它。', 'A Gemini key used only for captions in the web radio window. A key from a project without billing costs nothing. Chats never use it.')}
                <a href="https://aistudio.google.com/api-keys" target="_blank" rel="noopener noreferrer">${L('打开谷歌的 key 页面', 'Open the Google key page')}</a></p>
            ${view.error ? `<p class="nds-desc nds-off">${esc(view.error)}</p>` : `<p class="nds-meta">${state}</p>`}
            ${data?.canEdit ? `<form class="nds-actions" data-cap-form style="margin-top:10px">
                <input class="nds-input" name="key" type="password" autocomplete="off" spellcheck="false" maxlength="300" placeholder="${data.saved ? L('粘贴新的 key 来更换', 'Paste a new key to replace it') : L('粘贴 key', 'Paste the key')}" aria-label="${L('字幕专用 key', 'Caption key')}" style="flex:1 1 200px;min-width:0" ${view.busy ? 'disabled' : ''}>
                <button type="submit" class="nds-btn is-main" ${view.busy ? 'disabled' : ''}>${view.busy ? L('正在试…', 'Checking…') : L('保存', 'Save')}</button>
                ${!data.saved ? '' : view.removing ? `<span class="nds-meta">${L('删掉后字幕改用平台的模型', 'Captions go back to the platform model')}</span>${btn('keep', L('取消', 'Cancel'))}${btn('remove', L('确定删除', 'Remove'), 'is-danger')}` : btn('remove', L('删除', 'Remove'))}</form>` : ''}
            ${view.notice ? `<div class="nds-notice ${view.notice.ok ? '' : 'is-error'}" role="status" style="margin-top:8px">${esc(view.notice.text)}</div>` : ''}</div>`;
    }
    async function change(method, body, text) {
        if (view.busy) return;
        view.busy = true; view.notice = null; render();
        try { view.data = await api(method, body); view.notice = { ok: true, text }; } catch (error) { view.notice = { ok: false, text: error.message }; }
        view.busy = view.removing = false; render();
    }
    function onClick(event) {
        const action = event.target.closest?.('[data-cap]')?.dataset.cap;
        if (!action || view.busy) return;
        if (action === 'remove' && view.removing) return change('DELETE', undefined, L('删掉了。', 'Removed.'));
        view.removing = action === 'remove'; render();
    }
    function onSubmit(event) {
        const form = event.target.closest?.('[data-cap-form]');
        if (!form) return;
        event.preventDefault();
        const key = form.elements.key.value.trim();
        if (!key) { view.notice = { ok: false, text: L('请先粘贴 key', 'Paste the key first') }; return render(); }
        change('POST', { key }, L('能用，存好了。重新打开字幕就是实时的。', 'It works and is saved. Turn captions off and on to go live.'));
    }
    async function renderInto(slot, { refresh = false } = {}) {
        view.slot = slot;
        slot.addEventListener('click', onClick);
        slot.addEventListener('submit', onSubmit);
        if (refresh) { view.removing = false; if (!view.busy) view.notice = null; }
        if (view.data) render();
        if (refresh || !view.data) { try { view.data = await api('GET'); view.error = ''; } catch (error) { view.error = error.message; } render(); }
    }
    window.ToolsDeviceCaptions = { render: renderInto };
})();
