/**
 * sla/table.js - 表格视图渲染、排序、过滤、搜索、列拖拽、列宽调整
 */

/** 截止日就在今天、且还没关单 */
function isDueToday(row, now = new Date()) {
    if (!row._slaDeadline || (row._srDisposition && row._srDisposition !== 'active')) return false;
    return new Date(row._slaDeadline).toDateString() === now.toDateString();
}

function updateView(secId) {
    const state = AppState[secId];
    if (!state.globalData.length) return;
    let displayData = state.globalData;
    if (state.currentFilter === 'danger') displayData = displayData.filter(r => r._alertSeverity === 'danger' || r._rowClass === 'danger-row');
    else if (state.currentFilter === 'warning') displayData = displayData.filter(r => r._alertSeverity === 'warning' || r._rowClass === 'warning-row');
    else if (state.currentFilter === 'focus') displayData = displayData.filter(r => Boolean(r._alertSeverity) || r._rowClass === 'danger-row' || r._rowClass === 'warning-row');
    else if (state.currentFilter === 'today') { const now = new Date(); displayData = displayData.filter(r => isDueToday(r, now)); }
    else if (state.currentFilter === 'new') displayData = displayData.filter(r => state.newUrgentRows?.has(r) && r._alertSeverity === 'danger');
    const sterm = document.getElementById(`search-${secId}`).value.trim().toLowerCase();
    if (sterm) displayData = displayData.filter(r => r._rawStringForSearch.includes(sterm) || (r._slaText && r._slaText.toLowerCase().includes(sterm)));
    if (state.sortKey) {
        displayData.sort((a, b) => {
            let vA = state.sortKey === '_SLA_' ? a._slaDays : a[state.sortKey];
            let vB = state.sortKey === '_SLA_' ? b._slaDays : b[state.sortKey];
            if (vA == null) vA = ''; if (vB == null) vB = '';
            const nA = parseFloat(vA), nB = parseFloat(vB);
            if (!isNaN(nA) && !isNaN(nB) && state.sortKey !== '_SLA_') return state.sortAsc ? nA - nB : nB - nA;
            if (state.sortKey === '_SLA_') return state.sortAsc ? vA - vB : vB - vA;
            vA = String(vA).toLowerCase(); vB = String(vB).toLowerCase();
            if (vA < vB) return state.sortAsc ? -1 : 1; if (vA > vB) return state.sortAsc ? 1 : -1; return 0;
        });
    }
    state.currentDisplayData = displayData;
    const rowBadge = document.getElementById(`row-count-badge-${secId}`);
    if (rowBadge) rowBadge.textContent = SLAT('sla.section.rowCount', { shown: displayData.length.toLocaleString(), total: state.globalData.length.toLocaleString() });
    updateDashboard(secId);
    if (state.tableRenderSuspended) {
        const container = document.getElementById(`table-container-${secId}`);
        if (container && !container.dataset.lazyPlaceholder) {
            container.dataset.lazyPlaceholder = '1';
            container.innerHTML = `<div class="sla-lazy-table-placeholder">已完成 ${displayData.length} 行数据预处理，点击上方表格标签后再加载明细表。</div>`;
        }
        return;
    }
    renderTable(secId);
}

const monthlyTargets = { 1:0, 2:0, 3:10, 4:20, 5:30, 6:50, 7:60, 8:70, 9:80, 10:90, 11:100, 12:100 };

function metricCellMatches(cellVal, pattern) {
    // 与指标计算同一套匹配（含 [旧名]|[新名] 别名），高亮才不会和取数结果对不上
    if (window.MetricExtraction) return window.MetricExtraction.cellMatches(cellVal, pattern);
    const str = (cellVal !== undefined && cellVal !== null) ? cellVal.toString().trim() : '';
    if (pattern === '[空]') return str === '';
    if (pattern === '[非空]') return str !== '';
    return str.includes(pattern || '');
}

function getMetricHighlightLabel(rule, parentRule) {
    if (typeof getMetricRuleDisplayLabel === 'function') return getMetricRuleDisplayLabel(rule, parentRule);
    return rule && (rule.label || rule.colZ) || '未命名指标';
}

