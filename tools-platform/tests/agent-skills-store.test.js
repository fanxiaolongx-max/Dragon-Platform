const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-skills-store-'));
process.env.TOOLS_DATA_DIR = temp;
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'report');

const JSZip = require('jszip');
const store = require('../backend/models/agent-skills-store');
const { runWithTenant } = require('../backend/models/tenant-context');
const { closeDatabase } = require('../backend/models/app-db');

test.after(async () => {
    await closeDatabase().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true });
});

const draft = (id, extra = '') => `---\nid: ${id}\nname: 周报助手\nname_en: Weekly report\ndescription: 生成周报\ndescription_en: Write a weekly report\nicon: 📅\nworkspace: false\n${extra}---\n\n# 周报\n\n目标：写周报。`;

async function skillZip(files) {
    const zip = new JSZip();
    Object.entries(files).forEach(([name, content]) => zip.file(name, content));
    return zip.generateAsync({ type: 'nodebuffer' });
}

test('a chat draft becomes a tenant Skill that can be @-mentioned like a built-in one', async () => {
    const saved = await store.createFromMarkdown(draft('weekly-report'), { createdBy: 'admin' });
    assert.deepEqual([saved.id, saved.name, saved.icon, saved.builtIn], ['weekly-report', '周报助手', '📅', false]);
    const ids = (await store.listAll()).map(item => item.id);
    assert.ok(ids.includes('weekly-report') && ids.includes('create-skill') && ids.includes('debug'));

    const loaded = await store.loadAll('帮我写本周的 @weekly-report，顺便 @nope');
    assert.deepEqual(loaded.selected.map(item => item.id), ['weekly-report']);
    assert.deepEqual(loaded.unknown, ['nope']);
    assert.match(loaded.prompt, /### @weekly-report\n# 周报/);
    assert.match(loaded.prompt, /不改变账号权限和审批模式/);
    assert.doesNotMatch(loaded.prompt, /name_en:|^---$/m);
});

test('ids are validated: built-in ids are reserved and duplicates need an explicit overwrite', async () => {
    await assert.rejects(store.createFromMarkdown(draft('debug')), { code: 'SKILL_ID_RESERVED', statusCode: 409 });
    await assert.rejects(store.createFromMarkdown(draft('weekly-report')), { code: 'SKILL_EXISTS', statusCode: 409 });
    const replaced = await store.createFromMarkdown(draft('weekly-report').replace('周报助手', '周报 2'), { overwrite: true });
    assert.equal(replaced.name, '周报 2');
    await assert.rejects(store.createFromMarkdown('---\nid: x\n---\n'), /缺少正文/);
    const slugged = await store.createFromMarkdown('---\nid: My Fancy Skill!\nname: 花式\n---\n\n步骤');
    assert.equal(slugged.id, 'my-fancy-skill');
});

test('standard Agent Skill packages import whole: scripts, references and binary assets land in the skill folder and follow the skill', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 255]);
    const buffer = await skillZip({
        'pdf-tools/SKILL.md': '---\nname: pdf-tools\ndescription: >\n  Extract text from PDFs\n  and fill forms.\n---\n\n# PDF\nSee references/guide.md',
        'pdf-tools/references/guide.md': '# Guide\nstep 1',
        'pdf-tools/scripts/run.py': 'print("ok")\n',
        'pdf-tools/assets/logo.png': png,
        '__MACOSX/._SKILL.md': 'junk'
    });
    const preview = await store.previewArchive(buffer, { archiveName: 'pdf-tools.zip' });
    assert.deepEqual([preview.id, preview.description, preview.fileCount, preview.skippedFiles, preview.exists], ['pdf-tools', 'Extract text from PDFs and fill forms.', 3, 0, false]);
    const imported = await store.importArchive(buffer, { overrides: { name: 'PDF 助手' } });
    assert.deepEqual([imported.id, imported.name, imported.source], ['pdf-tools', 'PDF 助手', 'import']);

    // Loading the skill puts the package on disk in the team's user space and tells the model where it is.
    const files = require('../backend/models/agent-skill-files');
    const dir = files.dirOf('pdf-tools');
    assert.ok(dir.startsWith(path.join(temp, 'home')));
    const loaded = await store.loadAll('@pdf-tools 提取文字');
    assert.match(loaded.prompt, /附带文件：references\/guide\.md/);
    assert.ok(loaded.prompt.includes(`本技能的全部文件已原样放在：${dir}`));
    assert.match(loaded.prompt, /- assets\/logo\.png（二进制，9 B）/);
    assert.equal(fs.readFileSync(path.join(dir, 'scripts/run.py'), 'utf8'), 'print("ok")\n');
    assert.ok(fs.readFileSync(path.join(dir, 'assets/logo.png')).equals(png));
    assert.match(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), /^---\nid: pdf-tools/);
    if (process.platform !== 'win32') assert.ok(fs.statSync(path.join(dir, 'scripts/run.py')).mode & 0o100);

    // One file on demand: text comes back, a binary is pointed to on disk, anything outside the package is refused.
    assert.equal((await store.readPackageFile('pdf-tools', null, 'scripts/run.py')).content, 'print("ok")\n');
    assert.deepEqual([(await store.readPackageFile('pdf-tools', null, 'assets/logo.png')).binary, (await store.readPackageFile('pdf-tools', null, '../../etc/passwd')).missing], [true, true]);
    assert.equal(files.publicFiles((await store.getSkill('pdf-tools')).files).find(file => file.binary).content, '');

    const exported = await store.exportZip('pdf-tools');
    const back = await JSZip.loadAsync(exported.buffer);
    assert.deepEqual(Object.keys(back.files).filter(name => !name.endsWith('/')).sort(), ['pdf-tools/SKILL.md', 'pdf-tools/assets/logo.png', 'pdf-tools/references/guide.md', 'pdf-tools/scripts/run.py']);
    assert.ok((await back.file('pdf-tools/assets/logo.png').async('nodebuffer')).equals(png));
    const roundTrip = await store.previewArchive(exported.buffer, { archiveName: exported.filename });
    assert.deepEqual([roundTrip.id, roundTrip.name, roundTrip.exists], ['pdf-tools', 'PDF 助手', true]);

    // Improving only the SKILL.md text (save_skill / @improve-skill) keeps the package's scripts and data.
    await store.createFromMarkdown('---\nid: pdf-tools\nname: PDF 助手\n---\n\n# PDF 改进版\n先运行 scripts/run.py', { overwrite: true, source: 'agent' });
    const improved = await store.getSkill('pdf-tools');
    assert.match(improved.markdown, /PDF 改进版/);
    assert.deepEqual(improved.files.map(file => file.path).sort(), ['assets/logo.png', 'references/guide.md', 'scripts/run.py']);
    await store.loadAll('@pdf-tools');
    assert.equal(fs.readFileSync(path.join(dir, 'scripts/run.py'), 'utf8'), 'print("ok")\n');

    // The folder follows the skill: a new version replaces it on the next load, deleting the skill removes it.
    await store.importArchive(await skillZip({ 'pdf-tools/SKILL.md': '---\nname: pdf-tools\ndescription: v2\n---\n# PDF v2', 'pdf-tools/scripts/new.sh': '#!/bin/sh\necho 2\n' }), { overwrite: true });
    await store.loadAll('@pdf-tools');
    assert.deepEqual([fs.existsSync(path.join(dir, 'scripts/new.sh')), fs.existsSync(path.join(dir, 'scripts/run.py')), fs.existsSync(path.join(dir, 'assets'))], [true, false, false]);
    await store.remove('pdf-tools');
    assert.equal(fs.existsSync(dir), false);

    await assert.rejects(store.importArchive(await skillZip({ 'index.html': '<p>x</p>' })), { code: 'SKILL_MD_MISSING' });
    await assert.rejects(store.importArchive(Buffer.from('not a zip')), /无法读取压缩包/);
});

