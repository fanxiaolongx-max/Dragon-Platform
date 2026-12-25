/**
 * sla/upload.js - 文件上传与解析引擎
 * 完整移植原版：XLSX 解析、智能分流（整改/常规/专项/其他）、版本标识注入
 */

const RECT_PRIORITY_COLS    = ['task_id', 'task_owner', 'fullname', 'product_line_name', 'network_name', 'task_status', 'task_create_time', 'rectify_plan_end_time'];
const RISK_PRIORITY_COLS    = ['task_id', 'network', 'product_level_l1', 'product', 'current_handler', 'current_handler_name', '风险状态', 'risk_status', '创单时间', 'create_time', '期望关闭时间', 'ticket_close_due_date', '期望关闭时间-挂起'];
const SPECIAL_PRIORITY_COLS = ['task_id', 'network_name', 'owner_show', '状态-Status', 'task_status_en', 'task_status', 'task_status_cn', '创建日期-Create Date', 'create_time', '要求完成日期-Required Completion Date', 'required_completion_time', 'plan_complete_date'];
const SR_PRIORITY_COLS      = ['sr_num', 't1_operator', 'product_line_map', 'product', 'sr_owner', 'hw_sev_name', 'urgency', 'sr_status_name', 'open_date', 'exp_close_date', 'sus_exp_close_date', 'act_close_date', 'overdue', 'sr_id', 'customer_name', 'country_name_cn', 'repoffice_name_cn'];
const VULN_PRIORITY_COLS    = ['task_id', 'task_status', 'network_customer_name', 'task_owner_name', 'create_time', 'task_create_time', 'vuln_id', 'vulnerability_id', '漏洞编号', '漏洞名称', 'vulnerability_name', 'customer_name', 'network_name'];
const SLA_MONITORING_SECTION_ORDER = ['rectification', 'special', 'risk', 'sr', 'vulnerability'];
const SLA_MONITORING_FILE_PATTERNS = [
    ['rectification', /^PBI_自动抓取-整改详单_整改(?:[-_][a-z0-9]+)*_Latest/i],
    ['special', /^PBI_自动抓取-CPT风险详表(?:[-_][a-z0-9]+)*_Latest/i],
    ['risk', /^PBI_自动抓取-风险详单(?:[-_][a-z0-9]+)*_Latest/i],
    ['sr', /^PBI_自动抓取-详单-SR(?:[-_][a-z0-9]+)*_Latest/i],
    ['vulnerability', /^PBI_自动抓取-详单漏洞_漏洞预警(?:[-_][a-z0-9]+)*_Latest/i]
];
const SLA_WORKSPACE_CACHE_KEY = 'sla_last_import_workspace_v1';
const SLA_WORKSPACE_CACHE_STATUS_KEY = 'sla_last_import_workspace_status_v1';
const SLA_RUNTIME_FIELDS = new Set([
    '_slaDeadline', '_slaRuleMatched', '_slaDays', '_slaText', '_slaCleanText', '_rowClass',
    '_alertSeverity', '_rawStringForSearch', '_srDisposition', '_srStatus',
    '_srSeverity', '_srConsumeRate', '_srRemainingHours', '_srRemainingDays'
]);

function isRuntimeField(name) {
    return SLA_RUNTIME_FIELDS.has(String(name || ''));
}

function sanitizeWorkspaceRow(row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
    return Object.fromEntries(Object.entries(row).filter(([name]) => !isRuntimeField(name)));
}

function sanitizeWorkspaceRows(rows) {
    return (Array.isArray(rows) ? rows : []).map(sanitizeWorkspaceRow);
}

function ensureLazyWorkspaceStyles() {
    if (document.getElementById('sla-lazy-workspace-style')) return;
    const style = document.createElement('style');
    style.id = 'sla-lazy-workspace-style';
    style.textContent = `
        .sla-lazy-table-placeholder { margin: 14px; padding: 24px; text-align:center; color:#64748b; background:#f8fafc; border:1px dashed #cbd5e1; border-radius:10px; font-size:13px; }
        .sla-cache-notice { margin: 14px 0 16px; padding: 14px 16px; border-radius: 10px; border: 1px solid #f8c471; background: linear-gradient(135deg, #fff8e7, #fffdf7); color: #7a4b00; box-shadow: 0 3px 12px rgba(146, 64, 14, 0.06); }
        .sla-cache-notice-title { font-size: 15px; font-weight: 900; margin-bottom: 6px; color: #92400e; }
        .sla-cache-notice-body { font-size: 13px; line-height: 1.6; color: #7c5a1d; }
        .sla-cache-notice-actions { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 8px; }
        .sla-cache-notice-actions button { border: 1px solid #f3c36b; background: #fff; color: #92400e; border-radius: 7px; padding: 6px 10px; font-size: 12px; font-weight: 800; cursor: pointer; }
        .sla-cache-notice-actions button:hover { background: #fff7df; }
        @media (max-width: 760px) {
        }
    `;
    document.head.appendChild(style);
}

const plainSectionTitle = title => String(title || '').replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '');

function buildSectionTabs(sections, summaryTitle) {
    if (!Array.isArray(sections) || !sections.length) return '';
    ensureLazyWorkspaceStyles();
    const titles = sections.map(section => plainSectionTitle(section.title)), names = window.SLASheetTabs?.shortNames(titles) || titles;
    const buttons = sections.map((section, index) => {
        const count = Array.isArray(section.data) ? section.data.length : 0, title = escapeHTML(titles[index]);
        return `<button type="button" role="tab" aria-selected="${index === 0}" class="sla-section-tab ${index === 0 ? 'active' : ''}" data-sec-id="${escapeHTML(section.secId)}" onclick="SLAUpload.activateSectionTab('${escapeHTML(section.secId)}')" title="${title}"><span class="tab-name">${escapeHTML(names[index])}</span><span class="tab-count">${count.toLocaleString()}</span><span class="tab-urgent" hidden></span></button>`;
    }).join('');
    return `<div class="sla-section-tabs-shell">
        <h3 class="sla-section-tabs-title">${escapeHTML(plainSectionTitle(summaryTitle || SLAT('sla.upload.cachedTitle')))}</h3>
        <p id="sla-import-summary" class="sla-import-summary" role="status"></p>
        <div class="sla-tabs-row">
            <button type="button" class="sla-tabs-step" data-step="-1" aria-label="${SLAT('sla.tabs.left')}" hidden></button>
            <div class="sla-section-tabs" role="tablist">${buttons}</div>
            <button type="button" class="sla-tabs-step" data-step="1" aria-label="${SLAT('sla.tabs.right')}" hidden></button>
            ${sections.length > 1 ? `<button type="button" class="sla-all-sheets" aria-haspopup="dialog" aria-expanded="false">${SLAT('sla.tabs.all', { count: sections.length })}</button>` : ''}
        </div>
    </div>`;
}

// ── 导入摘要：紧急、今天到期、比上次导入新增 ─────────────────
const SLA_URGENT_BASELINE_KEY = 'sla_urgent_baseline_v1';
const SLA_TICKET_ID_FIELDS = { sr: ['sr_num', 'sr_id', 'task_id'], vulnerability: ['task_id', 'vuln_id', 'vulnerability_id', '漏洞编号'] };
const monitoredSections = () => Object.entries(window.AppState || {}).filter(([, state]) => state?.mode && state.mode !== 'other' && !state.archiveSupplementary);
const ticketIdOf = (state, row) => { for (const field of SLA_TICKET_ID_FIELDS[state.mode] || ['task_id']) if (row[field]) return String(row[field]).trim(); return ''; };
const isUrgentRow = row => row._alertSeverity === 'danger' && row._srDisposition !== 'closed';

/** 导入时记下这批紧急单号，和上一次导入的比；恢复缓存时沿用导入那一刻的比较结果。
 * 改规则也会让紧急单变多，那不是新单子：只更新基准，不算进“新增” */
function trackUrgentTickets(imported, rulesChanged = false) {
    let baseline = {};
    try { baseline = JSON.parse(localStorage.getItem(SLA_URGENT_BASELINE_KEY) || '{}') || {}; } catch (_) { baseline = {}; }
    for (const [secId, state] of monitoredSections()) {
        const urgent = (state.globalData || []).filter(isUrgentRow), before = baseline[secId];
        if (imported) {
            const ids = [...new Set(urgent.map(row => ticketIdOf(state, row)).filter(Boolean))];
            baseline[secId] = { ids, fresh: rulesChanged ? before?.fresh || null : before ? ids.filter(id => !before.ids.includes(id)) : null };
        }
        const fresh = baseline[secId]?.fresh;
        state.newUrgentRows = fresh ? new Set(urgent.filter(row => fresh.includes(ticketIdOf(state, row)))) : null;
    }
    if (imported) { try { localStorage.setItem(SLA_URGENT_BASELINE_KEY, JSON.stringify(baseline)); } catch (error) { logSLAUploadError('记录紧急单号', error); } }
}

function refreshImportSummary() {
    trackUrgentTickets(true, true);
    renderImportSummary();
}

