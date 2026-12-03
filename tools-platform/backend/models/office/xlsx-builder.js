// 结构化表格 → Excel（.xlsx）：表头配色、斑马纹、数字格式、冻结窗格、筛选、合计行、条件格式、下拉选项都在这里统一处理。
// 单元格写成 "=..." 即为公式；公式里 {r} 代表当前行号，{first}/{last} 代表数据首行/末行，模型不必自己数行号。
const ExcelJS = require('exceljs');
const { resolveTheme, mix } = require('./themes');
const fit = require('./text-fit');

const FORMATS = {
    text: '@',
    int: '#,##0',
    integer: '#,##0',
    number: '#,##0.00',
    decimal: '#,##0.00',
    percent: '0.0%',
    currency: '¥#,##0.00',
    usd: '$#,##0.00',
    date: 'yyyy-mm-dd',
    datetime: 'yyyy-mm-dd hh:mm',
    month: 'yyyy-mm'
};
const TOTAL_FN = { sum: 109, avg: 101, average: 101, count: 103, min: 105, max: 104 };

function colLetter(index) {
    let n = index;
    let s = '';
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
}

function argb(hex) {
    return `FF${hex}`;
}

function cleanSheetName(name, used) {
    let base = String(name || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet';
    let candidate = base;
    for (let i = 2; used.has(candidate.toLowerCase()); i += 1) candidate = `${base.slice(0, 28)}(${i})`;
    used.add(candidate.toLowerCase());
    return candidate;
}

function parseDate(value) {
    if (value instanceof Date) return value;
    const match = String(value).trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!match) return null;
    // 按 UTC 存，Excel 里显示的就是写入的日期时间
    return new Date(Date.UTC(+match[1], +match[2] - 1, +match[3], +(match[4] || 0), +(match[5] || 0), +(match[6] || 0)));
}

function cellValue(raw, column, ctx) {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw === 'string' && raw.startsWith('=') && raw.length > 1) {
        const formula = raw.slice(1).replace(/\{r\}/g, ctx.row).replace(/\{first\}/g, ctx.first).replace(/\{last\}/g, ctx.last);
        return { formula };
    }
    const format = column.format;
    if (['date', 'datetime', 'month'].includes(format)) return parseDate(raw) || String(raw);
    if (['int', 'integer', 'number', 'decimal', 'percent', 'currency', 'usd'].includes(format) || typeof raw === 'number') {
        if (typeof raw === 'number') return raw;
        const text = String(raw).trim().replace(/[,，¥$€\s]/g, '');
        if (/^[-+]?\d+(\.\d+)?%$/.test(text)) return Number(text.slice(0, -1)) / 100;
        if (/^[-+]?\d+(\.\d+)?$/.test(text)) return Number(text);
        return String(raw);
    }
    if (typeof raw === 'boolean') return raw ? '是' : '否';
    return String(raw);
}

function formatOf(column) {
    if (column.numFmt) return String(column.numFmt);
    if (column.format === 'currency' && column.symbol) return `${String(column.symbol).replace(/"/g, '')}#,##0.00`;
    return FORMATS[column.format] || null;
}

