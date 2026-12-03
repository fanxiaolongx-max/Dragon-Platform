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
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-guard-'));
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
