// 用户自定义 Skill（对话里 @create-skill / @improve-skill 生成、或导入 SKILL 压缩包）与内置 Skill 的管理层。
// - 自定义 Skill 存在当前租户的 tools.db（agent_skills），按租户隔离；内置 Skill 仍是版本控制的 SKILL.md（agent-skills.js）。
// - 支持完善内置技能与自定义技能，完善覆盖前自动备份历史版本；支持查看历史版本并随时一键回退。
// - 内置 Skill 的改名、删除（隐藏）记在 agent_skill_overrides，不改动源文件，可随时恢复。
// - 对话加载时合并两者：@id 只在白名单（当前租户可见的 Skill）中匹配，不读取任何用户路径。
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { run, get, all, getDatabase } = require('./app-db');
const builtinSkills = require('./agent-skills');
const skillCatalogContract = require('./ai-skill-catalog-contract');
const skillFiles = require('./agent-skill-files');

const { ID_RE, MAX_SELECTED } = builtinSkills;
const LIMITS = {
    name: 80,
    description: 500,
    body: 60000,
    files: 200,
    fileBytes: 2 * 1024 * 1024,
    totalFileBytes: 5 * 1024 * 1024,
    archiveBytes: 5 * 1024 * 1024,
    promptFiles: 20000
};
const TEXT_FILE_RE = /\.(md|markdown|txt|py|js|mjs|cjs|ts|json|ya?ml|toml|ini|sh|bash|ps1|bat|csv|tsv|html?|css|xml|sql|r|rb|go|java|kt|swift|c|h|cpp|hpp|rs|php)$/i;

// 按数据库连接记录已建表（租户库被恢复或重建后会是新连接，重新检查）
const readyConnections = new WeakSet();

function httpError(message, statusCode = 400, code = 'SKILL_INVALID') {
    return Object.assign(new Error(message), { statusCode, code });
}

async function ensureReady() {
    const connection = getDatabase();
    if (readyConnections.has(connection)) return;
    await run(`CREATE TABLE IF NOT EXISTS agent_skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_en TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        description_en TEXT NOT NULL DEFAULT '',
        icon TEXT NOT NULL DEFAULT '✨',
        workspace INTEGER NOT NULL DEFAULT 0,
        body TEXT NOT NULL,
        files_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'chat',
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )`);
    await run(`CREATE TABLE IF NOT EXISTS agent_skill_overrides (
        id TEXT PRIMARY KEY,
        name TEXT,
        hidden INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
    )`);
    await run(`CREATE TABLE IF NOT EXISTS agent_skill_backups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        skill_id TEXT NOT NULL,
        name TEXT NOT NULL,
        name_en TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        description_en TEXT NOT NULL DEFAULT '',
        icon TEXT NOT NULL DEFAULT '✨',
        workspace INTEGER NOT NULL DEFAULT 0,
        body TEXT NOT NULL,
        files_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT ''
    )`);
    await run(`CREATE INDEX IF NOT EXISTS idx_skill_backups_skill_id ON agent_skill_backups(skill_id, created_at DESC)`);
    readyConnections.add(connection);
}

// ── SKILL.md 解析：兼容平台格式（name / name_en / description_en / workspace / icon）
//    与通用 Agent Skills 格式（name 为标识、description 可多行） ──
function parseFrontMatter(raw) {
    const text = String(raw || '').replace(/^﻿/, '');
    const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
    if (!match) return { fields: {}, body: text.trim() };
    const fields = {};
    const lines = match[1].split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
        const pair = lines[index].match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
        if (!pair) continue;
        const key = pair[1].toLowerCase().replace(/-/g, '_');
        let value = pair[2].trim();
        if (/^[>|][+-]?$/.test(value)) {
            const parts = [];
            while (index + 1 < lines.length && (/^\s+\S/.test(lines[index + 1]) || !lines[index + 1].trim())) parts.push(lines[++index].trim());
            value = parts.join(value.startsWith('>') ? ' ' : '\n').trim();
        }
        fields[key] = value.replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
    }
    return { fields, body: text.slice(match[0].length).trim() };
}

function slugify(value) {
    const slug = String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41);
    return /^[a-z]/.test(slug) ? slug.replace(/-+$/g, '') : '';
}

function clip(value, max) {
    return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** 把 SKILL.md 文本规范成 Skill 记录；fallbackId 用于没有可用标识的通用格式（取压缩包目录名等） */
function normalizeSkillMarkdown(raw, { fallbackId = '', overrides = {} } = {}) {
    const { fields, body } = parseFrontMatter(raw);
    if (!body) throw httpError('SKILL.md 缺少正文（技能的执行步骤）');
    if (body.length > LIMITS.body) throw httpError(`SKILL.md 正文超过 ${LIMITS.body} 字`);
    const id = slugify(overrides.id) || slugify(fields.id) || (ID_RE.test(String(fields.name || '').toLowerCase()) ? String(fields.name).toLowerCase() : '')
        || slugify(fallbackId) || slugify(fields.name_en) || `skill-${Date.now().toString(36)}`;
    if (!ID_RE.test(id)) throw httpError('技能标识只能使用小写英文、数字和连字符，并以字母开头');
    const name = clip(overrides.name || fields.name || fields.name_en || id, LIMITS.name);
    const nameEn = clip(overrides.nameEn || fields.name_en || fields.name || id, LIMITS.name);
    const description = clip(overrides.description || fields.description || fields.description_en || '', LIMITS.description);
    const descriptionEn = clip(overrides.descriptionEn || fields.description_en || fields.description || '', LIMITS.description);
    const icon = clip(overrides.icon || fields.icon || '✨', 8) || '✨';
    const workspace = String(overrides.workspace ?? fields.workspace ?? '').toLowerCase() === 'true';
    return { id, name, nameEn, description, descriptionEn, icon, workspace, body };
}

/** 解析 SKILL 压缩包：取最浅一层的 SKILL.md，同目录下的文本文件作为附带资料 */
// 技能包里的一个文件：文本类原样保存，其余（图片、表格、可执行文件等）按 base64 保存，落盘时还原
function packageFile(relative, buffer) {
    if (TEXT_FILE_RE.test(relative) && !buffer.includes(0)) {
        const content = buffer.toString('utf8');
        if (Buffer.from(content, 'utf8').equals(buffer)) return { path: relative, content };
    }
    return { path: relative, base64: buffer.toString('base64') };
}

async function parseSkillArchive(buffer, { archiveName = '' } = {}) {
    if (!buffer?.length) throw httpError('压缩包为空');
    if (buffer.length > LIMITS.archiveBytes) throw httpError(`SKILL 压缩包不能超过 ${LIMITS.archiveBytes / 1024 / 1024} MB`);
    let zip;
    try { zip = await JSZip.loadAsync(buffer); } catch { throw httpError('无法读取压缩包，请确认是 ZIP 格式'); }
    const entries = Object.values(zip.files).filter(entry => {
        const parts = entry.name.replace(/\\/g, '/').split('/').filter(Boolean);
        return !entry.dir && !parts.some(part => part === '__MACOSX' || part === '.DS_Store' || part.startsWith('._') || part === '..');
    });
    const skillEntry = entries.filter(entry => /(^|\/)skill\.md$/i.test(entry.name))
        .sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
    if (!skillEntry) throw httpError('压缩包里没有 SKILL.md，不是 SKILL 技能包', 400, 'SKILL_MD_MISSING');
    const root = skillEntry.name.replace(/\\/g, '/').replace(/[^/]*$/, '');
    const folder = root.split('/').filter(Boolean).pop() || String(archiveName).replace(/\.zip$/i, '');
    const files = [];
    let total = 0;
    let skipped = 0;
    for (const entry of entries) {
        const name = entry.name.replace(/\\/g, '/');
        if (entry === skillEntry || !name.startsWith(root)) continue;
        const relative = name.slice(root.length);
        const safe = skillFiles.safeRelative(relative);
        if (!safe || files.length >= LIMITS.files) { skipped += 1; continue; }
        const buffer = await entry.async('nodebuffer');
        if (buffer.length > LIMITS.fileBytes || total + buffer.length > LIMITS.totalFileBytes) { skipped += 1; continue; }
        total += buffer.length;
        files.push(packageFile(safe, buffer));
    }
    return { markdown: await skillEntry.async('string'), fallbackId: folder, files, skipped };
}

function inferCommandWorkspace({ source = '', body = '', files = [] } = {}) {
    if (source !== 'external') return false;
    const text = String(body || '');
    if (/\brun_command\b|```(?:bash|sh|zsh|shell|powershell|ps1|cmd)\b|(?:^|[\s`])(?:thcli|npx|npm|pnpm|yarn|python3?|pip|curl|wget|gh|kubectl|docker|git)\s+/im.test(text)) {
        return true;
    }
    if (/(?:可直接执行|可引导执行|命令行|终端执行)/.test(text)) return true;
    return Array.isArray(files) && files.some(file => /\.(?:sh|bash|ps1|py|mjs|cjs|js|ts)$/i.test(String(file?.path || '')));
}

