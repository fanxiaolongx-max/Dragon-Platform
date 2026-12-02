const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-tool-guides-')));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'report-data');
process.env.TOOLS_AGENT_BROWSER = 'off';
process.env.TOOLS_DISABLE_BUILTIN_GUIDES_SEED = '1';
// 预置说明文件用临时副本：自动更新测试会把模拟生成的说明落盘，不能写回仓库
const REAL_BUILTIN_GUIDES = path.join(__dirname, '../backend/models/builtin-tool-guides.json');
process.env.TOOLS_BUILTIN_GUIDES_FILE = path.join(sandbox, 'builtin-tool-guides.json');
fs.copyFileSync(REAL_BUILTIN_GUIDES, process.env.TOOLS_BUILTIN_GUIDES_FILE);
const realGuidesBefore = fs.readFileSync(REAL_BUILTIN_GUIDES, 'utf8');

const guides = require('../backend/models/platform-tool-guides');
const extraTools = require('../backend/models/agent-extra-tools');
const appDb = require('../backend/models/app-db');
const tenantPool = require('../backend/models/tenant-sqlite-pool');

test.after(async () => {
    await tenantPool.closeAll();
    await appDb.closeDatabase();
    fs.rmSync(sandbox, { recursive: true, force: true });
});

const GUIDE = `摘要：把各站点的指标做成健康度排名，找出短板

## 能做什么
- 按月生成排名

## 什么时候用
- 每个月要把站点指标整理成报表发给领导
- 想知道哪个客户群拖了后腿

## 怎么用
1. 打开报表看板

## 工作原理
读取入库的快照

## 注意事项
无`;

