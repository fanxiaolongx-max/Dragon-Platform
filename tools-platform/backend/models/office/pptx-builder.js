// 把结构化的幻灯片描述（JSON）排成原生可编辑的 .pptx：版式、配色、字号由这里统一决定，
// 模型只负责内容与选版式。文字按估算字宽自动选字号，放不下时记入 warnings，提示拆页。
const fs = require('fs');
const PptxGenJS = require('pptxgenjs');
const JSZip = require('jszip');
const { resolveTheme, mix } = require('./themes');
const fit = require('./text-fit');
const { imageSize, containRect } = require('./image-size');

const W = 13.333;
const H = 7.5;
const M = 0.6; // 页边距
const CW = W - 2 * M; // 内容宽
const TOP = 1.6; // 内容区上沿（标题下方）
const BOTTOM = 6.85; // 内容区下沿（页脚上方）
const LH = 1.3; // 正文行高（相对字号，含段内行距 1.1）

const SLIDE_TYPES = ['cover', 'agenda', 'section', 'bullets', 'cards', 'stats', 'chart', 'table', 'timeline', 'process', 'comparison', 'quote', 'image', 'closing', 'library'];

function str(value) {
    return value === undefined || value === null ? '' : String(value).trim();
}

function arr(value) {
    return Array.isArray(value) ? value : (value === undefined || value === null || value === '' ? [] : [value]);
}

// "标题：说明" 拆成加粗的引导语和正文
function splitLead(text) {
    const match = String(text).match(/^([^：:]{1,18})[：:]\s*(.+)$/s);
    return match ? { lead: match[1].trim(), rest: match[2].trim() } : null;
}

class DeckBuilder {
    constructor(spec, { brand = null, resolveImage = file => file } = {}) {
        this.spec = spec || {};
        this.t = resolveTheme(spec.theme, brand);
        this.resolveImage = resolveImage;
        this.warnings = [];
        this.pres = new PptxGenJS();
        this.pres.layout = 'LAYOUT_WIDE';
        this.pres.title = str(spec.title) || '演示文稿';
        if (spec.author) this.pres.author = str(spec.author);
        if (this.t.company) this.pres.company = this.t.company;
        this.pres.theme = { headFontFace: this.t.fonts.heading, bodyFontFace: this.t.fonts.body };
        this.page = 0;
        this.total = 0;
    }

    warn(message) {
        this.warnings.push(`第 ${this.page} 页：${message}`);
    }

    font(kind = 'body') {
        return kind === 'heading' ? this.t.fonts.heading : this.t.fonts.body;
    }

    image(file) {
        const abs = this.resolveImage(file);
        if (!abs || !fs.existsSync(abs)) throw Object.assign(new Error(`图片不存在：${file}`), { code: 'OFFICE_IMAGE_MISSING' });
        return { path: abs, size: imageSize(abs) };
    }

    /** 文本框：自动选字号；放不下时警告 */
    text(slide, content, box, { size = 18, min = 11, bold = false, color, align = 'left', valign = 'top', font = 'body', lineSpacing = 1.1, label = '文字', gapRatio = 0, extra = {} } = {}) {
        const paragraphs = Array.isArray(content) ? content.map(item => (typeof item === 'string' ? item : item.text)) : [String(content)];
        const chosen = fit.fitFontSize(paragraphs, { w: box.w, h: box.h, max: size, min, lineHeight: lineSpacing * 1.18, gapRatio });
        if (fit.overflows(paragraphs, { w: box.w, h: box.h, size: chosen, lineHeight: lineSpacing * 1.18, gapRatio })) this.warn(`${label}过长，最小字号下仍可能超出版面，建议精简或拆页`);
        slide.addText(content, {
            x: box.x, y: box.y, w: box.w, h: box.h, margin: 0,
            fontFace: this.font(font), fontSize: chosen, bold, color: color || this.t.text,
            align, valign, lineSpacingMultiple: lineSpacing, ...extra
        });
        return chosen;
    }

    newSlide({ background } = {}) {
        this.page += 1;
        const slide = this.pres.addSlide();
        slide.background = { color: background || this.t.bg };
        return slide;
    }

    // 内容页的公共框架：标题、强调条、Logo、页脚与页码
    chrome(slide, item) {
        const title = str(item.title);
        const logoW = this.t.logo ? 1.4 : 0;
        if (item.kicker) {
            slide.addText(str(item.kicker), { x: M, y: 0.38, w: CW - logoW, h: 0.3, margin: 0, fontFace: this.font(), fontSize: 11, bold: true, color: this.t.accent, charSpacing: 1 });
        }
        const titleY = item.kicker ? 0.66 : 0.5;
        slide.addShape(this.pres.ShapeType.rect, { x: M - 0.22, y: titleY + 0.1, w: 0.07, h: 0.5, fill: { color: this.t.accent }, line: { type: 'none' } });
        if (title) this.text(slide, title, { x: M, y: titleY, w: CW - logoW, h: 0.72 }, { size: 28, min: 18, bold: true, font: 'heading', valign: 'middle', lineSpacing: 1.0, label: '标题' });
        if (this.t.logo) this.logo(slide, { x: W - M - 1.2, y: 0.42, w: 1.2, h: 0.5 });
        const footer = this.t.footer || str(this.spec.title);
        if (footer) slide.addText(footer, { x: M, y: 7.02, w: 8, h: 0.28, margin: 0, fontFace: this.font(), fontSize: 9, color: this.t.muted });
        slide.addText(String(this.page).padStart(2, '0'), { x: W - M - 1, y: 7.02, w: 1, h: 0.28, margin: 0, fontFace: this.font(), fontSize: 9, color: this.t.muted, align: 'right' });
        slide.addShape(this.pres.ShapeType.line, { x: M, y: 6.95, w: CW, h: 0, line: { color: this.t.line, width: 0.75 } });
    }

    logo(slide, box) {
        try {
            const img = this.image(this.t.logo);
            slide.addImage({ path: img.path, ...containRect(img.size, box) });
        } catch (_error) { /* Logo 缺失不影响生成 */ }
    }

