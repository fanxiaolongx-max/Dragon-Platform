// 团队品牌（企业模板）：主色、强调色、字体风格、公司名、页脚、Logo。存在团队自己的业务库，
// 生成 PPT / Word / Excel 时自动套用；Logo 复制到团队数据目录长期保存（对话附件 30 天后会清理）。
const fs = require('fs');
const path = require('path');
const { run, get } = require('../app-db');
const { getDataDir, getTenantId } = require('../tenant-context');
const { THEMES, hex } = require('./themes');
const { imageSize } = require('./image-size');

const ready = new Map();
async function ensureTable() {
    const tenant = getTenantId();
    if (!ready.has(tenant)) {
        ready.set(tenant, run(`CREATE TABLE IF NOT EXISTS office_brand (
            id TEXT PRIMARY KEY,
            settings_json TEXT NOT NULL DEFAULT '{}',
            updated_by TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        )`).catch(error => { ready.delete(tenant); throw error; }));
    }
    return ready.get(tenant);
}

function logoDir() {
    return path.join(getDataDir(), 'office-brand');
}

async function load() {
    await ensureTable();
    const row = await get('SELECT settings_json, updated_by, updated_at FROM office_brand WHERE id = ?', ['default']);
    if (!row) return null;
    let settings = {};
    try { settings = JSON.parse(row.settings_json || '{}'); } catch (_error) { settings = {}; }
    if (settings.logoFile) {
        const file = path.join(logoDir(), path.basename(settings.logoFile));
        settings.logoPath = fs.existsSync(file) ? file : '';
    }
    return { ...settings, updatedBy: row.updated_by, updatedAt: row.updated_at };
}

const FIELDS = ['company', 'footer', 'primary', 'accent', 'theme', 'fontStyle', 'headingFont', 'bodyFont'];

/**
 * 更新品牌：只改传入的字段；logo 传图片路径（已由调用方校验可读），传空字符串表示去掉 Logo。
 */
async function save(input = {}, { actor = '', logoSource = undefined } = {}) {
    await ensureTable();
    const current = (await load()) || {};
    const next = {};
    for (const key of FIELDS) next[key] = current[key] ?? '';
    next.logoFile = current.logoFile || '';
    for (const key of FIELDS) {
        if (input[key] === undefined) continue;
        const value = String(input[key] ?? '').trim();
        if (key === 'primary' || key === 'accent') {
            if (value && !hex(value, '')) throw Object.assign(new Error(`${key} 需要是 6 位十六进制颜色，如 #1F3A5F`), { code: 'OFFICE_ARGS' });
            next[key] = value ? `#${hex(value, '')}` : '';
        } else if (key === 'theme') {
            if (value && !THEMES[value]) throw Object.assign(new Error(`theme 可选：${Object.keys(THEMES).join('、')}`), { code: 'OFFICE_ARGS' });
            next[key] = value;
        } else if (key === 'fontStyle') {
            next[key] = value === 'formal' ? 'formal' : value ? 'modern' : '';
        } else next[key] = value.slice(0, 80);
    }
    if (logoSource !== undefined) {
        if (!logoSource) next.logoFile = '';
        else {
            const size = imageSize(logoSource); // 只收 PNG / JPG / GIF
            fs.mkdirSync(logoDir(), { recursive: true });
            const name = `logo-${Date.now().toString(36)}.${size.type}`;
            fs.copyFileSync(logoSource, path.join(logoDir(), name));
            if (current.logoFile && current.logoFile !== name) fs.rmSync(path.join(logoDir(), path.basename(current.logoFile)), { force: true });
            next.logoFile = name;
        }
    }
    const now = new Date().toISOString();
    await run(`INSERT INTO office_brand (id, settings_json, updated_by, updated_at) VALUES ('default', ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    [JSON.stringify(next), String(actor || ''), now]);
    return load();
}

async function clear() {
    await ensureTable();
    const current = await load();
    if (current?.logoFile) fs.rmSync(path.join(logoDir(), path.basename(current.logoFile)), { force: true });
    await run('DELETE FROM office_brand WHERE id = ?', ['default']);
}

function describe(brand) {
    if (!brand) return '尚未设置团队品牌，生成文档时使用所选主题的默认配色。';
    const parts = [
        brand.company && `公司：${brand.company}`,
        brand.theme && `默认主题：${brand.theme}`,
        brand.primary && `主色：${brand.primary}`,
        brand.accent && `强调色：${brand.accent}`,
        brand.fontStyle && `字体风格：${brand.fontStyle === 'formal' ? '公文（宋体 + 黑体）' : '现代（微软雅黑）'}`,
        brand.footer && `页脚：${brand.footer}`,
        brand.logoPath ? 'Logo：已设置' : ''
    ].filter(Boolean);
    return parts.length ? parts.join('；') : '尚未设置团队品牌。';
}

module.exports = { load, save, clear, describe };
