/**
 * sla/other-rules.js - 整改、专项、SR、漏洞规则的配置、持久化与执行引擎（编辑界面见 rule-center.js）
 */
(function () {
    'use strict';

    const DAY_MS = 86400000;
    const HOUR_MS = 3600000;
    const SUPPORTED_MODES = ['rectification', 'special', 'sr', 'vulnerability'];
    const MODE_META = {
        rectification: { name: '整改详单', tone: '#1976d2' },
        special: { name: 'CPT专项风险', tone: '#00796b' },
        sr: { name: 'SR详单', tone: '#d9480f' },
        vulnerability: { name: '漏洞预警详单', tone: '#c2410c' }
    };

    const STANDARD_DEFAULTS = {
        rectification: {
            version: 1,
            statusFields: ['task_status'],
            rules: [
                standardRule('rect-checking', 'Checking', ['Checking'], ['task_create_time'], 'field_plus_days', 30, 'Checking', 29, '#f9a825'),
                standardRule('rect-implementation', 'Rectification Implementation', ['Rectification Implementation'], ['rectify_plan_end_time'], 'date_field', 0, '整改', 81, '#f9a825')
            ]
        },
        special: {
            version: 1,
            statusFields: ['状态-Status', 'task_status_en', 'task_status', 'task_status_cn'],
            rules: [
                standardRule('special-confirm', '待确认', ['待确认', '草稿', 'Draft', 'To Be Confirmed', 'Confirm', 'Confirming'], ['创建日期-Create Date', 'create_time'], 'field_plus_days', 30, '确认', 29, '#00897b'),
                standardRule('special-processing', '处理中', ['处理中', '评审中', 'Processing', 'Reviewing'], ['要求完成日期-Required Completion Date', 'required_completion_time', 'plan_complete_date'], 'date_field', 0, '处理', 29, '#00897b')
            ]
        },
        vulnerability: {
            version: 1,
            statusFields: ['task_status'],
            rules: [
                standardRule('vuln-active', '漏洞处理中', ['Checking', 'Communication Dept', 'Communication Customer'], ['create_time', 'task_create_time'], 'field_plus_days', 30, '漏洞', 29, '#ff9800')
            ]
        }
    };

    const SR_DEFAULT = {
        version: 1,
        fields: {
            status: ['sr_status_name'], severity: ['hw_sev_name', 'urgency'], overdue: ['overdue'],
            openDate: ['open_date'], expectedClose: ['exp_close_date'], suspendedClose: ['sus_exp_close_date', '期望关闭时间-挂起'], actualClose: ['act_close_date']
        },
        values: {
            pending: ['pending', 'suspend', 'suspended', 'hold', '挂起'],
            closed: ['closed', 'resolved', 'canceled', 'cancelled'],
            critical: ['critical', 'schedule action', 'immediate action'],
            overdue: ['y', 'yes', 'true', '1']
        },
        thresholds: {
            criticalDangerConsume: 85, criticalDangerHours: 12,
            criticalWarningConsume: 70, criticalWarningHours: 48,
            normalDangerConsume: 95, normalWarningConsume: 80
        },
        alerts: {
            overdue: alertStyle('SR超期', 'danger', '#d32f2f'),
            criticalDanger: alertStyle('Critical高危', 'danger', '#d32f2f'),
            criticalWarning: alertStyle('Critical预警', 'warning', '#7b1fa2'),
            normalDanger: alertStyle('SR高危', 'danger', '#d32f2f'),
            normalWarning: alertStyle('SR预警', 'warning', '#7b1fa2'),
            pending: alertStyle('挂起忽略', 'none', '#00897b'),
            closed: alertStyle('已关单', 'none', '#00897b'),
            suspendedGood: alertStyle('挂起后未超期', 'none', '#0288d1'),
            suspendedOverdue: alertStyle('挂起后超期', 'danger', '#d32f2f'),
            historicalOverdue: alertStyle('历史超期', 'danger', '#d32f2f')
        }
    };

    const cache = {};
    // 已规范化的配置直接复用：逐行执行规则时不必每行都重新规范化一遍
    const normalized = new WeakSet();

    function standardRule(id, name, values, fields, type, offsetDays, prefix, warningDays, warningColor) {
        return {
            id, enabled: true, name, badgePrefix: prefix,
            match: { operator: 'equals', values, caseSensitive: false },
            deadline: { type, fields, offsetDays },
            alertLevels: [
                { id: `${id}-danger`, enabled: true, name: '紧急', maxDays: 10, severity: 'danger', badgeSuffix: '紧急', color: '#d32f2f' },
                { id: `${id}-warning`, enabled: true, name: '提醒', maxDays: warningDays, severity: 'warning', badgeSuffix: '提醒', color: warningColor }
            ]
        };
    }

    function alertStyle(label, severity, color) { return { enabled: true, label, severity, color }; }
    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function esc(value) { return String(value == null ? '' : value).replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c])); }
    function list(value, fallback) {
        const values = Array.isArray(value) ? value : String(value || '').split(/[\n,，]/);
        const cleaned = values.map(item => String(item || '').trim()).filter(Boolean);
        return cleaned.length ? Array.from(new Set(cleaned)) : clone(fallback || []);
    }
    function num(value, fallback) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; }
    function severity(value, fallback = 'warning') { return ['danger', 'warning', 'info', 'none'].includes(value) ? value : fallback; }
    function color(value, fallback) { return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : fallback; }
    function prefKey(mode) { return `sla_builtin_rule_${mode}_v1`; }
    function defaultConfig(mode) { return clone(mode === 'sr' ? SR_DEFAULT : STANDARD_DEFAULTS[mode]); }

    function normalizeAlert(raw, fallback, index) {
        return {
            id: String(raw?.id || fallback?.id || `alert-${Date.now()}-${index}`),
            enabled: raw?.enabled !== false,
            name: String(raw?.name || fallback?.name || '告警'),
            maxDays: num(raw?.maxDays, fallback?.maxDays ?? 10),
            severity: severity(raw?.severity, fallback?.severity),
            badgeSuffix: String(raw?.badgeSuffix ?? fallback?.badgeSuffix ?? '提醒'),
            color: color(raw?.color, fallback?.color || '#7b1fa2')
        };
    }
    function normalizeRule(raw, fallback, index) {
        const base = fallback || {};
        const levels = Array.isArray(raw?.alertLevels) && raw.alertLevels.length ? raw.alertLevels : base.alertLevels;
        return {
            id: String(raw?.id || base.id || `rule-${Date.now()}-${index}`), enabled: raw?.enabled !== false,
            name: String(raw?.name || base.name || '新识别规则'), badgePrefix: String(raw?.badgePrefix ?? base.badgePrefix ?? 'SLA'),
            match: {
                operator: ['equals', 'contains', 'regex'].includes(raw?.match?.operator) ? raw.match.operator : (base.match?.operator || 'equals'),
                values: list(raw?.match?.values, base.match?.values || ['新状态']), caseSensitive: raw?.match?.caseSensitive === true
            },
            deadline: {
                type: raw?.deadline?.type === 'field_plus_days' ? 'field_plus_days' : 'date_field',
                fields: list(raw?.deadline?.fields, base.deadline?.fields || ['create_time']),
                offsetDays: num(raw?.deadline?.offsetDays, base.deadline?.offsetDays || 0)
            },
            alertLevels: (levels || []).map((level, i) => normalizeAlert(level, base.alertLevels?.[i], i))
        };
    }
    function normalizeStandard(mode, raw) {
        const base = STANDARD_DEFAULTS[mode];
        const rules = Array.isArray(raw?.rules) && raw.rules.length ? raw.rules : base.rules;
        return { version: 1, statusFields: list(raw?.statusFields, base.statusFields), rules: rules.map((rule, i) => normalizeRule(rule, base.rules[i], i)) };
    }
    function normalizeStyle(raw, fallback) {
        return { enabled: raw?.enabled !== false, label: String(raw?.label ?? fallback.label), severity: severity(raw?.severity, fallback.severity), color: color(raw?.color, fallback.color) };
    }
    function normalizeSR(raw) {
        const base = SR_DEFAULT;
        const result = { version: 1, fields: {}, values: {}, thresholds: {}, alerts: {} };
        Object.keys(base.fields).forEach(key => { result.fields[key] = list(raw?.fields?.[key], base.fields[key]); });
        Object.keys(base.values).forEach(key => { result.values[key] = list(raw?.values?.[key], base.values[key]); });
        Object.keys(base.thresholds).forEach(key => { result.thresholds[key] = num(raw?.thresholds?.[key], base.thresholds[key]); });
        Object.keys(base.alerts).forEach(key => { result.alerts[key] = normalizeStyle(raw?.alerts?.[key], base.alerts[key]); });
        return result;
    }
    function normalizeConfig(mode, raw) {
        if (raw && normalized.has(raw)) return raw;
        const config = mode === 'sr' ? normalizeSR(raw) : normalizeStandard(mode, raw);
        normalized.add(config);
        return config;
    }

    /** 直接读服务端，失败时抛出：编辑界面不能把默认值当成已保存的配置 */
    async function fetchConfig(mode) {
        const saved = await API.get(`/api/sla/prefs/${encodeURIComponent(prefKey(mode))}`);
        const payload = saved?.prefs || saved;
        cache[mode] = normalizeConfig(mode, payload && Object.keys(payload).length ? payload : defaultConfig(mode));
        return clone(cache[mode]);
    }
    async function loadConfig(mode, force = false) {
        if (!SUPPORTED_MODES.includes(mode)) return null;
        if (!force && cache[mode]) return clone(cache[mode]);
        for (let attempt = 0; attempt < 3; attempt++) {
            try { return await fetchConfig(mode); }
            catch (_) { if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 150 * (attempt + 1))); }
        }
        // 仍然失败：本次先按默认规则计算，但不缓存，也明确告诉用户
        window.showToast?.(`${MODE_META[mode].name}的规则没有读取成功，暂时按默认规则计算，请稍后刷新页面`, 'error');
        return defaultConfig(mode);
    }
    async function saveConfig(mode, config) {
        const next = normalizeConfig(mode, clone(config));
        await API.put(`/api/sla/prefs/${encodeURIComponent(prefKey(mode))}`, next);
        cache[mode] = next;
        return clone(next);
    }

    function first(row, fields) {
        for (const field of fields || []) {
            const value = row?.[field];
            if (value !== undefined && value !== null && String(value).trim() !== '') return { field, value: String(value).trim() };
        }
        return { field: '', value: '' };
    }
    function matches(status, match) {
        if (!status) return false;
        const flags = match.caseSensitive ? '' : 'i';
        const actual = match.caseSensitive ? status : status.toLowerCase();
        return match.values.some(raw => {
            const expected = match.caseSensitive ? raw : raw.toLowerCase();
            if (match.operator === 'contains') return actual.includes(expected);
            if (match.operator === 'regex') { try { return new RegExp(raw, flags).test(status); } catch (_) { return false; } }
            return actual === expected;
        });
    }
    function rowClass(type) { return type === 'danger' ? 'danger-row' : (type === 'warning' ? 'warning-row' : (type === 'info' ? 'info-row' : '')); }
    function badge(style) { return `<span class="badge risk-config-badge" style="background:${esc(style.color)} !important;color:#fff !important;">${esc(style.label)}</span>`; }

    function evaluateStandard(mode, row, options = {}) {
        const config = normalizeConfig(mode, options.config || cache[mode] || defaultConfig(mode));
        const status = first(row, config.statusFields).value;
        const rule = config.rules.find(item => item.enabled && matches(status, item.match));
        if (!rule) return null;
        const dateValue = first(row, rule.deadline.fields);
        if (!dateValue.value) return { matched: true, ruleId: rule.id, missingDate: true, slaDays: 999995, rowClass: '', alertSeverity: '', text: `<span style="color:#ff9800">缺少截止日期</span> ${esc(rule.name)}`, cleanText: `缺少截止日期 (${rule.name})` };
        const parsed = options.parseDate ? options.parseDate(dateValue.value, dateValue.field, rule) : new Date(dateValue.value);
        if (!parsed || isNaN(parsed)) return { matched: true, ruleId: rule.id, parseFailed: true, slaDays: -999999, rowClass: '', alertSeverity: '', text: '<span style="color:red">解析失败</span>', cleanText: '日期解析失败' };
        const deadline = new Date(parsed);
        if (rule.deadline.type === 'field_plus_days') deadline.setDate(deadline.getDate() + rule.deadline.offsetDays);
        const days = Math.ceil((deadline - (options.now || new Date())) / DAY_MS);
        const base = `剩余 ${days} 天`;
        const level = rule.alertLevels.filter(item => item.enabled).sort((a, b) => a.maxDays - b.maxDays).find(item => days <= item.maxDays);
        if (!level) return { matched: true, ruleId: rule.id, deadline, slaDays: days, rowClass: '', alertSeverity: '', text: mode === 'vulnerability' ? `${esc(status)} / ${base}` : base, cleanText: mode === 'vulnerability' ? `${status} / ${base}` : base };
        const label = `${rule.badgePrefix}${level.badgeSuffix}`;
        const style = { label, severity: level.severity, color: level.color };
        const suffix = mode === 'vulnerability' ? `${esc(status)} / ${base}` : base;
        return { matched: true, ruleId: rule.id, deadline, slaDays: days, rowClass: rowClass(level.severity), alertSeverity: level.severity === 'none' ? '' : level.severity, text: `${badge(style)} ${suffix}`, cleanText: `${label} (${mode === 'vulnerability' ? `${status}, ` : ''}${base})` };
    }

    function containsValue(actual, values) { const text = String(actual || '').toLowerCase(); return values.some(value => text.includes(String(value).toLowerCase())); }
    function formatDuration(hours) {
        const absolute = Math.abs(Math.ceil(hours || 0));
        if (absolute <= 48) return `${absolute} 小时`;
        const days = Math.ceil(absolute / 24);
        if (days < 7) return `${days} 天`;
        if (days < 30) return days % 7 ? `${Math.floor(days / 7)}周${days % 7}天` : `${days / 7}周`;
        return days % 30 ? `${Math.floor(days / 30)}月${days % 30}天` : `${days / 30}月`;
    }
    function result(style, body, clean, days, extra = {}) {
        const enabled = style.enabled !== false;
        return { slaDays: days, rowClass: enabled ? rowClass(style.severity) : '', alertSeverity: enabled && style.severity !== 'none' ? style.severity : '', text: enabled ? `${badge(style)} ${body}` : body, cleanText: enabled ? `${style.label} (${clean})` : clean, ...extra };
    }
    function evaluateSR(row, options = {}) {
        const config = normalizeConfig('sr', options.config || cache.sr || SR_DEFAULT);
        const now = options.now || new Date();
        const value = key => first(row, config.fields[key]);
        const parse = (key, usage) => { const item = value(key); return item.value ? (options.parseDate ? options.parseDate(item.value, item.field, { name: usage }) : new Date(item.value)) : null; };
        const status = value('status').value;
        const severityValue = value('severity').value;
        const overdueFlag = value('overdue').value;
        const open = parse('openDate', 'SR 开单时间');
        const expected = parse('expectedClose', 'SR 期望关单时间');
        const suspended = parse('suspendedClose', '挂起后期望关单时间');
        const actual = parse('actualClose', 'SR 实际关单时间');
        const isPending = containsValue(status, config.values.pending);
        const isClosed = containsValue(status, config.values.closed);
        const isCritical = containsValue(severityValue, config.values.critical);
        const upstreamOverdue = config.values.overdue.some(item => String(item).toLowerCase() === String(overdueFlag).toLowerCase());
        if (isPending) return result(config.alerts.pending, esc(status || 'Pending'), status || 'Pending', 999998, { srMeta: { status, severity: isCritical ? 'critical' : 'normal', disposition: 'pending' } });
        if (isClosed) {
            if ((actual && expected && actual > expected) || upstreamOverdue) {
                if (suspended && actual && actual <= suspended) return result(config.alerts.suspendedGood, esc(status || 'Closed'), status || 'Closed', 999997, { srMeta: { status, severity: isCritical ? 'critical' : 'normal', disposition: 'closed' } });
                const reference = suspended || expected;
                const hours = actual && reference ? Math.ceil((actual - reference) / HOUR_MS) : 0;
                const style = suspended ? config.alerts.suspendedOverdue : config.alerts.historicalOverdue;
                const body = hours > 0 ? `已超 ${formatDuration(hours)}` : (suspended ? '已触发挂起超期' : '已触发上游超期标识');
                return result(style, body, body, -1, { srMeta: { status, severity: isCritical ? 'critical' : 'normal', disposition: 'closed' } });
            }
            return result(config.alerts.closed, esc(status || 'Closed'), status || 'Closed', 999997, { srMeta: { status, severity: isCritical ? 'critical' : 'normal', disposition: 'closed' } });
        }
        if (!open || !expected) return { slaDays: 999996, rowClass: '', alertSeverity: '', text: '<span style="color:#ff9800">缺少SLA关键时间</span>', cleanText: '缺少SLA关键时间' };
        const deadline = suspended || expected;
        const total = deadline - open;
        const remaining = deadline - now;
        const remainingHours = Math.ceil(remaining / HOUR_MS);
        const remainingDays = Math.ceil(remaining / DAY_MS);
        const consume = total > 0 ? ((now - open) / total) * 100 : 100;
        const body = `剩余 ${formatDuration(remainingHours)} / 消耗 ${consume.toFixed(0)}%`;
        const extra = { deadline, srMeta: { status, severity: isCritical ? 'critical' : 'normal', disposition: 'active', consumeRate: Number.isFinite(consume) ? +consume.toFixed(2) : null, remainingHours, remainingDays } };
        if (remaining < 0 || upstreamOverdue) return result(config.alerts.overdue, `已超 ${formatDuration(Math.abs(remainingHours))}`, formatDuration(Math.abs(remainingHours)), remainingDays, extra);
        if (isCritical && (consume > config.thresholds.criticalDangerConsume || remainingHours < config.thresholds.criticalDangerHours)) return result(config.alerts.criticalDanger, body, body, remainingDays, extra);
        if (isCritical && consume > config.thresholds.criticalWarningConsume && remainingHours < config.thresholds.criticalWarningHours) return result(config.alerts.criticalWarning, body, body, remainingDays, extra);
        if (!isCritical && consume > config.thresholds.normalDangerConsume) return result(config.alerts.normalDanger, body, body, remainingDays, extra);
        if (!isCritical && consume > config.thresholds.normalWarningConsume) return result(config.alerts.normalWarning, body, body, remainingDays, extra);
        return { slaDays: remainingDays, rowClass: '', alertSeverity: '', text: body, cleanText: body, ...extra };
    }

    function evaluate(mode, row, options) { return mode === 'sr' ? evaluateSR(row, options) : evaluateStandard(mode, row, options); }
    /** 与执行规则时完全相同的匹配方式，供编辑界面统计命中行数 */
    function matchesValue(mode, kind, actual, values) {
        if (kind === 'overdue') return values.some(item => String(item).toLowerCase() === String(actual).toLowerCase());
        return containsValue(actual, values);
    }

    window.SLAOtherRules = { SUPPORTED_MODES, MODE_META, loadConfig, fetchConfig, saveConfig, normalizeConfig, evaluate, defaultConfig, matches, matchesValue, first };
})();