    notes(slide, item) {
        const notes = Array.isArray(item.notes) ? item.notes.map(str).join('\n') : str(item.notes);
        if (notes) slide.addNotes(notes);
    }

    // ── 各版式 ───────────────────────────────────────────
    cover(item) {
        const t = this.t;
        const slide = this.newSlide({ background: t.dark ? t.bg : t.primary });
        const on = t.dark ? t.text : t.onPrimary;
        slide.addShape(this.pres.ShapeType.ellipse, { x: 8.6, y: -1.8, w: 7.2, h: 7.2, fill: { color: t.accent, transparency: 82 }, line: { type: 'none' } });
        slide.addShape(this.pres.ShapeType.ellipse, { x: 10.6, y: 4.3, w: 4.2, h: 4.2, fill: { color: 'FFFFFF', transparency: 92 }, line: { type: 'none' } });
        if (t.logo) this.logo(slide, { x: 0.9, y: 0.6, w: 1.8, h: 0.7 });
        const title = str(item.title) || str(this.spec.title);
        this.text(slide, title, { x: 0.9, y: 2.0, w: 8.6, h: 1.9 }, { size: 44, min: 28, bold: true, color: on, font: 'heading', valign: 'bottom', lineSpacing: 1.05, label: '封面标题' });
        slide.addShape(this.pres.ShapeType.rect, { x: 0.92, y: 4.12, w: 1.1, h: 0.07, fill: { color: t.accent }, line: { type: 'none' } });
        if (item.subtitle) this.text(slide, str(item.subtitle), { x: 0.9, y: 4.4, w: 8.6, h: 1.0 }, { size: 20, min: 14, color: mix(on, t.dark ? t.bg : t.primary, 0.2), label: '副标题' });
        const meta = str(item.meta) || [str(item.author || this.spec.author), str(item.date || this.spec.date)].filter(Boolean).join('  ·  ');
        if (meta) slide.addText(meta, { x: 0.9, y: 6.3, w: 8, h: 0.4, margin: 0, fontFace: this.font(), fontSize: 13, color: mix(on, t.dark ? t.bg : t.primary, 0.3) });
        this.notes(slide, item);
    }

    closing(item) {
        const t = this.t;
        const slide = this.newSlide({ background: t.dark ? t.bg : t.primary });
        const on = t.dark ? t.text : t.onPrimary;
        slide.addShape(this.pres.ShapeType.ellipse, { x: -2.2, y: 3.6, w: 6.5, h: 6.5, fill: { color: t.accent, transparency: 84 }, line: { type: 'none' } });
        slide.addShape(this.pres.ShapeType.ellipse, { x: 10.4, y: -1.6, w: 4.6, h: 4.6, fill: { color: 'FFFFFF', transparency: 92 }, line: { type: 'none' } });
        this.text(slide, str(item.title) || '谢谢', { x: 1.5, y: 2.3, w: W - 3, h: 1.4 }, { size: 48, min: 30, bold: true, color: on, align: 'center', valign: 'middle', font: 'heading', lineSpacing: 1.0, label: '结束页标题' });
        if (item.subtitle) this.text(slide, str(item.subtitle), { x: 1.5, y: 3.8, w: W - 3, h: 0.9 }, { size: 20, min: 14, color: mix(on, t.dark ? t.bg : t.primary, 0.2), align: 'center', label: '副标题' });
        if (item.contact) slide.addText(str(item.contact), { x: 1.5, y: 5.6, w: W - 3, h: 0.5, margin: 0, fontFace: this.font(), fontSize: 14, color: mix(on, t.dark ? t.bg : t.primary, 0.3), align: 'center' });
        if (t.logo) this.logo(slide, { x: W / 2 - 0.9, y: 6.4, w: 1.8, h: 0.6 });
        this.notes(slide, item);
    }

    section(item, index) {
        const t = this.t;
        const slide = this.newSlide({ background: t.dark ? t.surface : t.primary });
        const on = t.dark ? t.text : t.onPrimary;
        const number = str(item.number) || String(index).padStart(2, '0');
        slide.addText(number, { x: 0.9, y: 1.4, w: 5, h: 1.8, margin: 0, fontFace: this.font('heading'), fontSize: 110, bold: true, color: t.accent, transparency: 10 });
        slide.addShape(this.pres.ShapeType.rect, { x: 0.95, y: 3.45, w: 1.1, h: 0.07, fill: { color: t.accent }, line: { type: 'none' } });
        // 页面上已有大号编号，标题里再写“一 · ”“01.”就重复了
        const title = item.number ? str(item.title) : str(item.title).replace(/^\s*(?:第\s*)?(?:[一二三四五六七八九十]+|\d{1,2}|[IVX]{1,4})\s*(?:[章节部分篇])?\s*[、.．·:：\-—|｜]\s*/, '') || str(item.title);
        this.text(slide, title, { x: 0.9, y: 3.7, w: 10.5, h: 1.3 }, { size: 40, min: 26, bold: true, color: on, font: 'heading', lineSpacing: 1.05, label: '章节标题' });
        if (item.subtitle) this.text(slide, str(item.subtitle), { x: 0.9, y: 5.1, w: 10.5, h: 0.9 }, { size: 18, min: 13, color: mix(on, t.dark ? t.surface : t.primary, 0.25), label: '章节说明' });
        this.notes(slide, item);
    }

