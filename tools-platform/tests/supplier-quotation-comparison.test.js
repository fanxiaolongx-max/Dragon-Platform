const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../backend/builtin-tools/supplier-quotation-comparison/comparison-core');

// 报价比对会过滤离今天过远的日期行，样例日期必须跟随当前日期，否则测试会随时间失效。
const RECENT_DATE = (() => {
    const d = new Date();
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
})();
const RECENT_SERIAL = Math.round(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()) / 864e5) + 25569; // Excel 日期序列号

function sampleSheets() {
    return [
        {
            name: 'Week1 (9.5-9.9)',
            matrix: [
                ['SV 2026年报价单'],
                ['日期', "SUPPLIER'S NAME", 'DESCRIPTION OF GOODS', 'BIG SERIES', '单位', '采购量'],
                [RECENT_DATE, 'yummy', '干海带', '干货调味品', 'kg', 4],
                [RECENT_DATE, 'pyramids', '鸡精', '干货调味品', '件', 1]
            ]
        },
        {
            name: '食材-金字塔',
            matrix: [
                ['登记表 SV2026年'],
                ['DATE', 'BIG SERIES', 'DESCRIPTION OF GOODS', 'UNIT', '采购量', '厨师备注', '埃镑报价（税前价）', '规格', '是否加税'],
                [RECENT_DATE, '干货调味品', '干海带', 'kg', 4, '', 600, '1kg', '加']
            ]
        },
        {
            name: '-调味品-金字塔',
            matrix: [
                ['登记表 SV2026年'],
                ['DATE', 'BIG SERIES', 'DESCRIPTION OF GOODS', '采购量', '厨师备注', '埃镑报价（税前价）', '结算价格'],
                [RECENT_DATE, '干货调味品', '鸡精', '1件', '200克', 350, '']
            ]
        },
        {
            name: '罗葛家',
            matrix: [
                ['种类', '名称', '规格', '2026年9月份', '税后14%', '币种', '备注'],
                ['干货调味品', '干海带', '包', 535, 609.44, 'EGP', '1KG每包'],
                ['干货调味品', '鸡精', '瓶', 0, 0, 'EGP', '无货']
            ]
        }
    ];
}

test('detects Week1 as base and merges category sheets from the same supplier', () => {
    const configs = core.analyzeSheets(sampleSheets());
    assert.equal(configs.find(config => config.role === 'base').name, 'Week1 (9.5-9.9)');
    assert.equal(configs.find(config => config.name === '食材-金字塔').supplier, '金字塔');
    assert.equal(configs.find(config => config.name === '-调味品-金字塔').supplier, '金字塔');
    const groups = core.groupSuppliers(configs);
    assert.deepEqual(groups.map(group => group.name), ['金字塔', '罗葛家']);
    assert.equal(groups[0].sheets.length, 2);
    assert.equal(groups[0].records.length, 2);
});

test('extracts price and pack weight from mixed quote cells', () => {
    assert.equal(core.parsePrice('鱼酸菜400克130'), 130);
    assert.equal(core.parsePrice('185 800g'), 185);
    assert.deepEqual(core.extractMeasure('桥头火锅底料500克320'), { basis: 'kg', amount: 0.5, raw: '500克' });
});

test('normalizes tax-exclusive and tax-inclusive quotes and treats no-stock zero as missing', () => {
    const exclusive = core.quoteDetails({ priceRaw: 600, taxPriceRaw: '', spec: '1kg', unit: '', remark: '', stock: '', taxFlag: '加', taxMode: 'exclusive' }, 14);
    assert.equal(exclusive.finalPrice, 684);
    assert.equal(exclusive.normalizedPrice, 684);
    assert.equal(exclusive.taxApplied, true);

    const included = core.quoteDetails({ priceRaw: 535, taxPriceRaw: 609.44, spec: '包', unit: '', remark: '1KG每包', stock: '', taxFlag: '', taxMode: 'auto' }, 14);
    assert.equal(included.finalPrice, 609.44);
    assert.equal(included.normalizedPrice, 609.44);

    const missing = core.quoteDetails({ priceRaw: 0, taxPriceRaw: 0, spec: '瓶', unit: '', remark: '无货', stock: '', taxFlag: '', taxMode: 'auto' }, 14);
    assert.equal(missing.unavailable, true);
    assert.equal(missing.normalizedPrice, null);
});

