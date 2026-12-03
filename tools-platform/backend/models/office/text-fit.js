// 估算文字在文本框里占多大，选出不溢出的字号。不依赖字体文件：按字符类别取平均字宽（单位 em），
// 中文按 1em，英文按常见无衬线字体的平均宽度；宁可略偏大，生成后再由渲染预览复核。
function charEm(ch) {
    const code = ch.codePointAt(0);
    if (code <= 0x7f) {
        if (ch === ' ') return 0.3;
        if (/[il.,:;'|!]/.test(ch)) return 0.3;
        if (/[mwMW@%]/.test(ch)) return 0.9;
        if (/[A-Z]/.test(ch)) return 0.68;
        if (/[0-9]/.test(ch)) return 0.58;
        return 0.55;
    }
    // 全角符号、中日韩文字、emoji
    return 1.0;
}

function textEm(text) {
    let total = 0;
    for (const ch of String(text || '')) total += charEm(ch);
    return total;
}

/** 一段文字在给定宽度（英寸）和字号下折成几行 */
function lineCount(text, fontSize, widthIn) {
    const perLine = (widthIn * 72) / fontSize; // 一行能放多少 em
    if (perLine <= 0) return Infinity;
    return String(text || '').split('\n').reduce((sum, part) => sum + Math.max(1, Math.ceil(textEm(part) / perLine - 0.02)), 0);
}

/**
 * 段落组的总高度（英寸）。paragraphs 是字符串数组；gap 是段后间距（磅）；indent 是项目符号缩进（英寸）。
 */
function blockHeight(paragraphs, fontSize, widthIn, { lineHeight = 1.25, gap = 0, indent = 0 } = {}) {
    let lines = 0;
    for (const item of paragraphs) lines += lineCount(item, fontSize, widthIn - indent);
    return (lines * fontSize * lineHeight + gap * Math.max(0, paragraphs.length - 1)) / 72;
}

/**
 * 在 [min, max] 之间找最大的、能放进 w×h 的字号（步长 1 磅）。
 * 文本框四周有内边距，调用方传入的是可用宽高。
 */
function fitFontSize(paragraphs, { w, h, max, min = 10, lineHeight = 1.25, gapRatio = 0, indent = 0 }) {
    const list = Array.isArray(paragraphs) ? paragraphs : [paragraphs];
    for (let size = max; size >= min; size -= 1) {
        if (blockHeight(list, size, w, { lineHeight, gap: size * gapRatio, indent }) <= h) return size;
    }
    return min;
}

/** 文字放不下时在最小字号下截断，并返回是否截断（截断的内容提示模型拆页） */
function overflows(paragraphs, { w, h, size, lineHeight = 1.25, gapRatio = 0, indent = 0 }) {
    const list = Array.isArray(paragraphs) ? paragraphs : [paragraphs];
    return blockHeight(list, size, w, { lineHeight, gap: size * gapRatio, indent }) > h + 0.02;
}

/** Excel 列宽：中文按 2 个字符宽 */
function displayWidth(text) {
    let width = 0;
    for (const ch of String(text ?? '')) width += ch.codePointAt(0) > 0xff ? 2 : 1;
    return width;
}

module.exports = { textEm, lineCount, blockHeight, fitFontSize, overflows, displayWidth };