    agenda(item) {
        const t = this.t;
        const slide = this.newSlide();
        slide.addShape(this.pres.ShapeType.rect, { x: 0, y: 0, w: 4.4, h: H, fill: { color: t.dark ? t.surface : t.primary }, line: { type: 'none' } });
        // 左栏窄：短标题放大字，长标题（一句话）改成“目录”大字 + 下方小字说明，避免折成五六行
        const heading = str(item.title);
        const short = heading && fit.textEm(heading) <= 5;
        const on = t.dark ? t.text : t.onPrimary;
        slide.addText(short ? heading : '目录', { x: 0.8, y: 2.6, w: 3.2, h: 1.0, margin: 0, fontFace: this.font('heading'), fontSize: 40, bold: true, color: on });
        slide.addText('CONTENTS', { x: 0.82, y: 3.55, w: 3.2, h: 0.4, margin: 0, fontFace: this.font(), fontSize: 13, color: t.accent, charSpacing: 4, bold: true });
        if (heading && !short) this.text(slide, heading, { x: 0.82, y: 4.15, w: 3.1, h: 1.6 }, { size: 16, min: 11, color: mix(on, t.dark ? t.surface : t.primary, 0.2), lineSpacing: 1.2, label: '目录说明' });
        const items = arr(item.items).map(str).filter(Boolean).slice(0, 8);
        if (arr(item.items).length > 8) this.warn('目录超过 8 项，只显示前 8 项');
        const top = 0.9;
        const rowH = Math.min(1.05, (H - 1.8) / Math.max(items.length, 1));
        items.forEach((text, i) => {
            const y = top + i * rowH;
            slide.addText(String(i + 1).padStart(2, '0'), { x: 5.1, y, w: 1.1, h: rowH, margin: 0, fontFace: this.font('heading'), fontSize: Math.min(30, rowH * 34), bold: true, color: t.accent, valign: 'middle' });
            this.text(slide, text, { x: 6.3, y, w: 6.3, h: rowH }, { size: Math.min(22, Math.round(rowH * 24)), min: 13, valign: 'middle', label: `目录第 ${i + 1} 项` });
            if (i < items.length - 1) slide.addShape(this.pres.ShapeType.line, { x: 5.1, y: y + rowH, w: 7.5, h: 0, line: { color: t.line, width: 0.75 } });
        });
        this.notes(slide, item);
    }

    bulletRuns(bullets, size, gapRatio = 0.55) {
        const runs = [];
        bullets.forEach(entry => {
            const item = typeof entry === 'string' ? { text: entry } : (entry || {});
            const text = str(item.text ?? item.title);
            const split = item.lead ? { lead: str(item.lead), rest: text } : splitLead(text);
            const base = { bullet: { characterCode: '25A0', indent: size * 1.1 }, paraSpaceAfter: size * gapRatio, breakLine: false };
            if (split) {
                runs.push({ text: `${split.lead}：`, options: { ...base, bold: true, color: this.t.dark ? this.t.text : this.t.primary } });
                runs.push({ text: split.rest, options: { breakLine: true } });
            } else {
                runs.push({ text, options: { ...base, breakLine: true } });
            }
            for (const sub of arr(item.sub || item.children).map(str).filter(Boolean)) {
                runs.push({ text: sub, options: { bullet: { characterCode: '2013', indent: size }, indentLevel: 1, fontSize: Math.max(size - 3, 10), color: this.t.muted, paraSpaceAfter: size * 0.4, breakLine: true } });
            }
        });
        return runs;
    }

    bullets(item) {
        const slide = this.newSlide();
        this.chrome(slide, item);
        const bullets = arr(item.bullets || item.points);
        if (bullets.length > 7) this.warn(`要点有 ${bullets.length} 条，超过 7 条会显得拥挤，建议拆页`);
        let textBox = { x: M, y: TOP, w: CW, h: BOTTOM - TOP };
        if (item.takeaway) textBox.h -= 1.0;
        if (item.image) {
            textBox = { ...textBox, w: CW * 0.54 };
            try {
                const img = this.image(item.image);
                const box = { x: M + CW * 0.58, y: TOP, w: CW * 0.42, h: textBox.h };
                slide.addImage({ path: img.path, ...containRect(img.size, box) });
            } catch (error) { this.warn(error.message); }
        }
        const flat = [];
        bullets.forEach(entry => {
            const value = typeof entry === 'string' ? entry : str(entry?.text ?? entry?.title);
            flat.push(value);
            if (entry && typeof entry === 'object') arr(entry.sub || entry.children).forEach(sub => flat.push(`    ${str(sub)}`));
        });
        // 要点少时字号放大、段距拉开，避免下半页空着
        // 先按宽松排法（大字号、大段距）试，放得下且字号不小于 20 就用；否则退回紧凑排法
        const fitWith = (gap, max) => fit.fitFontSize(flat, { w: textBox.w - 0.35, h: textBox.h, max, min: 12, lineHeight: LH, gapRatio: gap });
        const roomySize = flat.length <= 7 ? fitWith(1.1, 26) : 0;
        const roomy = roomySize >= 20;
        const gapRatio = roomy ? 1.1 : 0.55;
        const size = roomy ? roomySize : fitWith(0.55, 22);
        if (fit.overflows(flat, { w: textBox.w - 0.35, h: textBox.h, size, lineHeight: LH, gapRatio })) this.warn('要点文字过多，最小字号下仍可能超出版面，建议精简或拆页');
        // 内容很短时整体下移一些，视觉重心落在页面中上部，而不是全挤在标题下面
        const used = fit.blockHeight(flat, size, textBox.w - 0.35, { lineHeight: LH, gap: size * gapRatio });
        const shift = Math.max(0, Math.min(1.0, (textBox.h - used) / 2.6));
        slide.addText(this.bulletRuns(bullets, size, gapRatio), {
            x: textBox.x, y: textBox.y + shift, w: textBox.w, h: textBox.h - shift, margin: 0, valign: 'top',
            fontFace: this.font(), fontSize: size, color: this.t.text, lineSpacingMultiple: 1.1
        });
        if (item.takeaway) this.takeaway(slide, str(item.takeaway));
        this.notes(slide, item);
    }

