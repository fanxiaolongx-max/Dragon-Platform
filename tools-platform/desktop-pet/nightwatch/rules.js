// 屏保的判定规则：纯函数，不依赖 Electron，便于测试。
'use strict';

const { themes, scenes } = require('./art');
const DEFAULTS = Object.freeze({
    enabled: true, cornerInfo: true, shatter: true, span: true, moments: true, patrolMinutes: 5, deepExtraMinutes: 180, theme: 'ice', scene: 'rain',
    // 长期占着“保持屏幕常亮”的开发工具；不忽略就永远等不到屏保
    ignoredApps: ['powerd', 'caffeinate', 'Antigravity', 'Claude', 'ChatGPT', 'Codex', 'Cursor', 'Code', 'Electron']
});

function normalizeSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const minutes = (value, fallback) => Number.isFinite(value) && value >= 0.5 && value <= 720 ? value : fallback;
    return {
        enabled: typeof s.enabled === 'boolean' ? s.enabled : DEFAULTS.enabled,
        cornerInfo: typeof s.cornerInfo === 'boolean' ? s.cornerInfo : DEFAULTS.cornerInfo,
        shatter: typeof s.shatter === 'boolean' ? s.shatter : DEFAULTS.shatter,
        span: typeof s.span === 'boolean' ? s.span : DEFAULTS.span,
        moments: typeof s.moments === 'boolean' ? s.moments : DEFAULTS.moments,
        patrolMinutes: minutes(s.patrolMinutes, DEFAULTS.patrolMinutes),
        deepExtraMinutes: minutes(s.deepExtraMinutes, DEFAULTS.deepExtraMinutes),
        scene: Object.keys(scenes).includes(s.scene) ? s.scene : DEFAULTS.scene,
        theme: Object.keys(themes).includes(s.theme) ? s.theme : DEFAULTS.theme,
        ignoredApps: Array.isArray(s.ignoredApps) ? s.ignoredApps.filter(v => typeof v === 'string') : [...DEFAULTS.ignoredApps]
    };
}

function phaseFor(idle, { patrolMinutes, deepExtraMinutes }) {
    if (idle < patrolMinutes * 60) return 'off';
    return idle < (patrolMinutes + deepExtraMinutes) * 60 ? 'patrol' : 'deep';
}

/**
 * 每块屏幕在共同世界里的取景框。以最靠近整体中心的屏幕为主屏，它的高度对应 -1 到 1，中心是原点，
 * 主体因此不会落在两块屏幕的接缝上。span 为 false 时每块屏幕各自居中。share 是分到的绘制像素比例。
 */
function placeDisplays(bounds, span = true) {
    const total = bounds.reduce((sum, b) => sum + b.width*b.height, 0);
    const unitOf = b => Math.min(b.height, b.width*1.25)/2, frame = (b, x, y, unit) => [(b.x - x)/unit, (y - b.y - b.height)/unit, b.width/unit, b.height/unit];
    const middle = b => [b.x + b.width/2, b.y + b.height/2];
    let focus = null;
    if (span && bounds.length > 1) {
        const left = Math.min(...bounds.map(b => b.x)), right = Math.max(...bounds.map(b => b.x + b.width)), top = Math.min(...bounds.map(b => b.y)), bottom = Math.max(...bounds.map(b => b.y + b.height));
        const distance = b => Math.hypot(middle(b)[0] - (left + right)/2, middle(b)[1] - (top + bottom)/2);
        focus = bounds.reduce((best, b) => distance(b) < distance(best) - 1 ? b : best);
    }
    // 与主屏上下重叠超过三成才算并排，字符场景只在并排的屏幕之间连成一片
    const beside = b => (Math.min(b.y + b.height, focus.y + focus.height) - Math.max(b.y, focus.y))/Math.min(b.height, focus.height) > 0.3;
    const place = b => { const target = focus || b; return frame(b, ...middle(target), unitOf(target)); };
    const row = focus ? bounds.filter(beside).map(place) : [];
    return bounds.map(b => {
        const world = place(b), aligned = Boolean(focus) && beside(b), group = aligned ? row : [world];
        return { world, aligned: aligned && row.length > 1, extent: [Math.min(...group.map(w => w[0])), Math.max(...group.map(w => w[0] + w[2]))], share: b.width*b.height/total };
    });
}

/** 从 `pmset -g assertions` 找出要求屏幕常亮的应用（视频、会议）。 */
function macDisplayBlocker(output, ignoredApps) {
    const ignored = new Set(ignoredApps.map(name => name.toLowerCase()));
    for (const line of String(output).split('\n')) {
        const match = /^\s*pid \d+\((.+?)\):.*\b(?:PreventUserIdleDisplaySleep|NoDisplaySleepAssertion)\b/.exec(line);
        if (match && !ignored.has(match[1].toLowerCase())) return match[1];
    }
    return null;
}

/** Windows 通知状态：2 全屏应用、3 全屏 3D、4 演示模式。 */
function windowsDisplayBlocker(output) {
    return ['2', '3', '4'].includes(String(output).trim()) ? 'fullscreen' : null;
}

/** 源码服务只在 PM2 常驻的 Mac / Windows 桌面上带起屏保；NIGHTWATCH=0/1 可强制关闭或开启。 */
function shouldHost(env, platform, electronVersion) {
    if (electronVersion || env.TOOLS_DESKTOP_RUNTIME === '1' || env.NIGHTWATCH === '0') return false;
    if (platform !== 'darwin' && platform !== 'win32') return false;
    if (env.NODE_APP_INSTANCE && env.NODE_APP_INSTANCE !== '0') return false;
    return env.NIGHTWATCH === '1' || env.pm_id !== undefined;
}

module.exports = { DEFAULTS, normalizeSettings, phaseFor, placeDisplays, macDisplayBlocker, windowsDisplayBlocker, shouldHost };