test('built-in Skills can be renamed and hidden without touching their files, and restored', async () => {
    await store.rename('debug', '故障排查');
    await store.remove('code-review');
    const visible = await store.listAll();
    assert.equal(visible.find(item => item.id === 'debug').name, '故障排查');
    assert.equal(visible.some(item => item.id === 'code-review'), false);
    assert.equal((await store.listAll({ includeHidden: true })).find(item => item.id === 'code-review').hidden, true);
    assert.equal((await store.loadAll('@code-review 看看', { hasWorkspace: true })).selected.length, 0, 'hidden Skills cannot be loaded');
    const md = await (await JSZip.loadAsync((await store.exportZip('debug')).buffer)).file('debug/SKILL.md').async('string');
    assert.match(md, /^name: 故障排查$/m);
    const source = fs.readFileSync(path.join(__dirname, '../backend/agent-skills/debug/SKILL.md'), 'utf8');
    assert.match(source, /^name: 排查故障$/m, 'source SKILL.md is unchanged');

    assert.ok(await store.restoreBuiltins() >= 1);
    const restored = await store.listAll();
    assert.equal(restored.find(item => item.id === 'debug').name, '排查故障');
    assert.ok(restored.some(item => item.id === 'code-review'));

    await store.remove('weekly-report');
    assert.equal((await store.listAll()).some(item => item.id === 'weekly-report'), false);
    await assert.rejects(store.remove('weekly-report'), { code: 'SKILL_NOT_FOUND' });
});

