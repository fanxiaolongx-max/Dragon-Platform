// Markdown → Word（.docx）：模型最擅长写 Markdown，这里负责把它排成正式文档。
// 支持封面、可点击目录、多级标题、有序/无序列表、表格、提示框（> 引用 / > [!NOTE]）、代码块、图片、分页、页眉页脚页码。
const fs = require('fs');
const path = require('path');
const {
    Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, BorderStyle,
    ShadingType, AlignmentType, ImageRun, ExternalHyperlink, InternalHyperlink, Bookmark, Header, Footer,
    PageNumber, LevelFormat, TableLayoutType, VerticalAlign
} = require('docx');
const { resolveTheme, mix } = require('./themes');
const fit = require('./text-fit');
const { imageSize } = require('./image-size');

const PAGE_W_TWIP = 11906; // A4
const MARGIN_TWIP = 1300;
const CONTENT_TWIP = PAGE_W_TWIP - MARGIN_TWIP * 2;
const CONTENT_PX = Math.round(CONTENT_TWIP / 15); // 1px = 15 twip（96dpi）

// ── 行内格式：**粗体** *斜体* `代码` ~~删除线~~ [链接](url) ─────────
function inlineTokens(text) {
    const tokens = [];
    const re = /(\*\*|__)(.+?)\1|(\*|_)(?!\s)(.+?)\3|`([^`]+)`|~~(.+?)~~|\[([^\]]+)\]\(([^)\s]+)\)/g;
    let last = 0;
    let match;
    const source = String(text || '');
    while ((match = re.exec(source))) {
        if (match.index > last) tokens.push({ text: source.slice(last, match.index) });
        if (match[2] !== undefined) tokens.push(...inlineTokens(match[2]).map(token => ({ ...token, bold: true })));
        else if (match[4] !== undefined) tokens.push(...inlineTokens(match[4]).map(token => ({ ...token, italics: true })));
        else if (match[5] !== undefined) tokens.push({ text: match[5], code: true });
        else if (match[6] !== undefined) tokens.push({ text: match[6], strike: true });
        else if (match[7] !== undefined) tokens.push({ text: match[7], link: match[8] });
        last = re.lastIndex;
    }
    if (last < source.length) tokens.push({ text: source.slice(last) });
    return tokens;
}

// ── 块级解析 ───────────────────────────────────────────
function parseTableRow(line) {
    return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
}

function parseMarkdown(markdown) {
    const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();
        if (!trimmed) { i += 1; continue; }
        const fence = trimmed.match(/^(```|~~~)(.*)$/);
        if (fence) {
            const body = [];
            i += 1;
            while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
            i += 1;
            blocks.push({ type: 'code', text: body.join('\n'), lang: fence[2].trim() });
            continue;
        }
        if (/^(\\pagebreak|<!--\s*pagebreak\s*-->|\[分页\])$/i.test(trimmed)) { blocks.push({ type: 'pagebreak' }); i += 1; continue; }
        const heading = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
        if (heading) { blocks.push({ type: 'heading', level: Math.min(heading[1].length, 4), text: heading[2] }); i += 1; continue; }
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { blocks.push({ type: 'divider' }); i += 1; continue; }
        const image = trimmed.match(/^!\[([^\]]*)\]\((?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\)$/);
        if (image) { blocks.push({ type: 'image', alt: image[1], src: image[2] || image[3] }); i += 1; continue; }
        if (trimmed.startsWith('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
            const header = parseTableRow(trimmed);
            const aligns = parseTableRow(lines[i + 1]).map(cell => (/^:-+:$/.test(cell) ? 'center' : /-+:$/.test(cell) ? 'right' : 'left'));
            const rows = [];
            i += 2;
            while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(parseTableRow(lines[i++]));
            blocks.push({ type: 'table', header, aligns, rows });
            continue;
        }
        if (trimmed.startsWith('>')) {
            const body = [];
            while (i < lines.length && lines[i].trim().startsWith('>')) body.push(lines[i++].trim().replace(/^>\s?/, ''));
            let kind = 'note';
            const marker = body[0]?.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
            if (marker) { kind = marker[1].toLowerCase(); body[0] = marker[2]; if (!body[0]) body.shift(); }
            blocks.push({ type: 'callout', kind, paragraphs: body.join('\n').split(/\n\s*\n/).map(text => text.replace(/\n/g, ' ').trim()).filter(Boolean) });
            continue;
        }
        const listItem = line.match(/^(\s*)([-*+]|\d+[.)、])\s+(.*)$/);
        if (listItem) {
            const items = [];
            while (i < lines.length) {
                const current = lines[i].match(/^(\s*)([-*+]|\d+[.)、])\s+(.*)$/);
                if (current) {
                    const indent = current[1].replace(/\t/g, '    ').length;
                    items.push({ level: Math.min(Math.floor(indent / 2), 2), ordered: /\d/.test(current[2]), text: current[3] });
                    i += 1;
                } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
                    items[items.length - 1].text += ` ${lines[i].trim()}`; // 列表项的续行
                    i += 1;
                } else break;
            }
            // 缩进按出现过的层级归一（有人用 4 空格缩进）
            const levels = [...new Set(items.map(item => item.level))].sort();
            items.forEach(item => { item.level = levels.indexOf(item.level); });
            blocks.push({ type: 'list', items });
            continue;
        }
        const para = [];
        while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|~~~|>|\||(\s*)([-*+]|\d+[.)、])\s)/.test(lines[i].trim()) && !/^!\[/.test(lines[i].trim())) para.push(lines[i++].trim());
        if (para.length) blocks.push({ type: 'paragraph', text: para.join(' ') });
        else i += 1;
    }
    return blocks;
}