test('matches exact product names and recommends the lowest comparable tax-inclusive price', () => {
    const base = { item: '干海带', category: '干货调味品', unit: 'kg' };
    const expensive = { supplier: '金字塔', item: '干海带', category: '干货调味品', unit: 'kg', spec: '1kg', priceRaw: 600, taxPriceRaw: '', remark: '', stock: '', taxFlag: '加', taxMode: 'exclusive' };
    const cheap = { supplier: '罗葛家', item: '干海带', category: '干货调味品', unit: '包', spec: '', priceRaw: 535, taxPriceRaw: 609.44, remark: '1KG每包', stock: '', taxFlag: '', taxMode: 'auto' };
    assert.equal(core.rankedMatches(base, [expensive], 3)[0].score, 1);
    const result = core.recommendation(base, [{ record: expensive }, { record: cheap }], 14);
    assert.equal(result.supplier, '罗葛家');
    assert.match(result.reason, /含税折算单价最低/);
});

test('reads the base-sheet supplier and compares it with the recommendation', () => {
    const baseSheet = sampleSheets()[0];
    const config = core.analyzeSheets([baseSheet])[0];
    const rows = core.recordsFromSheet(config);
    assert.equal(rows[0].baseSupplier, 'yummy');
    assert.deepEqual(core.compareSupplier('yummy', 'yummy'), { code: 'same', label: '一致' });
    assert.deepEqual(core.compareSupplier('pyramids', '金字塔'), { code: 'same', label: '一致' });
    assert.deepEqual(core.compareSupplier('yummy', '金字塔'), { code: 'different', label: '不一致' });
    assert.equal(core.compareSupplier('没有', '罗葛家').code, 'missing-base');
});

test('generates fingerprint and matches identical schema', () => {
    const sheetsA = sampleSheets();
    const sheetsB = sampleSheets();
    const fpA = core.buildWorkbookFingerprint(sheetsA);
    const fpB = core.buildWorkbookFingerprint(sheetsB);
    assert.equal(core.isSchemaMatch(fpA, fpB), true);

    const changedSheets = sampleSheets();
    changedSheets[1].name = '食材-新金字塔';
    const fpChanged = core.buildWorkbookFingerprint(changedSheets);
    assert.equal(core.isSchemaMatch(fpA, fpChanged), false);
});

test('applies saved sheet configurations when schema matches', () => {
    const sheets = sampleSheets();
    const configs = core.analyzeSheets(sheets);
    const savedConfig = {
        sheets: [
            {
                name: 'Week1 (9.5-9.9)',
                role: 'base',
                headerRow: 1,
                columns: { item: 2, quantity: 5, category: 3, unit: 4, baseSupplier: 1 }
            },
            {
                name: '罗葛家',
                role: 'supplier',
                supplier: '罗葛精选',
                headerRow: 0,
                taxMode: 'inclusive',
                columns: { item: 1, category: 0, spec: 2, price: 3, taxPrice: 4, remark: 6 }
            }
        ]
    };
    const success = core.applySavedConfig(configs, savedConfig);
    assert.equal(success, true);
    const luoConfig = configs.find(c => c.name === '罗葛家');
    assert.equal(luoConfig.supplier, '罗葛精选');
    assert.equal(luoConfig.taxMode, 'inclusive');
});

test('handles inconsistent units across suppliers by disabling normalized comparison', () => {
    const base = { item: '鸡精', category: '调味品', unit: '件' };
    const quotePiece = { supplier: '供应商A', item: '鸡精', category: '调味品', unit: '件', spec: '', priceRaw: 120, taxPriceRaw: 120, remark: '', stock: '' };
    const quoteKg = { supplier: '供应商B', item: '鸡精', category: '调味品', unit: 'kg', spec: '1kg', priceRaw: 45, taxPriceRaw: 45, remark: '', stock: '' };

    const evaluation = core.evaluateRowComparison(base, [{ record: quotePiece }, { record: quoteKg }], 14);
    assert.equal(evaluation.unitMismatch, true);
    assert.equal(evaluation.canCompareByNormalized, false);
    assert.equal(evaluation.recommendation.supplier, '');
    assert.match(evaluation.recommendation.reason, /不同供应商报价单位不一致/);
});