function getMetricRulesUsingSection(secId) {
    const rules = [];
    const seen = new Set();
    const addRule = (rule, parentRule, kind, sourceKey) => {
        if (!rule) return;
        const dedupeKey = [
            rule.id || '',
            rule.sourceSecId || '',
            rule.colX || '',
            rule.valY || '',
            rule.colZ || '',
            rule.valK || '',
            ...(Array.isArray(rule.conditions) ? rule.conditions.flatMap(item => [item && item.column || '', item && item.value || '']) : []),
            rule.filterLogic || 'and',
            rule.aggregation || '',
            rule.type || ''
        ].join('|');
        if (seen.has(dedupeKey)) return;
        seen.add(dedupeKey);
        rules.push({ rule, parentRule, kind });
    };

    Object.keys(AppState || {}).forEach(parentSecId => {
        const parentState = AppState[parentSecId];
        (parentState.customMetrics || []).forEach(parentRule => {
            const isMainCross = parentRule.scope === 'all';
            const mainSource = parentRule.sourceSecId || parentSecId;
            if (mainSource === secId || isMainCross) {
                addRule(parentRule, null, isMainCross ? '跨表联合主指标' : '主指标', `current:${parentSecId}`);
            }
            (parentRule.subMetrics || []).forEach(subRule => {
                const isSubCross = subRule.scope === 'all' || (!subRule.scope && isMainCross);
                const subSource = subRule.sourceSecId || parentSecId;
                if (subSource === secId || isSubCross) {
                    addRule(subRule, parentRule, isSubCross ? '跨表联合子指标' : (parentSecId === secId ? '子指标' : '跨表子指标'), `current:${parentSecId}:${parentRule.id}`);
                }
            });
        });
    });

    const savedPrefs = typeof window.getCachedMetricRulePrefs === 'function' ? window.getCachedMetricRulePrefs() : {};
    Object.keys(savedPrefs || {}).forEach(prefKey => {
        const prefSecId = String(prefKey || '').replace(/^sla_prefs_/, '');
        const pref = savedPrefs[prefKey] || {};
        (pref.customMetrics || []).forEach(parentRule => {
            const isMainCross = parentRule.scope === 'all';
            const mainSource = parentRule.sourceSecId || prefSecId;
            if (mainSource === secId || isMainCross) {
                addRule(parentRule, null, isMainCross ? '已保存跨表联合主指标' : '已保存主指标', `saved:${prefKey}`);
            }
            (parentRule.subMetrics || []).forEach(subRule => {
                const isSubCross = subRule.scope === 'all' || (!subRule.scope && isMainCross);
                const subSource = subRule.sourceSecId || prefSecId;
                if (subSource === secId || isSubCross) {
                    addRule(subRule, parentRule, isSubCross ? '已保存跨表联合子指标' : (prefSecId === secId ? '已保存子指标' : '已保存跨表子指标'), `saved:${prefKey}:${parentRule.id}`);
                }
            });
        });
    });
    return rules;
}

function getHighlightColumnMeta(secId, targetPriorityCols) {
    const state = AppState[secId];
    const meta = new Map();
    const addColumn = (column, reason) => {
        if (!column || !state.orderedHeaders.includes(column)) return;
        if (!meta.has(column)) meta.set(column, new Set());
        meta.get(column).add(reason);
    };

    targetPriorityCols.forEach(col => addColumn(col, 'SLA/规则判断列'));
    getMetricRulesUsingSection(secId).forEach(({ rule, parentRule, kind }) => {
        const label = getMetricHighlightLabel(rule, parentRule);
        if (rule.colX) addColumn(rule.colX, `${kind}「${label}」条件列`);
        (Array.isArray(rule.conditions) ? rule.conditions : []).forEach(item => {
            if (item && item.column) addColumn(item.column, `${kind}「${label}」高级条件列`);
        });
        if (rule.colZ) addColumn(rule.colZ, `${kind}「${label}」取值/统计列`);
    });

    return meta;
}

function getBuiltInRuleColumns(mode, config) {
    if (config && mode === 'sr') return Array.from(new Set(Object.values(config.fields || {}).flat()));
    if (config && mode !== 'risk') return Array.from(new Set([
        ...(config.statusFields || []),
        ...(config.rules || []).flatMap(rule => rule.deadline?.fields || [])
    ]));
    if (mode === 'rectification') return ['task_status', 'task_create_time', 'rectify_plan_end_time'];
    if (mode === 'risk') return ['风险状态', 'risk_status', '创单时间', 'create_time_new', 'create_time', '期望关闭时间', 'ticket_close_due_date', 'due_time', '期望关闭时间-挂起', 'suspend_due_date'];
    if (mode === 'special') return ['状态-Status', 'task_status_en', 'task_status', 'task_status_cn', '创建日期-Create Date', 'create_time', '要求完成日期-Required Completion Date', 'required_completion_time', 'plan_complete_date'];
    if (mode === 'sr') return ['hw_sev_name', 'urgency', 'sr_status_name', 'open_date', 'exp_close_date', 'sus_exp_close_date', 'act_close_date', 'overdue'];
    if (mode === 'vulnerability') return ['task_status', 'create_time', 'task_create_time'];
    return [];
}