function buildSheet(book, sheetSpec, t, used, warnings) {
    const name = cleanSheetName(sheetSpec.name, used);
    const sheet = book.addWorksheet(name, {
        properties: { tabColor: { argb: argb(t.accent) } },
        pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 } },
        headerFooter: { oddFooter: `&C第 &P 页 / 共 &N 页` }
    });
    const font = t.fonts.body;
    let columns = (Array.isArray(sheetSpec.columns) ? sheetSpec.columns : []).map(col => (typeof col === 'string' ? { header: col } : { ...(col || {}) }));
    let rows = Array.isArray(sheetSpec.rows) ? sheetSpec.rows : [];
    // rows 是对象数组时按 key 取值，没给 columns 就用对象的键当表头
    if (rows.length && rows[0] && !Array.isArray(rows[0]) && typeof rows[0] === 'object') {
        if (!columns.length) columns = Object.keys(rows[0]).map(key => ({ header: key, key }));
        rows = rows.map(obj => columns.map(col => obj[col.key ?? col.header]));
    }
    if (!columns.length && rows.length) columns = rows.shift().map(header => ({ header: String(header) }));
    if (!columns.length) throw Object.assign(new Error(`工作表「${name}」缺少 columns`), { code: 'OFFICE_ARGS' });
    if (rows.length > 50000) throw Object.assign(new Error(`工作表「${name}」超过 50000 行`), { code: 'OFFICE_ARGS' });
    const n = columns.length;
    const lastCol = colLetter(n);

    let headerRow = 1;
    if (sheetSpec.title) {
        sheet.mergeCells(`A1:${lastCol}1`);
        const cell = sheet.getCell('A1');
        cell.value = String(sheetSpec.title);
        cell.font = { name: font, size: 16, bold: true, color: { argb: argb(t.dark ? '0F172A' : t.primary) } };
        cell.alignment = { vertical: 'middle' };
        sheet.getRow(1).height = 30;
        headerRow = 3;
        if (sheetSpec.subtitle) {
            sheet.mergeCells(`A2:${lastCol}2`);
            const sub = sheet.getCell('A2');
            sub.value = String(sheetSpec.subtitle);
            sub.font = { name: font, size: 10, color: { argb: argb('6B7280') } };
            headerRow = 4;
        }
    }

    const blank = Math.max(0, Math.min(1000, Number(sheetSpec.blank_rows ?? sheetSpec.blankRows) || 0));
    const first = headerRow + 1;
    const dataCount = rows.length + blank;
    const last = headerRow + Math.max(dataCount, 1);
    const line = t.dark ? 'CBD5E1' : t.line;
    const zebra = t.dark ? 'F1F5F9' : mix(t.surface, 'FFFFFF', 0.35);
    const border = { style: 'thin', color: { argb: argb(line) } };
    const head = t.dark ? '0F172A' : t.primary;

    const header = sheet.getRow(headerRow);
    columns.forEach((col, c) => {
        const cell = header.getCell(c + 1);
        cell.value = String(col.header ?? col.name ?? `列${c + 1}`);
        cell.font = { name: font, size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(head) } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cell.border = { top: border, bottom: border, left: border, right: border };
    });
    header.height = 26;

    rows.forEach((row, r) => {
        const excelRow = sheet.getRow(first + r);
        const values = Array.isArray(row) ? row : [row];
        columns.forEach((col, c) => {
            const cell = excelRow.getCell(c + 1);
            cell.value = cellValue(values[c], col, { row: first + r, first, last });
        });
    });

    for (let r = first; r <= last; r += 1) {
        const excelRow = sheet.getRow(r);
        columns.forEach((col, c) => {
            const cell = excelRow.getCell(c + 1);
            cell.font = { name: font, size: 10.5, color: { argb: argb('1F2937') } };
            cell.border = { top: border, bottom: border, left: border, right: border };
            if ((r - first) % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(zebra) } };
            const fmt = formatOf(col);
            if (fmt) cell.numFmt = fmt;
            const numeric = ['int', 'integer', 'number', 'decimal', 'percent', 'currency', 'usd'].includes(col.format) || typeof cell.value === 'number';
            cell.alignment = { vertical: 'middle', horizontal: col.align || (numeric ? 'right' : ['date', 'datetime', 'month'].includes(col.format) ? 'center' : 'left'), wrapText: Boolean(col.wrap) };
        });
        excelRow.height = 20;
    }

    // 合计行（SUBTOTAL：筛选后只算可见行）
    const totals = columns.map(col => String(col.total || '').toLowerCase()).map(fn => TOTAL_FN[fn] || null);
    let totalRow = 0;
    if (totals.some(Boolean) && rows.length) {
        totalRow = last + 1;
        const row = sheet.getRow(totalRow);
        columns.forEach((col, c) => {
            const cell = row.getCell(c + 1);
            if (totals[c]) cell.value = { formula: `SUBTOTAL(${totals[c]},${colLetter(c + 1)}${first}:${colLetter(c + 1)}${last})` };
            else if (c === 0) cell.value = String(sheetSpec.total_label || '合计');
            cell.font = { name: font, size: 10.5, bold: true, color: { argb: argb(head) } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(mix(t.dark ? '94A3B8' : t.primary, 'FFFFFF', 0.88)) } };
            cell.border = { top: { style: 'double', color: { argb: argb(head) } }, bottom: border, left: border, right: border };
            const fmt = formatOf(col);
            if (fmt && totals[c] && col.format !== 'text') cell.numFmt = totals[c] === 103 ? '#,##0' : fmt;
            cell.alignment = { vertical: 'middle', horizontal: totals[c] ? 'right' : 'left' };
        });
        row.height = 22;
    }

    // 列宽：按表头和前 500 行内容估算（中文算 2 个字符）
    // 数字按格式化后的样子估宽（千分位、小数、货币符号），合计行的总数也算进去，避免显示成 ###
    const numberWidth = (value, col) => {
        if (col.format === 'percent') return 8;
        const fmt = formatOf(col) || '';
        const digits = String(Math.round(Math.abs(value))).length;
        const commas = fmt.includes(',') ? Math.floor((digits - 1) / 3) : 0;
        const decimals = (fmt.match(/\.(0+)/) || ['', ''])[1].length;
        const symbol = /[¥$€£]|"[^"]*"/.test(fmt) ? 2 : 0;
        return digits + commas + (decimals ? decimals + 1 : 0) + symbol + (value < 0 ? 1 : 0) + 2;
    };
    columns.forEach((col, c) => {
        const values = rows.slice(0, 500).map(row => (Array.isArray(row) ? row[c] : ''));
        const sample = values.map(value => {
            if (typeof value === 'number') return numberWidth(value, col);
            return fit.displayWidth(String(value ?? '').startsWith('=') ? '0000000000' : value);
        });
        const nums = rows.map(row => (Array.isArray(row) ? row[c] : null)).filter(value => typeof value === 'number');
        if (col.total && nums.length) sample.push(numberWidth(nums.reduce((sum, value) => sum + Math.abs(value), 0), col));
        const widest = Math.max(fit.displayWidth(col.header ?? '') + 2, ...sample, ['date'].includes(col.format) ? 12 : 6);
        sheet.getColumn(c + 1).width = Number(col.width) || Math.min(col.wrap ? 40 : 50, widest + 2);
    });

    // 下拉选项（适合做填报模板）
    columns.forEach((col, c) => {
        const options = Array.isArray(col.options) ? col.options.map(String).filter(Boolean) : [];
        if (!options.length) return;
        const list = options.join(',');
        if (list.length > 250) { warnings.push(`「${name}」列「${col.header}」的下拉选项过长，已忽略`); return; }
        for (let r = first; r <= last; r += 1) {
            sheet.getCell(`${colLetter(c + 1)}${r}`).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${list.replace(/"/g, '')}"`], showErrorMessage: true, errorTitle: '请从下拉列表选择', error: `可选：${options.join('、')}` };
        }
    });

    // 条件格式
    for (const rule of Array.isArray(sheetSpec.conditional) ? sheetSpec.conditional : []) {
        const c = columns.findIndex(col => String(col.header) === String(rule.column) || String(col.key) === String(rule.column));
        if (c < 0) { warnings.push(`「${name}」条件格式找不到列「${rule.column}」`); continue; }
        const ref = `${colLetter(c + 1)}${first}:${colLetter(c + 1)}${last}`;
        const type = String(rule.type || '').toLowerCase();
        const color = argb(String(rule.color || '').replace('#', '') || t.accent);
        if (type === 'databar') {
            sheet.addConditionalFormatting({ ref, rules: [{ type: 'dataBar', priority: 1, minLength: 0, maxLength: 100, gradient: false, cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: color } }] });
        } else if (type === 'colorscale') {
            sheet.addConditionalFormatting({ ref, rules: [{ type: 'colorScale', priority: 1, cfvo: [{ type: 'min' }, { type: 'percentile', value: 50 }, { type: 'max' }], color: rule.reverse ? [{ argb: 'FF63BE7B' }, { argb: 'FFFFEB84' }, { argb: 'FFF8696B' }] : [{ argb: 'FFF8696B' }, { argb: 'FFFFEB84' }, { argb: 'FF63BE7B' }] }] });
        } else if (['above', 'below', 'equal', 'greater', 'less'].includes(type)) {
            const operator = { above: 'greaterThan', greater: 'greaterThan', below: 'lessThan', less: 'lessThan', equal: 'equal' }[type];
            const value = typeof rule.value === 'number' ? String(rule.value) : `"${String(rule.value ?? '').replace(/"/g, '')}"`;
            const tone = rule.tone === 'good' ? ['FFDCFCE7', 'FF166534'] : ['FFFEE2E2', 'FF991B1B'];
            sheet.addConditionalFormatting({ ref, rules: [{ type: 'cellIs', priority: 1, operator, formulae: [value], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: tone[0] } }, font: { color: { argb: tone[1] }, bold: true } } }] });
        } else warnings.push(`「${name}」条件格式类型 ${rule.type} 不支持（可用 dataBar、colorScale、above、below、equal）`);
    }

    if (sheetSpec.freeze !== false) sheet.views = [{ state: 'frozen', ySplit: headerRow, xSplit: Math.max(0, Number(sheetSpec.freeze_columns ?? sheetSpec.freezeColumns) || 0), showGridLines: false }];
    else sheet.views = [{ showGridLines: false }];
    if (sheetSpec.filter !== false && rows.length > 1) sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: last, column: n } };

    const notes = (Array.isArray(sheetSpec.notes) ? sheetSpec.notes : sheetSpec.notes ? [sheetSpec.notes] : []).map(String);
    let noteRow = (totalRow || last) + 2;
    for (const note of notes) {
        sheet.mergeCells(`A${noteRow}:${lastCol}${noteRow}`);
        const cell = sheet.getCell(`A${noteRow}`);
        cell.value = note;
        cell.font = { name: font, size: 10, italic: true, color: { argb: argb('6B7280') } };
        cell.alignment = { wrapText: true, vertical: 'top' };
        sheet.getRow(noteRow).height = Math.max(18, Math.ceil(fit.displayWidth(note) / (n * 14)) * 16);
        noteRow += 1;
    }
    return { name, rows: rows.length, columns: n, headerRow, first, last, totalRow };
}

/**
 * @param {object} spec { title, theme, sheets: [{ name, title, subtitle, columns, rows, conditional, freeze, filter, notes, blank_rows }] }
 */
async function buildWorkbook(spec, { brand = null } = {}) {
    const t = resolveTheme(spec.theme, brand);
    const book = new ExcelJS.Workbook();
    book.creator = String(spec.author || 'Dragon Claw');
    book.created = new Date();
    if (spec.title) book.title = String(spec.title);
    if (t.company) book.company = t.company;
    const sheets = Array.isArray(spec.sheets) ? spec.sheets : spec.columns || spec.rows ? [spec] : [];
    if (!sheets.length) throw Object.assign(new Error('sheets 不能为空'), { code: 'OFFICE_ARGS' });
    if (sheets.length > 20) throw Object.assign(new Error('一次最多 20 个工作表'), { code: 'OFFICE_ARGS' });
    const used = new Set();
    const warnings = [];
    const layout = sheets.map(sheetSpec => buildSheet(book, sheetSpec || {}, t, used, warnings));
    const buffer = Buffer.from(await book.xlsx.writeBuffer());
    return { buffer, sheets: layout, warnings, theme: t.key };
}

module.exports = { buildWorkbook, colLetter };
