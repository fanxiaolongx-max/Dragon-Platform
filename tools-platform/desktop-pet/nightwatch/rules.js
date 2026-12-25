// 屏保的判定规则：纯函数，不依赖 Electron，便于测试。
'use strict';

const { themes, scenes } = require('./art');
const DEFAULTS = Object.freeze({
    enabled: true, cornerInfo: true, patrolMinutes: 5, deepExtraMinutes: 180, theme: 'ice', scene: 'rain',
    // 长期占着“保持屏幕常亮”的开发工具；不忽略就永远等不到屏保
    ignoredApps: ['powerd', 'caffeinate', 'Antigravity', 'Claude', 'ChatGPT', 'Codex', 'Cursor', 'Code', 'Electron']
});

function normalizeSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const minutes = (value, fallback) => Number.isFinite(value) && value >= 0.5 && value <= 720 ? value : fallback;
    return {
        enabled: typeof s.enabled === 'boolean' ? s.enabled : DEFAULTS.enabled,
        cornerInfo: typeof s.cornerInfo === 'boolean' ? s.cornerInfo : DEFAULTS.cornerInfo,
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

module.exports = { DEFAULTS, normalizeSettings, phaseFor, macDisplayBlocker, windowsDisplayBlocker, shouldHost };