function rowToSkill(row) {
    let files = [];
    try { files = JSON.parse(row.files_json || '[]'); } catch { files = []; }
    const source = row.source === 'builtin' ? 'chat' : row.source;
    return {
        id: row.id,
        name: row.name,
        nameEn: row.name_en || row.name,
        description: row.description,
        descriptionEn: row.description_en || row.description,
        icon: row.icon || '✨',
        workspace: Boolean(row.workspace) || inferCommandWorkspace({ source, body: row.body, files }),
        builtIn: false,
        customized: false,
        hidden: false,
        source,
        fileCount: files.length,
        createdBy: row.created_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        body: row.body,
        files
    };
}

async function overrides() {
    await ensureReady();
    const rows = await all('SELECT id, name, hidden FROM agent_skill_overrides');
    return new Map(rows.map(row => [row.id, row]));
}

async function listCustomRows() {
    await ensureReady();
    return all('SELECT * FROM agent_skills ORDER BY updated_at DESC, id ASC');
}

/** 当前租户的 Skill 目录（不含正文）。includeHidden 用于管理界面显示被停用（隐藏）的 Skill */
async function listAll({ includeHidden = false } = {}) {
    const [overrideMap, customRows] = await Promise.all([overrides(), listCustomRows()]);
    const customMap = new Map(customRows.map(row => [row.id, row]));
    const builtins = builtinSkills.list().map(meta => {
        const override = overrideMap.get(meta.id);
        const custom = customMap.get(meta.id);
        const isCustomized = Boolean(custom);
        let fileCount = 0;
        if (custom) {
            try { fileCount = JSON.parse(custom.files_json || '[]').length; } catch { fileCount = 0; }
        }
        return {
            ...meta,
            name: custom?.name || override?.name || meta.name,
            nameEn: custom?.name_en || meta.nameEn,
            description: custom?.description || meta.description,
            descriptionEn: custom?.description_en || meta.descriptionEn,
            icon: custom?.icon || meta.icon,
            workspace: custom ? Boolean(custom.workspace) : meta.workspace,
            builtIn: true,
            customized: isCustomized,
            hidden: Boolean(override?.hidden),
            renamed: Boolean(override?.name || custom?.name),
            fileCount,
            updatedAt: custom?.updated_at || ''
        };
    });
    // 非内置的自定义技能
    const customs = customRows.filter(row => !builtinSkills.builtin(row.id)).map(row => {
        const { body, files, ...meta } = rowToSkill(row);
        return { ...meta, hidden: Boolean(overrideMap.get(row.id)?.hidden) };
    });
    return [...builtins, ...customs].filter(item => includeHidden || !item.hidden);
}

// Team-owned skills stay local. Shared skills always use the administrator's current content.
async function publishedSkill(id, { includeClosed = false } = {}) {
    const { hasEntryAccess } = require('./tool-distribution');
    const { DEFAULT_TENANT_ID, runWithTenant } = require('./tenant-context');
    if (!includeClosed && !await hasEntryAccess(`skill:${id}`)) return null;
    return runWithTenant(DEFAULT_TENANT_ID, async () => (await listAll()).find(item => item.id === id) || null);
}

async function installSharedGrant(snapshot, { targetId, sourceId, grantId, shareId, owner, user } = {}) {
    await ensureReady();
    const skill = normalizeSkillMarkdown(snapshot.markdown, { fallbackId: targetId || sourceId, overrides: { id: targetId || sourceId } });
    const files = Array.isArray(snapshot.files) ? snapshot.files : [];
    const now = new Date().toISOString();
    const existing = await getCustom(skill.id);
    const bodyHash = require('crypto').createHash('sha1').update(String(skill.body || '')).digest('hex');
    if (existing) {
        await createBackup(skill.id, { createdBy: user?.username || owner || '', summary: '导入共享技能前备份' }).catch(() => {});
    }
    await run(`INSERT INTO agent_skills (id, name, name_en, description, description_en, icon, workspace, body, files_json, source, created_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'shared-grant', ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET name = excluded.name, name_en = excluded.name_en, description = excluded.description,
                   description_en = excluded.description_en, icon = excluded.icon, workspace = excluded.workspace, body = excluded.body,
                   files_json = excluded.files_json, source = 'shared-grant', updated_at = excluded.updated_at`,
    [skill.id, skill.name, skill.nameEn, skill.description, skill.descriptionEn, skill.icon || '✨', skill.workspace ? 1 : 0, skill.body, JSON.stringify(files), owner || '', existing?.createdAt || now, now]);
    await require('./tool-distribution').setPersonalEntry(user, `skill:${skill.id}`, {
        grant: true, grantId, grantShareId: shareId, grantSourceId: sourceId, grantOwner: owner || '', grantBodyHash: bodyHash, grantModified: false
    });
    return getSkill(skill.id);
}

