// 需求管理页顶部：AI 回答满意度（👍 / 👎 与差评原因）多维度聚合统计入口及详情工作台
(function () {
    'use strict';

    const REASON_LABELS = {
        off_topic: ['答非所问', 'Off-topic'],
        inaccurate: ['数据/事实不准', 'Inaccurate data'],
        tool_failed: ['执行/工具失败', 'Tool / run failed'],
        incomplete: ['回答不完整', 'Incomplete'],
        slow_format: ['太慢/格式混乱', 'Slow / messy'],
        unspecified: ['未填写原因', 'No reason selected']
    };

    const isEn = () => {
        try {
            if (window.ToolsI18n?.getLanguage?.() === 'en-US') return true;
            return (localStorage.getItem('tools_lang') || '').startsWith('en');
        } catch {
            return false;
        }
    };
    const L = (zh, en) => (isEn() ? en : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    function reasonText(code) {
        const key = String(code || '').trim() || 'unspecified';
        const pair = REASON_LABELS[key];
        if (pair) return isEn() ? pair[1] : pair[0];
        return key;
    }

    function rateClass(rate) {
        if (rate === null || rate === undefined) return 'is-neutral';
        if (rate >= 80) return 'is-good';
        if (rate >= 60) return 'is-warn';
        return 'is-bad';
    }

    function fmtRate(rate) {
        return rate === null || rate === undefined ? '—' : `${rate}%`;
    }

    function fmtTime(raw) {
        if (!raw) return '—';
        const s = String(raw).trim();
        const ms = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? Date.parse(s.replace(' ', 'T') + 'Z') : Date.parse(s);
        if (!Number.isFinite(ms)) return s;
        return new Date(ms).toLocaleString(isEn() ? 'en-US' : 'zh-CN', {
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        });
    }

    const state = {
        days: 30,
        scope: 'all',
        rating: 'all',
        reason: '',
        model: '',
        query: '',
        loading: false,
        error: '',
        data: null,
        summaryData: null,
        open: false,
        expandedSamples: new Set()
    };
    let searchTimer = 0;

    async function fetchAnalytics({ forEntry = false } = {}) {
        const params = new URLSearchParams();
        params.set('days', String(forEntry ? 30 : state.days));
        if (!forEntry) {
            if (state.scope === 'mine') params.set('scope', 'mine');
            if (state.rating !== 'all') params.set('rating', state.rating);
            if (state.reason) params.set('reason', state.reason);
            if (state.model) params.set('model', state.model);
            if (state.query) params.set('query', state.query);
            params.set('limit', '60');
        } else {
            params.set('limit', '10');
        }
        const url = `/api/ai/feedback/analytics?${params.toString()}`;
        if (window.API?.get) return window.API.get(url);
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token') || '';
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const res = await fetch(url, { credentials: 'same-origin', headers });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        return json;
    }

    function renderEntry() {
        const host = document.getElementById('reqFbEntry');
        if (!host) return;
        const d = state.summaryData || state.data;
        if (!d) {
            if (state.error) {
                host.innerHTML = '';
                return;
            }
            host.innerHTML = `
                <div class="req-fb-entry-card is-loading">
                    <div class="req-fb-entry-head">
                        <span class="req-fb-entry-ico" aria-hidden="true">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-6"/></svg>
                        </span>
                        <div class="req-fb-entry-title">
                            <strong>${esc(L('AI 回答满意度 · 多维聚合统计', 'AI Answer Satisfaction · Analytics'))}</strong>
                            <small>${esc(L('正在读取近 30 天回答赞/踩与差评原因统计…', 'Loading 30-day rating & dislike analytics…'))}</small>
                        </div>
                    </div>
                </div>`;
            return;
        }
        const s = d.summary || {};
        const topReason = (d.byReason || []).find(r => r.reason !== 'unspecified') || (d.byReason || [])[0];
        const scopeLabel = s.scope === 'mine' ? L('本人统计', 'My ratings') : L('全员聚合', 'All users');
        const rateCls = rateClass(s.positiveRate);
        host.innerHTML = `
            <div class="req-fb-entry-card" role="button" tabindex="0" data-req-fb-open aria-label="${esc(L('打开 AI 回答满意度多维聚合统计', 'Open AI answer satisfaction analytics'))}">
                <div class="req-fb-entry-head">
                    <span class="req-fb-entry-ico" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-6"/></svg>
                    </span>
                    <div class="req-fb-entry-title">
                        <div class="req-fb-entry-title-row">
                            <strong>${esc(L('AI 回答满意度统计', 'AI Answer Satisfaction'))}</strong>
                            <span class="req-fb-scope-tag">${esc(scopeLabel)}</span>
                        </div>
                        <small>${esc(L('近 30 天回答赞/踩趋势、模型/场景对比、差评原因与样本转需求', '30-day trend, model & scene breakdown, dislike reasons & samples'))}</small>
                    </div>
                </div>
                <div class="req-fb-entry-kpis">
                    <div class="req-fb-mini-kpi">
                        <small>${esc(L('总评价', 'Ratings'))}</small>
                        <strong>${Number(s.total || 0)}</strong>
                    </div>
                    <div class="req-fb-mini-kpi">
                        <small>${esc(L('好评率', 'Approval'))}</small>
                        <strong class="req-fb-rate ${rateCls}">${esc(fmtRate(s.positiveRate))}</strong>
                    </div>
                    <div class="req-fb-mini-kpi">
                        <small>${esc(L('赞 / 踩', 'Up / Down'))}</small>
                        <strong><span class="req-fb-up">👍 ${Number(s.up || 0)}</span><span class="req-fb-sep">/</span><span class="req-fb-down">👎 ${Number(s.down || 0)}</span></strong>
                    </div>
                    <div class="req-fb-mini-kpi is-reason">
                        <small>${esc(L('主要差评原因', 'Top issue'))}</small>
                        <strong title="${esc(topReason ? `${reasonText(topReason.reason)} (${topReason.count})` : L('暂无差评', 'None'))}">${esc(topReason ? `${reasonText(topReason.reason)} · ${topReason.count}` : L('暂无差评', 'None'))}</strong>
                    </div>
                </div>
                <button type="button" class="btn req-fb-entry-cta" data-req-fb-open>
                    <span>${esc(L('多维统计详情', 'Open Analytics'))}</span>
                    <span aria-hidden="true">↗</span>
                </button>
            </div>`;
    }

    function renderTrendChart(trend) {
        if (!Array.isArray(trend) || !trend.length) {
            return `<div class="req-fb-empty">${esc(L('当前时间范围内暂无评价记录', 'No ratings in selected period'))}</div>`;
        }
        const maxTotal = Math.max(1, ...trend.map(t => Number(t.total || 0)));
        const hasAny = trend.some(t => Number(t.total || 0) > 0);
        if (!hasAny) {
            return `<div class="req-fb-empty">${esc(L('当前时间范围内暂无评价记录', 'No ratings in selected period'))}</div>`;
        }
        const cols = trend.map(item => {
            const total = Number(item.total || 0);
            const up = Number(item.up || 0);
            const down = Number(item.down || 0);
            const upPct = total ? Math.round((up / maxTotal) * 100) : 0;
            const downPct = total ? Math.round((down / maxTotal) * 100) : 0;
            const tip = `${item.date} · ${L('总计', 'Total')} ${total} (👍 ${up} / 👎 ${down}${item.positiveRate !== null ? ` · ${L('好评率', 'Rate')} ${item.positiveRate}%` : ''})`;
            return `
                <div class="req-fb-bar-col" title="${esc(tip)}" data-fb-tip="${esc(tip)}">
                    <div class="req-fb-bar-track">
                        ${down ? `<span class="req-fb-bar-seg is-down" style="height:${Math.max(4, downPct)}%"></span>` : ''}
                        ${up ? `<span class="req-fb-bar-seg is-up" style="height:${Math.max(4, upPct)}%"></span>` : ''}
                    </div>
                </div>`;
        }).join('');
        const firstDate = trend[0]?.date?.slice(5) || '';
        const midDate = trend[Math.floor(trend.length / 2)]?.date?.slice(5) || '';
        const lastDate = trend[trend.length - 1]?.date?.slice(5) || '';
        return `
            <div class="req-fb-chart-wrap">
                <div class="req-fb-chart-bars">${cols}</div>
                <div class="req-fb-chart-axis">
                    <span>${esc(firstDate)}</span>
                    <span>${esc(midDate)}</span>
                    <span>${esc(lastDate)}</span>
                </div>
                <div class="req-fb-chart-legend">
                    <span><i class="is-up"></i>${esc(L('👍 好评', '👍 Good'))}</span>
                    <span><i class="is-down"></i>${esc(L('👎 差评', '👎 Bad'))}</span>
                    <span class="req-fb-chart-hover" id="reqFbChartHover">${esc(L('悬停柱条查看单日明细', 'Hover bar for daily details'))}</span>
                </div>
            </div>`;
    }

    function renderReasonList(byReason) {
        if (!Array.isArray(byReason) || !byReason.length) {
            return `<div class="req-fb-empty">${esc(L('暂无差评记录 🎉', 'No negative ratings yet'))}</div>`;
        }
        const maxCount = Math.max(1, ...byReason.map(r => Number(r.count || 0)));
        return `<div class="req-fb-rank-list">
            ${byReason.map(item => {
                const active = state.reason === item.reason ? ' is-selected' : '';
                const pct = Math.max(6, Math.round((item.count / maxCount) * 100));
                return `
                    <button type="button" class="req-fb-rank-item is-clickable${active}" data-fb-filter-reason="${esc(item.reason)}">
                        <div class="req-fb-rank-row">
                            <span class="req-fb-rank-name">${esc(reasonText(item.reason))}</span>
                            <span class="req-fb-rank-meta"><b>${item.count}</b> <small>${item.share}%</small></span>
                        </div>
                        <div class="req-fb-rank-bar"><i class="is-down" style="width:${pct}%"></i></div>
                    </button>`;
            }).join('')}
        </div>`;
    }

    function renderDimList(items, { labelKey, clickAttr = '', selectedVal = '', emptyText }) {
        if (!Array.isArray(items) || !items.length) {
            return `<div class="req-fb-empty">${esc(emptyText)}</div>`;
        }
        return `<div class="req-fb-rank-list">
            ${items.slice(0, 10).map(item => {
                const label = String(item[labelKey] || '');
                const upPct = item.total ? Math.round((item.up / item.total) * 100) : 0;
                const downPct = item.total ? 100 - upPct : 0;
                const active = clickAttr && selectedVal === label ? ' is-selected' : '';
                const tag = clickAttr ? 'button' : 'div';
                const extraAttr = clickAttr ? ` type="button" ${clickAttr}="${esc(label)}"` : '';
                return `
                    <${tag} class="req-fb-rank-item${clickAttr ? ' is-clickable' : ''}${active}"${extraAttr}>
                        <div class="req-fb-rank-row">
                            <span class="req-fb-rank-name" title="${esc(label)}">${esc(label)}</span>
                            <span class="req-fb-rank-meta">
                                <span class="req-fb-rate ${rateClass(item.positiveRate)}">${esc(fmtRate(item.positiveRate))}</span>
                                <small>👍${item.up} / 👎${item.down}</small>
                            </span>
                        </div>
                        <div class="req-fb-split-bar">
                            ${upPct ? `<i class="is-up" style="width:${upPct}%"></i>` : ''}
                            ${downPct ? `<i class="is-down" style="width:${downPct}%"></i>` : ''}
                        </div>
                    </${tag}>`;
            }).join('')}
        </div>`;
    }

    function renderSamples(samples, totalMatched) {
        if (!Array.isArray(samples) || !samples.length) {
            return `<div class="req-fb-empty">${esc(L('当前筛选条件下暂无评价样本', 'No feedback samples match current filters'))}</div>`;
        }
        return `
            <div class="req-fb-samples-head">
                <span>${esc(L(`展示 ${samples.length} / 共 ${totalMatched} 条匹配样本`, `Showing ${samples.length} of ${totalMatched} matching samples`))}</span>
            </div>
            <div class="req-fb-sample-list">
                ${samples.map((s, idx) => {
                    const expanded = state.expandedSamples.has(s.id);
                    const hasMore = (s.questionFull && s.questionFull.length > s.question.length) || (s.answerFull && s.answerFull.length > s.answer.length);
                    const qText = expanded ? s.questionFull : s.question;
                    const aText = expanded ? s.answerFull : s.answer;
                    const isDown = s.rating === 'down';
                    return `
                        <article class="req-fb-sample ${isDown ? 'is-down' : 'is-up'}">
                            <div class="req-fb-sample-top">
                                <span class="req-fb-badge ${isDown ? 'is-down' : 'is-up'}">${isDown ? esc(L('👎 差评', '👎 Bad')) : esc(L('👍 好评', '👍 Good'))}</span>
                                ${isDown && s.reason ? `<span class="req-fb-badge is-reason">${esc(reasonText(s.reason))}</span>` : ''}
                                <span class="req-fb-meta-chip" title="${esc(L('模型', 'Model'))}">${esc(s.modelName)}</span>
                                <span class="req-fb-meta-chip" title="${esc(L('场景', 'Scene'))}">${esc(s.scene)}</span>
                                <span class="req-fb-meta-user">${esc(s.user)}</span>
                                <span class="req-fb-meta-time">${esc(fmtTime(s.feedbackAt || s.createdAt))}</span>
                                <button type="button" class="req-fb-convert-btn" data-fb-convert="${idx}">${esc(L('转为需求跟进', 'Create Request'))}</button>
                            </div>
                            <div class="req-fb-qa">
                                <div class="req-fb-qa-row"><em>${esc(L('问', 'Q'))}</em><p>${esc(qText || L('（无提问正文）', '(No prompt text)'))}</p></div>
                                <div class="req-fb-qa-row"><em>${esc(L('答', 'A'))}</em><p>${esc(aText || L('（无回复正文）', '(No answer text)'))}</p></div>
                            </div>
                            ${hasMore ? `<button type="button" class="req-fb-expand-btn" data-fb-expand="${esc(s.id)}">${esc(expanded ? L('收起全文', 'Show less') : L('展开完整问答', 'Show full Q&A'))}</button>` : ''}
                        </article>`;
                }).join('')}
            </div>`;
    }

    function renderModalBody() {
        const body = document.getElementById('reqFbModalBody');
        const headMeta = document.getElementById('reqFbModalScope');
        const controls = document.getElementById('reqFbModalControls');
        if (!body) return;

        if (state.loading && !state.data) {
            body.innerHTML = `<div class="req-fb-loading">${esc(L('正在加载多维聚合数据…', 'Loading analytics…'))}</div>`;
            return;
        }
        if (state.error) {
            body.innerHTML = `<div class="req-fb-empty">${esc(L('加载统计失败：', 'Failed to load analytics: '))}${esc(state.error)}</div>`;
            return;
        }
        const d = state.data;
        if (!d) return;
        const s = d.summary || {};

        if (headMeta) {
            headMeta.textContent = s.scope === 'mine' ? L('本人统计', 'My ratings') : L('全员聚合', 'All users');
        }
        if (controls) {
            const periods = [
                { days: 7, label: L('近 7 天', '7d') },
                { days: 30, label: L('近 30 天', '30d') },
                { days: 90, label: L('近 90 天', '90d') },
                { days: 0, label: L('全部', 'All') }
            ];
            const scopeSwitcher = d.canViewAll ? `
                <div class="req-fb-seg" role="group" aria-label="${esc(L('数据范围', 'Scope'))}">
                    <button type="button" class="${state.scope === 'all' ? 'is-active' : ''}" data-fb-scope="all">${esc(L('全员', 'All'))}</button>
                    <button type="button" class="${state.scope === 'mine' ? 'is-active' : ''}" data-fb-scope="mine">${esc(L('仅本人', 'Mine'))}</button>
                </div>` : '';
            controls.innerHTML = `
                ${scopeSwitcher}
                <div class="req-fb-seg" role="group" aria-label="${esc(L('统计周期', 'Time range'))}">
                    ${periods.map(p => `<button type="button" class="${state.days === p.days ? 'is-active' : ''}" data-fb-days="${p.days}">${esc(p.label)}</button>`).join('')}
                </div>
                <button type="button" class="req-fb-icon-btn" data-fb-refresh title="${esc(L('刷新数据', 'Refresh'))}" aria-label="${esc(L('刷新数据', 'Refresh'))}">↻</button>`;
        }

        const total = Number(s.total || 0);
        const up = Number(s.up || 0);
        const down = Number(s.down || 0);
        const upShare = total ? Math.round((up / total) * 1000) / 10 : 0;
        const downShare = total ? Math.round((down / total) * 1000) / 10 : 0;
        const reasonCover = down ? Math.round((Number(s.withReasonDown || 0) / down) * 1000) / 10 : 0;
        let deltaText = '';
        if (s.recent7dPositiveRate !== null && s.prev7dPositiveRate !== null) {
            const diff = Math.round((s.recent7dPositiveRate - s.prev7dPositiveRate) * 10) / 10;
            deltaText = diff === 0
                ? L('近 7 天持平', 'Flat vs prior 7d')
                : `${L('近 7 天', '7d')} ${diff > 0 ? '↑' : '↓'}${Math.abs(diff)}%`;
        } else if (s.recent7dTotal > 0) {
            deltaText = `${L('近 7 天好评率', '7d approval')} ${fmtRate(s.recent7dPositiveRate)}`;
        } else {
            deltaText = L('暂无近 7 天评价', 'No ratings in 7d');
        }

        const hasActiveFilter = state.rating !== 'all' || Boolean(state.reason) || Boolean(state.model) || Boolean(state.query);
        const modelOptions = (d.filters?.models || []).map(m => `<option value="${esc(m)}"${state.model === m ? ' selected' : ''}>${esc(m)}</option>`).join('');
        const reasonOptions = ['off_topic', 'inaccurate', 'tool_failed', 'incomplete', 'slow_format', 'unspecified']
            .map(code => `<option value="${esc(code)}"${state.reason === code ? ' selected' : ''}>${esc(reasonText(code))}</option>`).join('');

        body.innerHTML = `
            <div class="req-fb-kpi-grid">
                <div class="req-fb-kpi">
                    <small>${esc(L('总评价数', 'Total ratings'))}</small>
                    <strong>${total}</strong>
                    <span>${esc(L(`覆盖 ${s.uniqueSessions || 0} 个对话`, `${s.uniqueSessions || 0} sessions`))}</span>
                </div>
                <div class="req-fb-kpi">
                    <small>${esc(L('综合好评率', 'Approval rate'))}</small>
                    <strong class="req-fb-rate ${rateClass(s.positiveRate)}">${esc(fmtRate(s.positiveRate))}</strong>
                    <span>${esc(deltaText)}</span>
                </div>
                <div class="req-fb-kpi">
                    <small>${esc(L('👍 好评', '👍 Helpful'))}</small>
                    <strong class="req-fb-up">${up}</strong>
                    <span>${esc(L(`占比 ${upShare}%`, `${upShare}% share`))}</span>
                </div>
                <div class="req-fb-kpi">
                    <small>${esc(L('👎 差评', '👎 Unhelpful'))}</small>
                    <strong class="req-fb-down">${down}</strong>
                    <span>${esc(L(`占比 ${downShare}%`, `${downShare}% share`))}</span>
                </div>
                <div class="req-fb-kpi">
                    <small>${esc(L('差评已归因', 'With reason'))}</small>
                    <strong>${Number(s.withReasonDown || 0)}<small> / ${down}</small></strong>
                    <span>${esc(L(`归因率 ${reasonCover}%`, `${reasonCover}% tagged`))}</span>
                </div>
                <div class="req-fb-kpi">
                    <small>${esc(L('参与人数', 'Active users'))}</small>
                    <strong>${Number(s.uniqueUsers || 0)}</strong>
                    <span>${esc(L(`${(d.byModel || []).length} 模型 · ${(d.byScene || []).length} 场景`, `${(d.byModel || []).length} models · ${(d.byScene || []).length} scenes`))}</span>
                </div>
            </div>

            <div class="req-fb-grid-2">
                <section class="req-fb-panel">
                    <div class="req-fb-panel-head">
                        <h3>${esc(L('每日趋势（赞 / 踩）', 'Daily trend (Up / Down)'))}</h3>
                        <small>${esc(state.days ? L(`近 ${state.days} 天`, `Last ${state.days} days`) : L('全部历史（最近 30 个有评价日）', 'Latest 30 active days'))}</small>
                    </div>
                    ${renderTrendChart(d.trend)}
                </section>
                <section class="req-fb-panel">
                    <div class="req-fb-panel-head">
                        <h3>${esc(L('差评原因归因', 'Dislike reasons'))}</h3>
                        <small>${esc(L('点击条项筛选下方样本', 'Click bar to filter samples'))}</small>
                    </div>
                    ${renderReasonList(d.byReason)}
                </section>
            </div>

            <div class="req-fb-grid-3">
                <section class="req-fb-panel">
                    <div class="req-fb-panel-head">
                        <h3>${esc(L('按模型表现', 'By model'))}</h3>
                        <small>${esc(L('点击可筛选', 'Click to filter'))}</small>
                    </div>
                    ${renderDimList(d.byModel, { labelKey: 'model', clickAttr: 'data-fb-filter-model', selectedVal: state.model, emptyText: L('暂无模型数据', 'No model data') })}
                </section>
                <section class="req-fb-panel">
                    <div class="req-fb-panel-head">
                        <h3>${esc(L('按场景入口', 'By entry scene'))}</h3>
                        <small>${esc(L('页面 / 工作台', 'Page / workbench'))}</small>
                    </div>
                    ${renderDimList(d.byScene, { labelKey: 'scene', emptyText: L('暂无场景数据', 'No scene data') })}
                </section>
                <section class="req-fb-panel">
                    <div class="req-fb-panel-head">
                        <h3>${esc(L('按用户分布', 'By user'))}</h3>
                        <small>${esc(L('活跃评价 Top 10', 'Top 10 raters'))}</small>
                    </div>
                    ${renderDimList(d.byUser, { labelKey: 'user', emptyText: L('暂无用户数据', 'No user data') })}
                </section>
            </div>

            <section class="req-fb-panel req-fb-samples-panel">
                <div class="req-fb-panel-head req-fb-samples-bar">
                    <h3>${esc(L('评价样本明细', 'Feedback samples'))}</h3>
                    <div class="req-fb-filters">
                        <div class="req-fb-seg" role="group" aria-label="${esc(L('评价类型', 'Rating filter'))}">
                            <button type="button" class="${state.rating === 'all' ? 'is-active' : ''}" data-fb-rating="all">${esc(L('全部', 'All'))}</button>
                            <button type="button" class="${state.rating === 'down' ? 'is-active' : ''}" data-fb-rating="down">${esc(L('仅差评', 'Bad'))}</button>
                            <button type="button" class="${state.rating === 'up' ? 'is-active' : ''}" data-fb-rating="up">${esc(L('仅好评', 'Good'))}</button>
                        </div>
                        <select class="form-control req-fb-select" id="reqFbReasonSelect" aria-label="${esc(L('按差评原因筛选', 'Filter by reason'))}">
                            <option value="">${esc(L('全部原因', 'All reasons'))}</option>
                            ${reasonOptions}
                        </select>
                        <select class="form-control req-fb-select" id="reqFbModelSelect" aria-label="${esc(L('按模型筛选', 'Filter by model'))}">
                            <option value="">${esc(L('全部模型', 'All models'))}</option>
                            ${modelOptions}
                        </select>
                        <input type="search" class="form-control req-fb-search" id="reqFbSearchInput" value="${esc(state.query)}" placeholder="${esc(L('搜索提问/回答/用户…', 'Search Q&A / user…'))}">
                        ${hasActiveFilter ? `<button type="button" class="req-fb-reset-btn" data-fb-reset>${esc(L('重置', 'Reset'))}</button>` : ''}
                    </div>
                </div>
                ${renderSamples(d.samples, d.sampleTotal || 0)}
            </section>`;
    }

    async function loadSummary() {
        renderEntry();
        try {
            const data = await fetchAnalytics({ forEntry: true });
            state.summaryData = data;
            state.error = '';
        } catch (err) {
            state.error = err?.message || String(err);
        }
        renderEntry();
    }

    async function loadDetail() {
        state.loading = true;
        state.error = '';
        renderModalBody();
        try {
            const data = await fetchAnalytics({ forEntry: false });
            state.data = data;
            if (state.days === 30 && state.scope === 'all' && state.rating === 'all' && !state.reason && !state.model && !state.query) {
                state.summaryData = data;
                renderEntry();
            }
        } catch (err) {
            state.error = err?.message || String(err);
        } finally {
            state.loading = false;
            renderModalBody();
        }
    }

    function openModal() {
        const modal = document.getElementById('reqFbModal');
        if (!modal) return;
        state.open = true;
        modal.hidden = false;
        modal.style.display = 'flex';
        loadDetail();
    }

    function closeModal() {
        const modal = document.getElementById('reqFbModal');
        if (!modal) return;
        state.open = false;
        modal.style.display = 'none';
        modal.hidden = true;
    }

    function convertSampleToRequirement(index) {
        const sample = state.data?.samples?.[index];
        if (!sample || !window.ReqApp?.openCreateModal) return;
        closeModal();
        window.ReqApp.openCreateModal();
        const reasonPart = sample.reason ? reasonText(sample.reason) : (sample.rating === 'down' ? L('回答不满意', 'Unhelpful answer') : L('回答优化建议', 'Answer feedback'));
        const qSnippet = (sample.question || sample.sessionTitle || '').replace(/\s+/g, ' ').slice(0, 36);
        const titleInput = document.getElementById('reqTitleInput');
        const categorySelect = document.getElementById('reqCategorySelect');
        const descInput = document.getElementById('reqDescInput');
        if (titleInput) {
            titleInput.value = `[AI 回答优化] ${reasonPart}${qSnippet ? `：${qSnippet}` : ''}`;
        }
        if (categorySelect) {
            const preferred = [...categorySelect.options].find(o => o.value === '工具中台首页' || o.value === '全局通用');
            if (preferred) categorySelect.value = preferred.value;
        }
        if (descInput) {
            const lines = [
                L('—— 来自 AI 回答满意度统计的差评样本转单', '— Converted from AI Answer Satisfaction Analytics'),
                `${L('评价类型', 'Rating')}：${sample.rating === 'down' ? L('👎 差评', '👎 Bad') : L('👍 好评', '👍 Good')}${sample.reason ? `（${reasonText(sample.reason)}）` : ''}`,
                `${L('使用模型', 'Model')}：${sample.modelName}`,
                `${L('入口场景', 'Scene')}：${sample.scene} (${sample.pagePath})`,
                `${L('会话 / 用户', 'Session / User')}：${sample.sessionId} / ${sample.user}`,
                `${L('评价时间', 'Time')}：${fmtTime(sample.feedbackAt || sample.createdAt)}`,
                '',
                `${L('用户提问', 'User prompt')}：`,
                sample.questionFull || sample.question || '',
                '',
                `${L('AI 回复摘要', 'AI reply excerpt')}：`,
                (sample.answerFull || sample.answer || '').slice(0, 800)
            ];
            descInput.value = lines.join('\n');
            window.ReqApp.updateDescriptionCount?.();
        }
    }

    function bindEvents() {
        const entry = document.getElementById('reqFbEntry');
        entry?.addEventListener('click', event => {
            if (event.target.closest('[data-req-fb-open]')) openModal();
        });
        entry?.addEventListener('keydown', event => {
            if ((event.key === 'Enter' || event.key === ' ') && event.target.closest('[data-req-fb-open]')) {
                event.preventDefault();
                openModal();
            }
        });

        const modal = document.getElementById('reqFbModal');
        modal?.addEventListener('click', event => {
            if (event.target === modal || event.target.closest('[data-fb-close]')) {
                closeModal();
                return;
            }
            const daysBtn = event.target.closest('[data-fb-days]');
            if (daysBtn) {
                state.days = Number(daysBtn.dataset.fbDays);
                loadDetail();
                return;
            }
            const scopeBtn = event.target.closest('[data-fb-scope]');
            if (scopeBtn) {
                state.scope = scopeBtn.dataset.fbScope === 'mine' ? 'mine' : 'all';
                loadDetail();
                return;
            }
            if (event.target.closest('[data-fb-refresh]')) {
                loadDetail();
                return;
            }
            const ratingBtn = event.target.closest('[data-fb-rating]');
            if (ratingBtn) {
                state.rating = ratingBtn.dataset.fbRating || 'all';
                if (state.rating === 'up') state.reason = '';
                loadDetail();
                return;
            }
            const reasonBar = event.target.closest('[data-fb-filter-reason]');
            if (reasonBar) {
                const next = reasonBar.dataset.fbFilterReason || '';
                state.reason = state.reason === next ? '' : next;
                if (state.reason) state.rating = 'down';
                loadDetail();
                return;
            }
            const modelBar = event.target.closest('[data-fb-filter-model]');
            if (modelBar) {
                const next = modelBar.dataset.fbFilterModel || '';
                state.model = state.model === next ? '' : next;
                loadDetail();
                return;
            }
            if (event.target.closest('[data-fb-reset]')) {
                state.rating = 'all';
                state.reason = '';
                state.model = '';
                state.query = '';
                loadDetail();
                return;
            }
            const expandBtn = event.target.closest('[data-fb-expand]');
            if (expandBtn) {
                const id = expandBtn.dataset.fbExpand;
                if (state.expandedSamples.has(id)) state.expandedSamples.delete(id);
                else state.expandedSamples.add(id);
                renderModalBody();
                return;
            }
            const convertBtn = event.target.closest('[data-fb-convert]');
            if (convertBtn) {
                convertSampleToRequirement(Number(convertBtn.dataset.fbConvert));
            }
        });

        modal?.addEventListener('mouseover', event => {
            const col = event.target.closest('[data-fb-tip]');
            const hoverEl = document.getElementById('reqFbChartHover');
            if (col && hoverEl) hoverEl.textContent = col.dataset.fbTip;
        });

        modal?.addEventListener('change', event => {
            if (event.target.id === 'reqFbReasonSelect') {
                state.reason = event.target.value || '';
                if (state.reason) state.rating = 'down';
                loadDetail();
            } else if (event.target.id === 'reqFbModelSelect') {
                state.model = event.target.value || '';
                loadDetail();
            }
        });

        modal?.addEventListener('input', event => {
            if (event.target.id === 'reqFbSearchInput') {
                state.query = event.target.value.trim();
                clearTimeout(searchTimer);
                searchTimer = setTimeout(() => loadDetail(), 260);
            }
        });

        window.addEventListener('keydown', event => {
            if (event.key === 'Escape' && state.open) {
                event.preventDefault();
                closeModal();
            }
        });

        window.addEventListener('tools:languagechange', () => {
            const titleEl = document.getElementById('reqFbModalTitle');
            if (titleEl) titleEl.textContent = L('AI 回答满意度 · 多维聚合统计', 'AI Answer Satisfaction · Multi-Dimensional Analytics');
            renderEntry();
            if (state.open) renderModalBody();
        });
    }

    function init() {
        const titleEl = document.getElementById('reqFbModalTitle');
        if (titleEl) titleEl.textContent = L('AI 回答满意度 · 多维聚合统计', 'AI Answer Satisfaction · Multi-Dimensional Analytics');
        bindEvents();
        loadSummary();
    }

    window.ReqFeedbackAnalytics = { init, open: openModal, close: closeModal, reload: loadDetail, reasonText };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
