// 全局设置 › 硬件设备 里的卡片主界面：小应用排序、隐藏。每页 4×3，和卡片上一样。
// 由 shared/device-settings.js 按需加载；数据来自 /api/device-library/desk（backend/routes/device-library.js）。
(function () {
    'use strict';
    if (window.ToolsDeviceDesk) return;

    const PAGE = 12, GLYPH = 28;
    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
    const view = { slot: null, data: null, error: '', notice: null, picked: '', resetting: false, busy: false, drag: null, dropped: { id: '', at: 0 } };
    const pictures = new Map();

    async function api(method, body, path = '') {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        const res = await fetch(`/api/device-library/desk${path}`, {
            method, cache: 'no-store', credentials: 'same-origin', body: body && JSON.stringify(body),
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }

    /** 卡片用的图标：28×28，每像素一个字节的透明度。 */
    function picture({ id, glyph }) {
        if (!pictures.has(id)) {
            const canvas = Object.assign(document.createElement('canvas'), { width: GLYPH, height: GLYPH }), ink = canvas.getContext('2d');
            const image = ink.createImageData(GLYPH, GLYPH);
            [...atob(glyph)].forEach((ch, i) => { image.data.fill(255, i * 4, i * 4 + 3); image.data[i * 4 + 3] = ch.charCodeAt(0); });
            ink.putImageData(image, 0, 0);
            pictures.set(id, canvas.toDataURL());
        }
        return pictures.get(id);
    }

    const btn = (action, text, { extra = '', off = false } = {}) => `<button type="button" class="nds-btn ${extra}" data-desk="${action}" ${off || view.busy ? 'disabled' : ''}>${text}</button>`;
    const isTop = item => !item.hidden && view.data.top.includes(item.id);
    /** 卡片上看到的顺序：常用的在前，其余按自己排的。 */
    const shownOf = data => [...(data?.top || []).map(id => data.items.find(item => item.id === id)), ...(data?.items || []).filter(item => !item.hidden && !data.top.includes(item.id))];
    const app = item => `<button type="button" data-desk-app="${esc(item.id)}" aria-pressed="${view.picked === item.id}" ${view.data.canEdit ? (item.hidden || isTop(item) ? '' : 'data-desk-movable') : 'disabled'}><span style="background:#${esc(item.color)}" ${isTop(item) ? `class="is-top" title="${L('常用，自动靠前', 'Used often, moved to the front')}"` : ''}><img src="${picture(item)}" alt="" width="28" height="28" draggable="false"></span>${esc(item.name)}</button>`;
    const STYLE = `<style>
        [data-device-desk] .desk-pages{display:flex;flex-wrap:wrap;gap:12px;margin-top:10px}
        [data-device-desk] .desk-page{display:grid;grid-template-columns:repeat(4,1fr);align-content:start;gap:8px 2px;width:232px;padding:12px 6px;border-radius:18px;background:linear-gradient(#070b1a,#1d2f66)}
        [data-device-desk] .desk-hidden{display:flex;flex-wrap:wrap;gap:8px 2px;margin-top:6px}
        [data-desk-app]{display:flex;flex-direction:column;align-items:center;gap:4px;width:55px;min-width:0;padding:0;border:0;background:none;color:#dce6ff;font:inherit;font-size:12px;line-height:1.3;white-space:nowrap;cursor:pointer}
        [data-desk-app]:disabled{cursor:default}
        [data-desk-app] span{display:grid;place-items:center;width:42px;height:42px;border-radius:12px;outline:2px solid transparent;outline-offset:2px}
        [data-desk-app] .is-top{position:relative}
        [data-desk-app] .is-top::after{content:'★';position:absolute;top:-6px;right:-6px;width:16px;height:16px;border-radius:50%;background:#facc15;color:#422006;font-size:10px;line-height:16px;text-align:center}
        [data-desk-app][aria-pressed=true] span,[data-desk-app]:focus-visible span{outline-color:#fff}
        [data-desk-app]:focus{outline:none}
        [data-desk-app] img{pointer-events:none}
        [data-desk-app] span{transition:transform .18s ease,box-shadow .18s ease}
        [data-desk-movable]{cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
        .is-sorting [data-desk-app]{transition:transform .26s cubic-bezier(.2,.8,.2,1);will-change:transform}
        .is-sorting [data-desk-app].is-held{position:relative;z-index:5;transition:none;cursor:grabbing}
        .is-sorting [data-desk-app].is-held.is-landing{transition:transform .2s cubic-bezier(.2,.8,.2,1)}
        [data-desk-app].is-held:not(.is-landing) span{transform:scale(1.16);box-shadow:0 10px 24px rgba(0,0,0,.5)}
        @media (prefers-reduced-motion:reduce){[data-device-desk] [data-desk-app],[data-device-desk] [data-desk-app] span{transition:none!important}}
        [data-device-desk] .desk-hidden [data-desk-app]{color:inherit;opacity:.65}
        [data-device-desk] .desk-hidden [data-desk-app][aria-pressed=true]{opacity:1}
        [data-device-desk] .desk-hidden [data-desk-app][aria-pressed=true] span,[data-device-desk] .desk-hidden [data-desk-app]:focus-visible span{outline-color:#4f46e5}
        [data-device-desk] .desk-bar{position:sticky;bottom:0;z-index:1;min-height:34px;margin-top:10px;padding:6px 0;align-items:center;background:var(--nsw-card,#fff)}</style>`;

    function render() {
        const { slot, data } = view;
        if (!slot?.isConnected || view.drag) return; // 正在拖的时候不重画，松手后会再画
        const before = places();
        const items = data?.items || [], shown = shownOf(data), front = data?.top.length || 0, hidden = items.filter(item => item.hidden);
        const picked = items.find(item => item.id === view.picked), at = shown.indexOf(picked);
        const pages = Array.from({ length: Math.ceil(shown.length / PAGE) }, (_, i) => shown.slice(i * PAGE, (i + 1) * PAGE));
        const actions = !picked ? `<span class="nds-meta">${L('按住图标拖动就能换位置，手机上长按再拖；也可以点一下再选怎么改。', 'Drag an icon to move it (press and hold on a phone), or pick one to change it.')}</span>`
            : picked.hidden ? `<span class="nds-meta">${esc(picked.name)}</span>${btn('show', L('放回主界面', 'Show again'), { extra: 'is-main' })}`
            : isTop(picked) ? `<span class="nds-meta">${L(`「${esc(picked.name)}」常用，自动排在前面`, `${esc(picked.name)}: used often, kept in front`)}</span>${picked.id === data.always ? '' : btn('hide', L('隐藏', 'Hide'))}`
            : `<span class="nds-meta">${esc(picked.name)}</span>${btn('left', L('← 往前', '← Earlier'), { off: at === front })}${btn('right', L('往后 →', 'Later →'), { off: at === shown.length - 1 })}${btn('first', L('到最前', 'To front'), { off: at === front })}${btn('last', L('到最后', 'To end'), { off: at === shown.length - 1 })}${picked.id === data.always ? '' : btn('hide', L('隐藏', 'Hide'))}`;
        const reset = !data?.changed ? '' : view.resetting
            ? `<span class="nds-meta">${L('恢复成原来的顺序，全部显示？', 'Restore the original order and show everything?')}</span>${btn('keep', L('取消', 'Cancel'))}${btn('reset', L('确定恢复', 'Restore'), { extra: 'is-danger' })}`
            : btn('reset', L('恢复默认', 'Restore default'));
        slot.innerHTML = `${STYLE}<div class="nds-card"><h3 class="nds-title">${L('卡片主界面', 'Home screen')}</h3>
            <p class="nds-desc">${L('AI Passport 主界面上应用的顺序，不用的可以隐藏。底部的对话、听歌、录音、看书固定不动。改完等卡片联网空闲时生效，亮着一般一分钟内。', 'The order of apps on AI Passport; hide the ones you do not use. Talk, music, recording and books stay at the bottom. Changes arrive when the device is online and idle, usually within a minute while its screen is on.')}</p>
            ${view.error ? `<p class="nds-desc nds-off">${esc(view.error)}</p>` : ''}
            ${data && !data.canEdit ? `<p class="nds-desc">${L('只有管理员能改。', 'Only administrators can change this.')}</p>` : ''}
            <div class="desk-pages">${pages.map((page, i) => `<div class="desk-page" role="group" aria-label="${L(`第 ${i + 1} 页`, `Page ${i + 1}`)}">${page.map(app).join('')}</div>`).join('')}</div>
            ${hidden.length ? `<p class="nds-desc" style="margin-top:12px">${L(`已隐藏 ${hidden.length} 个`, `${hidden.length} hidden`)}</p><div class="desk-hidden">${hidden.map(app).join('')}</div>` : ''}
            ${data?.canEdit ? `<div class="nds-actions desk-bar">${actions}</div>` : ''}
            ${view.notice ? `<div class="nds-notice ${view.notice.ok ? '' : 'is-error'}" role="status" style="margin:8px 0">${esc(view.notice.text)}</div>` : ''}
            ${data?.canEdit ? `<div class="nds-actions" style="padding-top:10px;border-top:1px solid var(--nsw-line,#f1f5f9);justify-content:space-between">
                <label class="nds-meta" style="display:inline-flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" data-desk-often ${data.often ? 'checked' : ''} ${view.busy ? 'disabled' : ''}>${L(`常用的自动排到最前（最多 ${data.max} 个，标 ★；两周里用过 3 天才算，一天最多变一次）`, `Move apps I use often to the front (up to ${data.max}, marked ★; needs 3 days of use in two weeks, changes at most once a day)`)}</label><span class="nds-actions">${reset}</span></div>` : ''}</div>`;
        slide(before);
    }

    const icons = () => [...view.slot.querySelectorAll('.desk-page [data-desk-app]')];
    /** 图标相对本区域的位置，页面滚动不影响。 */
    function places() {
        const base = view.slot.getBoundingClientRect();
        return new Map(icons().map(el => { const box = el.getBoundingClientRect(); return [el.dataset.deskApp, { x: box.left - base.left, y: box.top - base.top, w: box.width, h: box.height }]; }));
    }
    /** 重画后，换了位置的图标从原来的地方滑过去。 */
    function slide(before) {
        if (!before.size || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const now = places();
        for (const el of icons()) {
            const from = before.get(el.dataset.deskApp), to = now.get(el.dataset.deskApp);
            if (from && Math.hypot(from.x - to.x, from.y - to.y) > 1) el.animate([{ transform: `translate(${from.x - to.x}px,${from.y - to.y}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
        }
    }

    const focus = (selector, fallback) => { const find = one => view.slot.querySelector(one); (find(`${selector}:not(:disabled)`) || find(fallback))?.focus({ preventScroll: true }); };
    /** 先按新的样子画，存不了再换回来。 */
    async function save(items, text = '') {
        const before = view.data;
        view.busy = true;
        view.notice = null;
        const gone = items.filter(item => item.hidden).map(item => item.id);
        view.data = { ...before, top: before.top.filter(id => !gone.includes(id)), items: [...items.filter(item => !item.hidden), ...items.filter(item => item.hidden)] };
        render();
        try {
            view.data = await api('POST', { order: view.data.items.map(item => item.id), hidden: view.data.items.filter(item => item.hidden).map(item => item.id) });
            if (text) view.notice = { ok: true, text };
        } catch (error) { view.data = before; view.notice = { ok: false, text: error.message }; }
        view.busy = false;
        render();
    }
    function moved(id, to) {
        const shown = view.data.items.filter(item => !item.hidden), rest = shown.filter(item => !isTop(item)), from = rest.findIndex(item => item.id === id);
        rest.splice(to, 0, rest.splice(from, 1)[0]);
        // 自动靠前的留在自己原来排的位置上，以后不常用了还回那里
        return [...shown.map(item => (isTop(item) ? item : rest.shift())), ...view.data.items.filter(item => item.hidden)];
    }

    async function onClick(event) {
        if (view.busy || view.drag || !view.data?.canEdit) return;
        const id = event.target.closest?.('[data-desk-app]')?.dataset.deskApp;
        if (id) {
            if (id === view.dropped.id && performance.now() - view.dropped.at < 300) return; // 松手带出来的点击
            view.picked = view.picked === id ? '' : id;
            view.notice = null;
            render();
            return focus(`[data-desk-app="${id}"]`);
        }
        const action = event.target.closest?.('[data-desk]')?.dataset.desk;
        if (!action) return;
        if (action === 'keep') { view.resetting = false; return render(); }
        if (action === 'reset') {
            if (!view.resetting) { view.resetting = true; return render(); }
            view.resetting = false;
            view.busy = true;
            render();
            try { view.data = await api('DELETE'); view.notice = { ok: true, text: L('恢复好了。', 'Restored.') }; } catch (error) { view.notice = { ok: false, text: error.message }; }
            view.busy = false;
            return render();
        }
        const { picked } = view, item = view.data.items.find(one => one.id === picked);
        if (!item) return;
        const rest = view.data.items.filter(one => !one.hidden && !isTop(one)), at = rest.indexOf(item);
        if (action === 'hide' || action === 'show') {
            const items = view.data.items.filter(one => one !== item), next = { ...item, hidden: action === 'hide' };
            view.picked = '';
            return save(action === 'hide' ? [...items, next] : [...items.filter(one => !one.hidden), next, ...items.filter(one => one.hidden)],
                action === 'hide' ? L(`已隐藏「${item.name}」。`, `Hid "${item.name}".`) : L(`「${item.name}」放回来了，排在最后。`, `"${item.name}" is back at the end.`));
        }
        await save(moved(picked, { left: at - 1, right: at + 1, first: 0, last: rest.length - 1 }[action]));
        focus(`[data-desk="${action}"]`, `[data-desk-app="${picked}"]`);
    }

    async function onChange(event) {
        if (!event.target.matches?.('[data-desk-often]') || view.busy) return;
        const on = event.target.checked;
        view.busy = true;
        view.notice = null;
        render();
        try { view.data = await api('POST', { on }, '/often'); } catch (error) { view.notice = { ok: false, text: error.message }; }
        view.busy = false;
        render();
    }

    // 拖动排序：图标跟着手走，其余图标实时让位，松手才保存。只改 transform，不动页面结构。
    const HOLD = 350, EDGE = 56;
    let press = null;
    const blockScroll = event => { if (view.drag && event.cancelable) event.preventDefault(); };
    const blockMenu = event => { if (view.drag) event.preventDefault(); };
    const LISTEN = [['pointermove', onPointerMove], ['pointerup', onPointerUp], ['pointercancel', onPointerCancel], ['keydown', onDragKey, true], ['contextmenu', blockMenu, true], ['blur', onPointerCancel]];

    function onPointerDown(event) {
        const el = event.target.closest?.('[data-desk-movable]');
        if (!el || press || view.drag || event.button || !event.isPrimary) return;
        const touch = /touch|pen/.test(event.pointerType);
        press = { id: el.dataset.deskApp, el, pointer: event.pointerId, touch, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY };
        if (touch) press.timer = setTimeout(() => begin(), HOLD);
        el.addEventListener('touchmove', blockScroll, { passive: false });
        LISTEN.forEach(([type, fn, capture]) => window.addEventListener(type, fn, capture));
    }
    function release() {
        if (!press) return;
        clearTimeout(press.timer);
        press.el.removeEventListener('touchmove', blockScroll);
        LISTEN.forEach(([type, fn, capture]) => window.removeEventListener(type, fn, capture));
        press = null;
    }
    function begin() {
        // 上一次还没存完就先等着，存完后手一动就开始
        if (!press || view.busy || view.drag || !view.slot?.isConnected) return;
        const list = icons(), from = list.findIndex(el => el.dataset.deskApp === press.id);
        if (from < 0) return release();
        list.forEach(one => one.getAnimations().forEach(motion => motion.cancel())); // 位置要按停稳后的量
        const cells = [...places().values()], base = view.slot.getBoundingClientRect(), el = list[from];
        let scroller = view.slot.parentElement;
        while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
        view.drag = { list, cells, from, to: from, front: view.data.top.length, el, scroller: scroller || document.scrollingElement, grabX: press.startX - base.left, grabY: press.startY - base.top };
        view.slot.classList.add('is-sorting');
        el.classList.add('is-held');
        follow();
    }
    function follow() {
        const { drag } = view;
        if (!drag || drag.landing || !press) return;
        const frame = drag.scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : drag.scroller.getBoundingClientRect();
        const near = press.y < frame.top + EDGE ? press.y - frame.top - EDGE : press.y > frame.bottom - EDGE ? press.y - frame.bottom + EDGE : 0;
        if (near) drag.scroller.scrollTop += Math.max(-EDGE, Math.min(EDGE, near)) / 5;
        const base = view.slot.getBoundingClientRect(), x = press.x - base.left, y = press.y - base.top;
        drag.el.style.transform = `translate(${x - drag.grabX}px,${y - drag.grabY}px)`;
        aim(x, y);
        drag.frame = requestAnimationFrame(follow);
    }
    /** 离手最近的格子就是新位置；拖出主界面则回到原位。 */
    function aim(x, y) {
        const { drag } = view, { cells } = drag;
        let to = drag.from, best = Infinity;
        cells.forEach((cell, i) => {
            const far = Math.hypot(x - cell.x - cell.w / 2, y - cell.y - cell.h / 2);
            if (far < best) { best = far; to = i; }
        });
        to = best > 130 ? drag.from : Math.max(drag.front, to);
        if (to === drag.to) return;
        drag.to = to;
        drag.list.forEach((el, i) => {
            if (i === drag.from) return;
            const at = i > drag.from && i <= to ? i - 1 : i < drag.from && i >= to ? i + 1 : i;
            el.style.transform = at === i ? '' : `translate(${cells[at].x - cells[i].x}px,${cells[at].y - cells[i].y}px)`;
        });
    }
    function onPointerMove(event) {
        if (!press || event.pointerId !== press.pointer) return;
        press.x = event.clientX;
        press.y = event.clientY;
        if (view.drag) return;
        const far = Math.hypot(press.x - press.startX, press.y - press.startY);
        if (press.touch) { if (far > 10) release(); } else if (far > 5) begin();
    }
    function onPointerUp(event) {
        if (!press || event.pointerId !== press.pointer) return;
        press.x = event.clientX;
        press.y = event.clientY;
        land(true);
    }
    function onPointerCancel(event) { if (press && (event.type === 'blur' || event.pointerId === press.pointer)) land(false); }
    function onDragKey(event) {
        if (event.key !== 'Escape' || !view.drag) return;
        event.preventDefault();
        event.stopPropagation();
        land(false);
    }
    async function land(keep) {
        const { drag } = view, id = press?.id;
        if (drag && !drag.landing) {
            const base = view.slot.getBoundingClientRect();
            if (keep) aim(press.x - base.left, press.y - base.top); else aim(Infinity, Infinity);
        }
        release();
        if (!drag || drag.landing) return;
        drag.landing = true;
        cancelAnimationFrame(drag.frame);
        view.dropped = { id, at: performance.now() };
        const { cells, from, to, front, el } = drag;
        el.classList.add('is-landing');
        el.style.transform = `translate(${cells[to].x - cells[from].x}px,${cells[to].y - cells[from].y}px)`;
        await new Promise(resolve => setTimeout(resolve, 210));
        if (view.drag !== drag) return; // 期间页面重新打开过
        view.drag = null;
        if (to !== from) save(moved(id, to - front)); else render();
        view.slot.classList.remove('is-sorting');
    }

    /** slot 每次重画都是新的元素；内容留在这里，不用每次重新读。 */
    async function renderInto(slot, { refresh = false } = {}) {
        release();
        view.drag = null;
        view.slot = slot;
        slot.addEventListener('click', onClick);
        slot.addEventListener('change', onChange);
        slot.addEventListener('pointerdown', onPointerDown);
        if (refresh) { view.resetting = false; if (!view.busy) view.notice = null; }
        if (view.data) render();
        if (refresh || !view.data) {
            try { view.data = await api('GET'); view.error = ''; } catch (error) { view.error = error.message; }
            render();
        }
    }

    window.ToolsDeviceDesk = { render: renderInto };
})();