async function listForUser(user, { includeHidden = false } = {}) {
    if (!user) return listAll({ includeHidden });
    const { isSuperAdmin } = require('../middleware/auth');
    const { allowedEntries, personalEntries } = require('./tool-distribution');
    const { DEFAULT_TENANT_ID, getTenantId, runWithTenant } = require('./tenant-context');
    const allowed = await allowedEntries();
    if (isSuperAdmin(user)) {
        return (await listAll({ includeHidden })).map(item => ({ ...item, sharedAccess: allowed.has(`skill:${item.id}`) }));
    }
    const tenantId = getTenantId();
    const preferences = await personalEntries(user);
    const local = tenantId === DEFAULT_TENANT_ID ? [] : await listAll({ includeHidden: true });
    const isWelinkChannelAdmin = tenantId === DEFAULT_TENANT_ID && user?.role === 'admin' && /^welink(?:-group)?:/.test(String(user.username || ''));
    const sha1 = value => require('crypto').createHash('sha1').update(String(value || '')).digest('hex');
    const rawOwn = local.filter(item => !item.builtIn && !preferences.get(`skill:${item.id}`)?.origin);
    const own = [];
    for (const item of rawOwn) {
        const prefs = preferences.get(`skill:${item.id}`) || {};
        if (prefs.grant) {
            const customRow = await getCustom(item.id);
            const modified = Boolean(prefs.grantModified) || (prefs.grantBodyHash && customRow && sha1(customRow.body) !== prefs.grantBodyHash);
            // 后续超管把同名技能设为全员开放：未本地魔改的导入副本自动让位于官方全员开放版，避免重名冲突
            if (!modified && allowed.has(`skill:${item.id}`)) continue;
            own.push({
                ...item,
                sharedGrant: true,
                grantShareId: prefs.grantShareId || '',
                grantOwner: prefs.grantOwner || '',
                grantModified: modified,
                ...(modified && allowed.has(`skill:${item.id}`) ? { sharedGrantConflict: 'local_modified_vs_public' } : {})
            });
        } else {
            own.push(item);
        }
    }
    const ids = new Set(own.map(item => item.id));
    const copies = new Map(local.map(item => [item.id, item]));
    const grantedScoped = await require('./shared-conversations').grantedSkillMemberships(tenantId, user.username).catch(() => []);
    const grantedScopedIds = new Set(grantedScoped.filter(g => g.mode === 'scoped-builtin' || g.mode === 'scoped-platform').map(g => g.skill_id));
    const grantMetaById = new Map(grantedScoped.map(g => [g.skill_id, g]));
    const shared = await runWithTenant(DEFAULT_TENANT_ID, listAll);
    return [...own.filter(item => includeHidden || !item.hidden), ...shared.flatMap(item => {
        const prefs = preferences.get(`skill:${item.id}`) || {};
        const hidden = Boolean(prefs.hidden);
        const isPublic = allowed.has(`skill:${item.id}`);
        const viaGrant = !isPublic && grantedScopedIds.has(item.id);
        const canUseSkill = isPublic || viaGrant || (isWelinkChannelAdmin && item.id === 'welink-office');
        if (ids.has(item.id) || !canUseSkill || (hidden && !includeHidden)) return [];
        const personal = prefs.fork && prefs.baseRevision === (item.updatedAt || '') && copies.get(item.id);
        const gMeta = viaGrant ? grantMetaById.get(item.id) : null;
        return [{ ...item, ...(personal || {}), name: prefs.name || (personal || item).name, nameEn: prefs.name || (personal || item).nameEn,
            shared: true, personal: Boolean(personal), hidden, sharedAccess: isPublic,
            ...(viaGrant ? { sharedGrant: true, grantShareId: gMeta?.share_id || '', grantOwner: gMeta?.approver || '' } : {}) }];
    })];
}

async function withSkillForUser(id, user, task) {
    const skill = (await listForUser(user)).find(item => item.id === id);
    if (!skill) return null;
    const { DEFAULT_TENANT_ID, runWithTenant } = require('./tenant-context');
    return skill.shared && !skill.personal ? runWithTenant(DEFAULT_TENANT_ID, () => task(skill)) : task(skill);
}

async function preparePersonalSkill(id, user) {
    if (!user || require('../middleware/auth').isSuperAdmin(user)) return null;
    const { DEFAULT_TENANT_ID, getTenantId } = require('./tenant-context');
    if (getTenantId() === DEFAULT_TENANT_ID) throw httpError('不能在系统空间中修改技能', 403);
    const { personalEntry, setPersonalEntry } = require('./tool-distribution');
    const key = `skill:${id}`;
    const prefs = await personalEntry(user, key);
    const base = await publishedSkill(id);
    if (!base) {
        if (prefs.origin || builtinSkills.builtin(id)) throw httpError('技能未开放', 403);
        return null;
    }
    const local = await getCustom(id);
    if (local && !base.builtIn && !prefs.origin) return null;
    await setPersonalEntry(user, key, { origin: true });
    return () => setPersonalEntry(user, key, { fork: true, hidden: false, baseRevision: base.updatedAt || '' });
}

function toPublicationSnapshot(skill, files = []) {
    return { id: skill.id, name: skill.name, markdown: skillMarkdown(skill, skill.body), files };
}

async function publicationSnapshot(id, user) {
    if (!user || require('../middleware/auth').isSuperAdmin(user)) return null;
    const skill = (await listForUser(user)).find(item => item.id === id);
    if (!skill || (skill.shared && !skill.personal)) return null;
    const local = await getSkill(id);
    if (!local) return null;
    return { id: local.id, name: local.name, markdown: local.markdown, files: local.files || [] };
}

async function publishSnapshot(snapshot, createdBy) {
    const { DEFAULT_TENANT_ID, runWithTenant } = require('./tenant-context');
    return runWithTenant(DEFAULT_TENANT_ID, async () => {
        const current = await getSkill(snapshot.id);
        const candidate = normalizeSkillMarkdown(snapshot.markdown);
        if (candidate.id !== snapshot.id) throw httpError('技能发布标识不一致');
        if (!current || current.body !== candidate.body || current.name !== candidate.name
            || current.description !== candidate.description || current.nameEn !== candidate.nameEn
            || current.descriptionEn !== candidate.descriptionEn || Boolean(current.workspace) !== Boolean(candidate.workspace)
            || current.icon !== candidate.icon || JSON.stringify(current.files || []) !== JSON.stringify(snapshot.files || [])) {
            await saveSkill(candidate, { files: snapshot.files, source: 'published', createdBy, overwrite: true });
        }
        await require('./tool-distribution').setEntryAccess(`skill:${snapshot.id}`, true);
    });
}