class DocBuilder {
    constructor(spec, { brand = null, resolveImage = file => file } = {}) {
        this.spec = spec || {};
        this.t = resolveTheme(spec.theme, brand);
        this.formal = (brand?.fontStyle === 'formal') || spec.style === 'formal';
        if (this.formal) this.t.fonts = { heading: 'SimHei', body: 'SimSun', mono: 'Consolas' };
        this.resolveImage = resolveImage;
        this.warnings = [];
        this.headings = [];
        this.bookmarkSeq = 0;
        this.orderedInstance = 0;
        // 暗色主题用于文档时取主色作强调，正文保持白底黑字
        this.ink = this.t.dark ? '1F2937' : this.t.text;
        this.headColor = this.t.dark ? '0F172A' : this.t.primary;
        this.accent = this.t.accent;
        this.surface = this.t.dark ? 'F1F5F9' : this.t.surface;
        this.line = this.t.dark ? 'CBD5E1' : this.t.line;
    }

    font(kind = 'body') {
        const name = kind === 'mono' ? this.t.fonts.mono : kind === 'heading' ? this.t.fonts.heading : this.t.fonts.body;
        return { ascii: name, hAnsi: name, eastAsia: name, cs: name };
    }

    runs(text, base = {}) {
        return inlineTokens(text).map(token => {
            const options = {
                text: token.text, bold: token.bold || base.bold, italics: token.italics || base.italics, strike: token.strike,
                font: this.font(token.code ? 'mono' : base.font || 'body'), color: base.color, size: base.size
            };
            if (token.code) return new TextRun({ ...options, shading: { type: ShadingType.CLEAR, fill: 'F3F4F6', color: 'auto' }, size: (base.size || 22) - 2 });
            if (token.link) {
                if (/^https?:\/\//i.test(token.link)) return new ExternalHyperlink({ link: token.link, children: [new TextRun({ ...options, color: this.accent, underline: {} })] });
                return new TextRun({ ...options, color: this.accent });
            }
            return new TextRun(options);
        });
    }

    heading(block) {
        const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];
        const anchor = `h_${++this.bookmarkSeq}`;
        if (block.level <= 2) this.headings.push({ level: block.level, text: block.text.replace(/[*_`]/g, ''), anchor });
        return new Paragraph({
            heading: levels[block.level - 1],
            children: [new Bookmark({ id: anchor, children: this.runs(block.text) })]
        });
    }

    paragraph(text, extra = {}) {
        return new Paragraph({ children: this.runs(text), ...extra });
    }

    list(block) {
        let instance = null;
        return block.items.map(item => {
            if (item.ordered && instance === null) instance = ++this.orderedInstance;
            return new Paragraph({
                children: this.runs(item.text),
                numbering: item.ordered ? { reference: 'ordered', level: item.level, instance } : { reference: 'bullets', level: item.level },
                spacing: { after: 80 }
            });
        });
    }

    table(block) {
        const columns = block.header.length;
        const rows = block.rows.map(row => Array.from({ length: columns }, (_, c) => row[c] ?? ''));
        const numeric = block.header.map((_, c) => rows.length > 0 && rows.every(row => !String(row[c]).trim() || /^[-+]?[¥$€]?[\d,.]+%?[万亿kKmM]?$/.test(String(row[c]).trim())));
        const weights = block.header.map((head, c) => Math.max(4, Math.min(36, Math.max(fit.displayWidth(head), ...rows.map(row => fit.displayWidth(row[c]))))));
        const sum = weights.reduce((a, b) => a + b, 0);
        const widths = weights.map(wt => Math.round((wt / sum) * CONTENT_TWIP));
        const size = columns >= 6 ? 18 : 20;
        const border = { style: BorderStyle.SINGLE, size: 4, color: this.line };
        const cell = (text, c, { header = false, zebra = false } = {}) => new TableCell({
            width: { size: widths[c], type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 70, bottom: 70, left: 110, right: 110 },
            shading: header ? { type: ShadingType.CLEAR, fill: this.headColor, color: 'auto' } : zebra ? { type: ShadingType.CLEAR, fill: this.surface, color: 'auto' } : undefined,
            children: [new Paragraph({
                alignment: header ? (numeric[c] ? AlignmentType.RIGHT : AlignmentType.LEFT) : (block.aligns?.[c] === 'center' ? AlignmentType.CENTER : numeric[c] || block.aligns?.[c] === 'right' ? AlignmentType.RIGHT : AlignmentType.LEFT),
                spacing: { after: 0, line: 280 },
                children: this.runs(text, { bold: header, color: header ? 'FFFFFF' : this.ink, size })
            })]
        });
        return [new Table({
            width: { size: CONTENT_TWIP, type: WidthType.DXA },
            columnWidths: widths,
            layout: TableLayoutType.FIXED,
            borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
            rows: [
                new TableRow({ tableHeader: true, children: block.header.map((head, c) => cell(head, c, { header: true })) }),
                ...rows.map((row, r) => new TableRow({ cantSplit: true, children: row.map((text, c) => cell(text, c, { zebra: r % 2 === 1 })) }))
            ]
        }), new Paragraph({ spacing: { after: 120 }, children: [] })];
    }

    callout(block) {
        const colors = { note: this.accent, tip: '16A34A', important: '7C3AED', warning: 'D97706', caution: 'DC2626' };
        const labels = { note: '', tip: '提示', important: '重要', warning: '注意', caution: '警告' };
        const color = colors[block.kind] || this.accent;
        const fill = mix(color, 'FFFFFF', 0.92);
        const common = {
            border: { left: { style: BorderStyle.SINGLE, size: 24, color, space: 10 } },
            shading: { type: ShadingType.CLEAR, fill, color: 'auto' },
            indent: { left: 200, right: 200 }
        };
        const paragraphs = block.paragraphs.length ? block.paragraphs : [''];
        return paragraphs.map((text, index) => new Paragraph({
            ...common,
            spacing: { before: index === 0 ? 120 : 0, after: index === paragraphs.length - 1 ? 200 : 60 },
            children: [
                ...(index === 0 && labels[block.kind] ? [new TextRun({ text: `${labels[block.kind]}　`, bold: true, color, font: this.font('heading') })] : []),
                ...this.runs(text)
            ]
        }));
    }

    code(block) {
        const lines = block.text.split('\n');
        return lines.map((text, index) => new Paragraph({
            shading: { type: ShadingType.CLEAR, fill: 'F3F4F6', color: 'auto' },
            spacing: { before: index === 0 ? 120 : 0, after: index === lines.length - 1 ? 200 : 0, line: 260 },
            indent: { left: 120, right: 120 },
            children: [new TextRun({ text: text || ' ', font: this.font('mono'), size: 18, color: '374151' })]
        }));
    }

    image(block) {
        try {
            const abs = this.resolveImage(block.src);
            if (!abs || !fs.existsSync(abs)) throw new Error(`图片不存在：${block.src}`);
            const size = imageSize(abs);
            const width = Math.min(CONTENT_PX, size.width);
            const height = Math.round(size.height * (width / size.width));
            const out = [new Paragraph({
                alignment: AlignmentType.CENTER, spacing: { before: 120, after: block.alt ? 60 : 200 }, keepNext: Boolean(block.alt),
                children: [new ImageRun({ type: size.type === 'jpg' ? 'jpg' : size.type, data: fs.readFileSync(abs), transformation: { width, height } })]
            })];
            if (block.alt) out.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 200 }, children: [new TextRun({ text: block.alt, size: 18, color: '6B7280', font: this.font() })] }));
            return out;
        } catch (error) {
            this.warnings.push(error.message);
            return [];
        }
    }

    divider() {
        return new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: this.line, space: 4 } }, spacing: { before: 120, after: 240 }, children: [] });
    }

    body(blocks) {
        const out = [];
        let pageBreakNext = false;
        for (const block of blocks) {
            let items = [];
            if (block.type === 'heading') items = [this.heading(block)];
            else if (block.type === 'paragraph') items = [this.paragraph(block.text)];
            else if (block.type === 'list') items = this.list(block);
            else if (block.type === 'table') items = this.table(block);
            else if (block.type === 'callout') items = this.callout(block);
            else if (block.type === 'code') items = this.code(block);
            else if (block.type === 'image') items = this.image(block);
            else if (block.type === 'divider') items = [this.divider()];
            else if (block.type === 'pagebreak') { pageBreakNext = true; continue; }
            if (pageBreakNext && items[0] instanceof Paragraph) {
                out.push(new Paragraph({ pageBreakBefore: true, children: [] }));
            }
            pageBreakNext = false;
            out.push(...items);
        }
        return out;
    }

    cover() {
        const s = this.spec;
        const meta = [s.author, s.organization || this.t.company, s.date].map(value => String(value || '').trim()).filter(Boolean);
        const children = [];
        if (this.t.logo) {
            try {
                const abs = this.resolveImage(this.t.logo);
                const size = imageSize(abs);
                const height = 48;
                children.push(new Paragraph({ children: [new ImageRun({ type: size.type === 'jpg' ? 'jpg' : size.type, data: fs.readFileSync(abs), transformation: { width: Math.round(size.width * height / size.height), height } })] }));
            } catch (_error) { /* 没有 Logo 就不放 */ }
        }
        children.push(
            new Paragraph({ spacing: { before: 3000 }, children: [] }),
            new Paragraph({ border: { top: { style: BorderStyle.SINGLE, size: 36, color: this.accent, space: 1 } }, indent: { right: CONTENT_TWIP - 1400 }, spacing: { after: 360 }, children: [] }),
            new Paragraph({ spacing: { after: 240, line: 400 }, children: [new TextRun({ text: String(s.title || '文档'), bold: true, size: 56, color: this.headColor, font: this.font('heading') })] })
        );
        if (s.subtitle) children.push(new Paragraph({ spacing: { after: 600 }, children: [new TextRun({ text: String(s.subtitle), size: 30, color: '6B7280', font: this.font() })] }));
        children.push(new Paragraph({ spacing: { before: 4200 }, children: [] }));
        meta.forEach(text => children.push(new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text, size: 24, color: '4B5563', font: this.font() })] })));
        return children;
    }

    toc() {
        const out = [new Paragraph({ spacing: { after: 300 }, children: [new TextRun({ text: '目录', bold: true, size: 36, color: this.headColor, font: this.font('heading') })] })];
        for (const item of this.headings) {
            out.push(new Paragraph({
                indent: { left: item.level === 1 ? 0 : 420 },
                spacing: { after: item.level === 1 ? 120 : 60 },
                border: item.level === 1 ? { bottom: { style: BorderStyle.DOTTED, size: 4, color: this.line, space: 4 } } : undefined,
                children: [new InternalHyperlink({ anchor: item.anchor, children: [new TextRun({ text: item.text, bold: item.level === 1, size: item.level === 1 ? 24 : 21, color: item.level === 1 ? this.ink : '4B5563', font: this.font() })] })]
            }));
        }
        return out;
    }

    styles() {
        const heading = (size, extra = {}) => ({
            run: { font: this.t.fonts.heading, size, bold: true, color: this.headColor },
            paragraph: { spacing: { before: 360, after: 160, line: 360 }, keepNext: true, keepLines: true, ...extra }
        });
        return {
            default: {
                document: { run: { font: this.font(), size: this.formal ? 24 : 22, color: this.ink }, paragraph: { spacing: { after: 140, line: this.formal ? 400 : 360 } } },
                heading1: heading(this.formal ? 32 : 34, { border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: this.line, space: 6 } }, spacing: { before: 480, after: 240, line: 360 } }),
                heading2: heading(this.formal ? 30 : 28),
                heading3: heading(24),
                heading4: heading(22)
            }
        };
    }

    numbering() {
        const bulletChars = ['●', '○', '■'];
        const color = this.accent;
        return {
            config: [
                {
                    reference: 'bullets',
                    levels: bulletChars.map((char, level) => ({
                        level, format: LevelFormat.BULLET, text: char, alignment: AlignmentType.LEFT,
                        style: { paragraph: { indent: { left: 420 + level * 420, hanging: 280 } }, run: { color, size: level === 0 ? 16 : 14 } }
                    }))
                },
                {
                    reference: 'ordered',
                    levels: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN].map((format, level) => ({
                        level, format, text: `%${level + 1}.`, alignment: AlignmentType.LEFT,
                        style: { paragraph: { indent: { left: 420 + level * 420, hanging: 320 } }, run: { color, bold: level === 0 } }
                    }))
                }
            ]
        };
    }

    headerFooter() {
        const title = String(this.spec.title || '').trim();
        const left = this.t.footer || this.t.company || '';
        return {
            headers: {
                default: new Header({ children: [new Paragraph({
                    alignment: AlignmentType.RIGHT,
                    border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: this.line, space: 4 } },
                    children: [new TextRun({ text: title, size: 17, color: '9CA3AF', font: this.font() })]
                })] })
            },
            footers: {
                default: new Footer({ children: [new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [
                        ...(left ? [new TextRun({ text: `${left}　·　`, size: 17, color: '9CA3AF', font: this.font() })] : []),
                        new TextRun({ children: ['第 ', PageNumber.CURRENT, ' 页 / 共 ', PageNumber.TOTAL_PAGES, ' 页'], size: 17, color: '9CA3AF', font: this.font() })
                    ]
                })] })
            }
        };
    }

    build() {
        const blocks = parseMarkdown(this.spec.markdown || this.spec.content || '');
        if (!blocks.length) throw Object.assign(new Error('markdown 内容不能为空'), { code: 'OFFICE_ARGS' });
        // 没写一级标题时，标题层级整体上移，避免整篇都是二级标题
        const minLevel = Math.min(...blocks.filter(block => block.type === 'heading').map(block => block.level), 9);
        if (minLevel > 1 && minLevel < 9) blocks.forEach(block => { if (block.type === 'heading') block.level = Math.max(1, block.level - (minLevel - 1)); });
        const content = this.body(blocks);
        const page = { size: { width: PAGE_W_TWIP, height: 16838 }, margin: { top: 1440, bottom: 1300, left: MARGIN_TWIP, right: MARGIN_TWIP, header: 700, footer: 700 } };
        const sections = [];
        const wantCover = this.spec.cover !== false && Boolean(this.spec.title);
        const wantToc = this.spec.toc === true || (this.spec.toc !== false && this.headings.length >= 6);
        if (wantCover) sections.push({ properties: { page }, children: this.cover() });
        if (wantToc && this.headings.length) sections.push({ properties: { page }, children: this.toc() });
        sections.push({ properties: { page: { ...page, pageNumbers: { start: 1 } } }, ...this.headerFooter(), children: content });
        return new Document({
            creator: String(this.spec.author || 'Dragon Claw'),
            title: String(this.spec.title || ''),
            description: String(this.spec.subtitle || ''),
            styles: this.styles(),
            numbering: this.numbering(),
            sections
        });
    }
}

/**
 * @param {object} spec { title, subtitle, author, date, organization, markdown, theme, style: 'modern'|'formal', cover, toc }
 */
async function buildDocument(spec, options = {}) {
    const builder = new DocBuilder(spec, options);
    const doc = builder.build();
    const buffer = await Packer.toBuffer(doc);
    return { buffer, warnings: builder.warnings, headings: builder.headings.length, theme: builder.t.key };
}

module.exports = { buildDocument, parseMarkdown, inlineTokens };
