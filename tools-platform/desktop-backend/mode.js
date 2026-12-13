// 后端运行模式：utility（独立进程，默认）/ inprocess（兼容模式：与拆分前一样跑在主进程里）。
// 优先级：环境变量 TOOLS_BACKEND_MODE > userData/backend-mode.json > 默认 utility。
const fs = require('fs');
const path = require('path');

const MODES = ['utility', 'inprocess'];
const ALIASES = { process: 'utility', separate: 'utility', utilityprocess: 'utility', 'in-process': 'inprocess', main: 'inprocess', compat: 'inprocess', compatible: 'inprocess' };

function normalizeMode(value) {
    const text = String(value || '').trim().toLowerCase();
    if (MODES.includes(text)) return text;
    return ALIASES[text] || '';
}

function readModeFile(statePath, fsImpl = fs) {
    try {
        const data = JSON.parse(fsImpl.readFileSync(statePath, 'utf8'));
        return normalizeMode(data && data.mode);
    } catch (_error) { return ''; }
}

function resolveBackendMode({ env = process.env, statePath, fsImpl = fs } = {}) {
    const fromEnv = normalizeMode(env.TOOLS_BACKEND_MODE);
    if (fromEnv) return { mode: fromEnv, source: 'env' };
    const fromFile = statePath ? readModeFile(statePath, fsImpl) : '';
    if (fromFile) return { mode: fromFile, source: 'file' };
    return { mode: 'utility', source: 'default' };
}

function writeBackendMode(statePath, mode, { fsImpl = fs, reason = '' } = {}) {
    const value = normalizeMode(mode);
    if (!value) throw new Error(`未知的后端运行模式：${mode}`);
    fsImpl.mkdirSync(path.dirname(statePath), { recursive: true });
    fsImpl.writeFileSync(statePath, JSON.stringify({ mode: value, reason, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
    return value;
}

module.exports = { MODES, normalizeMode, resolveBackendMode, writeBackendMode, readModeFile };