/** 删除自定义 Skill 行（转为内置后调用），同时清掉同标识的内置覆盖记录 */
async function deleteRows(id) {
    await ensureReady();
    const cleanId = String(id || '').toLowerCase();
    await run('DELETE FROM agent_skills WHERE id = ?', [cleanId]);
    await run('DELETE FROM agent_skill_overrides WHERE id = ?', [cleanId]);
    skillFiles.remove(cleanId);
}

/** 以给定内容写入自定义 Skill（取消内置后调用），不做内置标识冲突检查 */
async function insertDemoted(skill, files, createdBy = '') {
    await ensureReady();
    const now = new Date().toISOString();
    await run(`INSERT OR REPLACE INTO agent_skills (id, name, name_en, description, description_en, icon, workspace, body, files_json, source, created_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'chat', ?, ?, ?)`,
    [skill.id, skill.name, skill.nameEn, skill.description, skill.descriptionEn, skill.icon || '✨', skill.workspace ? 1 : 0, skill.body, JSON.stringify(files || []), createdBy, now, now]);
}

async function getCustom(id) {
    await ensureReady();
    const row = await get('SELECT * FROM agent_skills WHERE id = ?', [String(id || '').toLowerCase()]);
    return row ? rowToSkill(row) : null;
}

/** 获取完整技能详情（支持内置技能、自定义技能以及被完善自定义的内置技能） */
async function getSkill(id) {
    await ensureReady();
    const cleanId = String(id || '').toLowerCase();
    const builtin = builtinSkills.builtin(cleanId);
    const custom = await getCustom(cleanId);
    if (!builtin && !custom) return null;
    if (builtin) {
        const override = (await overrides()).get(cleanId);
        if (custom) {
            return {
                ...custom,
                builtIn: true,
                customized: true,
                originalName: builtin.meta.name,
                originalBody: builtin.body,
                markdown: skillMarkdown(custom, custom.body)
            };
        }
        const meta = { ...builtin.meta, name: override?.name || builtin.meta.name };
        return {
            ...meta,
            builtIn: true,
            customized: false,
            source: 'builtin',
            body: builtin.body,
            files: [],
            fileCount: 0,
            markdown: skillMarkdown(meta, builtin.body)
        };
    }
    return {
        ...custom,
        builtIn: false,
        customized: false,
        markdown: skillMarkdown(custom, custom.body)
    };
}

const MAX_BACKUPS_PER_SKILL = 10;

/** 备份当前技能状态到 agent_skill_backups（只留最近 10 份） */
async function createBackup(skillId, { createdBy = '', summary = '' } = {}) {
    await ensureReady();
    const cleanId = String(skillId || '').toLowerCase();
    const current = await getSkill(cleanId);
    if (!current) throw httpError('技能不存在，无法备份', 404, 'SKILL_NOT_FOUND');
    const now = new Date().toISOString();
    const res = await run(
        `INSERT INTO agent_skill_backups (skill_id, name, name_en, description, description_en, icon, workspace, body, files_json, source, created_by, created_at, summary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [cleanId, current.name, current.nameEn || current.name, current.description || '', current.descriptionEn || '', current.icon || '✨',
         current.workspace ? 1 : 0, current.body || '', JSON.stringify(current.files || []), current.source || '', createdBy, now, summary || '技能备份']
    );
    // 每个技能最多保留最近 10 份（与基座 Web 版一致），更早的自动清掉
    await run(`DELETE FROM agent_skill_backups WHERE skill_id = ? AND id NOT IN (
        SELECT id FROM agent_skill_backups WHERE skill_id = ? ORDER BY created_at DESC, id DESC LIMIT ?)`, [cleanId, cleanId, MAX_BACKUPS_PER_SKILL]);
    return { id: res?.lastID, skillId: cleanId, createdAt: now, summary: summary || '技能备份' };
}

/** 获取某技能的所有历史备份列表（按时间倒序） */
async function listBackups(skillId) {
    await ensureReady();
    const cleanId = String(skillId || '').toLowerCase();
    const rows = await all(
        `SELECT id, skill_id, name, name_en, description, description_en, icon, workspace, files_json, source, created_by, created_at, summary
         FROM agent_skill_backups WHERE skill_id = ? ORDER BY created_at DESC, id DESC`,
        [cleanId]
    );
    return rows.map(r => ({
        id: r.id,
        skillId: r.skill_id,
        name: r.name,
        nameEn: r.name_en,
        description: r.description,
        descriptionEn: r.description_en,
        icon: r.icon,
        workspace: Boolean(r.workspace),
        fileCount: (() => { try { return JSON.parse(r.files_json || '[]').length; } catch { return 0; } })(),
        source: r.source,
        createdBy: r.created_by,
        createdAt: r.created_at,
        summary: r.summary
    }));
}

/** 获取某个备份的完整内容 */
async function getBackup(skillId, backupId) {
    await ensureReady();
    const cleanId = String(skillId || '').toLowerCase();
    const row = await get(
        `SELECT * FROM agent_skill_backups WHERE skill_id = ? AND id = ?`,
        [cleanId, Number(backupId)]
    );
    if (!row) throw httpError('备份记录不存在', 404, 'BACKUP_NOT_FOUND');
    let files = [];
    try { files = JSON.parse(row.files_json || '[]'); } catch { files = []; }
    return {
        id: row.id,
        skillId: row.skill_id,
        name: row.name,
        nameEn: row.name_en,
        description: row.description,
        descriptionEn: row.description_en,
        icon: row.icon,
        workspace: Boolean(row.workspace),
        body: row.body,
        files,
        source: row.source,
        createdBy: row.created_by,
        createdAt: row.created_at,
        summary: row.summary,
        markdown: skillMarkdown({
            id: row.skill_id,
            name: row.name,
            nameEn: row.name_en,
            description: row.description,
            descriptionEn: row.description_en,
            icon: row.icon,
            workspace: Boolean(row.workspace)
        }, row.body)
    };
}

/** 回退技能到指定备份版本，回退前先自动备份当前版本以便恢复 */
async function rollback(skillId, backupId, { createdBy = '' } = {}) {
    await ensureReady();
    const cleanId = String(skillId || '').toLowerCase();
    const targetBackup = await getBackup(cleanId, backupId);
    if (!targetBackup) throw httpError('备份记录不存在', 404, 'BACKUP_NOT_FOUND');
    const current = await getSkill(cleanId);
    if (current) {
        await createBackup(cleanId, { createdBy, summary: `回退到备份 #${backupId} 前自动备份` });
    }
    const now = new Date().toISOString();
    await run(
        `INSERT INTO agent_skills (id, name, name_en, description, description_en, icon, workspace, body, files_json, source, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'rollback', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, name_en = excluded.name_en, description = excluded.description,
             description_en = excluded.description_en, icon = excluded.icon, workspace = excluded.workspace, body = excluded.body,
             files_json = excluded.files_json, source = excluded.source, updated_at = excluded.updated_at`,
        [cleanId, targetBackup.name, targetBackup.nameEn, targetBackup.description, targetBackup.descriptionEn, targetBackup.icon,
         targetBackup.workspace ? 1 : 0, targetBackup.body, JSON.stringify(targetBackup.files || []), createdBy, targetBackup.createdAt || now, now]
    );
    await run('UPDATE agent_skill_overrides SET hidden = 0 WHERE id = ?', [cleanId]);
    return getSkill(cleanId);
}

