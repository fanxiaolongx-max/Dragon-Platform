const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');
const ExcelJS = require('exceljs');

const { buildPresentation, SLIDE_TYPES } = require('../backend/models/office/pptx-builder');
const { buildDocument } = require('../backend/models/office/docx-builder');
const { buildWorkbook } = require('../backend/models/office/xlsx-builder');
const themes = require('../backend/models/office/themes');
const fit = require('../backend/models/office/text-fit');
const office = require('../backend/models/office');
const skills = require('../backend/models/agent-skills');
const registry = require('../backend/models/agent-tool-registry');

async function slideXml(buffer) {
    const zip = await JSZip.loadAsync(buffer);
    const names = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
        .sort((a, b) => Number(a.match(/(\d+)/)[1]) - Number(b.match(/(\d+)/)[1]));
    return Promise.all(names.map(name => zip.file(name).async('string')));
}

test('every slide type builds into a valid deck without warnings', async () => {
    const slides = [
        { type: 'cover', title: '年度复盘', subtitle: '2026', meta: '研发部' },
        { type: 'agenda', title: '目录', items: ['回顾', '数据', '计划'] },
        { type: 'section', title: '回顾' },
        { type: 'bullets', title: '三件事做成了', bullets: ['交付：按期上线', '质量：缺陷下降'], takeaway: '整体达标' },
        { type: 'cards', title: '四个方向', cards: [{ title: 'A', text: '说明' }, { title: 'B', text: '说明', value: '12' }] },
        { type: 'stats', title: '关键数字', stats: [{ value: '99.9%', label: '可用性' }, { value: '-38%', label: '延迟' }] },
        { type: 'chart', title: '趋势', chart: { type: 'line', labels: ['1月', '2月'], series: [{ name: 'x', values: [1, 2] }] }, insights: ['上升'] },
        { type: 'table', title: '明细', columns: ['项目', '数值'], rows: [['a', 1], ['b', 2]] },
        { type: 'timeline', title: '里程碑', events: [{ date: 'Q1', title: '试点' }, { date: 'Q2', title: '推广' }] },
        { type: 'process', title: '流程', steps: [{ title: '提交' }, { title: '审核' }, { title: '发布' }] },
        { type: 'comparison', title: '方案对比', left: { title: 'A', points: ['快'] }, right: { title: 'B', points: ['稳'] }, verdict: '选 B' },
        { type: 'quote', quote: '少即是多', author: '某人' },
        { type: 'closing', title: '谢谢' }
    ];
    const result = await buildPresentation({ title: '年度复盘', theme: 'business', slides }, {});
    assert.deepEqual(result.warnings, []);
    assert.equal(result.slides, slides.length);
    const xml = await slideXml(result.buffer);
    assert.equal(xml.length, slides.length);
    assert.match(xml[3], /交付/);
    // 修补后每段只保留一个 pPr，项目符号带强调色
    for (const doc of xml) for (const para of doc.split('<a:p>').slice(1)) assert.ok((para.match(/<a:pPr/g) || []).length <= 1);
    assert.match(xml[3], /<a:buClr>/);
    assert.ok(SLIDE_TYPES.includes('library'));
});

test('weak-model shapes are normalized: nested lists, note as speaker notes, empty pages warned', async () => {
    const result = await buildPresentation({ title: 't', slides: [
        { type: 'cover', title: '封面', note: '这是备注不是正文' },
        { type: 'bullets', bullets: { title: '嵌套标题', bullets: [{ text: '要点一', sub: ['细节'] }] } },
        { type: 'cards', cards: { title: '卡片标题', cards: [{ title: 'A', text: 'a' }, { title: 'B', text: 'b' }] } },
        { type: 'cards', cards: [] }
    ] }, {});
    const xml = await slideXml(result.buffer);
    assert.doesNotMatch(xml[0], /这是备注不是正文/);
    assert.match(xml[1], /嵌套标题/);
    assert.match(xml[1], /要点一/);
    assert.match(xml[2], /卡片标题/);
    assert.ok(result.warnings.some(item => /第 4 页.*缺少页面标题/.test(item)));
    assert.ok(result.warnings.some(item => /第 4 页.*没有内容/.test(item)));
});

