/* 工作表标签：左右还有更多表时给出渐隐和箭头，“全部表”面板列出每一张表，可搜索、可键盘选择。
 * 名称、行数、紧急数都直接取自标签本身，不另存一份。 */
(function () {
    const text = (key, params) => (typeof SLAT === 'function' ? SLAT(key, params) : key);
    const strip = () => document.querySelector('.sla-section-tabs');
    const toggle = () => document.querySelector('.sla-all-sheets');
    let panel = null;

    /** 标签上去掉每张表都一样的前后缀，免得只看得到“PBI_自动抓取-…”；去掉后重名的保留全名 */
    function shortNames(titles) {
        const short = titles.map(title => title
            .replace(/^(?:独立表|Standalone table|Other table)\s*[:：]\s*/i, '')
            .replace(/^PBI[_-]自动抓取[-_\s]*/i, '')
            .replace(/[-_\s]*(?:Latest|\(Latest\))$/i, '')
            .trim() || title);
        return short.map((name, index) => (short.indexOf(name) === short.lastIndexOf(name) ? name : titles[index]));
    }

    function syncEdges() {
        const tabs = strip(), row = tabs?.closest('.sla-tabs-row');
        if (!row) return;
        const left = tabs.scrollLeft > 2, right = tabs.scrollLeft + tabs.clientWidth < tabs.scrollWidth - 2;
        row.classList.toggle('more-left', left);
        row.classList.toggle('more-right', right);
        for (const button of row.querySelectorAll('.sla-tabs-step')) {
            button.hidden = !left && !right;
            button.disabled = button.dataset.step === '-1' ? !left : !right;
        }
    }

    function revealActive() {
        const tabs = strip(), active = tabs?.querySelector('.sla-section-tab.active');
        if (!active) return;
        const start = active.offsetLeft - tabs.offsetLeft, end = start + active.offsetWidth;
        if (start < tabs.scrollLeft + 40 || end > tabs.scrollLeft + tabs.clientWidth - 40) tabs.scrollLeft = start - (tabs.clientWidth - active.offsetWidth) / 2;
    }

    function sync() {
        syncEdges();
        revealActive();
        syncEdges();
        if (panel) paint();
    }

    function item(tab) {
        const button = document.createElement('button'), name = document.createElement('span'), count = document.createElement('span');
        button.type = 'button';
        button.className = 'sla-sheet-item';
        button.dataset.secId = tab.dataset.secId;
        button.title = tab.title;
        if (tab.classList.contains('active')) button.setAttribute('aria-current', 'true');
        name.className = 'name';
        name.textContent = tab.querySelector('.tab-name').textContent;
        button.append(name);
        const urgent = tab.querySelector('.tab-urgent');
        if (urgent && !urgent.hidden) button.append(urgent.cloneNode(true));
        count.className = 'count';
        count.textContent = text('sla.tabs.rows', { count: tab.querySelector('.tab-count').textContent });
        button.append(count);
        return button;
    }

    function paint() {
        const words = panel.querySelector('input').value.trim().toLowerCase().split(/\s+/).filter(Boolean), list = panel.querySelector('.sla-sheet-list');
        const groups = { monitored: [], other: [] };
        for (const tab of strip()?.children || []) {
            const haystack = `${tab.title} ${tab.textContent}`.toLowerCase();
            if (!words.every(word => haystack.includes(word))) continue;
            const mode = window.AppState?.[tab.dataset.secId]?.mode;
            groups[mode && mode !== 'other' ? 'monitored' : 'other'].push(tab);
        }
        list.replaceChildren();
        for (const [key, tabs] of Object.entries(groups)) {
            if (!tabs.length) continue;
            const heading = document.createElement('h4'), grid = document.createElement('div');
            heading.textContent = `${text('sla.tabs.' + key)} ${tabs.length}`;
            grid.className = 'sla-sheet-grid';
            grid.append(...tabs.map(item));
            list.append(heading, grid);
        }
        if (!list.children.length) {
            const empty = document.createElement('p');
            empty.textContent = text('sla.tabs.none');
            list.append(empty);
        }
    }

    function close(focus) {
        if (!panel) return;
        panel.remove();
        panel = null;
        toggle()?.setAttribute('aria-expanded', 'false');
        if (focus) toggle()?.focus({ preventScroll: true });
    }

    /** 列表高度按窗口剩余空间算，下方放不下时先把标签条滚到上面 */
    function fit() {
        const row = panel.closest('.sla-tabs-row'), list = panel.querySelector('.sla-sheet-list');
        const room = () => window.innerHeight - row.getBoundingClientRect().bottom - 96;
        if (room() < 260) window.scrollBy({ top: row.getBoundingClientRect().top - 130, behavior: 'instant' });
        list.style.maxHeight = `${Math.max(200, Math.min(560, room()))}px`;
    }

    function open() {
        const button = toggle();
        panel = document.createElement('div');
        panel.className = 'sla-sheet-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', text('sla.tabs.pick'));
        const search = document.createElement('input'), list = document.createElement('div');
        search.type = 'search';
        search.autocomplete = 'off';
        search.placeholder = text('sla.tabs.search');
        search.setAttribute('aria-label', search.placeholder);
        list.className = 'sla-sheet-list';
        panel.append(search, list);
        button.closest('.sla-tabs-row').append(panel);
        button.setAttribute('aria-expanded', 'true');
        paint();
        fit();
        search.addEventListener('input', paint);
        const current = list.querySelector('[aria-current]');
        if (current) list.scrollTop = current.offsetTop - list.clientHeight / 2;
        search.focus({ preventScroll: true });
    }

    document.addEventListener('click', event => {
        const target = event.target;
        if (!target?.closest) return;
        if (target.closest('.sla-all-sheets')) return panel ? close(true) : open();
        const step = target.closest('.sla-tabs-step');
        if (step) {
            const tabs = strip(), smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
            return tabs.scrollBy({ left: Number(step.dataset.step) * tabs.clientWidth * .8, behavior: smooth ? 'smooth' : 'auto' });
        }
        const picked = target.closest('.sla-sheet-item');
        if (picked) {
            close(true);
            return window.SLAUpload?.activateSectionTab(picked.dataset.secId);
        }
        // 重画列表时被点的节点可能已经不在面板里，所以按路径判断
        if (panel && !event.composedPath().includes(panel)) close(false);
    });
    document.addEventListener('keydown', event => {
        if (!panel || event.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); return close(true); }
        if (!panel.contains(event.target)) return;
        const items = [...panel.querySelectorAll('.sla-sheet-item')], index = items.indexOf(document.activeElement);
        if (event.key === 'Enter' && index < 0 && items.length) { event.preventDefault(); return items[0].click(); }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const next = index + (event.key === 'ArrowDown' ? 1 : -1);
        (items[next] || (next < 0 ? panel.querySelector('input') : items[index]))?.focus();
    });
    // scroll 不冒泡，只能在捕获阶段统一监听
    document.addEventListener('scroll', event => { if (event.target?.classList?.contains('sla-section-tabs')) syncEdges(); }, { capture: true, passive: true });
    window.addEventListener('resize', () => { syncEdges(); if (panel) fit(); }, { passive: true });
    window.addEventListener('tools:languagechange', () => {
        const button = toggle();
        if (button) button.textContent = text('sla.tabs.all', { count: strip().children.length });
        document.querySelectorAll('.sla-tabs-step').forEach(step => step.setAttribute('aria-label', text(step.dataset.step === '-1' ? 'sla.tabs.left' : 'sla.tabs.right')));
        close(false);
    });
    window.SLASheetTabs = { sync, shortNames };
})();