/** 内置技能恢复为初始版本（清除租户覆盖），清除前自动备份 */
async function resetToBuiltin(id, { createdBy = '' } = {}) {
    await ensureReady();
    const cleanId = String(id || '').toLowerCase();
    if (!builtinSkills.builtin(cleanId)) throw httpError('不是内置技能', 400, 'NOT_BUILTIN');
    const custom = await getCustom(cleanId);
    if (custom) {
        await createBackup(cleanId, { createdBy, summary: '恢复内置初始版本前自动备份' });
        await run('DELETE FROM agent_skills WHERE id = ?', [cleanId]);
        skillFiles.remove(cleanId);
    }
    await run('DELETE FROM agent_skill_overrides WHERE id = ?', [cleanId]);
    return getSkill(cleanId);
}

async function saveSkill(skill, { files: incomingFiles, source = 'chat', createdBy = '', overwrite = false } = {}) {
    await ensureReady();
    const cleanId = skill.id;
    const isBuiltin = Boolean(builtinSkills.builtin(cleanId));
    const existingCustom = await getCustom(cleanId);
    // Saving only SKILL.md text (save_skill / @improve-skill / single-file upload) must keep the
    // package's scripts and data; only an explicit file list (archive import, publish) replaces them.
    const files = Array.isArray(incomingFiles) ? incomingFiles : (existingCustom?.files || []);

    // 未指定 overwrite 时做冲突检查
    if (isBuiltin && !overwrite) {
        throw httpError(`@${skill.id} 是内置技能的标识，请换一个`, 409, 'SKILL_ID_RESERVED');
    }
    if (existingCustom && !overwrite) {
        throw httpError(`已存在技能 @${skill.id}`, 409, 'SKILL_EXISTS');
    }

    // 覆盖/完善已有技能前，自动备份原有版本
    if (isBuiltin || existingCustom) {
        await createBackup(cleanId, {
            createdBy,
            summary: existingCustom ? '完善技能前自动备份' : '完善技能前自动备份（内置初始版本）'
        });
    }

    const now = new Date().toISOString();
    await run(`INSERT INTO agent_skills (id, name, name_en, description, description_en, icon, workspace, body, files_json, source, created_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET name = excluded.name, name_en = excluded.name_en, description = excluded.description,
                   description_en = excluded.description_en, icon = excluded.icon, workspace = excluded.workspace, body = excluded.body,
                   files_json = excluded.files_json, source = excluded.source, updated_at = excluded.updated_at`,
    [skill.id, skill.name, skill.nameEn, skill.description, skill.descriptionEn, skill.icon, skill.workspace ? 1 : 0, skill.body,
        JSON.stringify(files), isBuiltin ? 'override' : source, createdBy, existingCustom?.createdAt || now, now]);

    await run('UPDATE agent_skill_overrides SET hidden = 0 WHERE id = ?', [cleanId]); // 重新保存就等于启用

    const saved = await getCustom(skill.id);
    const { body, files: savedFiles, ...meta } = saved;
    return { ...meta, builtIn: isBuiltin, customized: isBuiltin };
}

/** 对话里 @create-skill / @improve-skill 生成的 SKILL.md 文本，或用户上传的单个 SKILL.md */
async function createFromMarkdown(markdown, options = {}) {
    const fallbackId = String(options.fileName || '').replace(/\.md$/i, '').replace(/(^|[-_.])skill$/i, '');
    const skill = normalizeSkillMarkdown(markdown, { fallbackId, overrides: options.overrides || {} });
    const finish = await preparePersonalSkill(skill.id, options.user);
    const result = await saveSkill(skill, { source: options.source || 'chat', createdBy: options.createdBy, overwrite: options.overwrite });
    if (finish) await finish();
    return result;
}

/** 导入 SKILL 压缩包；overrides 来自导入对话框中用户修改过的名称、简介 */
async function importArchive(buffer, options = {}) {
    const parsed = await parseSkillArchive(buffer, { archiveName: options.archiveName });
    const skill = normalizeSkillMarkdown(parsed.markdown, { fallbackId: parsed.fallbackId, overrides: options.overrides || {} });
    const finish = await preparePersonalSkill(skill.id, options.user);
    const meta = await saveSkill(skill, { files: parsed.files, source: 'import', createdBy: options.createdBy, overwrite: options.overwrite });
    if (finish) await finish();
    return { ...meta, skippedFiles: parsed.skipped };
}

// ── 外部生成的技能收录 ──
// 智能体运行的命令（如 thcli +connect、某些 CLI 的 skills install）会把 SKILL.md 写进本机各 AI 工具的技能目录。
// 这里把命令期间新出现 / 更新的技能复制进平台技能库（source = 'external'），统一由平台管理、可 @ 引用；
// 不引用外部路径，外部目录之后被删改不影响平台里的副本。用户自己建的同名技能不覆盖。
const EXTERNAL_SKILL_DIRS = ['.claude/skills', '.agents/skills', '.codex/skills', '.cursor/skills', '.codebuddy/skills', '.openclaw/skills', '.gemini/skills', '.workbuddy/skills', '.trae/skills', '.kimi/skills', '.config/opencode/skills'];