function buildMetricCellHighlightMeta(secId) {
    const state = AppState[secId];
    const cellMeta = new WeakMap();
    const addCell = (row, column, className, reason) => {
        if (!row || !column || !state.orderedHeaders.includes(column)) return;
        let rowMeta = cellMeta.get(row);
        if (!rowMeta) {
            rowMeta = {};
            cellMeta.set(row, rowMeta);
        }
        if (!rowMeta[column]) rowMeta[column] = { classes: new Set(), reasons: new Set() };
        rowMeta[column].classes.add(className);
        rowMeta[column].reasons.add(reason);
    };

    getMetricRulesUsingSection(secId).forEach(({ rule, parentRule, kind }) => {
        const label = getMetricHighlightLabel(rule, parentRule);
        const ruleName = `${kind}「${label}」`;
        const type = rule.type || 'extract';
        const rows = state.globalData || [];

        if (type === 'extract' || type === 'extract_multi') {
            const matchedRows = type === 'extract_multi'
                ? rows.filter(row => typeof metricRuleRowMatches === 'function'
                    ? metricRuleRowMatches(row, rule, true)
                    : (rule.colX && metricCellMatches(row[rule.colX], rule.valY)))
                : [rows.find(row => typeof metricRuleRowMatches === 'function'
                    ? metricRuleRowMatches(row, rule, true)
                    : (rule.colX && metricCellMatches(row[rule.colX], rule.valY)))].filter(Boolean);
            matchedRows.forEach(matchedRow => {
                if (metricCellMatches(matchedRow[rule.colX], rule.valY)) {
                    addCell(matchedRow, rule.colX, 'metric-condition-cell', `${ruleName} 条件命中：${rule.colX} 包含 ${rule.valY}`);
                }
                (Array.isArray(rule.conditions) ? rule.conditions : []).forEach(item => {
                    if (item && item.column && metricCellMatches(matchedRow[item.column], item.value)) addCell(matchedRow, item.column, 'metric-condition-cell', `${ruleName} 高级条件命中：${item.column} 包含 ${item.value}`);
                });
                addCell(matchedRow, rule.colZ, 'metric-value-cell', `${ruleName} ${type === 'extract_multi' ? '参与聚合的数值单元格' : '实际取值单元格'}`);
            });
            return;
        }

        rows.forEach(row => {
            const passX = typeof metricRuleRowMatches === 'function'
                ? metricRuleRowMatches(row, rule, true)
                : (rule.colX ? metricCellMatches(row[rule.colX], rule.valY) : true);
            if (rule.colX && passX) {
                addCell(row, rule.colX, 'metric-condition-cell', `${ruleName} 统计范围命中：${rule.colX} 包含 ${rule.valY || '(空条件)'}`);
            }
            if (passX) (Array.isArray(rule.conditions) ? rule.conditions : []).forEach(item => {
                if (item && item.column) addCell(row, item.column, 'metric-condition-cell', `${ruleName} 高级条件命中：${item.column} 包含 ${item.value}`);
            });
            if (passX && metricCellMatches(row[rule.colZ], rule.valK)) {
                addCell(row, rule.colZ, 'metric-value-cell', `${ruleName} ${type === 'ratio' ? '分子' : '计数'}命中：${rule.colZ} 包含 ${rule.valK}`);
            }
        });
    });

    return cellMeta;
}

function buildClassAttr(classNames) {
    const classes = classNames.filter(Boolean).join(' ');
    return classes ? `class="${classes}"` : '';
}

