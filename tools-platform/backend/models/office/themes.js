// Office 文档的配色与字体主题：PPT / Word / Excel 共用一套，保证同一份材料风格一致。
// 团队品牌（office-brand.js）可以覆盖主色、强调色、字体、页脚和 Logo。
const THEMES = {
    business: {
        label: '商务蓝', labelEn: 'Business blue', dark: false,
        primary: '1F3A5F', accent: '2F80ED', accent2: 'F2994A',
        bg: 'FFFFFF', surface: 'F3F6FA', line: 'DDE3EA',
        text: '1F2937', muted: '6B7280', onPrimary: 'FFFFFF',
        chart: ['2F80ED', '1F3A5F', 'F2994A', '27AE60', '9B51E0', 'EB5757']
    },
    tech: {
        label: '科技暗色', labelEn: 'Tech dark', dark: true,
        primary: '0B1220', accent: '22D3EE', accent2: 'A78BFA',
        bg: '0F172A', surface: '1E293B', line: '334155',
        text: 'E2E8F0', muted: '94A3B8', onPrimary: 'FFFFFF',
        chart: ['22D3EE', 'A78BFA', '34D399', 'FBBF24', 'F472B6', '60A5FA']
    },
    fresh: {
        label: '清新青', labelEn: 'Fresh teal', dark: false,
        primary: '0F766E', accent: '14B8A6', accent2: 'F59E0B',
        bg: 'FFFFFF', surface: 'F0FDFA', line: 'CCEDE8',
        text: '1F2937', muted: '6B7280', onPrimary: 'FFFFFF',
        chart: ['14B8A6', '0F766E', 'F59E0B', '6366F1', 'EC4899', '84CC16']
    },
    warm: {
        label: '活力橙', labelEn: 'Warm orange', dark: false,
        primary: '9A3412', accent: 'EA580C', accent2: '0EA5E9',
        bg: 'FFFFFF', surface: 'FFF7ED', line: 'FED7AA',
        text: '292524', muted: '78716C', onPrimary: 'FFFFFF',
        chart: ['EA580C', '9A3412', '0EA5E9', '16A34A', 'A855F7', 'FACC15']
    },
    red: {
        label: '中国红', labelEn: 'Classic red', dark: false,
        primary: 'A50F15', accent: 'D7262D', accent2: '3B4A5C',
        bg: 'FFFFFF', surface: 'F7F4F2', line: 'E6DEDA',
        text: '1F1F1F', muted: '6E6E6E', onPrimary: 'FFFFFF',
        chart: ['D7262D', '3B4A5C', 'E8A33D', '5B8DB8', '8C6D62', '2E8B57']
    },
    mono: {
        label: '极简黑白', labelEn: 'Minimal mono', dark: false,
        primary: '111827', accent: 'E11D48', accent2: '6B7280',
        bg: 'FFFFFF', surface: 'F4F4F5', line: 'E4E4E7',
        text: '111827', muted: '71717A', onPrimary: 'FFFFFF',
        chart: ['111827', 'E11D48', '6B7280', 'A1A1AA', 'F59E0B', '0EA5E9']
    }
};

const DEFAULT_THEME = 'business';
// 正文用微软雅黑：Windows / Office 普遍自带，中英文混排清楚；公文风另配宋体 + 黑体
const FONTS = {
    modern: { heading: 'Microsoft YaHei', body: 'Microsoft YaHei', mono: 'Consolas' },
    formal: { heading: 'SimHei', body: 'SimSun', mono: 'Consolas' }
};

const HEX_RE = /^#?([0-9a-f]{6})$/i;
function hex(value, fallback) {
    const match = String(value || '').trim().match(HEX_RE);
    return match ? match[1].toUpperCase() : fallback;
}

// 颜色按比例混合：生成浅色底、分隔线等派生色
function mix(a, b, ratio) {
    const pa = [0, 2, 4].map(i => parseInt(a.slice(i, i + 2), 16));
    const pb = [0, 2, 4].map(i => parseInt(b.slice(i, i + 2), 16));
    return pa.map((v, i) => Math.round(v * (1 - ratio) + pb[i] * ratio).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function luminance(color) {
    const [r, g, b] = [0, 2, 4].map(i => parseInt(color.slice(i, i + 2), 16) / 255)
        .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * 取主题：name 是预设名；brand 是团队品牌（主色、强调色、字体、页脚、Logo），有值的字段覆盖预设。
 * @returns 完整主题对象（颜色都是不带 # 的 6 位十六进制）
 */
function resolveTheme(name, brand = null) {
    const key = THEMES[String(name || '').toLowerCase()] ? String(name).toLowerCase() : (brand?.theme && THEMES[brand.theme] ? brand.theme : DEFAULT_THEME);
    const base = { key, ...THEMES[key], chart: [...THEMES[key].chart] };
    if (brand) {
        const primary = hex(brand.primary, '');
        const accent = hex(brand.accent, '');
        if (primary) {
            base.primary = primary;
            if (!base.dark) {
                base.surface = mix(primary, 'FFFFFF', 0.94);
                base.line = mix(primary, 'FFFFFF', 0.82);
            }
            base.chart[1] = primary;
        }
        if (accent) { base.accent = accent; base.chart[0] = accent; }
        base.onPrimary = luminance(base.primary) > 0.45 ? '111111' : 'FFFFFF';
    }
    const fontSet = FONTS[brand?.fontStyle === 'formal' ? 'formal' : 'modern'];
    base.fonts = { ...fontSet, ...(brand?.headingFont ? { heading: String(brand.headingFont) } : {}), ...(brand?.bodyFont ? { body: String(brand.bodyFont) } : {}) };
    base.footer = String(brand?.footer || '').slice(0, 80);
    base.company = String(brand?.company || '').slice(0, 60);
    base.logo = brand?.logoPath || '';
    return base;
}

function list() {
    return Object.entries(THEMES).map(([key, item]) => ({ key, label: item.label, labelEn: item.labelEn, dark: item.dark, primary: item.primary, accent: item.accent }));
}

module.exports = { THEMES, DEFAULT_THEME, resolveTheme, list, mix, hex, luminance };