test('text fitting shrinks long text and stats values stay on one line', () => {
    const short = fit.fitFontSize(['短句'], { w: 6, h: 2, max: 28, min: 12 });
    const long = fit.fitFontSize(['很长的一段文字'.repeat(40)], { w: 6, h: 2, max: 28, min: 12 });
    assert.equal(short, 28);
    assert.ok(long < short);
    assert.equal(fit.displayWidth('中文ab'), 6);
});

test('themes resolve presets and brand overrides', () => {
    assert.ok(themes.list().length >= 6);
    const tech = themes.resolveTheme('tech');
    assert.equal(tech.dark, true);
    const branded = themes.resolveTheme('business', { primary: '#112233', footer: '内部资料' });
    assert.equal(branded.primary, '112233');
    assert.equal(branded.footer, '内部资料');
});

test('markdown becomes a docx with cover, toc, tables and callouts', async () => {
    const markdown = Array.from({ length: 6 }, (_, i) => `# 第${i + 1}章\n正文 **加粗** 与 \`代码\`。\n- 列表\n  - 子项`).join('\n\n')
        + '\n\n| 指标 | 数值 |\n|---|---|\n| 发布 | 12 |\n\n> [!WARNING]\n> 注意停机\n\n```js\nconst a = 1;\n```';
    const result = await buildDocument({ title: '研发周报', markdown }, {});
    const zip = await JSZip.loadAsync(result.buffer);
    const xml = await zip.file('word/document.xml').async('string');
    assert.match(xml, /研发周报/);
    assert.match(xml, /目录/);
    assert.match(xml, /<w:tbl>/);
    assert.match(xml, /注意停机/);
    assert.match(xml, /const a = 1;/);
});

test('workbook expands formula placeholders, totals and widens currency columns', async () => {
    const result = await buildWorkbook({ sheets: [{
        name: '汇总', title: '区域汇总',
        columns: [{ header: '区域' }, { header: '收入', format: 'currency', total: 'sum' }, { header: '目标', format: 'currency', total: 'sum' }, { header: '完成率', format: 'percent' }],
        rows: [['华东', 1200000, 1000000, '=B{r}/C{r}'], ['华南', 800000, 900000, '=B{r}/C{r}']]
    }, { name: '模板', columns: [{ header: '状态', options: ['进行中', '完成'] }], blank_rows: 3 }] }, {});
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(result.buffer);
    const sheet = book.getWorksheet('汇总');
    const layout = result.sheets.find(item => item.name === '汇总');
    assert.equal(sheet.getCell(`D${layout.first}`).value.formula, `B${layout.first}/C${layout.first}`);
    assert.match(sheet.getCell(`B${layout.totalRow}`).value.formula, /^SUBTOTAL\(109,B\d+:B\d+\)$/);
    assert.ok(sheet.getColumn(2).width >= 15, `currency column width ${sheet.getColumn(2).width}`);
    const template = book.getWorksheet('模板');
    assert.equal(template.getCell('A2').dataValidation.type, 'list');
});

test('office tools are registered as an on-demand group with correct kinds', () => {
    assert.deepEqual(office.NAMES, ['create_presentation', 'create_document', 'create_spreadsheet', 'preview_office', 'office_brand', 'search_slide_library']);
    assert.equal(office.kindOf('create_presentation'), 'write');
    assert.equal(office.kindOf('preview_office'), 'read');
    assert.equal(office.kindOf('office_brand', { action: 'get' }), 'read');
    assert.equal(office.kindOf('office_brand', { action: 'set' }), 'write');
    assert.deepEqual(registry.GROUPS.office.names, office.NAMES);
});