function readSkillFolder(dir) {
    const fs = require('fs');
    const path = require('path');
    const files = [];
    let total = 0;
    const walk = (current, depth) => {
        if (depth > 3 || files.length >= LIMITS.files) return;
        let entries = [];
        try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__pycache__') continue;
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) { walk(full, depth + 1); continue; }
            const relative = path.relative(dir, full).split(path.sep).join('/');
            if (relative.toLowerCase() === 'skill.md' || !skillFiles.safeRelative(relative) || files.length >= LIMITS.files) continue;
            let buffer;
            try { if (fs.statSync(full).size > LIMITS.fileBytes) continue; buffer = fs.readFileSync(full); } catch { continue; }
            if (total + buffer.length > LIMITS.totalFileBytes) continue;
            total += buffer.length;
            files.push(packageFile(relative, buffer));
        }
    };
    walk(dir, 0);
    return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** 收录 since（毫秒时间戳）之后在本机技能目录里新建或更新的技能；返回 { added, updated } 的技能标识 */
async function captureExternalSkills({ since = 0, home = require('os').homedir(), createdBy = '' } = {}) {
    const fs = require('fs');
    const path = require('path');
    const found = new Map(); // 同一技能常被注入到多个工具目录，按文件夹名去重，取最新的一份
    for (const relative of EXTERNAL_SKILL_DIRS) {
        const root = path.join(home, relative);
        let entries = [];
        try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
        for (const entry of entries) {
            if (entry.name.startsWith('.')) continue;
            const dir = path.join(root, entry.name);
            const file = path.join(dir, 'SKILL.md');
            let stat;
            try { stat = fs.statSync(file); } catch { continue; }
            if (!stat.isFile() || stat.mtimeMs < since) continue;
            const previous = found.get(entry.name);
            if (!previous || previous.mtimeMs < stat.mtimeMs) found.set(entry.name, { dir, file, mtimeMs: stat.mtimeMs });
        }
    }
    const added = [];
    const updated = [];
    for (const [folder, item] of found) {
        try {
            const raw = fs.readFileSync(item.file, 'utf8');
            const parsedFront = parseFrontMatter(raw);
            const skill = normalizeSkillMarkdown(raw, { fallbackId: folder });
            if (builtinSkills.builtin(skill.id)) continue;
            const existing = await getCustom(skill.id);
            if (existing && existing.source !== 'external') continue; // 用户自己创建 / 导入的同名技能不动
            const files = readSkillFolder(item.dir);
            if (!Object.prototype.hasOwnProperty.call(parsedFront.fields, 'workspace')) {
                skill.workspace = inferCommandWorkspace({ source: 'external', body: skill.body, files });
            }
            if (existing && existing.body === skill.body && JSON.stringify(existing.files || []) === JSON.stringify(files)
                && existing.description === skill.description && existing.name === skill.name
                && Boolean(existing.workspace) === Boolean(skill.workspace)) continue;
            await saveSkill(skill, { files, source: 'external', createdBy, overwrite: Boolean(existing) });
            (existing ? updated : added).push(skill.id);
        } catch { /* 格式不对的 SKILL.md 跳过 */ }
    }
    return { added, updated };
}

/** 导入前预览：返回识别出的标识与名称，供导入对话框预填，不写库 */
async function previewArchive(buffer, { archiveName = '' } = {}) {
    const parsed = await parseSkillArchive(buffer, { archiveName });
    const skill = normalizeSkillMarkdown(parsed.markdown, { fallbackId: parsed.fallbackId });
    const { body, ...meta } = skill;
    return { ...meta, fileCount: parsed.files.length, skippedFiles: parsed.skipped, exists: Boolean(await getCustom(skill.id)), reserved: Boolean(builtinSkills.builtin(skill.id)) };
}

/** 单个 SKILL.md 文件的预览；文件名（去掉 SKILL 字样）作为没有标识时的备选 */
async function previewMarkdown(markdown, { fileName = '' } = {}) {
    const fallbackId = String(fileName).replace(/\.md$/i, '').replace(/(^|[-_.])skill$/i, '');
    const skill = normalizeSkillMarkdown(markdown, { fallbackId });
    const { body, ...meta } = skill;
    return { ...meta, fileCount: 0, skippedFiles: 0, exists: Boolean(await getCustom(skill.id)), reserved: Boolean(builtinSkills.builtin(skill.id)) };
}

async function rename(id, name) {
    await ensureReady();
    const cleanId = String(id || '').toLowerCase();
    const cleanName = clip(name, LIMITS.name);
    if (!cleanName) throw httpError('名称不能为空');
    const now = new Date().toISOString();
    if (builtinSkills.builtin(cleanId)) {
        await run(`INSERT INTO agent_skill_overrides (id, name, hidden, updated_at) VALUES (?, ?, 0, ?)
                   ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`, [cleanId, cleanName, now]);
        return true;
    }
    const result = await run('UPDATE agent_skills SET name = ?, updated_at = ? WHERE id = ?', [cleanName, now, cleanId]);
    if (!result?.changes) throw httpError('技能不存在', 404, 'SKILL_NOT_FOUND');
    return true;
}

/** 自定义 Skill 直接删除；内置 Skill 只是隐藏，若有自定义修改则恢复内置并备份 */
async function remove(id) {
    await ensureReady();
    const cleanId = String(id || '').toLowerCase();
    const now = new Date().toISOString();
    if (builtinSkills.builtin(cleanId)) {
        const custom = await getCustom(cleanId);
        if (custom) {
            await createBackup(cleanId, { summary: '删除自定义修改前备份' });
            await run('DELETE FROM agent_skills WHERE id = ?', [cleanId]);
            skillFiles.remove(cleanId);
            return { builtIn: true, revertedCustomization: true };
        }
        await run(`INSERT INTO agent_skill_overrides (id, name, hidden, updated_at) VALUES (?, NULL, 1, ?)
                   ON CONFLICT(id) DO UPDATE SET hidden = 1, updated_at = excluded.updated_at`, [cleanId, now]);
        return { builtIn: true, hidden: true };
    }
    const existing = await getCustom(cleanId);
    if (existing) {
        await createBackup(cleanId, { summary: '删除技能前备份' });
    }
    const result = await run('DELETE FROM agent_skills WHERE id = ?', [cleanId]);
    if (!result?.changes) throw httpError('技能不存在', 404, 'SKILL_NOT_FOUND');
    await run('DELETE FROM agent_skill_overrides WHERE id = ?', [cleanId]); // 停用记录一起清掉，免得以后同名技能一建好就是停用的
    skillFiles.remove(cleanId);
    return { builtIn: false };
}

/** 启用 / 停用一个 Skill：停用后对话里选不到、模型也不会自己加载，内容原样保留。团队里的共享 Skill 只影响本团队。 */
async function setEnabled(id, enabled, user) {
    await ensureReady();
    const cleanId = String(id || '').toLowerCase();
    const item = (await listForUser(user, { includeHidden: true })).find(entry => entry.id === cleanId);
    if (!item) throw httpError('技能不存在', 404, 'SKILL_NOT_FOUND');
    if (item.shared) await require('./tool-distribution').setPersonalEntry(user, `skill:${cleanId}`, { hidden: !enabled });
    else await run(`INSERT INTO agent_skill_overrides (id, name, hidden, updated_at) VALUES (?, NULL, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET hidden = excluded.hidden, updated_at = excluded.updated_at`, [cleanId, enabled ? 0 : 1, new Date().toISOString()]);
    return { id: cleanId, enabled };
}