    // 页面底部的结论条
    takeaway(slide, text, y = BOTTOM - 0.8) {
        const t = this.t;
        slide.addShape(this.pres.ShapeType.rect, { x: M, y, w: CW, h: 0.8, fill: { color: t.dark ? t.surface : mix(t.accent, 'FFFFFF', 0.9) }, line: { type: 'none' } });
        slide.addShape(this.pres.ShapeType.rect, { x: M, y, w: 0.08, h: 0.8, fill: { color: t.accent }, line: { type: 'none' } });
        this.text(slide, text, { x: M + 0.3, y: y + 0.08, w: CW - 0.5, h: 0.64 }, { size: 17, min: 12, bold: true, color: t.dark ? t.text : t.primary, valign: 'middle', label: '结论条' });
    }

    cards(item) {
        const t = this.t;
        const slide = this.newSlide();
        this.chrome(slide, item);
        let cards = arr(item.cards || item.items).map(card => (typeof card === 'string' ? { title: card } : card || {}));
        if (cards.length > 6) { this.warn(`卡片有 ${cards.length} 张，只显示前 6 张`); cards = cards.slice(0, 6); }
        if (!cards.length) return this.notes(slide, item);
        const rows = cards.length > 4 ? 2 : 1;
        const perRow = Math.ceil(cards.length / rows);
        const gap = 0.3;
        const bottom = item.takeaway ? BOTTOM - 1.05 : BOTTOM;
        const cardW = (CW - gap * (perRow - 1)) / perRow;
        const maxCardH = (bottom - TOP - gap * (rows - 1)) / rows;
        const pad = 0.3;
        const innerW = cardW - pad * 2;
        const hasValue = cards.some(card => card.value !== undefined && card.value !== '');
        const bodies = cards.map(card => str(card.text || card.description));
        // 先按最大可用高度定字号，再按实际内容收紧卡片高度，整组在内容区垂直居中
        // 卡片数值必须一行放下（“20.4万 EGP”折行会压住下面的标题），按单行宽度反推字号
        const valueSize = hasValue ? Math.max(18, Math.min(perRow <= 3 ? 44 : 36, ...cards.map(card => Math.floor((innerW * 72 * 0.92) / Math.max(1, fit.textEm(str(card.value) || '0')))))) : 0;
        if (hasValue && cards.some(card => fit.textEm(str(card.value)) * valueSize / 72 > innerW)) this.warn('卡片数值太长，建议写成简短数字，单位或说明放到 text');
        const valueH = hasValue ? valueSize * 1.25 / 72 + 0.1 : 0;
        const titleSize = Math.min(...cards.map(card => fit.fitFontSize([str(card.title)], { w: innerW, h: 0.75, max: 22, min: 13, lineHeight: 1.25 })));
        const titleH = Math.max(...cards.map(card => fit.blockHeight([str(card.title)], titleSize, innerW, { lineHeight: 1.25 }))) + 0.12;
        const textRoom = maxCardH - pad * 2 - 0.12 - valueH - titleH;
        const bodySize = Math.min(...bodies.map(body => (body ? fit.fitFontSize([body], { w: innerW, h: textRoom, max: perRow <= 3 ? 18 : 16, min: 10, lineHeight: LH }) : 18)));
        const textH = Math.max(0.3, ...bodies.map(body => (body ? fit.blockHeight([body], bodySize, innerW, { lineHeight: LH }) : 0)));
        const cardH = Math.min(maxCardH, Math.max(maxCardH * 0.55, pad * 2 + 0.12 + valueH + titleH + textH + 0.25));
        const groupH = rows * cardH + gap * (rows - 1);
        const top = TOP + Math.max(0, (bottom - TOP - groupH) / 2.4);
        cards.forEach((card, i) => {
            const row = Math.floor(i / perRow);
            const col = i % perRow;
            const x = M + col * (cardW + gap);
            const y = top + row * (cardH + gap);
            slide.addShape(this.pres.ShapeType.roundRect, { x, y, w: cardW, h: cardH, rectRadius: 0.06, fill: { color: t.surface }, line: { color: t.dark ? t.line : t.surface, width: 0.75 } });
            slide.addShape(this.pres.ShapeType.rect, { x, y, w: cardW, h: 0.07, fill: { color: i % 2 ? t.accent2 : t.accent }, line: { type: 'none' } });
            let cy = y + pad + 0.12;
            if (hasValue) {
                if (card.value !== undefined && card.value !== '') slide.addText(str(card.value), { x: x + pad, y: cy, w: innerW, h: valueH, margin: 0, fontFace: this.font('heading'), fontSize: valueSize, bold: true, color: i % 2 ? (t.dark ? t.accent2 : t.primary) : t.accent, valign: 'middle' });
                cy += valueH;
            }
            slide.addText(str(card.title), { x: x + pad, y: cy, w: innerW, h: titleH, margin: 0, fontFace: this.font('heading'), fontSize: titleSize, bold: true, color: t.text, valign: 'top' });
            cy += titleH;
            const body = bodies[i];
            if (body) {
                const bodyH = Math.max(textH, y + cardH - pad - cy);
                if (fit.overflows([body], { w: innerW, h: Math.max(bodyH, textRoom), size: bodySize, lineHeight: LH })) this.warn(`卡片「${str(card.title)}」文字过长，建议精简`);
                slide.addText(body, { x: x + pad, y: cy, w: innerW, h: bodyH, margin: 0, fontFace: this.font(), fontSize: bodySize, color: t.dark ? t.muted : mix(t.text, t.surface, 0.15), valign: 'top', lineSpacingMultiple: 1.1 });
            }
        });
        if (item.takeaway) this.takeaway(slide, str(item.takeaway));
        this.notes(slide, item);
    }