function renderImportSummary() {
    const host = document.getElementById('sla-import-summary');
    if (!host || !window.SLATable) return;
    const now = new Date(), totals = { fresh: 0, today: 0, danger: 0 }, target = {};
    let compared = false;
    for (const [secId, state] of monitoredSections()) {
        const rows = state.globalData || [];
        if (state.newUrgentRows) compared = true;
        const counts = { fresh: state.newUrgentRows ? rows.filter(row => state.newUrgentRows.has(row) && isUrgentRow(row)).length : 0, today: rows.filter(row => window.SLATable.isDueToday(row, now)).length, danger: rows.filter(isUrgentRow).length };
        for (const key of Object.keys(totals)) { totals[key] += counts[key]; if (counts[key] > (target[key]?.count || 0)) target[key] = { secId, count: counts[key] }; }
        const badge = document.querySelector(`.sla-section-tab[data-sec-id="${CSS.escape(secId)}"] .tab-urgent`);
        if (badge) { badge.hidden = !counts.danger; badge.textContent = counts.danger.toLocaleString(); badge.title = SLAT('sla.summary.urgent', { count: counts.danger }); }
        const freshButton = document.querySelector(`#section-${CSS.escape(secId)} .filter-btn[data-filter="new"]`);
        if (freshButton) freshButton.hidden = !counts.fresh;
    }
    const link = (key, filter, text, tone = '') => totals[key] ? `<button type="button" class="${tone}" data-sec-id="${escapeHTML(target[key].secId)}" data-filter="${filter}">${escapeHTML(SLAT(text, { count: totals[key].toLocaleString() }))}</button>` : '';
    const parts = [link('fresh', 'new', 'sla.summary.fresh', 'danger') || (compared && totals.danger ? `<span>${SLAT('sla.summary.noFresh')}</span>` : ''), link('today', 'today', 'sla.summary.today', 'warn'), link('danger', 'danger', 'sla.summary.urgent')].filter(Boolean);
    host.innerHTML = parts.length ? parts.join('<i aria-hidden="true"></i>') : monitoredSections().length ? `<span>${SLAT('sla.summary.calm')}</span>` : '';
    window.SLASheetTabs?.sync();
    host.onclick = event => {
        const button = event.target.closest('button');
        if (!button) return;
        window.setSLASectionFilter?.(button.dataset.secId, button.dataset.filter);
        activateSectionTab(button.dataset.secId);
    };
}

function buildCachedSectionNav(sections, summaryTitle) {
    return buildSectionTabs(sections || [], summaryTitle);
}

// 浏览器给每个站点的 localStorage 上限约 500 万字符；超过就不必再把剩下的行也序列化一遍
const SLA_WORKSPACE_CACHE_MAX_CHARS = 5 * 1024 * 1024;

function* workspaceCacheJsonSteps(payload, sections) {
    const parts = [`${JSON.stringify(payload).slice(0, -1)},"sections":[`];
    let size = parts[0].length;
    const push = text => {
        parts.push(text);
        size += text.length;
        if (size > SLA_WORKSPACE_CACHE_MAX_CHARS) throw Object.assign(new Error('Workspace exceeds the local storage limit'), { name: 'QuotaExceededError' });
    };
    for (let index = 0; index < sections.length; index++) {
        const { data, ...section } = sections[index];
        push(`${index ? ',' : ''}${JSON.stringify(section).slice(0, -1)},"data":[`);
        for (let start = 0; start < data.length; start += 100) {
            push((start ? ',' : '') + JSON.stringify(sanitizeWorkspaceRows(data.slice(start, start + 100))).slice(1, -1));
            yield;
        }
        push(']}');
    }
    push(']}');
    return parts.join('');
}

async function runImportSteps(steps) {
    if (window.SLAImportProgress) return window.SLAImportProgress.drive(steps);
    let step = steps.next();
    while (!step.done) step = steps.next();
    return step.value;
}

async function persistWorkspaceCache(sections, meta = {}) {
    if (!Array.isArray(sections) || !sections.length) return;
    const rows = sections.reduce((sum, section) => sum + (Array.isArray(section.data) ? section.data.length : 0), 0);
    const cacheSections = sections.map(section => ({
        secId: section.secId,
        mode: section.mode,
        title: section.title,
        themeColor: section.themeColor,
        baseName: section.baseName || '',
        sourceFiles: Array.isArray(section.sourceFiles) ? section.sourceFiles : [],
        originalSchemaHash: section.originalSchemaHash || '',
        savedRules: section.savedRules || [],
        archiveSupplementary: !!section.archiveSupplementary,
        data: Array.isArray(section.data) ? section.data : []
    }));
    try {
        const json = await runImportSteps(workspaceCacheJsonSteps({ version: 1, savedAt: new Date().toISOString(), meta }, cacheSections));
        localStorage.setItem(SLA_WORKSPACE_CACHE_KEY, json);
        localStorage.removeItem(SLA_WORKSPACE_CACHE_STATUS_KEY);
        logSLAUploadStep('已缓存本次导入工作区', {
            sections: cacheSections.length,
            rows
        });
    } catch (err) {
        logSLAUploadError('缓存导入工作区', err, { rows });
        try {
            localStorage.removeItem(SLA_WORKSPACE_CACHE_KEY);
            localStorage.setItem(SLA_WORKSPACE_CACHE_STATUS_KEY, JSON.stringify({
                version: 1,
                status: 'too_large',
                savedAt: new Date().toISOString(),
                rows,
                sections: cacheSections.length,
                files: Array.isArray(meta.files) ? meta.files : [],
                errorName: err && err.name ? err.name : '',
                message: err && err.message ? err.message : ''
            }));
        } catch (statusErr) {
            logSLAUploadError('记录导入工作区缓存状态', statusErr);
        }
        renderWorkspaceCacheNotice({
            status: 'too_large',
            rows,
            sections: cacheSections.length,
            files: Array.isArray(meta.files) ? meta.files : []
        }, { preserveWorkspace: true });
        if (typeof showToast === 'function') showToast(SLAT('sla.upload.cacheLarge'), 'warning');
    }
}

/** 初始化一批表：各表分批预处理、都先不画明细，全部就绪后统一算一次指标 */
async function initWorkspaceSections(sections, extraOptions = () => ({})) {
    const progress = window.SLAImportProgress;
    const total = sections.reduce((sum, section) => sum + section.data.length, 0);
    const done = new Map();
    const english = window.ToolsI18n?.getLanguage?.() === 'en-US';
    await Promise.all(sections.map(section => window.SLASection.initSection(
        section.secId, section.mode, section.title, section.data, section.themeColor || '#555', section.baseName || '', section.sourceFiles || [],
        {
            deferTableRender: true, deferMetrics: true,
            onRows: count => {
                done.set(section.secId, count);
                const rows = [...done.values()].reduce((sum, value) => sum + value, 0);
                progress?.stage('analyze', total ? rows / total : 1, `${rows.toLocaleString()} / ${total.toLocaleString()} ${english ? 'rows' : '行'}`);
            },
            ...extraOptions(section)
        }
    )));
    progress?.stage('metrics');
    if (window.evaluateAllMetricsAsync) await window.evaluateAllMetricsAsync(ratio => progress?.stage('metrics', ratio));
    else window.evaluateAllMetrics?.();
    progress?.reveal();
}

/** 包住一次导入/恢复，显示进度；已在进度中（自动导入套着批量导入）时沿用外层的 */
async function withImportProgress(stages, work, title) {
    const progress = window.SLAImportProgress;
    if (!progress || progress.active()) return work();
    progress.begin(stages, title);
    try { return await work(); } finally { progress.finish(); }
}

function readWorkspaceCacheStatus() {
    try {
        return JSON.parse(localStorage.getItem(SLA_WORKSPACE_CACHE_STATUS_KEY) || 'null');
    } catch (err) {
        localStorage.removeItem(SLA_WORKSPACE_CACHE_STATUS_KEY);
        return null;
    }
}

function clearWorkspaceCacheStatus() {
    try {
        localStorage.removeItem(SLA_WORKSPACE_CACHE_STATUS_KEY);
    } catch (err) {
        logSLAUploadError('清空导入工作区缓存状态', err);
    }
}

function renderWorkspaceCacheNotice(status, options = {}) {
    const noticeStatus = status || readWorkspaceCacheStatus();
    if (!noticeStatus || noticeStatus.status !== 'too_large') return false;
    ensureLazyWorkspaceStyles();

    const rowsText = noticeStatus.rows ? `${noticeStatus.rows}` : '-';
    const fileCount = Array.isArray(noticeStatus.files) ? noticeStatus.files.length : 0;
    const savedAt = noticeStatus.savedAt ? new Date(noticeStatus.savedAt).toLocaleString() : '';
    const detailParts = [
        SLAT('sla.upload.cacheTooLargeRows', { rows: rowsText }),
        fileCount ? SLAT('sla.upload.cacheTooLargeFiles', { count: fileCount }) : '',
        savedAt ? SLAT('sla.upload.cacheTooLargeTime', { time: savedAt }) : ''
    ].filter(Boolean);

    const html = `<div class="sla-cache-notice" id="sla-cache-notice">
        <div class="sla-cache-notice-title">${SLAT('sla.upload.cacheTooLargeTitle')}</div>
        <div class="sla-cache-notice-body">
            ${SLAT('sla.upload.cacheTooLargeBody')}
            <div style="margin-top:6px;">${detailParts.map(escapeHTML).join(' · ')}</div>
        </div>
        <div class="sla-cache-notice-actions">
            <button type="button" onclick="SLAUpload.dismissWorkspaceCacheNotice()">${SLAT('sla.upload.cacheTooLargeDismiss')}</button>
            <button type="button" onclick="document.getElementById('batch-upload')?.click()">${SLAT('sla.upload.cacheTooLargeClear')}</button>
        </div>
    </div>`;

    const summaryNav = document.getElementById('summary-nav-area');
    const mainWrapper = document.getElementById('main-wrapper');
    if (mainWrapper && options.preserveWorkspace) {
        const existing = document.getElementById('sla-cache-notice');
        if (existing) existing.remove();
        mainWrapper.insertAdjacentHTML('afterbegin', html);
        return true;
    }
    if (summaryNav) {
        summaryNav.innerHTML = html;
        summaryNav.style.display = 'block';
        return true;
    }
    if (mainWrapper && !options.preserveWorkspace) {
        mainWrapper.innerHTML = html;
        return true;
    }
    return false;
}