async function restoreBuiltins() {
    await ensureReady();
    const result = await run('UPDATE agent_skill_overrides SET hidden = 0, name = NULL');
    return result?.changes || 0;
}

function skillMarkdown(meta, body) {
    const line = (key, value) => `${key}: ${String(value ?? '').replace(/\r?\n/g, ' ')}`;
    return ['---', line('id', meta.id), line('name', meta.name), line('name_en', meta.nameEn || meta.name), line('description', meta.description),
        line('description_en', meta.descriptionEn || meta.description || meta.nameEn || meta.name), line('icon', meta.icon || '✨'), line('workspace', meta.workspace ? 'true' : 'false'), '---', '', (body || '').trim(), ''].join('\n');
}

/** 下载为标准 SKILL 压缩包：<id>/SKILL.md + 附带文件，可再次导入 */
async function exportZip(id) {
    const cleanId = String(id || '').toLowerCase();
    const zip = new JSZip();
    const folder = zip.folder(cleanId);
    const builtin = builtinSkills.builtin(cleanId);
    const custom = await getCustom(cleanId);
    if (builtin) {
        if (custom) {
            folder.file('SKILL.md', skillMarkdown(custom, custom.body));
            custom.files.forEach(file => folder.file(file.path, skillFiles.isBinary(file) ? skillFiles.bytesOf(file) : file.content));
        } else {
            const override = (await overrides()).get(cleanId);
            folder.file('SKILL.md', skillMarkdown({ ...builtin.meta, name: override?.name || builtin.meta.name }, builtin.body));
        }
    } else {
        if (!custom) throw httpError('技能不存在', 404, 'SKILL_NOT_FOUND');
        folder.file('SKILL.md', skillMarkdown(custom, custom.body));
        custom.files.forEach(file => folder.file(file.path, skillFiles.isBinary(file) ? skillFiles.bytesOf(file) : file.content));
    }
    return { buffer: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), filename: `${cleanId}.zip` };
}

// 一个技能在系统提示中的段落：自定义正文优先（含附带文件，受 promptFiles 预算限制），否则用内置正文
async function skillSection(item, tenantId = require('./tenant-context').getTenantId()) {
    if (item.shared && !item.personal) {
        const { DEFAULT_TENANT_ID, runWithTenant } = require('./tenant-context');
        return runWithTenant(DEFAULT_TENANT_ID, () => skillSection({ ...item, shared: false }, tenantId));
    }
    const custom = await getCustom(item.id);
    if (item.builtIn && !custom) return `### @${item.id}\n${builtinSkills.builtin(item.id).body}`;
    if (!custom) return '';
    let section = `### @${item.id}\n${custom.body}`;
    let budget = LIMITS.promptFiles;
    const inlined = new Set();
    for (const file of custom.files) {
        if (skillFiles.isBinary(file)) continue;
        if (file.content.length > budget) break;
        budget -= file.content.length;
        inlined.add(file.path);
        section += `\n\n#### 附带文件：${file.path}\n\`\`\`\n${file.content}\n\`\`\``;
    }
    return section + packageNote(custom, inlined, tenantId);
}

const sizeText = bytes => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

// 技能包落到调用方团队的用户空间，并告诉模型目录在哪、里面有什么、怎么读和怎么执行
function packageNote(custom, inlined, tenantId) {
    if (!custom.files.length) { skillFiles.remove(custom.id, tenantId); return ''; }
    let dir = '';
    try { dir = skillFiles.sync(custom.id, { markdown: skillMarkdown(custom, custom.body), files: custom.files }, tenantId); } catch { return ''; }
    const lines = skillFiles.publicFiles(custom.files).map(file => `- ${file.path}（${file.binary ? '二进制，' : ''}${sizeText(file.size)}${inlined.has(file.path) ? '，内容已在上方' : ''}）`);
    return `\n\n#### 技能包目录\n本技能的全部文件已原样放在：${dir}\n${lines.join('\n')}\n`
        + `需要上方没有给出的文件内容时，调用 load_skill（id 填 ${custom.id}，file 填清单里的路径）读取；`
        + `要运行其中的脚本时，用命令工具在该目录下执行，例如 cd "${dir}" && python3 scripts/xxx.py。脚本读写数据用自己目录下的相对路径，不要改动包内文件。`;
}

function listBuiltinPackageFiles(dir, rel = '') {
    const out = [];
    const base = rel ? path.join(dir, rel) : dir;
    let entries = [];
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return out; }
    for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
        const full = path.join(dir, nextRel);
        if (entry.isDirectory()) {
            out.push(...listBuiltinPackageFiles(dir, nextRel));
        } else if (entry.isFile() && nextRel.toLowerCase() !== 'skill.md') {
            try {
                const stat = fs.statSync(full);
                const ext = path.extname(entry.name);
                const binary = !TEXT_FILE_RE.test(ext) && ext !== '';
                out.push({ path: nextRel.replace(/\\/g, '/'), size: stat.size, binary });
            } catch { /* ignore unreadable */ }
        }
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
}

function readBuiltinPackageFile(id, filePath) {
    const builtin = builtinSkills.builtin(id);
    if (!builtin?.dir) return { missing: true, files: [] };
    const files = listBuiltinPackageFiles(builtin.dir).map(f => f.path);
    const wanted = skillFiles.safeRelative(filePath);
    if (!wanted || wanted.toLowerCase() === 'skill.md') return { missing: true, files };
    const rootReal = fs.realpathSync(builtin.dir);
    const abs = path.resolve(rootReal, wanted);
    if (!abs.startsWith(rootReal + path.sep)) return { missing: true, files };
    let stat;
    try {
        const lstat = fs.lstatSync(abs);
        if (lstat.isSymbolicLink()) return { missing: true, files };
        stat = fs.statSync(abs);
    } catch {
        return { missing: true, files };
    }
    if (!stat.isFile()) return { missing: true, files };
    const ext = path.extname(abs);
    if (ext && !TEXT_FILE_RE.test(ext)) {
        return { path: wanted, binary: true, location: abs };
    }
    const content = fs.readFileSync(abs, 'utf8');
    return { path: wanted, content: content.slice(0, LIMITS.body), truncated: content.length > LIMITS.body, location: abs };
}