    stats(item) {
        const t = this.t;
        const slide = this.newSlide();
        this.chrome(slide, item);
        let stats = arr(item.stats || item.items).map(stat => stat || {});
        if (stats.length > 4) { this.warn(`指标有 ${stats.length} 个，只显示前 4 个；更多指标请用表格或卡片`); stats = stats.slice(0, 4); }
        if (!stats.length) return this.notes(slide, item);
        const n = stats.length;
        const colW = CW / n;
        // 数字组在内容区垂直居中（略偏上），避免下半页空着
        const blockH = stats.some(stat => stat.note) ? 2.8 : 2.05;
        const areaBottom = item.takeaway ? BOTTOM - 1.0 : BOTTOM;
        const top = Math.max(TOP + 0.3, TOP + (areaBottom - TOP - blockH) / 2 - 0.15);
        // 大数字必须一行放下（“20%–30%”折成两行会顶出版面），按单行宽度反推字号
        const valueSize = Math.max(24, Math.min(60, ...stats.map(stat => Math.floor(((colW - 0.5) * 72 * 0.92) / Math.max(1, fit.textEm(str(stat.value)))))));
        if (stats.some(stat => fit.textEm(str(stat.value)) * valueSize / 72 > colW - 0.5)) this.warn('指标数值太长，建议写成简短数字（如“25%”），说明放 label 或 note');
        stats.forEach((stat, i) => {
            const x = M + i * colW;
            if (i > 0) slide.addShape(this.pres.ShapeType.line, { x, y: top + 0.1, w: 0, h: blockH - 0.1, line: { color: t.line, width: 1 } });
            slide.addText(str(stat.value), { x: x + 0.25, y: top, w: colW - 0.5, h: 1.3, margin: 0, fontFace: this.font('heading'), fontSize: valueSize, bold: true, color: i % 2 ? (t.dark ? t.accent2 : t.primary) : t.accent, valign: 'bottom' });
            this.text(slide, str(stat.label), { x: x + 0.25, y: top + 1.42, w: colW - 0.5, h: 0.6 }, { size: 17, min: 12, bold: true, label: '指标名称' });
            if (stat.note) this.text(slide, str(stat.note), { x: x + 0.25, y: top + 2.05, w: colW - 0.5, h: 0.75 }, { size: 13, min: 10, color: t.muted, label: '指标说明' });
        });
        if (item.takeaway) this.takeaway(slide, str(item.takeaway));
        this.notes(slide, item);
    }

    chart(item) {
        const t = this.t;
        const slide = this.newSlide();
        this.chrome(slide, item);
        const spec = item.chart || {};
        const categories = arr(spec.categories || spec.labels).map(str);
        const series = arr(spec.series).filter(entry => entry && Array.isArray(entry.values)).map(entry => ({
            name: str(entry.name) || '数值',
            labels: categories,
            values: entry.values.map(value => (Number.isFinite(Number(value)) ? Number(value) : 0))
        }));
        if (!series.length || !categories.length) {
            this.warn('图表缺少 categories 或 series，已跳过');
            return this.notes(slide, item);
        }
        const insights = arr(item.insights).map(str).filter(Boolean);
        const chartBox = insights.length ? { x: M, y: TOP, w: CW * 0.64, h: BOTTOM - TOP } : { x: M, y: TOP, w: CW, h: BOTTOM - TOP };
        const kind = String(spec.type || 'column').toLowerCase();
        const typeMap = { column: 'bar', bar: 'bar', stacked: 'bar', 'stacked-bar': 'bar', line: 'line', area: 'area', pie: 'pie', doughnut: 'doughnut', donut: 'doughnut' };
        const chartType = typeMap[kind] || 'bar';
        const pie = chartType === 'pie' || chartType === 'doughnut';
        // 短单位（%、元、万、亿、个…）跟在数字后面；长单位（“万元（折算 CNY）”）放到纵轴标题，避免每个数字都拖一长串
        const unit = str(spec.unit);
        const shortUnit = unit && fit.textEm(unit) <= 2.2 ? unit : '';
        const fmt = shortUnit ? `#,##0.##"${shortUnit.replace(/"/g, '')}"` : '#,##0.##';
        const points = series.length * categories.length;
        const labelLimit = chartType === 'line' || chartType === 'area' ? 8 : 16;
        const options = {
            ...chartBox,
            chartColors: pie ? t.chart : t.chart.slice(0, Math.max(series.length, 1)),
            fontFace: this.font(),
            showLegend: pie || series.length > 1,
            legendPos: pie ? 'r' : 'b',
            legendFontSize: 12, legendFontFace: this.font(), legendColor: t.text,
            catAxisLabelColor: t.muted, valAxisLabelColor: t.muted,
            catAxisLabelFontSize: 12, valAxisLabelFontSize: 11,
            catAxisLabelFontFace: this.font(), valAxisLabelFontFace: this.font(),
            catAxisLineShow: true, catAxisLineColor: t.line,
            valAxisLineShow: false,
            valGridLine: { color: t.line, style: 'solid', size: 0.5 },
            catGridLine: { style: 'none' },
            valAxisLabelFormatCode: fmt,
            showValue: spec.showValues === true || (spec.showValues !== false && !pie && points <= labelLimit),
            ...(unit && !shortUnit && !pie ? { showValAxisTitle: true, valAxisTitle: unit, valAxisTitleFontSize: 11, valAxisTitleColor: t.muted, valAxisTitleFontFace: this.font() } : {}),
            dataLabelFormatCode: fmt,
            dataLabelColor: t.text, dataLabelFontSize: 11, dataLabelFontFace: this.font(),
            plotArea: { fill: { color: t.bg } },
            chartArea: { fill: { color: t.bg } }
        };
        if (chartType === 'bar') {
            options.barDir = kind === 'bar' || kind === 'stacked-bar' ? 'bar' : 'col';
            options.barGapWidthPct = 70;
            if (kind === 'stacked' || kind === 'stacked-bar') { options.barGrouping = 'stacked'; options.dataLabelPosition = 'ctr'; options.dataLabelColor = 'FFFFFF'; } else options.dataLabelPosition = 'outEnd';
        }
        if (chartType === 'line') { options.lineSize = 2.5; options.lineDataSymbol = 'circle'; options.lineDataSymbolSize = 8; options.dataLabelPosition = 't'; }
        if (pie) {
            options.showPercent = true; options.showValue = false; options.dataLabelColor = 'FFFFFF'; options.dataLabelFontSize = 12;
            options.dataLabelFormatCode = '0%';
            if (chartType === 'doughnut') options.holeSize = 58;
            if (series.length > 1) this.warn('饼图只显示第一组数据');
        }
        slide.addChart(this.pres.ChartType[chartType], pie ? series.slice(0, 1) : series, options);
        if (insights.length) {
            const x = M + CW * 0.68;
            const w = CW * 0.32;
            slide.addShape(this.pres.ShapeType.roundRect, { x, y: TOP, w, h: BOTTOM - TOP, rectRadius: 0.05, fill: { color: t.surface }, line: { type: 'none' } });
            slide.addText(str(item.insightsTitle) || '关键发现', { x: x + 0.3, y: TOP + 0.25, w: w - 0.6, h: 0.45, margin: 0, fontFace: this.font('heading'), fontSize: 16, bold: true, color: t.accent });
            const box = { x: x + 0.3, y: TOP + 0.85, w: w - 0.6, h: BOTTOM - TOP - 1.1 };
            const size = fit.fitFontSize(insights, { w: box.w - 0.3, h: box.h, max: 16, min: 11, lineHeight: LH, gapRatio: 0.7 });
            if (fit.overflows(insights, { w: box.w - 0.3, h: box.h, size, lineHeight: LH, gapRatio: 0.7 })) this.warn('图表右侧的发现文字过多，建议精简');
            slide.addText(insights.map(text => ({ text, options: { bullet: { characterCode: '25CF', indent: size }, paraSpaceAfter: size * 0.7, breakLine: true } })), {
                ...box, margin: 0, valign: 'top', fontFace: this.font(), fontSize: size, color: t.text, lineSpacingMultiple: 1.1
            });
        }
        if (spec.source) slide.addText(`数据来源：${str(spec.source)}`, { x: M, y: BOTTOM - 0.05, w: CW, h: 0.25, margin: 0, fontFace: this.font(), fontSize: 9, color: t.muted });
        this.notes(slide, item);
    }