function dismissWorkspaceCacheNotice() {
    clearWorkspaceCacheStatus();
    const notice = document.getElementById('sla-cache-notice');
    if (notice) notice.remove();
    const summaryNav = document.getElementById('summary-nav-area');
    if (summaryNav && !summaryNav.innerHTML.trim()) summaryNav.style.display = 'none';
}

function resetRuntimeWorkspace() {
    if (restoredNote || newerImport) clearImportNotes();
    window.SLAMetricSnapshotSync?.reset();
    if (window.AppState) {
        Object.keys(window.AppState).forEach(key => { delete window.AppState[key]; });
    }
    window.GlobalMetrics = {};
}

function renderEmptyWorkspace() {
    setGlobalRuleBoxCollapsed(false);
    const summaryNav = document.getElementById('summary-nav-area');
    const mainWrapper = document.getElementById('main-wrapper');
    if (summaryNav) {
        summaryNav.innerHTML = '';
        summaryNav.style.display = 'none';
    }
    if (mainWrapper) {
        mainWrapper.innerHTML = `<div class="sla-empty-workspace">${SLAT('sla.empty.main')}</div>`;
    }
    const archiveStatus = document.getElementById('sourceArchiveStatus');
    if (archiveStatus) archiveStatus.textContent = '';
    if (typeof window.updateUploadStatusVisibility === 'function') window.updateUploadStatusVisibility();
    document.querySelectorAll('.upload-actions input[type="file"]').forEach(input => { input.value = ''; });
    if (window.SLAMetrics && typeof window.SLAMetrics.renderTopStickyBar === 'function') {
        window.SLAMetrics.renderTopStickyBar();
    }
}

function setGlobalRuleBoxCollapsed(collapsed) {
    const ruleBox = document.querySelector('.rule-box');
    if (!ruleBox) return;
    ruleBox.hidden = Boolean(collapsed);
}

/** 切换表格：支持视图过渡的浏览器做一次短促的淡入淡出，其余直接切换 */
function activateSectionTab(secId, { initial = false } = {}) {
    const sectionId = String(secId || '');
    if (!sectionId) return;
    const swap = () => showSection(sectionId, initial);
    const animate = !initial && document.startViewTransition && !document.hidden && !document.querySelector('.sla-section-tab.active')?.matches(`[data-sec-id="${CSS.escape(sectionId)}"]`) && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate) return swap();
    const transition = document.startViewTransition(swap);
    transition.ready?.catch(() => {}); transition.finished?.catch(() => {});
}

function showSection(sectionId, initial) {
    document.querySelectorAll('#main-wrapper .section-card').forEach(section => {
        section.style.display = section.id === `section-${sectionId}` ? '' : 'none';
    });
    document.querySelectorAll('.sla-section-tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.secId === sectionId);
        tab.setAttribute('aria-selected', tab.dataset.secId === sectionId);
    });
    window.SLASheetTabs?.sync();
    const state = window.AppState && window.AppState[sectionId];
    if (state && state.tableRenderSuspended) {
        state.tableRenderSuspended = false;
        const container = document.getElementById(`table-container-${sectionId}`);
        if (container) delete container.dataset.lazyPlaceholder;
        if (typeof updateView === 'function') updateView(sectionId);
    }
    // 首次打开停在标签区：导入时间、更新提示和表格同屏可见；之后切换标签定位到表名那一行，
    // 表名和表格一起露出来（只对准表格的话，表名会被顶部指标条遮住半截）
    const nav = initial ? document.getElementById('summary-nav-area') : document.querySelector('#summary-nav-area .sla-tabs-row');
    const section = nav?.scrollIntoView ? nav : document.getElementById(`section-${sectionId}`);
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function sortArchiveReviewSections(sections) {
    const rank = section => {
        if (section.archiveSupplementary) return SLA_MONITORING_SECTION_ORDER.length + 1;
        const monitoringIndex = SLA_MONITORING_SECTION_ORDER.indexOf(section.mode);
        return monitoringIndex >= 0 ? monitoringIndex : SLA_MONITORING_SECTION_ORDER.length;
    };
    return sections.sort((a, b) => rank(a) - rank(b));
}

function activateInitialSection(sections) {
    // 先收起规则区再定位，否则页面变短后会滚过头
    setGlobalRuleBoxCollapsed(true);
    const first = Array.isArray(sections) && sections.length ? sections[0] : null;
    if (first && first.secId) activateSectionTab(first.secId, { initial: true });
}

async function clearWorkspaceCache({ skipConfirm = false } = {}) {
    if (!skipConfirm && !await AppDialog.confirm(SLAT('sla.upload.confirmClearCache'), { title: SLAT('sla.dialog.confirm'), tone: 'danger', cancelText: SLAT('sla.dialog.cancel') })) return false;
    try {
        localStorage.removeItem(SLA_WORKSPACE_CACHE_KEY);
        localStorage.removeItem(SLA_WORKSPACE_CACHE_STATUS_KEY);
    } catch (err) {
        logSLAUploadError('清空导入工作区缓存', err);
        if (typeof showToast === 'function') showToast(SLAT('sla.upload.clearCacheFail'), 'error');
        return false;
    }
    resetRuntimeWorkspace();
    renderEmptyWorkspace();
    logSLAUploadStep('已清空当前导入工作区缓存');
    if (typeof showToast === 'function') showToast(SLAT('sla.upload.clearCacheSuccess'));
    return true;
}

let workspaceRestorePromise = null;
let archiveReviewRequested = false;
function restoreCachedWorkspace() {
    if (archiveReviewRequested && !workspaceRestorePromise) return Promise.resolve(false);
    if (!workspaceRestorePromise) {
        workspaceRestorePromise = restoreCachedWorkspaceInternal().finally(() => { workspaceRestorePromise = null; });
    }
    return workspaceRestorePromise;
}
async function restoreCachedWorkspaceInternal() {
    if (window.AppState && Object.keys(window.AppState).length > 0) return false;
    let payload = null;
    try {
        payload = JSON.parse(localStorage.getItem(SLA_WORKSPACE_CACHE_KEY) || 'null');
    } catch (err) {
        localStorage.removeItem(SLA_WORKSPACE_CACHE_KEY);
        return false;
    }
    const sections = payload && Array.isArray(payload.sections)
        ? payload.sections
            .filter(s => s && s.secId && Array.isArray(s.data) && s.data.length)
            .map(section => ({ ...section, data: sanitizeWorkspaceRows(section.data) }))
        : [];
    if (payload?.meta?.type === 'archive-review') sortArchiveReviewSections(sections);
    if (!sections.length || !window.SLASection || typeof window.SLASection.initSection !== 'function') {
        const status = readWorkspaceCacheStatus();
        checkNewerServerImport(null, null);
        return renderWorkspaceCacheNotice(status);
    }
    if (payload.meta?.type === 'archive-review' && payload.meta.reviewMonitoringVersion !== 1 && payload.meta.sourceSnapshotId) {
        try {
            const snapshot = await API.get('/api/upload/source-snapshots/' + encodeURIComponent(payload.meta.sourceSnapshotId));
            await loadArchivedSnapshot(snapshot, { fromCacheRestore: true });
            return true;
        } catch (error) { logSLAUploadError('恢复历史导入监控', error); }
    }

    if (payload.meta?.type === 'archive-review' && payload.meta.archiveNamesVersion !== 1) {
        try {
            const catalog = await API.get('/api/upload/source-catalog');
            const originals = new Map();
            for (const file of catalog.files || []) for (const sheet of file.sheets || []) {
                originals.set('other_archive_' + generateSchemaHash(file.id + '@@' + sheet.name), { file, sheet });
            }
            for (const section of sections) {
                const original = originals.get(section.secId);
                if (!original) continue;
                section.title = original.file.name + ' / ' + original.sheet.name;
                section.baseName = section.title;
                section.sourceFiles = [original.file.name];
            }
            payload.sections = sections;
            payload.meta.files = [...new Set(sections.flatMap(section => section.sourceFiles || []))];
            payload.meta.archiveNamesVersion = sections.every(section => originals.has(section.secId)) ? 1 : undefined;
            localStorage.setItem(SLA_WORKSPACE_CACHE_KEY, JSON.stringify(payload));
        } catch (error) {
            // Keep the cached rows available offline; retry name repair on the next reload.
            logSLAUploadError('修复历史回顾缓存文件名', error);
        }
    }

    const mainWrapper = document.getElementById('main-wrapper');
    const summaryNav = document.getElementById('summary-nav-area');
    if (mainWrapper) mainWrapper.innerHTML = `<div class="loading-text">${SLAT('sla.upload.restoreLoading')}</div>`;
    if (summaryNav) summaryNav.style.display = 'none';

    try {
        if (mainWrapper) mainWrapper.innerHTML = '';
        if (payload.meta?.selectedTargetMonth) window.SLATargetMonth?.set?.(payload.meta.selectedTargetMonth);
        const ready = withImportProgress(['analyze', 'metrics'], () => initWorkspaceSections(sections, section => ({
            reviewOnly: payload.meta?.type === 'archive-review', originalSchemaHash:section.originalSchemaHash, savedRules:section.savedRules, archiveSupplementary:section.archiveSupplementary
        })), ['正在恢复上次导入的数据', 'Restoring the last import']);
        if (summaryNav) {
            const navHtml = buildCachedSectionNav(sections, payload.meta && payload.meta.summaryTitle);
            summaryNav.innerHTML = navHtml;
            summaryNav.style.display = navHtml ? 'block' : 'none';
        }
        await ready;
        if (payload.meta?.type !== 'archive-review') trackUrgentTickets(false);
        renderImportSummary();
        activateInitialSection(sections);
        if (payload.meta?.type === 'archive-review') renderArchiveReviewNotice(payload.meta);
        else renderRestoredNote(payload);
        checkNewerServerImport(payload.savedAt, payload.meta?.metricSnapshotContext?.sourceBatchId);
        setGlobalRuleBoxCollapsed(true);
        logSLAUploadStep('已恢复上次导入工作区', {
            savedAt: payload.savedAt,
            sections: sections.length,
            rows: sections.reduce((sum, section) => sum + section.data.length, 0)
        });
        window.SLAMetricSnapshotSync?.bind(payload.meta?.metricSnapshotContext);
        window.SLAMetricSnapshotSync?.schedule();
        if (typeof showToast === 'function') showToast(SLAT('sla.upload.restoreSuccess'));
        return true;
    } catch (err) {
        logSLAUploadError('恢复上次导入工作区', err);
        if (mainWrapper) {
            mainWrapper.innerHTML = `<div class="sla-cache-notice">
                <div class="sla-cache-notice-title">${SLAT('sla.upload.restoreFailTitle')}</div>
                <div class="sla-cache-notice-body">${SLAT('sla.upload.restoreFail')}</div>
            </div>`;
        }
        return false;
    }
}

function generateSchemaHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) { hash = ((hash << 5) - hash) + str.charCodeAt(i); hash = hash & hash; }
    return Math.abs(hash).toString(36);
}

function getJSONBytes(value) {
    try {
        return new Blob([JSON.stringify(value)]).size;
    } catch (e) {
        return 0;
    }
}

function isSLACompressionSupported() {
    return typeof CompressionStream !== 'undefined' && typeof TextEncoder !== 'undefined';
}

function bytesToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

async function compressTextToTransportField(text, algorithm = 'gzip') {
    const normalizedText = typeof text === 'string' ? text : '';
    const inputBytes = new TextEncoder().encode(normalizedText);
    const stream = new Blob([inputBytes]).stream().pipeThrough(new CompressionStream(algorithm));
    const compressedBuffer = await new Response(stream).arrayBuffer();
    const compressedBytes = new Uint8Array(compressedBuffer);
    return {
        encoding: `${algorithm}+base64`,
        originalBytes: inputBytes.byteLength,
        compressedBytes: compressedBytes.byteLength,
        data: bytesToBase64(compressedBytes)
    };
}

async function buildCompressedSnapshotBody(snapshot, algorithm = 'gzip') {
    const snapshotText = JSON.stringify(snapshot);
    const compressedSnapshot = await compressTextToTransportField(snapshotText, algorithm);
    return {
        transport: {
            compression: `${algorithm}+base64`,
            payload: 'snapshot',
            originalBytes: compressedSnapshot.originalBytes,
            compressedBytes: compressedSnapshot.compressedBytes
        },
        compressedSnapshot
    };
}

function logSLAUploadStep(step, detail) {
    const prefix = '%c[SLA Upload]';
    const style = 'color:#0ea5e9;font-weight:700;';
    if (detail === undefined) {
        console.info(prefix, style, step);
        return;
    }
    console.info(prefix, style, step, detail);
}

function logSLAUploadError(step, error, detail) {
    const prefix = '%c[SLA Upload]';
    const style = 'color:#ef4444;font-weight:700;';
    console.error(prefix, style, `${step} failed`, detail || '', error);
}

async function readFiles(files) {
    const progress = window.SLAImportProgress;
    const readFile = file => new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = e => {
            try {
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                const jsonData = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { raw: false });
                let suffix = '';
                const latestIdx = file.name.lastIndexOf('Latest');
                if (latestIdx !== -1) {
                    suffix = file.name.substring(latestIdx + 6).replace(/\.[^/.]+$/, '').trim();
                } else {
                    suffix = file.name.replace(/\.[^/.]+$/, '').trim();
                }
                jsonData.forEach(row => { row['版本标识'] = suffix ? suffix : '主版本(Base)'; });
                resolve(jsonData);
            } catch (err) { resolve([]); }
        };
        reader.readAsArrayBuffer(file);
    });
    const results = [];
    for (const file of files) {
        progress?.stage('parse', 0, file.name);
        await progress?.pause();
        results.push(await readFile(file));
    }
    return results.flat();
}

function getVersionSuffixFromName(name) {
    const fileName = String(name || '');
    const latestIdx = fileName.lastIndexOf('Latest');
    if (latestIdx !== -1) {
        return fileName.substring(latestIdx + 6).replace(/\.[^/.]+$/, '').trim();
    }
    return fileName.replace(/\.[^/.]+$/, '').trim();
}

function getSourceName(source) {
    return String(source && source.name || '').trim();
}

function getMonitoringModeFromName(name) {
    // Script renaming also changes download names, e.g. 风险详单-CN_Latest.csv.
    return SLA_MONITORING_FILE_PATTERNS.find(([, pattern]) => pattern.test(String(name || '').trim()))?.[0] || 'other';
}

function getSourceNames(sources) {
    return Array.from(new Set((sources || []).map(getSourceName).filter(Boolean)));
}

function getSelectedImportMonth() {
    const month = window.SLATargetMonth && typeof window.SLATargetMonth.get === 'function'
        ? Number(window.SLATargetMonth.get())
        : (new Date().getMonth() + 1);
    return Number.isFinite(month) && month >= 1 && month <= 12 ? month : (new Date().getMonth() + 1);
}

function extractLatestFileMonth(name) {
    const match = String(name || '').match(/Latest[_\s-]*(?:20\d{2})年(0?[1-9]|1[0-2])月/i);
    return match ? Number(match[1]) : null;
}

function filterSourcesByTargetMonth(sources) {
    const targetMonth = getSelectedImportMonth();
    const kept = [];
    const ignored = [];
    (sources || []).forEach(source => {
        const month = extractLatestFileMonth(getSourceName(source));
        if (month && month !== targetMonth) ignored.push(source);
        else kept.push(source);
    });
    if (ignored.length) {
        logSLAUploadStep('已按目标月份忽略导入文件', {
            targetMonth,
            ignored: ignored.map(getSourceName)
        });
        if (typeof showToast === 'function') {
            showToast(`已按目标月份 ${targetMonth} 月忽略 ${ignored.length} 个其他月份文件`, 'warning');
        }
    }
    return { kept, ignored, targetMonth };
}

function normalizeStructuredRows(name, rows) {
    const suffix = getVersionSuffixFromName(name);
    return (Array.isArray(rows) ? rows : []).map(row => ({
        ...(row && typeof row === 'object' ? row : {}),
        '版本标识': row && row['版本标识'] !== undefined ? row['版本标识'] : (suffix || '主版本(Base)')
    }));
}

async function readSources(sources) {
    const out = [];
    const files = [];
    (sources || []).forEach(source => {
        if (source && Array.isArray(source.__uivRows)) {
            for (const row of normalizeStructuredRows(source.name, source.__uivRows)) out.push(row);
        } else if (source) {
            files.push(source);
        }
    });
    if (files.length) for (const row of await readFiles(files)) out.push(row);
    return out;
}

async function handleSpecificUploadInternal(e, forceMode) {
    let files = Array.from(e.target.files);
    if (!files.length) return;
    const sourceBatchId = await window.SLASourceArchive.archive(files, { source: 'manual' });
    const monthFilter = filterSourcesByTargetMonth(files);
    files = monthFilter.kept;
    if (!files.length) {
        AppDialog.alert(`所选文件均不是目标月份 ${monthFilter.targetMonth} 月的数据，已忽略导入。`, { title: SLAT('sla.dialog.notice'), tone: 'warning' });
        e.target.value = '';
        return;
    }
    document.getElementById('main-wrapper').innerHTML = `<div class="loading-text">${SLAT('sla.upload.parseLoading')}</div>`;
    document.getElementById('summary-nav-area').style.display = 'none';
    const rawData = await readFiles(files);
    if (!rawData.length) { AppDialog.alert(SLAT('sla.upload.emptyFile'), { title: SLAT('sla.dialog.error'), tone: 'error' }); document.getElementById('main-wrapper').innerHTML = ''; return; }
    document.getElementById('main-wrapper').innerHTML = '';
    resetRuntimeWorkspace();
    const titleMap = {
        rectification: SLAT('sla.section.title.rect'),
        risk: SLAT('sla.section.title.risk'),
        special: SLAT('sla.section.title.special'),
        sr: SLAT('sla.section.title.sr'),
        vulnerability: SLAT('sla.section.title.vuln')
    };
    const colorMap = { rectification: '#1976d2', risk: '#7b1fa2', special: '#00796b', sr: '#d9480f', vulnerability: '#c2410c' };
    const sourceFiles = getSourceNames(files);
    await initWorkspaceSections([{ secId: forceMode, mode: forceMode, title: titleMap[forceMode], data: rawData, themeColor: colorMap[forceMode], sourceFiles }], () => ({ deferTableRender: false }));
    trackUrgentTickets(true);
    renderImportSummary();
    setGlobalRuleBoxCollapsed(true);
    await persistWorkspaceCache([{
        secId: forceMode,
        mode: forceMode,
        title: titleMap[forceMode],
        data: rawData,
        themeColor: colorMap[forceMode],
        baseName: '',
        sourceFiles
    }], { type: 'specific', summaryTitle: SLAT('sla.upload.cachedSpecific', { title: titleMap[forceMode] }), files: files.map(f => f.name) });
    API.logHistory('sla', `导入${titleMap[forceMode]}`, `${files.length} 个文件`);
    e.target.value = '';

    // 指标快照直接读取计算结果，不依赖浏览器重绘。
    await captureAndUploadSnapshot(files.map(f => f.name), { source: 'manual', sourceBatchId, metricsReady: true });
}

async function handleBatchUpload(e) {
    const files = Array.from(e.target.files);
    if (!files.length) return;
    await processBatchFiles(files);
    e.target.value = '';
}