/** load_skill 带 file 参数：读取技能包里的一个文件（文本直接返回，二进制给出硬盘路径） */
async function readPackageFile(id, user, filePath, tenantId = require('./tenant-context').getTenantId()) {
    const cleanId = String(id || '').toLowerCase();
    const item = (await listForUser(user)).find(entry => entry.id === cleanId);
    if (!item) return null;
    const read = async () => getCustom(cleanId);
    const custom = item.shared && !item.personal
        ? await require('./tenant-context').runWithTenant(require('./tenant-context').DEFAULT_TENANT_ID, read) : await read();
    if (!custom && item.builtIn) {
        return readBuiltinPackageFile(cleanId, filePath);
    }
    const wanted = skillFiles.safeRelative(filePath);
    const file = custom?.files.find(entry => entry.path === wanted);
    if (!file) return { missing: true, files: (custom?.files || []).map(entry => entry.path) };
    const dir = skillFiles.sync(cleanId, { markdown: skillMarkdown(custom, custom.body), files: custom.files }, tenantId);
    if (skillFiles.isBinary(file)) return { path: wanted, binary: true, location: path.join(dir, wanted) };
    return { path: wanted, content: file.content.slice(0, LIMITS.body), truncated: file.content.length > LIMITS.body, location: path.join(dir, wanted) };
}

// 只影响对话能力推荐；管理列表仍保留未启用的技能，方便配置与维护。
async function unavailableReason(id) {
    if (id === 'netcare-data') {
        const config = await require('./digital-human/config-repository').getConfig();
        return config.enabled ? '' : 'NetCare 数据连接尚未启用；如需查询，请到「全局设置 › 频道对接 › 数字人」配置并启用。平台已入库的 SQLite 数据仍可正常查询。';
    }
    if (id === 'wechat-vault') {
        const isDarwin = process.platform === 'darwin';
        const hasVaultDir = fs.existsSync('/Volumes/512G/wechat-local-vault');
        if (!isDarwin || !hasVaultDir) {
            return '微信本地库查询技能仅支持在 macOS 宿主机且本地解密库目录（/Volumes/512G/wechat-local-vault）就绪时使用；当前环境不满足（非 macOS 宿主或缺少解密库目录），已自动停用以避免无谓探测。';
        }
    }
    return '';
}

/** 模型在工作区或对话里用 load_skill 自行加载：只接受当前租户目录中可见的技能 */
async function loadSection(id, user) {
    const cleanId = String(id || '').toLowerCase();
    if (await unavailableReason(cleanId)) return null;
    const item = (await listForUser(user)).find(entry => entry.id === cleanId);
    if (!item) return null;
    const rawSection = await skillSection(item);
    if (!rawSection) return null;
    const section = /^### @(?:create-skill|improve-skill)\n/.test(rawSection)
        ? builtinSkills.buildPrompt([rawSection]).trim()
        : rawSection;
    return { meta: { id: item.id, name: item.name, workspace: item.workspace }, section };
}

/** 对话加载：与 agent-skills.load 相同的规则，但白名单是当前租户可见的全部 Skill */
async function loadAll(content, { hasWorkspace = false, language = 'zh', extraIds = [], redactionSecrets = [], user, aliases = {} } = {}) {
    const allSkills = await listForUser(user);
    const unavailable = new Map();
    for (const item of allSkills) {
        const reason = await unavailableReason(item.id);
        if (reason) unavailable.set(item.id, reason);
    }
    const catalog = allSkills.filter(item => !unavailable.has(item.id));
    const visible = new Map(catalog.map(item => [item.id, item]));
    const resolveAlias = id => {
        const clean = String(id || '').toLowerCase();
        const mapped = aliases && typeof aliases === 'object' ? String(aliases[clean] || '').toLowerCase() : '';
        if (mapped && visible.has(mapped)) return mapped;
        return clean;
    };
    const { known: mentioned, unknown: notBuiltin } = builtinSkills.mentions(content);
    const resolvedMentions = [...mentioned, ...notBuiltin].map(resolveAlias);
    const known = resolvedMentions.filter(id => visible.has(id));
    const unknown = resolvedMentions.filter(id => !visible.has(id));
    const kept = (Array.isArray(extraIds) ? extraIds : []).map(resolveAlias).filter(id => visible.has(id));
    const hasThcli = [...known, ...kept].some(id => /^thcli-/.test(id));
    const inferredCli = !hasThcli && /\bthcli\b/i.test(String(content || '')) && visible.has('thcli-shared') ? ['thcli-shared'] : [];
    const wanted = new Set([...known, ...kept, ...inferredCli].slice(0, MAX_SELECTED));
    const selected = catalog.filter(item => wanted.has(item.id));
    const missing = selected.filter(item => item.workspace && !hasWorkspace);
    if (missing.length) throw Object.assign(new Error(language === 'en'
        ? `Choose a workspace folder before using ${missing.map(item => `@${item.id}`).join(', ')}.`
        : `请先选择工作目录，再使用 ${missing.map(item => `@${item.id}`).join('、')}。`), { code: 'SKILL_WORKSPACE_REQUIRED', statusCode: 400, skills: missing.map(item => item.id) });
    const sections = (await Promise.all(selected.map(item => skillSection(item)))).filter(Boolean);
    return {
        selected: selected.map(({ builtIn, customized, hidden, renamed, fileCount, updatedAt, source, createdBy, createdAt, ...meta }) => meta),
        unknown,
        catalog: catalog.map(({ id, name, nameEn, description, descriptionEn, workspace }) => ({ id, name, nameEn, description, descriptionEn, workspace })),
        catalogPrompt: skillCatalogContract.buildPrompt(catalog, language, { secrets: redactionSecrets }),
        prompt: [builtinSkills.buildPrompt(sections), ...[...new Set([...mentioned, ...(Array.isArray(extraIds) ? extraIds : [])])]
            .filter(id => unavailable.has(id)).map(id => `能力状态：${unavailable.get(id)}`)].filter(Boolean).join('\n')
    };
}

module.exports = {
    listForUser,
    setEnabled,
    withSkillForUser,
    publishedSkill,
    publicationSnapshot,
    toPublicationSnapshot,
    publishSnapshot,
    LIMITS,
    loadSection,
    readPackageFile,
    unavailableReason,
    parseFrontMatter,
    normalizeSkillMarkdown,
    parseSkillArchive,
    listAll,
    getCustom,
    getSkill,
    deleteRows,
    insertDemoted,
    createFromMarkdown,
    importArchive,
    captureExternalSkills,
    previewArchive,
    previewMarkdown,
    rename,
    remove,
    restoreBuiltins,
    resetToBuiltin,
    createBackup,
    listBackups,
    getBackup,
    rollback,
    exportZip,
    loadAll,
    installSharedGrant
};