test('handles extreme normalized price deviation by directly comparing quote prices and flagging for review', () => {
    const base = { item: '干海带', category: '干货', unit: 'kg' };
    // 同样是 kg，但供应商A 20元/kg，供应商B 180元/kg，相差 9 倍（>= 3.0倍）
    const quoteNormal = { supplier: '供应商A', item: '干海带', category: '干货', unit: 'kg', spec: '1kg', priceRaw: 20, taxPriceRaw: 20, remark: '', stock: '' };
    const quoteExtreme = { supplier: '供应商B', item: '干海带', category: '干货', unit: 'kg', spec: '1kg', priceRaw: 180, taxPriceRaw: 180, remark: '', stock: '' };

    const evaluation = core.evaluateRowComparison(base, [{ record: quoteNormal }, { record: quoteExtreme }], 14);
    assert.equal(evaluation.extremeDeviation, true);
    assert.equal(evaluation.canCompareByNormalized, false);
    assert.equal(evaluation.winner.supplier, '供应商A');
    assert.equal(evaluation.recommendation.supplier, '供应商A');
    assert.equal(evaluation.recommendation.isAnomaly, true);
    assert.match(evaluation.recommendation.reason, /需人工二次复核确认/);

    const compStatus = core.compareSupplier('供应商B', '供应商A', true);
    assert.equal(compStatus.code, 'anomaly-review');
    assert.equal(compStatus.label, '⚠️ 需人工复核');
});

test('auto-corrects column mapping when headers are mislabeled (Case 1: SUPPLIER\'S NAME and BIG SERIES)', () => {
    const sheet = {
        name: 'Week1 (9.5-9.9)',
        matrix: [
            ["SUPPLIER'S NAME", "BIG SERIES"],
            ["肉食禽蛋海鲜", "草鱼"],
            ["肉食禽蛋海鲜", "土鸡"],
            ["蔬菜", "豆腐皮"],
            ["蔬菜", "嫩豆腐"],
            ["蔬菜", "西芹"],
            ["蔬菜", "花菜"],
            ["蔬菜", "秋葵"],
            ["蔬菜", "小白菜"]
        ]
    };
    const configs = core.analyzeSheets([sheet]);
    assert.equal(configs[0].columns.category, 0);
    assert.equal(configs[0].columns.item, 1);
    assert.equal(configs[0].columns.baseSupplier, undefined);
    assert.equal(configs[0].autoCorrected, true);
    assert.ok(configs[0].corrections.some(c => c.field === 'item' && c.colIndex === 1));
    assert.ok(configs[0].corrections.some(c => c.field === 'category' && c.colIndex === 0));

    const records = core.recordsFromSheet(configs[0]);
    assert.equal(records.length, 8);
    assert.equal(records[0].category, '肉食禽蛋海鲜');
    assert.equal(records[0].item, '草鱼');
    assert.equal(records[2].category, '蔬菜');
    assert.equal(records[2].item, '豆腐皮');
});

test('auto-corrects shifted columns (Case 2: SUPPLIER\'S NAME + BIG SERIES + DESCRIPTION OF GOODS)', () => {
    const sheet = {
        name: 'Week1 (9.5-9.9)',
        matrix: [
            ["SUPPLIER'S NAME", "BIG SERIES", "DESCRIPTION OF GOODS"],
            ["蔬菜", "老豆腐", "pcs"],
            ["蔬菜", "韭菜", "kg"],
            ["蔬菜", "空心菜", "kg"],
            ["蔬菜", "嫩豆腐", "pcs"],
            ["肉食禽蛋海鲜", "鲤鱼", "kg"],
            ["肉食禽蛋海鲜", "土鸡", "pcs"]
        ]
    };
    const configs = core.analyzeSheets([sheet]);
    assert.equal(configs[0].columns.category, 0);
    assert.equal(configs[0].columns.item, 1);
    assert.equal(configs[0].columns.unit, 2);
    assert.equal(configs[0].columns.baseSupplier, undefined);
    assert.equal(configs[0].autoCorrected, true);

    const records = core.recordsFromSheet(configs[0]);
    assert.equal(records.length, 6);
    assert.equal(records[0].item, '老豆腐');
    assert.equal(records[0].category, '蔬菜');
    assert.equal(records[0].unit, 'pcs');
});

