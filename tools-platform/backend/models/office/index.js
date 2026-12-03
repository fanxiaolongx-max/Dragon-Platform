// Dragon Claw 的办公文档工具：生成 PPT / Word / Excel，渲染预览自查，团队品牌，素材库检索。
// 由 agent-tools-service 登记（工具分组 office），按工作区写入规则落盘、记入会话更改（可撤销），按类别走审批。
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const guard = require('../agent-path-guard');
const artifacts = require('../agent-artifacts');
const { list: listThemes } = require('./themes');
const render = require('./render');
const brandStore = require('./brand');

const THEME_KEYS = listThemes().map(item => item.key);
const THEME_TEXT = listThemes().map(item => `${item.key}（${item.label}）`).join('、');

const SLIDE_HELP = [
    '每页一个对象，type 决定版式：',
    'cover 封面 {title, subtitle, meta?（日期/部门等一行小字）}；agenda 目录 {items:[...]}；section 章节页 {title, subtitle}；',
    'bullets 要点 {title, kicker?, bullets:["引导语：说明", {text, sub:[...]}], image?, takeaway?}；',
    'cards 卡片 2–6 张 {title, cards:[{title, text, value?}], takeaway?}；stats 大数字 2–4 个 {title, stats:[{value, label, note}], takeaway?}；',
    'chart 原生图表 {title, chart:{type: column|bar|stacked|line|area|pie|doughnut, categories:[...], series:[{name, values:[...]}], unit?, source?}, insights?:[...]}；',
    'table 表格 ≤14 行 {title, columns:[...], rows:[[...]], highlight_rows?:[行号从 1 起], note?}；',
    'timeline 时间轴 ≤6 {title, steps:[{label, title, text}]}；process 流程 ≤6 {title, steps:[{title, text}]}；',
    'comparison 左右对比 {title, left:{title, bullets}, right:{title, bullets}, verdict?}；quote 引言 {quote, author}；',
    'image 整页图片 {title?, image, caption?}；closing 结束页 {title, subtitle, contact}；library 素材库原页 {asset_id}（先用 search_slide_library 查）。',
    '任意页可加 notes（演讲备注）。'
].join('');

