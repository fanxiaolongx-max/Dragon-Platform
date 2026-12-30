// 全局设置 › 硬件设备 里的电视频道：加台、试播、排序、改名、删除。卡片下次打开「电视」就用新的频道表。
// 由 shared/device-settings.js 按需加载；数据来自 /api/device-library/tv（backend/routes/device-library.js）。
(function () {
    'use strict';
    if (window.ToolsDeviceTv) return;

    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
    // trial：{ id 或 url, name, state: 'busy' | 'ok' | 'bad', src, text }
    const view = { slot: null, data: null, error: '', notice: null, draft: { name: '', url: '' }, trial: null, busy: false, deleting: '', renaming: '' };

    async function api(method, path = '', body) {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        const res = await fetch(`/api/device-library/tv${path}`, {
            method, cache: 'no-store', credentials: 'same-origin', body: body && JSON.stringify(body),
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }
    async function load() {
        try { view.data = await api('GET'); view.error = ''; } catch (error) { view.error = error.message; }
    }

    const btn = (action, text, { extra = '', off = false, label = '' } = {}) => `<button type="button" class="nds-btn ${extra}" data-tv="${action}" ${label ? `aria-label="${esc(label)}" title="${esc(label)}"` : ''} ${off || view.busy ? 'disabled' : ''}>${text}</button>`;
    const hostOf = url => { try { return new URL(url).hostname; } catch (_) { return ''; } };

    function trialBox() {
        const { trial } = view;
        if (!trial) return '';
        const text = trial.state === 'busy' ? L('正在试播，最多等半分钟…', 'Trying it, up to half a minute…') : trial.text;
        return `<div data-tv-trial style="padding:8px 0 12px">${trial.src ? `<video src="${trial.src}" controls autoplay playsinline style="display:block;width:100%;max-width:400px;border-radius:10px;background:#000"></video>` : ''}
            <p class="nds-desc ${trial.state === 'bad' ? 'nds-off' : ''}" role="status" style="margin-top:6px">${esc(text)}</p></div>`;
    }

    function row(item, i, all) {
        const edit = view.data.canEdit;
        const name = view.renaming === item.id
            ? `<form class="nds-actions" data-tv-form="rename"><input class="nds-input" name="name" maxlength="${view.data.nameMax}" value="${esc(item.name)}" aria-label="${L('台名', 'Channel name')}"><button type="submit" class="nds-btn is-main">${L('保存', 'Save')}</button>${btn('cancel', L('取消', 'Cancel'))}</form>`
            : `<div class="nds-name">${i + 1}. ${esc(item.name)}</div><p class="nds-meta">${esc(hostOf(item.url))}${item.own ? L(' · 自己加的', ' · added by you') : ''}</p>`;
        const actions = !edit || view.renaming === item.id ? '' : view.deleting === item.id
            ? `<span class="nds-meta">${L('从频道表里删掉？', 'Remove this channel?')}</span>${btn('cancel', L('取消', 'Cancel'))}${btn('delete', L('确定删除', 'Remove'), { extra: 'is-danger' })}`
            : `${btn('try', L('试播', 'Try'), { off: view.trial?.state === 'busy' })}${btn('up', '↑', { off: i === 0, label: L('上移', 'Move up') })}${btn('down', '↓', { off: i === all.length - 1, label: L('下移', 'Move down') })}${btn('top', L('置顶', 'To top'), { off: i === 0 })}${btn('rename', L('改名', 'Rename'))}${btn('delete', L('删除', 'Delete'), { extra: 'is-danger', off: all.length === 1 })}`;
        return `<div class="nds-row" data-tv-item="${esc(item.id)}"><div style="min-width:0">${name}</div><div class="nds-actions">${actions}</div>${view.trial?.id === item.id ? `<div style="flex:1 1 100%">${trialBox()}</div>` : ''}</div>`;
    }

    function render() {
        const { slot, data } = view;
        if (!slot?.isConnected) return;
        const scroll = slot.querySelector('[data-scroll]')?.scrollTop || 0;
        const { channels = [], canEdit = false, often = true, missing = 0, max = 60, nameMax = 12 } = data || {};
        const full = channels.length >= max, trying = view.trial?.state === 'busy';
        slot.innerHTML = `<div class="nds-card"><h3 class="nds-title">${L('电视频道', 'TV channels')}</h3>
            <p class="nds-desc">${L(`AI Passport 上「电视」里的台，现在 ${channels.length} 个，最多 ${max} 个。改完不用更新卡片，下次打开「电视」就是新的。`, `Channels in the TV app on AI Passport: ${channels.length} of up to ${max}. Changes show the next time you open TV; no update needed.`)}</p>
            ${view.error ? `<p class="nds-desc nds-off">${esc(view.error)}</p>` : ''}
            ${canEdit ? `<form class="nds-actions" data-tv-form="add" style="margin:10px 0 4px">
                <input class="nds-input" name="name" maxlength="${nameMax}" autocomplete="off" value="${esc(view.draft.name)}" placeholder="${L('台名', 'Channel name')}" aria-label="${L('台名', 'Channel name')}" style="width:130px">
                <input class="nds-input" name="url" type="url" autocomplete="off" value="${esc(view.draft.url)}" placeholder="${L('直播地址，例如 https://…/live.m3u8', 'Stream address, e.g. https://…/live.m3u8')}" aria-label="${L('直播地址', 'Stream address')}" style="flex:1 1 220px">
                ${btn('try-new', L('试播', 'Try'), { off: trying })}<button type="submit" class="nds-btn is-main" ${view.busy || trying || full ? 'disabled' : ''}>${view.busy ? L('正在保存…', 'Saving…') : L('添加', 'Add')}</button></form>
                <p class="nds-meta">${L('支持 .m3u8 和 .flv 直播地址，请用电视台自己公开的。放不了的台不会加进去。', 'Use .m3u8 or .flv live addresses published by the station itself. A channel that cannot be played is not added.')}</p>` : data ? `<p class="nds-desc">${L('只有管理员能改频道。', 'Only administrators can change channels.')}</p>` : ''}
            ${view.trial && !view.trial.id ? trialBox() : ''}
            ${view.notice ? `<div class="nds-notice ${view.notice.ok ? '' : 'is-error'}" role="status" style="margin:8px 0">${esc(view.notice.text)}</div>` : ''}
            <div data-scroll style="max-height:420px;overflow:auto;margin-top:8px">${channels.map(row).join('')}</div>
            ${canEdit ? `<div class="nds-actions" style="padding-top:10px;border-top:1px solid var(--nsw-line,#f1f5f9);justify-content:space-between">
                <label class="nds-meta" style="display:inline-flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" data-tv-often ${often ? 'checked' : ''} ${view.busy ? 'disabled' : ''}>${L('常看的台自动排到最前（最多 6 个）', 'Put the channels I watch most first (up to 6)')}</label>
                ${missing ? btn('restore', L(`加回删掉的 ${missing} 个自带台`, `Bring back ${missing} built-in`), { off: full }) : ''}</div>` : ''}</div>`;
        const list = slot.querySelector('[data-scroll]');
        list.scrollTop = scroll;
    }

    function endTrial() {
        if (view.trial?.src) URL.revokeObjectURL(view.trial.src);
        view.trial = null;
    }
    async function tryIt(target) {
        endTrial();
        view.notice = null;
        const trial = view.trial = { ...target, state: 'busy', src: '', text: '' };
        render();
        try {
            const got = await api('POST', '/try', target);
            if (view.trial !== trial) return;
            trial.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(got.video), ch => ch.charCodeAt(0))], { type: 'video/mp4' }));
            trial.state = 'ok';
            const size = got.width ? `${got.width}×${got.height}` : '';
            trial.text = got.slow ? L(`能放，但收得有点慢，看的时候可能会卡。${size}`, `It plays, but arrives slowly and may stutter. ${size}`) : L(`能放。这是刚收到的 8 秒，${size}。`, `It plays. These are 8 seconds just received, ${size}.`);
        } catch (error) {
            if (view.trial !== trial) return;
            trial.state = 'bad';
            trial.text = L(`放不了：${error.message}。`, `Cannot play: ${error.message}`);
        }
        render();
    }

    /** 改一处：服务器返回改完的整张表。 */
    async function save(method, path, body, text) {
        if (view.busy) return false;
        view.busy = true;
        view.notice = null;
        render();
        let ok = true;
        try {
            view.data = await api(method, path, body);
            if (text) view.notice = { ok: true, text };
        } catch (error) { ok = false; view.notice = { ok: false, text: error.message }; }
        view.busy = false;
        render();
        return ok;
    }

    async function onClick(event) {
        const action = event.target.closest?.('[data-tv]')?.dataset.tv;
        if (!action || view.busy) return;
        const id = event.target.closest('[data-tv-item]')?.dataset.tvItem;
        const channels = view.data?.channels || [], at = channels.findIndex(item => item.id === id);
        if (action === 'try-new') {
            if (!view.draft.url.trim()) { view.notice = { ok: false, text: L('请先填直播地址', 'Enter the stream address first') }; return render(); }
            return tryIt({ url: view.draft.url.trim() });
        }
        if (action === 'try') return tryIt({ id });
        if (action === 'restore') return save('POST', '/restore', {}, L('加回来了，排在最后。', 'Added back at the end.'));
        if (['up', 'down', 'top'].includes(action)) {
            const ids = channels.map(item => item.id), to = action === 'top' ? 0 : at + (action === 'up' ? -1 : 1);
            ids.splice(to, 0, ids.splice(at, 1)[0]);
            await save('POST', '/order', { ids });
            // 重画后让手指和键盘还停在这个台上
            const row = [...view.slot.querySelectorAll('[data-tv-item]')].find(item => item.dataset.tvItem === id);
            row?.scrollIntoView({ block: 'nearest' });
            return row?.querySelector(`[data-tv="${action}"]`)?.focus({ preventScroll: true });
        }
        if (action === 'cancel') { view.deleting = view.renaming = ''; return render(); }
        if (action === 'rename') { view.renaming = id; view.deleting = ''; render(); return view.slot.querySelector('[data-tv-form=rename] input')?.select(); }
        if (action === 'delete') {
            if (view.deleting !== id) { view.deleting = id; view.renaming = ''; return render(); }
            view.deleting = '';
            if (view.trial?.id === id) endTrial();
            await save('DELETE', `/${id}`, undefined, L(`已删掉「${channels[at].name}」。`, `Removed "${channels[at].name}".`));
        }
    }

    async function onSubmit(event) {
        const form = event.target.closest?.('[data-tv-form]');
        if (!form) return;
        event.preventDefault();
        const name = form.elements.name.value.trim();
        if (form.dataset.tvForm === 'rename') {
            if (await save('POST', `/${form.closest('[data-tv-item]').dataset.tvItem}`, { name })) { view.renaming = ''; render(); }
            return;
        }
        const url = form.elements.url.value.trim();
        if (!name || !url) { view.notice = { ok: false, text: L('请填台名和直播地址', 'Enter a name and a stream address') }; return render(); }
        if (await save('POST', '', { name, url }, L(`加好了「${name}」，卡片下次打开「电视」就能看到。`, `Added "${name}". It shows the next time you open TV on the device.`))) {
            view.draft = { name: '', url: '' };
            if (view.trial && !view.trial.id) endTrial();
            render();
        }
    }
    function onInput(event) {
        const form = event.target.closest?.('[data-tv-form=add]');
        if (form) view.draft = { name: form.elements.name.value, url: form.elements.url.value };
    }
    function onChange(event) {
        if (event.target.matches?.('[data-tv-often]')) save('POST', '/often', { on: event.target.checked });
    }

    /** slot 每次重画都是新的元素；内容留在这里，不用每次重新读。 */
    async function renderInto(slot, { refresh = false } = {}) {
        view.slot = slot;
        slot.addEventListener('click', onClick);
        slot.addEventListener('submit', onSubmit);
        slot.addEventListener('input', onInput);
        slot.addEventListener('change', onChange);
        if (refresh) { view.deleting = view.renaming = ''; if (!view.busy) view.notice = null; if (view.trial?.state !== 'busy') endTrial(); }
        if (view.data) render();
        if (refresh || !view.data) { await load(); render(); }
    }

    window.ToolsDeviceTv = { render: renderInto };
})();