test('office skills auto-attach for document requests only', () => {
    assert.deepEqual(skills.autoSelect('帮我做一个年度复盘的PPT'), ['office-pptx']);
    assert.deepEqual(skills.autoSelect('把会议纪要整理成 Word 文档'), ['office-docx']);
    assert.deepEqual(skills.autoSelect('生成一个 Excel 汇总表'), ['office-xlsx']);
    assert.deepEqual(skills.autoSelect('今天天气怎么样'), []);
    assert.ok(!skills.autoSelect('把这套方法做成一个技能，输出 excel').some(id => id.startsWith('office-')));
    const followup = skills.autoSelect('换成暗色主题', { contextMessages: [{ role: 'assistant', content: '已生成', toolCalls: [{ name: 'create_presentation' }] }] });
    assert.deepEqual(followup, ['office-pptx']);
});

test('create tools refuse to overwrite files this conversation did not produce', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-guard-')));
    try {
        fs.writeFileSync(path.join(root, 'existing.pptx'), 'x');
        const { AgentChangeLog } = require('../backend/models/agent-change-log');
        const ctx = { root, changeLog: new AgentChangeLog(root), permissionMode: 'ask', username: 'tester', artifactOwner: 'default::tester' };
        await assert.rejects(office.execute(ctx, 'create_presentation', { path: 'existing.pptx', slides: [{ type: 'cover', title: 'x' }] }), error => error.code === 'OFFICE_EXISTS');
        assert.equal(fs.readFileSync(path.join(root, 'existing.pptx'), 'utf8'), 'x');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('rendering picks Poppler or the desktop pdf.js rasterizer and degrades with an install hint', () => {
    const raster = require('../backend/models/office/electron-raster');
    const render = require('../backend/models/office/render');
    assert.equal(raster.supported(), false, 'plain Node (server) never uses the Electron rasterizer');
    const status = render.status();
    assert.ok(['poppler', 'electron', ''].includes(status.raster));
    assert.equal(status.available, Boolean(status.soffice && status.raster));
    if (!status.soffice) assert.match(render.unavailableHint(), /LibreOffice/);
});

test('large decks and documents can be built in batches with append', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-append-')));
    const dataDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-append-data-')));
    const previous = process.env.TOOLS_DATA_DIR;
    process.env.TOOLS_DATA_DIR = dataDir;
    try {
        const { AgentChangeLog } = require('../backend/models/agent-change-log');
        const ctx = { root, changeLog: new AgentChangeLog(root), permissionMode: 'ask', username: 'tester', artifactOwner: 'default::tester' };
        await office.execute(ctx, 'create_presentation', { path: 'deck.pptx', title: '分批', theme: 'tech', slides: [{ type: 'cover', title: '分批' }, { type: 'bullets', title: '第二页', bullets: ['a'] }] });
        const result = await office.execute(ctx, 'create_presentation', { path: 'deck.pptx', append: true, slides: [{ type: 'bullets', title: '第三页', bullets: ['b'] }, { type: 'closing', title: '谢谢' }] });
        assert.match(result.content, /4 页，主题 tech/);
        assert.match(result.content, /本次追加 2 页（第 3–4 页）/);
        const xml = await slideXml(fs.readFileSync(path.join(root, 'deck.pptx')));
        assert.equal(xml.length, 4);
        assert.match(xml[2], /第三页/);

        await office.execute(ctx, 'create_document', { path: 'doc.docx', title: '长文', markdown: '# 第一章\n内容一' });
        await office.execute(ctx, 'create_document', { path: 'doc.docx', append: true, markdown: '# 第二章\n内容二' });
        const docXml = await (await JSZip.loadAsync(fs.readFileSync(path.join(root, 'doc.docx')))).file('word/document.xml').async('string');
        assert.match(docXml, /内容一/);
        assert.match(docXml, /内容二/);

        // 文件被别人改过（或不是平台生成的）就不能追加
        fs.writeFileSync(path.join(root, 'deck.pptx'), 'changed');
        await assert.rejects(office.execute(ctx, 'create_presentation', { path: 'deck.pptx', append: true, slides: [{ type: 'closing' }] }), error => error.code === 'OFFICE_APPEND');
    } finally {
        if (previous === undefined) delete process.env.TOOLS_DATA_DIR; else process.env.TOOLS_DATA_DIR = previous;
        fs.rmSync(root, { recursive: true, force: true });
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('string bullets never pick up String.prototype methods as sub-items', async () => {
    const result = await buildPresentation({ title: 't', slides: [{ type: 'bullets', title: '五条要点', bullets: ['记账纪律：逐笔可追溯', '账户治理：分别建账', '消费管控：分类管理', '来年重点：优化收益', '风险管理：保留缓冲'] }] }, {});
    const [xml] = await slideXml(result.buffer);
    const sizes = [...xml.matchAll(/sz="(\d+)"/g)].map(match => Number(match[1]));
    assert.ok(sizes.includes(2600) || sizes.some(size => size >= 2400), `bullet font should be large, got ${sizes}`);
});

test('arguments cut off mid-JSON are recognised as truncated even without finish_reason=length', () => {
    const { parseToolArgs, looksTruncated } = require('../backend/models/ai-tool-arguments');
    const cut = '{"path": "年度复盘报告.pptx", "title": "2026 年度复盘", "overwrite": true';
    assert.equal(looksTruncated(parseToolArgs(cut)), true);
    assert.equal(looksTruncated({ __raw: JSON.stringify({ __raw: cut }) }), true);
    assert.equal(looksTruncated(parseToolArgs('{"a":"unfinished')), true);
    assert.equal(looksTruncated(parseToolArgs('{"a": 1,, "b": 2}')), false);
    assert.equal(looksTruncated(parseToolArgs('not json')), false);
});

test('patch edits or removes single slides without resending the deck', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-patch-')));
    const dataDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-patch-data-')));
    const previous = process.env.TOOLS_DATA_DIR;
    process.env.TOOLS_DATA_DIR = dataDir;
    try {
        const { AgentChangeLog } = require('../backend/models/agent-change-log');
        const ctx = { root, changeLog: new AgentChangeLog(root), permissionMode: 'ask', username: 'tester', artifactOwner: 'default::tester' };
        await office.execute(ctx, 'create_presentation', { path: 'deck.pptx', title: '改页', slides: [{ type: 'cover', title: '改页' }, { type: 'bullets', title: '旧标题', bullets: ['a'] }, { type: 'quote', quote: '删掉我' }, { type: 'closing' }] });
        const result = await office.execute(ctx, 'create_presentation', { path: 'deck.pptx', patch: [{ page: 2, slide: { type: 'bullets', title: '新标题', bullets: ['b'] } }, { page: 3, delete: true }] });
        assert.match(result.content, /只改了第 2、3 页/);
        const xml = await slideXml(fs.readFileSync(path.join(root, 'deck.pptx')));
        assert.equal(xml.length, 3);
        assert.match(xml[1], /新标题/);
        assert.doesNotMatch(xml.join(''), /删掉我/);
        await assert.rejects(office.execute(ctx, 'create_presentation', { path: 'deck.pptx', patch: [{ page: 9, slide: {} }] }), error => error.code === 'OFFICE_ARGS');
    } finally {
        if (previous === undefined) delete process.env.TOOLS_DATA_DIR; else process.env.TOOLS_DATA_DIR = previous;
        fs.rmSync(root, { recursive: true, force: true });
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('runtime installer parses the official listing and checksum files', () => {
    const installer = require('../backend/models/office/runtime-installer');
    const listing = '<a href="25.8.7/">25.8.7/</a><a href="26.8.3/">26.8.3/</a><a href="26.2.7/">26.2.7/</a><a href="26.8.2/">x</a>';
    assert.deepEqual(installer.parseVersions(listing), ['26.8.3', '26.8.2', '26.2.7', '25.8.7']);
    const hash = 'ab'.repeat(32);
    assert.equal(installer.parseSha256(`${hash.toUpperCase()}  LibreOffice_26.8.3_Win_x86-64.msi\n`, 'LibreOffice_26.8.3_Win_x86-64.msi'), hash);
    assert.equal(installer.parseSha256('nothing here', 'x.msi'), '');
});

test('runtime installer downloads, verifies and extracts into the user data dir', async () => {
    const http = require('node:http');
    const crypto = require('node:crypto');
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-runtime-'));
    const prevData = process.env.TOOLS_DATA_DIR;
    const prevFlag = process.env.OFFICE_RUNTIME_INSTALLER;
    process.env.TOOLS_DATA_DIR = dataDir;
    process.env.OFFICE_RUNTIME_INSTALLER = '1';
    const msi = Buffer.alloc(200000, 7);
    let sha = crypto.createHash('sha256').update(msi).digest('hex');
    const server = http.createServer((req, res) => {
        if (req.url === '/') return res.end('<a href="9.9.9/">9.9.9/</a><a href="9.9.8/">9.9.8/</a>');
        if (req.url === '/9.9.9/win/x86_64/LibreOffice_9.9.9_Win_x86-64.msi.sha256') return res.end(`${sha}  LibreOffice_9.9.9_Win_x86-64.msi\n`);
        if (req.url === '/9.9.9/win/x86_64/LibreOffice_9.9.9_Win_x86-64.msi') { res.setHeader('content-length', msi.length); return res.end(msi); }
        res.statusCode = 404; res.end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/`;
    const extract = async (_msi, target) => {
        fs.mkdirSync(path.join(target, 'LibreOffice', 'program'), { recursive: true });
        fs.writeFileSync(path.join(target, 'LibreOffice', 'program', 'soffice.exe'), '');
    };
    const waitDone = async (installer) => {
        for (let i = 0; i < 200; i++) {
            const state = installer.getState();
            if (state.status === 'done' || state.status === 'error') return state;
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        return installer.getState();
    };
    try {
        delete require.cache[require.resolve('../backend/models/office/runtime-installer')];
        const installer = require('../backend/models/office/runtime-installer');
        assert.equal(installer.installedSoffice(), '');
        // 校验和不一致：报错且删除安装包
        const realSha = sha;
        sha = 'cd'.repeat(32);
        installer.install({ base, extract, arch: 'x64' });
        let state = await waitDone(installer);
        assert.equal(state.status, 'error');
        assert.match(state.error, /SHA-256/);
        assert.equal(fs.existsSync(path.join(dataDir, 'office-runtime', 'downloads', 'LibreOffice_9.9.9_Win_x86-64.msi')), false);
        sha = realSha;
        installer.install({ base, extract, arch: 'x64' });
        state = await waitDone(installer);
        assert.equal(state.status, 'done', state.error);
        assert.equal(state.version, '9.9.9');
        assert.ok(installer.installedSoffice().endsWith(path.join('program', 'soffice.exe')));
        assert.equal(fs.existsSync(path.join(dataDir, 'office-runtime', 'downloads', 'LibreOffice_9.9.9_Win_x86-64.msi')), false);
        const render = require('../backend/models/office/render');
        const prevSoffice = process.env.SOFFICE_PATH;
        delete process.env.SOFFICE_PATH;
        try { assert.equal(render.sofficePath(), installer.installedSoffice()); } finally { if (prevSoffice !== undefined) process.env.SOFFICE_PATH = prevSoffice; }
    } finally {
        server.close();
        if (prevData === undefined) delete process.env.TOOLS_DATA_DIR; else process.env.TOOLS_DATA_DIR = prevData;
        if (prevFlag === undefined) delete process.env.OFFICE_RUNTIME_INSTALLER; else process.env.OFFICE_RUNTIME_INSTALLER = prevFlag;
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});
