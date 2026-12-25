/**
 * sla/risk-rules.js - 常规风险内置规则的配置、持久化与执行引擎（编辑界面见 rule-center.js）
 */
(function () {
    const PREF_KEY = 'sla_builtin_rule_risk_v1';
    const API_PATH = `/api/sla/prefs/${PREF_KEY}`;
    const MATCH_OPERATORS = new Set(['equals', 'contains', 'regex']);
    const DEADLINE_TYPES = new Set(['date_field', 'field_plus_days']);
    const SEVERITIES = new Set(['danger', 'warning', 'info']);
    let cachedConfig = null;
    // 已规范化的配置直接复用：逐行执行规则时不必每行都重新规范化一遍
    const normalized = new WeakSet();

    const DEFAULT_CONFIG = {
        version: 1,
        statusFields: ['风险状态', 'risk_status'],
        rules: [
            {
                id: 'risk-confirming', enabled: true, name: 'Risk Confirming', badgePrefix: 'Confirm',
                match: { operator: 'equals', values: ['Risk Confirming'], caseSensitive: false },
                deadline: { type: 'field_plus_days', fields: ['创单时间', 'create_time_new', 'create_time'], offsetDays: 30 }
            },
            {
                id: 'risk-open', enabled: true, name: 'Risk Open', badgePrefix: 'Open',
                match: { operator: 'equals', values: ['Risk Open'], caseSensitive: false },
                deadline: { type: 'date_field', fields: ['ticket_close_due_date', '期望关闭时间', 'due_time'], offsetDays: 0 }
            },
            {
                id: 'risk-suspended', enabled: true, name: 'Risk Suspended', badgePrefix: 'Suspend',
                match: { operator: 'equals', values: ['Risk Suspended'], caseSensitive: false },
                deadline: { type: 'date_field', fields: ['ticket_close_due_date', '期望关闭时间', 'due_time', '期望关闭时间-挂起', 'suspend_due_date'], offsetDays: 0 }
            },
            {
                id: 'complete-reviewing', enabled: true, name: 'Complete Reviewing', badgePrefix: 'Review',
                match: { operator: 'equals', values: ['Complete Reviewing'], caseSensitive: false },
                deadline: { type: 'date_field', fields: ['ticket_close_due_date', '期望关闭时间', 'due_time'], offsetDays: 0 }
            }
        ],
        alertLevels: [
            { id: 'danger', enabled: true, name: '红色紧急', maxDays: 10, severity: 'danger', badgeSuffix: '紧急', color: '#d32f2f' },
            { id: 'warning', enabled: true, name: '紫色提醒', maxDays: 29, severity: 'warning', badgeSuffix: '提醒', color: '#673ab7' }
        ]
    };

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function clampNumber(value, fallback, min, max) {
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) return fallback;
        return Math.min(max, Math.max(min, Math.trunc(parsed)));
    }

    function normalizeList(value, fallback = []) {
        const source = Array.isArray(value) ? value : String(value || '').split(/[\n,，]/);
        const result = Array.from(new Set(source.map(item => String(item || '').trim()).filter(Boolean)));
        return result.length ? result.slice(0, 30) : clone(fallback);
    }

    function safeId(value, fallback) {
        const normalized = String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
        return normalized.slice(0, 80) || fallback;
    }

    function normalizeRule(rule, index) {
        const source = rule && typeof rule === 'object' ? rule : {};
        const match = source.match && typeof source.match === 'object' ? source.match : {};
        const deadline = source.deadline && typeof source.deadline === 'object' ? source.deadline : {};
        const operator = MATCH_OPERATORS.has(match.operator) ? match.operator : 'equals';
        const deadlineType = DEADLINE_TYPES.has(deadline.type) ? deadline.type : 'date_field';
        const name = String(source.name || `识别规则 ${index + 1}`).trim().slice(0, 100);
        return {
            id: safeId(source.id, `risk-rule-${index + 1}`),
            enabled: source.enabled !== false,
            name,
            badgePrefix: String(source.badgePrefix || name).trim().slice(0, 40),
            match: {
                operator,
                values: normalizeList(match.values, [name]),
                caseSensitive: match.caseSensitive === true
            },
            deadline: {
                type: deadlineType,
                fields: normalizeList(deadline.fields, ['ticket_close_due_date']),
                offsetDays: deadlineType === 'field_plus_days'
                    ? clampNumber(deadline.offsetDays, 30, -3650, 3650)
                    : 0
            }
        };
    }

    function normalizeAlertLevel(level, index) {
        const source = level && typeof level === 'object' ? level : {};
        const severity = SEVERITIES.has(source.severity) ? source.severity : 'warning';
        const fallbackColor = severity === 'danger' ? '#d32f2f' : (severity === 'info' ? '#1976d2' : '#673ab7');
        const color = /^#[0-9a-f]{6}$/i.test(String(source.color || '')) ? String(source.color) : fallbackColor;
        return {
            id: safeId(source.id, `alert-level-${index + 1}`),
            enabled: source.enabled !== false,
            name: String(source.name || `告警级别 ${index + 1}`).trim().slice(0, 80),
            maxDays: clampNumber(source.maxDays, index === 0 ? 10 : 29, -3650, 36500),
            severity,
            badgeSuffix: String(source.badgeSuffix || '提醒').trim().slice(0, 30),
            color
        };
    }

    function normalizeConfig(config) {
        if (config && normalized.has(config)) return config;
        const source = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
        const rules = (Array.isArray(source.rules) ? source.rules : DEFAULT_CONFIG.rules).slice(0, 20).map(normalizeRule);
        const alertLevels = (Array.isArray(source.alertLevels) ? source.alertLevels : DEFAULT_CONFIG.alertLevels).slice(0, 10).map(normalizeAlertLevel);
        const result = {
            version: 1,
            statusFields: normalizeList(source.statusFields, DEFAULT_CONFIG.statusFields),
            rules: rules.length ? rules : clone(DEFAULT_CONFIG.rules),
            alertLevels: alertLevels.length ? alertLevels : clone(DEFAULT_CONFIG.alertLevels)
        };
        normalized.add(result);
        return result;
    }

    /** 直接读服务端，失败时抛出：编辑界面不能把默认值当成已保存的配置 */
    async function fetchConfig() {
        const saved = await API.get(API_PATH);
        const payload = saved?.prefs || saved;
        cachedConfig = normalizeConfig(payload && Object.keys(payload).length ? payload : DEFAULT_CONFIG);
        return clone(cachedConfig);
    }

    async function loadConfig(options = {}) {
        if (cachedConfig && !options.force) return clone(cachedConfig);
        for (let attempt = 0; attempt < 3; attempt++) {
            try { return await fetchConfig(); }
            catch (error) { if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 150 * (attempt + 1))); }
        }
        // 仍然失败：本次先按默认规则计算，但不缓存，也明确告诉用户
        window.showToast?.('常规风险的规则没有读取成功，暂时按默认规则计算，请稍后刷新页面', 'error');
        return clone(DEFAULT_CONFIG);
    }

    async function saveConfig(config) {
        const next = normalizeConfig(clone(config));
        await API.put(API_PATH, next);
        cachedConfig = next;
        return clone(next);
    }

    function getConfig() {
        return clone(cachedConfig || normalizeConfig(DEFAULT_CONFIG));
    }

    function escapeText(value) {
        return typeof window.escapeHTML === 'function'
            ? window.escapeHTML(String(value || ''))
            : String(value || '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
    }

    function matchesStatus(status, match) {
        const rawStatus = String(status || '');
        const values = normalizeList(match.values, []);
        const caseSensitive = match.caseSensitive === true;
        const candidate = caseSensitive ? rawStatus : rawStatus.toLowerCase();
        return values.some(value => {
            const expected = caseSensitive ? value : value.toLowerCase();
            if (match.operator === 'contains') return candidate.includes(expected);
            if (match.operator === 'regex') {
                try { return new RegExp(value, caseSensitive ? '' : 'i').test(rawStatus); }
                catch (error) { return false; }
            }
            return candidate === expected;
        });
    }

    function firstValue(row, fields) {
        for (const field of fields || []) {
            const value = row && row[field];
            if (value !== undefined && value !== null && String(value).trim() !== '') {
                return { field, value: String(value).trim() };
            }
        }
        return { field: '', value: '' };
    }

    function evaluate(row, options = {}) {
        const config = normalizeConfig(options.config || cachedConfig || DEFAULT_CONFIG);
        const statusResult = firstValue(row, config.statusFields);
        const status = statusResult.value;
        const rule = config.rules.find(item => item.enabled && matchesStatus(status, item.match));
        if (!rule) return null;

        const dateResult = firstValue(row, rule.deadline.fields);
        if (!dateResult.value) {
            return {
                matched: true,
                status,
                rule,
                missingDate: true,
                slaDays: 999995,
                rowClass: '',
                alertSeverity: '',
                text: `<span style="color:#ff9800">缺少截止日期</span> ${escapeText(rule.name)}`,
                cleanText: `缺少截止日期 (${rule.name})`
            };
        }

        const parseDate = typeof options.parseDate === 'function'
            ? options.parseDate
            : value => {
                const date = new Date(value);
                return isNaN(date) ? null : date;
            };
        const parsedDate = parseDate(dateResult.value, dateResult.field, rule);
        if (!parsedDate) {
            return {
                matched: true,
                status,
                rule,
                parseFailed: true,
                slaDays: -999999,
                rowClass: '',
                alertSeverity: '',
                text: '<span style="color:red">解析失败</span>',
                cleanText: '日期解析失败'
            };
        }

        const deadline = new Date(parsedDate);
        if (rule.deadline.type === 'field_plus_days') deadline.setDate(deadline.getDate() + rule.deadline.offsetDays);
        const now = options.now instanceof Date ? options.now : new Date();
        const slaDays = Math.ceil((deadline - now) / 86400000);
        const base = `剩余 ${slaDays} 天`;
        const alertLevel = config.alertLevels
            .filter(level => level.enabled)
            .sort((a, b) => a.maxDays - b.maxDays)
            .find(level => slaDays <= level.maxDays);
        if (!alertLevel) {
            return { matched: true, status, rule, deadline, slaDays, rowClass: '', alertSeverity: '', text: base, cleanText: base };
        }

        const rowClass = alertLevel.severity === 'danger'
            ? 'danger-row'
            : (alertLevel.severity === 'info' ? 'info-row' : 'warning-row');
        const badgeText = `${rule.badgePrefix}${alertLevel.badgeSuffix}`;
        const safeColor = escapeText(alertLevel.color);
        const safeBadge = escapeText(badgeText);
        return {
            matched: true,
            status,
            rule,
            deadline,
            alertLevel,
            slaDays,
            rowClass,
            alertSeverity: alertLevel.severity,
            text: `<span class="badge risk-config-badge" style="background:${safeColor} !important;color:#fff !important;">${safeBadge}</span> ${base}`,
            cleanText: `${badgeText} (${base})`
        };
    }

    window.SLARiskRules = {
        PREF_KEY,
        DEFAULT_CONFIG: clone(DEFAULT_CONFIG),
        normalizeConfig,
        loadConfig,
        fetchConfig,
        saveConfig,
        getConfig,
        evaluate,
        matches: matchesStatus,
        first: firstValue
    };
})();