test('auto-corrects item in supplier column and ignores blank column (Case 3: items under SUPPLIER\'S NAME)', () => {
    const sheet = {
        name: 'Week1 (9.5-9.9)',
        matrix: [
            ["SUPPLIER'S NAME", "BIG SERIES", "DESCRIPTION OF GOODS", "UNIT", "采购量"],
            ["罗非鱼", "肉食禽蛋海鲜", "", "kg", 20],
            ["老鹅", "肉食禽蛋海鲜", "", "kg", 25],
            ["羊蝎子", "肉食禽蛋海鲜", "", "kg", 20],
            ["大白菜", "蔬菜", "", "kg", 20]
        ]
    };
    const configs = core.analyzeSheets([sheet]);
    assert.equal(configs[0].columns.item, 0);
    assert.equal(configs[0].columns.category, 1);
    assert.equal(configs[0].columns.unit, 3);
    assert.equal(configs[0].columns.quantity, 4);

    const records = core.recordsFromSheet(configs[0]);
    assert.equal(records.length, 4);
    assert.equal(records[0].item, '罗非鱼');
    assert.equal(records[0].category, '肉食禽蛋海鲜');
    assert.equal(records[0].unit, 'kg');
    assert.equal(records[0].quantity, 20);
});

test('preserves valid standard columns without false corrections (Case 4: standard format)', () => {
    const sheet = {
        name: 'Week1 (9.5-9.9)',
        matrix: [
            ["BIG SERIES", "DESCRIPTION OF GOODS", "UNIT", "采购量"],
            ["肉食禽蛋海鲜", "牛肚", "kg", 20],
            ["蔬菜", "包菜", "kg", 20]
        ]
    };
    const configs = core.analyzeSheets([sheet]);
    assert.equal(configs[0].columns.category, 0);
    assert.equal(configs[0].columns.item, 1);
    assert.equal(configs[0].columns.unit, 2);
    assert.equal(configs[0].columns.quantity, 3);
    assert.equal(configs[0].corrections.length, 0);
});

test('auto-corrects shifted columns with DATE and Excel serials without misclassifying date as quantity (Case 5)', () => {
    const sheet = {
        name: 'Week1 (9.5-9.9)',
        matrix: [
            ['DATE', "SUPPLIER'S NAME", 'BIG SERIES', 'DESCRIPTION OF GOODS', 'UNIT', '采购量'],
            [RECENT_SERIAL, '蔬菜', '老豆腐', 'pcs', '', 20],
            [RECENT_SERIAL, '蔬菜', '韭菜', 'kg', '', 8],
            [RECENT_SERIAL, '蔬菜', '空心菜', 'kg', '', 20],
            [RECENT_SERIAL, '蔬菜', '嫩豆腐', 'pcs', '', 18],
            [RECENT_SERIAL, '蔬菜', '瓢子瓜', 'kg', '', 15],
            [RECENT_SERIAL, '蔬菜', '菜心', 'kg', '', 25]
        ]
    };
    const configs = core.analyzeSheets([sheet]);
    assert.equal(configs[0].columns.date, 0);
    assert.equal(configs[0].columns.category, 1);
    assert.equal(configs[0].columns.item, 2);
    assert.equal(configs[0].columns.unit, 3);
    assert.equal(configs[0].columns.quantity, 5);

    const records = core.recordsFromSheet(configs[0]);
    assert.equal(records.length, 6);
    assert.equal(records[0].item, '老豆腐');
    assert.equal(records[0].category, '蔬菜');
    assert.equal(records[0].unit, 'pcs');
    assert.equal(records[0].quantity, 20);
    assert.notEqual(records[0].quantity, RECENT_SERIAL);
});

