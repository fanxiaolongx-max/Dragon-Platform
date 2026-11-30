/* Admin Battle Map — Excel export via ExcelJS */
(function () {
  'use strict';

  var TEAL = 'FF0F766E';
  var WHITE = 'FFFFFFFF';
  var OK_BG = 'FFBBF7D0';
  var WARN_BG = 'FFFDE68A';
  var BAD_BG = 'FFFECACA';
  var PLAN_BG = 'FF99F6E4';
  var HEADER_FONT = { bold: true, color: { argb: WHITE }, name: 'Microsoft YaHei', size: 11 };
  var BODY_FONT = { name: 'Microsoft YaHei', size: 10 };
  // Plan year of the workbook being written; set per export.
  var PLAN_YEAR = 2027;
  var MONTHS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];

  function statusFill(v) {
    if (v === '✓' || v === '☑') return OK_BG;
    if (v === '!' || v === '☐') return WARN_BG;
    if (v === '✗' || v === '☒') return BAD_BG;
    if (v === '●') return PLAN_BG;
    return null;
  }

  function applyHeaderRow(row, colCount) {
    for (var c = 1; c <= colCount; c++) {
      var cell = row.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TEAL } };
      cell.font = HEADER_FONT;
      cell.alignment = { vertical: 'middle', wrapText: true };
    }
    row.height = 22;
  }

  function applyStatusCell(cell, v) {
    cell.value = v || '';
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.font = BODY_FONT;
    var fill = statusFill(v);
    if (fill) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
    }
  }

  function setColWidths(ws, widths) {
    widths.forEach(function (w, i) {
      ws.getColumn(i + 1).width = w;
    });
  }

  function safeSheetName(name) {
    var s = String(name || 'Sheet').replace(/[\\/*?:\[\]]/g, ' ').trim();
    if (s.length > 31) s = s.slice(0, 31);
    return s || 'Sheet';
  }

  function uniqueSheetName(wb, desired) {
    var base = safeSheetName(desired);
    var name = base;
    var n = 2;
    while (wb.getWorksheet(name)) {
      var suffix = ' (' + n + ')';
      name = safeSheetName(base.slice(0, 31 - suffix.length) + suffix);
      n++;
    }
    return name;
  }

  function addTitleBlock(ws, lines) {
    lines.forEach(function (line, i) {
      var row = ws.getRow(i + 1);
      row.getCell(1).value = line.text;
      row.getCell(1).font = line.font || BODY_FONT;
      if (line.merge) ws.mergeCells(i + 1, 1, i + 1, line.merge);
      row.height = line.height || 18;
    });
  }

  function writeCover(wb, state) {
    var ws = wb.addWorksheet(uniqueSheetName(wb, '封面'));
    var c = state.cover || {};
    var meta = state.meta || {};
    setColWidths(ws, [18, 56, 28, 28]);
    addTitleBlock(ws, [
      { text: c.orgEn || '', font: { name: 'Microsoft YaHei', size: 11, color: { argb: TEAL }, bold: true }, merge: 4, height: 20 },
      { text: c.orgCn || meta.toolName || '行政作战地图', font: { name: 'Microsoft YaHei', size: 22, bold: true }, merge: 4, height: 32 },
      { text: c.title || '', font: { name: 'Microsoft YaHei', size: 16, bold: true, color: { argb: TEAL } }, merge: 4, height: 26 },
      { text: c.subtitle || '', font: { name: 'Microsoft YaHei', size: 11, italic: true }, merge: 4 },
      { text: c.slogan || '', font: { name: 'Microsoft YaHei', size: 12, color: { argb: 'FFC4A574' } }, merge: 4, height: 22 }
    ]);
    var r = 7;
    [['部门', c.dept], ['统筹', c.owner], ['站点', c.sites], ['版本', c.version]].forEach(function (pair) {
      ws.getRow(r).getCell(1).value = pair[0];
      ws.getRow(r).getCell(1).font = { bold: true, name: 'Microsoft YaHei', size: 10 };
      ws.getRow(r).getCell(2).value = pair[1] || '';
      ws.getRow(r).getCell(2).font = BODY_FONT;
      r++;
    });
    r += 1;
    ws.getRow(r).getCell(1).value = '使用说明';
    ws.getRow(r).getCell(1).font = HEADER_FONT;
    ws.getRow(r).getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TEAL } };
    ws.mergeCells(r, 1, r, 4);
    r++;
    (c.usage || []).forEach(function (u) {
      ws.getRow(r).getCell(1).value = u.label || '';
      ws.getRow(r).getCell(1).font = { bold: true, name: 'Microsoft YaHei', size: 10, color: { argb: TEAL } };
      ws.getRow(r).getCell(2).value = u.text || '';
      ws.getRow(r).getCell(2).font = BODY_FONT;
      ws.getRow(r).getCell(2).alignment = { wrapText: true };
      ws.mergeCells(r, 2, r, 4);
      ws.getRow(r).height = 36;
      r++;
    });
    ws.views = [{ state: 'frozen', ySplit: 6 }];
  }

  function writeA1(wb, state) {
    var a = state.a1 || {};
    var ws = wb.addWorksheet(uniqueSheetName(wb, 'A1 2026年度总结'));
    setColWidths(ws, [16, 56, 22]);
    ws.getRow(1).getCell(1).value = a.title || 'A1 2026年度总结';
    ws.getRow(1).getCell(1).font = { bold: true, size: 14, name: 'Microsoft YaHei' };
    ws.mergeCells(1, 1, 1, 3);
    ws.getRow(2).getCell(1).value = a.subtitle || '';
    ws.getRow(2).getCell(1).font = BODY_FONT;
    ws.mergeCells(2, 1, 2, 3);
    ws.getRow(3).getCell(1).value = '战略主线';
    ws.getRow(3).getCell(1).font = { bold: true, name: 'Microsoft YaHei' };
    ws.getRow(4).getCell(1).value = a.strategy || '';
    ws.getRow(4).getCell(1).alignment = { wrapText: true };
    ws.mergeCells(4, 1, 4, 3);
    ws.getRow(4).height = 60;

    var r = 6;
    ws.getRow(r).values = ['指标', '标签'];
    applyHeaderRow(ws.getRow(r), 2);
    r++;
    (a.metrics || []).forEach(function (m) {
      ws.getRow(r).values = [m.value, m.label];
      ws.getRow(r).font = BODY_FONT;
      r++;
    });
    r += 1;
    ws.getRow(r).values = ['模块', '主要成果', '亮点'];
    applyHeaderRow(ws.getRow(r), 3);
    r++;
    (a.modules || []).forEach(function (m) {
      ws.getRow(r).values = [m.name, m.achievements, m.highlight];
      ws.getRow(r).font = BODY_FONT;
      ws.getRow(r).alignment = { wrapText: true, vertical: 'top' };
      ws.getRow(r).height = 40;
      r++;
    });
    r += 1;
    ws.getRow(r).getCell(1).value = a.note || '';
    ws.getRow(r).getCell(1).font = BODY_FONT;
    ws.mergeCells(r, 1, r, 3);
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  function writeBoard(wb, sheetName, title, subtitle, rows, extraNote) {
    var ws = wb.addWorksheet(uniqueSheetName(wb, sheetName));
    var headers = ['#', '模块', '责任人', '计划'].concat(MONTHS.map(function (m) { return m + '月'; })).concat(['备注']);
    setColWidths(ws, [6, 16, 16, 8].concat(MONTHS.map(function () { return 6; })).concat([24]));
    ws.getRow(1).getCell(1).value = title || sheetName;
    ws.getRow(1).getCell(1).font = { bold: true, size: 14, name: 'Microsoft YaHei' };
    ws.mergeCells(1, 1, 1, headers.length);
    ws.getRow(2).getCell(1).value = subtitle || '';
    ws.getRow(2).getCell(1).font = BODY_FONT;
    ws.mergeCells(2, 1, 2, headers.length);

    var hr = 4;
    ws.getRow(hr).values = headers;
    applyHeaderRow(ws.getRow(hr), headers.length);
    (rows || []).forEach(function (row, i) {
      var r = hr + 1 + i;
      var vals = [row.no || (i + 1), row.module, row.owner, row.planned || ''];
      MONTHS.forEach(function (mk) { vals.push((row.months && row.months[mk]) || ''); });
      vals.push(row.note || '');
      ws.getRow(r).values = vals;
      ws.getRow(r).font = BODY_FONT;
      MONTHS.forEach(function (mk, mi) {
        applyStatusCell(ws.getRow(r).getCell(5 + mi), (row.months && row.months[mk]) || '');
      });
    });
    if (extraNote) {
      var nr = hr + 2 + (rows || []).length;
      ws.getRow(nr).getCell(1).value = extraNote;
      ws.getRow(nr).getCell(1).font = BODY_FONT;
      ws.mergeCells(nr, 1, nr, headers.length);
    }
    ws.views = [{ state: 'frozen', xSplit: 4, ySplit: hr }];
  }

  function writeA3(wb, state) {
    var a = state.a3 || {};
    var ws = wb.addWorksheet(uniqueSheetName(wb, 'A3 2026专项成果'));
    setColWidths(ws, [22, 22, 56]);
    ws.getRow(1).getCell(1).value = a.title || 'A3 2026专项成果';
    ws.getRow(1).getCell(1).font = { bold: true, size: 14, name: 'Microsoft YaHei' };
    ws.mergeCells(1, 1, 1, 3);
    ws.getRow(2).getCell(1).value = a.strategy || '';
    ws.getRow(2).getCell(1).font = BODY_FONT;
    ws.getRow(2).getCell(1).alignment = { wrapText: true };
    ws.mergeCells(2, 1, 2, 3);
    ws.getRow(2).height = 40;

    var r = 4;
    function section(title, cols, rows) {
      ws.getRow(r).getCell(1).value = title;
      ws.getRow(r).getCell(1).font = { bold: true, size: 12, name: 'Microsoft YaHei', color: { argb: TEAL } };
      ws.mergeCells(r, 1, r, cols.length);
      r++;
      ws.getRow(r).values = cols.map(function (c) { return c[1]; });
      applyHeaderRow(ws.getRow(r), cols.length);
      r++;
      (rows || []).forEach(function (row) {
        ws.getRow(r).values = cols.map(function (c) { return row[c[0]] || ''; });
        ws.getRow(r).font = BODY_FONT;
        ws.getRow(r).alignment = { wrapText: true, vertical: 'top' };
        r++;
      });
      r++;
    }

    section('六大专项', [['name', '专项'], ['mode', '运作模式']], a.specials);
    section('VIP 保障', [['category', '类别'], ['result', '结果'], ['content', '内容']], a.vip);
    section('餐饮 2.0', [['dimension', '维度'], ['action', '动作'], ['content', '内容']], a.catering);
    section('健康保障', [['item', '事项'], ['content', '内容']], a.health);
    section('案例', [['time', '时间'], ['target', '对象'], ['event', '事件']], a.cases);
    section('安朴公寓', [['time', '时间'], ['type', '类型'], ['item', '事项']], a.anpu);
    section('荣誉', [['name', '荣誉'], ['content', '说明']], a.honors);
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  function writeTaskModule(wb, mod) {
    var ws = wb.addWorksheet(uniqueSheetName(wb, mod.sheet || mod.name));
    var headers = ['#', '类别', '事项', '内容', '频次', '对象', '责任人']
      .concat(MONTHS.map(function (m) { return m + '月'; }));
    setColWidths(ws, [6, 12, 16, 40, 10, 12, 12].concat(MONTHS.map(function () { return 6; })));

    ws.getRow(1).getCell(1).value = mod.title || mod.name;
    ws.getRow(1).getCell(1).font = { bold: true, size: 14, name: 'Microsoft YaHei' };
    ws.mergeCells(1, 1, 1, headers.length);
    ws.getRow(2).getCell(1).value = (mod.subtitle || '') + '  |  Owner: ' + (mod.owner || '');
    ws.getRow(2).getCell(1).font = BODY_FONT;
    ws.mergeCells(2, 1, 2, headers.length);
    ws.getRow(3).getCell(1).value = mod.strategy || '';
    ws.getRow(3).getCell(1).font = BODY_FONT;
    ws.getRow(3).getCell(1).alignment = { wrapText: true };
    ws.mergeCells(3, 1, 3, headers.length);
    ws.getRow(3).height = 48;

    var r = 5;
    if (mod.metrics && mod.metrics.length) {
      ws.getRow(r).values = ['指标值', '指标名'];
      applyHeaderRow(ws.getRow(r), 2);
      r++;
      mod.metrics.forEach(function (m) {
        ws.getRow(r).values = [m.value, m.label];
        ws.getRow(r).font = BODY_FONT;
        r++;
      });
      r++;
    }

    ws.getRow(r).values = headers;
    applyHeaderRow(ws.getRow(r), headers.length);
    var taskHeader = r;
    r++;
    (mod.tasks || []).forEach(function (t, i) {
      var vals = [t.no || (i + 1), t.category, t.item, t.content, t.freq, t.audience, t.owner];
      MONTHS.forEach(function (mk) { vals.push((t.months && t.months[mk]) || ''); });
      ws.getRow(r).values = vals;
      ws.getRow(r).font = BODY_FONT;
      ws.getRow(r).alignment = { wrapText: true, vertical: 'top' };
      MONTHS.forEach(function (mk, mi) {
        applyStatusCell(ws.getRow(r).getCell(8 + mi), (t.months && t.months[mk]) || '');
      });
      r++;
    });
    writeExtrasBelow(ws, mod, r, headers.length);
    ws.views = [{ state: 'frozen', ySplit: taskHeader }];
  }

  function writeCalendarModule(wb, mod) {
    var ws = wb.addWorksheet(uniqueSheetName(wb, mod.sheet || mod.name));
    setColWidths(ws, [14, 40, 10, 18, 16]);
    ws.getRow(1).getCell(1).value = mod.title || mod.name;
    ws.getRow(1).getCell(1).font = { bold: true, size: 14, name: 'Microsoft YaHei' };
    ws.mergeCells(1, 1, 1, 5);
    ws.getRow(2).getCell(1).value = (mod.subtitle || '') + '  |  Owner: ' + (mod.owner || '');
    ws.getRow(2).getCell(1).font = BODY_FONT;
    ws.mergeCells(2, 1, 2, 5);
    ws.getRow(3).getCell(1).value = mod.strategy || '';
    ws.getRow(3).getCell(1).font = BODY_FONT;
    ws.getRow(3).getCell(1).alignment = { wrapText: true };
    ws.mergeCells(3, 1, 3, 5);
    ws.getRow(3).height = 48;
    ws.getRow(4).getCell(1).value = '备注：埃及工作周周日–周四；周五/周六为周末。';
    ws.getRow(4).getCell(1).font = BODY_FONT;
    ws.mergeCells(4, 1, 4, 5);

    var r = 6;
    if (mod.metrics && mod.metrics.length) {
      ws.getRow(r).values = ['指标值', '指标名'];
      applyHeaderRow(ws.getRow(r), 2);
      r++;
      mod.metrics.forEach(function (m) {
        ws.getRow(r).values = [m.value, m.label];
        ws.getRow(r).font = BODY_FONT;
        r++;
      });
      r++;
    }

    ws.getRow(r).values = ['日期', '活动事项', '状态', '标签', '责任人'];
    applyHeaderRow(ws.getRow(r), 5);
    var headerRow = r;
    r++;
    var events = (mod.events || []).slice().sort(function (a, b) {
      return String(a.date || '').localeCompare(String(b.date || ''));
    });
    events.forEach(function (ev) {
      ws.getRow(r).values = [
        ev.date || '',
        ev.title || '',
        ev.status || '',
        Array.isArray(ev.tags) ? ev.tags.join(',') : '',
        ev.owner || ''
      ];
      ws.getRow(r).font = BODY_FONT;
      applyStatusCell(ws.getRow(r).getCell(3), ev.status || '');
      r++;
    });
    writeExtrasBelow(ws, mod, r + 1, 5);
    ws.views = [{ state: 'frozen', ySplit: headerRow }];
  }

  function writeCateringModule(wb, mod) {
    var ws = wb.addWorksheet(uniqueSheetName(wb, mod.sheet || mod.name || '② 餐饮地图'));
    setColWidths(ws, [14, 36, 12, 14, 16, 18]);
    ws.getRow(1).getCell(1).value = mod.title || mod.name;
    ws.getRow(1).getCell(1).font = { bold: true, size: 14, name: 'Microsoft YaHei' };
    ws.mergeCells(1, 1, 1, 6);
    ws.getRow(2).getCell(1).value = (mod.subtitle || '') + '  |  Owner: ' + (mod.owner || '');
    ws.getRow(2).getCell(1).font = BODY_FONT;
    ws.mergeCells(2, 1, 2, 6);
    ws.getRow(3).getCell(1).value = mod.strategy || '';
    ws.getRow(3).getCell(1).font = BODY_FONT;
    ws.getRow(3).getCell(1).alignment = { wrapText: true };
    ws.mergeCells(3, 1, 3, 6);
    ws.getRow(3).height = 56;

    var r = 5;
    if (mod.system && mod.system.length) {
      ws.getRow(r).values = ['体系类别', '次数', '说明'];
      applyHeaderRow(ws.getRow(r), 3);
      r++;
      mod.system.forEach(function (s) {
        ws.getRow(r).values = [s.category || '', s.count || '', s.desc || ''];
        ws.getRow(r).font = BODY_FONT;
        ws.getRow(r).alignment = { wrapText: true, vertical: 'top' };
        r++;
      });
      r++;
    }

    ws.getRow(r).values = ['日期', '活动事项', '分类', '状态', '标签', '责任人'];
    applyHeaderRow(ws.getRow(r), 6);
    var headerRow = r;
    r++;
    var catLabel = {};
    (mod.categories || []).forEach(function (c) { catLabel[c.key] = c.label; });
    var events = (mod.events || []).slice().sort(function (a, b) {
      return String(a.date || '').localeCompare(String(b.date || ''));
    });
    events.forEach(function (ev) {
      ws.getRow(r).values = [
        ev.date || '',
        ev.title || '',
        catLabel[ev.category] || ev.category || '',
        ev.status || '',
        Array.isArray(ev.tags) ? ev.tags.join(',') : '',
        ev.owner || ''
      ];
      ws.getRow(r).font = BODY_FONT;
      applyStatusCell(ws.getRow(r).getCell(4), ev.status || '');
      r++;
    });

    r += 2;
    ws.getRow(r).getCell(1).value = (mod.progress && mod.progress.title) || (PLAN_YEAR + ' 进展跟踪表');
    ws.getRow(r).getCell(1).font = { bold: true, size: 12, name: 'Microsoft YaHei', color: { argb: TEAL } };
    ws.mergeCells(r, 1, r, 6);
    r++;
    ws.getRow(r).values = ['季度', '月份', '分类', '节点', '进展', '本月周五 / 已完成'];
    applyHeaderRow(ws.getRow(r), 6);
    r++;
    var byCat = {};
    var unfinished = 0;
    ((mod.progress && mod.progress.months) || []).forEach(function (m) {
      (m.items || []).forEach(function (it, idx) {
        var key = it.category || 'ops';
        if (!byCat[key]) byCat[key] = { total: 0, done: 0, fail: 0 };
        byCat[key].total++;
        if (it.status === '☑') byCat[key].done++;
        if (it.status === '☒') { byCat[key].fail++; unfinished++; }
        ws.getRow(r).values = [
          m.quarter || '',
          m.month,
          catLabel[key] || key,
          it.node || '',
          it.status || '☐',
          idx === 0 ? ((m.fridaySummary || '') + ' | 已完成 ' + (m.fridayDone || '0')) : ''
        ];
        ws.getRow(r).font = BODY_FONT;
        applyStatusCell(ws.getRow(r).getCell(5), it.status || '☐');
        r++;
      });
      var friPlan = 0;
      var friMatch = String(m.fridaySummary || '').match(/共\s*(\d+)\s*次/);
      if (friMatch) friPlan = Number(friMatch[1]) || 0;
      if (!byCat.friday) byCat.friday = { total: 0, done: 0, fail: 0 };
      byCat.friday.total += friPlan;
      byCat.friday.done += Math.min(Number(m.fridayDone) || 0, friPlan);
    });

    r += 1;
    ws.getRow(r).getCell(1).value = '全年汇总（随勾选自动统计）';
    ws.getRow(r).getCell(1).font = { bold: true, size: 12, name: 'Microsoft YaHei', color: { argb: TEAL } };
    ws.mergeCells(r, 1, r, 6);
    r++;
    ws.getRow(r).values = ['类别', '计划', '完成', '未完成'];
    applyHeaderRow(ws.getRow(r), 4);
    r++;
    [
      ['grand', '隆重节日'],
      ['secondary', '次隆重节日'],
      ['solar', '节气供餐'],
      ['monthly', '月度美食节'],
      ['hometown', '家乡美食节'],
      ['care', '关怀节日'],
      ['egypt_support', '埃及本地/保障'],
      ['ops', '运营/专项节点'],
      ['friday', '周五特色']
    ].forEach(function (pair) {
      var st = byCat[pair[0]] || { total: 0, done: 0, fail: 0 };
      ws.getRow(r).values = [pair[1], st.total, st.done, st.fail];
      ws.getRow(r).font = BODY_FONT;
      r++;
    });
    ws.getRow(r).values = ['未完成合计', '', '', unfinished];
    ws.getRow(r).font = { bold: true, name: 'Microsoft YaHei', size: 10 };
    r++;

    ((mod.progress && mod.progress.rules) || []).forEach(function (rule) {
      r++;
      ws.getRow(r).getCell(1).value = typeof rule === 'string'
        ? rule
        : ((rule.symbol || '') + ' ' + (rule.desc || '')).trim();
      ws.getRow(r).getCell(1).font = BODY_FONT;
      ws.mergeCells(r, 1, r, 6);
    });

    writeExtrasBelow(ws, mod, r + 1, 6);
    ws.views = [{ state: 'frozen', ySplit: headerRow }];
  }

  function writeThemesModule(wb, mod) {
    var ws = wb.addWorksheet(uniqueSheetName(wb, mod.sheet || mod.name));
    setColWidths(ws, [10, 28, 28, 28, 22, 8]);
    ws.getRow(1).getCell(1).value = mod.title || mod.name;
    ws.getRow(1).getCell(1).font = { bold: true, size: 14, name: 'Microsoft YaHei' };
    ws.mergeCells(1, 1, 1, 6);
    ws.getRow(2).getCell(1).value = (mod.subtitle || '') + '  |  Owner: ' + (mod.owner || '');
    ws.getRow(2).getCell(1).font = BODY_FONT;
    ws.mergeCells(2, 1, 2, 6);
    ws.getRow(3).getCell(1).value = mod.strategy || '';
    ws.getRow(3).getCell(1).font = BODY_FONT;
    ws.getRow(3).getCell(1).alignment = { wrapText: true };
    ws.mergeCells(3, 1, 3, 6);
    ws.getRow(3).height = 48;

    var r = 5;
    ws.getRow(r).values = ['月份', 'SV', 'CFC', 'Odin', '安朴', '状态'];
    applyHeaderRow(ws.getRow(r), 6);
    var headerRow = r;
    r++;
    (mod.themes || []).forEach(function (th) {
      ws.getRow(r).values = [th.month, th.sv, th.cfc, th.odin, th.anpu, th.status || ''];
      ws.getRow(r).font = BODY_FONT;
      ws.getRow(r).alignment = { wrapText: true, vertical: 'top' };
      applyStatusCell(ws.getRow(r).getCell(6), th.status || '');
      ws.getRow(r).height = 36;
      r++;
    });
    writeExtrasBelow(ws, mod, r + 1, 6);
    ws.views = [{ state: 'frozen', ySplit: headerRow }];
  }

  function writeExtrasBelow(ws, mod, startRow, mergeCols) {
    var r = startRow;
    (mod.extras || []).forEach(function (ex) {
      r += 1;
      ws.getRow(r).getCell(1).value = ex.title || '附表';
      ws.getRow(r).getCell(1).font = { bold: true, size: 12, name: 'Microsoft YaHei', color: { argb: TEAL } };
      if (mergeCols > 1) ws.mergeCells(r, 1, r, Math.min(mergeCols, (ex.columns || []).length || mergeCols));
      r++;
      var cols = ex.columns || [];
      if (cols.length) {
        ws.getRow(r).values = cols;
        applyHeaderRow(ws.getRow(r), cols.length);
        r++;
      }
      (ex.rows || []).forEach(function (row) {
        ws.getRow(r).values = row;
        ws.getRow(r).font = BODY_FONT;
        ws.getRow(r).alignment = { wrapText: true, vertical: 'top' };
        r++;
      });
    });
  }

  function writeHolidays(wb, state) {
    var h = state.holidays || {};
    var ws = wb.addWorksheet(uniqueSheetName(wb, '附 埃及节假日' + PLAN_YEAR));
    setColWidths(ws, [22, 10, 28, 14, 16, 40]);
    ws.getRow(1).getCell(1).value = h.title || ('附 埃及节假日' + PLAN_YEAR);
    ws.getRow(1).getCell(1).font = { bold: true, size: 14, name: 'Microsoft YaHei' };
    ws.mergeCells(1, 1, 1, 6);
    ws.getRow(2).getCell(1).value = h.subtitle || '';
    ws.getRow(2).getCell(1).font = BODY_FONT;
    ws.mergeCells(2, 1, 2, 6);

    ws.getRow(4).values = ['日期', '星期', '名称', '类别', '放假', '影响'];
    applyHeaderRow(ws.getRow(4), 6);
    (h.items || []).forEach(function (it, i) {
      var r = 5 + i;
      ws.getRow(r).values = [it.date, it.weekday, it.name, it.category, it.off, it.impact];
      ws.getRow(r).font = BODY_FONT;
      ws.getRow(r).alignment = { wrapText: true, vertical: 'top' };
    });
    var noteRow = 6 + (h.items || []).length;
    ws.getRow(noteRow).getCell(1).value = h.note || '';
    ws.getRow(noteRow).getCell(1).font = BODY_FONT;
    ws.getRow(noteRow).getCell(1).alignment = { wrapText: true };
    ws.mergeCells(noteRow, 1, noteRow, 6);
    ws.views = [{ state: 'frozen', ySplit: 4 }];
  }

  function writeExecution(wb, state) {
    const ws = wb.addWorksheet('执行清单');
    const rows = window.AdminWorklist.collect(state);
    const labels = window.AdminWorklist.labels;
    const widths = [12, 18, 34, 22, 16, 14, 14, 48, 36, 38];
    setColWidths(ws, widths);
    const open = rows.filter(row => row.status !== '✓').length;
    addTitleBlock(ws, [
      { text: state.meta.year + '  行政执行清单', merge: 10, height: 38 },
      { text: '导出日期  ' + window.AdminWorklist.localDate() + '     /     待办  ' + open + '     /     异常  ' + rows.filter(row => row.rank <= 1).length +
        '     /     已完成  ' + (rows.length - open), merge: 10, height: 26 }
    ]);
    ws.getRow(4).values = ['计划月份','业务模块','事项','责任人','截止日期','执行状态','跟进提示','执行要求','下一步行动','交付结果 / 异常原因'];
    applyHeaderRow(ws.getRow(4), widths.length);
    for (const r of rows) {
      const row = ws.addRow([r.month, r.mod.name, r.title, r.owner, r.due ? new Date(r.due + 'T00:00:00Z') : null,
        labels[r.status] || r.status, r.flag, r.instructions, r.action || (r.status === '✓' ? '' : '建议 · ' + window.AdminWorklist.guidance(r)), r.result]);
      row.getCell(5).numFmt = 'yyyy-mm-dd';
      row.getCell(1).numFmt = '0"月"';
      let lines = 1;
      row.eachCell((cell, col) => {
        cell.font = BODY_FONT;
        cell.alignment = { vertical: 'middle', wrapText: true };
        if (typeof cell.value === 'string') {
          lines = Math.max(lines, cell.value.split('\n').reduce((n, line) =>
            n + Math.max(1, Math.ceil(line.replace(/[^\x00-\x7F]/g, 'xx').length / (widths[col-1]-2))), 0));
        }
        const color = col === 7 ? ['FFFCE5DF','FFFCE5DF','FFFFF1CD','FFE5F1EE','FFF0F2F1','FFE0F2E7'][r.rank] :
          row.number % 2 ? 'FFFFFFFF' : 'FFF2F7F6';
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      });
      row.height = Math.min(409, Math.max(28, lines * 16 + 6));
    }
    ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 4 }];
    ws.autoFilter = { from: 'A4', to: 'J' + ws.rowCount };
    ws.pageSetup.printTitlesRow = '1:4';
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 1500);
  }

  function dateStamp() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
  }

  window.exportAdminBattleExcel = async function (state) {
    if (typeof ExcelJS === 'undefined') throw new Error('ExcelJS 未加载');
    if (!state) throw new Error('无数据可导出');
    PLAN_YEAR = Number(state.meta && state.meta.year) || 2027;

    var wb = new ExcelJS.Workbook();
    wb.creator = 'Admin Battle Map';
    wb.created = new Date();

    writeExecution(wb, state);
    writeCover(wb, state);
    writeA1(wb, state);
    writeBoard(
      wb,
      'A2 2026实绩看板',
      (state.a2 && state.a2.title) || 'A2 2026实绩看板',
      (state.a2 && state.a2.subtitle) || '',
      (state.a2 && state.a2.rows) || [],
      (state.a2 && state.a2.rule) || ''
    );
    writeA3(wb, state);
    writeBoard(
      wb,
      'B0 ' + PLAN_YEAR + '待办看板',
      (state.b0 && state.b0.title) || ('B0 ' + PLAN_YEAR + '待办看板'),
      (state.b0 && state.b0.subtitle) || '',
      (state.b0 && state.b0.rows) || [],
      ((state.b0 && state.b0.rule) || '') + '\n' + ((state.b0 && state.b0.note) || '')
    );

    (state.modules || []).forEach(function (mod) {
      if (mod.type === 'catering') writeCateringModule(wb, mod);
      else if (mod.type === 'calendar') writeCalendarModule(wb, mod);
      else if (mod.type === 'themes') writeThemesModule(wb, mod);
      else writeTaskModule(wb, mod);
    });

    writeHolidays(wb, state);

    wb.worksheets.forEach(ws => {
      ws.views = ws.views.map(view => ({ ...view, showGridLines: false }));
      ws.pageSetup = { ...ws.pageSetup, orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
      ws.headerFooter.oddFooter = '&L' + ws.name + '&R&P / &N';
      if (ws.name !== '执行清单') {
        ws.eachRow(row => {
          row.eachCell((cell, index) => {
            if (cell.isMerged || typeof cell.value !== 'string' || cell.font?.bold) return;
            const width = ws.getColumn(index).width || 12;
            const lines = cell.value.split('\n').reduce((total, line) => total +
              Math.max(1, Math.ceil(line.replace(/[^\x00-\x7F]/g, 'xx').length / Math.max(3, width - 2))), 0);
            row.height = Math.min(409, Math.max(row.height || 22, lines * 15 + 5));
            cell.alignment = { ...cell.alignment, wrapText: true, vertical: 'middle' };
            if (!cell.fill?.pattern && row.number % 2 === 0) {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F7F6' } };
            }
          });
        });
      }
      const title = ws.getCell('A1');
      title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF164C48' } };
      title.font = { ...HEADER_FONT, size: 16 };
      title.alignment = { indent: 1, vertical: 'middle' };
      ws.getRow(1).height = 36;
    });
    var buf = await wb.xlsx.writeBuffer();
    var blob = new Blob([buf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    var year = (state.meta && state.meta.year) || 2027;
    downloadBlob(blob, '埃及行政作战地图_' + year + '_' + dateStamp() + '.xlsx');
  };
})();