/** 数字变化时轻轻滚一下；文字始终是最终值，因为保存快照会直接读取这里的内容 */
function updateDashboard(secId) {
    const panel = document.getElementById(`dashboard-${secId}`);
    const read = () => [...panel.querySelectorAll('.metric-value')];
    const before = new Map(read().map(node => [node.closest('.metric-card, .metric-total-wrapper')?.querySelector('.metric-title')?.textContent, node.textContent]));
    paintDashboard(secId);
    read().forEach(node => {
        const old = before.get(node.closest('.metric-card, .metric-total-wrapper')?.querySelector('.metric-title')?.textContent);
        if (old !== undefined && old !== node.textContent) node.classList.add('rolled');
    });
}

function paintDashboard(secId) {
    const state = AppState[secId];
    const panel = document.getElementById(`dashboard-${secId}`);
    if (state.mode === 'other') { panel.style.display = 'none'; return; }
    const data = state.currentDisplayData;
    if (!data.length) { panel.innerHTML = '<span class="dashboard-empty">当前视图无数据</span>'; panel.style.display = 'flex'; return; }
    panel.style.display = 'flex';
    if (state.mode === 'rectification') {
        let sH1P=0, sH1U=0, sH2P=0, sH2U=0, sTP=0, sTU=0;
        const gv = (r, ks) => { for (const k of ks) if (r[k]) return parseFloat(r[k])||0; return 0; };
        data.forEach(r => {
            sH1P += gv(r,['2026H1到期总计划网元数','h1_plan_nes合计','h1_plan_nes']); sH1U += gv(r,['2026H1待清理网元数','h1_uncompleted_nes合计','h1_uncompleted_nes']);
            sH2P += gv(r,['2026H2到期总计划网元数','h2_plan_nes合计','h2_plan_nes']); sH2U += gv(r,['2026H2待清理网元数','h2_uncompleted_nes合计','h2_uncompleted_nes']);
            sTP += gv(r,['2026全年计划网元总数','total_plan_nes合计','total_plan_nes']); sTU += gv(r,['2026全年待清理网元总数','total_uncompleted_nes合计','total_uncompleted_nes']);
        });
        const rate = (p,u) => p===0?'-':((p-u)/p*100).toFixed(1)+'%';
        let thtml = '<span class="metric-value">-</span>';
        if (sTP > 0) {
            const r = (sTP-sTU)/sTP*100;
            const cm = window.SLATargetMonth && window.SLATargetMonth.get ? window.SLATargetMonth.get() : (new Date().getMonth()+1);
            const ct = monthlyTargets[cm]||0;
            thtml = `<div class="metric-value ${r>=ct?'success':'danger'}">${r.toFixed(1)}%</div>
                     <div class="metric-note ${r>=ct?'success':'danger'}">${r>=ct?'达标':'落后'}，${cm}月目标 ${ct}%</div>`;
        }
        panel.innerHTML = `
            <div class="metric-card"><div class="metric-title">H1完成率</div><div class="metric-value">${rate(sH1P,sH1U)}</div></div>
            <div class="metric-card"><div class="metric-title">H2完成率</div><div class="metric-value">${rate(sH2P,sH2U)}</div></div>
            <div class="metric-total-wrapper"><div class="metric-title">2026总完成率</div>${thtml}</div>`;
    } else if (state.mode === 'sr') {
        const total = data.length;
        const active = data.filter(r => r._srDisposition ? r._srDisposition === 'active' : (!isSRClosedStatus(r.sr_status_name) && !isSRPendingStatus(r.sr_status_name))).length;
        const pendingIgnored = data.filter(r => r._srDisposition ? r._srDisposition === 'pending' : isSRPendingStatus(r.sr_status_name)).length;
        const overdue = data.filter(r => r._slaCleanText && r._slaCleanText.includes('超期')).length;
        const danger = data.filter(r => r._rowClass === 'danger-row').length;
        const warning = data.filter(r => r._rowClass === 'warning-row').length;
        panel.innerHTML = `
            <div class="metric-card"><div class="metric-title">SR总量</div><div class="metric-value">${total}</div></div>
            <div class="metric-card"><div class="metric-title">在途监控</div><div class="metric-value">${active}</div></div>
            <div class="metric-card"><div class="metric-title">挂起忽略</div><div class="metric-value">${pendingIgnored}</div></div>
            <div class="metric-total-wrapper">
                <div class="metric-total-head"><span class="metric-title">SLA预警态势</span><span class="metric-value ${danger > 0 ? 'danger' : (warning > 0 ? 'warn' : 'success')}">${overdue} 超期 / ${danger} 红 / ${warning} 黄</span></div>
                <div class="status-badge-container">
                    <span class="status-count danger">历史或当前超期: <b>${overdue}</b></span>
                    <span class="status-count danger">红色高危: <b>${danger}</b></span>
                    <span class="status-count warn">黄色预警: <b>${warning}</b></span>
                </div>
            </div>`;
    } else if (state.mode === 'vulnerability') {
        const total = data.length;
        const activeStatuses = ['Checking', 'Communication Dept', 'Communication Customer'];
        const active = data.filter(r => state.sectionRuleConfig ? r._slaRuleMatched === true : activeStatuses.includes(getCompatibleVal(r, ['task_status']))).length;
        const danger = data.filter(r => r._rowClass === 'danger-row').length;
        const warning = data.filter(r => r._rowClass === 'warning-row').length;
        const counts = {};
        data.forEach(r => {
            const st = getCompatibleVal(r, ['task_status']) || '未知状态';
            counts[st] = (counts[st] || 0) + 1;
        });
        const bdgs = Object.entries(counts).sort((a,b)=>b[1]-a[1]).map(([s,c])=>`<span class="status-count">${escapeHTML(s)}: <b>${c}</b></span>`).join('');
        panel.innerHTML = `
            <div class="metric-card"><div class="metric-title">漏洞单量</div><div class="metric-value">${total}</div></div>
            <div class="metric-card"><div class="metric-title">30天内需完成</div><div class="metric-value">${active}</div></div>
            <div class="metric-total-wrapper">
                <div class="metric-total-head"><span class="metric-title">漏洞预警态势</span><span class="metric-value ${danger > 0 ? 'danger' : (warning > 0 ? 'warn' : 'success')}">${danger} 红 / ${warning} 黄</span></div>
                <div class="status-badge-container">${bdgs}</div>
            </div>`;
    } else {
        const keys = state.mode === 'risk' ? ['风险状态','risk_status'] : ['状态-Status','task_status_en','task_status','task_status_cn'];
        let t = data.length, clsd = 0, counts = {};
        const closedKw = ['close','关闭','闭环','完成','已解决'];
        data.forEach(r => {
            let st = getCompatibleVal(r, keys) || '未知状态'; counts[st] = (counts[st]||0)+1;
            if (closedKw.some(kw => st.toLowerCase().includes(kw))) clsd++;
        });
        const rt = t===0?0:(clsd/t*100);
        const bdgs = Object.entries(counts).sort((a,b)=>b[1]-a[1]).map(([s,c])=>`<span class="status-count">${escapeHTML(s)}: <b>${c}</b></span>`).join('');
        panel.innerHTML = `
            <div class="metric-card"><div class="metric-title">单量</div><div class="metric-value">${t}</div></div>
            <div class="metric-card"><div class="metric-title">已闭环</div><div class="metric-value">${clsd}</div></div>
            <div class="metric-total-wrapper">
                <div class="metric-total-head"><span class="metric-title">解决率</span><span class="metric-value ${rt>=100?'success':(rt<80?'danger':'')}">${t===0?'-':rt.toFixed(1)+'%'}</span></div>
                <div class="status-badge-container">${bdgs}</div>
            </div>`;
    }
}