test('the catalog covers home page tools and reads their source for the model', async () => {
    const tools = await guides.catalog();
    const report = tools.find(tool => tool.id === 'page:/report');
    assert.ok(report, 'home page cards are part of the catalog');
    assert.equal(report.title, '报表看板');
    const monthly = tools.find(tool => tool.id === 'page:/monthly');
    assert.equal(monthly.page, 'ai-report', '/monthly maps to the AI report page source');
    const sources = guides._internal.readSources(report);
    assert.ok(sources.length > 1000 && sources.length <= 24100);
    assert.match(sources, /### pages\/report\.html/);
});

test('guides are generated only where missing, parsed into summary and body, and searchable by need', async () => {
    const prompts = [];
    const client = { model: 'mock-guide', async generateText({ prompt }) { prompts.push(prompt); return { text: GUIDE }; } };
    let job = await guides.startGeneration({ ids: ['page:/report'], client, reindex: false });
    assert.equal(job.total, 1);
    await guides._internal.jobs.get('default').promise;
    assert.match(prompts[0], /工具名称：报表看板[\s\S]*源码：/);
    const guide = await guides.readGuide('page:/report');
    assert.equal(guide.summary, '把各站点的指标做成健康度排名，找出短板');
    assert.match(guide.guide, /^## 能做什么/);
    assert.equal(guide.model, 'mock-guide');

    const state = await guides.status();
    assert.equal(state.items.find(item => item.id === 'page:/report').state, 'ready');
    assert.equal(state.ready, 1);
    assert.equal(state.missing, state.total - 1);

    // 「什么时候用」里的说法帮助按需求找到工具
    const found = await guides.findTools('每个月要把站点指标整理成报表发给领导');
    assert.equal(found[0].id, 'page:/report');
    assert.equal(found[0].hasGuide, true);

    const docs = await guides.documentsForIndex();
    assert.deepEqual(docs.map(doc => doc.path), ['tool-guides/page_report.md']);
    assert.match(docs[0].content, /入口：\/report[\s\S]*什么时候用/);

    // 已生成且源码没变的不再生成（这次的模型全部失败，不留下说明，只看排队范围）
    const failing = { model: 'down', async generateText({ prompt }) { prompts.push(prompt); throw new Error('model down'); } };
    job = await guides.startGeneration({ client: failing, reindex: false });
    assert.equal(job.total, state.missing);
    await guides._internal.jobs.get('default').promise;
    assert.ok(!prompts.slice(1).some(prompt => prompt.includes('工具名称：报表看板')));
    const after = await guides.status();
    assert.equal(after.job.failed.length, state.missing, 'failures are reported per tool');
    assert.equal(after.ready, 1);
});

test('Dragon Claw gets a read-only platform tool guide group, also for read-only accounts', async () => {
    const sets = await extraTools.toolsets({ owner: 'default::viewer', readOnly: true });
    assert.deepEqual(sets.map(set => set.id), ['platform_tools', 'my_conversations']);
    const set = sets[0];
    assert.equal(set.kindOf('find_platform_tools'), 'read');
    const found = await set.execute({ name: 'find_platform_tools', args: { query: '站点指标报表' } });
    assert.match(found.content, /\[报表看板\]\(\/report\)/);
    const read = await set.execute({ name: 'read_tool_guide', args: { tool: '报表看板' } });
    assert.match(read.content, /# 报表看板[\s\S]*摘要：把各站点[\s\S]*## 怎么用/);
    const fallback = await set.execute({ name: 'read_tool_guide', args: { tool: '/uivf12' } });
    assert.match(fallback.content, /还没有生成使用说明/);
    const hidden = await set.execute({ name: 'read_tool_guide', args: { tool: 'create-skill' } });
    assert.equal(hidden.isError, true);
    await require('../backend/models/tool-distribution').setEntryAccess('skill:create-skill', true);
    const skillGuide = await set.execute({ name: 'read_tool_guide', args: { tool: 'create-skill' } });
    assert.equal(skillGuide.isError, undefined);
    assert.match(skillGuide.content, /### @create-skill[\s\S]*平台技能保存规则/);
    const missing = await set.execute({ name: 'read_tool_guide', args: { tool: '不存在的工具xyz' } });
    assert.equal(missing.isError, true);
});

test('guide parsing tolerates fences and missing summaries', () => {
    assert.deepEqual(guides._internal.parseGuide('```markdown\n摘要：A\n\n## 能做什么\nB\n```'), { summary: 'A', guide: '## 能做什么\nB' });
    assert.equal(guides._internal.parseGuide('## 能做什么\nB').summary, '');
});

test('builtin store seeds pre-bundled guides and syncs updates to disk', async () => {
    delete process.env.TOOLS_DISABLE_BUILTIN_GUIDES_SEED;
    await guides.seedFromBuiltinStore();
    const st = await guides.status();
    assert.ok(st.ready >= 1, 'seeding populates pre-bundled guides');

    // 测试自动更新调度逻辑
    const mockClient = {
        model: 'auto-mock',
        async generateText() {
            return { text: '摘要：自动更新生成的说明\n\n## 能做什么\n- 测试特性\n\n## 怎么用\n1. 点击按钮' };
        }
    };
    const res = await guides.checkAndRunDailyAutoUpdate({ force: true, client: mockClient, delayMs: 0 });
    assert.ok(res.success || res.skipped, 'daily auto update runs cleanly');
    const autoStatus = guides.getAutoUpdateStatus();
    assert.ok(['completed', 'running', 'skipped'].includes(autoStatus.status));
    assert.ok(Array.isArray(autoStatus.logs));
    assert.equal(fs.readFileSync(REAL_BUILTIN_GUIDES, 'utf8'), realGuidesBefore, '仓库里的预置说明文件不被测试改写');
});

test('syncToBuiltinStore keeps built-in custom tools and excludes non-builtin personal custom tools', async () => {
    const builtinDir = path.join(sandbox, 'builtin-tools');
    fs.mkdirSync(builtinDir, { recursive: true });
    process.env.TOOLS_BUILTIN_TOOLS_DIR = builtinDir;
    const prevSeedDisable = process.env.TOOLS_DISABLE_BUILTIN_GUIDES_SEED;
    delete process.env.TOOLS_DISABLE_BUILTIN_GUIDES_SEED;
    try {
        await appDb.run(`INSERT INTO ai_tool_guides (tool_id, title, summary, guide, source_hash, model, generated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(tool_id) DO UPDATE SET title = excluded.title, summary = excluded.summary, guide = excluded.guide`,
        ['custom:personal-secret', '个人工具', '私人总结', '## 能做什么\n- 私人用途', 'h1', 'mock', '2026-12-02 16:00:00']);
        await appDb.run(`INSERT INTO ai_tool_guides (tool_id, title, summary, guide, source_hash, model, generated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(tool_id) DO UPDATE SET title = excluded.title, summary = excluded.summary, guide = excluded.guide`,
        ['custom:promoted-tool', '已内置工具', '共享总结', '## 能做什么\n- 内置用途', 'h2', 'mock', '2026-12-02 16:00:01']);

        fs.mkdirSync(path.join(builtinDir, 'promoted-tool'), { recursive: true });
        await guides.syncToBuiltinStore();
        let stored = JSON.parse(fs.readFileSync(process.env.TOOLS_BUILTIN_GUIDES_FILE, 'utf8'));
        assert.equal(Boolean(stored['custom:personal-secret']), false, 'non-builtin personal tool is excluded');
        assert.equal(stored['custom:promoted-tool']?.title, '已内置工具', 'promoted built-in custom tool is written');

        // 取消内置后再同步：从预置文件中移除
        fs.rmSync(path.join(builtinDir, 'promoted-tool'), { recursive: true, force: true });
        await guides.syncToBuiltinStore();
        stored = JSON.parse(fs.readFileSync(process.env.TOOLS_BUILTIN_GUIDES_FILE, 'utf8'));
        assert.equal(Boolean(stored['custom:promoted-tool']), false, 'demoted tool guide is removed from store');
    } finally {
        delete process.env.TOOLS_BUILTIN_TOOLS_DIR;
        if (prevSeedDisable !== undefined) process.env.TOOLS_DISABLE_BUILTIN_GUIDES_SEED = prevSeedDisable;
    }
});