    table(item) {
        const t = this.t;
        const slide = this.newSlide();
        this.chrome(slide, item);
        const columns = arr(item.columns).map(str);
        let rows = arr(item.rows).map(row => arr(row).map(cell => (cell === null || cell === undefined ? '' : String(cell))));
        if (!columns.length && rows.length) columns.push(...rows.shift());
        if (!columns.length) { this.warn('表格缺少 columns'); return this.notes(slide, item); }
        if (rows.length > 14) { this.warn(`表格有 ${rows.length} 行，只显示前 14 行；完整数据建议放 Excel 附件或拆页`); rows = rows.slice(0, 14); }
        const size = rows.length <= 6 ? 14 : rows.length <= 9 ? 12 : 11;
        const numeric = columns.map((_, c) => rows.length > 0 && rows.every(row => /^[-+]?[\d,.]+%?$|^[-+]?[¥$€]?[\d,.]+[万亿kKmM]?$/.test(String(row[c] || '').trim()) || !String(row[c] || '').trim()));
        const weights = columns.map((col, c) => Math.max(4, Math.min(30, Math.max(fit.displayWidth(col), ...rows.map(row => fit.displayWidth(row[c] || ''))))));
        const sum = weights.reduce((a, b) => a + b, 0);
        const colW = weights.map(wt => (wt / sum) * CW);
        const highlight = new Set(arr(item.highlight_rows ?? item.highlightRows).map(Number));
        const tableRows = [columns.map((col, c) => ({ text: col, options: { bold: true, color: t.onPrimary, fill: { color: t.dark ? t.surface : t.primary }, align: numeric[c] ? 'right' : 'left' } }))];
        rows.forEach((row, r) => {
            const hl = highlight.has(r + 1);
            tableRows.push(columns.map((_, c) => ({
                text: row[c] ?? '',
                options: {
                    color: hl ? (t.dark ? t.accent : t.primary) : t.text, bold: hl,
                    fill: { color: hl ? (t.dark ? mix(t.accent, t.bg, 0.8) : mix(t.accent, 'FFFFFF', 0.86)) : r % 2 ? t.surface : t.bg },
                    align: numeric[c] ? 'right' : 'left'
                }
            })));
        });
        const maxH = BOTTOM - TOP - (item.note ? 0.45 : 0);
        const rowH = Math.min(0.55, maxH / (rows.length + 1));
        slide.addTable(tableRows, {
            x: M, y: TOP, w: CW, colW, rowH, fontFace: this.font(), fontSize: size, valign: 'middle', margin: [3, 8, 3, 8],
            border: { type: 'solid', pt: 0.75, color: t.line }
        });
        if (item.note) slide.addText(str(item.note), { x: M, y: BOTTOM - 0.35, w: CW, h: 0.3, margin: 0, fontFace: this.font(), fontSize: 10, color: t.muted });
        this.notes(slide, item);
    }

    timeline(item) {
        const t = this.t;
        const slide = this.newSlide();
        this.chrome(slide, item);
        let steps = arr(item.steps || item.items).map(step => (typeof step === 'string' ? { title: step } : step || {}));
        if (steps.length > 6) { this.warn(`时间轴有 ${steps.length} 个节点，只显示前 6 个`); steps = steps.slice(0, 6); }
        if (!steps.length) return this.notes(slide, item);
        const n = steps.length;
        const colW = CW / n;
        const lineY = 3.55;
        slide.addShape(this.pres.ShapeType.line, { x: M, y: lineY, w: CW, h: 0, line: { color: t.line, width: 2 } });
        steps.forEach((step, i) => {
            const cx = M + colW * i + colW / 2;
            const x = M + colW * i + 0.1;
            const w = colW - 0.2;
            if (step.label || step.time) this.text(slide, str(step.label || step.time), { x, y: lineY - 1.0, w, h: 0.65 }, { size: 20, min: 12, bold: true, color: t.accent, align: 'center', valign: 'bottom', font: 'heading', label: '时间节点' });
            slide.addShape(this.pres.ShapeType.ellipse, { x: cx - 0.17, y: lineY - 0.17, w: 0.34, h: 0.34, fill: { color: i === n - 1 ? t.accent : t.bg }, line: { color: t.accent, width: 2.5 } });
            this.text(slide, str(step.title), { x, y: lineY + 0.42, w, h: 0.8 }, { size: 20, min: 12, bold: true, align: 'center', label: '节点标题' });
            if (step.text) this.text(slide, str(step.text), { x, y: lineY + 1.25, w, h: BOTTOM - lineY - 1.4 }, { size: 15, min: 10, color: t.muted, align: 'center', label: '节点说明' });
        });
        this.notes(slide, item);
    }

