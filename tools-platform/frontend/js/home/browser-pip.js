// Dragon 浏览器与已打开页面的画中画：两边都按主区全尺寸排版，收起的一方只做等比缩放，
// 因此不会被挤窄重排，切换也只动 transform。桌面端的浏览器是原生视图，切换时用画面快照衔接。
(function () {
    'use strict';
    const L = (zh, en) => /^en/.test(window.ToolsI18n?.getLanguage?.() || localStorage.getItem('tools_lang') || '') ? en : zh;
    const EASE = 'cubic-bezier(.22,1,.36,1)';
    const BAR = 28, EDGE = 14, RADIUS = 12, DRAG_SLOP = 5;
    const SNAPSHOT_MS = 1500;
    const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    /** host: { panel, surface, bridge, layout(), title(), close() } */
    function create(host) {
        const { panel, surface, bridge } = host;
        let front = null;               // 当前占满主区的一方：'browser' | 'page'；null 表示未启用
        let kept = false;               // 小窗出现后一直保留：换对话、换页面都不收起，直到用户关闭或改为并排
        let settled = true, epoch = 0, overlayKey = '', snapshotTimer = null;
        let place = { x: 1, y: 1 };     // 小窗在可用范围内的相对位置，窗口变化后仍贴着原来的角
        try { const saved = JSON.parse(localStorage.getItem('dragon_pip_place_v1')); if (saved && [saved.x, saved.y].every(v => v >= 0 && v <= 1)) place = saved; } catch { /* 用默认右下角 */ }

        const page = () => document.querySelector('.home-main');
        const nodes = () => front === 'browser' ? { full: panel, small: page() } : { full: page(), small: panel };
        const snapshot = document.createElement('img');
        snapshot.className = 'dc-pip-snapshot'; snapshot.alt = ''; snapshot.hidden = true;
        surface.append(snapshot);

        const card = document.createElement('div');
        card.className = 'dc-pip-card'; card.hidden = true;
        card.innerHTML = '<div class="dc-pip-bar"><span></span><button type="button" data-pip="split"><svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="14" height="12" rx="2"/><path d="M10 4v12"/></svg></button><button type="button" data-pip="close"><svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button></div><button type="button" class="dc-pip-hit" data-pip="swap"></button>';
        document.body.append(card);

        const context = () => document.body.classList.contains('v2-tool-open') ? 'tool' : 'chat';
        const prefKey = () => 'dragon_browser_layout_' + context();
        // 工具页被挤窄后很难用，默认画中画；对话适合与浏览器并排，默认保持并排
        function preferred() {
            let value = ''; try { value = localStorage.getItem(prefKey()) || ''; } catch { /* 默认值 */ }
            return value ? value === 'pip' : context() === 'tool';
        }
        const supported = () => innerWidth > 860 && !panel.classList.contains('is-swarm-canvas') && (!bridge || Boolean(bridge.pip));

        function region() {
            const side = document.getElementById('homeSidebar'), collapsed = document.body.classList.contains('v2-side-collapsed');
            const left = side && !collapsed ? Math.max(0, Math.round(side.getBoundingClientRect().right)) : 0;
            return { left, width: innerWidth - left, height: innerHeight };
        }
        function geometry() {
            const area = region(), width = Math.round(Math.max(280, Math.min(420, area.width * .24))), scale = width / area.width;
            const height = Math.round(area.height * scale), outer = height + BAR;
            const top = document.documentElement.classList.contains('desktop-win') ? 44 : EDGE;
            const free = { x: Math.max(0, area.width - width - EDGE * 2), y: Math.max(0, area.height - outer - top - EDGE) };
            const x = area.left + EDGE + Math.round(free.x * place.x), y = top + Math.round(free.y * place.y);
            return { area, scale, width, height, x, y, free, top, outer, transform: `translate(${x - area.left}px, ${y + BAR}px) scale(${scale})` };
        }
        function paint() {
            if (!front) return;
            const g = geometry(), { full, small } = nodes();
            document.body.style.setProperty('--dc-pip-left', g.area.left + 'px');
            full.style.transform = ''; full.classList.remove('is-pip');
            small.style.transform = g.transform; small.classList.add('is-pip');
            // 切换可交互状态要重算整页样式，数据多的页面很慢：动画期间先不动，停稳后再切
            if (settled) { full.inert = false; small.inert = true; }
            small.style.setProperty('--dc-pip-radius', RADIUS / g.scale + 'px');
            Object.assign(card.style, { left: g.x + 'px', top: g.y + 'px', width: g.width + 'px', height: g.outer + 'px' });
            const name = front === 'browser' ? (context() === 'tool' ? document.querySelector('.v2-tool-frame-title')?.textContent : '') || L('当前对话', 'Conversation') : host.title() || L('Dragon 浏览器', 'Dragon Browser');
            card.querySelector('.dc-pip-bar span').textContent = name;
            const labels = { swap: L(`切换到「${name}」，可拖动`, `Switch to ${name}. Drag to move`), split: L('改为并排显示', 'Show side by side'), close: L('关闭', 'Close') };
            for (const [key, value] of Object.entries(labels)) { const button = card.querySelector(`[data-pip="${key}"]`); button.title = value; button.setAttribute('aria-label', value); }
            card.querySelector('[data-pip="close"]').hidden = front === 'browser' && context() !== 'tool';
        }
        const cardRect = () => { const g = geometry(); return { x: g.x, y: g.y, width: g.width, height: g.outer }; };

        /** 浏览器原生视图当前能否显示；切换途中和缩成小窗时不能 */
        const nativeAllowed = () => !front || (front === 'browser' && settled);
        function syncOverlay(visible) {
            if (!bridge?.pip) return Promise.resolve();
            const rect = visible && front === 'browser' && settled ? cardRect() : null, key = JSON.stringify(rect);
            if (key === overlayKey) return Promise.resolve();
            overlayKey = key;
            return bridge.pip(rect);
        }
        async function takeSnapshot(early) {
            const source = await (early || bridge.snapshot().catch(() => null));
            if (!source || !front) return;
            // 窗口不可见时图片解码可能一直不返回，切换不能因此卡住
            await Promise.race([
                new Promise(resolve => { snapshot.onload = snapshot.onerror = resolve; snapshot.src = source; }).then(() => snapshot.decode().catch(() => {})),
                new Promise(resolve => setTimeout(resolve, 300))
            ]);
            if (!front) return;
            snapshot.hidden = false;
        }
        function watchSnapshot() {
            clearInterval(snapshotTimer); snapshotTimer = null;
            if (bridge && front === 'page') snapshotTimer = setInterval(() => { if (!document.hidden) takeSnapshot(); }, SNAPSHOT_MS);
        }
        const play = (node, frames, options) => node.animate(frames, { easing: EASE, fill: 'backwards', ...options }).finished.catch(() => {});

        // 原生画面要等小窗镜像和浏览器视图都就位，才撤掉底下的快照
        async function settle(run) {
            if (bridge && front === 'browser') {
                settled = true;
                await syncOverlay(true);
                if (run !== epoch) return;
                host.layout();
                setTimeout(() => { if (run === epoch && front === 'browser') snapshot.hidden = true; }, 250);
            } else { settled = true; host.layout(); }
            paint();
            watchSnapshot();
        }
        async function dockSmall(node, duration) {
            const g = geometry();
            card.hidden = false;
            const from = `translate(${g.x - g.area.left + g.width * .07}px, ${g.y + BAR + g.height * .07}px) scale(${g.scale * .86})`;
            await Promise.all([
                play(node, [{ transform: from, opacity: 0 }, { transform: g.transform, opacity: 1 }], { duration }),
                play(card, [{ transform: 'scale(.86)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration })
            ]);
        }

        async function enter(target) {
            const run = ++epoch;
            front = target; settled = false;
            document.body.classList.add('dc-pip');
            bridge?.action('pip-park', true);
            paint(); card.hidden = true; host.layout();
            if (!reduced()) {
                const g = geometry();
                if (target === 'browser') {
                    // 原来的页面从全屏缩到右下角，露出下面的浏览器
                    await Promise.all([
                        play(page(), [{ transform: 'translate(0px, 0px) scale(1)' }, { transform: g.transform }], { duration: 520 }),
                        play(panel, [{ opacity: .4, transform: 'scale(.975)' }, { opacity: 1, transform: 'none' }], { duration: 420 })
                    ]);
                    if (run !== epoch) return;
                    card.hidden = false;
                    play(card, [{ opacity: 0 }, { opacity: 1 }], { duration: 140 });
                } else {
                    if (bridge) await takeSnapshot();
                    if (run !== epoch) return;
                    await dockSmall(panel, 360);
                }
                if (run !== epoch) return;
            }
            card.hidden = false;
            await settle(run);
        }

        async function swap(target = front === 'browser' ? 'page' : 'browser') {
            if (!front || front === target || !settled) return;
            const run = ++epoch;
            const early = primed; primed = null;
            if (bridge && target === 'page') { await takeSnapshot(early); if (run !== epoch) return; }
            const before = geometry(), outgoing = nodes().full, incoming = nodes().small;
            settled = false;
            if (bridge) { await nextFrame(); if (run !== epoch) return; }
            host.layout(); syncOverlay(false);
            front = target; paint();
            if (!reduced()) {
                // 小窗原地长大铺满；原来的全屏页面压到下层，临近结束时再作为新的小窗弹出
                document.body.classList.add('dc-pip-swapping');
                card.hidden = true;
                // 只动 transform：显卡先把现有画面直接放大，停下后再重绘清晰，页面正忙也不掉帧。
                // 加上圆角之类的属性，整段动画就会退回页面主线程逐帧重画
                const grow = play(incoming, [{ transform: before.transform }, { transform: 'translate(0px, 0px) scale(1)' }], { duration: 520 });
                const recede = outgoing.animate([{ transform: 'none', opacity: 1 }, { transform: 'scale(.965)', opacity: .5 }], { duration: 300, easing: EASE, fill: 'both' });
                await recede.finished.catch(() => {});
                if (run === epoch) {
                    document.body.classList.remove('dc-pip-swapping');
                    recede.cancel();
                    await Promise.all([grow, dockSmall(outgoing, 340)]);
                } else recede.cancel();
                if (run !== epoch) return;
            }
            card.hidden = false;
            await settle(run);
        }

        function leave({ animate = true } = {}) {
            if (!front) return;
            const run = ++epoch, wasBrowser = front === 'browser', main = page(), g = geometry();
            syncOverlay(false);
            clearInterval(snapshotTimer); snapshotTimer = null;
            front = null; settled = true; drag = null;
            card.hidden = true; snapshot.hidden = true;
            for (const node of [main, panel]) { node.style.transform = ''; node.classList.remove('is-pip'); node.inert = false; node.getAnimations().forEach(item => item.cancel()); }
            document.body.classList.remove('dc-pip-swapping');
            bridge?.action('pip-park', false);
            const finish = () => { if (run === epoch) document.body.classList.remove('dc-pip'); host.layout(); };
            if (animate && wasBrowser && !reduced()) play(main, [{ transform: g.transform }, { transform: 'translate(0px, 0px) scale(1)' }], { duration: 440 }).then(finish);
            else finish();
        }

        /** 面板显示状态、所处页面或窗口大小变化后调用 */
        function sync(visible, want) {
            const enabled = visible && supported() && (kept || preferred());
            if (!enabled) { leave({ animate: !visible }); return; }
            // 被独立页面临时挡住后回来：仍是小窗，不盖住正在看的页面
            if (!front) { enter(want || (kept ? 'page' : 'browser')); kept = true; }
            else if (want && want !== front) swap(want);
            else { paint(); if (settled) syncOverlay(true); }
        }
        const forget = () => { kept = false; };
        function setPreferred(pip) { if (!pip) forget(); try { localStorage.setItem(prefKey(), pip ? 'pip' : 'split'); } catch { /* 仅本次生效 */ } host.changed(); }

        // 拖动与点击：网页小窗的指针事件和桌面镜像转来的事件走同一套逻辑
        let drag = null, primed = null;   // primed：按下时就开始截图，松开切换时不用再等
        function pointer({ type, x, y, dx, dy }) {
            if (!front || !settled) { drag = null; return; }
            if (type === 'down') { const g = geometry(); drag = { x: g.x, y: g.y, hit: hitAt(x, y), moved: false }; primed = bridge && front === 'browser' && drag.hit === 'swap' ? bridge.snapshot().catch(() => null) : null; return; }
            if (!drag) return;
            if (!drag.moved && Math.hypot(dx, dy) >= DRAG_SLOP) { drag.moved = true; card.classList.add('is-dragging'); }
            if (drag.moved && type !== 'cancel') {
                const g = geometry();
                place = { x: g.free.x ? Math.max(0, Math.min(1, (drag.x + dx - g.area.left - EDGE) / g.free.x)) : 0, y: g.free.y ? Math.max(0, Math.min(1, (drag.y + dy - g.top) / g.free.y)) : 0 };
                paint(); syncOverlay(true);
            }
            if (type === 'move') return;
            const { moved, hit } = drag; drag = null;
            card.classList.remove('is-dragging');
            if (moved || type !== 'up') primed = null;
            if (moved) { try { localStorage.setItem('dragon_pip_place_v1', JSON.stringify(place)); } catch { /* 下次用默认位置 */ } }
            else if (type === 'up') act(hit);
        }
        function hitAt(x, y) {
            const box = card.getBoundingClientRect();
            for (const button of card.querySelectorAll('.dc-pip-bar button:not([hidden])')) { const r = button.getBoundingClientRect(); if (x >= r.left - box.left && x <= r.right - box.left && y >= r.top - box.top && y <= r.bottom - box.top) return button.dataset.pip; }
            return 'swap';
        }
        function act(name) {
            if (name === 'swap') swap();
            else if (name === 'split') setPreferred(false);
            else if (front === 'browser') { forget(); window.HomeToolFrame?.close?.(); }   // 关掉的是工具小窗，浏览器回到对话默认的布局
            else host.close();
        }
        let origin = null;
        card.addEventListener('pointerdown', event => { if (event.button !== 0) return; const box = card.getBoundingClientRect(); origin = { x: event.clientX, y: event.clientY }; card.setPointerCapture(event.pointerId); pointer({ type: 'down', x: event.clientX - box.left, y: event.clientY - box.top, dx: 0, dy: 0 }); });
        for (const [name, type] of [['pointermove', 'move'], ['pointerup', 'up'], ['pointercancel', 'cancel']]) card.addEventListener(name, event => { if (!origin) return; pointer({ type, dx: event.clientX - origin.x, dy: event.clientY - origin.y }); if (type !== 'move') origin = null; });
        // 键盘触发（指针点击已在上面处理，detail 为 0 的才是键盘）
        card.addEventListener('click', event => { const button = event.target.closest('[data-pip]'); if (button && event.detail === 0) act(button.dataset.pip); });
        bridge?.onPip?.(pointer);
        window.addEventListener('tools:languagechange', paint);

        return { sync, swap, forget, get kept() { return kept; }, setPreferred, preferred, supported, nativeAllowed, syncOverlay, get front() { return front; } };
    }
    window.DragonBrowserPip = { create };
})();