const DEFINITIONS = [
    {
        name: 'create_presentation',
        kind: 'write',
        description: `生成原生可编辑的 PowerPoint（.pptx，16:9）。你只写内容和选版式，配色、字号、对齐、页码由系统统一排版，文字过多会自动缩小并给出警告。生成后自动渲染总览图附给你检查；发现溢出、拥挤、空白过多就修改 slides 后用同一 path 重新生成。${SLIDE_HELP}`,
        parameters: {
            type: 'object',
            properties: {
                path: { type: 'string', description: '保存路径（相对工作目录），如 报告/年度复盘.pptx；不填按标题命名' },
                title: { type: 'string', description: '演示文稿标题（也用于页脚）' },
                author: { type: 'string' },
                date: { type: 'string' },
                theme: { type: 'string', enum: THEME_KEYS, description: `主题：${THEME_TEXT}。不填时用团队品牌默认主题，再没有则商务蓝` },
                slides: { type: 'array', description: '幻灯片列表，最多 60 页。超过 8 页时分批：第一次传前 6–8 页，之后同一 path 设 append=true 追加剩余页，避免一次输出过长被截断', items: { type: 'object', properties: { type: { type: 'string' } }, required: ['type'] } },
                append: { type: 'boolean', description: 'true 时把 slides 追加到同一 path 上一次生成的页面之后（标题、主题等沿用上次，可覆盖）' },
                patch: { type: 'array', description: '只改个别页：[{page: 8, slide: {...新内容}}]，其余页沿用同一 path 上一次生成的内容，不用再传 slides。自查后修页优先用它', items: { type: 'object', properties: { page: { type: 'integer' }, slide: { type: 'object' }, delete: { type: 'boolean' } }, required: ['page'] } },
                overwrite: { type: 'boolean', description: '目标文件已存在且不是本次对话生成的时，需设 true 才覆盖' }
            },
            required: []
        }
    },
    {
        name: 'create_document',
        kind: 'write',
        description: '把 Markdown 排版成正式的 Word 文档（.docx，A4）：自动封面、可点击目录（标题多时）、多级标题、列表、表格（表头配色、斑马纹、数字右对齐）、提示框（> [!NOTE]/[!TIP]/[!WARNING]）、代码块、图片（![说明](路径)）、分页（单独一行 [分页]）、页眉页脚和“第 X 页 / 共 Y 页”。生成后自动渲染总览图附给你检查。',
        parameters: {
            type: 'object',
            properties: {
                path: { type: 'string', description: '保存路径（相对工作目录），如 方案/质量提升方案.docx；不填按标题命名' },
                title: { type: 'string', description: '文档标题（封面与页眉）' },
                subtitle: { type: 'string' },
                author: { type: 'string' },
                organization: { type: 'string' },
                date: { type: 'string' },
                markdown: { type: 'string', description: '正文 Markdown。用 # 一级标题组织章节；不要在正文里重复写文档标题。长文档分批：先写前几章，之后同一 path 设 append=true 追加后续章节' },
                append: { type: 'boolean', description: 'true 时把 markdown 接在同一 path 上一次生成的正文之后（封面、标题等沿用上次）' },
                theme: { type: 'string', enum: THEME_KEYS, description: `配色主题：${THEME_TEXT}` },
                style: { type: 'string', enum: ['modern', 'formal'], description: 'modern 现代（微软雅黑，默认）；formal 公文风（宋体正文 + 黑体标题、行距更大）' },
                cover: { type: 'boolean', description: '是否生成封面，默认有标题就生成' },
                toc: { type: 'boolean', description: '是否生成目录，默认标题达到 6 个时生成' },
                overwrite: { type: 'boolean' }
            },
            required: ['markdown']
        }
    },
    {
        name: 'create_spreadsheet',
        kind: 'write',
        description: '生成格式规范的 Excel（.xlsx）：表头配色、斑马纹、数字/百分比/金额/日期格式、冻结表头、筛选、合计行（筛选后只算可见行）、条件格式（dataBar 数据条、colorScale 色阶、above/below/equal 高亮）、下拉选项（填报模板）。单元格写 "=公式" 即为公式，公式里 {r} 代表当前行号，{first}/{last} 代表数据首行/末行，如 "=C{r}*D{r}"、"=SUM(E{first}:E{last})"。生成后会用 LibreOffice 重算公式，报告 #REF!、#DIV/0! 等错误。',
        parameters: {
            type: 'object',
            properties: {
                path: { type: 'string', description: '保存路径（相对工作目录），如 数据/站点指标.xlsx；不填按标题命名' },
                title: { type: 'string' },
                theme: { type: 'string', enum: THEME_KEYS },
                sheets: {
                    type: 'array',
                    description: '工作表列表，最多 20 个',
                    items: {
                        type: 'object',
                        properties: {
                            name: { type: 'string', description: '工作表名（≤31 字）' },
                            title: { type: 'string', description: '表格上方的大标题（可选）' },
                            subtitle: { type: 'string', description: '标题下的说明，如数据口径、更新时间' },
                            columns: { type: 'array', description: '列定义：{header, format: text|int|number|percent|currency|usd|date|datetime|month, width?, total?: sum|avg|count|min|max, options?: [下拉选项], wrap?, align?}；percent 列写小数（0.32）或带 % 的文字', items: { type: 'object' } },
                            rows: { type: 'array', description: '数据行：二维数组（与 columns 顺序一致）或对象数组', items: {} },
                            conditional: { type: 'array', description: '条件格式：[{column: 列名, type: dataBar|colorScale|above|below|equal, value?, tone?: good|bad, reverse?}]', items: { type: 'object' } },
                            notes: { type: 'array', items: { type: 'string' }, description: '表格下方的备注' },
                            freeze: { type: 'boolean', description: '冻结表头，默认 true' },
                            freeze_columns: { type: 'integer', description: '同时冻结左侧几列' },
                            filter: { type: 'boolean', description: '表头筛选，默认 true' },
                            blank_rows: { type: 'integer', description: '在数据后预留多少空行（带格式与下拉），做填报模板时用' },
                            total_label: { type: 'string', description: '合计行第一列的文字，默认“合计”' }
                        }
                    }
                },
                overwrite: { type: 'boolean' }
            },
            required: ['sheets']
        }
    },
    {
        name: 'preview_office',
        kind: 'read',
        description: '把 PPT / Word / Excel / PDF 渲染成图片：返回带页码的总览图（一次看全）和指定页的大图，用来检查版式或看懂现有文档的样子。',
        parameters: {
            type: 'object',
            properties: {
                path: { type: 'string', description: '文件路径（相对工作目录或附件完整路径）' },
                pages: { type: 'array', items: { type: 'integer' }, description: '要看大图的页码（最多 4 页），如 [3, 5]' }
            },
            required: ['path']
        }
    },
    {
        name: 'office_brand',
        kind: 'write',
        description: '团队品牌（企业模板）：设置后，本团队生成的 PPT / Word / Excel 自动套用主色、强调色、字体风格、公司名、页脚和 Logo。action=get 查看，set 修改（只改传入的字段），clear 清除。用户说“以后都用我们公司的配色/Logo”时使用。',
        parameters: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['get', 'set', 'clear'] },
                company: { type: 'string', description: '公司或团队名' },
                footer: { type: 'string', description: '页脚文字，如“XX 公司 内部资料”' },
                primary: { type: 'string', description: '主色，如 #C7000B' },
                accent: { type: 'string', description: '强调色' },
                theme: { type: 'string', enum: THEME_KEYS, description: '默认主题' },
                font_style: { type: 'string', enum: ['modern', 'formal'], description: 'modern 微软雅黑；formal 宋体 + 黑体（公文）' },
                logo: { type: 'string', description: 'Logo 图片路径（PNG/JPG，用户上传的附件或工作目录里的图片）；传空字符串去掉 Logo' }
            },
            required: ['action']
        }
    },
    {
        name: 'search_slide_library',
        kind: 'read',
        description: '在团队的胶片素材库里按关键词找现成的 PPT 页面（企业模板页、产品介绍、组织架构等），返回素材 ID、页面类型、摘要和缩略图总览。要用某页时，在 create_presentation 的 slides 里放 {type:"library", asset_id}，该页会原样（保留原设计）拼进新 PPT。',
        parameters: {
            type: 'object',
            properties: {
                query: { type: 'string', description: '关键词，如“公司介绍”“组织架构”“封面”' },
                page_type: { type: 'string', description: '页面类型筛选，如 封面页、目录页、内容页、结束页' },
                limit: { type: 'integer', description: '最多返回几页，默认 12，最多 30' }
            }
        }
    }
];

