/* Admin Battle Map — vanilla SPA
 * Persistence: tenant-scoped /api/custom-tools/:slug/state
 */
(function () {
  'use strict';

  // ─── Constants ───────────────────────────────────────────────
  var SLUG = 'tool-mttuw8kn';
  var revision = null;
  var SAVE_DEBOUNCE_MS = 800;
  var MONTHS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
  var STATUS_CYCLE = ['', '●', '✓', '!', '✗'];
  var PROGRESS_CYCLE = ['☐', '☑', '☒'];
  var COUNTABLE = { '●': 1, '✓': 1, '!': 1, '✗': 1 };
  var YEAR = 2027;
  var CATERING_CAT_FALLBACK = {
    grand: '#FCE4E4',
    secondary: '#FFE9D2',
    monthly: '#DCE8FA',
    hometown: '#D5F0EB',
    care: '#FCE4EF',
    egypt: '#F6E3D5',
    egypt_support: '#E4EAEE',
    solar: '#EAF2DA',
    support: '#E4EAEE',
    ops: '#EEF1F6',
    friday: '#FFF3DC'
  };

  // ─── State ───────────────────────────────────────────────────
  var state = null;
  var currentView = 'home';
  var calMonth = 1;
  var quarters = { a2: 0, b0: 0, holidays: 0 };
  var saveTimer = null;
  var saveInFlight = false;
  var dirty = false;
  var workbench = window.createAdminWorkbench({
    getState: () => state, esc: esc, navigate: setView,
    save: () => { recomputeB0(); markDirty(); renderView(); }
  });

  var operations = window.createOperations({
    state: () => state, esc, navigate: setView,
    queue: workbench.openQueue, edit: workbench.edit
  });
  var el = {
    nav: null,
    root: null,
    title: null,
    status: null,
    sidebar: null,
    overlay: null
  };

  // ─── Utils ───────────────────────────────────────────────────
  function deepClone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid(prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function authHeaders() {
    var token = null;
    try { token = localStorage.getItem('tools_token'); } catch (e) { /* ignore */ }
    return token ? { Authorization: 'Bearer ' + token } : {};
  }

  function setSaveStatus(text, kind) {
    if (!el.status) return;
    el.status.textContent = text;
    el.status.className = 'save-status' + (kind ? ' ' + kind : '');
  }

  function nextStatus(cur) {
    var i = STATUS_CYCLE.indexOf(cur);
    if (i < 0) return '';
    return STATUS_CYCLE[(i + 1) % STATUS_CYCLE.length];
  }

  function nextProgressStatus(cur) {
    var i = PROGRESS_CYCLE.indexOf(cur);
    if (i < 0) return '☐';
    return PROGRESS_CYCLE[(i + 1) % PROGRESS_CYCLE.length];
  }

  function isCountable(v) {
    return !!COUNTABLE[v];
  }

  function isProgressMark(v) {
    return PROGRESS_CYCLE.indexOf(v) >= 0;
  }

  function cateringCatColor(mod, key) {
    var cats = (mod && mod.categories) || [];
    for (var i = 0; i < cats.length; i++) {
      if (cats[i].key === key) return cats[i].color || CATERING_CAT_FALLBACK[key] || '#EEF1F6';
    }
    if (key === 'egypt_support') {
      return cateringCatColor(mod, 'support');
    }
    return CATERING_CAT_FALLBACK[key] || '#EEF1F6';
  }

  function cateringCatLabel(mod, key) {
    var cats = (mod && mod.categories) || [];
    for (var i = 0; i < cats.length; i++) {
      if (cats[i].key === key) return cats[i].label || key;
    }
    if (key === 'egypt_support') return '埃及本地/保障';
    return key || '其他';
  }

  function emptyMonths() {
    var m = {};
    MONTHS.forEach(function (k) { m[k] = ''; });
    return m;
  }

  // ─── Persistence ─────────────────────────────────────────────
  async function loadServerState() {
    var res = await fetch('/api/custom-tools/' + encodeURIComponent(SLUG) + '/state', {
      headers: authHeaders()
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    var body = await res.json();
    revision = body.updatedAt || null;
    var data = body && body.data;
    if (data && typeof data === 'object' && data.meta && Array.isArray(data.modules)) {
      return data;
    }
    if (data && Object.keys(data).length) throw new Error('无法识别已有数据');
    return null;
  }

  async function writeServerState(reason) {
    var res = await fetch('/api/custom-tools/' + encodeURIComponent(SLUG) + '/state', {
      method: 'PUT',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify({
        data: state,
        reason: reason || '自动保存',
        expectedUpdatedAt: revision,
        createSnapshot: reason === '恢复初始数据'
      })
    });
    var body = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(res.status === 409 ? '版本冲突，请先导出再刷新' : '保存失败，请重试');
    revision = body.updatedAt || null;
    return body;
  }

  function scheduleSave() {
    dirty = true;
    setSaveStatus('有未保存更改…', 'saving');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      doSave('自动保存');
    }, SAVE_DEBOUNCE_MS);
  }

  async function doSave(reason) {
    if (!state || saveInFlight) return;
    saveInFlight = true;
    document.getElementById('btn-reset').disabled = true;
    dirty = false;
    setSaveStatus('保存中…', 'saving');
    try {
      await writeServerState(reason);
      if (dirty) scheduleSave();
      else setSaveStatus('已保存', 'ok');
    } catch (e) {
      dirty = true;
      setSaveStatus(e.message || '保存失败，请重试', 'err');
    } finally {
      saveInFlight = false;
      document.getElementById('btn-reset').disabled = false;
    }
  }

  function markDirty() {
    scheduleSave();
  }

  // ─── Linkages: recomputeB0 ───────────────────────────────────
  function collectMonthStatuses(mod, monthKey) {
    var out = [];
    if (!mod) return out;
    if (mod.type === 'tasks' && Array.isArray(mod.tasks)) {
      mod.tasks.forEach(function (t) {
        var v = t.months && t.months[monthKey];
        if (isCountable(v)) out.push(v);
        else if (v && t.followUp?.[monthKey]?.status) out.push(t.followUp[monthKey].status);
      });
    } else if ((mod.type === 'calendar' || mod.type === 'catering') && Array.isArray(mod.events)) {
      var mi = Number(monthKey);
      mod.events.forEach(function (ev) {
        if (Number(ev.month) === mi && isCountable(ev.status)) out.push(ev.status);
      });
    } else if (mod.type === 'themes' && Array.isArray(mod.themes)) {
      mod.themes.forEach(function (th) {
        if (Number(th.monthNum) === Number(monthKey) && isCountable(th.status)) {
          out.push(th.status);
        }
      });
    }
    (mod.orders || []).forEach(order => {
      if (order.month === Number(monthKey) && isCountable(order.status)) out.push(order.status);
    });
    return out;
  }

  function aggregateMonth(statuses) {
    if (!statuses.length) return '';
    var allDone = statuses.every(function (s) { return s === '✓'; });
    if (allDone) return '✓';
    if (statuses.some(function (s) { return s === '✗'; })) return '✗';
    if (statuses.some(function (s) { return s === '!'; })) return '!';
    var hasDone = statuses.some(function (s) { return s === '✓'; });
    var hasPlan = statuses.some(function (s) { return s === '●'; });
    if (hasDone && hasPlan) return '!';
    if (hasDone) return '!';
    // 全部仍为计划节点 ●：Summary 自检看板保持空白（与 Excel「待更新」语义一致）
    if (statuses.every(function (s) { return s === '●'; })) return '';
    return '!';
  }

  function findModuleByName(name) {
    if (!state || !state.modules) return null;
    return state.modules.find(function (m) { return m.name === name; }) || null;
  }

  function recomputeB0() {
    if (!state || !state.b0 || !Array.isArray(state.b0.rows)) return;
    state.b0.rows.forEach(function (row) {
      if (!row.auto) return;
      var mod = findModuleByName(row.module);
      if (!mod) return;
      if (mod.owner) row.owner = mod.owner;
      if (!row.months) row.months = emptyMonths();
      MONTHS.forEach(function (mk) {
        var statuses = collectMonthStatuses(mod, mk);
        row.months[mk] = aggregateMonth(statuses);
      });
    });
  }

  function syncOwner(moduleName, owner) {
    if (state.b0 && Array.isArray(state.b0.rows)) {
      state.b0.rows.forEach(function (r) {
        if (r.module === moduleName) r.owner = owner;
      });
    }
    if (state.a2 && Array.isArray(state.a2.rows)) {
      state.a2.rows.forEach(function (r) {
        if (r.module === moduleName) r.owner = owner;
      });
    }
  }

  function computeBoardStats(rows, months = MONTHS) {
    var planned = 0, done = 0, warn = 0, bad = 0;
    (rows || []).forEach(function (r) {
      months.forEach(function (mk) {
        var v = r.months && r.months[mk];
        if (!isCountable(v)) return;
        planned++;
        if (v === '✓') done++;
        else if (v === '!') warn++;
        else if (v === '✗') bad++;
      });
    });
    var rate = planned ? Math.round((done / planned) * 1000) / 10 : 0;
    return { planned: planned, done: done, warn: warn, bad: bad, rate: rate };
  }

  function computeTaskMetrics(mod) {
    var planned = 0, done = 0;
    (mod.tasks || []).forEach(function (t) {
      MONTHS.forEach(function (mk) {
        var v = t.months && t.months[mk];
        if (!isCountable(v)) return;
        planned++;
        if (v === '✓') done++;
      });
    });
    var rate = planned ? Math.round((done / planned) * 1000) / 10 : 0;
    return { planned: planned, done: done, rate: rate };
  }

  function computeCalendarMetrics(mod) {
    var planned = 0, done = 0;
    (mod.events || []).forEach(function (ev) {
      if (!isCountable(ev.status)) return;
      planned++;
      if (ev.status === '✓') done++;
    });
    var rate = planned ? Math.round((done / planned) * 1000) / 10 : 0;
    return { planned: planned, done: done, rate: rate };
  }

  // ─── Holidays helpers ────────────────────────────────────────
  function parseHolidayDates(dateStr, year) {
    // "2027-01-01" or "2027-02-08 ~ 03-08"
    var out = [];
    if (!dateStr) return out;
    var s = String(dateStr).trim();
    if (s.indexOf('~') >= 0) {
      var parts = s.split('~').map(function (x) { return x.trim(); });
      var start = parts[0];
      var end = parts[1];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return out;
      var endFull = end;
      if (/^\d{2}-\d{2}$/.test(end)) {
        endFull = start.slice(0, 4) + '-' + end;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(endFull)) return out;
      var cur = new Date(start + 'T00:00:00');
      var last = new Date(endFull + 'T00:00:00');
      if (isNaN(cur) || isNaN(last)) return out;
      while (cur <= last) {
        out.push(window.AdminWorklist.localDate(cur));
        cur.setDate(cur.getDate() + 1);
      }
      return out;
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
      out.push(s.slice(0, 10));
    }
    return out;
  }

  function holidayMapForMonth(monthNum) {
    var map = {};
    var items = (state.holidays && state.holidays.items) || [];
    items.forEach(function (h) {
      parseHolidayDates(h.date, YEAR).forEach(function (d) {
        var m = Number(d.slice(5, 7));
        if (m === Number(monthNum)) {
          if (!map[d]) map[d] = [];
          map[d].push(h);
        }
      });
    });
    return map;
  }

  // Egypt week: Sun–Thu work; Fri(5)/Sat(6) weekend
  function isWeekend(dateObj) {
    var day = dateObj.getDay();
    return day === 5 || day === 6;
  }

  function dateObjIsFriday(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return false;
    return new Date(iso + 'T00:00:00').getDay() === 5;
  }

  // ─── Navigation ──────────────────────────────────────────────
  function renderNav() {
    const active = operations.parent(currentView);
    document.getElementById('btn-reset').hidden = currentView !== 'cover';
    let group = '';
    el.nav.innerHTML = operations.primary.map(([id,label,section,icon]) => {
      const heading = group === section ? '' : '<div class="nav-section-title">' + esc(section) + '</div>';
      group = section;
      return heading + '<button type="button" class="nav-item' + (active === id ? ' active' : '') +
        '" data-nav="' + id + '"' + (active === id ? ' aria-current="page"' : '') +
        '><span class="nav-icon" aria-hidden="true">' + icon + '</span>' + esc(label) + '</button>';
    }).join('');
  }

  function setView(id, pushHash) {
    currentView = id || 'home';
    if (pushHash !== false) {
      var hash = '#' + currentView;
      if (location.hash !== hash) {
        try { history.pushState(null, '', hash); } catch (e) { /* ignore */ }
      }
    }
    renderNav();
    var item = operations.routes().find(([id]) => id === currentView);
    el.title.textContent = item ? item[1] : '行政作战地图';
    renderView();
    el.sidebar.classList.remove('open');
    el.overlay.classList.remove('show');
    el.root.parentElement.scrollTop = 0;
  }

  function viewFromHash() {
    var h = (location.hash || '').replace(/^#/, '');
    if (!h) return 'home';
    var ids = operations.routes().map(([id]) => id);
    return ids.indexOf(h) >= 0 ? h : 'home';
  }

  // ─── Shared render helpers ───────────────────────────────────
  function metricsHtml(metrics, pathPrefix) {
    if (!metrics || !metrics.length) return '';
    var html = '<div class="metrics-row">';
    metrics.forEach(function (m, i) {
      html +=
        '<div class="metric">' +
        '<input class="field-inline val" data-path="' + esc(pathPrefix + '.' + i + '.value') + '" value="' + esc(m.value) + '" />' +
        '<input class="field-inline lab" data-path="' + esc(pathPrefix + '.' + i + '.label') + '" value="' + esc(m.label) + '" />' +
        '</div>';
    });
    html += '</div>';
    return html;
  }

  function liveChips(stats) {
    return (
      '<div class="chips">' +
      '<span class="chip">计划节点 <strong>' + stats.planned + '</strong></span>' +
      '<span class="chip">已完成 <strong>' + stats.done + '</strong></span>' +
      '<span class="chip">完成率 <strong>' + stats.rate + '%</strong></span>' +
      '</div>'
    );
  }

  function legendHtml() {
    return (
      '<div class="legend">' +
      '<span><i class="swatch plan">●</i> 计划</span>' +
      '<span><i class="swatch ok">✓</i> 已完成</span>' +
      '<span><i class="swatch warn">!</i> 部分完成</span>' +
      '<span><i class="swatch bad">✗</i> 未开始</span>' +
      '<span>空白 / 文本 = 待更新或频次说明</span>' +
      '</div>'
    );
  }

  function quarterMonths() {
    const quarter = quarters[currentView];
    return quarter ? MONTHS.slice((quarter - 1) * 3, quarter * 3) : MONTHS;
  }

  function quarterMenu() {
    return '<nav class="context-tabs" aria-label="按季度查看">' +
      ['全年','第一季度','第二季度','第三季度','第四季度'].map((label,i) =>
        '<button type="button" data-quarter="'+i+'" aria-pressed="'+(quarters[currentView]===i)+'">'+label+'</button>'
      ).join('') + '</nav>';
  }

  function monthHeaders(months = MONTHS) {
    return months.map(function (m) {
      return '<th class="col-month">' + m + '月</th>';
    }).join('');
  }

  function statusBtn(val, path, freeText) {
    var countable = isCountable(val) || val === '';
    if (!countable && val) {
      return (
        '<button type="button" class="status-cell free" data-status-path="' + esc(path) +
        '" data-s="" title="点击清空后可循环状态">' + esc(val) + '</button>'
      );
    }
    return (
      '<button type="button" class="status-cell" data-status-path="' + esc(path) +
      '" data-s="' + esc(val || '') + '">' + esc(val || '') + '</button>'
    );
  }

  function progressBtn(val, path) {
    var v = isProgressMark(val) ? val : '☐';
    var cls = 'progress-cell';
    if (v === '☑') cls += ' done';
    if (v === '☒') cls += ' fail';
    return (
      '<button type="button" class="' + cls + '" data-progress-path="' + esc(path) +
      '" title="☐ 待办 → ☑ 完成 → ☒ 未完成">' + esc(v) + '</button>'
    );
  }

  function computeCateringProgressStats(mod) {
    var byCat = {};
    var unfinished = 0;
    var done = 0;
    var pending = 0;
    var monthFlags = {};
    var months = (mod.progress && mod.progress.months) || [];
    months.forEach(function (m) {
      var bad = 0;
      (m.items || []).forEach(function (it) {
        var key = it.category || 'ops';
        if (!byCat[key]) byCat[key] = { total: 0, done: 0, fail: 0, pending: 0 };
        byCat[key].total++;
        if (it.status === '☑') {
          byCat[key].done++;
          done++;
        } else if (it.status === '☒') {
          byCat[key].fail++;
          unfinished++;
          bad++;
        } else {
          byCat[key].pending++;
          pending++;
        }
      });
      var friPlan = 0;
      var friMatch = String(m.fridaySummary || '').match(/共\s*(\d+)\s*次/);
      if (friMatch) friPlan = Number(friMatch[1]) || 0;
      var friDone = Number(m.fridayDone) || 0;
      if (!byCat.friday) byCat.friday = { total: 0, done: 0, fail: 0, pending: 0 };
      byCat.friday.total += friPlan;
      byCat.friday.done += Math.min(friDone, friPlan);
      if (friPlan > friDone) byCat.friday.pending += friPlan - friDone;
      monthFlags[m.month] = bad === 0 ? 'ok' : bad === 1 ? 'warn' : 'bad';
    });
    return { byCat: byCat, unfinished: unfinished, done: done, pending: pending, monthFlags: monthFlags };
  }

  function boardTable(rows, pathBase, opts) {
    opts = opts || {};
    var html =
      '<div class="table-wrap"><table class="data"><thead><tr>' +
      '<th>#</th><th>模块</th><th>责任人</th>' +
      (opts.showPlanned ? '<th>计划</th>' : '') +
      monthHeaders(quarterMonths()) +
      '<th>备注</th></tr></thead><tbody>';
    (rows || []).forEach(function (r, i) {
      var p = pathBase + '.' + i;
      html += '<tr>';
      html += '<td>' + esc(r.no || (i + 1)) + '</td>';
      if (opts.linkModules) {
        var mod = findModuleByName(r.module);
        html +=
          '<td><button type="button" class="linkish" data-goto="' +
          esc(mod ? 'mod-' + mod.id : '') + '">' + esc(r.module) + '</button></td>';
      } else {
        html +=
          '<td><input class="field-inline" data-path="' + esc(p + '.module') + '" value="' + esc(r.module) + '" /></td>';
      }
      html +=
        '<td><input class="field-inline" data-path="' + esc(p + '.owner') + '" value="' + esc(r.owner) + '" /></td>';
      if (opts.showPlanned) {
        html +=
          '<td><input class="field-inline" data-path="' + esc(p + '.planned') + '" value="' + esc(r.planned) + '" /></td>';
      }
      quarterMonths().forEach(function (mk) {
        var v = (r.months && r.months[mk]) || '';
        html += '<td class="col-month">' + statusBtn(v, p + '.months.' + mk) + '</td>';
      });
      html +=
        '<td><input class="field-inline" data-path="' + esc(p + '.note') + '" value="' + esc(r.note) + '" /></td>';
      html += '</tr>';
    });
    html += '</tbody></table></div>';
    return html;
  }

  function progressHtml(stats) {
    return (
      '<div class="progress-wrap">' +
      '<div class="progress-label"><span>整体完成进度</span><span>' + stats.done + ' / ' + stats.planned +
      '（' + stats.rate + '%）</span></div>' +
      '<div class="progress-bar"><i style="width:' + Math.min(100, stats.rate) + '%"></i></div></div>'
    );
  }

  // ─── View: Cover ─────────────────────────────────────────────
  function renderCover() {
    var c = state.cover || {};
    var html = '<section class="cover">';
    html += '<div class="cover-org-en"><input class="field-inline" data-path="cover.orgEn" value="' + esc(c.orgEn) + '" /></div>';
    html += '<h2 class="cover-org-cn"><input class="field-inline" data-path="cover.orgCn" value="' + esc(c.orgCn) + '" style="font:inherit;color:inherit" /></h2>';
    html += '<div class="cover-title"><input class="field-inline" data-path="cover.title" value="' + esc(c.title) + '" style="font:inherit;color:inherit" /></div>';
    html += '<p class="cover-sub"><input class="field-inline" data-path="cover.subtitle" value="' + esc(c.subtitle) + '" /></p>';
    html += '<div class="cover-slogan"><input class="field-inline" data-path="cover.slogan" value="' + esc(c.slogan) + '" style="font:inherit;color:inherit;width:100%" /></div>';
    html += '<div class="cover-meta">';
    [['dept', '部门'], ['owner', '统筹'], ['sites', '覆盖站点'], ['version', '版本']].forEach(function (pair) {
      html +=
        '<div><label>' + pair[1] + '</label>' +
        '<input class="field-input" data-path="cover.' + pair[0] + '" value="' + esc(c[pair[0]]) + '" /></div>';
    });
    html += '</div>';

    html += '<div class="usage-list">';
    (c.usage || []).forEach(function (u, i) {
      html +=
        '<div class="usage-row">' +
        '<input class="field-inline label-input" data-path="cover.usage.' + i + '.label" value="' + esc(u.label) + '" />' +
        '<textarea class="field-textarea" data-path="cover.usage.' + i + '.text" rows="2">' + esc(u.text) + '</textarea>' +
        '</div>';
    });
    html += '</div>';

    if (c.maturity && c.maturity.length) {
      html += '<div class="maturity-block"><h3>成熟度评估维度</h3>';
      var m0 = c.maturity[0];
      [['experience', '经验'], ['responsibility', '责任'], ['complexity', '复杂度'], ['importance', '重要性'], ['note', '备注']].forEach(function (pair) {
        html +=
          '<div style="margin-bottom:10px"><label style="font-size:12px;color:var(--ink-muted)">' + pair[1] + '</label>' +
          '<textarea class="field-textarea" data-path="cover.maturity.0.' + pair[0] + '" rows="2">' + esc(m0[pair[0]]) + '</textarea></div>';
      });
      html += '</div>';
    }
    html += '</section>';
    return html;
  }

  // ─── View: A1 ────────────────────────────────────────────────
  function renderA1() {
    var a = state.a1 || {};
    var html = '<section class="view-header"><div class="kicker">年度复盘</div>';
    html += '<h2><input class="field-inline" data-path="a1.title" value="' + esc(a.title) + '" style="font:inherit" /></h2>';
    html += '<p class="subtitle"><input class="field-inline" data-path="a1.subtitle" value="' + esc(a.subtitle) + '" /></p></section>';
    html += '<div class="section-block"><h3>战略主线</h3>';
    html += '<textarea class="field-textarea" data-path="a1.strategy" rows="4">' + esc(a.strategy) + '</textarea></div>';
    html += metricsHtml(a.metrics, 'a1.metrics');
    html += '<div class="section-block"><h3>十五模块成果</h3>';
    html += '<div class="table-wrap"><table class="data"><thead><tr><th>模块</th><th>主要成果</th><th>亮点</th><th></th></tr></thead><tbody>';
    (a.modules || []).forEach(function (m, i) {
      html +=
        '<tr>' +
        '<td><input class="field-inline" data-path="a1.modules.' + i + '.name" value="' + esc(m.name) + '" /></td>' +
        '<td><textarea class="field-textarea" data-path="a1.modules.' + i + '.achievements" rows="2">' + esc(m.achievements) + '</textarea></td>' +
        '<td><input class="field-inline" data-path="a1.modules.' + i + '.highlight" value="' + esc(m.highlight) + '" /></td>' +
        '<td><button type="button" class="btn btn-sm btn-danger" data-action="del-a1-mod" data-i="' + i + '">删除</button></td>' +
        '</tr>';
    });
    html += '</tbody></table></div>';
    html += '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="add-a1-mod">＋ 添加模块行</button></div>';
    html += '<div class="note-box"><textarea class="field-textarea" data-path="a1.note" rows="2">' + esc(a.note) + '</textarea></div>';
    html += '</div>';
    return html;
  }

  // ─── View: A2 ────────────────────────────────────────────────
  function renderA2() {
    var a = state.a2 || {};
    var stats = computeBoardStats(a.rows, quarterMonths());
    var html = '<section class="view-header"><div class="kicker">年度复盘</div>';
    html += '<h2><input class="field-inline" data-path="a2.title" value="' + esc(a.title) + '" style="font:inherit" /></h2>';
    html += '<p class="subtitle"><input class="field-inline" data-path="a2.subtitle" value="' + esc(a.subtitle) + '" /></p></section>';
    html += quarterMenu();
    html +=
      '<div class="metrics-row">' +
      '<div class="metric ok"><div class="val">' + stats.rate + '%</div><div class="lab">完成率</div></div>' +
      '<div class="metric"><div class="val">' + stats.done + '</div><div class="lab">已完成模块月</div></div>' +
      '<div class="metric warn"><div class="val">' + stats.warn + '</div><div class="lab">黄灯关注</div></div>' +
      '<div class="metric bad"><div class="val">' + stats.bad + '</div><div class="lab">红灯关注</div></div>' +
      '</div>';
    html += progressHtml(stats);
    html += legendHtml();
    html += boardTable(a.rows, 'a2.rows', { showPlanned: true, linkModules: true });
    html += '<div class="note-box"><textarea class="field-textarea" data-path="a2.rule" rows="2">' + esc(a.rule) + '</textarea></div>';
    return html;
  }

  // ─── View: A3 ────────────────────────────────────────────────
  var A3_SECTIONS = [
    { key: 'specials', title: '六大专项', cols: [['name', '专项'], ['mode', '运作模式']] },
    { key: 'vip', title: 'VIP 一站式保障', cols: [['category', '类别'], ['result', '结果'], ['content', '内容']] },
    { key: 'catering', title: '餐饮 2.0', cols: [['dimension', '维度'], ['action', '动作'], ['content', '内容']] },
    { key: 'health', title: '健康保障', cols: [['item', '事项'], ['content', '内容']] },
    { key: 'cases', title: '案例 / 关键事件', cols: [['time', '时间'], ['target', '对象'], ['event', '事件']] },
    { key: 'anpu', title: '安朴公寓', cols: [['time', '时间'], ['type', '类型'], ['item', '事项']] },
    { key: 'honors', title: '团队荣誉', cols: [['name', '荣誉'], ['content', '说明']] }
  ];

  function renderA3Section(sec) {
    var rows = (state.a3 && state.a3[sec.key]) || [];
    var html = '<div class="section-block"><h3>' + esc(sec.title) + '</h3>';
    html += '<div class="table-wrap"><table class="data"><thead><tr>';
    sec.cols.forEach(function (c) { html += '<th>' + esc(c[1]) + '</th>'; });
    html += '<th></th></tr></thead><tbody>';
    rows.forEach(function (r, i) {
      html += '<tr>';
      sec.cols.forEach(function (c) {
        var path = 'a3.' + sec.key + '.' + i + '.' + c[0];
        var isLong = c[0] === 'content' || c[0] === 'event' || c[0] === 'item';
        if (isLong) {
          html += '<td><textarea class="field-textarea" data-path="' + esc(path) + '" rows="2">' + esc(r[c[0]]) + '</textarea></td>';
        } else {
          html += '<td><input class="field-inline" data-path="' + esc(path) + '" value="' + esc(r[c[0]]) + '" /></td>';
        }
      });
      html +=
        '<td><button type="button" class="btn btn-sm btn-danger" data-action="del-a3" data-sec="' +
        esc(sec.key) + '" data-i="' + i + '">删除</button></td></tr>';
    });
    html += '</tbody></table></div>';
    html +=
      '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="add-a3" data-sec="' +
      esc(sec.key) + '">＋ 添加行</button></div></div>';
    return html;
  }

  function renderA3() {
    var a = state.a3 || {};
    var html = '<section class="view-header"><div class="kicker">年度复盘</div>';
    html += '<h2><input class="field-inline" data-path="a3.title" value="' + esc(a.title) + '" style="font:inherit" /></h2>';
    html += '<p class="subtitle"><input class="field-inline" data-path="a3.subtitle" value="' + esc(a.subtitle) + '" /></p></section>';
    html += '<div class="section-block"><h3>战略摘要</h3>';
    html += '<textarea class="field-textarea" data-path="a3.strategy" rows="3">' + esc(a.strategy) + '</textarea></div>';
    html += metricsHtml(a.metrics, 'a3.metrics');
    A3_SECTIONS.forEach(function (sec) { html += renderA3Section(sec); });
    return html;
  }

  // ─── View: B0 ────────────────────────────────────────────────
  function renderB0() {
    var b = state.b0 || {};
    var stats = computeBoardStats(b.rows, quarterMonths());
    var html = '<section class="view-header"><div class="kicker">年度执行</div>';
    html += '<h2><input class="field-inline" data-path="b0.title" value="' + esc(b.title) + '" style="font:inherit" /></h2>';
    html += '<p class="subtitle"><input class="field-inline" data-path="b0.subtitle" value="' + esc(b.subtitle) + '" /></p></section>';
    html += quarterMenu();
    html +=
      '<div class="metrics-row">' +
      '<div class="metric ok"><div class="val">' + stats.rate + '%</div><div class="lab">完成率</div></div>' +
      '<div class="metric"><div class="val">' + stats.done + '</div><div class="lab">已完成模块月数</div></div>' +
      '<div class="metric warn"><div class="val">' + stats.warn + '</div><div class="lab">黄灯关注数</div></div>' +
      '<div class="metric bad"><div class="val">' + stats.bad + '</div><div class="lab">红灯关注数</div></div>' +
      '</div>';
    html += progressHtml(stats);
    html += legendHtml();
    html += '<p class="section-hint">带 auto 标记的行会随各模块任务/日历/主题状态自动汇总；手动改月格会关闭该行的自动汇总。</p>';
    html += boardTable(b.rows, 'b0.rows', { showPlanned: true, linkModules: true });
    html += '<div class="note-box"><textarea class="field-textarea" data-path="b0.rule" rows="2">' + esc(b.rule) + '</textarea></div>';
    html += '<div class="note-box"><textarea class="field-textarea" data-path="b0.note" rows="2">' + esc(b.note) + '</textarea></div>';
    return html;
  }

  // ─── View: Module ────────────────────────────────────────────
  function renderModuleHeader(mod, path) {
    var html = '<section class="view-header"><div class="kicker">' + esc(mod.sheet || '') + '</div>';
    html += '<h2><input class="field-inline" data-path="' + path + '.title" value="' + esc(mod.title) + '" style="font:inherit" /></h2>';
    html += '<p class="subtitle"><input class="field-inline" data-path="' + path + '.subtitle" value="' + esc(mod.subtitle) + '" /></p></section>';
    html += '<div class="section-block"><h3>策略</h3>';
    html += '<textarea class="field-textarea" data-path="' + path + '.strategy" rows="3">' + esc(mod.strategy) + '</textarea></div>';
    html +=
      '<div style="margin:12px 0;max-width:360px"><label style="font-size:12px;color:var(--ink-muted)">责任人</label>' +
      '<input class="field-input" data-path="' + path + '.owner" data-owner-sync="' + esc(mod.name) + '" value="' + esc(mod.owner) + '" /></div>';
    html += metricsHtml(mod.metrics, path + '.metrics');
    return html;
  }

  function renderExtras(mod, path) {
    if (!mod.extras || !mod.extras.length) return '';
    var html = '';
    mod.extras.forEach(function (ex, ei) {
      html += '<div class="section-block"><h3><input class="field-inline" data-path="' + path + '.extras.' + ei + '.title" value="' + esc(ex.title) + '" style="font:inherit" /></h3>';
      html += '<div class="table-wrap"><table class="data"><thead><tr>';
      (ex.columns || []).forEach(function (col, ci) {
        html +=
          '<th><input class="field-inline" data-path="' + path + '.extras.' + ei + '.columns.' + ci +
          '" value="' + esc(col) + '" /></th>';
      });
      html += '<th></th></tr></thead><tbody>';
      (ex.rows || []).forEach(function (row, ri) {
        html += '<tr>';
        (ex.columns || []).forEach(function (_c, ci) {
          html +=
            '<td><textarea class="field-textarea" data-path="' + path + '.extras.' + ei + '.rows.' + ri + '.' + ci +
            '" rows="2">' + esc(row[ci] || '') + '</textarea></td>';
        });
        html +=
          '<td><button type="button" class="btn btn-sm btn-danger" data-action="del-extra-row" data-mi="' +
          esc(mod.id) + '" data-ei="' + ei + '" data-ri="' + ri + '">删除</button></td></tr>';
      });
      html += '</tbody></table></div>';
      html +=
        '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="add-extra-row" data-mi="' +
        esc(mod.id) + '" data-ei="' + ei + '">＋ 添加行</button></div></div>';
    });
    return html;
  }

  function renderTasksModule(mod, mi) {
    var path = 'modules.' + mi;
    var stats = computeTaskMetrics(mod);
    var html = '';
    html += liveChips(stats);
    html += legendHtml();
    html += '<div class="table-wrap"><table class="data"><thead><tr>';
    html += '<th>#</th><th>类别</th><th>事项</th><th>内容</th><th>频次</th><th>对象</th><th>责任人</th>';
    html += monthHeaders() + '<th></th></tr></thead><tbody>';
    (mod.tasks || []).forEach(function (t, ti) {
      var tp = path + '.tasks.' + ti;
      html += '<tr>';
      html += '<td><input class="field-inline" data-path="' + tp + '.no" value="' + esc(t.no) + '" style="width:36px" /></td>';
      ['category', 'item', 'content', 'freq', 'audience', 'owner'].forEach(function (k) {
        if (k === 'content') {
          html += '<td><textarea class="field-textarea" data-path="' + tp + '.' + k + '" rows="2">' + esc(t[k]) + '</textarea></td>';
        } else {
          html += '<td><input class="field-inline" data-path="' + tp + '.' + k + '" value="' + esc(t[k]) + '" /></td>';
        }
      });
      MONTHS.forEach(function (mk) {
        var v = (t.months && t.months[mk]) || '';
        html += '<td class="col-month">' + statusBtn(v, tp + '.months.' + mk) + '</td>';
      });
      html +=
        '<td><button type="button" class="btn btn-sm btn-danger" data-action="del-task" data-mi="' +
        esc(mod.id) + '" data-ti="' + ti + '">删除</button></td></tr>';
    });
    html += '</tbody></table></div>';
    html +=
      '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="add-task" data-mi="' +
      esc(mod.id) + '">＋ 添加任务</button></div>';
    return html;
  }

  function eventStatusClass(status, ev) {
    if (status === '✓') return ' done';
    if (status === '!') return ' warn';
    if (status === '✗') return ' bad';
    if (status === '●' || (ev.tags && ev.tags.indexOf('star') >= 0) || (ev.title && ev.title.indexOf('★') >= 0)) {
      return ' star';
    }
    return '';
  }

  function findEventIndex(mod, eventId) {
    return (mod.events || []).findIndex(function (e) { return e.id === eventId; });
  }

  function renderCalendarMonth(mod, monthNum) {
    var y = YEAR;
    var holMap = holidayMapForMonth(monthNum);
    var events = (mod.events || []).filter(function (e) { return Number(e.month) === Number(monthNum); });
    var byDay = {};
    events.forEach(function (e) {
      var d = e.date || (y + '-' + String(monthNum).padStart(2, '0') + '-' + String(e.day).padStart(2, '0'));
      if (!byDay[d]) byDay[d] = [];
      byDay[d].push(e);
    });

    var first = new Date(y, monthNum - 1, 1);
    var daysInMonth = new Date(y, monthNum, 0).getDate();
    // Grid starts Sunday (Egypt work week starts Sunday)
    var startDow = first.getDay(); // 0=Sun
    var html = '<div class="cal-grid" data-cal-mod="' + esc(mod.id) + '">';
    ['日', '一', '二', '三', '四', '五', '六'].forEach(function (d) {
      html += '<div class="cal-dow">' + d + '</div>';
    });
    for (var i = 0; i < startDow; i++) html += '<div class="cal-cell empty"></div>';
    for (var day = 1; day <= daysInMonth; day++) {
      var dateObj = new Date(y, monthNum - 1, day);
      var iso = y + '-' + String(monthNum).padStart(2, '0') + '-' + String(day).padStart(2, '0');
      var cls = 'cal-cell';
      if (isWeekend(dateObj)) cls += ' weekend';
      if (holMap[iso]) cls += ' holiday';
      html +=
        '<div class="' + cls + '" data-action="cal-day-add" data-mi="' + esc(mod.id) +
        '" data-date="' + iso + '" title="点击空白处添加节点">';
      html +=
        '<div class="cal-daynum"><span>' + day + '</span>' +
        '<button type="button" class="cal-add" data-action="cal-day-add" data-mi="' + esc(mod.id) +
        '" data-date="' + iso + '" title="添加节点">+</button></div>';
      if (holMap[iso]) {
        holMap[iso].forEach(function (h) {
          html += '<div class="cal-holiday-name">' + esc(h.name) + '</div>';
        });
      }
      (byDay[iso] || []).forEach(function (ev) {
        var ecls = 'cal-evt' + eventStatusClass(ev.status || '', ev);
        var tip = esc(ev.title) + '（单击改状态；悬停可编辑/删除）';
        html +=
          '<button type="button" class="' + ecls + '" data-action="cal-evt-cycle" data-mi="' +
          esc(mod.id) + '" data-eid="' + esc(ev.id) + '" title="' + tip + '">' +
          '<span class="cal-evt-text">' + esc(ev.title) + '</span>' +
          '<span class="cal-evt-status">' + esc(ev.status || '') + '</span>' +
          '<span class="cal-evt-del" data-action="cal-evt-edit" data-mi="' + esc(mod.id) +
          '" data-eid="' + esc(ev.id) + '" title="编辑">✎</span>' +
          '<span class="cal-evt-del" data-action="cal-evt-del" data-mi="' + esc(mod.id) +
          '" data-eid="' + esc(ev.id) + '" title="删除">×</span>' +
          '</button>';
      });
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function renderCateringMonth(mod, monthNum) {
    var y = YEAR;
    var holMap = holidayMapForMonth(monthNum);
    var events = (mod.events || []).filter(function (e) { return Number(e.month) === Number(monthNum); });
    var byDay = {};
    events.forEach(function (e) {
      var d = e.date || (y + '-' + String(monthNum).padStart(2, '0') + '-' + String(e.day).padStart(2, '0'));
      if (!byDay[d]) byDay[d] = [];
      byDay[d].push(e);
    });

    var first = new Date(y, monthNum - 1, 1);
    var daysInMonth = new Date(y, monthNum, 0).getDate();
    var startDow = first.getDay();
    var html = '<div class="cal-grid catering-cal" data-cal-mod="' + esc(mod.id) + '">';
    ['日', '一', '二', '三', '四', '五', '六'].forEach(function (d, idx) {
      html +=
        '<div class="cal-dow' + (idx === 5 ? ' fri-col' : '') + '">' +
        d + (idx === 5 ? ' · 特色' : '') + '</div>';
    });
    for (var i = 0; i < startDow; i++) {
      html += '<div class="cal-cell empty' + (i === 5 ? ' fri-col' : '') + '"></div>';
    }
    for (var day = 1; day <= daysInMonth; day++) {
      var dateObj = new Date(y, monthNum - 1, day);
      var iso = y + '-' + String(monthNum).padStart(2, '0') + '-' + String(day).padStart(2, '0');
      var dow = dateObj.getDay();
      var cls = 'cal-cell';
      if (isWeekend(dateObj)) cls += ' weekend';
      if (dow === 5) cls += ' fri-col';
      if (holMap[iso]) cls += ' holiday';
      html +=
        '<div class="' + cls + '" data-action="cal-day-add" data-mi="' + esc(mod.id) +
        '" data-date="' + iso + '" title="点击空白处添加节点">';
      html +=
        '<div class="cal-daynum"><span>' + day +
        (dow === 5 ? '<em class="fri-tag">周五</em>' : '') +
        '</span>' +
        '<button type="button" class="cal-add" data-action="cal-day-add" data-mi="' + esc(mod.id) +
        '" data-date="' + iso + '" title="添加节点">+</button></div>';
      if (holMap[iso]) {
        holMap[iso].forEach(function (h) {
          html += '<div class="cal-holiday-name">' + esc(h.name) + '</div>';
        });
      }
      (byDay[iso] || []).forEach(function (ev) {
        var cat = ev.category || 'ops';
        var ecls = 'cal-evt cat-' + cat + eventStatusClass(ev.status || '', ev);
        var tip = esc(ev.title) + ' · ' + esc(cateringCatLabel(mod, cat));
        html +=
          '<button type="button" class="' + ecls + '" style="background:' + cateringCatColor(mod, cat) +
          '" data-action="cal-evt-cycle" data-mi="' + esc(mod.id) + '" data-eid="' + esc(ev.id) +
          '" title="' + tip + '">' +
          '<span class="cal-evt-text">' + esc(ev.title) + '</span>' +
          '<span class="cal-evt-status">' + esc(ev.status || '') + '</span>' +
          '<span class="cal-evt-del" data-action="cal-evt-edit" data-mi="' + esc(mod.id) +
          '" data-eid="' + esc(ev.id) + '" title="编辑">✎</span>' +
          '<span class="cal-evt-del" data-action="cal-evt-del" data-mi="' + esc(mod.id) +
          '" data-eid="' + esc(ev.id) + '" title="删除">×</span>' +
          '</button>';
      });
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function renderCateringCategoryLegend(mod) {
    var html = '<div class="cat-legend">';
    (mod.categories || []).forEach(function (c) {
      html +=
        '<span class="cat-chip"><i style="background:' + esc(c.color || '#EEF1F6') +
        '"></i>' + esc(c.label) + '</span>';
    });
    html += '</div>';
    return html;
  }

  function renderCateringProgress(mod, mi) {
    var path = 'modules.' + mi + '.progress';
    var prog = mod.progress || { months: [], rules: [], title: '进展跟踪表' };
    var stats = computeCateringProgressStats(mod);
    var html = '<div class="section-block catering-progress">';
    html += '<h3>' + esc(prog.title || '2027 进展跟踪表') + '</h3>';
    html +=
      '<p class="cal-hint">点击进展格循环：☐ 待办 → ☑ 完成 → ☒ 未完成。本月 ☒=1 标黄、≥2 标红；全年汇总随勾选自动统计。</p>';

    (prog.months || []).forEach(function (m, mIdx) {
      var mp = path + '.months.' + mIdx;
      var flag = stats.monthFlags[m.month] || 'ok';
      var bad = (m.items || []).filter(function (it) { return it.status === '☒'; }).length;
      html +=
        '<div class="prog-month flag-' + flag + '">' +
        '<div class="prog-month-head">' +
        '<strong>' + esc(m.quarter || '') + ' · ' + esc(m.month) + ' 月</strong>' +
        '<span class="prog-flag">' +
        (flag === 'warn' ? '🟡 未完成 1 次' : flag === 'bad' ? '🔴 未完成 ' + bad + ' 次' : '本月节点 ' + (m.items || []).length) +
        '</span></div>';
      html += '<div class="prog-items">';
      (m.items || []).forEach(function (it, iIdx) {
        var ip = mp + '.items.' + iIdx;
        html +=
          '<div class="prog-item" style="border-left-color:' + cateringCatColor(mod, it.category) + '">' +
          '<span class="prog-cat">' + esc(cateringCatLabel(mod, it.category)) + '</span>' +
          '<span class="prog-node">' + esc(it.node) + '</span>' +
          progressBtn(it.status, ip + '.status') +
          '</div>';
      });
      html += '</div>';
      html +=
        '<div class="prog-friday">' +
        '<label>本月周五</label>' +
        '<input class="field-inline" data-path="' + mp + '.fridaySummary" value="' +
        esc(m.fridaySummary || '') + '" />' +
        '<label>已完成(次)</label>' +
        '<input class="field-inline prog-fri-done" data-path="' + mp +
        '.fridayDone" value="' + esc(m.fridayDone == null ? '0' : m.fridayDone) + '" />' +
        '</div></div>';
    });

    // Year summary
    var order = [
      ['grand', '隆重节日'],
      ['secondary', '次隆重节日'],
      ['solar', '节气供餐'],
      ['monthly', '月度美食节'],
      ['hometown', '家乡美食节'],
      ['care', '关怀节日'],
      ['egypt_support', '埃及本地/保障'],
      ['ops', '运营/专项节点'],
      ['friday', '周五特色']
    ];
    html += '<div class="prog-summary"><h3>全年汇总（随勾选自动统计）</h3>';
    html += '<div class="prog-summary-grid">';
    order.forEach(function (pair) {
      var st = stats.byCat[pair[0]] || { total: 0, done: 0, fail: 0, pending: 0 };
      html +=
        '<div class="prog-sum-card" style="border-top-color:' + cateringCatColor(mod, pair[0]) + '">' +
        '<div class="label">' + esc(pair[1]) + '</div>' +
        '<div class="nums"><b>' + st.done + '</b>/' + st.total + '</div>' +
        '<div class="meta">待办 ' + st.pending + ' · 未完成 ' + st.fail + '</div></div>';
    });
    html +=
      '<div class="prog-sum-card unfinished' + (stats.unfinished >= 2 ? ' bad' : stats.unfinished === 1 ? ' warn' : '') + '">' +
      '<div class="label">未完成合计</div>' +
      '<div class="nums"><b>' + stats.unfinished + '</b></div>' +
      '<div class="meta">完成 ' + stats.done + ' · 待办 ' + stats.pending + '</div></div>';
    html += '</div>';
    (prog.rules || []).forEach(function (rule) {
      var text = typeof rule === 'string' ? rule : ((rule.symbol || '') + ' ' + (rule.desc || '')).trim();
      html += '<div class="note-box">' + esc(text) + '</div>';
    });
    html += '</div></div>';
    return html;
  }

  function renderCateringSystem(mod) {
    var html = '';
    if (mod.system && mod.system.length) {
      html += '<div class="section-block"><h3>体系一览</h3><div class="system-grid">';
      mod.system.forEach(function (s) {
        html +=
          '<div class="system-card"><div class="system-count">' + esc(s.count || '') +
          '</div><div class="system-cat">' + esc(s.category || '') +
          '</div><div class="system-desc">' + esc(s.desc || '') + '</div></div>';
      });
      html += '</div></div>';
    }

    return html;
  }

  function renderCateringModule(mod, mi) {
    var path = 'modules.' + mi;
    var stats = computeCalendarMetrics(mod);
    var html = '';
    html += liveChips(stats);

    html += '<div class="cal-toolbar">';
    html += '<button type="button" class="btn btn-sm" data-action="cal-prev">‹ 上月</button>';
    html += '<strong style="font-family:var(--font-brand)">' + YEAR + ' 年 ' + calMonth + ' 月</strong>';
    html += '<button type="button" class="btn btn-sm" data-action="cal-next">下月 ›</button>';
    html += '<span style="font-size:12px;color:var(--ink-muted)">分类配色 · 周五列高亮 · 埃及工作周日–四</span>';
    html += '</div>';
    html += renderCateringCategoryLegend(mod);
    html +=
      '<p class="cal-hint">月历可直接改：点日期空白或「+」添加；单击节点改状态（●→✓→!→✗）；悬停 ✎/× 编辑删除。</p>';
    html += renderCateringMonth(mod, calMonth);

    var monthEvents = [];
    (mod.events || []).forEach(function (ev, ei) {
      if (Number(ev.month) === Number(calMonth)) monthEvents.push({ ev: ev, ei: ei });
    });
    html += '<div class="section-block"><h3>本月节点列表（' + monthEvents.length + '）</h3>';
    html += '<div class="table-wrap"><table class="data"><thead><tr>';
    html += '<th>日期</th><th>标题</th><th>分类</th><th>状态</th><th>责任人</th><th></th></tr></thead><tbody>';
    monthEvents.forEach(function (item) {
      var ev = item.ev;
      var ei = item.ei;
      var ep = path + '.events.' + ei;
      html += '<tr>';
      html += '<td><input class="field-inline" data-path="' + ep + '.date" value="' + esc(ev.date) + '" /></td>';
      html += '<td><input class="field-inline" data-path="' + ep + '.title" value="' + esc(ev.title) + '" /></td>';
      html +=
        '<td><select class="field-inline" data-path="' + ep + '.category">' +
        (mod.categories || []).map(function (c) {
          return (
            '<option value="' + esc(c.key) + '"' +
            (ev.category === c.key ? ' selected' : '') + '>' + esc(c.label) + '</option>'
          );
        }).join('') +
        '</select></td>';
      html += '<td class="col-month">' + statusBtn(ev.status || '', ep + '.status') + '</td>';
      html += '<td><input class="field-inline" data-path="' + ep + '.owner" value="' + esc(ev.owner) + '" /></td>';
      html +=
        '<td><button type="button" class="btn btn-sm btn-danger" data-action="del-event" data-mi="' +
        esc(mod.id) + '" data-ei="' + ei + '">删除</button></td></tr>';
    });
    if (!monthEvents.length) {
      html += '<tr><td colspan="6" style="color:var(--ink-muted);padding:14px">本月暂无节点</td></tr>';
    }
    html += '</tbody></table></div>';
    html +=
      '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="add-event" data-mi="' +
      esc(mod.id) + '">＋ 添加节点到本月 1 日</button></div></div>';

    return html;
  }

  function renderCalendarModule(mod, mi) {
    var path = 'modules.' + mi;
    var stats = computeCalendarMetrics(mod);
    var html = '';
    html += liveChips(stats);
    html += '<div class="cal-toolbar">';
    html += '<button type="button" class="btn btn-sm" data-action="cal-prev">‹ 上月</button>';
    html += '<strong style="font-family:var(--font-brand)">' + YEAR + ' 年 ' + calMonth + ' 月</strong>';
    html += '<button type="button" class="btn btn-sm" data-action="cal-next">下月 ›</button>';
    html += '<span style="font-size:12px;color:var(--ink-muted)">埃及工作周：周日–周四 · 周五/周六灰底 · 节假日黄底</span>';
    html += '</div>';
    html +=
      '<p class="cal-hint">日历可直接改：点日期空白或「+」添加；单击节点改状态（●→✓→!→✗）；悬停 ✎ 弹出编辑、× 删除。下方列表同步本月。</p>';
    html += renderCalendarMonth(mod, calMonth);

    var monthEvents = [];
    (mod.events || []).forEach(function (ev, ei) {
      if (Number(ev.month) === Number(calMonth)) monthEvents.push({ ev: ev, ei: ei });
    });
    html += '<div class="section-block"><h3>本月节点列表（' + monthEvents.length + '）</h3>' + legendHtml();
    html += '<div class="table-wrap"><table class="data"><thead><tr>';
    html += '<th>日期</th><th>标题</th><th>状态</th><th>标签</th><th>责任人</th><th></th></tr></thead><tbody>';
    monthEvents.forEach(function (item) {
      var ev = item.ev;
      var ei = item.ei;
      var ep = path + '.events.' + ei;
      html += '<tr>';
      html += '<td><input class="field-inline" data-path="' + ep + '.date" value="' + esc(ev.date) + '" /></td>';
      html += '<td><input class="field-inline" data-path="' + ep + '.title" value="' + esc(ev.title) + '" /></td>';
      html += '<td class="col-month">' + statusBtn(ev.status || '', ep + '.status') + '</td>';
      html +=
        '<td><input class="field-inline" data-path="' + ep + '.tags" value="' +
        esc(Array.isArray(ev.tags) ? ev.tags.join(',') : '') + '" data-tags="1" /></td>';
      html += '<td><input class="field-inline" data-path="' + ep + '.owner" value="' + esc(ev.owner) + '" /></td>';
      html +=
        '<td><button type="button" class="btn btn-sm btn-danger" data-action="del-event" data-mi="' +
        esc(mod.id) + '" data-ei="' + ei + '">删除</button></td></tr>';
    });
    if (!monthEvents.length) {
      html += '<tr><td colspan="6" style="color:var(--ink-muted);padding:14px">本月暂无节点，点击日历日期添加</td></tr>';
    }
    html += '</tbody></table></div>';
    html +=
      '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="add-event" data-mi="' +
      esc(mod.id) + '">＋ 添加节点到本月 1 日</button></div></div>';
    return html;
  }

  function closeCalPopover() {
    var pop = document.getElementById('cal-popover');
    var backdrop = document.getElementById('cal-backdrop');
    if (pop) pop.remove();
    if (backdrop) backdrop.remove();
  }

  function openCalEventEditor(modId, eventId) {
    closeCalPopover();
    var mi = moduleIndexById(modId);
    if (mi < 0) return;
    var mod = state.modules[mi];
    var ei = findEventIndex(mod, eventId);
    if (ei < 0) return;
    var ev = mod.events[ei];

    var backdrop = document.createElement('div');
    backdrop.className = 'cal-backdrop';
    backdrop.id = 'cal-backdrop';
    backdrop.addEventListener('click', closeCalPopover);

    var pop = document.createElement('div');
    pop.className = 'cal-popover';
    pop.id = 'cal-popover';
    var catSelect = '';
    if (mod.type === 'catering' && mod.categories && mod.categories.length) {
      catSelect =
        '<label>分类</label><select class="field-input" id="cal-edit-category">' +
        mod.categories.map(function (c) {
          return (
            '<option value="' + esc(c.key) + '"' +
            (ev.category === c.key ? ' selected' : '') + '>' + esc(c.label) + '</option>'
          );
        }).join('') +
        '</select>';
    }
    pop.innerHTML =
      '<h4>编辑节点</h4>' +
      '<label>日期</label><input class="field-input" id="cal-edit-date" type="date" value="' + esc((ev.date || '').slice(0, 10)) + '" />' +
      '<label>标题</label><input class="field-input" id="cal-edit-title" value="' + esc(ev.title || '') + '" />' +
      catSelect +
      '<label>状态（也可在日历上单击循环）</label>' +
      '<select class="field-input" id="cal-edit-status">' +
      ['', '●', '✓', '!', '✗'].map(function (s) {
        return '<option value="' + esc(s) + '"' + (ev.status === s ? ' selected' : '') + '>' +
          (s || '（空白）') + '</option>';
      }).join('') +
      '</select>' +
      '<label>责任人</label><input class="field-input" id="cal-edit-owner" value="' + esc(ev.owner || '') + '" />' +
      '<div class="cal-popover-actions">' +
      '<button type="button" class="btn btn-ghost" id="cal-edit-cancel">取消</button>' +
      '<button type="button" class="btn btn-danger" id="cal-edit-delete">删除</button>' +
      '<button type="button" class="btn btn-primary" id="cal-edit-save">保存</button>' +
      '</div>';

    document.body.appendChild(backdrop);
    document.body.appendChild(pop);
    var rect = { top: Math.max(24, window.innerHeight / 2 - 160), left: Math.max(12, window.innerWidth / 2 - 170) };
    pop.style.top = rect.top + 'px';
    pop.style.left = rect.left + 'px';

    document.getElementById('cal-edit-cancel').onclick = closeCalPopover;
    document.getElementById('cal-edit-delete').onclick = function () {
      if (!confirm('删除该节点？')) return;
      mod.events.splice(ei, 1);
      closeCalPopover();
      recomputeB0();
      markDirty();
      renderView();
    };
    document.getElementById('cal-edit-save').onclick = function () {
      var dateVal = document.getElementById('cal-edit-date').value;
      var titleVal = document.getElementById('cal-edit-title').value.trim();
      var statusVal = document.getElementById('cal-edit-status').value;
      var ownerVal = document.getElementById('cal-edit-owner').value.trim();
      if (!titleVal) {
        alert('请填写标题');
        return;
      }
      if (dateVal && /^\d{4}-\d{2}-\d{2}/.test(dateVal)) {
        ev.date = dateVal.slice(0, 10);
        ev.month = Number(dateVal.slice(5, 7));
        ev.day = Number(dateVal.slice(8, 10));
        calMonth = ev.month;
      }
      ev.title = titleVal;
      ev.status = statusVal;
      ev.owner = ownerVal;
      var catEl = document.getElementById('cal-edit-category');
      if (catEl) ev.category = catEl.value;
      if (ev.title.indexOf('★') >= 0 && (!ev.tags || ev.tags.indexOf('star') < 0)) {
        ev.tags = (ev.tags || []).concat(['star']);
      }
      closeCalPopover();
      recomputeB0();
      markDirty();
      renderView();
    };
    setTimeout(function () {
      var input = document.getElementById('cal-edit-title');
      if (input) { input.focus(); input.select(); }
    }, 0);
  }

  function addCalendarEventAt(modId, isoDate, title) {
    var mi = moduleIndexById(modId);
    if (mi < 0) return;
    var mod = state.modules[mi];
    mod.events = mod.events || [];
    var d = String(isoDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    var month = Number(d.slice(5, 7));
    var day = Number(d.slice(8, 10));
    var text = (title || '').trim() || '新节点';
    if (text.indexOf('★') < 0) text = '★' + text;
    var pushed = {
      id: uid(mod.id + '-e'),
      date: d,
      month: month,
      day: day,
      title: text,
      status: '●',
      tags: ['star'],
      owner: mod.owner || ''
    };
    if (mod.type === 'catering') {
      pushed.category = dateObjIsFriday(d) ? 'friday' : 'ops';
      if (pushed.category === 'friday' && text.indexOf('周五') < 0) {
        pushed.title = text.replace(/^★?/, '★周五:');
      }
    }
    mod.events.push(pushed);
    calMonth = month;
    recomputeB0();
    markDirty();
    renderView();
  }

  function renderThemesModule(mod, mi) {
    var path = 'modules.' + mi;
    var html = '';
    html += legendHtml();
    html += '<div class="table-wrap"><table class="data"><thead><tr>';
    html += '<th>月份</th><th>SV</th><th>CFC</th><th>Odin</th><th>安朴</th><th>状态</th><th></th></tr></thead><tbody>';
    (mod.themes || []).forEach(function (th, ti) {
      var tp = path + '.themes.' + ti;
      html += '<tr>';
      html += '<td><input class="field-inline" data-path="' + tp + '.month" value="' + esc(th.month) + '" /></td>';
      ['sv', 'cfc', 'odin', 'anpu'].forEach(function (k) {
        html += '<td><textarea class="field-textarea" data-path="' + tp + '.' + k + '" rows="2">' + esc(th[k]) + '</textarea></td>';
      });
      html += '<td class="col-month">' + statusBtn(th.status || '', tp + '.status') + '</td>';
      html +=
        '<td><button type="button" class="btn btn-sm btn-danger" data-action="del-theme" data-mi="' +
        esc(mod.id) + '" data-ti="' + ti + '">删除</button></td></tr>';
    });
    html += '</tbody></table></div>';
    html +=
      '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="add-theme" data-mi="' +
      esc(mod.id) + '">＋ 添加月份主题</button></div>';
    return html;
  }

  function renderModule(modId) {
    var mi = state.modules.findIndex(function (m) { return m.id === modId; });
    if (mi < 0) return '<p>模块不存在</p>';
    var mod = state.modules[mi];
    if (mod.type === 'catering') return renderCateringModule(mod, mi);
    if (mod.type === 'calendar') return renderCalendarModule(mod, mi);
    if (mod.type === 'themes') return renderThemesModule(mod, mi);
    return renderTasksModule(mod, mi);
  }

  // ─── View: Holidays ──────────────────────────────────────────
  function renderHolidays() {
    var h = state.holidays || {};
    var html = '<section class="view-header"><div class="kicker">运营日历</div>';
    html += '<h2><input class="field-inline" data-path="holidays.title" value="' + esc(h.title) + '" style="font:inherit" /></h2>';
    html += '<p class="subtitle"><input class="field-inline" data-path="holidays.subtitle" value="' + esc(h.subtitle) + '" /></p></section>';
    html += quarterMenu();
    var displayed = 0;
    html += '<div class="table-wrap"><table class="data"><thead><tr>';
    html += '<th>日期</th><th>星期</th><th>名称</th><th>类别</th><th>放假</th><th>影响</th><th></th></tr></thead><tbody>';
    (h.items || []).forEach(function (it, i) {
      if (quarters.holidays && !parseHolidayDates(it.date, YEAR).some(date =>
        quarterMonths().includes(String(Number(date.slice(5,7)))))) return;
      displayed++;
      var p = 'holidays.items.' + i;
      html += '<tr>';
      ['date', 'weekday', 'name', 'category', 'off', 'impact'].forEach(function (k) {
        if (k === 'impact') {
          html += '<td><textarea class="field-textarea" data-path="' + p + '.' + k + '" rows="2">' + esc(it[k]) + '</textarea></td>';
        } else {
          html += '<td><input class="field-inline" data-path="' + p + '.' + k + '" value="' + esc(it[k]) + '" /></td>';
        }
      });
      html +=
        '<td><button type="button" class="btn btn-sm btn-danger" data-action="del-holiday" data-i="' + i + '">删除</button></td></tr>';
    });
    if (!displayed) html += '<tr><td colspan="7">该时段没有节假日记录。</td></tr>';
    html += '</tbody></table></div>';
    html += '<div class="row-actions"><button type="button" class="btn btn-sm" data-action="add-holiday">＋ 添加节假日</button></div>';
    html += '<div class="note-box"><textarea class="field-textarea" data-path="holidays.note" rows="3">' + esc(h.note) + '</textarea></div>';
    return html;
  }

  // ─── Render router ───────────────────────────────────────────
  function renderView() {
    var html = '';
    if (currentView === 'home') html = operations.home();
    else if (currentView === 'catalog') html = operations.catalog();
    else if (currentView === 'work') html = workbench.render();
    else if (currentView === 'cover') html = renderCover();
    else if (currentView === 'a1') html = renderA1();
    else if (currentView === 'a2') html = renderA2();
    else if (currentView === 'a3') html = renderA3();
    else if (currentView === 'b0') html = renderB0();
    else if (currentView === 'holidays') html = renderHolidays();
    else if (/^(mod|profile|tracking)-/.test(currentView)) {
      const profile = currentView.startsWith('profile-');
      const id = currentView.slice(currentView.indexOf('-') + 1);
      const index = moduleIndexById(id), mod = state.modules[index];
      if (mod) {
        const path = 'modules.' + index;
        html = operations.moduleMenu(mod,currentView) +
          (profile ? renderModuleHeader(mod,path) + renderCateringSystem(mod) + renderExtras(mod,path) :
           currentView.startsWith('tracking-') ? renderCateringProgress(mod,index) : renderModule(id));
      }
    }
    else html = '<p>未知视图</p>';
    if (operations.parent(currentView) === 'cover') html = operations.archiveMenu(currentView) + html;
    el.root.className = 'content';
    el.root.innerHTML = html;

  }

  // ─── Path get/set ────────────────────────────────────────────
  function getByPath(obj, path) {
    var parts = path.split('.');
    var cur = obj;
    for (var i = 0; i < parts.length; i++) {
      if (cur == null) return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  }

  function setByPath(obj, path, value) {
    var parts = path.split('.');
    var cur = obj;
    for (var i = 0; i < parts.length - 1; i++) {
      var key = parts[i];
      if (cur[key] == null || typeof cur[key] !== 'object') {
        cur[key] = /^\d+$/.test(parts[i + 1]) ? [] : {};
      }
      cur = cur[key];
    }
    cur[parts[parts.length - 1]] = value;
  }

  function moduleIndexById(id) {
    return state.modules.findIndex(function (m) { return m.id === id; });
  }

  // ─── Event handling ──────────────────────────────────────────
  function onRootInput(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    if (e.type === 'change' && t.hasAttribute('data-period')) return operations.setPeriod(t.value);
    if (e.type === 'change' && t.dataset.filter) return workbench.filter(t);
    var path = t.getAttribute('data-path');
    if (!path) return;

    var value = t.value;
    if (t.getAttribute('data-tags') === '1') {
      value = value.split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
    }
    // extras rows are arrays of strings — path ends with numeric index after .rows.N
    setByPath(state, path, value);

    if (t.getAttribute('data-owner-sync')) {
      syncOwner(t.getAttribute('data-owner-sync'), value);
    }

    // Sync event date → month/day
    if (/\.events\.\d+\.date$/.test(path) && /^\d{4}-\d{2}-\d{2}/.test(String(value))) {
      var base = path.replace(/\.date$/, '');
      var d = String(value).slice(0, 10);
      setByPath(state, base + '.month', Number(d.slice(5, 7)));
      setByPath(state, base + '.day', Number(d.slice(8, 10)));
    }

    if (/\.themes\.\d+\.month$/.test(path)) {
      var num = parseInt(String(value), 10);
      if (num >= 1 && num <= 12) {
        setByPath(state, path.replace(/\.month$/, '.monthNum'), num);
      }
    }

    // Manual edit of b0 month via text shouldn't happen through this path
    // Owner edits on b0/a2 don't need recompute
    if (path.indexOf('modules.') === 0 && (path.indexOf('.months.') >= 0 || path.indexOf('.status') >= 0)) {
      recomputeB0();
    }

    markDirty();
    if (/\.progress\.months\.\d+\.fridayDone$/.test(path) || /\.progress\.months\.\d+\.fridaySummary$/.test(path)) {
      renderView();
    }
  }

  function onRootClick(e) {
    var quarterButton = e.target.closest('[data-quarter]');
    if (quarterButton) {
      quarters[currentView] = Number(quarterButton.dataset.quarter);
      renderView();
      return;
    }
    var deskButton = e.target.closest('[data-lane],[data-service-queue],[data-priority]');
    if (deskButton) return operations.click(deskButton);
    var actionButton = e.target.closest('[data-work]');
    if (actionButton) return workbench.click(actionButton);
    var t = e.target.closest('[data-status-path], [data-progress-path], [data-action], [data-goto], [data-nav]');
    if (!t) return;

    if (t.getAttribute('data-goto')) {
      var g = t.getAttribute('data-goto');
      if (g) setView(g);
      return;
    }

    var progressPath = t.getAttribute('data-progress-path');
    if (progressPath) {
      var pcur = getByPath(state, progressPath);
      setByPath(state, progressPath, nextProgressStatus(pcur || '☐'));
      markDirty();
      renderView();
      return;
    }

    var statusPath = t.getAttribute('data-status-path');
    if (statusPath) {
      var cur = getByPath(state, statusPath);
      var next;
      if (isCountable(cur) || cur === '' || cur == null) {
        next = nextStatus(cur || '');
      } else {
        // free text → clear to blank so user can cycle
        next = '';
      }
      setByPath(state, statusPath, next);

      // Manual edit of B0 cell disables auto for that row
      var b0Match = statusPath.match(/^b0\.rows\.(\d+)\.months\./);
      if (b0Match) {
        var row = state.b0.rows[Number(b0Match[1])];
        if (row) row.auto = false;
      } else if (
        statusPath.indexOf('modules.') === 0 ||
        statusPath.indexOf('.months.') >= 0 ||
        /\.status$/.test(statusPath)
      ) {
        recomputeB0();
      }

      markDirty();
      renderView();
      return;
    }

    var action = t.getAttribute('data-action');
    if (!action) return;

    if (action === 'cal-evt-del' || action === 'cal-evt-edit' || action === 'cal-day-add') {
      e.stopPropagation();
    }
    if (action === 'cal-day-add' && e.target.closest('.cal-evt')) return;

    handleAction(action, t);
  }

  function handleAction(action, t) {
    var mi, mod, i;
    if (action === 'cal-prev') {
      calMonth = calMonth <= 1 ? 12 : calMonth - 1;
      renderView();
      return;
    }
    if (action === 'cal-next') {
      calMonth = calMonth >= 12 ? 1 : calMonth + 1;
      renderView();
      return;
    }
    if (action === 'cal-day-add') {
      var addDate = t.getAttribute('data-date');
      var title = window.prompt('新增节点标题（将标为 ★ 交付节点）', '★新活动');
      if (title == null) return;
      addCalendarEventAt(t.getAttribute('data-mi'), addDate, title);
      return;
    }
    if (action === 'cal-evt-cycle') {
      mi = moduleIndexById(t.getAttribute('data-mi'));
      if (mi < 0) return;
      mod = state.modules[mi];
      i = findEventIndex(mod, t.getAttribute('data-eid'));
      if (i < 0) return;
      mod.events[i].status = nextStatus(mod.events[i].status || '');
      recomputeB0();
      markDirty();
      renderView();
      return;
    }
    if (action === 'cal-evt-edit') {
      openCalEventEditor(t.getAttribute('data-mi'), t.getAttribute('data-eid'));
      return;
    }
    if (action === 'cal-evt-del') {
      mi = moduleIndexById(t.getAttribute('data-mi'));
      if (mi < 0) return;
      mod = state.modules[mi];
      i = findEventIndex(mod, t.getAttribute('data-eid'));
      if (i < 0) return;
      if (!confirm('删除「' + (mod.events[i].title || '节点') + '」？')) return;
      mod.events.splice(i, 1);
      recomputeB0();
      markDirty();
      renderView();
      return;
    }
    if (action === 'add-a1-mod') {
      state.a1.modules = state.a1.modules || [];
      state.a1.modules.push({ name: '新模块', achievements: '', highlight: '' });
      markDirty(); renderView(); return;
    }
    if (action === 'del-a1-mod') {
      i = Number(t.getAttribute('data-i'));
      state.a1.modules.splice(i, 1);
      markDirty(); renderView(); return;
    }
    if (action === 'add-a3') {
      var sec = t.getAttribute('data-sec');
      var def = {};
      var conf = A3_SECTIONS.find(function (s) { return s.key === sec; });
      if (conf) conf.cols.forEach(function (c) { def[c[0]] = ''; });
      state.a3[sec] = state.a3[sec] || [];
      state.a3[sec].push(def);
      markDirty(); renderView(); return;
    }
    if (action === 'del-a3') {
      state.a3[t.getAttribute('data-sec')].splice(Number(t.getAttribute('data-i')), 1);
      markDirty(); renderView(); return;
    }
    if (action === 'add-task') {
      mi = moduleIndexById(t.getAttribute('data-mi'));
      mod = state.modules[mi];
      mod.tasks = mod.tasks || [];
      mod.tasks.push({
        id: uid(mod.id + '-t'),
        no: String(mod.tasks.length + 1),
        category: '', item: '', content: '', freq: '', audience: '',
        owner: mod.owner || '',
        months: emptyMonths()
      });
      recomputeB0(); markDirty(); renderView(); return;
    }
    if (action === 'del-task') {
      mi = moduleIndexById(t.getAttribute('data-mi'));
      state.modules[mi].tasks.splice(Number(t.getAttribute('data-ti')), 1);
      recomputeB0(); markDirty(); renderView(); return;
    }
    if (action === 'add-event') {
      mi = moduleIndexById(t.getAttribute('data-mi'));
      mod = state.modules[mi];
      mod.events = mod.events || [];
      var iso = YEAR + '-' + String(calMonth).padStart(2, '0') + '-01';
      var newEv = {
        id: uid(mod.id + '-e'),
        date: iso,
        month: calMonth,
        day: 1,
        title: '新节点',
        status: '●',
        tags: [],
        owner: mod.owner || ''
      };
      if (mod.type === 'catering') newEv.category = 'ops';
      mod.events.push(newEv);
      recomputeB0(); markDirty(); renderView(); return;
    }
    if (action === 'del-event') {
      mi = moduleIndexById(t.getAttribute('data-mi'));
      state.modules[mi].events.splice(Number(t.getAttribute('data-ei')), 1);
      recomputeB0(); markDirty(); renderView(); return;
    }
    if (action === 'add-theme') {
      mi = moduleIndexById(t.getAttribute('data-mi'));
      mod = state.modules[mi];
      mod.themes = mod.themes || [];
      var n = mod.themes.length + 1;
      mod.themes.push({
        id: uid(mod.id + '-m'),
        month: n + '月',
        monthNum: Math.min(n, 12),
        sv: '', cfc: '', odin: '', anpu: '',
        status: ''
      });
      recomputeB0(); markDirty(); renderView(); return;
    }
    if (action === 'del-theme') {
      mi = moduleIndexById(t.getAttribute('data-mi'));
      state.modules[mi].themes.splice(Number(t.getAttribute('data-ti')), 1);
      recomputeB0(); markDirty(); renderView(); return;
    }
    if (action === 'add-extra-row') {
      mi = moduleIndexById(t.getAttribute('data-mi'));
      var ei = Number(t.getAttribute('data-ei'));
      var ex = state.modules[mi].extras[ei];
      var cols = (ex.columns || []).length;
      var row = [];
      for (var c = 0; c < cols; c++) row.push('');
      ex.rows = ex.rows || [];
      ex.rows.push(row);
      markDirty(); renderView(); return;
    }
    if (action === 'del-extra-row') {
      mi = moduleIndexById(t.getAttribute('data-mi'));
      state.modules[mi].extras[Number(t.getAttribute('data-ei'))].rows.splice(Number(t.getAttribute('data-ri')), 1);
      markDirty(); renderView(); return;
    }
    if (action === 'add-holiday') {
      state.holidays.items = state.holidays.items || [];
      state.holidays.items.push({
        date: YEAR + '-' + quarterMonths()[0].padStart(2, '0') + '-01',
        weekday: '',
        name: '新节假日',
        category: '',
        off: '',
        impact: ''
      });
      markDirty(); renderView(); return;
    }
    if (action === 'del-holiday') {
      state.holidays.items.splice(Number(t.getAttribute('data-i')), 1);
      markDirty(); renderView(); return;
    }
  }

  // ─── Toolbar ─────────────────────────────────────────────────
  async function onExport() {
    if (!state) return;
    if (typeof window.exportAdminBattleExcel !== 'function') {
      alert('导出模块未加载');
      return;
    }
    var btn = document.getElementById('btn-export');
    btn.disabled = true;
    try {
      await window.exportAdminBattleExcel(state);
    } catch (e) {
      console.error(e);
      alert('导出失败：' + (e.message || e));
    } finally {
      btn.disabled = false;
    }
  }

  function onReset() {
    if (!state || !confirm('确定恢复为初始种子数据？当前编辑将丢失（将保存恢复前快照）。')) return;
    state = deepClone(window.ADMIN_BATTLE_SEED);
    recomputeB0();
    clearTimeout(saveTimer);
    saveTimer = null;
    setView(currentView);
    doSave('恢复初始数据');
  }

  // ─── Boot ────────────────────────────────────────────────────
  async function boot() {
    el.nav = document.getElementById('sidebar-nav');
    el.root = document.getElementById('view-root');
    el.title = document.getElementById('toolbar-title');
    el.status = document.getElementById('save-status');
    el.sidebar = document.getElementById('sidebar');
    el.overlay = document.getElementById('sidebar-overlay');

    document.getElementById('btn-save').addEventListener('click', function () {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      doSave('手动保存');
    });
    document.getElementById('btn-export').addEventListener('click', onExport);
    document.getElementById('btn-reset').addEventListener('click', onReset);
    document.getElementById('btn-menu').addEventListener('click', function () {
      el.sidebar.classList.toggle('open');
      el.overlay.classList.toggle('show');
    });
    el.overlay.addEventListener('click', function () {
      el.sidebar.classList.remove('open');
      el.overlay.classList.remove('show');
    });
    el.nav.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-nav]');
      if (btn) setView(btn.getAttribute('data-nav'));
    });
    el.root.addEventListener('input', onRootInput);
    el.root.addEventListener('change', onRootInput);
    el.root.addEventListener('click', onRootClick);
    window.addEventListener('hashchange', function () {
      if (state) setView(viewFromHash(), false);
    });

    setSaveStatus('加载中…', 'saving');
    var loaded = null;
    try {
      loaded = await loadServerState();
      if (loaded) setSaveStatus('已从云端加载', 'ok');
    } catch (e) {
      setSaveStatus('加载失败', 'err');
      el.root.innerHTML = '<p>无法读取当前工作区。请检查登录状态与网络后刷新。</p><button class="btn" id="retry-load">重新加载</button>';
      document.getElementById('retry-load').onclick = () => location.reload();
      return;
    }
    state = loaded || deepClone(window.ADMIN_BATTLE_SEED);
    if (loaded) {
      // Older workspaces may contain the previous name inside notes and monthly assignments.
      const serialized = JSON.stringify(loaded);
      if (serialized.includes('范晓龙')) state = JSON.parse(serialized.replaceAll('范晓龙', '兰小梅'));
    }
    if (!loaded) setSaveStatus('已加载年度模板', 'ok');
    window.addEventListener('beforeunload', event => {
      if (dirty || saveInFlight) { event.preventDefault(); event.returnValue = ''; }
    });
    recomputeB0();
    setView(viewFromHash(), false);

  }

  window.AdminBattleApp = {
    getState: function () { return state; },
    setState: function (next) {
      state = next;
      recomputeB0();
      markDirty();
      renderView();
    },
    recomputeB0: recomputeB0
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