async function processBatchFilesInternal(files, meta = {}) {
    files = Array.from(files || []).filter(Boolean);
    if (!files.length) return;
    const sourceBatchId = await window.SLASourceArchive.archive(files, meta);
    const monthFilter = filterSourcesByTargetMonth(files);
    files = monthFilter.kept;
    if (!files.length) {
        const mainWrapper = document.getElementById('main-wrapper');
        if (mainWrapper) {
            mainWrapper.innerHTML = `<div style="text-align:center;color:#7a4b00;background:#fff8ea;padding:28px;border:1px solid #e9b560;border-radius:10px;">所选文件均不是目标月份 ${monthFilter.targetMonth} 月的数据，已忽略导入。<br><br><span style="color:#4a6072;font-size:13px;">请切换目标月份或选择对应月份文件后重试。</span></div>`;
        }
        return 0;
    }
    document.getElementById('main-wrapper').innerHTML = `<div class="loading-text">${SLAT('sla.upload.smartLoading')}</div>`;

    const groups = {
        rectification: { files: [], data: [], title: SLAT('sla.section.title.rectBatch'), mode: 'rectification', color: '#1976d2' },
        risk:          { files: [], data: [], title: SLAT('sla.section.title.riskBatch'), mode: 'risk', color: '#7b1fa2' },
        special:       { files: [], data: [], title: SLAT('sla.section.title.specialBatch'), mode: 'special', color: '#00796b' },
        sr:            { files: [], data: [], title: SLAT('sla.section.title.sr'), mode: 'sr', color: '#d9480f' },
        vulnerability: { files: [], data: [], title: SLAT('sla.section.title.vulnBatch'), mode: 'vulnerability', color: '#c2410c' },
        others: {}
    };

    files.forEach(file => {
        const name = file.name;
        const mode = getMonitoringModeFromName(name);
        if (mode !== 'other') { groups[mode].files.push(file); }
        else {
            let baseName = name;
            const match = name.match(/(.*?Latest)/i);
            if (match) { baseName = match[1]; }
            else { baseName = name.replace(/\.[a-zA-Z0-9]+$/, '').replace(/\s*\(\d+\)$/, ''); }
            if (!groups.others[baseName]) {
                groups.others[baseName] = {
                    id: 'other_' + generateSchemaHash(baseName),
                    files: [], data: [], title: SLAT('sla.section.title.other', { name: baseName }),
                    mode: 'other', color: '#555', baseName
                };
            }
            groups.others[baseName].files.push(file);
        }
    });

    const pendingGroups = [...SLA_MONITORING_SECTION_ORDER.map(key => groups[key]), ...Object.values(groups.others)].filter(group => group.files.length);
    for (const [index, group] of pendingGroups.entries()) {
        window.SLAImportProgress?.stage('parse', index / pendingGroups.length, group.title);
        await window.SLAImportProgress?.pause();
        group.data = await readSources(group.files);
    }

    document.getElementById('main-wrapper').innerHTML = '';
    resetRuntimeWorkspace();
    const batchTitle = SLAT('sla.upload.batchSuccess', { count: files.length });
    const cacheSections = [];
    for (const key of SLA_MONITORING_SECTION_ORDER) {
        const g = groups[key];
        if (g.data.length > 0) {
            const sourceFiles = getSourceNames(g.files);
            cacheSections.push({ secId: key, mode: g.mode, title: g.title, data: g.data, themeColor: g.color, baseName: '', sourceFiles });
        }
    }
    Object.values(groups.others).forEach(o => {
        if (o.data.length > 0) {
            const sourceFiles = getSourceNames(o.files);
            cacheSections.push({ secId: o.id, mode: o.mode, title: o.title, data: o.data, themeColor: o.color, baseName: o.baseName, sourceFiles });
        }
    });

    const ready = initWorkspaceSections(cacheSections);

    const navHtml = buildSectionTabs(cacheSections, batchTitle);
    document.getElementById('summary-nav-area').innerHTML = navHtml;
    document.getElementById('summary-nav-area').style.display = 'block';
    
    // 等待所有表格的数据预处理完成；只有当前标签页渲染明细表 DOM。
    await ready;
    trackUrgentTickets(true);
    renderImportSummary();
    activateInitialSection(cacheSections);
    if (cacheSections.length) setGlobalRuleBoxCollapsed(true);
    await persistWorkspaceCache(cacheSections, { type: meta.type || 'batch', summaryTitle: meta.summaryTitle || batchTitle, files: files.map(f => f.name), source: meta.source || '' });
    
    API.logHistory('sla', meta.historyAction || '批量导入', `${files.length} 个文件`);
    
    // 所有来源初始化完成后统一计算并保存，不依赖 DOM 重绘时机。
    await captureAndUploadSnapshot(files.map(f => f.name), { source: meta.source || 'manual', sourceBatchId, metricsReady: true });
    return files.length;
}

function getUivAutoImportParams() {
    const params = new URLSearchParams(window.location.search || '');
    const sessionId = params.get('uivImportSession') || '';
    const token = params.get('uivImportToken') || '';
    const targetMonth = parseInt(params.get('targetMonth') || '', 10);
    if (!/^[a-f0-9]{32}$/.test(sessionId) || !/^[a-f0-9]{32}$/.test(token)) return null;
    return { sessionId, token, targetMonth: targetMonth >= 1 && targetMonth <= 12 ? targetMonth : null };
}

function applyAutoImportTargetMonth(targetMonth) {
    if (!(targetMonth >= 1 && targetMonth <= 12)) return;
    if (window.SLATargetMonth && typeof window.SLATargetMonth.set === 'function') {
        window.SLATargetMonth.set(targetMonth);
    }
    const select = document.getElementById('slaTargetMonthSelect');
    if (select) {
        select.value = String(targetMonth);
        select.dataset.ready = 'true';
    }
}

// 批脚本里的附加抓取内容（专题分析 JSON 等）不进 CSV 分流：交给服务端按类型写入各自的数据库
async function importUivAutoSessionExtras(params, meta) {
    const extras = Array.isArray(meta && meta.extras) ? meta.extras : [];
    if (!extras.length) return null;
    const en = String(window.ToolsI18n?.getLanguage?.() || '').startsWith('en');
    let results = extras;
    try {
        const response = await API.post('/api/upload/auto-import-extras', { sessionId: params.sessionId, token: params.token });
        results = Array.isArray(response && response.extras) ? response.extras : extras;
    } catch (error) {
        logSLAUploadError('UIVF12 附加内容导入', error, { sessionId: params.sessionId });
        results = extras.map(extra => ({ ...extra, status: 'failed', error: error.message || String(error) }));
    }
    const imported = results.filter(extra => extra.status === 'imported');
    const failed = results.filter(extra => extra.status === 'failed');
    if (imported.length && typeof showToast === 'function') {
        showToast(en ? `✅ ${imported.length} topic analysis snapshot(s) imported` : `✅ 已分流导入 ${imported.length} 份专题分析快照`);
    }
    if (failed.length && typeof showToast === 'function') {
        showToast((en ? '⚠️ Some captured extras failed: ' : '⚠️ 部分附加内容导入失败：') + failed.map(extra => `${extra.name}（${extra.error || ''}）`).join('；'), 'warning');
    }
    const rows = results.map(extra => {
        const ok = extra.status === 'imported';
        const detail = ok ? (extra.result && extra.result.message) || '' : (extra.error || extra.status || '');
        return `<li style="margin:4px 0;">${ok ? '✅' : '⚠️'} <b>${escapeHTML(extra.label || extra.kind || '')}</b> · ${escapeHTML(extra.name || '')}${detail ? ` <span style="color:#4a6072;">— ${escapeHTML(detail)}</span>` : ''}</li>`;
    }).join('');
    const targets = [...new Set(results.map(extra => extra.result && extra.result.target).filter(Boolean))];
    const links = (targets.length ? targets : ['/topic-analysis']).map(href => `<a href="${escapeHTML(href)}" target="_top" style="font-weight:800;">${en ? 'Open Topic Analysis' : '打开专题分析'} →</a>`).join(' ');
    return {
        imported: imported.length,
        failed: failed.length,
        html: `<div style="max-width:720px;margin:24px auto;padding:20px 22px;border:1px solid #cfe0ee;border-radius:12px;background:#eef5fb;color:#174b78;line-height:1.6;">
            <div style="font-size:16px;font-weight:900;margin-bottom:6px;">${en ? 'Captured extras routed' : '附加抓取内容已分流导入'}</div>
            <div style="font-size:13px;color:#2c4659;">${en ? 'This batch had no table data; the items below were written to their own databases.' : '本批没有表格数据；以下内容已直接写入对应数据库。'}</div>
            <ul style="margin:10px 0;padding-left:4px;list-style:none;font-size:13px;">${rows}</ul>
            ${links}
        </div>`
    };
}

async function importUivAutoSession() {
    const params = getUivAutoImportParams();
    if (!params) return false;
    return withImportProgress(['receive', 'archive', 'parse', 'analyze', 'metrics', 'save'], () => importUivAutoSessionInternal(params));
}