const KINDS = new Map(DEFINITIONS.map(item => [item.name, item.kind]));
function kindOf(name, args = {}) {
    if (name === 'office_brand' && (args?.action || 'get') === 'get') return 'read';
    return KINDS.get(name) || null;
}

function toolError(code, message) {
    return Object.assign(new Error(message), { code });
}

function formatSize(bytes) {
    return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function withTenant(ctx, task) {
    if (!ctx?.tenantId) return task();
    return require('../tenant-context').runWithTenant(ctx.tenantId, task);
}

function safeFileName(title, ext) {
    const base = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || `文档-${new Date().toISOString().slice(0, 10)}`;
    return `${base}${ext}`;
}

/** 输出路径：不填按标题命名；扩展名不对就补上或报错；不能覆盖本次对话之外已有的文件（除非 overwrite） */
// 分批生成：记下每个文件最后一次的生成参数，append=true 时在其后追加。按文件的修改时间和大小校验，文件被别人改过就不再追加
function specFile(abs) {
    return path.join(render.baseDir(), 'specs', `${require('crypto').createHash('sha1').update(path.resolve(abs)).digest('hex')}.json`);
}

async function saveSpec(abs, spec) {
    try {
        const stat = await fsp.stat(abs);
        const file = specFile(abs);
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(file, JSON.stringify({ mtimeMs: stat.mtimeMs, size: stat.size, spec }), { mode: 0o600 });
    } catch (_error) { /* 记不下只影响追加 */ }
}

async function loadSpec(abs) {
    const stat = await fsp.stat(abs).catch(() => null);
    if (!stat) throw toolError('OFFICE_APPEND', '要追加的文件不存在：先不带 append 生成第一批内容');
    const saved = await fsp.readFile(specFile(abs), 'utf8').then(JSON.parse).catch(() => null);
    if (!saved || saved.size !== stat.size || Math.abs(saved.mtimeMs - stat.mtimeMs) > 1) {
        throw toolError('OFFICE_APPEND', '这个文件不是平台上一次生成的版本（或已被修改），不能追加；请把全部内容一次生成，或换个文件名');
    }
    return saved.spec;
}

function mergeArgs(previous, args, listKey) {
    const merged = { ...previous };
    for (const [key, value] of Object.entries(args)) {
        if (key === 'append' || key === listKey || value === undefined || value === null || value === '') continue;
        merged[key] = value;
    }
    return merged;
}

async function resolveOutput(ctx, args, ext, title) {
    let input = String(args.path || '').trim() || safeFileName(title, ext);
    const current = path.extname(input).toLowerCase();
    if (!current) input += ext;
    else if (current !== ext) throw toolError('OFFICE_ARGS', `文件扩展名应为 ${ext}：${input}`);
    const allowOutside = ctx.permissionMode === 'full' && !ctx.confined;
    const abs = guard.resolveInsideRoot(ctx.root, input, { allowOutside });
    guard.assertNotSecretFile(abs);
    guard.assertNotSystemCritical(abs, '写入');
    const display = guard.toDisplayPath(ctx.root, abs);
    const stat = await fsp.stat(abs).catch(() => null);
    if (stat?.isDirectory()) throw toolError('OFFICE_IS_DIR', `${display} 是目录`);
    const ours = Boolean(ctx.changeLog?.entries?.has?.(display));
    if (stat && !ours && args.overwrite !== true && args.append !== true && !Array.isArray(args.patch)) {
        throw toolError('OFFICE_EXISTS', `${display} 已存在（不是本次对话生成的）。确认要覆盖请设 overwrite=true，或换一个文件名。`);
    }
    return { abs, display, exists: Boolean(stat) };
}

/** 文档里引用的图片：工作目录内、本人的附件与生成图片、团队 Logo */
function imageResolver(ctx, brand) {
    return file => {
        const raw = String(file || '').trim().replace(/^<|>$/g, '');
        if (!raw) return '';
        if (brand?.logoPath && path.resolve(raw) === path.resolve(brand.logoPath)) return brand.logoPath;
        const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(ctx.root || '.', raw);
        const inRoot = ctx.root && (guard.isInside(ctx.root, abs) || guard.samePath?.(ctx.root, abs));
        const owned = ctx.artifactOwner && artifacts.ownsFile(ctx.artifactOwner, abs);
        if (!inRoot && !owned && !(ctx.permissionMode === 'full' && !ctx.confined)) throw toolError('OFFICE_IMAGE_FORBIDDEN', `图片不在工作目录或你的附件里：${raw}`);
        guard.assertNotSecretFile(abs);
        return abs;
    };
}

async function writeOutput(ctx, target, buffer) {
    ctx.changeLog?.snapshotBefore(target.display, target.abs);
    await fsp.mkdir(path.dirname(target.abs), { recursive: true });
    const tmp = `${target.abs}.dragon-claw-${process.pid}-${Date.now()}.tmp`;
    await fsp.writeFile(tmp, buffer);
    await fsp.rename(tmp, target.abs);
    const entry = ctx.changeLog?.recordAfter(target.display);
    return entry ? { path: entry.path, kind: entry.kind, added: entry.added, removed: entry.removed, source: 'agent' } : null;
}

async function previewFor(ctx, file, { maxSheetPages } = {}) {
    try {
        const preview = await render.renderPreview(file, { owner: ctx.artifactOwner, maxSheetPages });
        return preview;
    } catch (error) {
        return { available: false, hint: `预览渲染失败：${error.message}（文件本身已生成）`, sheets: [], pageImages: [] };
    }
}

function finish({ target, size, kindLabel, detail, warnings, preview, change, extra = '' }) {
    const lines = [`已${target.exists ? '更新' : '生成'}${kindLabel}：${target.abs}（${formatSize(size)}${detail ? `，${detail}` : ''}）`];
    if (warnings.length) lines.push(`排版提醒（请据此调整后重新生成）：\n- ${warnings.slice(0, 20).join('\n- ')}`);
    if (extra) lines.push(extra);
    if (preview.available && preview.sheets.length) {
        lines.push(`已渲染总览图（带页码）并附给你：${preview.sheets.join('、')}。请逐页检查：文字是否溢出或被截断、元素是否重叠、页面是否过空或过挤、配色是否协调。有问题就修改内容后用同一 path 重新生成；确认无误再回复用户。`);
    } else if (preview.hint) lines.push(preview.hint);
    lines.push(`回复用户时把完整路径 ${target.abs} 单独写一行，界面会显示文件卡片，点开即可预览和下载；并用一两句话说明结构，不要逐页复述内容。`);
    return {
        content: lines.join('\n\n'),
        summary: `${target.display} · ${detail || formatSize(size)}${warnings.length ? ` · ${warnings.length} 条提醒` : ''}`,
        change,
        artifactPath: target.abs,
        imagePaths: preview.sheets?.slice(0, 2) || [],
        previewPaths: preview.sheets || []
    };
}

async function createPresentation(ctx, args = {}) {
    const brand = await brandStore.load().catch(() => null);
    let spec = { ...args, title: args.title || args.slides?.find?.(item => item?.type === 'cover')?.title };
    const target = await resolveOutput(ctx, args, '.pptx', spec.title);
    let appended = 0;
    let patched = [];
    if (Array.isArray(args.patch) && args.patch.length) {
        if (args.append === true || Array.isArray(args.slides)) throw toolError('OFFICE_ARGS', 'patch 只改个别页，不要同时传 slides 或 append');
        const previous = await loadSpec(target.abs);
        const slides = [...(previous.slides || [])];
        const removals = [];
        for (const change of args.patch) {
            const page = Number(change?.page);
            if (!Number.isInteger(page) || page < 1 || page > slides.length) throw toolError('OFFICE_ARGS', `patch 的页码 ${change?.page} 不存在（共 ${slides.length} 页）`);
            if (change.delete === true) removals.push(page);
            else if (change.slide && typeof change.slide === 'object') slides[page - 1] = change.slide;
            else throw toolError('OFFICE_ARGS', `patch 第 ${page} 页缺少 slide`);
            patched.push(page);
        }
        for (const page of removals.sort((a, b) => b - a)) slides.splice(page - 1, 1);
        spec = { ...mergeArgs(previous, args, 'slides'), slides };
        delete spec.patch;
    } else if (!Array.isArray(args.slides) || !args.slides.length) {
        throw toolError('OFFICE_ARGS', 'slides 不能为空（只改个别页请用 patch）');
    }
    if (args.append === true) {
        const previous = await loadSpec(target.abs);
        appended = Array.isArray(args.slides) ? args.slides.length : 0;
        spec = { ...mergeArgs(previous, args, 'slides'), slides: [...(previous.slides || []), ...(Array.isArray(args.slides) ? args.slides : [])] };
    }
    delete spec.append;
    const { buildPresentation } = require('./pptx-builder');
    const built = await buildPresentation(spec, { brand, resolveImage: imageResolver(ctx, brand) });
    let buffer = built.buffer;
    if (built.library.length) buffer = await require('./library').insertSlides(buffer, built.library);
    const change = await writeOutput(ctx, target, buffer);
    await saveSpec(target.abs, spec);
    const preview = await previewFor(ctx, target.abs);
    const extra = appended ? `本次追加 ${appended} 页（第 ${built.slides - appended + 1}–${built.slides} 页）。还有内容就继续 append=true 追加。`
        : patched.length ? `本次只改了第 ${[...new Set(patched)].sort((a, b) => a - b).join('、')} 页，其余页沿用上次。` : '';
    return finish({ target, size: buffer.length, kindLabel: ' PPT', detail: `${built.slides} 页，主题 ${built.theme}${built.library.length ? `，含素材库 ${built.library.length} 页` : ''}`, warnings: built.warnings, preview, change, extra });
}

async function createDocument(ctx, args = {}) {
    const brand = await brandStore.load().catch(() => null);
    const target = await resolveOutput(ctx, args, '.docx', args.title);
    let spec = { ...args };
    if (args.append === true) {
        const previous = await loadSpec(target.abs);
        spec = { ...mergeArgs(previous, args, 'markdown'), markdown: `${previous.markdown || ''}\n\n${args.markdown || ''}` };
    }
    delete spec.append;
    const { buildDocument } = require('./docx-builder');
    const built = await buildDocument(spec, { brand, resolveImage: imageResolver(ctx, brand) });
    const change = await writeOutput(ctx, target, built.buffer);
    await saveSpec(target.abs, spec);
    const preview = await previewFor(ctx, target.abs);
    return finish({ target, size: built.buffer.length, kindLabel: ' Word 文档', detail: preview.pages ? `${preview.pages} 页` : '', warnings: built.warnings, preview, change });
}

async function createSpreadsheet(ctx, args = {}) {
    const brand = await brandStore.load().catch(() => null);
    const target = await resolveOutput(ctx, args, '.xlsx', args.title || args.sheets?.[0]?.title || args.sheets?.[0]?.name);
    const { buildWorkbook } = require('./xlsx-builder');
    const built = await buildWorkbook(args, { brand });
    const change = await writeOutput(ctx, target, built.buffer);
    const hasFormula = (args.sheets || []).some(sheet => sheet?.columns?.some?.(col => col?.total) || JSON.stringify(sheet?.rows || []).includes('"='));
    let extra = built.sheets.map(sheet => `「${sheet.name}」${sheet.rows} 行 × ${sheet.columns} 列（表头在第 ${sheet.headerRow} 行，数据 ${sheet.first}–${sheet.last} 行${sheet.totalRow ? `，合计在第 ${sheet.totalRow} 行` : ''}）`).join('；');
    if (hasFormula) {
        const check = await render.checkFormulas(target.abs).catch(error => ({ checked: false, error: error.message, errors: [] }));
        if (check.checked && check.errors.length) {
            built.warnings.push(...check.errors.map(item => `公式错误：${item.sheet}!${item.cell} = ${item.formula} → ${item.value}`));
        } else if (check.checked) extra += '\n公式已用 LibreOffice 重算，没有发现错误值。';
    }
    const preview = await previewFor(ctx, target.abs, { maxSheetPages: 6 });
    return finish({ target, size: built.buffer.length, kindLabel: ' Excel 表格', detail: `${built.sheets.length} 个工作表`, warnings: built.warnings, preview, change, extra });
}

function readablePath(ctx, input) {
    const raw = String(input || '').trim();
    if (!raw) throw toolError('OFFICE_ARGS', '缺少 path');
    const abs = path.isAbsolute(raw) ? path.resolve(raw) : guard.resolveInsideRoot(ctx.root, raw, { allowOutside: ctx.permissionMode === 'full' && !ctx.confined });
    const inRoot = ctx.root && guard.isInside(ctx.root, abs);
    const owned = ctx.artifactOwner && artifacts.ownsFile(ctx.artifactOwner, abs);
    if (!inRoot && !owned && !(ctx.permissionMode === 'full' && !ctx.confined)) throw toolError('OFFICE_FORBIDDEN', `文件不在工作目录或你的附件里：${raw}`);
    guard.assertNotSecretFile(abs);
    if (!fs.existsSync(abs)) throw toolError('OFFICE_NOT_FOUND', `文件不存在：${raw}`);
    if (!/\.(pptx|docx|xlsx|xlsm|pdf|ppt|doc|xls|odt|odp|ods)$/i.test(abs)) throw toolError('OFFICE_ARGS', '只支持 PPT / Word / Excel / PDF 文件');
    return abs;
}

async function previewOffice(ctx, args = {}) {
    const abs = readablePath(ctx, args.path);
    const preview = await render.renderPreview(abs, { owner: ctx.artifactOwner, pages: Array.isArray(args.pages) ? args.pages : [] });
    if (!preview.available) return { content: preview.hint || '无法渲染预览', summary: '预览不可用', isError: true };
    const images = [...preview.pageImages, ...preview.sheets];
    return {
        content: `「${path.basename(abs)}」共 ${preview.pages} 页${preview.truncated ? '（总览图只包含前 24 页）' : ''}。总览图：${preview.sheets.join('、')}${preview.pageImages.length ? `；大图：${preview.pageImages.join('、')}` : ''}。图片已附给你。`,
        summary: `${path.basename(abs)} · ${preview.pages} 页`,
        imagePaths: images.slice(0, 3),
        previewPaths: images
    };
}

async function officeBrand(ctx, args = {}) {
    const action = String(args.action || 'get');
    if (action === 'get') {
        const brand = await brandStore.load();
        return { content: brandStore.describe(brand), summary: brand ? '团队品牌已设置' : '尚未设置团队品牌', ...(brand?.logoPath ? { previewPaths: [brand.logoPath] } : {}) };
    }
    if (ctx.readOnly) throw toolError('OFFICE_FORBIDDEN', '只读账号不能修改团队品牌');
    if (action === 'clear') {
        await brandStore.clear();
        return { content: '已清除团队品牌，之后按所选主题生成。', summary: '已清除团队品牌' };
    }
    let logoSource;
    if (args.logo !== undefined) {
        logoSource = String(args.logo || '').trim() ? imageResolver(ctx, null)(args.logo) : '';
        if (logoSource && !fs.existsSync(logoSource)) throw toolError('OFFICE_NOT_FOUND', `Logo 图片不存在：${args.logo}`);
    }
    const brand = await brandStore.save({
        company: args.company, footer: args.footer, primary: args.primary, accent: args.accent, theme: args.theme, fontStyle: args.font_style
    }, { actor: ctx.username, logoSource });
    return { content: `已保存团队品牌：${brandStore.describe(brand)}。之后生成的 PPT / Word / Excel 会自动套用。`, summary: '已更新团队品牌', ...(brand?.logoPath ? { previewPaths: [brand.logoPath] } : {}) };
}

async function searchSlideLibrary(ctx, args = {}) {
    const items = await require('./library').search({ query: args.query, pageType: args.page_type, limit: args.limit });
    if (!items.length) return { content: `素材库里没有找到与「${args.query || ''}」相关的页面。可以换个关键词，或直接用 create_presentation 生成。`, summary: '没有匹配的素材' };
    const thumbs = items.map(item => item.thumbnail).filter(Boolean);
    let sheet = '';
    if (thumbs.length) {
        try {
            const buffer = render.contactSheet(thumbs.slice(0, 12));
            const dir = path.join(artifacts.ownerDir(ctx.artifactOwner || 'default::local'), 'office-previews');
            await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
            sheet = path.join(dir, `library-${Date.now().toString(36)}.png`);
            await fsp.writeFile(sheet, buffer, { mode: 0o600 });
        } catch (_error) { sheet = ''; }
    }
    const lines = items.map((item, index) => `${index + 1}. asset_id=${item.id}｜${item.pageType || '页面'}｜${item.title}｜${item.summary}｜来源：${item.source}${item.tags?.length ? `｜标签：${item.tags.join('、')}` : ''}`);
    return {
        content: `找到 ${items.length} 页素材${sheet ? '（缩略图总览已附给你，编号与下表一致）' : ''}：\n${lines.join('\n')}\n\n要用哪页，就在 create_presentation 的 slides 对应位置放 {"type":"library","asset_id":"…"}。`,
        summary: `素材 ${items.length} 页`,
        ...(sheet ? { imagePaths: [sheet], previewPaths: [sheet] } : {})
    };
}

const EXECUTORS = {
    create_presentation: createPresentation,
    create_document: createDocument,
    create_spreadsheet: createSpreadsheet,
    preview_office: previewOffice,
    office_brand: officeBrand,
    search_slide_library: searchSlideLibrary
};

async function execute(ctx, name, args = {}) {
    const executor = EXECUTORS[name];
    if (!executor) throw toolError('OFFICE_UNKNOWN', `未知工具：${name}`);
    return withTenant(ctx, () => executor(ctx, args || {}));
}

/** 审批卡片：写文件前展示要生成什么 */
async function preview(ctx, name, args = {}) {
    return withTenant(ctx, async () => {
        if (name === 'office_brand') {
            const fields = ['company', 'footer', 'primary', 'accent', 'theme', 'font_style', 'logo'].filter(key => args[key] !== undefined).map(key => ({ label: key, value: String(args[key] || '（清空）') }));
            return { title: args.action === 'clear' ? '清除团队品牌' : '修改团队品牌', fields };
        }
        const ext = { create_presentation: '.pptx', create_document: '.docx', create_spreadsheet: '.xlsx' }[name];
        if (!ext) return {};
        const title = args.title || args.slides?.find?.(item => item?.type === 'cover')?.title || args.sheets?.[0]?.title || args.sheets?.[0]?.name;
        const target = await resolveOutput(ctx, args, ext, title);
        const size = name === 'create_presentation' ? (Array.isArray(args.patch) ? `修改第 ${args.patch.map(item => item?.page).join('、')} 页` : `${args.append ? '追加 ' : ''}${(args.slides || []).length} 页`) : name === 'create_spreadsheet' ? `${(args.sheets || []).length} 个工作表` : `${String(args.markdown || '').length} 字`;
        return { title: { '.pptx': '生成 PPT', '.docx': '生成 Word 文档', '.xlsx': '生成 Excel 表格' }[ext], fields: [{ label: '文件', value: `${target.display}${target.exists ? '（覆盖）' : ''}` }, { label: '内容', value: size }] };
    });
}

function definitions() {
    return DEFINITIONS;
}

module.exports = { definitions, kindOf, execute, preview, NAMES: DEFINITIONS.map(item => item.name), DEFINITIONS };