test('automatically ignores rows with dates deviating too far from current/sheet baseline (e.g. 2025/12/11) (Case 6)', () => {
    const sheet = {
        name: 'Week1 (9.5-9.9)',
        matrix: [
            ['DATE', "SUPPLIER'S NAME", 'BIG SERIES', 'DESCRIPTION OF GOODS', 'UNIT', '采购量'],
            [RECENT_DATE, '蔬菜', '老豆腐', 'pcs', '', 20],
            [RECENT_DATE, '蔬菜', '韭菜', 'kg', '', 8],
            ['2025/12/11', '蔬菜', '历史残留过期豆腐', 'pcs', '', 99],
            [46002, '蔬菜', '历史代码残留白菜', 'kg', '', 50]
        ]
    };
    const configs = core.analyzeSheets([sheet]);
    const records = core.recordsFromSheet(configs[0]);
    assert.equal(records.length, 2, 'Should filter out 2025/12/11 and 46002 rows');
    assert.deepEqual(records.map(r => r.item), ['老豆腐', '韭菜']);
});

test('automatically ignores rows with missing date when date column is present (Case 7)', () => {
    const sheet = {
        name: 'Week1 (9.5-9.9)',
        matrix: [
            ['DATE', "SUPPLIER'S NAME", 'BIG SERIES', 'DESCRIPTION OF GOODS', 'UNIT', '采购量'],
            [RECENT_DATE, '蔬菜', '老豆腐', 'pcs', '', 20],
            ['', '蔬菜', '无日期空心菜', 'kg', '', 10],
            [null, '蔬菜', '空日期生菜', 'kg', '', 15],
            [RECENT_DATE, '蔬菜', '韭菜', 'kg', '', 8],
            ['-', '蔬菜', '横杠日期番茄', 'kg', '', 20],
            ['小计', '蔬菜', '小计统计行', 'kg', '', 50]
        ]
    };
    const configs = core.analyzeSheets([sheet]);
    const records = core.recordsFromSheet(configs[0]);
    assert.equal(records.length, 2, 'Should filter out rows with missing or invalid date');
    assert.deepEqual(records.map(r => r.item), ['老豆腐', '韭菜']);
});

test('automatically ignores WK reserved week columns and avoids picking them as quantity (Case 8)', () => {
    const sheet = {
        name: 'Week1 (9.5-9.9)',
        matrix: [
            ['DATE', 'WK 1', "SUPPLIER'S NAME", 'BIG SERIES', 'DESCRIPTION OF GOODS', 'UNIT', '采购量'],
            [RECENT_DATE, 1, 'yummy', '蔬菜', '老豆腐', 'pcs', 20],
            [RECENT_DATE, 1, 'yummy', '蔬菜', '韭菜', 'kg', 8]
        ]
    };
    const configs = core.analyzeSheets([sheet]);
    assert.equal(configs[0].columns.date, 0);
    assert.equal(configs[0].columns.baseSupplier, 2);
    assert.equal(configs[0].columns.category, 3);
    assert.equal(configs[0].columns.item, 4);
    assert.equal(configs[0].columns.unit, 5);
    assert.equal(configs[0].columns.quantity, 6, 'Should map quantity to column 6, not WK column 1');

    const records = core.recordsFromSheet(configs[0]);
    assert.equal(records.length, 2);
    assert.equal(records[0].quantity, 20);
    assert.equal(records[1].quantity, 8);
    assert.notEqual(records[0].quantity, 1);
});

test('automatically ignores rows where purchase quantity is 0 in base sheet (Case 9)', () => {
    const sheet = {
        name: 'Week1 (9.5-9.9)',
        matrix: [
            ['DATE', 'BIG SERIES', 'DESCRIPTION OF GOODS', 'UNIT', '采购量'],
            [RECENT_DATE, '蔬菜', '老豆腐', 'pcs', 20],
            [RECENT_DATE, '蔬菜', '零采购韭菜', 'kg', 0],
            [RECENT_DATE, '蔬菜', '零采购白菜', 'kg', '0'],
            [RECENT_DATE, '蔬菜', '新鲜番茄', 'kg', 15]
        ]
    };
    const configs = core.analyzeSheets([sheet]);
    configs[0].role = 'base';
    const records = core.recordsFromSheet(configs[0]);
    assert.equal(records.length, 2, 'Should only contain the 2 non-zero quantity rows');
    assert.equal(records[0].item, '老豆腐');
    assert.equal(records[0].quantity, 20);
    assert.equal(records[1].item, '新鲜番茄');
    assert.equal(records[1].quantity, 15);
});






