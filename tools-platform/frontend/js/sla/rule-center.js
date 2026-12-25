/**
 * sla/rule-center.js - 规则中心：五类预警规则的统一编辑界面
 *
 * 左侧切换规则类型，中间编辑，右侧用当前导入的数据实时试算。编辑只改内存里的草稿，
 * 点“保存并应用”才写入服务端；执行规则的仍是 risk-rules.js / other-rules.js，这里不复制判断逻辑。
 */
(function () {
    'use strict';

    const t = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const esc = value => String(value ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
    const clone = value => JSON.parse(JSON.stringify(value));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    const uid = prefix => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

    const MODES = ['rectification', 'special', 'risk', 'sr', 'vulnerability'];
    const META = {
        rectification: { zh: '整改', en: 'Rectification', icon: 'wrench', file: 'PBI_自动抓取-整改详单_整改_Latest', id: ['task_id'] },
        special: { zh: 'CPT 专项风险', en: 'CPT special risk', icon: 'shield', file: 'PBI_自动抓取-CPT风险详表_Latest', id: ['task_id'] },
        risk: { zh: '常规风险', en: 'Regular risk', icon: 'alert', file: 'PBI_自动抓取-风险详单_Latest', id: ['task_id'] },
        sr: { zh: 'SR', en: 'SR', icon: 'phone', file: 'PBI_自动抓取-详单-SR_Latest', id: ['sr_num', 'sr_id', 'task_id'] },
        vulnerability: { zh: '漏洞预警', en: 'Vulnerability', icon: 'bug', file: 'PBI_自动抓取-详单漏洞_漏洞预警_Latest', id: ['task_id', 'vuln_id', 'vulnerability_id', '漏洞编号'] }
    };
    const ICONS = {
        wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8 6.2 21l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.6-.7-.7-2.6z"/>',
        shield: '<path d="M12 3l7 3v5c0 4.6-3 8-7 10-4-2-7-5.4-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
        alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.01"/>',
        phone: '<path d="M6 3h3l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3z"/>',
        bug: '<rect x="8" y="8" width="8" height="12" rx="4"/><path d="M9.5 8a2.5 2.5 0 0 1 5 0M3 13h5M16 13h5M4 7l4 3M20 7l-4 3M4 20l4-3M20 20l-4-3"/>',
        grip: '<path d="M9 6v.01M15 6v.01M9 12v.01M15 12v.01M9 18v.01M15 18v.01"/>',
        copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
        trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 6 6"/>',
        redo: '<path d="M15 7l5 5-5 5"/><path d="M20 12H10a6 6 0 0 0-6 6"/>',
        history: '<path d="M4 12a8 8 0 1 0 2.5-5.8L4 8.5"/><path d="M4 4v4.5h4.5M12 8v4l3 2"/>',
        reset: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5"/>'
    };
    const icon = name => `<svg class="rc-icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

    const SR_FIELDS = {
        status: ['状态', 'Status'], severity: ['严重等级', 'Severity'], overdue: ['上游超期标识', 'Upstream overdue flag'], openDate: ['开单时间', 'Opened'],
        expectedClose: ['期望关单时间', 'Expected close'], suspendedClose: ['挂起后期望关单时间', 'Expected close after suspension'], actualClose: ['实际关单时间', 'Actual close']
    };
    const SR_VALUES = {
        pending: { field: 'status', label: ['视为挂起，不预警：状态包含', 'Treated as suspended (no alert) when status contains'] },
        closed: { field: 'status', label: ['视为已关单：状态包含', 'Treated as closed when status contains'] },
        critical: { field: 'severity', label: ['视为 Critical：等级包含', 'Treated as Critical when severity contains'] },
        overdue: { field: 'overdue', label: ['视为上游已超期：标识等于', 'Treated as overdue upstream when the flag equals'] }
    };
    const SR_ALERTS = {
        overdue: ['在途超期', 'Open and overdue'], criticalDanger: ['Critical 紧急', 'Critical urgent'], criticalWarning: ['Critical 提醒', 'Critical reminder'],
        normalDanger: ['普通单紧急', 'Normal urgent'], normalWarning: ['普通单提醒', 'Normal reminder'], pending: ['挂起忽略', 'Suspended'], closed: ['已关单', 'Closed'],
        suspendedGood: ['挂起后未超期', 'On time after suspension'], suspendedOverdue: ['挂起后超期', 'Late after suspension'], historicalOverdue: ['历史超期', 'Closed late']
    };
    const SEVERITY = { danger: ['紧急（红）', 'Urgent (red)'], warning: ['提醒（黄）', 'Reminder (amber)'], info: ['提示（蓝）', 'Notice (blue)'], none: ['只显示标签', 'Label only'] };

    // ── 规则引擎适配 ───────────────────────────────────────────
    const isRisk = mode => mode === 'risk';
    const engine = {
        fetch: mode => (isRisk(mode) ? window.SLARiskRules.fetchConfig() : window.SLAOtherRules.fetchConfig(mode)),
        load: mode => (isRisk(mode) ? window.SLARiskRules.loadConfig() : window.SLAOtherRules.loadConfig(mode)),
        save: (mode, config) => (isRisk(mode) ? window.SLARiskRules.saveConfig(config) : window.SLAOtherRules.saveConfig(mode, config)),
        normalize: (mode, config) => (isRisk(mode) ? window.SLARiskRules.normalizeConfig(config) : window.SLAOtherRules.normalizeConfig(mode, config)),
        defaults: mode => clone(isRisk(mode) ? window.SLARiskRules.DEFAULT_CONFIG : window.SLAOtherRules.defaultConfig(mode)),
        evaluate: (mode, row, options) => (isRisk(mode) ? window.SLARiskRules.evaluate(row, options) : window.SLAOtherRules.evaluate(mode, row, options)),
        matches: (mode, status, match) => (isRisk(mode) ? window.SLARiskRules : window.SLAOtherRules).matches(status, match),
        first: (row, fields) => window.SLAOtherRules.first(row, fields),
        apply: (mode, config) => (isRisk(mode) ? window.SLASection.applyRiskRuleConfig(config) : window.SLASection.applySectionRuleConfig(mode, config))
    };
    const historyPath = mode => `/api/sla/prefs/sla_builtin_rule_history_${mode}`;
    const HISTORY_LIMIT = 20;

    let root = null;          // 弹窗根节点
    let origin = null;        // 从哪个按钮打开，关闭时收回去
    let mode = 'rectification';
    let entries = {};         // mode -> { status, saved, draft, undo, redo, open, base, result }
    let picker = null;        // 打开中的选择浮层
    let saving = false;
    const now = { value: new Date() };

    const entry = () => entries[mode];
    const isDirty = item => Boolean(item?.draft && !same(item.draft, item.saved));
    const dirtyModes = () => MODES.filter(key => isDirty(entries[key]));
    const read = (object, path) => path.split('.').reduce((value, key) => value?.[key], object);
    function write(object, path, value) {
        const keys = path.split('.'), last = keys.pop();
        (keys.length ? read(object, keys.join('.')) : object)[last] = value;
    }
    function rowsOf(key) {
        return Object.values(window.AppState || {}).filter(state => state?.mode === key).flatMap(state => state.sourceData || []);
    }
    const parseDate = value => window.SLASection.parseFlexibleDate(value);

    // ── 草稿修改与撤销 ─────────────────────────────────────────
    function change(mutate, { merge = '', render = true } = {}) {
        const item = entry();
        const before = JSON.stringify(item.draft);
        mutate(item.draft);
        if (JSON.stringify(item.draft) === before) return;
        const last = item.undo.at(-1);
        // 连续输入同一处合并成一步撤销
        if (!(merge && last?.merge === merge && Date.now() - last.at < 1200)) item.undo.push({ json: before, merge, at: Date.now() });
        else last.at = Date.now();
        if (item.undo.length > 100) item.undo.shift();
        item.redo = [];
        if (render) renderEditor();
        renderChrome();
        schedulePreview();
    }
    function travel(from, to) {
        const item = entry(), step = item?.[from].pop();
        if (!step) return;
        item[to].push({ json: JSON.stringify(item.draft), merge: '', at: 0 });
        item.draft = JSON.parse(step.json);
        closePicker();
        renderEditor(); renderChrome(); schedulePreview();
    }

    // ── 校验：只检查草稿，不替用户补默认值 ─────────────────────
    function problems(key, draft) {
        const list = [];
        const add = (path, zh, en) => list.push({ path, text: t(zh, en) });
        if (key === 'sr') {
            Object.keys(SR_FIELDS).forEach(name => { if (!draft.fields[name].length) add(`fields.${name}`, `“${SR_FIELDS[name][0]}”至少要选一列`, `Pick a column for “${SR_FIELDS[name][1]}”`); });
            Object.keys(SR_VALUES).forEach(name => { if (!draft.values[name].length) add(`values.${name}`, `“${SR_VALUES[name].label[0]}”至少要填一个值`, `Add a value for “${SR_VALUES[name].label[1]}”`); });
            const limit = draft.thresholds;
            Object.keys(limit).forEach(name => { if (!Number.isFinite(limit[name])) add(`thresholds.${name}`, '阈值要填数字', 'Thresholds must be numbers'); });
            if (limit.criticalWarningConsume > limit.criticalDangerConsume) add('thresholds.criticalWarningConsume', 'Critical 的提醒阈值不能高于紧急阈值', 'The Critical reminder must not exceed the urgent threshold');
            if (limit.normalWarningConsume > limit.normalDangerConsume) add('thresholds.normalWarningConsume', '普通单的提醒阈值不能高于紧急阈值', 'The normal reminder must not exceed the urgent threshold');
            return list;
        }
        const checkLevels = (levels, path, name) => {
            const on = levels.filter(level => level.enabled);
            if (!on.length) add(`${path}.0.enabled`, `${name}至少要启用一个告警级别`, `${name}: enable at least one level`);
            levels.forEach((level, index) => {
                if (!Number.isFinite(level.maxDays)) add(`${path}.${index}.maxDays`, `${name}“${level.name}”的天数要填数字`, `${name} “${level.name}”: days must be a number`);
                else if (level.enabled && on.some(other => other !== level && other.maxDays === level.maxDays)) add(`${path}.${index}.maxDays`, `${name}有两个级别都是 ${level.maxDays} 天，只会用到其中一个`, `${name}: two levels share ${level.maxDays} days, only one can apply`);
            });
        };
        if (!draft.statusFields.length) add('statusFields', '至少要选一个状态字段', 'Pick at least one status column');
        if (!draft.rules.some(rule => rule.enabled)) add('rules.0.enabled', '至少要启用一条规则', 'Enable at least one rule');
        draft.rules.forEach((rule, index) => {
            const name = `“${rule.name || t(`第 ${index + 1} 条规则`, `Rule ${index + 1}`)}”`;
            if (!rule.name.trim()) add(`rules.${index}.name`, `第 ${index + 1} 条规则还没有名字`, `Rule ${index + 1} needs a name`);
            if (!rule.match.values.length) add(`rules.${index}.match.values`, `${name}还没有选状态`, `${name} has no status`);
            if (!rule.deadline.fields.length) add(`rules.${index}.deadline.fields`, `${name}还没有选日期字段`, `${name} has no date column`);
            if (rule.deadline.type === 'field_plus_days' && !Number.isFinite(rule.deadline.offsetDays)) add(`rules.${index}.deadline.offsetDays`, `${name}的天数要填数字`, `${name}: days must be a number`);
            if (rule.match.operator === 'regex') rule.match.values.forEach(value => { try { new RegExp(value); } catch (_) { add(`rules.${index}.match.values`, `${name}的正则写法有误：${value}`, `${name}: invalid pattern ${value}`); } });
            if (!isRisk(key)) checkLevels(rule.alertLevels, `rules.${index}.alertLevels`, name);
        });
        if (isRisk(key)) checkLevels(draft.alertLevels, 'alertLevels', t('告警分级', 'Alert levels'));
        const seen = new Set();
        return list.filter(item => !seen.has(item.text) && seen.add(item.text));
    }

    // ── 弹窗骨架 ───────────────────────────────────────────────
    function build() {
        root = document.createElement('div');
        root.id = 'sla-rule-center';
        root.className = 'rc-overlay';
        root.innerHTML = `<div class="rc-dialog" role="dialog" aria-modal="true" aria-labelledby="rc-title" tabindex="-1">
            <header class="rc-head">
                <h2 id="rc-title"></h2>
                <div class="rc-head-tools"></div>
            </header>
            <nav class="rc-nav"></nav>
            <main class="rc-main" id="rc-main"></main>
            <aside class="rc-side" aria-live="polite"></aside>
            <footer class="rc-foot"></footer>
        </div>`;
        document.body.appendChild(root);
        root.addEventListener('mousedown', event => { if (event.target === root) root.dataset.backdrop = '1'; else delete root.dataset.backdrop; });
        root.addEventListener('click', onClick);
        root.addEventListener('input', onInput);
        root.addEventListener('change', onChange);
        root.addEventListener('pointerdown', onPointerDown);
        root.addEventListener('keydown', onKeydown);
        root.querySelector('.rc-main').addEventListener('scroll', () => { if (picker) placePicker(); }, { passive: true });
    }

    async function open(nextMode, button) {
        if (root?.dataset.open) { if (nextMode) switchMode(nextMode); return; }
        if (!root) build();
        mode = MODES.includes(nextMode) ? nextMode : MODES.find(key => rowsOf(key).length) || 'rectification';
        entries = {};
        now.value = new Date();
        origin = button instanceof Element ? button : document.activeElement;
        root.dataset.open = '1';
        document.documentElement.classList.add('rc-lock');
        renderAll();
        const dialog = root.firstElementChild;
        dialog.focus({ preventScroll: true });
        animateFrom(dialog, false);
        await Promise.all(MODES.map(loadEntry));
    }
    function animateFrom(dialog, reverse) {
        const rect = origin?.isConnected ? origin.getBoundingClientRect() : null;
        const box = dialog.getBoundingClientRect();
        const away = !calm() && rect?.width
            ? { opacity: 0, transform: `translate(${rect.left + rect.width / 2 - box.left - box.width / 2}px, ${rect.top + rect.height / 2 - box.top - box.height / 2}px) scale(.12)` }
            : { opacity: 0, transform: 'none' };
        const frames = [away, { opacity: 1, transform: 'none' }];
        const options = { duration: calm() ? 1 : reverse ? 200 : 340, easing: reverse ? 'cubic-bezier(.4,0,1,1)' : 'cubic-bezier(.2,.9,.25,1)' };
        root.animate(reverse ? [{ backgroundColor: 'rgba(18,38,56,.46)' }, { backgroundColor: 'rgba(18,38,56,0)' }] : [{ backgroundColor: 'rgba(18,38,56,0)' }, { backgroundColor: 'rgba(18,38,56,.46)' }], options);
        return dialog.animate(reverse ? frames.reverse() : frames, options).finished.catch(() => {});
    }
    async function loadEntry(key) {
        entries[key] = { status: 'loading', open: entries[key]?.open || new Set(), undo: [], redo: [] };
        const item = entries[key];
        try {
            const saved = await engine.fetch(key);
            if (entries[key] !== item) return;
            Object.assign(item, { status: 'ready', saved, draft: clone(saved) });
        } catch (error) {
            Object.assign(item, { status: 'error', error: error?.message || String(error) });
        }
        if (!root?.dataset.open) return;
        renderNav();
        if (key === mode) { renderEditor(); renderChrome(); schedulePreview(0); }
    }
    async function close(force = false) {
        if (!root?.dataset.open || saving) return;
        const dirty = dirtyModes();
        if (!force && dirty.length && !await AppDialog.confirm(
            t(`${dirty.map(key => META[key].zh).join('、')}的规则改过还没保存，关闭后这些修改会丢失。`, `Unsaved changes in ${dirty.map(key => META[key].en).join(', ')} will be lost.`),
            { title: t('放弃未保存的修改？', 'Discard unsaved changes?'), confirmText: t('放弃修改', 'Discard'), cancelText: t('继续编辑', 'Keep editing'), tone: 'warning' })) return;
        closePicker();
        delete root.dataset.open;
        root.dataset.closing = '1';
        await animateFrom(root.firstElementChild, true);
        delete root.dataset.closing;
        document.documentElement.classList.remove('rc-lock');
        origin?.isConnected && origin.focus?.({ preventScroll: true });
        previewRun++;
    }
    function switchMode(next) {
        if (next === mode || !MODES.includes(next)) return;
        mode = next;
        closePicker();
        const paint = () => { renderNav(); renderEditor(); renderChrome(); root.querySelector('.rc-main').scrollTop = 0; };
        paint();
        if (!calm()) root.querySelector('.rc-main').animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
        schedulePreview(0);
    }

    // ── 渲染 ───────────────────────────────────────────────────
    function renderAll() { renderNav(); renderEditor(); renderChrome(); renderPreview(); }
    function renderNav() {
        root.querySelector('#rc-title').textContent = t('规则中心', 'Rule center');
        const nav = root.querySelector('.rc-nav');
        nav.setAttribute('aria-label', t('规则类型', 'Rule types'));
        nav.innerHTML = MODES.map(key => {
            const rows = rowsOf(key).length, dirty = isDirty(entries[key]);
            return `<button type="button" data-act="mode" data-mode="${key}" ${key === mode ? 'aria-current="page"' : ''}>${icon(META[key].icon)}<span><b>${esc(t(META[key].zh, META[key].en))}</b><small>${rows ? t(`${rows.toLocaleString()} 行数据`, `${rows.toLocaleString()} rows`) : t('还没导入', 'Not imported')}</small></span>${dirty ? `<i class="rc-dot" title="${t('有未保存的修改', 'Unsaved changes')}"></i>` : ''}</button>`;
        }).join('');
    }
    function renderChrome() {
        const item = entry(), dirty = dirtyModes();
        root.querySelectorAll('.rc-nav button').forEach(button => {
            const on = isDirty(entries[button.dataset.mode]), dot = button.querySelector('.rc-dot');
            if (on && !dot) button.insertAdjacentHTML('beforeend', `<i class="rc-dot" title="${t('有未保存的修改', 'Unsaved changes')}"></i>`);
            else if (!on) dot?.remove();
        });
        const ready = item?.status === 'ready';
        const tool = (act, name, label, disabled) => `<button type="button" class="rc-tool" data-act="${act}" title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${icon(name)}</button>`;
        root.querySelector('.rc-head-tools').innerHTML = tool('undo', 'undo', t('撤销', 'Undo'), !ready || !item.undo.length) + tool('redo', 'redo', t('重做', 'Redo'), !ready || !item.redo.length)
            + `<button type="button" class="rc-text-tool" data-act="history" ${ready ? '' : 'disabled'}>${icon('history')}${t('历史版本', 'History')}</button>`
            + `<button type="button" class="rc-text-tool" data-act="reset" ${ready ? '' : 'disabled'}>${icon('reset')}${t('恢复默认', 'Defaults')}</button>`
            + tool('close', 'close', t('关闭', 'Close'), false);
        const foot = root.querySelector('.rc-foot');
        const issues = dirty.flatMap(key => problems(key, entries[key].draft).map(issue => ({ ...issue, mode: key })));
        const message = item?.status === 'error' ? t('这一类规则没有读到，暂时不能编辑', 'These rules could not be loaded, so they cannot be edited')
            : item?.status !== 'ready' ? t('正在读取…', 'Loading…')
            : saving ? t('正在保存并重新计算…', 'Saving and recalculating…')
            : issues.length ? `<button type="button" class="rc-issue" data-act="issue" data-mode="${issues[0].mode}" data-path="${esc(issues[0].path)}">${esc(issues[0].text)}${issues.length > 1 ? t(`，另有 ${issues.length - 1} 处`, `, ${issues.length - 1} more`) : ''}</button>`
                : dirty.length ? t(`${dirty.map(key => META[key].zh).join('、')}有修改，还没保存`, `Unsaved: ${dirty.map(key => META[key].en).join(', ')}`)
                    : t('所有规则都已保存', 'All rules are saved');
        foot.innerHTML = `<p role="status">${message}</p><div><button type="button" class="rc-button" data-act="discard" ${dirty.length && !saving ? '' : 'disabled'}>${t('放弃修改', 'Discard')}</button><button type="button" class="rc-button primary" data-act="save" ${dirty.length && !issues.length && !saving ? '' : 'disabled'}>${t('保存并应用', 'Save and apply')}</button></div>`;
        root.querySelectorAll('.rc-main .rc-invalid').forEach(node => node.classList.remove('rc-invalid'));
        issues.filter(issue => issue.mode === mode).forEach(issue => root.querySelector(`.rc-main [data-path="${CSS.escape(issue.path)}"]`)?.classList.add('rc-invalid'));
    }

    function renderEditor() {
        const main = root.querySelector('.rc-main'), item = entry();
        const focus = main.contains(document.activeElement) ? document.activeElement : null;
        const focusKey = focus && (focus.dataset.key || focus.dataset.path);
        const chip = focus?.closest?.('.rc-chip')?.dataset.value;
        const scroll = main.scrollTop;
        if (!item || item.status === 'loading') { main.innerHTML = '<div class="rc-skeleton"></div><div class="rc-skeleton tall"></div><div class="rc-skeleton tall"></div>'; return; }
        if (item.status === 'error') {
            main.innerHTML = `<div class="rc-empty"><b>${t('没有读到已保存的规则', 'Could not load the saved rules')}</b><p>${t('为避免用默认值覆盖你原来的配置，现在不能编辑。', 'Editing is disabled so that defaults cannot overwrite your configuration.')}</p><p class="rc-muted">${esc(item.error)}</p><button type="button" class="rc-button primary" data-act="retry">${t('重新读取', 'Try again')}</button></div>`;
            return;
        }
        main.innerHTML = mode === 'sr' ? srEditor(item.draft) : standardEditor(item.draft);
        main.scrollTop = scroll;
        paintCounts();
        if (focusKey) {
            const next = chip !== undefined ? [...main.querySelectorAll('.rc-chip')].find(node => node.dataset.value === chip && node.parentElement.dataset.path === focusKey) : main.querySelector(`[data-key="${CSS.escape(focusKey)}"], [data-path="${CSS.escape(focusKey)}"]:is(input,select,button)`);
            next?.focus({ preventScroll: true });
        }
    }

    const toggle = (path, on, label) => `<label class="rc-switch" title="${label}"><input type="checkbox" role="switch" data-path="${path}" ${on ? 'checked' : ''} aria-label="${label}"><i></i></label>`;
    const number = (path, value, label, extra = '') => `<input type="number" class="rc-number" data-path="${path}" value="${Number.isFinite(value) ? value : ''}" aria-label="${label}" ${extra}>`;
    const select = (path, value, options, label) => `<select class="rc-select" data-path="${path}" aria-label="${label}">${options.map(([key, zh, en]) => `<option value="${key}" ${key === value ? 'selected' : ''}>${t(zh, en)}</option>`).join('')}</select>`;
    const text = (path, value, label, extra = '') => `<input type="text" class="rc-input" data-path="${path}" value="${esc(value)}" aria-label="${label}" ${extra}>`;
    const fold = (key, label, body) => `<details class="rc-fold" data-fold="${key}" ${entry().open.has(key) ? 'open' : ''}><summary>${label}</summary><div>${body}</div></details>`;

    /** 可多选的标签组；字段类可拖动排序，顺序就是取值的先后 */
    function chips(path, kind, values, label) {
        const sortable = kind === 'field';
        return `<span class="rc-chips" data-path="${path}" data-key="${path}" data-kind="${kind}" role="group" aria-label="${esc(label)}">${values.map(value => `<span class="rc-chip${sortable ? ' sortable' : ''}" data-value="${esc(value)}" tabindex="0" ${sortable ? `title="${t('拖动调整先后，也可以按 Alt + 左右方向键', 'Drag to reorder, or press Alt + arrow keys')}"` : ''}><span>${esc(value)}</span><small></small><button type="button" data-act="chip-remove" tabindex="-1" aria-label="${t('移除', 'Remove')} ${esc(value)}">${icon('close')}</button></span>`).join('')}<button type="button" class="rc-add" data-act="chip-add" data-key="add:${path}" aria-label="${t('选择', 'Choose')} ${esc(label)}">${icon('plus')}${values.length ? '' : t('选择', 'Choose')}</button></span>`;
    }

    function standardEditor(draft) {
        const risk = isRisk(mode);
        return `<section class="rc-block rc-source"><h3>${t('先看哪一列判断状态', 'Which column holds the status')}</h3><p class="rc-line">${chips('statusFields', 'field', draft.statusFields, t('状态字段', 'Status columns'))}</p><p class="rc-muted">${t('从左到右，取第一个有内容的列。', 'Checked left to right; the first non-empty column is used.')} ${t('适用文件', 'Files')}：${esc(META[mode].file)}</p></section>
            ${risk ? `<section class="rc-block"><h3>${t('剩多少天开始提醒', 'When to alert')}</h3><p class="rc-muted">${t('所有常规风险规则共用这一组级别。', 'Shared by every regular-risk rule.')}</p>${levelsEditor('alertLevels', draft.alertLevels, draft.rules[0]?.badgePrefix || '')}</section>` : ''}
            <div class="rc-rules-head"><h3>${t('规则', 'Rules')}</h3><p class="rc-muted">${t('从上到下，用第一条符合的规则。', 'Top to bottom; the first match applies.')}</p><button type="button" class="rc-button" data-act="rule-add">${icon('plus')}${t('新增规则', 'Add rule')}</button></div>
            <div class="rc-rules">${draft.rules.map((rule, index) => ruleCard(rule, index, draft)).join('')}</div>`;
    }
    function ruleCard(rule, index, draft) {
        const base = `rules.${index}`, plus = rule.deadline.type === 'field_plus_days';
        const operator = select(`${base}.match.operator`, rule.match.operator, [['equals', '是', 'is'], ['contains', '包含', 'contains'], ['regex', '符合正则', 'matches pattern']], t('状态匹配方式', 'Status match'));
        return `<article class="rc-rule${rule.enabled ? '' : ' off'}" data-id="${esc(rule.id)}" data-index="${index}">
            <header><button type="button" class="rc-grip" data-key="grip:${esc(rule.id)}" title="${t('拖动调整先后，也可以按上下方向键', 'Drag to reorder, or use the arrow keys')}" aria-label="${t('调整顺序', 'Reorder')} ${esc(rule.name)}">${icon('grip')}</button>
                ${toggle(`${base}.enabled`, rule.enabled, t('启用这条规则', 'Enable this rule'))}
                <input type="text" class="rc-name" data-path="${base}.name" value="${esc(rule.name)}" aria-label="${t('规则名称', 'Rule name')}" placeholder="${t('给规则起个名字', 'Name this rule')}">
                <span class="rc-hits" data-hits="${esc(rule.id)}"></span>
                <button type="button" class="rc-tool" data-act="rule-copy" title="${t('复制', 'Duplicate')}" aria-label="${t('复制规则', 'Duplicate rule')} ${esc(rule.name)}">${icon('copy')}</button>
                <button type="button" class="rc-tool" data-act="rule-remove" title="${t('删除', 'Delete')}" aria-label="${t('删除规则', 'Delete rule')} ${esc(rule.name)}" ${draft.rules.length > 1 ? '' : 'disabled'}>${icon('trash')}</button></header>
            <p class="rc-line"><span>${t('当状态', 'When status')}</span>${operator}${chips(`${base}.match.values`, 'status', rule.match.values, t('状态', 'Status'))}</p>
            <p class="rc-line"><span>${t('截止日取', 'due date is')}</span>${chips(`${base}.deadline.fields`, 'field', rule.deadline.fields, t('日期字段', 'Date columns'))}<span class="rc-together">${select(`${base}.deadline.type`, rule.deadline.type, [['date_field', '当天', 'as is'], ['field_plus_days', '往后加', 'plus']], t('截止日算法', 'Due date method'))}${plus ? `${number(`${base}.deadline.offsetDays`, rule.deadline.offsetDays, t('追加天数', 'Days to add'))}<span>${t('天', 'days')}</span>` : ''}</span></p>
            ${isRisk(mode) ? '' : levelsEditor(`${base}.alertLevels`, rule.alertLevels, rule.badgePrefix)}
            ${fold(`rule:${rule.id}`, t('更多选项', 'More options'), `<label class="rc-field"><span>${t('标签开头文字', 'Label prefix')}</span>${text(`${base}.badgePrefix`, rule.badgePrefix, t('标签开头文字', 'Label prefix'))}</label><label class="rc-check"><input type="checkbox" data-path="${base}.match.caseSensitive" ${rule.match.caseSensitive ? 'checked' : ''}>${t('状态区分大小写', 'Match case')}</label>`)}
        </article>`;
    }

    // ── 告警级别时间轴 ─────────────────────────────────────────
    function scaleOf(levels) {
        const max = Math.max(...levels.map(level => (Number.isFinite(level.maxDays) ? level.maxDays : 0)), 7);
        return Math.ceil(max * 1.35 / 5) * 5;
    }
    const position = (days, span) => Math.max(0, Math.min(100, (1 - days / span) * 100));
    function levelsEditor(path, levels, prefix) {
        const span = scaleOf(levels);
        return `<div class="rc-levels" data-levels="${path}" data-span="${span}">
            <div class="rc-axis">${axisMarkup(path, levels, span)}</div>
            <ul>${levels.map((level, index) => `<li class="${level.enabled ? '' : 'off'}">${toggle(`${path}.${index}.enabled`, level.enabled, t('启用这个级别', 'Enable this level'))}
                <input type="color" data-path="${path}.${index}.color" value="${esc(level.color)}" aria-label="${t('标签颜色', 'Label color')}" title="${t('标签颜色', 'Label color')}">
                <input type="text" class="rc-input rc-level-name" data-path="${path}.${index}.name" value="${esc(level.name)}" aria-label="${t('级别名称', 'Level name')}">
                <span>${t('剩余不超过', 'within')}</span>${number(`${path}.${index}.maxDays`, level.maxDays, t('剩余天数', 'Days left'))}<span>${t('天', 'days')}</span>
                <b class="rc-badge" style="background:${esc(level.color)}">${esc(prefix + level.badgeSuffix)}</b>
                <button type="button" class="rc-link" data-act="level-style" data-key="style:${path}.${index}" aria-expanded="${entry().open.has(`level:${path}.${index}`)}">${t('样式', 'Style')}</button>
                <button type="button" class="rc-tool" data-act="level-remove" data-target="${path}.${index}" aria-label="${t('删除级别', 'Delete level')} ${esc(level.name)}" title="${t('删除', 'Delete')}" ${levels.length > 1 ? '' : 'disabled'}>${icon('trash')}</button>
                ${entry().open.has(`level:${path}.${index}`) ? `<div class="rc-level-style"><label class="rc-field"><span>${t('整行颜色', 'Row color')}</span>${select(`${path}.${index}.severity`, level.severity, ['danger', 'warning', 'info'].map(key => [key, ...SEVERITY[key]]), t('整行颜色', 'Row color'))}</label><label class="rc-field"><span>${t('标签结尾文字', 'Label suffix')}</span>${text(`${path}.${index}.badgeSuffix`, level.badgeSuffix, t('标签结尾文字', 'Label suffix'))}</label></div>` : ''}</li>`).join('')}</ul>
            <button type="button" class="rc-link" data-act="level-add" data-target="${path}">${icon('plus')}${t('加一个级别', 'Add level')}</button></div>`;
    }
    function axisMarkup(path, levels, span) {
        const active = levels.map((level, index) => ({ ...level, index })).filter(level => level.enabled && Number.isFinite(level.maxDays)).sort((a, b) => b.maxDays - a.maxDays);
        const zones = active.map((level, order) => {
            const from = position(level.maxDays, span), to = order + 1 < active.length ? position(active[order + 1].maxDays, span) : 100;
            return `<i style="left:${from}%;width:${Math.max(0, to - from)}%;background:${esc(level.color)}"></i>`;
        }).join('');
        const crowd = (at, other, side) => (other && Math.abs(position(at.maxDays, span) - position(other.maxDays, span)) < 10 ? ` ${side}` : '');
        const handles = active.map((level, order) => `<button type="button" class="rc-handle${crowd(level, active[order + 1], 'label-left')}${crowd(level, active[order - 1], 'label-right')}" role="slider" data-axis="${path}" data-level="${level.index}" data-key="handle:${path}.${level.index}" style="left:${position(level.maxDays, span)}%;--c:${esc(level.color)}" aria-label="${esc(level.name)}" aria-valuemin="0" aria-valuemax="${span}" aria-valuenow="${level.maxDays}" aria-valuetext="${t(`剩余 ${level.maxDays} 天`, `${level.maxDays} days left`)}"><span>${level.maxDays}${t(' 天', 'd')}</span></button>`).join('');
        return `<div class="rc-track">${zones}${handles}</div><div class="rc-axis-ends"><span>${t('时间充裕', 'Plenty of time')}</span><span>${t('截止日', 'Due date')}</span></div>`;
    }

    // ── SR ─────────────────────────────────────────────────────
    const SR_ROWS = [
        { key: 'critical', zh: 'Critical 单', en: 'Critical tickets', warn: 'criticalWarningConsume', danger: 'criticalDangerConsume' },
        { key: 'normal', zh: '普通单', en: 'Normal tickets', warn: 'normalWarningConsume', danger: 'normalDangerConsume' }
    ];
    function srAxis(row, limit) {
        const warn = Math.max(0, Math.min(100, limit[row.warn] || 0)), danger = Math.max(0, Math.min(100, limit[row.danger] || 0));
        const handle = (name, value, color, label) => `<button type="button" class="rc-handle${danger - warn < 8 ? (name === row.warn ? ' label-left' : ' label-right') : ''}" role="slider" data-percent="${name}" data-key="handle:${name}" style="left:${value}%;--c:${color}" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}" aria-valuetext="${t('消耗', 'Used')} ${value}%"><span>${value}%</span></button>`;
        return `<div class="rc-track"><i style="left:${warn}%;width:${Math.max(0, danger - warn)}%;background:var(--rc-warn)"></i><i style="left:${danger}%;width:${100 - danger}%;background:var(--rc-danger)"></i>${handle(row.warn, warn, 'var(--rc-warn)', t('提醒阈值', 'Reminder threshold'))}${handle(row.danger, danger, 'var(--rc-danger)', t('紧急阈值', 'Urgent threshold'))}</div><div class="rc-axis-ends"><span>${t('刚开单', 'Just opened')}</span><span>${t('时限用完', 'Time used up')}</span></div>`;
    }
    function srEditor(draft) {
        const limit = draft.thresholds, n = (key, label) => number(`thresholds.${key}`, limit[key], label, 'min="0"');
        const hours = t('小时', 'hours'), used = t('时限消耗超过', 'time used exceeds');
        const sentence = {
            critical: `<p class="rc-line"><b class="rc-tag warn">${t('提醒', 'Reminder')}</b><span>${used}</span>${n('criticalWarningConsume', t('Critical 提醒消耗率', 'Critical reminder %'))}<span>% ${t('，而且剩余不足', 'and less than')}</span>${n('criticalWarningHours', t('Critical 提醒剩余小时', 'Critical reminder hours'))}<span>${hours}${t('', ' left')}</span></p>
                <p class="rc-line"><b class="rc-tag danger">${t('紧急', 'Urgent')}</b><span>${used}</span>${n('criticalDangerConsume', t('Critical 紧急消耗率', 'Critical urgent %'))}<span>% ${t('，或者剩余不足', 'or less than')}</span>${n('criticalDangerHours', t('Critical 紧急剩余小时', 'Critical urgent hours'))}<span>${hours}${t('', ' left')}</span></p>`,
            normal: `<p class="rc-line"><b class="rc-tag warn">${t('提醒', 'Reminder')}</b><span>${used}</span>${n('normalWarningConsume', t('普通单提醒消耗率', 'Normal reminder %'))}<span>%</span></p>
                <p class="rc-line"><b class="rc-tag danger">${t('紧急', 'Urgent')}</b><span>${used}</span>${n('normalDangerConsume', t('普通单紧急消耗率', 'Normal urgent %'))}<span>%</span></p>`
        };
        return `<section class="rc-block"><h3>${t('用掉多少时限开始提醒', 'When to alert')}</h3><p class="rc-muted">${t('超过截止时间一律算超期。', 'Anything past its due time counts as overdue.')} ${t('适用文件', 'Files')}：${esc(META.sr.file)}</p>
                ${SR_ROWS.map(row => `<div class="rc-sr-row"><h4>${t(row.zh, row.en)}</h4><div class="rc-axis" data-sr-axis="${row.key}">${srAxis(row, limit)}</div>${sentence[row.key]}</div>`).join('')}</section>
            <section class="rc-block"><h3>${t('怎么认状态和等级', 'Recognizing status and severity')}</h3>${Object.entries(SR_VALUES).map(([key, item]) => `<p class="rc-line"><span>${t(...item.label)}</span>${chips(`values.${key}`, `sr:${key}`, draft.values[key], t(...item.label))}</p>`).join('')}<p class="rc-muted">${t('不区分大小写。', 'Not case-sensitive.')}</p></section>
            ${fold('sr:fields', t('每项内容取自哪一列', 'Column mapping'), Object.entries(SR_FIELDS).map(([key, label]) => `<p class="rc-line"><span class="rc-label">${t(...label)}</span>${chips(`fields.${key}`, 'field', draft.fields[key], t(...label))}</p>`).join('') + `<p class="rc-muted">${t('从左到右，取第一个有内容的列。', 'Checked left to right; the first non-empty column is used.')}</p>`)}
            ${fold('sr:alerts', t('标签文字和颜色', 'Labels and colors'), `<ul class="rc-alerts">${Object.entries(SR_ALERTS).map(([key, label]) => { const item = draft.alerts[key], base = `alerts.${key}`; return `<li class="${item.enabled ? '' : 'off'}">${toggle(`${base}.enabled`, item.enabled, t('启用', 'Enable'))}<span class="rc-label">${t(...label)}</span><input type="color" data-path="${base}.color" value="${esc(item.color)}" aria-label="${t('标签颜色', 'Label color')}">${text(`${base}.label`, item.label, t('标签文字', 'Label'))}${select(`${base}.severity`, item.severity, Object.entries(SEVERITY).map(([value, name]) => [value, ...name]), t('整行颜色', 'Row color'))}</li>`; }).join('')}</ul>`)}`;
    }

    // ── 数据里实际有什么 ───────────────────────────────────────
    const countCache = new WeakMap();
    function valueCounts(fields) {
        const rows = rowsOf(mode), item = entry(), key = JSON.stringify(fields);
        let cache = countCache.get(item);
        if (!cache || cache.size !== rows.length) countCache.set(item, cache = { size: rows.length, map: new Map() });
        if (!cache.map.has(key)) {
            const counts = new Map();
            rows.forEach(row => { const value = engine.first(row, fields).value; if (value) counts.set(value, (counts.get(value) || 0) + 1); });
            cache.map.set(key, counts);
        }
        return cache.map.get(key);
    }
    const columns = () => window.SLASection.getRuleDataContext(mode).columns;
    /** 某个标签组可选的内容及行数；匹配方式与真正执行规则时一致，大小写不同不会误报“没有” */
    function sourceOf(node) {
        const { kind, path } = node.dataset, draft = entry().draft;
        if (kind === 'field') {
            const list = new Map(columns().map(column => [column.name, column.nonEmptyCount]));
            return { list, count: value => (list.has(value) ? list.get(value) : null) };
        }
        const total = (list, test) => { let sum = 0; list.forEach((count, actual) => { if (test(actual)) sum += count; }); return sum || null; };
        if (kind === 'status') {
            const rule = read(draft, path.replace('.match.values', '')), list = valueCounts(draft.statusFields);
            return { list, count: value => total(list, actual => engine.matches(mode, actual, { ...rule.match, values: [value] })) };
        }
        const key = kind.slice(3), list = valueCounts(draft.fields[SR_VALUES[key].field]);
        return { list, count: value => total(list, actual => window.SLAOtherRules.matchesValue('sr', key, actual, [value])) };
    }
    function paintCounts() {
        if (!rowsOf(mode).length) return;
        root.querySelectorAll('.rc-main .rc-chips').forEach(group => {
            const source = sourceOf(group);
            group.querySelectorAll('.rc-chip').forEach(node => {
                const count = source.count(node.dataset.value);
                node.classList.toggle('absent', count === null);
                node.querySelector('small').textContent = count === null ? t('本次没有', 'none') : count.toLocaleString();
            });
        });
    }

    // ── 选择浮层 ───────────────────────────────────────────────
    function openPicker(group) {
        closePicker();
        const path = group.dataset.path;
        const node = document.createElement('div');
        node.className = 'rc-picker';
        node.innerHTML = `<input type="text" class="rc-input" placeholder="${t('搜索，或输入新的内容', 'Search or type a new value')}" aria-label="${t('搜索', 'Search')}" maxlength="120"><div class="rc-options" role="listbox" aria-multiselectable="true"></div>`;
        root.firstElementChild.appendChild(node);
        picker = { path, node, active: 0 };
        paintPicker();
        placePicker();
        if (!calm()) node.animate([{ opacity: 0, transform: 'translateY(-6px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 150, easing: 'ease-out' });
        node.querySelector('input').focus({ preventScroll: true });
    }
    function closePicker() { picker?.node.remove(); picker = null; }
    function groupOf(path) { return root.querySelector(`.rc-main .rc-chips[data-path="${CSS.escape(path)}"]`); }
    function paintPicker() {
        const group = groupOf(picker.path);
        if (!group) return closePicker();
        const chosen = read(entry().draft, picker.path), query = picker.node.querySelector('input').value.trim(), lower = query.toLowerCase();
        const source = sourceOf(group), all = [...source.list].sort((a, b) => Number(chosen.includes(b[0])) - Number(chosen.includes(a[0])) || b[1] - a[1]);
        const shown = all.filter(([value]) => !lower || value.toLowerCase().includes(lower)).slice(0, 200);
        const extra = query && !all.some(([value]) => value === query) && !chosen.includes(query);
        picker.items = [...shown.map(([value]) => value), ...(extra ? [query] : [])];
        picker.active = Math.min(picker.active, Math.max(0, picker.items.length - 1));
        const option = (value, count, index, fresh) => `<button type="button" role="option" tabindex="-1" data-act="pick" data-value="${esc(value)}" aria-selected="${chosen.includes(value)}" class="${index === picker.active ? 'active' : ''}"><i></i><span>${fresh ? `${t('添加', 'Add')}“${esc(value)}”` : esc(value)}</span>${fresh ? '' : `<small>${t(`${count.toLocaleString()} 行`, `${count.toLocaleString()} rows`)}</small>`}</button>`;
        picker.node.querySelector('.rc-options').innerHTML = shown.map(([value, count], index) => option(value, count, index)).join('') + (extra ? option(query, 0, shown.length, true) : '')
            || `<p class="rc-muted">${rowsOf(mode).length ? t('没有匹配的内容，直接输入即可添加。', 'No match. Type to add a value.') : t('导入这类表格后，这里会列出表里真实的内容。现在也可以直接输入。', 'Import this table to see real values here, or type one now.')}</p>`;
    }
    function placePicker() {
        const anchor = groupOf(picker?.path || '')?.querySelector('.rc-add');
        if (!anchor) return closePicker();
        const box = root.firstElementChild.getBoundingClientRect(), rect = anchor.getBoundingClientRect(), node = picker.node;
        const below = box.bottom - rect.bottom - 16, height = Math.min(320, Math.max(below, rect.top - box.top - 16));
        node.style.maxHeight = `${height}px`;
        node.style.left = `${Math.max(12, Math.min(rect.left - box.left, box.width - node.offsetWidth - 12))}px`;
        node.style.top = `${below >= Math.min(node.offsetHeight, 220) ? rect.bottom - box.top + 6 : Math.max(12, rect.top - box.top - node.offsetHeight - 6)}px`;
    }
    function pick(value) {
        const { path } = picker;
        change(draft => {
            const list = read(draft, path);
            write(draft, path, list.includes(value) ? list.filter(item => item !== value) : [...list, value]);
        });
        if (!picker) return;
        const input = picker.node.querySelector('input');
        if (![...picker.node.querySelectorAll('.rc-options [data-value]')].some(node => node.dataset.value !== value)) input.value = '';
        paintPicker(); placePicker();
        input.focus({ preventScroll: true });
    }

    // ── 实时试算 ───────────────────────────────────────────────
    let previewTimer = 0, previewRun = 0;
    function schedulePreview(delay = 140) {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(runPreview, delay);
    }
    async function evaluateAll(config, rows, alive) {
        const key = mode, kinds = new Array(rows.length), texts = new Array(rows.length), hits = new Map(), uncovered = new Map();
        const tally = { danger: 0, warning: 0, info: 0, normal: 0, uncovered: 0, trouble: 0 };
        const step = (row, index) => {
            const result = engine.evaluate(key, row, { config, now: now.value, parseDate });
            let kind = 'normal';
            if (!result) {
                kind = 'uncovered';
                const status = engine.first(row, config.statusFields || []).value || t('（空）', '(empty)');
                uncovered.set(status, (uncovered.get(status) || 0) + 1);
            } else {
                const id = result.ruleId || result.rule?.id;
                if (id) hits.set(id, (hits.get(id) || 0) + 1);
                if (result.missingDate || result.parseFailed || result.slaDays === 999996) kind = 'trouble';
                else if (result.alertSeverity) kind = result.alertSeverity;
            }
            tally[kind]++;
            kinds[index] = kind;
            texts[index] = result ? result.cleanText : t('没有规则', 'No rule');
        };
        function* walk() { for (let index = 0; index < rows.length; index++) { step(rows[index], index); if (index % 50 === 49) { if (!alive()) return; yield index; } } }
        await window.SLAImportProgress.drive(walk());
        return alive() ? { tally, kinds, texts, hits, uncovered } : null;
    }
    async function runPreview() {
        const run = ++previewRun, key = mode, item = entry();
        const alive = () => run === previewRun && root?.dataset.open && key === mode;
        const rows = rowsOf(key);
        if (item?.status !== 'ready' || !rows.length) { renderPreview(); return; }
        if (!item.base) item.base = await evaluateAll(engine.normalize(key, clone(item.saved)), rows, alive);
        if (!item.base) return;
        // 有问题的草稿不试算：规范化会悄悄补默认值，算出来的不是用户写的规则
        if (problems(key, item.draft).length) { renderPreview(true); return; }
        const result = isDirty(item) ? await evaluateAll(engine.normalize(key, clone(item.draft)), rows, alive) : item.base;
        if (!result) return;
        item.result = result;
        renderPreview();
    }
    const KINDS = { danger: ['紧急', 'Urgent'], warning: ['提醒', 'Reminder'], info: ['提示', 'Notice'], normal: ['正常', 'OK'], uncovered: ['没有规则', 'No rule'], trouble: ['日期有问题', 'Date problem'] };
    const ticketId = row => META[mode].id.map(name => row[name]).find(Boolean) || Object.values(row).find(Boolean) || '';
    function renderPreview(paused = false) {
        const side = root.querySelector('.rc-side'), item = entry(), rows = rowsOf(mode);
        side.classList.toggle('paused', paused);
        if (!item || item.status !== 'ready') { side.innerHTML = ''; return; }
        if (!rows.length) {
            side.innerHTML = `<h3>${t('试算', 'Preview')}</h3><div class="rc-empty small"><p>${t('还没有导入这类表格。导入后，这里会实时显示改动会影响多少行。', 'Import this table to see how many rows each change affects.')}</p></div>`;
            return;
        }
        const { result, base } = item;
        if (!result) { side.innerHTML = `<h3>${t('试算', 'Preview')}</h3><div class="rc-skeleton"></div><div class="rc-skeleton tall"></div>`; return; }
        if (!side.querySelector('.rc-stats')) side.innerHTML = `<h3></h3><p class="rc-muted rc-paused"></p><div class="rc-bar"></div><dl class="rc-stats"></dl><div class="rc-changes"></div><div class="rc-uncovered"></div>`;
        side.querySelector('h3').textContent = t(`试算：当前 ${rows.length.toLocaleString()} 行数据`, `Preview on ${rows.length.toLocaleString()} rows`);
        side.querySelector('.rc-paused').textContent = paused ? t('先处理左侧标红的地方，再继续试算。', 'Fix the highlighted fields to continue.') : '';
        const bar = side.querySelector('.rc-bar'), stats = side.querySelector('.rc-stats');
        Object.keys(KINDS).forEach(kind => {
            const value = result.tally[kind], delta = value - base.tally[kind];
            let segment = bar.querySelector(`[data-kind="${kind}"]`), cell = stats.querySelector(`[data-kind="${kind}"]`);
            if (!segment) { bar.insertAdjacentHTML('beforeend', `<i data-kind="${kind}"></i>`); segment = bar.lastElementChild; }
            if (!cell) { stats.insertAdjacentHTML('beforeend', `<div data-kind="${kind}"><dt></dt><dd><b></b><small></small></dd></div>`); cell = stats.lastElementChild; }
            segment.style.flexGrow = value;
            cell.hidden = !value && !delta && kind !== 'danger' && kind !== 'warning';
            cell.querySelector('dt').textContent = t(...KINDS[kind]);
            roll(cell.querySelector('b'), value);
            cell.querySelector('small').textContent = delta ? `${delta > 0 ? '+' : '−'}${Math.abs(delta).toLocaleString()}` : '';
        });
        const changed = [];
        let total = 0;
        if (result !== base) result.texts.forEach((value, index) => { if (value !== base.texts[index]) { total++; if (changed.length < 6) changed.push(index); } });
        side.querySelector('.rc-changes').innerHTML = result === base ? `<p class="rc-muted">${t('改动后，这里会列出受影响的单子。', 'Affected tickets are listed here after you make a change.')}</p>`
            : `<h4>${total ? t(`和已保存的规则相比，${total.toLocaleString()} 行会变`, `${total.toLocaleString()} rows change`) : t('和已保存的规则相比，结果没有变化', 'No row changes')}</h4>${changed.length ? `<ul>${changed.map(index => `<li><b>${esc(ticketId(rows[index]))}</b><span><s data-kind="${base.kinds[index]}">${esc(base.texts[index])}</s><em data-kind="${result.kinds[index]}">${esc(result.texts[index])}</em></span></li>`).join('')}</ul>` : ''}${total > changed.length ? `<p class="rc-muted">${t(`只列出前 ${changed.length} 行`, `First ${changed.length} shown`)}</p>` : ''}`;
        const loose = [...result.uncovered].sort((a, b) => b[1] - a[1]).slice(0, 8);
        side.querySelector('.rc-uncovered').innerHTML = loose.length ? `<h4>${t('没有规则管的状态', 'Statuses without a rule')}</h4><p class="rc-muted">${t('已关闭这类状态通常不用管。', 'Closed statuses usually need none.')}</p><ul>${loose.map(([status, count]) => `<li><span>${esc(status)}</span><small>${count.toLocaleString()}</small><button type="button" class="rc-link" data-act="rule-from" data-value="${esc(status)}">${t('建规则', 'Add rule')}</button></li>`).join('')}</ul>` : '';
        root.querySelectorAll('.rc-main [data-hits]').forEach(node => {
            const rule = item.draft.rules.find(candidate => candidate.id === node.dataset.hits);
            node.textContent = rule?.enabled ? t(`${(result.hits.get(node.dataset.hits) || 0).toLocaleString()} 行`, `${(result.hits.get(node.dataset.hits) || 0).toLocaleString()} rows`) : t('已停用', 'Off');
        });
    }
    function roll(node, value) {
        const from = Number(node.dataset.value);
        node.dataset.value = value;
        cancelAnimationFrame(node._frame);
        if (!Number.isFinite(from) || from === value || calm()) { node.textContent = value.toLocaleString(); return; }
        const start = performance.now();
        const tick = time => {
            const ratio = Math.min(1, Math.max(0, (time - start) / 260));
            node.textContent = Math.round(from + (value - from) * (1 - (1 - ratio) ** 3)).toLocaleString();
            if (ratio < 1) node._frame = requestAnimationFrame(tick);
        };
        node._frame = requestAnimationFrame(tick);
    }

    // ── 事件 ───────────────────────────────────────────────────
    function newRule(status) {
        const draft = entry().draft, model = draft.rules.at(-1);
        const rule = clone(model);
        rule.id = uid('rule');
        rule.enabled = true;
        rule.name = status || t('新规则', 'New rule');
        rule.badgePrefix = (status || t('新规则', 'New')).slice(0, 12);
        rule.match = { operator: 'equals', values: status ? [status] : [], caseSensitive: false };
        rule.alertLevels?.forEach(level => { level.id = uid('alert'); });
        return rule;
    }
    function reveal(selector) {
        const node = root.querySelector(selector);
        if (!node) return;
        node.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
        if (!calm()) node.animate([{ boxShadow: '0 0 0 3px rgba(31,95,150,.45)' }, { boxShadow: '0 0 0 3px rgba(31,95,150,0)' }], { duration: 1100 });
        return node;
    }
    async function onClick(event) {
        if (event.target === root) { if (root.dataset.backdrop) close(); return; }
        if (picker && !event.target.closest('.rc-picker, .rc-add')) closePicker();
        const button = event.target.closest('[data-act]');
        if (!button || button.disabled) return;
        const act = button.dataset.act, card = button.closest('.rc-rule'), index = card ? Number(card.dataset.index) : -1;
        if (act === 'mode') switchMode(button.dataset.mode);
        else if (act === 'close') close();
        else if (act === 'undo') travel('undo', 'redo');
        else if (act === 'redo') travel('redo', 'undo');
        else if (act === 'retry') { await loadEntry(mode); }
        else if (act === 'save') save();
        else if (act === 'history') openHistory(button);
        else if (act === 'discard') {
            dirtyModes().forEach(key => { const item = entries[key]; item.undo.push({ json: JSON.stringify(item.draft), merge: '', at: 0 }); item.redo = []; item.draft = clone(item.saved); });
            renderEditor(); renderChrome(); schedulePreview(0);
        }
        else if (act === 'reset') { change(draft => { const next = engine.normalize(mode, engine.defaults(mode)); Object.keys(draft).forEach(key => delete draft[key]); Object.assign(draft, clone(next)); }); }
        else if (act === 'restore') {
            const version = entry().history?.[Number(button.dataset.index)];
            if (version) change(draft => { const next = clone(engine.normalize(mode, clone(version.config))); Object.keys(draft).forEach(key => delete draft[key]); Object.assign(draft, next); });
            root.querySelector('.rc-history')?.remove();
        }
        else if (act === 'issue') { switchMode(button.dataset.mode); const target = reveal(`.rc-main [data-path="${CSS.escape(button.dataset.path)}"]`); (target?.matches('input,select') ? target : target?.querySelector('button'))?.focus({ preventScroll: true }); }
        else if (act === 'chip-add') { const path = button.parentElement.dataset.path; if (picker?.path === path) closePicker(); else openPicker(button.parentElement); }
        else if (act === 'chip-remove') removeChip(button.closest('.rc-chip'));
        else if (act === 'pick') pick(button.dataset.value);
        else if (act === 'rule-add' || act === 'rule-from') {
            const rule = newRule(button.dataset.value);
            change(draft => { draft.rules.push(rule); });
            const node = reveal(`.rc-rule[data-id="${CSS.escape(rule.id)}"]`);
            if (act === 'rule-add') node?.querySelector('.rc-name').select();
        }
        else if (act === 'rule-copy') {
            const copy = clone(entry().draft.rules[index]);
            copy.id = uid('rule'); copy.name += t(' 副本', ' copy');
            copy.alertLevels?.forEach(level => { level.id = uid('alert'); });
            change(draft => { draft.rules.splice(index + 1, 0, copy); });
            reveal(`.rc-rule[data-id="${CSS.escape(copy.id)}"]`);
        }
        else if (act === 'rule-remove') change(draft => { draft.rules.splice(index, 1); });
        else if (act === 'level-style') { const key = `level:${button.dataset.key.slice(6)}`, open = entry().open; if (!open.delete(key)) open.add(key); renderEditor(); renderChrome(); renderPreview(); }
        else if (act === 'level-remove') { const keys = button.dataset.target.split('.'), at = Number(keys.pop()); change(draft => { read(draft, keys.join('.')).splice(at, 1); }); }
        else if (act === 'level-add') {
            const path = button.dataset.target;
            change(draft => { const levels = read(draft, path), top = Math.max(...levels.map(level => Number(level.maxDays) || 0)); levels.push({ id: uid('alert'), enabled: true, name: t('提示', 'Notice'), maxDays: top + 15, severity: 'info', badgeSuffix: t('提示', 'notice'), color: '#1f6fb2' }); });
        }
    }
    function removeChip(node, focus = false) {
        const path = node.parentElement.dataset.path, value = node.dataset.value, next = node.nextElementSibling?.dataset.value || node.previousElementSibling?.dataset.value;
        change(draft => { write(draft, path, read(draft, path).filter(item => item !== value)); });
        if (!focus) return;
        const group = groupOf(path);
        ([...group.querySelectorAll('.rc-chip')].find(item => item.dataset.value === next) || group.querySelector('.rc-add')).focus({ preventScroll: true });
    }
    function onInput(event) {
        const node = event.target;
        if (node.closest('.rc-picker')) { picker.active = 0; paintPicker(); placePicker(); return; }
        const path = node.dataset.path;
        if (!path || node.matches('[type="checkbox"], select')) return;
        const value = node.type === 'number' ? (node.value.trim() === '' ? NaN : Math.trunc(Number(node.value))) : node.value;
        // 输入过程中不重绘表单，只更新跟着变的部分，光标不会跳
        change(draft => { write(draft, path, Number.isNaN(value) ? null : value); }, { merge: path, render: false });
        const levels = node.closest('.rc-levels');
        if (levels) paintLevels(levels);
        const axis = node.closest('.rc-sr-row')?.querySelector('.rc-axis');
        if (axis) axis.innerHTML = srAxis(SR_ROWS.find(row => row.key === axis.dataset.srAxis), entry().draft.thresholds);
        if (path.endsWith('.badgePrefix')) root.querySelectorAll('.rc-main .rc-levels').forEach(paintLevels);
    }
    function paintLevels(node) {
        const path = node.dataset.levels, draft = entry().draft, levels = read(draft, path);
        const prefix = isRisk(mode) ? draft.rules[0]?.badgePrefix || '' : read(draft, path.replace('.alertLevels', '')).badgePrefix;
        const span = scaleOf(levels);
        node.dataset.span = span;
        node.querySelector('.rc-axis').innerHTML = axisMarkup(path, levels, span);
        node.querySelectorAll('.rc-badge').forEach((badge, index) => { badge.style.background = levels[index].color; badge.textContent = prefix + levels[index].badgeSuffix; });
    }
    function onChange(event) {
        const node = event.target, path = node.dataset.path;
        if (!path || !node.matches('[type="checkbox"], select')) return;
        change(draft => {
            write(draft, path, node.type === 'checkbox' ? node.checked : node.value);
            if (path.endsWith('.deadline.type') && node.value === 'field_plus_days') { const deadline = read(draft, path.replace(/\.type$/, '')); deadline.offsetDays ||= 30; }
        });
    }
    function onKeydown(event) {
        const node = event.target;
        if (picker && node.closest('.rc-picker')) {
            if (event.key === 'Escape') { event.stopPropagation(); const path = picker.path; closePicker(); groupOf(path)?.querySelector('.rc-add').focus({ preventScroll: true }); }
            else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); const count = picker.items.length; if (count) { picker.active = (picker.active + (event.key === 'ArrowDown' ? 1 : count - 1)) % count; paintPicker(); picker.node.querySelector('.active')?.scrollIntoView({ block: 'nearest' }); } }
            else if (event.key === 'Enter' && !event.isComposing && node.matches('input')) { event.preventDefault(); const value = picker.items[picker.active]; if (value) pick(value); }
            else if (event.key === 'Tab') closePicker();
            return;
        }
        if (event.key === 'Tab') return trapFocus(event);
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !node.matches('input[type="text"], input[type="number"]')) { event.preventDefault(); travel(...(event.shiftKey ? ['redo', 'undo'] : ['undo', 'redo'])); return; }
        const handle = node.closest('.rc-handle');
        if (handle) {
            const step = { ArrowLeft: -1, ArrowRight: 1, PageDown: -5, PageUp: 5 }[event.key];
            if (!step) return;
            event.preventDefault();
            moveHandle(handle, handle.dataset.percent ? step : -step);
            return;
        }
        const grip = node.closest('.rc-grip');
        if (grip && /^Arrow(Up|Down)$/.test(event.key)) {
            event.preventDefault();
            const from = Number(grip.closest('.rc-rule').dataset.index), to = from + (event.key === 'ArrowUp' ? -1 : 1);
            if (to >= 0 && to < entry().draft.rules.length) change(draft => { draft.rules.splice(to, 0, draft.rules.splice(from, 1)[0]); });
            return;
        }
        if (node.matches('.rc-chip')) {
            const path = node.parentElement.dataset.path;
            if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeChip(node, true); }
            else if (/^Arrow(Left|Right)$/.test(event.key)) {
                event.preventDefault();
                const step = event.key === 'ArrowLeft' ? -1 : 1;
                if (event.altKey && node.matches('.sortable')) change(draft => { const list = read(draft, path), from = list.indexOf(node.dataset.value), to = from + step; if (to >= 0 && to < list.length) list.splice(to, 0, list.splice(from, 1)[0]); });
                else (step < 0 ? node.previousElementSibling : node.nextElementSibling)?.focus();
            }
        }
    }
    function trapFocus(event) {
        const nodes = [...root.querySelectorAll('button:not([disabled]), input, select, summary, [tabindex="0"]')].filter(node => node.tabIndex >= 0 && node.checkVisibility());
        const first = nodes[0], last = nodes.at(-1);
        if (event.shiftKey && (document.activeElement === first || document.activeElement === root.firstElementChild)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    function moveHandle(handle, step) {
        if (handle.dataset.percent) { const name = handle.dataset.percent; setPercent(name, entry().draft.thresholds[name] + step); }
        else { const path = handle.dataset.axis, index = Number(handle.dataset.level); setDays(path, index, read(entry().draft, path)[index].maxDays + step); }
    }
    function setDays(path, index, days) {
        const levels = read(entry().draft, path), current = levels[index];
        // 不越过相邻级别，否则拖着拖着红黄就对调了
        const others = levels.filter(level => level !== current && level.enabled && Number.isFinite(level.maxDays)).map(level => level.maxDays);
        const low = Math.max(0, ...others.filter(value => value < current.maxDays).map(value => value + 1)), high = Math.min(...others.filter(value => value > current.maxDays).map(value => value - 1), 3650);
        const next = Math.max(low, Math.min(high, Math.round(days)));
        change(draft => { read(draft, path)[index].maxDays = next; }, { merge: `${path}.${index}.maxDays`, render: false });
        syncAxis(path, index);
    }
    function syncAxis(path, index) {
        const node = root.querySelector(`.rc-levels[data-levels="${CSS.escape(path)}"]`), levels = read(entry().draft, path);
        const span = dragging ? Number(node.dataset.span) : scaleOf(levels);
        node.dataset.span = span;
        node.querySelector(`[data-path="${CSS.escape(`${path}.${index}.maxDays`)}"]`).value = levels[index].maxDays;
        node.querySelector('.rc-axis').innerHTML = axisMarkup(path, levels, span);
        node.querySelector(`.rc-handle[data-level="${index}"]`)?.focus({ preventScroll: true });
    }
    function setPercent(name, value) {
        const limit = entry().draft.thresholds, row = SR_ROWS.find(item => item.warn === name || item.danger === name);
        const next = Math.max(name === row.danger ? limit[row.warn] : 0, Math.min(name === row.warn ? limit[row.danger] : 100, Math.round(value)));
        change(draft => { draft.thresholds[name] = next; }, { merge: `thresholds.${name}`, render: false });
        const axis = root.querySelector(`[data-sr-axis="${row.key}"]`);
        axis.innerHTML = srAxis(row, entry().draft.thresholds);
        axis.querySelector(`[data-percent="${name}"]`).focus({ preventScroll: true });
        root.querySelector(`.rc-main input[data-path="thresholds.${name}"]`).value = next;
    }

    // ── 拖动：时间轴手柄、规则排序、字段排序 ───────────────────
    let dragging = false;
    function onPointerDown(event) {
        if (event.button) return;
        const handle = event.target.closest('.rc-handle');
        if (handle) return dragHandle(event, handle);
        const grip = event.target.closest('.rc-grip');
        if (grip) return dragSort(event, grip.closest('.rc-rule'), '.rc-rule', order => change(draft => { const byId = new Map(draft.rules.map(rule => [rule.id, rule])); draft.rules = order.map(node => byId.get(node.dataset.id)); }));
        const chip = event.target.closest('.rc-chip.sortable');
        if (chip && !event.target.closest('button')) { const path = chip.parentElement.dataset.path; dragSort(event, chip, '.rc-chip', order => change(draft => { write(draft, path, order.map(node => node.dataset.value)); })); }
    }
    function track(event, move, end) {
        const id = event.pointerId;
        const onMove = next => { if (next.pointerId === id) move(next); };
        const onEnd = next => { if (next.pointerId !== id) return; removeEventListener('pointermove', onMove); removeEventListener('pointerup', onEnd); removeEventListener('pointercancel', onEnd); end(next); };
        addEventListener('pointermove', onMove); addEventListener('pointerup', onEnd); addEventListener('pointercancel', onEnd);
    }
    function dragHandle(event, handle) {
        event.preventDefault();
        const rect = handle.parentElement.getBoundingClientRect(), { axis, level, percent } = handle.dataset;
        const span = axis ? Number(handle.closest('.rc-levels').dataset.span) : 100;
        dragging = true;
        handle.focus({ preventScroll: true });
        track(event, next => {
            const ratio = (next.clientX - rect.left) / rect.width;
            if (percent) setPercent(percent, ratio * 100); else setDays(axis, Number(level), (1 - ratio) * span);
        }, () => { dragging = false; if (axis) syncAxis(axis, Number(level)); });
    }
    function dragSort(event, item, selector, done) {
        const list = item.parentElement, start = { x: event.clientX, y: event.clientY }, siblings = () => [...list.children].filter(node => node.matches(selector));
        const before = siblings();
        let active = false, base = null;
        if (item.matches('.rc-rule')) event.preventDefault();
        const place = next => { item.style.transform = ''; const rect = item.getBoundingClientRect(); item.style.transform = `translate(${next.clientX - start.x + base.left - rect.left}px, ${next.clientY - start.y + base.top - rect.top}px)`; };
        track(event, next => {
            if (!active) {
                if (Math.hypot(next.clientX - start.x, next.clientY - start.y) < 5) return;
                active = true; base = item.getBoundingClientRect(); item.classList.add('dragging'); closePicker();
            }
            place(next);
            const vertical = item.matches('.rc-rule');
            const target = siblings().find(node => {
                if (node === item) return false;
                const rect = node.getBoundingClientRect();
                return vertical ? next.clientY > rect.top && next.clientY < rect.bottom : next.clientX > rect.left && next.clientX < rect.right && next.clientY > rect.top && next.clientY < rect.bottom;
            });
            if (!target || target.getAnimations().length) return;
            const order = siblings(), after = order.indexOf(target) > order.indexOf(item), old = new Map(order.map(node => [node, node.getBoundingClientRect()]));
            target[after ? 'after' : 'before'](item);
            order.filter(node => node !== item).forEach(node => { const rect = node.getBoundingClientRect(), from = old.get(node); if (!calm() && (from.left !== rect.left || from.top !== rect.top)) node.animate([{ transform: `translate(${from.left - rect.left}px, ${from.top - rect.top}px)` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' }); });
            place(next);
        }, () => {
            if (!active) return;
            item.classList.remove('dragging'); item.style.transform = '';
            const order = siblings();
            if (order.some((node, index) => node !== before[index])) done(order);
        });
    }

    // ── 保存与历史版本 ─────────────────────────────────────────
    function summarize(key, before, after) {
        if (key === 'sr') {
            const parts = [];
            if (!same(before.thresholds, after.thresholds)) parts.push('阈值');
            if (!same(before.values, after.values)) parts.push('状态和等级');
            if (!same(before.fields, after.fields)) parts.push('字段');
            if (!same(before.alerts, after.alerts)) parts.push('标签');
            return `修改${parts.join('、') || '配置'}`;
        }
        const old = new Map(before.rules.map(rule => [rule.id, rule])), fresh = new Set(after.rules.map(rule => rule.id)), parts = [];
        const names = list => list.slice(0, 3).map(rule => rule.name).join('、') + (list.length > 3 ? ` 等 ${list.length} 条` : '');
        const added = after.rules.filter(rule => !old.has(rule.id)), removed = before.rules.filter(rule => !fresh.has(rule.id)), edited = after.rules.filter(rule => old.has(rule.id) && !same(old.get(rule.id), rule));
        if (added.length) parts.push(`新增 ${names(added)}`);
        if (removed.length) parts.push(`删除 ${names(removed)}`);
        if (edited.length) parts.push(`修改 ${names(edited)}`);
        if (!same(before.statusFields, after.statusFields)) parts.push('修改状态字段');
        if (!same(before.alertLevels, after.alertLevels)) parts.push('修改告警级别');
        return parts.join('；') || '调整规则顺序';
    }
    async function readHistory(key) {
        const saved = await API.get(historyPath(key));
        return Array.isArray(saved?.versions) ? saved.versions.filter(item => item?.config) : [];
    }
    async function save() {
        const dirty = dirtyModes();
        if (saving || !dirty.length || dirty.some(key => problems(key, entries[key].draft).length)) return;
        saving = true; closePicker(); renderChrome();
        const done = [];
        try {
            for (const key of dirty) {
                const item = entries[key], server = await engine.fetch(key);
                if (!same(server, item.saved) && !await AppDialog.confirm(
                    t(`你编辑期间，${META[key].zh}的规则被别处改过。继续保存会覆盖对方的修改（之后可以在历史版本里找回）。`, `${META[key].en} rules changed elsewhere while you were editing. Saving overwrites them (you can restore them from History).`),
                    { title: t('要覆盖吗？', 'Overwrite?'), confirmText: t('覆盖并保存', 'Overwrite'), cancelText: t('先不保存', 'Cancel'), tone: 'warning' })) continue;
                const next = await engine.save(key, item.draft);
                // 历史版本是附加记录，写不进去也不影响规则本身
                try {
                    const versions = await readHistory(key);
                    if (!same(versions[0]?.config, server)) versions.unshift({ at: null, note: '修改前的规则', config: server });
                    versions.unshift({ at: new Date().toISOString(), note: summarize(key, server, next), config: next });
                    await API.put(historyPath(key), { version: 1, versions: versions.slice(0, HISTORY_LIMIT) });
                } catch (error) { console.warn('[SLA] rule history was not saved', error); }
                engine.apply(key, next);
                Object.assign(item, { saved: next, draft: clone(next), base: null, result: null });
                done.push(key);
            }
            if (done.length) {
                window.SLAMetricSnapshotSync?.schedule();
                window.showToast?.(t(`${done.map(key => META[key].zh).join('、')}的规则已保存，表格已重新计算`, `Rules saved and tables recalculated: ${done.map(key => META[key].en).join(', ')}`));
                renderOverview();
            }
        } catch (error) {
            await AppDialog.alert(error?.message || t('保存失败', 'Save failed'), { title: t('没有保存成功，修改还在，可以再试一次', 'Not saved. Your changes are still here.'), tone: 'error' });
        } finally {
            saving = false;
            if (root.dataset.open) { renderNav(); renderEditor(); renderChrome(); schedulePreview(0); }
        }
    }
    async function openHistory(button) {
        const old = root.querySelector('.rc-history');
        if (old) { old.remove(); return; }
        const node = document.createElement('div');
        node.className = 'rc-history rc-picker';
        node.innerHTML = '<div class="rc-skeleton"></div>';
        root.firstElementChild.appendChild(node);
        const box = root.firstElementChild.getBoundingClientRect(), rect = button.getBoundingClientRect();
        node.style.top = `${rect.bottom - box.top + 6}px`;
        node.style.right = `${Math.max(12, box.right - rect.right)}px`;
        const key = mode, item = entry();
        try { item.history = await readHistory(key); }
        catch (error) { node.innerHTML = `<p class="rc-muted">${esc(error.message)}</p>`; return; }
        node.innerHTML = item.history.length ? `<ul>${item.history.map((version, index) => {
            const current = same(engine.normalize(key, clone(version.config)), item.draft);
            return `<li><div><b>${version.at ? new Date(version.at).toLocaleString(t('zh-CN', 'en-US'), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : t('更早', 'Earlier')}</b><span>${esc(version.note)}</span></div>${current ? `<small>${t('当前内容', 'Current')}</small>` : `<button type="button" class="rc-link" data-act="restore" data-index="${index}">${t('恢复', 'Restore')}</button>`}</li>`;
        }).join('')}</ul><p class="rc-muted">${t('恢复后先放进编辑区，点保存才生效。', 'Restoring loads it into the editor. Save to apply.')}</p>` : `<p class="rc-muted">${t('还没有历史版本。从下次保存开始，会保留最近 20 版。', 'No versions yet. The latest 20 are kept from your next save.')}</p>`;
    }

    // 展开状态记在草稿之外，重绘后保持
    document.addEventListener('toggle', event => {
        const key = event.target?.dataset?.fold;
        if (!key || !root?.contains(event.target)) return;
        if (event.target.open) entry().open.add(key); else entry().open.delete(key);
    }, true);
    document.addEventListener('mousedown', event => {
        const history = root?.querySelector('.rc-history');
        if (history && !history.contains(event.target) && !event.target.closest?.('[data-act="history"]')) history.remove();
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || !root?.dataset.open || document.querySelector('.app-dialog, .nav-confirm-modal[aria-hidden="false"]')) return;
        const history = root.querySelector('.rc-history');
        if (history) history.remove(); else close();
    });
    window.addEventListener('beforeunload', event => { if (root?.dataset.open && dirtyModes().length) event.preventDefault(); });
    window.addEventListener('resize', () => { if (picker) placePicker(); });
    window.addEventListener('tools:languagechange', () => { renderOverview(); if (root?.dataset.open) { root.querySelector('.rc-side').innerHTML = ''; renderAll(); } });

    // ── 页头的规则概览：直接来自当前配置，不会和实际规则对不上 ─
    async function renderOverview() {
        const host = document.getElementById('sla-rule-overview');
        if (!host) return;
        const configs = await Promise.all(MODES.map(key => engine.load(key)));
        host.innerHTML = MODES.map((key, index) => {
            const config = configs[index];
            let lines;
            if (key === 'sr') lines = [t(`Critical 消耗超 ${config.thresholds.criticalDangerConsume}% 紧急`, `Critical: urgent over ${config.thresholds.criticalDangerConsume}%`), t(`普通单消耗超 ${config.thresholds.normalDangerConsume}% 紧急`, `Normal: urgent over ${config.thresholds.normalDangerConsume}%`)];
            else {
                const rules = config.rules.filter(rule => rule.enabled), levels = rule => (key === 'risk' ? config.alertLevels : rule.alertLevels);
                const describe = rule => levels(rule).filter(level => level.enabled).sort((a, b) => a.maxDays - b.maxDays).map(level => t(`${level.maxDays} 天内${level.name}`, `${level.name} within ${level.maxDays}d`)).join(t('，', ', '));
                const groups = new Map();
                rules.forEach(rule => { const value = describe(rule); groups.set(value, [...(groups.get(value) || []), rule.name]); });
                lines = [...groups].map(([value, names]) => (groups.size > 1 ? `${names.join('、')}：${value}` : value));
                lines.unshift(t(`${rules.length} 条规则`, `${rules.length} rules`));
            }
            return `<button type="button" data-rule-mode="${key}" title="${t('适用文件', 'Files')}：${esc(META[key].file)}">${icon(META[key].icon)}<span><b>${esc(t(META[key].zh, META[key].en))}</b>${lines.map(line => `<small>${esc(line)}</small>`).join('')}</span></button>`;
        }).join('');
        host.onclick = event => { const button = event.target.closest('[data-rule-mode]'); if (button) open(button.dataset.ruleMode, button); };
    }

    window.SLARuleCenter = { open, close, renderOverview, icon, META };
})();