    process(item) {
        const t = this.t;
        const slide = this.newSlide();
        this.chrome(slide, item);
        let steps = arr(item.steps || item.items).map(step => (typeof step === 'string' ? { title: step } : step || {}));
        if (steps.length > 6) { this.warn(`流程有 ${steps.length} 步，只显示前 6 步`); steps = steps.slice(0, 6); }
        if (!steps.length) return this.notes(slide, item);
        const n = steps.length;
        const overlap = 0.12;
        const stepW = (CW + overlap * (n - 1)) / n;
        const y = 2.45;
        const h = 1.3;
        steps.forEach((step, i) => {
            const x = M + i * (stepW - overlap);
            const color = mix(t.dark ? t.accent : t.primary, t.accent, n > 1 ? i / (n - 1) : 0);
            slide.addShape(i === 0 ? this.pres.ShapeType.homePlate : this.pres.ShapeType.chevron, { x, y, w: stepW, h, fill: { color }, line: { type: 'none' } });
            const inset = i === 0 ? 0.3 : 0.62; // 箭头缺口约占高度的一半
            slide.addText(String(i + 1).padStart(2, '0'), { x: x + inset, y: y + 0.14, w: 0.8, h: 0.4, margin: 0, fontFace: this.font('heading'), fontSize: 14, bold: true, color: 'FFFFFF', transparency: 25 });
            this.text(slide, str(step.title), { x: x + inset, y: y + 0.5, w: stepW - inset - 0.55, h: 0.65 }, { size: 22, min: 11, bold: true, color: 'FFFFFF', valign: 'middle', label: '步骤标题' });
            if (step.text) this.text(slide, str(step.text), { x: x + 0.25, y: y + h + 0.4, w: stepW - 0.55, h: BOTTOM - y - h - 0.5 }, { size: 16, min: 10, color: t.text, label: '步骤说明' });
        });
        this.notes(slide, item);
    }

    comparison(item) {
        const t = this.t;
        const slide = this.newSlide();
        this.chrome(slide, item);
        const gap = 0.4;
        const colW = (CW - gap) / 2;
        const bottom = item.verdict || item.takeaway ? BOTTOM - 1.05 : BOTTOM;
        [item.left, item.right].forEach((side, i) => {
            const panel = side || {};
            const x = M + i * (colW + gap);
            const highlight = i === 1;
            slide.addShape(this.pres.ShapeType.rect, { x, y: TOP, w: colW, h: 0.7, fill: { color: highlight ? t.accent : (t.dark ? t.surface : mix(t.primary, 'FFFFFF', 0.85)) }, line: { type: 'none' } });
            this.text(slide, str(panel.title) || (i ? '方案 B' : '方案 A'), { x: x + 0.3, y: TOP + 0.08, w: colW - 0.6, h: 0.54 }, { size: 19, min: 13, bold: true, color: highlight ? 'FFFFFF' : (t.dark ? t.text : t.primary), valign: 'middle', label: '对比栏标题' });
            slide.addShape(this.pres.ShapeType.rect, { x, y: TOP + 0.7, w: colW, h: bottom - TOP - 0.7, fill: { color: t.surface }, line: { type: 'none' } });
            const bullets = arr(panel.bullets || panel.points).map(entry => (typeof entry === 'string' ? entry : str(entry?.text)));
            const box = { x: x + 0.3, y: TOP + 0.95, w: colW - 0.6, h: bottom - TOP - 1.2 };
            const size = fit.fitFontSize(bullets, { w: box.w - 0.3, h: box.h, max: 18, min: 11, lineHeight: LH, gapRatio: 0.55 });
            if (fit.overflows(bullets, { w: box.w - 0.3, h: box.h, size, lineHeight: LH, gapRatio: 0.55 })) this.warn('对比栏文字过多，建议精简');
            if (bullets.length) slide.addText(this.bulletRuns(bullets, size), { ...box, margin: 0, valign: 'top', fontFace: this.font(), fontSize: size, color: t.text, lineSpacingMultiple: 1.1 });
        });
        if (item.verdict || item.takeaway) this.takeaway(slide, str(item.verdict || item.takeaway));
        this.notes(slide, item);
    }

    quote(item) {
        const t = this.t;
        const slide = this.newSlide({ background: t.surface });
        slide.addText('“', { x: 0.9, y: 0.6, w: 2, h: 2, margin: 0, fontFace: 'Georgia', fontSize: 160, bold: true, color: t.accent, transparency: 30 });
        this.text(slide, str(item.quote || item.text), { x: 1.6, y: 2.0, w: W - 3.2, h: 3.0 }, { size: 32, min: 18, color: t.dark ? t.text : t.primary, valign: 'middle', font: 'heading', lineSpacing: 1.2, label: '引言' });
        if (item.author) slide.addText(`—— ${str(item.author)}`, { x: 1.6, y: 5.3, w: W - 3.2, h: 0.5, margin: 0, fontFace: this.font(), fontSize: 16, color: t.muted, align: 'right' });
        this.notes(slide, item);
    }