test('custom Skills that need a workspace keep the same guard as built-in ones', async () => {
    await store.createFromMarkdown(draft('repo-audit', '').replace('workspace: false', 'workspace: true'));
    await assert.rejects(store.loadAll('@repo-audit 检查'), { code: 'SKILL_WORKSPACE_REQUIRED' });
    assert.equal((await store.loadAll('@repo-audit 检查', { hasWorkspace: true })).selected[0].id, 'repo-audit');
});

test('custom Skills are isolated per tenant', async () => {
    await store.createFromMarkdown(draft('tenant-only'));
    await runWithTenant('acme', async () => {
        const ids = (await store.listAll()).map(item => item.id);
        assert.equal(ids.includes('tenant-only'), false);
        assert.ok(ids.includes('debug'), 'built-ins are available in every tenant');
        assert.equal((await store.loadAll('@tenant-only hi')).selected.length, 0);
    });
});

test('routes, home page and chat are wired to the Skill catalog', () => {
    const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    assert.match(read('backend/server.js'), /app\.use\('\/api\/agent-skills', require\('\.\/routes\/agent-skills'\)\)/);
    assert.match(read('backend/routes/ai.js'), /agentSkillsStore\.loadAll\(/);
    const index = read('frontend/index.html') + read('frontend/js/home/home-tools.js');
    assert.match(index, /\/js\/home\/skills-tools\.js/);
    assert.match(index, /accept="[^"]*\.md/);
    assert.match(index, /\/api\/agent-skills\/preview/);
    assert.match(read('frontend/js/home/dragon-claw-skills.js'), /```skill/);
    assert.match(read('frontend/js/home/workspace.js'), /SKILLS_GROUP = '__skills'/);
    assert.ok(fs.existsSync(path.join(__dirname, '../backend/agent-skills/create-skill/SKILL.md')));
    assert.ok(fs.existsSync(path.join(__dirname, '../backend/agent-skills/improve-skill/SKILL.md')));
});

test('skills can be improved with automatic backups and rolled back', async () => {
    // 1. 自定义技能完善与回退
    const v1 = draft('audit-tool', '').replace('周报助手', '审计初版');
    await store.createFromMarkdown(v1, { createdBy: 'alice' });

    // 完善技能（覆盖保存，应自动备份 v1）
    const v2 = v1.replace('审计初版', '审计完善版 v2').replace('目标：写周报。', '目标：执行整改与深度审计流程。');
    const updated = await store.createFromMarkdown(v2, { createdBy: 'bob', overwrite: true });
    assert.equal(updated.name, '审计完善版 v2');

    // 检查备份列表
    const backups = await store.listBackups('audit-tool');
    assert.ok(backups.length >= 1, 'v1 should be backed up');
    assert.equal(backups[0].name, '审计初版');
    assert.match(backups[0].summary, /完善技能前自动备份/);

    // 再次完善到 v3
    const v3 = v2.replace('审计完善版 v2', '审计超强版 v3');
    await store.createFromMarkdown(v3, { createdBy: 'carol', overwrite: true });

    const backupsV3 = await store.listBackups('audit-tool');
    assert.equal(backupsV3.length, 2);
    assert.equal(backupsV3[0].name, '审计完善版 v2');
    assert.equal(backupsV3[1].name, '审计初版');

    // 读取某个备份详情
    const v1Backup = await store.getBackup('audit-tool', backupsV3[1].id);
    assert.equal(v1Backup.name, '审计初版');
    assert.match(v1Backup.body, /目标：写周报。/);

    // 回退到 v1
    const rolledBack = await store.rollback('audit-tool', backupsV3[1].id, { createdBy: 'alice' });
    assert.equal(rolledBack.name, '审计初版');
    assert.match(rolledBack.body, /目标：写周报。/);

    // 回退前自动留下了备份（v3 变成了新的最新备份）
    const backupsAfterRollback = await store.listBackups('audit-tool');
    assert.equal(backupsAfterRollback.length, 3);
    assert.equal(backupsAfterRollback[0].name, '审计超强版 v3');
    assert.match(backupsAfterRollback[0].summary, /回退到备份/);
});

test('built-in skills can be customized with automatic backup of pristine version and reset to default', async () => {
    // 未加 overwrite 时依旧保护保留标识
    await assert.rejects(store.createFromMarkdown(draft('debug')), { code: 'SKILL_ID_RESERVED' });

    // 完善/覆盖内置技能（加 overwrite: true）
    const improvedDebug = draft('debug').replace('周报助手', '增强排查').replace('目标：写周报。', '目标：结合整改和网络探查进行快速定位。');
    const customized = await store.createFromMarkdown(improvedDebug, { createdBy: 'operator', overwrite: true });
    assert.equal(customized.builtIn, true);
    assert.equal(customized.customized, true);

    // 目录中显示已自定义
    const debugInCatalog = (await store.listAll()).find(item => item.id === 'debug');
    assert.equal(debugInCatalog.name, '增强排查');
    assert.equal(debugInCatalog.customized, true);

    // 对话加载使用的是完善后的自定义正文
    const loaded = await store.loadAll('@debug 查看问题', { hasWorkspace: true });
    assert.match(loaded.prompt, /结合整改和网络探查进行快速定位/);

    // 自动备份了内置初始版本
    const debugBackups = await store.listBackups('debug');
    assert.ok(debugBackups.length >= 1);
    assert.match(debugBackups[0].summary, /内置初始版本/);

    // 恢复内置技能默认版本
    const reset = await store.resetToBuiltin('debug', { createdBy: 'operator' });
    assert.equal(reset.customized, false);
    assert.match(reset.body, /排查故障/);

    // 目录中恢复为未自定义
    const debugAfterReset = (await store.listAll()).find(item => item.id === 'debug');
    assert.equal(debugAfterReset.customized, false);

    // 对话加载恢复为内置正文
    const loadedAfterReset = await store.loadAll('@debug 查看问题', { hasWorkspace: true });
    assert.match(loadedAfterReset.prompt, /排查故障/);
});


test('any skill can be turned off and on again without losing its content', async () => {
    const admin = { username: 'root', role: 'admin', isSuperAdmin: true, tenantId: 'default' };
    await runWithTenant('default', async () => {
        await store.createFromMarkdown(draft('switch-me'));
        const names = async options => (await store.listAll(options)).map(item => item.id);
        for (const id of ['switch-me', 'debug']) {
            await store.setEnabled(id, false);
            assert.ok(!(await names()).includes(id));
            assert.ok((await names({ includeHidden: true })).includes(id));
            assert.equal(await store.loadSection(id), null, 'the model cannot load it either');
            assert.deepEqual((await store.loadAll(`@${id} 开始`, { hasWorkspace: true })).unknown, [id]);
            await store.setEnabled(id, true);
            assert.ok((await names()).includes(id));
        }
        assert.match((await store.getSkill('switch-me')).body, /写周报/);
        await assert.rejects(store.setEnabled('nope', false), { code: 'SKILL_NOT_FOUND' });

        // 停用后删除，再建同名技能时是启用的
        await store.setEnabled('switch-me', false);
        await store.remove('switch-me');
        await store.createFromMarkdown(draft('switch-me'));
        assert.ok((await names()).includes('switch-me'));
        await store.remove('switch-me');
    });
});

test('a team turns shared skills off for itself only', async () => {
    const team = { username: 'mia', role: 'admin', tenantId: 'acme' };
    const { setEntryAccess } = require('../backend/models/tool-distribution');
    await setEntryAccess('skill:debug', true);
    await runWithTenant('acme', async () => {
        const has = async options => (await store.listForUser(team, options)).some(item => item.id === 'debug');
        assert.equal(await has(), true);
        await store.setEnabled('debug', false, team);
        assert.deepEqual([await has(), await has({ includeHidden: true })], [false, true]);
        await store.setEnabled('debug', true, team);
        assert.equal(await has(), true);
        await store.createFromMarkdown(draft('team-own'));
        await store.setEnabled('team-own', false, team);
        assert.ok(!(await store.listForUser(team)).some(item => item.id === 'team-own'));
        assert.equal((await store.listForUser(team, { includeHidden: true })).find(item => item.id === 'team-own').hidden, true);
    });
    assert.ok((await store.listAll()).some(item => item.id === 'debug'), 'the platform copy is untouched');
});

test('NetCare recommendations follow the shared platform configuration without hiding management entries', async () => {
    const config = require('../backend/models/digital-human/config-repository');
    assert.ok((await store.listAll()).some(item => item.id === 'netcare-data'));
    const disabled = await store.loadAll('本月哪些指标没达标');
    assert.equal(disabled.catalog.some(item => item.id === 'netcare-data'), false);
    assert.doesNotMatch(disabled.catalogPrompt, /netcare-data/);
    const explicit = await store.loadAll('@netcare-data 查询', { extraIds: ['netcare-data'] });
    assert.equal(explicit.selected.length, 0);
    assert.match(explicit.prompt, /NetCare 数据连接尚未启用/);
    assert.equal(await store.loadSection('netcare-data'), null);
    await config.saveConfig({ enabled: true });
    try {
        assert.ok((await store.loadAll('查指标')).catalog.some(item => item.id === 'netcare-data'));
        assert.match((await store.loadSection('netcare-data')).section, /### @netcare-data/);
        // 数字人对接是超级管理员统一配置、所有团队共用的平台级配置
        await runWithTenant('acme', async () => {
            assert.equal((await store.loadAll('查指标')).catalog.some(item => item.id === 'netcare-data'), true);
        });
    } finally {
        await config.saveConfig({ enabled: false });
    }
});

test('wechat-vault checks OS and directory prerequisites in unavailableReason', async () => {
    const reason = await store.unavailableReason('wechat-vault');
    const isDarwin = process.platform === 'darwin';
    const hasVaultDir = fs.existsSync('/Volumes/512G/wechat-local-vault');
    if (!isDarwin || !hasVaultDir) {
        assert.ok(reason.includes('微信本地库查询技能仅支持在 macOS 宿主机'));
    } else {
        assert.equal(reason, '');
    }
});

test('skills that a command writes into local AI-tool skill folders are copied into the platform store', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-capture-home-'));
    const write = (dir, id, body, extra = {}) => {
        const folder = path.join(home, dir, id);
        fs.mkdirSync(path.join(folder, 'references'), { recursive: true });
        fs.writeFileSync(path.join(folder, 'SKILL.md'), `---\nname: ${id}\ndescription: ${id} 的说明\n---\n${body}\n`);
        for (const [file, content] of Object.entries(extra)) fs.writeFileSync(path.join(folder, file), content);
        return folder;
    };
    const old = write('.claude/skills', 'old-local-skill', '旧的本机技能');
    const past = (Date.now() - 3600_000) / 1000;
    fs.utimesSync(path.join(old, 'SKILL.md'), past, past);
    const since = Date.now() - 1000;
    write('.claude/skills', 'cli-demo', '用 demo 命令查询', { 'references/cmd.md': '命令参考' });
    write('.codex/skills', 'cli-demo', '用 demo 命令查询', { 'references/cmd.md': '命令参考' });
    await store.createFromMarkdown('---\nid: mine-skill\nname: 我的技能\n---\n用户自己写的', {});
    write('.agents/skills', 'mine-skill', '外部同名，不应覆盖');

    let result = await store.captureExternalSkills({ since, home });
    assert.deepEqual(result, { added: ['cli-demo'], updated: [] });
    const saved = await store.getSkill('cli-demo');
    assert.equal(saved.source, 'external');
    assert.deepEqual(saved.files.map(file => file.path), ['references/cmd.md']);
    assert.equal(await store.getSkill('old-local-skill'), null);
    assert.match((await store.getSkill('mine-skill')).body, /用户自己写的/);
    assert.ok((await store.listAll()).find(item => item.id === 'cli-demo' && item.source === 'external'));

    assert.deepEqual(await store.captureExternalSkills({ since, home }), { added: [], updated: [] });
    write('.claude/skills', 'cli-demo', '用 demo 命令查询（新版）');
    result = await store.captureExternalSkills({ since, home });
    assert.deepEqual(result.updated, ['cli-demo']);
    assert.match((await store.getSkill('cli-demo')).body, /新版/);

    // 外部 CLI 技能即使 SKILL.md 没写 workspace: true（或历史库里 workspace=0），加载时也应识别为需要工作区执行
    write('.claude/skills', 'thcli-image', '# thcli +gen · 图片生成\n\n`thcli +gen wand/si-image/generation --prompt "..."`\n\n可引导执行。');
    write('.claude/skills', 'thcli-shared', '# thcli 公共执行协议\n\n执行前遵循本协议，`thcli doctor` 可直接执行。');
    write('.claude/skills', 'pure-guide', '# 纯文档\n\n仅阅读说明，不执行任何工具。');
    const captured = await store.captureExternalSkills({ since, home });
    assert.ok(captured.added.includes('thcli-image') && captured.added.includes('thcli-shared') && captured.added.includes('pure-guide'));
    assert.equal((await store.getSkill('thcli-image')).workspace, true);
    assert.equal((await store.getSkill('pure-guide')).workspace, false);
    await require('../backend/models/app-db').run("UPDATE agent_skills SET workspace = 0 WHERE id = 'thcli-image'");
    await assert.rejects(store.loadAll('@thcli-image 画一张图'), { code: 'SKILL_WORKSPACE_REQUIRED', skills: ['thcli-image'] });
    await assert.rejects(store.loadAll('用 thcli 查一下免费模型'), { code: 'SKILL_WORKSPACE_REQUIRED', skills: ['thcli-shared'] });
    const pureLoaded = await store.loadAll('@pure-guide 读一下');
    assert.equal(pureLoaded.selected[0].id, 'pure-guide');
    fs.rmSync(home, { recursive: true, force: true });
});

test('readPackageFile resolves bundled reference files for built-in skills and blocks path traversal', async () => {
    const hosp = await store.readPackageFile('egypt-medical-guide', null, 'references/hospitals.md');
    assert.ok(hosp && !hosp.missing && !hosp.truncated);
    assert.match(hosp.content, /萨拉姆国际医院/);
    const docs = await store.readPackageFile('egypt-medical-guide', null, 'references/doctors-and-tips.md');
    assert.ok(docs && !docs.missing && !docs.truncated);
    assert.match(docs.content, /Sir Magdi Yacoub/);
    const blocked = await store.readPackageFile('egypt-medical-guide', null, '../../SKILL.md');
    assert.equal(blocked.missing, true);
});