// 行数不多时整表渲染（浏览器自带的页内查找仍可用）；更多时只渲染看得见的行
const SLA_TABLE_VIRTUAL_FROM = 200;
const SLA_TABLE_OVERSCAN = 12;
const textMeasure = document.createElement('canvas').getContext?.('2d');

function textWidth(text, bold) {
    const value = String(text ?? '');
    if (!textMeasure) return value.length * 8;
    textMeasure.font = `${bold ? '700 ' : ''}13px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
    return textMeasure.measureText(value).width;
}

/** 列宽先算好再固定，滚动时换行内容也不会让列忽宽忽窄 */
function measureColumn(state, header, first) {
    const saved = state.columnWidths[header];
    if (saved) return saved;
    const max = first ? 250 : 170, min = first ? 130 : 64;
    if (header === '_SLA_') {
        const longest = state.globalData.reduce((best, row) => { const text = String(row._slaCleanText || ''); return text.length > best.length ? text : best; }, '');
        return Math.round(Math.max(170, Math.min(300, textWidth(longest, true) + 40)));
    }
    state.measuredWidths ||= {};
    if (!state.measuredWidths[header]) {
        const weight = text => { let sum = 0; for (let i = 0; i < text.length && sum < 60; i++) sum += text.charCodeAt(i) > 255 ? 2 : 1; return sum; };
        let longest = '', best = 0;
        for (const row of state.globalData) {
            const text = row[header] === undefined || row[header] === null ? '' : String(row[header]), size = weight(text);
            if (size > best) { best = size; longest = text; if (size >= 60) break; }
        }
        state.measuredWidths[header] = Math.max(textWidth(longest, true) + 24, textWidth(header, true) + 46);
    }
    return Math.round(Math.max(min, Math.min(max, state.measuredWidths[header])));
}

function applyColumnWidths(secId) {
    const table = document.getElementById(`table-${secId}`);
    const cols = [...table.querySelectorAll('col')];
    table.style.width = `${cols.reduce((sum, col) => sum + parseFloat(col.style.width), 0)}px`;
    table.style.setProperty('--frozen-left', table.classList.contains('has-sla') ? cols[0].style.width : '0px');
}

function attachVirtualRows(secId, data, rowHtml) {
    const state = AppState[secId];
    const container = document.getElementById(`table-container-${secId}`);
    const body = container.querySelector('tbody'), top = body.firstElementChild, bottom = body.lastElementChild;
    let start = 0, end = 0, rowHeight = 0, frame = 0;
    const live = () => AppState[secId] === state && state.currentDisplayData === data && body.isConnected;
    const html = (from, to) => { let out = ''; for (let index = from; index < to; index++) out += rowHtml(data[index], index); return out; };
    const paint = () => {
        frame = 0;
        if (!live()) return stop();
        if (!rowHeight) {
            if (!container.clientHeight) return; // 标签页还没显示，等显示后再量行高
            if (end === start) { top.insertAdjacentHTML('afterend', rowHtml(data[0], 0)); start = 0; end = 1; }
            rowHeight = top.nextElementSibling.getBoundingClientRect().height;
            if (!rowHeight) return;
        }
        const from = Math.max(0, Math.min(data.length - 1, Math.floor(container.scrollTop / rowHeight)) - SLA_TABLE_OVERSCAN);
        const to = Math.min(data.length, Math.ceil((container.scrollTop + container.clientHeight) / rowHeight) + SLA_TABLE_OVERSCAN);
        if (from === start && to === end) return;
        if (from >= end || to <= start) {
            while (top.nextElementSibling !== bottom) top.nextElementSibling.remove();
            top.insertAdjacentHTML('afterend', html(from, to));
        } else {
            for (let index = start; index < from; index++) top.nextElementSibling.remove();
            for (let index = end; index > to; index--) bottom.previousElementSibling.remove();
            if (from < start) top.insertAdjacentHTML('afterend', html(from, start));
            if (to > end) bottom.insertAdjacentHTML('beforebegin', html(end, to));
        }
        start = from; end = to;
        top.firstElementChild.style.height = `${start * rowHeight}px`;
        bottom.firstElementChild.style.height = `${(data.length - end) * rowHeight}px`;
        top.hidden = start === 0; bottom.hidden = end === data.length;
    };
    const queue = () => { frame ||= requestAnimationFrame(paint); };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(queue) : null;
    const stop = () => { container.removeEventListener('scroll', queue); observer?.disconnect(); cancelAnimationFrame(frame); if (state.stopVirtualRows === stop) state.stopVirtualRows = null; };
    container.addEventListener('scroll', queue, { passive: true });
    observer?.observe(container);
    state.stopVirtualRows = stop;
    return paint;
}

function renderTable(secId) {
    const state = AppState[secId];
    const data = state.currentDisplayData;
    const container = document.getElementById(`table-container-${secId}`);
    state.stopVirtualRows?.();
    if (!data.length) { container.innerHTML = `<p class="table-empty">${SLAT('sla.section.noMatch')}</p>`; return; }
    const { scrollTop, scrollLeft } = container;
    const RECT_P = SLAUpload.RECT_PRIORITY_COLS, RISK_P = SLAUpload.RISK_PRIORITY_COLS, SPEC_P = SLAUpload.SPECIAL_PRIORITY_COLS, SR_P = SLAUpload.SR_PRIORITY_COLS, VULN_P = SLAUpload.VULN_PRIORITY_COLS;
    const targetP = state.mode==='rectification'?RECT_P:(state.mode==='risk'?RISK_P:(state.mode==='special'?SPEC_P:(state.mode==='sr'?SR_P:(state.mode==='vulnerability'?VULN_P:[]))));
    const highlightColumnMeta = getHighlightColumnMeta(secId, getBuiltInRuleColumns(state.mode, state.mode === 'risk' ? state.riskRuleConfig : state.sectionRuleConfig));
    const metricCellMeta = buildMetricCellHighlightMeta(secId);
    const tableType = state.mode || secId;
    const frequentCols = window.SLARowDetail ? window.SLARowDetail.getCachedFrequentFields(tableType) : [];
    const hasSla = state.mode !== 'other';
    const attr = value => escapeHTML(value).replace(/"/g, '&quot;');
    const sortIcon = key => `<span class="sort-icon${state.sortKey === key ? ` sort-active ${state.sortAsc ? 'asc' : 'desc'}` : ''}" aria-hidden="true"></span>`;
    const ariaSort = key => (state.sortKey === key ? ` aria-sort="${state.sortAsc ? 'ascending' : 'descending'}"` : '');
    // 每列固定不变的部分只算一次，滚动时逐行拼接就很轻
    const columns = state.visibleHeaders.map((header, index) => {
        const reasons = highlightColumnMeta.has(header) ? Array.from(highlightColumnMeta.get(header)).join('；') : '';
        const frequent = frequentCols.includes(header), frozen = index === 0 ? 'frozen-col' : '';
        const headTitle = [header, reasons, frequent ? SLAT('sla.section.frequentColumn') : ''].filter(Boolean).join('\n');
        return {
            header, reasons,
            cellClasses: [frozen, reasons && 'metric-involved-col-cell', frequent && 'frequent-copied-cell'].filter(Boolean),
            head: `<th draggable="true" data-header="${attr(header)}" ${buildClassAttr([frozen, targetP.includes(header) && 'priority-col', reasons && 'metric-involved-col', frequent && 'frequent-copied-col'])} title="${attr(headTitle)}"${ariaSort(header)}>${escapeHTML(header)}${sortIcon(header)}</th>`
        };
    });
    const rowTitle = attr(SLAT('sla.section.rowHint'));
    const rowHtml = (row, rowIndex) => {
        const rowCellMeta = metricCellMeta.get(row);
        let html = `<tr class="${row._rowClass || ''} sla-data-row${rowIndex % 2 ? ' alt' : ''}" data-sec="${secId}" data-row-idx="${rowIndex}">`;
        if (hasSla) html += `<td class="sla-col" title="${rowTitle}">${row._slaText}</td>`;
        for (const column of columns) {
            const raw = row[column.header];
            const text = escapeHTML(raw === undefined || raw === null ? '' : String(raw).replace(/[\r\n]+/g, ' '));
            const highlight = rowCellMeta && rowCellMeta[column.header];
            const note = highlight ? escapeHTML(Array.from(highlight.reasons).join('；')) : column.reasons && escapeHTML(column.reasons);
            const title = [text, note].filter(Boolean).join('\n').replace(/"/g, '&quot;');
            html += `<td ${buildClassAttr(highlight ? [...column.cellClasses, ...highlight.classes] : column.cellClasses)} title="${title}">${text}</td>`;
        }
        return `${html}</tr>`;
    };
    const widths = [...(hasSla ? [measureColumn(state, '_SLA_', true)] : []), ...state.visibleHeaders.map((header, index) => measureColumn(state, header, index === 0))];
    const virtual = data.length > SLA_TABLE_VIRTUAL_FROM;
    const spacer = `<tr class="sla-spacer" aria-hidden="true" hidden><td colspan="${widths.length}"></td></tr>`;
    let rows = '';
    if (!virtual) data.forEach((row, rowIndex) => { rows += rowHtml(row, rowIndex); });
    container.innerHTML = `<table id="table-${secId}" class="sla-grid${hasSla ? ' has-sla' : ''}" aria-rowcount="${data.length + 1}"><colgroup>${widths.map(width => `<col style="width:${width}px">`).join('')}</colgroup><thead><tr>${hasSla ? `<th class="sla-col" data-header="_SLA_"${ariaSort('_SLA_')}>${SLAT('sla.section.slaColumn')}${sortIcon('_SLA_')}</th>` : ''}${columns.map(column => column.head).join('')}</tr></thead><tbody>${virtual ? spacer + spacer : rows}</tbody></table>`;
    applyColumnWidths(secId);
    if (virtual) {
        const paint = attachVirtualRows(secId, data, rowHtml);
        paint();
        if (scrollTop) { container.scrollTop = scrollTop; paint(); }
    } else container.scrollTop = scrollTop;
    container.scrollLeft = scrollLeft;
    attachResizers(secId);
    attachDragAndDrop(secId);
    const table = document.getElementById(`table-${secId}`);
    table.tHead.addEventListener('click', event => { const th = event.target.closest('th'); if (th) handleSortClick(secId, th.dataset.header); });
    table.addEventListener('dblclick', event => {
        const index = parseInt(event.target.closest('tr.sla-data-row')?.dataset.rowIdx, 10);
        if (!isNaN(index)) window.SLARowDetail?.open(secId, index);
    });
}

window.handleSortClick = function(secId, key) {
    const state = AppState[secId];
    if (state.isDraggingColumn || window._globalResizing) return;
    if (state.sortKey === key) state.sortAsc = !state.sortAsc; else { state.sortKey = key; state.sortAsc = true; }
    SLAPrefs.savePrefs(secId); updateView(secId);
};

window.refreshSLAHighlightViews = function(secIds) {
    const ids = Array.isArray(secIds) ? secIds : [secIds];
    Array.from(new Set(ids.filter(Boolean))).forEach(secId => {
        if (AppState[secId] && AppState[secId].globalData && AppState[secId].globalData.length) {
            updateView(secId);
        }
    });
};

function attachDragAndDrop(secId) {
    const table = document.getElementById(`table-${secId}`);
    const state = AppState[secId];
    table.querySelectorAll('th[draggable="true"]').forEach(th => {
        th.addEventListener('dragstart', function(e) {
            if (window._globalResizing) { e.preventDefault(); return; }
            state.isDraggingColumn = true; state.draggedHeaderName = this.getAttribute('data-header'); this.style.opacity = '0.4';
        });
        th.addEventListener('dragenter', function(e) {
            e.preventDefault();
            if (this.getAttribute('data-header') !== state.draggedHeaderName && this.getAttribute('data-header') !== '_SLA_') this.classList.add('drag-over');
        });
        th.addEventListener('dragleave', function() { this.classList.remove('drag-over'); });
        th.addEventListener('dragover', e => e.preventDefault());
        th.addEventListener('drop', function(e) {
            e.preventDefault(); this.classList.remove('drag-over');
            const targetName = this.getAttribute('data-header');
            if (state.draggedHeaderName && targetName && state.draggedHeaderName !== targetName && targetName !== '_SLA_') {
                const fi = state.visibleHeaders.indexOf(state.draggedHeaderName);
                const ti = state.visibleHeaders.indexOf(targetName);
                if (fi > -1 && ti > -1) {
                    state.visibleHeaders.splice(fi, 1); state.visibleHeaders.splice(ti, 0, state.draggedHeaderName);
                    SLAPrefs.savePrefs(secId); updateView(secId);
                }
            }
        });
        th.addEventListener('dragend', function() {
            this.style.opacity = '1'; table.querySelectorAll('th').forEach(t => t.classList.remove('drag-over'));
            setTimeout(() => state.isDraggingColumn = false, 50);
        });
    });
}

function attachResizers(secId) {
    const table = document.getElementById(`table-${secId}`);
    const state = AppState[secId];
    table.querySelectorAll('th').forEach(th => {
        const col = table.querySelectorAll('col')[th.cellIndex];
        const resizer = document.createElement('div'); resizer.classList.add('resizer'); th.appendChild(resizer);
        let startX, startWidth;
        resizer.addEventListener('click', e => e.stopPropagation());
        resizer.addEventListener('mousedown', function(e) {
            e.stopPropagation(); e.preventDefault();
            window._globalResizing = true; startX = e.pageX; startWidth = th.offsetWidth; resizer.classList.add('resizing');
            const onMove = e => {
                const nw = startWidth + (e.pageX - startX);
                if (nw > 40) { col.style.width = `${nw}px`; applyColumnWidths(secId); }
            };
            const onUp = () => {
                document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp);
                resizer.classList.remove('resizing');
                const headerName = th.getAttribute('data-header');
                if (headerName) { state.columnWidths[headerName] = parseInt(col.style.width); SLAPrefs.savePrefs(secId); }
                setTimeout(() => window._globalResizing = false, 50);
            };
            document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp);
        });
    });
}

window.updateView = updateView;
window.SLATable = { updateView, renderTable, isDueToday };