    imageSlide(item) {
        const t = this.t;
        const slide = this.newSlide();
        if (item.title) this.chrome(slide, item);
        const top = item.title ? TOP : 0.6;
        const bottom = item.caption ? BOTTOM - 0.5 : BOTTOM;
        try {
            const img = this.image(item.image || item.path);
            slide.addImage({ path: img.path, ...containRect(img.size, { x: M, y: top, w: CW, h: bottom - top }) });
        } catch (error) { this.warn(error.message); }
        if (item.caption) slide.addText(str(item.caption), { x: M, y: BOTTOM - 0.4, w: CW, h: 0.35, margin: 0, fontFace: this.font(), fontSize: 12, color: t.muted, align: 'center' });
        this.notes(slide, item);
    }

    // 素材库页面先占位，生成后由 office-library 拼进来
    placeholder() {
        this.page += 1;
    }

    build() {
        const slides = arr(this.spec.slides);
        if (!slides.length) throw Object.assign(new Error('slides 不能为空'), { code: 'OFFICE_ARGS' });
        if (slides.length > 60) throw Object.assign(new Error('一次最多 60 页'), { code: 'OFFICE_ARGS' });
        this.total = slides.length;
        let sectionNo = 0;
        const library = [];
        slides.forEach((raw, index) => {
            const item = normalizeSlide(raw && typeof raw === 'object' ? raw : { type: 'bullets', title: String(raw) });
            const type = String(item.type || guessType(item)).toLowerCase();
            if (type === 'library') {
                this.placeholder();
                library.push({ position: index, assetId: str(item.asset_id || item.assetId) });
                return;
            }
            if (type === 'section') sectionNo += 1;
            const handler = {
                cover: () => this.cover(item), closing: () => this.closing(item), section: () => this.section(item, sectionNo),
                agenda: () => this.agenda(item), bullets: () => this.bullets(item), cards: () => this.cards(item),
                stats: () => this.stats(item), chart: () => this.chart(item), table: () => this.table(item),
                timeline: () => this.timeline(item), process: () => this.process(item), comparison: () => this.comparison(item),
                quote: () => this.quote(item), image: () => this.imageSlide(item)
            }[type];
            if (!handler) {
                this.warnings.push(`第 ${this.page + 1} 页：未知版式 ${type}，已按 bullets 处理（可用：${SLIDE_TYPES.join('、')}）`);
                this.bullets(item);
                return;
            }
            handler();
            // 内容页缺标题或内容时提醒模型，避免交付空页
            if (!['cover', 'closing', 'section', 'quote', 'image'].includes(type) && !str(item.title)) this.warn('缺少页面标题（title），建议写一句结论作为标题');
            const body = { bullets: item.bullets || item.points, cards: item.cards || item.items, stats: item.stats || item.items, agenda: item.items, timeline: item.events || item.items, process: item.steps || item.items }[type];
            if (body !== undefined && !arr(body).length) this.warn('页面没有内容，请检查参数格式（应为数组）');
        });
        return { library };
    }
}

// 能力较弱的模型常把列表包一层对象（bullets: {title, bullets:[...]}），或把演讲备注写成 note，这里统一拆开
const LIST_KEYS = ['bullets', 'points', 'cards', 'stats', 'items', 'steps', 'events', 'rows', 'insights'];
function normalizeSlide(raw) {
    const item = { ...raw };
    for (const key of LIST_KEYS) {
        const value = item[key];
        if (!value || Array.isArray(value) || typeof value !== 'object') continue;
        const inner = Array.isArray(value[key]) ? value[key] : Array.isArray(value.items) ? value.items : Object.values(value).find(Array.isArray);
        for (const field of ['title', 'subtitle', 'takeaway']) if (!item[field] && typeof value[field] === 'string') item[field] = value[field];
        item[key] = inner || [];
    }
    if (!item.bullets && !item.points && Array.isArray(item.content)) item.bullets = item.content;
    // 除表格外 note 都当演讲备注（表格的 note 是表下注释）
    if (item.note && !item.notes && String(item.type || '').toLowerCase() !== 'table') { item.notes = item.note; delete item.note; }
    return item;
}
function guessType(item) {
    if (item.stats) return 'stats';
    if (item.cards) return 'cards';
    if (item.chart) return 'chart';
    if (item.columns && item.rows) return 'table';
    if (item.steps) return 'process';
    if (item.events) return 'timeline';
    return 'bullets';
}

// 生成后的两处修补：
// 1. pptxgenjs 给同一段里的每段文字都写一个 <a:pPr>，第二个起不合规（PowerPoint 会提示修复，LibreOffice 丢项目符号），每段只留第一个；
// 2. pptxgenjs 不支持项目符号颜色，给每个项目符号补上强调色。
function fixParagraphs(xml, color) {
    return xml.replace(/<a:p>([\s\S]*?)<\/a:p>/g, (whole, inner) => {
        let seen = false;
        const cleaned = inner.replace(/<a:pPr\b[^>]*?(?:\/>|>[\s\S]*?<\/a:pPr>)/g, part => {
            if (seen) return '';
            seen = true;
            return part;
        });
        return `<a:p>${cleaned}</a:p>`;
    }).replace(/<a:buSzPct\b/g, `<a:buClr><a:srgbClr val="${color}"/></a:buClr><a:buSzPct`);
}

async function colorBullets(buffer, color) {
    const zip = await JSZip.loadAsync(buffer);
    for (const name of Object.keys(zip.files).filter(file => /^ppt\/slides\/slide\d+\.xml$/.test(file))) {
        const xml = await zip.file(name).async('string');
        const next = fixParagraphs(xml, color);
        if (next !== xml) zip.file(name, next);
    }
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

/**
 * @param {object} spec { title, subtitle, author, date, theme, slides: [...] }
 * @returns {Promise<{ buffer, slides, warnings, library: [{position, assetId}], theme }>}
 */
async function buildPresentation(spec, options = {}) {
    const deck = new DeckBuilder(spec, options);
    const { library } = deck.build();
    let buffer = await deck.pres.write({ outputType: 'nodebuffer' });
    buffer = await colorBullets(buffer, deck.t.accent);
    return { buffer, slides: deck.page, warnings: deck.warnings, library, theme: deck.t.key };
}

module.exports = { buildPresentation, SLIDE_TYPES, fixParagraphs };