/** 逐个取数据集：进度按真实行数推进，也避免一次解析整批几十 MB 的 JSON */
async function fetchAutoImportRows(sessionUrl, query, datasets) {
    const total = datasets.reduce((sum, dataset) => sum + Number(dataset.rowCount || 0), 0);
    const sources = [];
    let received = 0;
    for (const dataset of datasets) {
        window.SLAImportProgress?.stage('receive', total ? received / total : 0, dataset.name || '');
        let rows = dataset.rows; // 旧版服务端仍会随会话一起返回全部行
        if (!Array.isArray(rows)) {
            const response = await fetch(`${sessionUrl}/datasets/${encodeURIComponent(dataset.id)}${query}`, { cache: 'no-store' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            rows = (await response.json()).rows;
        }
        received += Number(dataset.rowCount || 0);
        if (Array.isArray(rows) && rows.length) sources.push({ name: dataset.name || `${dataset.id}.csv`, __uivRows: rows });
        await window.SLAImportProgress?.pause();
    }
    return sources;
}

async function importUivAutoSessionInternal(params) {
    applyAutoImportTargetMonth(params.targetMonth);
    const mainWrapper = document.getElementById('main-wrapper');
    const summaryNav = document.getElementById('summary-nav-area');
    if (summaryNav) summaryNav.style.display = 'none';
    if (mainWrapper) mainWrapper.innerHTML = `
        <div class="loading-text">${SLAT('sla.upload.uivAutoLoading')}</div>
        <div style="max-width:720px;margin:14px auto;padding:12px 14px;border:1px solid #b26a00;border-radius:10px;background:#fff8ea;color:#7a4b00;font-size:13px;font-weight:800;line-height:1.6;text-align:center;">
            ${SLAT('sla.upload.uivTenantWarning')}
        </div>`;
    const sessionUrl = '/api/uiv-auto-import/' + encodeURIComponent(params.sessionId);
    const query = '?token=' + encodeURIComponent(params.token);
    async function reportStatus(status) {
        const response = await fetch(sessionUrl + '/status' + query, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status })
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
    }
    try {
        const metaUrl = sessionUrl + query + '&rows=0';
        const meta = await fetch(metaUrl, { cache: 'no-store' }).then(res => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
        });
        if (meta.importStatus === 'completed') {
            if (mainWrapper) mainWrapper.textContent = SLAT('sla.upload.uivAlreadyCompleted');
            return true;
        }
        await reportStatus('processing').catch(() => {});
        const datasets = Array.isArray(meta.datasets) ? meta.datasets : [];
        const extrasNote = await importUivAutoSessionExtras(params, meta);
        if (!datasets.length && extrasNote) {
            await reportStatus('completed').catch(() => {});
            if (mainWrapper) mainWrapper.innerHTML = extrasNote.html;
            window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.hash || ''}`);
            return true;
        }
        if (!datasets.length) throw new Error('自动导入会话中没有可导入数据集');
        const sources = await fetchAutoImportRows(sessionUrl, query, datasets);
        if (!sources.length) throw new Error('自动导入数据集为空');
        const importedCount = await processBatchFiles(sources, {
            type: 'uiv-auto-import',
            source: 'uivf12',
            autoImport: { sessionId: params.sessionId, token: params.token },
            historyAction: 'UIVF12 自动导入',
            summaryTitle: `UIVF12 自动导入成功 (共解析 ${sources.length} 个数据集)`
        });
        if (!importedCount) {
            await reportStatus('skipped').catch(() => {});
            return true;
        }
        try {
            await reportStatus('completed').catch(() => reportStatus('completed'));
        } catch (_) {
            if (typeof showToast === 'function') showToast(SLAT('sla.upload.uivStatusSyncFailed'), 'warning');
        }
        if (typeof showToast === 'function') showToast(`✅ 已自动导入 UIVF12 抓取数据集：${importedCount} 个`);
        const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
        window.history.replaceState({}, document.title, cleanUrl);
        return true;
    } catch (err) {
        await reportStatus('failed').catch(() => {});
        logSLAUploadError('UIVF12 自动导入', err, { sessionId: params.sessionId });
        if (mainWrapper) {
            mainWrapper.innerHTML = `<div style="text-align:center;color:#c62f2f;background:#f6f8fa;padding:28px;border:1px solid #f6cfcf;border-radius:10px;">UIVF12 自动导入失败：${escapeHTML(err.message || String(err))}<br><br><span style="color:#4a6072;font-size:13px;">抓取文件仍会保留在浏览器默认下载目录，可手动点击上方批量导入。</span></div>`;
        }
        if (typeof showToast === 'function') showToast(`❌ UIVF12 自动导入失败：${err.message}`, 'error');
        return true;
    }
}

/** 分批序列化快照；内容与 JSON.stringify(snapshot) 等价 */
function* snapshotJsonSteps(snapshot) {
    const { sourceSections, expiringTickets, ...rest } = snapshot;
    const parts = [JSON.stringify(rest).slice(0, -1)];
    function* pushArray(items, size) {
        for (let start = 0; start < items.length; start += size) {
            parts.push((start ? ',' : '') + JSON.stringify(items.slice(start, start + size)).slice(1, -1));
            yield;
        }
    }
    parts.push(',"sourceSections":[');
    for (const [index, { rows, ...section }] of sourceSections.entries()) {
        parts.push(`${index ? ',' : ''}${JSON.stringify(section).slice(0, -1)},"rows":[`);
        yield* pushArray(rows, 100);
        parts.push(']}');
    }
    parts.push('],"expiringTickets":[');
    yield* pushArray(expiringTickets, 100);
    parts.push(']}');
    return new Blob(parts, { type: 'application/json' });
}

async function captureAndUploadSnapshot(fileNames, meta = {}) {
    if (!meta.metricsReady) window.evaluateAllMetrics?.();
    // 仅导入流程持有页面锁、数据不会中途变化，才可以分批让步；改规则后的重算保持一次算完
    const breathe = meta.metricsReady && window.SLAImportProgress ? () => window.SLAImportProgress.pause() : null;
    window.SLAImportProgress?.stage('save');
    const snapshot = {
        id: meta.updateId || window.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
        timestamp: new Date().toISOString(),
        files: fileNames,
        importSource: meta.source || 'manual',
        sourceBatchId: meta.sourceBatchId || null,
        sourceSections: Object.entries(window.AppState || {}).filter(([,state]) => state && Array.isArray(state.globalData)).map(([key,state]) => ({ key, mode:state.mode, baseName:state.baseName, schemaHash:state.schemaHash, archiveSupplementary:!!state.archiveSupplementary, title:state.title, sourceFiles:state.sourceFiles || [], headers:state.orderedHeaders || [], rows:state.globalData, rules:state.customMetrics || [] })),
        selectedTargetMonth: window.SLATargetMonth && window.SLATargetMonth.get ? window.SLATargetMonth.get() : (new Date().getMonth() + 1),
        summary: [], 
        topMetrics: [],
        expiringTickets: []
    };

    // 提取在本月底+5天内需要处理的单子
    const now = new Date();
    const targetDate = new Date(now.getFullYear(), now.getMonth() + 1, 5, 23, 59, 59);
    const targetDays = Math.ceil((targetDate - now) / 86400000);
    const collectionsToPush = ['rectification', 'risk', 'special', 'sr', 'vulnerability'];

    collectionsToPush.forEach(secId => {
        if (window.AppState && window.AppState[secId]) {
            const data = window.AppState[secId].globalData || [];
            console.log(`Checking collection: ${secId}, total rows: ${data.length}`);
            data.forEach(row => {
                if (row._slaDays !== undefined && row._slaDays !== 999999 && row._slaDays !== -999999) {
                    if (row._slaDays <= targetDays) {
                        snapshot.expiringTickets.push({
                            collection: secId,
                            title: window.AppState[secId].title,
                            _slaCleanText: row._slaCleanText,
                            _slaDays: row._slaDays,
                            deadline: row._slaDeadline || null,
                            data: row
                        });
                    }
                }
            });
            console.log(`Found ${snapshot.expiringTickets.length} expiring tickets so far.`);
        }
    });
    const collectionOrder = SLA_MONITORING_SECTION_ORDER;
    snapshot.expiringTickets.sort((a, b) => {
        const rankA = collectionOrder.indexOf(String(a && a.collection || ''));
        const rankB = collectionOrder.indexOf(String(b && b.collection || ''));
        const safeRankA = rankA === -1 ? 999 : rankA;
        const safeRankB = rankB === -1 ? 999 : rankB;
        if (safeRankA !== safeRankB) return safeRankA - safeRankB;
        const collectionDiff = String(a && a.collection || '').localeCompare(String(b && b.collection || ''), 'zh-CN');
        if (collectionDiff !== 0) return collectionDiff;
        const daysA = Number(a && a._slaDays);
        const daysB = Number(b && b._slaDays);
        const safeA = Number.isFinite(daysA) ? daysA : 999999;
        const safeB = Number.isFinite(daysB) ? daysB : 999999;
        if (safeA !== safeB) return safeA - safeB;
        return String(a && a.title || '').localeCompare(String(b && b.title || ''), 'zh-CN');
    });

    // 提取各个基础表格面板的数据
    document.querySelectorAll('.dashboard-panel').forEach(panel => {
        if (panel.style.display === 'none') return;
        const section = panel.closest('.section-card');
        const secTitle = window.AppState?.[section?.id.replace(/^section-/, '')]?.title || '未知区块';
        const metrics = [];
        panel.querySelectorAll('.metric-card, .metric-total-wrapper').forEach(card => {
            const title = card.querySelector('.metric-title')?.innerText || '';
            const value = card.querySelector('.metric-value')?.innerText || '';
            let status = '';
            if (value.includes('✅') || value.includes('⚠️')) {
                // 如果有附加状态(如"达标/落后")
                const b = card.querySelector('b') || card.querySelector('div:nth-child(2)');
                if (b) status = b.innerText.trim();
            }
            if (title && value) metrics.push({ title, value: value.replace(/\n/g, ' ').trim(), status });
        });
        if (metrics.length) {
            snapshot.summary.push({ section: secTitle, metrics });
        }
    });

    // 用计算结果保存全部指标和子指标，折叠、隐藏或尚未重绘的页面不影响快照。
    for (const [metricKey, metric] of Object.entries(window.GlobalMetrics || {})) {
        await breathe?.();
        const { label, value } = metric;
        const target = window.GlobalTargets?.[metricKey];
        const { isWarn, gap } = window.SLAMetrics.getMetricWarningState(metric, target, snapshot.selectedTargetMonth);
        const color = isWarn ? '#ef5350' : ({ success: '#81c784', warn: '#ffb74d', danger: '#ef5350' }[metric.color] || '#4fc3f7');
        const subMetrics = (metric.subMetrics || []).map(child => ({ category: child.category, value: String(child.value) }));
        const sectionEntry = Object.entries(window.AppState || {}).find(([secId, state]) => (state.customMetrics || []).some(rule => `${secId}_${rule.id}` === metricKey));
        const sectionKey = sectionEntry?.[0];
        const state = sectionEntry?.[1];
        const rule = (state?.customMetrics || []).find(rule => `${sectionKey}_${rule.id}` === metricKey);
        const sourceSections = state ? (rule?.scope === 'all' ? snapshot.sourceSections.filter(section => !section.archiveSupplementary) : snapshot.sourceSections.filter(section => section.key === sectionKey)) : [];
        const sourceFiles = [...new Set(sourceSections.flatMap(section => section.sourceFiles || []))];
        let firstRowFound = false;
        const sourceSelections = sourceSections.map(section => ({ sectionKey: section.key, indexes: section.rows.flatMap((row, index) => {
            if (!rule || typeof metricRuleRowMatches !== 'function' || !metricRuleRowMatches(row, rule, true)) return [];
            if (rule.type === 'count' && !metricRuleCellMatches(row[rule.colZ], rule.valK)) return [];
            if (!['count', 'ratio', 'extract_multi'].includes(rule.type)) { if (firstRowFound) return []; firstRowFound = true; }
            return [index];
        }) }));
        for (const child of subMetrics) {
            const childRule = (rule?.subMetrics || []).find(item => item.category === child.category);
            const cross = childRule?.scope === 'all' || (!childRule?.scope && rule?.scope === 'all');
            const childSection = childRule?.sourceSecId || sectionKey;
            const childSources = childRule ? snapshot.sourceSections.filter(section => cross ? !section.archiveSupplementary : section.key === childSection) : [];
            child.sourceLinkVersion = 2;
            child.sourceSection = childSection || '';
            child.sourceSectionKeys = childSources.map(section => section.key);
            child.sourceFiles = [...new Set(childSources.flatMap(section => section.sourceFiles || []))];
        }
        snapshot.topMetrics.push({ key: metricKey, label, value: String(value), gap, isWarn, color, subMetrics, sourceSection: sectionKey || '', sourceLinkVersion: 2, sourceSectionKeys: sourceSections.map(section => section.key), sourceFiles, rule: rule || null, sourceSelections, savedTarget: target?.[snapshot.selectedTargetMonth] ?? null });
    }

    const snapshotStats = {
        files: snapshot.files.length,
        summaryCount: snapshot.summary.length,
        topMetricCount: snapshot.topMetrics.length,
        expiringTicketCount: snapshot.expiringTickets.length
    };

    try {
        logSLAUploadStep('开始上传历史快照', snapshotStats);
        window.SLAImportProgress?.stage('save', .5, '', true);
        await breathe?.();
        const body = breathe && !meta.updateId ? await window.SLAImportProgress.drive(snapshotJsonSteps(snapshot)) : snapshot;
        await API[meta.updateId?'put':'post'](meta.updateId?'/api/sla/snapshots/'+encodeURIComponent(meta.updateId):'/api/sla/snapshot', body);
        logSLAUploadStep('历史快照上传成功', snapshotStats);
        if(!meta.ruleRefresh)showToast('✅ 预警结果已生成历史快照并存档');
    } catch (e) {
        logSLAUploadError('普通历史快照上传链路', e, snapshotStats);
        console.error('Snapshot upload failed', e);

        if (!isSLACompressionSupported()) {
            showToast('⚠️ 历史快照上传失败，当前浏览器不支持压缩重试', 'warning');
        } else {
            try {
                logSLAUploadStep('普通快照上传失败，开始构建 gzip 压缩重试请求');
                const compressedBody = await buildCompressedSnapshotBody(snapshot, 'gzip');
                const compressedStats = {
                    requestBytes: getJSONBytes(compressedBody),
                    originalBytes: compressedBody.transport.originalBytes,
                    compressedBytes: compressedBody.transport.compressedBytes,
                    files: snapshot.files.length,
                    expiringTicketCount: snapshot.expiringTickets.length
                };
                logSLAUploadStep('gzip 压缩快照请求已构建', compressedStats);

                await API[meta.updateId?'put':'post'](meta.updateId?'/api/sla/snapshots/'+encodeURIComponent(meta.updateId):'/api/sla/snapshot', compressedBody);
                logSLAUploadStep('gzip 压缩快照重试成功', compressedStats);
                if(!meta.ruleRefresh)showToast('✅ 预警结果已通过压缩重试生成历史快照并存档');
            } catch (retryError) {
                logSLAUploadError('gzip 压缩快照重试链路', retryError, {
                    files: snapshot.files.length,
                    expiringTicketCount: snapshot.expiringTickets.length
                });
                showToast('⚠️ 预警结果已生成并在本地生效，历史快照存档未成功（网络拦截或无权限）', 'warning');
            }
        }
    }
    if(!meta.ruleRefresh){
        const context={files:fileNames,source:meta.source||'manual',sourceBatchId:snapshot.sourceBatchId,month:snapshot.selectedTargetMonth};
        window.SLAMetricSnapshotSync?.bind(context);
        try{const cached=JSON.parse(localStorage.getItem(SLA_WORKSPACE_CACHE_KEY)||'null');if(cached){cached.meta.metricSnapshotContext={...context,fingerprint:window.SLAMetricSnapshotSync?.fingerprint()};localStorage.setItem(SLA_WORKSPACE_CACHE_KEY,JSON.stringify(cached));}}catch(_){}
    }
    window.MonthlyMetricUpdates?.notify();
    return snapshot;
}

const MANUAL_IMPORT_STAGES = ['archive', 'parse', 'analyze', 'metrics', 'save'];
async function handleSpecificUpload(e, mode) { return window.SLASourceArchive.withLock(() => withImportProgress(MANUAL_IMPORT_STAGES, () => handleSpecificUploadInternal(e, mode))); }
async function processBatchFiles(files, meta = {}) { return window.SLASourceArchive.withLock(() => withImportProgress(MANUAL_IMPORT_STAGES, () => processBatchFilesInternal(files, meta))); }

function renderArchiveReviewNotice(meta) {
    const nav = document.getElementById('summary-nav-area');
    if (!nav) return;
    const savedAt = new Date(meta.sourceTimestamp).toLocaleString(window.ToolsI18n?.getLanguage?.() === 'en-US' ? 'en-US' : 'zh-CN', { hour12:false });
    const heading = nav.querySelector('.sla-section-tabs-title');
    if (heading) heading.textContent = SLAT('sla.history.reviewTitle', { time:savedAt });
    let note = nav.querySelector('.sla-archive-review-note');
    if (!note) {
        note = document.createElement('div');
        note.className = 'sla-archive-review-note';
        note.style.cssText = 'padding:10px 14px;margin-bottom:10px;border:1px solid #93c5fd;border-radius:8px;color:var(--text-color,#1565c0);background:var(--bg-secondary,#eff6ff);line-height:1.6;font-size:13px';
        nav.prepend(note);
    }
    note._reviewMeta = meta;
    note.textContent = SLAT('sla.history.reviewNote', { files:meta.originalFileCount, sheets:meta.worksheetCount });
}
window.addEventListener?.('tools:languagechange', () => {
    const note = document.querySelector('.sla-archive-review-note');
    if (note?._reviewMeta) renderArchiveReviewNotice(note._reviewMeta);
});

function formatImportTime(value) {
    const time = new Date(value), english = window.ToolsI18n?.getLanguage?.() === 'en-US';
    if (!Number.isFinite(time.getTime())) return '';
    const text = time.toLocaleString(english ? 'en-US' : 'zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000)), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
    const ago = minutes < 1 ? (english ? 'just now' : '刚刚')
        : days ? (english ? `${days} d ago` : `${days} 天前`)
            : hours ? (english ? `${hours} h ago` : `${hours} 小时前`) : (english ? `${minutes} min ago` : `${minutes} 分钟前`);
    return english ? `${text} (${ago})` : `${text}（${ago}）`;
}

let restoredNote = null, newerImport = null;
function paintImportNotes() {
    const english = window.ToolsI18n?.getLanguage?.() === 'en-US';
    const nav = document.getElementById('summary-nav-area');
    document.getElementById('sla-restored-note')?.remove();
    document.getElementById('sla-newer-import')?.remove();
    if (!nav) return;
    if (restoredNote) {
        const note = document.createElement('div');
        note.id = 'sla-restored-note';
        const source = restoredNote.source === 'uivf12' ? (english ? 'automatic capture' : '自动抓取') : (english ? 'manual import' : '手动导入');
        const files = restoredNote.files ? (english ? ` · ${restoredNote.files} files` : ` · ${restoredNote.files} 个文件`) : '';
        note.textContent = (english ? 'Restored automatically · imported ' : '已自动恢复 · 数据导入于 ') + formatImportTime(restoredNote.savedAt) + ` · ${source}${files}`;
        const title = nav.querySelector('.sla-section-tabs-title');
        if (title) title.after(note); else nav.prepend(note);
    }
    if (newerImport) {
        const note = document.createElement('div'), text = document.createElement('span'), button = document.createElement('button');
        note.id = 'sla-newer-import';
        note.setAttribute('role', 'status');
        const source = newerImport.importSource === 'uivf12' ? (english ? 'automatic capture' : '自动抓取') : (english ? 'manual import' : '手动导入');
        text.textContent = (english ? 'A newer import is available on the server (possibly from the desktop app or another browser): ' : '服务器上有更新的导入数据（可能来自桌面客户端或其他浏览器）：') + formatImportTime(newerImport.timestamp) + ` · ${source}`;
        button.type = 'button';
        button.textContent = english ? 'Load latest data' : '加载最新数据';
        button.onclick = async () => {
            button.disabled = true;
            try { await loadArchivedSnapshot(newerImport); restoredNote = null; newerImport = null; paintImportNotes(); }
            catch (error) { button.disabled = false; if (typeof showToast === 'function') showToast(error.message, 'error'); }
        };
        note.append(text, button);
        nav.append(note);
        nav.style.display = 'block';
    }
}

function renderRestoredNote(payload) {
    restoredNote = { savedAt: payload.savedAt, source: payload.meta?.source || payload.meta?.metricSnapshotContext?.source, files: payload.meta?.files?.length || 0 };
    paintImportNotes();
}

function clearImportNotes() {
    restoredNote = null; newerImport = null;
    paintImportNotes();
}

/** 工作区缓存只存在于当前浏览器：客户端或其他浏览器导入过更新的一批时给出提示，由用户决定是否加载 */
async function checkNewerServerImport(savedAt, sourceBatchId) {
    try {
        const items = await API.get('/api/sla/snapshots?view=summary');
        const latest = (Array.isArray(items) ? items : []).filter(item => item?.sourceBatchId && item.timestamp)
            .reduce((best, item) => (!best || Date.parse(item.timestamp) > Date.parse(best.timestamp) ? item : best), null);
        // 改指标规则会为同一批数据另存快照，按批次判断才不会误报
        if (!latest || latest.sourceBatchId === sourceBatchId || (savedAt && Date.parse(latest.timestamp) <= Date.parse(savedAt))) return;
        newerImport = latest;
        paintImportNotes();
    } catch (error) { logSLAUploadError('检查服务器上的最新导入', error); }
}
window.addEventListener?.('tools:languagechange', () => { if (restoredNote || newerImport) paintImportNotes(); renderImportSummary(); });

function archivedImportDescriptor(file, saved) {
    const known = ['rectification','risk','special','sr','vulnerability'];
    let mode = saved?.mode || (known.includes(saved?.key) ? saved.key : '');
    if (!mode) mode = getMonitoringModeFromName(file.name);
    const baseName = mode==='other' ? (saved?.baseName || file.name.match(/(.*?Latest)/i)?.[1] || file.name.replace(/\.[a-zA-Z0-9]+$/, '').replace(/\s*\(\d+\)$/, '')) : '';
    const titles = {rectification:'sla.section.title.rectBatch',risk:'sla.section.title.riskBatch',special:'sla.section.title.specialBatch',sr:'sla.section.title.sr',vulnerability:'sla.section.title.vulnBatch'};
    return {secId:saved?.key || (mode==='other'?'other_'+generateSchemaHash(baseName):mode),mode,title:saved?.title || (mode==='other'?SLAT('sla.section.title.other',{name:baseName}):SLAT(titles[mode])),themeColor:{rectification:'#1976d2',risk:'#7b1fa2',special:'#00796b',sr:'#d9480f',vulnerability:'#c2410c'}[mode]||'#555',baseName,originalSchemaHash:saved?.schemaHash||'',savedRules:saved?.rules||[],sourceFiles:[],data:[]};
}

/** 同时读取几个文件，结果保持原顺序；任何一个失败就整体失败，不动当前工作区 */
async function readArchivedFiles(files, onDone, parallel = 4) {
    const results = new Array(files.length);
    let next = 0, done = 0, failed = false;
    onDone(0);
    await Promise.all(Array.from({ length: Math.min(parallel, files.length) }, async () => {
        while (next < files.length && !failed) {
            const index = next++;
            try { results[index] = await window.SLASourceArchive.readArchivedWorksheets(files[index]); }
            catch (error) { failed = true; throw error; }
            if (!failed) onDone(++done);
        }
    }));
    return results;
}

async function loadArchivedSnapshot(snapshot, options = {}) {
    if (!options.fromCacheRestore) archiveReviewRequested = true;
    if (!options.fromCacheRestore && workspaceRestorePromise) await workspaceRestorePromise;
    // 点击后立刻出进度：读取服务器上的原始表格往往是最久的一步
    const progress = window.SLAImportProgress;
    return withImportProgress(['fetch', 'analyze', 'metrics'], () => window.SLASourceArchive.withLock(async () => {
        progress?.stage('fetch', 0, '', true);
        if (!Array.isArray(snapshot.sourceSections) && snapshot.id) {
            const archived = await API.get('/api/upload/source-snapshots/' + encodeURIComponent(snapshot.id)).catch(() => null);
            if (archived?.sourceBatchId) snapshot = {...snapshot,...archived};
        }
        const catalog = await API.get('/api/upload/source-catalog');
        const files = (catalog.files || []).filter(file => file.batch_id === snapshot.sourceBatchId);
        if (!snapshot.sourceBatchId || !files.length) throw new Error(SLAT('sla.history.noOriginals'));
        // Read everything first so a download/parse error leaves the current workspace intact.
        const primary=new Map(),supplementary=[];
        let worksheetCount=0;
        const downloaded = await readArchivedFiles(files, done => progress?.stage('fetch', done / files.length, `${done} / ${files.length}`));
        for (const [position, file] of files.entries()) {
            const sheets = downloaded[position];
            worksheetCount+=sheets.length;
            const saved=(snapshot.sourceSections||[]).find(section=>(section.sourceFiles||[]).includes(file.name));
            const included=saved || !(snapshot.files||[]).length || snapshot.files.includes(file.name);
            for (const [index,sheet] of sheets.entries()) {
                if (index===0 && included) {
                    const descriptor=archivedImportDescriptor(file,saved);
                    if (!primary.has(descriptor.secId)) primary.set(descriptor.secId,descriptor);
                    const section=primary.get(descriptor.secId);
                    section.sourceFiles.push(file.name);
                    for (const row of normalizeStructuredRows(file.name,sanitizeWorkspaceRows(sheet.rows))) section.data.push(row);
                } else supplementary.push({
                    secId:'other_archive_'+generateSchemaHash(file.id+'@@'+sheet.name),
                    mode:'other',title:file.name+' / '+sheet.name,data:sanitizeWorkspaceRows(sheet.rows),themeColor:'#1565c0',
                    baseName:file.name+' / '+sheet.name,sourceFiles:[file.name],archiveSupplementary:true
                });
            }
        }
        const sections=sortArchiveReviewSections([...primary.values(),...supplementary]);
        if (!sections.length) throw new Error(SLAT('sla.history.noWorksheets'));
        const main = document.getElementById('main-wrapper');
        const nav = document.getElementById('summary-nav-area');
        main.innerHTML = '';
        resetRuntimeWorkspace();
        await initWorkspaceSections(sections, section => ({ reviewOnly: true, originalSchemaHash:section.originalSchemaHash, savedRules:section.savedRules, archiveSupplementary:section.archiveSupplementary }));
        if (snapshot.selectedTargetMonth) window.SLATargetMonth?.set?.(snapshot.selectedTargetMonth);
        if (typeof evaluateAllMetrics==='function') evaluateAllMetrics();
        const savedAt = new Date(snapshot.timestamp).toLocaleString(window.ToolsI18n?.getLanguage?.() === 'en-US' ? 'en-US' : 'zh-CN', { hour12: false });
        const title = SLAT('sla.history.reviewTitle', { time: savedAt });
        nav.innerHTML = buildSectionTabs(sections, title);
        nav.style.display = 'block';
        const reviewMeta = { type:'archive-review', archiveNamesVersion:1, reviewMonitoringVersion:1, selectedTargetMonth:snapshot.selectedTargetMonth, summaryTitle:title, files:files.map(file=>file.name), sourceSnapshotId:snapshot.id, sourceTimestamp:snapshot.timestamp, originalFileCount:files.length, worksheetCount };
        renderArchiveReviewNotice(reviewMeta);
        const archiveStatus = document.getElementById('sourceArchiveStatus');
        if (archiveStatus) {
            archiveStatus.textContent = SLAT('sla.history.originalsLoaded');
            if (typeof window.updateUploadStatusVisibility === 'function') window.updateUploadStatusVisibility();
        }
        activateInitialSection(sections);
        setGlobalRuleBoxCollapsed(true);
        reviewMeta.metricSnapshotContext={files:files.map(file=>file.name),source:'archive-review',sourceBatchId:snapshot.sourceBatchId,month:snapshot.selectedTargetMonth};
        window.SLAMetricSnapshotSync?.bind(reviewMeta.metricSnapshotContext);
        reviewMeta.metricSnapshotContext.fingerprint=window.SLAMetricSnapshotSync?.fingerprint();
        await persistWorkspaceCache(sections, reviewMeta);
        return { files:files.length, sheets:worksheetCount };
    }), ['正在加载服务器上的导入数据', 'Loading imported data from the server']);
}

window.SLAUpload = { refreshImportSummary, captureAndUploadSnapshot, handleBatchUpload, handleSpecificUpload, processBatchFiles, loadArchivedSnapshot, importUivAutoSession, readFiles, generateSchemaHash, restoreCachedWorkspace, clearWorkspaceCache, dismissWorkspaceCacheNotice, activateSectionTab, isRuntimeField, sanitizeWorkspaceRow, sanitizeWorkspaceRows, RECT_PRIORITY_COLS, RISK_PRIORITY_COLS, SPECIAL_PRIORITY_COLS, SR_PRIORITY_COLS, VULN_PRIORITY_COLS };
