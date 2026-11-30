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
  var selectedDate = null;
  var activeCat = '';
  var activeSite = '';
  var holidayMonth = 0;
  var offline = false;
  var quarters = { a2: 0, b0: 0, holidays: 0 };
  var saveTimer = null;
  var saveInFlight = false;
  var dirty = false;
  var currentUser = '';
  // Server copy the local edits are based on; used for three-way merge on 409.
  var baseSnapshot = null;
  var undoStack = [];
  var redoStack = [];
  var lastStable = null;
  var historyTimer = null;
  var HISTORY_LIMIT = 30;
  var OWNER_LIST_ID = 'abm-owners';
  var workbench = window.createAdminWorkbench({
    getState: () => state, esc: esc, navigate: setView,
    whoami: () => currentUser, ownerListId: OWNER_LIST_ID,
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

  function syncYear() {
    YEAR = Number(state && state.meta && state.meta.year) || 2027;
  }

  // ─── Undo / redo ─────────────────────────────────────────────
  // Snapshots are taken after a short idle so a burst of typing is one step.
  function resetHistory() {
    undoStack = [];
    redoStack = [];
    lastStable = state ? JSON.stringify(state) : null;
    if (historyTimer) { clearTimeout(historyTimer); historyTimer = null; }
  }

  function commitHistory() {
    if (historyTimer) { clearTimeout(historyTimer); historyTimer = null; }
    if (!state) return;
    var now = JSON.stringify(state);
    if (now === lastStable) return;
    if (lastStable) {
      undoStack.push(lastStable);
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    }
    redoStack = [];
    lastStable = now;
  }

  function scheduleHistory() {
    if (historyTimer) clearTimeout(historyTimer);
    historyTimer = setTimeout(commitHistory, 450);
  }

  function stepHistory(direction) {
    commitHistory();
    var from = direction < 0 ? undoStack : redoStack;
    var to = direction < 0 ? redoStack : undoStack;
    if (!from.length) {
      toast(direction < 0 ? '没有可撤销的操作' : '没有可重做的操作');
      return;
    }
    to.push(lastStable);
    lastStable = from.pop();
    state = JSON.parse(lastStable);
    syncYear();
    recomputeB0();
    scheduleSave();
    renderView({ keepScroll: true });
    toast(direction < 0 ? '已撤销上一步（⇧⌘Z 重做）' : '已重做', 'success');
  }

  // ─── Owners ──────────────────────────────────────────────────
  function normalizeOwner(v) {
    return String(v || '').replace(/[\s\u3000]+/g, ' ').trim();
  }

  function refreshOwnerList() {
    if (!state) return;
    var set = new Set();
    var add = function (v) { v = normalizeOwner(v); if (v && v.indexOf('待定') < 0) set.add(v); };
    state.modules.forEach(function (m) { add(m.owner); });
    window.AdminWorklist.collect(state).forEach(function (r) { add(r.owner); });
    ((state.b0 && state.b0.rows) || []).forEach(function (r) { add(r.owner); });
    var list = document.getElementById(OWNER_LIST_ID);
    if (!list) {
      list = document.createElement('datalist');
      list.id = OWNER_LIST_ID;
      document.body.appendChild(list);
    }
    list.innerHTML = Array.from(set).sort(function (a, b) { return a.localeCompare(b, 'zh'); })
      .map(function (o) { return '<option value="' + esc(o) + '"></option>'; }).join('');
  }

  // ─── Scene context & everyday helpers ────────────────────────
  function sceneCtx() {
    return {
      state: state,
      esc: esc,
      year: YEAR,
      month: calMonth,
      view: currentView,
      quarters: quarters[currentView] || 0,
      holidayMonth: holidayMonth,
      selectedDate: selectedDate,
      collect: function () { return window.AdminWorklist.collect(state); }
    };
  }

  function rememberRecent(id) {
    if (!/^(mod|profile|tracking)-/.test(id)) return;
    var moduleId = id.slice(id.indexOf('-') + 1);
    try {
      var list = JSON.parse(localStorage.getItem('abm-recent') || '[]').filter(function (x) { return x !== moduleId; });
      list.unshift(moduleId);
      localStorage.setItem('abm-recent', JSON.stringify(list.slice(0, 8)));
    } catch (e) { /* storage unavailable */ }
  }

  function removeWithUndo(list, index, label) {
    if (!list || index < 0 || index >= list.length) return;
    var removed = list.splice(index, 1)[0];
    recomputeB0();
    markDirty();
    renderView();
    window.AdminUI.toast('已删除「' + label + '」', {
      type: 'success', actionLabel: '撤销', duration: 7000,
      onAction: function () {
        list.splice(Math.min(index, list.length), 0, removed);
        recomputeB0(); markDirty(); renderView();
        window.AdminUI.toast('已恢复「' + label + '」', { type: 'success' });
      }
    });
  }

  function toast(text, type) {
    window.AdminUI.toast(text, { type: type || 'info' });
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

  var SNAPSHOT_REASONS = { '恢复初始数据': 1, '复制为下一年计划': 1, '合并冲突后保存': 1 };

  async function writeServerState(reason) {
    var sent = JSON.stringify(state);
    var res = await fetch('/api/custom-tools/' + encodeURIComponent(SLUG) + '/state', {
      method: 'PUT',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: '{"data":' + sent + ',"reason":' + JSON.stringify(reason || '自动保存') +
        ',"expectedUpdatedAt":' + JSON.stringify(revision) +
        ',"createSnapshot":' + (SNAPSHOT_REASONS[reason] ? 'true' : 'false') + '}'
    });
    var body = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      var err = new Error(res.status === 409 ? '别人刚刚也保存过，正在合并…' : '保存失败，请重试');
      err.conflict = res.status === 409;
      throw err;
    }
    revision = body.updatedAt || null;
    baseSnapshot = sent;
    return body;
  }

  // ─── Conflict merge ──────────────────────────────────────────
  var resolving = false;

  function previewValue(v) {
    if (v === undefined || v === null || v === '') return '（空）';
    var text = typeof v === 'string' ? v : JSON.stringify(v);
    return text.length > 90 ? text.slice(0, 90) + '…' : text;
  }

  function chooseConflicts(conflicts) {
    return new Promise(function (resolve) {
      var shown = conflicts.slice(0, 40);
      var m = window.AdminUI.modal({
        kicker: '同时编辑', title: '有 ' + conflicts.length + ' 处和别人的修改冲突', wide: true,
        body: '<p class="ui-confirm-msg">其他修改已自动合并。下面这些位置你和对方都改了，请选择保留哪一份：</p>' +
          '<div class="merge-list">' + shown.map(function (c, i) {
            return '<div class="merge-item"><div class="merge-path">' + esc(c.path.filter(Boolean).join(' › ') || '整个工作区') + '</div>' +
              '<label class="merge-opt"><input type="radio" name="mc' + i + '" value="local" checked><span><b>我的</b>' + esc(previewValue(c.local)) + '</span></label>' +
              '<label class="merge-opt"><input type="radio" name="mc' + i + '" value="remote"><span><b>对方的</b>' + esc(previewValue(c.remote)) + '</span></label></div>';
          }).join('') + '</div>' +
          (conflicts.length > shown.length ? '<p class="ui-note">另有 ' + (conflicts.length - shown.length) + ' 处默认保留你的版本。</p>' : ''),
        footer: '<button type="button" class="btn" data-pick="remote">全部用对方的</button>' +
          '<button type="button" class="btn" data-pick="local">全部用我的</button>' +
          '<button type="button" class="btn btn-primary" data-pick="chosen">按所选合并</button>',
        onCancel: function () { resolve(shown.map(function () { return 'local'; })); }
      });
      m.box.querySelectorAll('[data-pick]').forEach(function (b) {
        b.onclick = function () {
          var mode = b.getAttribute('data-pick');
          resolve(shown.map(function (_c, i) {
            if (mode !== 'chosen') return mode;
            var r = m.box.querySelector('input[name="mc' + i + '"]:checked');
            return r ? r.value : 'local';
          }));
          m.close();
        };
      });
    });
  }

  async function resolveConflict() {
    if (resolving) return;
    resolving = true;
    try {
      setSaveStatus('检测到他人修改，正在合并…', 'saving');
      var remote = await loadServerState();
      if (!remote) throw new Error('无法读取最新数据');
      var base = baseSnapshot ? JSON.parse(baseSnapshot) : {};
      var result = window.AdminPlanning.merge3(base, JSON.parse(JSON.stringify(state)), remote);
      if (result.conflicts.length) {
        var picks = await chooseConflicts(result.conflicts);
        picks.forEach(function (p, i) { if (p === 'remote') result.conflicts[i].useRemote(); });
      }
      state = result.merged;
      baseSnapshot = JSON.stringify(remote);
      syncYear();
      recomputeB0();
      commitHistory();
      renderView({ keepScroll: true });
      toast(result.conflicts.length ? '已合并，冲突处按你的选择处理' : '已自动合并他人的修改', 'success');
      dirty = true;
      await doSave('合并冲突后保存');
    } catch (e) {
      dirty = true;
      setSaveStatus('合并失败：' + (e.message || '请刷新后重试'), 'err');
    } finally {
      resolving = false;
    }
  }

  function scheduleSave() {
    dirty = true;
    if (offline) { setSaveStatus('预览模式 · 更改仅在本页有效', 'warn'); return; }
    setSaveStatus('有未保存更改…', 'saving');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      doSave('自动保存');
    }, SAVE_DEBOUNCE_MS);
  }

  async function doSave(reason) {
    if (!state || saveInFlight) return;
    if (offline) { setSaveStatus('预览模式 · 更改仅在本页有效', 'warn'); return; }
    // While a merge is pending, saving the unmerged copy would overwrite the other edits.
    if (resolving && reason !== '合并冲突后保存') { dirty = true; return; }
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
      setSaveStatus(e.message || '保存失败，请重试', e.conflict ? 'saving' : 'err');
      if (e.conflict) setTimeout(resolveConflict, 0);
    } finally {
      saveInFlight = false;
      document.getElementById('btn-reset').disabled = false;
    }
  }

  function markDirty() {
    scheduleHistory();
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
    var prev = currentView;
    currentView = id || 'home';
    var prevModule = /^(mod|profile|tracking)-/.test(prev) ? prev.slice(prev.indexOf('-') + 1) : '';
    var nextModule = /^(mod|profile|tracking)-/.test(currentView) ? currentView.slice(currentView.indexOf('-') + 1) : '';
    if (prevModule !== nextModule) { selectedDate = null; activeCat = ''; activeSite = ''; }
    rememberRecent(currentView);
    if (pushHash !== false) {
      var hash = '#' + currentView;
      if (location.hash !== hash) {
        try { history.pushState(null, '', hash); } catch (e) { /* ignore */ }
      }
    }
    renderNav();
    var item = operations.routes().find(([id]) => id === currentView);
    el.title.textContent = item ? item[1] : '行政作战地图';
    renderView({ enter: prev !== currentView });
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
    return window.AdminScenes.quarterNav(currentView, sceneCtx());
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
        '<div class="' + cls + '" data-action="cal-day-select" data-mi="' + esc(mod.id) +
        '" data-date="' + iso + '" title="点击查看当日节点，点 + 新增">';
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
        var tip = esc(ev.title) + '（单击改状态 · 拖到其他日期可改期 · 悬停可编辑/删除）';
        html +=
          '<button type="button" class="' + ecls + '" draggable="true" data-action="cal-evt-cycle" data-mi="' +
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
        '<div class="' + cls + '" data-action="cal-day-select" data-mi="' + esc(mod.id) +
        '" data-date="' + iso + '" title="点击查看当日节点，点 + 新增">';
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
        var tip = esc(ev.title) + ' · ' + esc(cateringCatLabel(mod, cat)) + '（单击改状态 · 拖动改期）';
        html +=
          '<button type="button" class="' + ecls + '" draggable="true" data-cat="' + esc(cat) + '" style="--evt-bg:' + esc(cateringCatColor(mod, cat)) +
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
    html += '<h3>' + esc(prog.title || (YEAR + ' 进展跟踪表')) + '</h3>';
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
          '<div class="prog-item" style="border-left-color:' + esc(cateringCatColor(mod, it.category)) + '">' +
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
        '<div class="prog-sum-card" style="border-top-color:' + esc(cateringCatColor(mod, pair[0])) + '">' +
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

  async function openCalEventEditor(modId, eventId) {
    var mi = moduleIndexById(modId);
    if (mi < 0) return;
    var mod = state.modules[mi];
    var ei = findEventIndex(mod, eventId);
    if (ei < 0) return;
    var ev = mod.events[ei];

    var fields = [
      { name: 'title', label: '节点标题', value: ev.title || '', required: true, maxlength: 200, placeholder: '例如：★1 月行政月报' },
      { name: 'date', label: '日期', type: 'date', value: (ev.date || '').slice(0, 10), required: true },
      { name: 'status', label: '执行状态', type: 'select', value: ev.status || '', options: [
        ['', '空白 · 待更新 / 节假日'], ['●', '● 计划'], ['✓', '✓ 已完成'], ['!', '! 需协调'], ['✗', '✗ 未达成']
      ] },
      { name: 'owner', label: '责任人', value: ev.owner || mod.owner || '' },
      { name: 'star', label: '标记', type: 'checkbox', value: !!(ev.tags && ev.tags.indexOf('star') >= 0), checkLabel: '设为 ★ 重点交付节点' }
    ];
    if (mod.type === 'catering' && mod.categories && mod.categories.length) {
      fields.splice(3, 0, {
        name: 'category', label: '供餐分类', type: 'select', value: ev.category || 'ops',
        options: mod.categories.map(function (c) { return [c.key, c.label]; })
      });
    }
    var v = await window.AdminUI.form({
      kicker: '编辑排期节点', title: mod.name + ' · ' + (ev.date || '').slice(5),
      fields: fields, submitText: '保存节点',
      note: '删除节点请点击日历上该节点右侧的 ×，删除后可在提示条里撤销。'
    });
    if (!v) return;
    var d = String(v.date || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      ev.date = d;
      ev.month = Number(d.slice(5, 7));
      ev.day = Number(d.slice(8, 10));
      calMonth = ev.month;
      selectedDate = d;
    }
    ev.title = v.title;
    ev.status = v.status;
    ev.owner = v.owner;
    if (v.category !== undefined) ev.category = v.category;
    var tags = (ev.tags || []).filter(function (x) { return x !== 'star'; });
    if (v.star || v.title.indexOf('★') >= 0) tags.push('star');
    ev.tags = tags;
    recomputeB0(); markDirty(); renderView();
    toast('节点已更新', 'success');
  }

  function addCalendarEventAt(modId, isoDate, values) {
    var mi = moduleIndexById(modId);
    if (mi < 0) return;
    var mod = state.modules[mi];
    mod.events = mod.events || [];
    var d = String(isoDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    var v = values || {};
    var month = Number(d.slice(5, 7));
    var day = Number(d.slice(8, 10));
    var text = String(v.title || '').trim() || '新节点';
    if (v.star && text.indexOf('★') < 0) text = '★' + text;
    var starred = !!v.star || text.indexOf('★') >= 0;
    var pushed = {
      id: uid(mod.id + '-e'),
      date: d,
      month: month,
      day: day,
      title: text,
      status: v.status || '●',
      tags: starred ? ['star'] : [],
      owner: v.owner || mod.owner || ''
    };
    if (mod.type === 'catering') {
      pushed.category = v.category || (dateObjIsFriday(d) ? 'friday' : 'ops');
      if (pushed.category === 'friday' && text.indexOf('周五') < 0) {
        pushed.title = text.replace(/^★?/, '★周五:');
      }
    }
    mod.events.push(pushed);
    calMonth = month;
    selectedDate = d;
    recomputeB0();
    markDirty();
    renderView();
    toast('已新增节点：' + text, 'success');
  }

  function renderThemesModule(mod, mi) {
    var path = 'modules.' + mi;
    var html = '';
    html += legendHtml();
    html += '<div class="table-wrap"><table class="data"><thead><tr>';
    html += '<th>月份</th><th data-site-col="SV">SV</th><th data-site-col="CFC">CFC</th><th data-site-col="Odin">Odin</th><th data-site-col="安朴">安朴</th><th>状态</th><th></th></tr></thead><tbody>';
    (mod.themes || []).forEach(function (th, ti) {
      var tp = path + '.themes.' + ti;
      html += '<tr>';
      html += '<td><input class="field-inline" data-path="' + tp + '.month" value="' + esc(th.month) + '" /></td>';
      [['sv','SV'], ['cfc','CFC'], ['odin','Odin'], ['anpu','安朴']].forEach(function (pair) {
        html += '<td data-site-col="' + pair[1] + '"><textarea class="field-textarea" data-path="' + tp + '.' + pair[0] + '" rows="2">' + esc(th[pair[0]]) + '</textarea></td>';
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
      var dates = parseHolidayDates(it.date, YEAR);
      if (holidayMonth) {
        if (!dates.some(function (d) { return Number(d.slice(5, 7)) === holidayMonth; })) return;
      } else if (quarters.holidays && !dates.some(function (date) {
        return quarterMonths().indexOf(String(Number(date.slice(5, 7)))) >= 0;
      })) return;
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
  function renderView(opts) {
    opts = opts || {};
    var scroller = el.root.parentElement;
    var keepTop = scroller ? scroller.scrollTop : 0;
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
        html =
          (profile ? renderModuleHeader(mod,path) + renderCateringSystem(mod) + renderExtras(mod,path) :
           currentView.startsWith('tracking-') ? renderCateringProgress(mod,index) : renderModule(id));
      }
    }
    else html = '<p>未知视图</p>';
    // The entrance animation only plays on navigation; edits re-render in place
    // without replaying it or moving the scroll position.
    el.root.className = 'content ' + window.AdminScenes.sceneClass(currentView, state) + (opts.enter ? ' view-enter' : '');
    el.root.innerHTML = window.AdminScenes.wrap(currentView, html, sceneCtx());
    restoreSceneFilters();
    refreshOwnerList();
    el.root.querySelectorAll('input[data-path$=".owner"]').forEach(function (input) {
      input.setAttribute('list', OWNER_LIST_ID);
      input.setAttribute('autocomplete', 'off');
    });
    if (scroller && !opts.enter) scroller.scrollTop = keepTop;
  }

  function flashEvent(eventId) {
    if (!eventId) return;
    var node = el.root.querySelector('.cal-evt[data-eid="' + (window.CSS && CSS.escape ? CSS.escape(eventId) : eventId) + '"]');
    if (node) node.classList.add('just-changed');
  }

  // ─── Calendar drag & drop ────────────────────────────────────
  var dragInfo = null;

  function clearDropTargets() {
    el.root.querySelectorAll('.drop-target').forEach(function (c) { c.classList.remove('drop-target'); });
  }

  function onDragStart(e) {
    var evt = e.target.closest && e.target.closest('.cal-evt[data-eid]');
    if (!evt) return;
    dragInfo = { mi: evt.getAttribute('data-mi'), eid: evt.getAttribute('data-eid') };
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', dragInfo.eid); } catch (err) { /* some browsers restrict */ }
    requestAnimationFrame(function () { evt.classList.add('dragging'); el.root.classList.add('is-dragging'); });
  }

  function onDragOver(e) {
    if (!dragInfo) return;
    var cell = e.target.closest && e.target.closest('.cal-cell[data-date]');
    if (!cell) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!cell.classList.contains('drop-target')) { clearDropTargets(); cell.classList.add('drop-target'); }
  }

  function onDragEnd() {
    dragInfo = null;
    clearDropTargets();
    el.root.classList.remove('is-dragging');
    el.root.querySelectorAll('.cal-evt.dragging').forEach(function (n) { n.classList.remove('dragging'); });
  }

  function onDrop(e) {
    if (!dragInfo) return;
    var cell = e.target.closest && e.target.closest('.cal-cell[data-date]');
    var info = dragInfo;
    onDragEnd();
    if (!cell) return;
    e.preventDefault();
    var mi = moduleIndexById(info.mi);
    if (mi < 0) return;
    var mod = state.modules[mi];
    var i = findEventIndex(mod, info.eid);
    if (i < 0) return;
    var ev = mod.events[i];
    var d = cell.getAttribute('data-date');
    if ((ev.date || '').slice(0, 10) === d) return;
    var from = (ev.date || '').slice(5, 10);
    ev.date = d;
    ev.month = Number(d.slice(5, 7));
    ev.day = Number(d.slice(8, 10));
    selectedDate = d;
    recomputeB0();
    markDirty();
    renderView();
    flashEvent(ev.id);
    window.AdminUI.toast('「' + (ev.title || '节点') + '」' + (from ? from + ' → ' : '移到 ') + d.slice(5), {
      type: 'success', actionLabel: '撤销', onAction: function () { stepHistory(-1); }
    });
  }

  function restoreSceneFilters() {
    if (activeCat) {
      document.querySelectorAll('.cal-evt[data-cat]').forEach(function (el) {
        el.hidden = el.getAttribute('data-cat') !== activeCat;
      });
      document.querySelectorAll('[data-cat-filter]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-cat-filter') === activeCat);
      });
    }
    if (activeSite) {
      document.querySelectorAll('[data-site-col]').forEach(function (el) {
        el.hidden = el.getAttribute('data-site-col') !== activeSite;
      });
      document.querySelectorAll('[data-site-filter]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-site-filter') === activeSite);
      });
    }
    if (selectedDate) {
      document.querySelectorAll('.cal-cell[data-date]').forEach(function (c) {
        c.classList.toggle('selected-day', c.getAttribute('data-date') === selectedDate);
      });
    }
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
  function filterCatalog(q) {
    var needle = String(q || '').trim().toLowerCase();
    var shown = 0;
    document.querySelectorAll('.service-card[data-search-text]').forEach(function (card) {
      var hit = !needle || (card.getAttribute('data-search-text') || '').indexOf(needle) >= 0;
      card.hidden = !hit;
      if (hit) shown++;
    });
    document.querySelectorAll('.service-section').forEach(function (sec) {
      var any = Array.prototype.some.call(sec.querySelectorAll('.service-card'), function (c) { return !c.hidden; });
      sec.hidden = !any;
    });
    var empty = document.getElementById('catalog-empty');
    if (empty) empty.hidden = shown > 0;
  }

  function onRootInput(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.hasAttribute('data-catalog-search')) return filterCatalog(t.value);
    if (t.getAttribute('data-filter') === 'q') {
      workbench.refreshQuery(t.value);
      return;
    }
    if (e.type === 'change' && t.hasAttribute('data-period')) return operations.setPeriod(t.value);
    if (e.type === 'change' && t.dataset.filter) return workbench.filter(t);
    var path = t.getAttribute('data-path');
    if (!path) return;

    var value = t.value;
    if (e.type === 'change' && /\.owner$/.test(path)) {
      value = normalizeOwner(value);
      if (t.value !== value) t.value = value;
    }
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

  function statusMenuItems() {
    return [
      { value: '', label: '空白 / 待更新', mark: '—', hint: '清除状态标记' },
      { value: '●', label: '计划', mark: '●', tone: 'plan', hint: '已排期，尚未执行' },
      { value: '✓', label: '已完成', mark: '✓', tone: 'ok', hint: '交付完成' },
      { value: '!', label: '需协调', mark: '!', tone: 'warn', hint: '部分完成 / 存在阻塞' },
      { value: '✗', label: '未达成', mark: '✗', tone: 'bad', hint: '未完成，需补救' }
    ];
  }

  function onRootClick(e) {
    var quarterButton = e.target.closest('[data-quarter]');
    if (quarterButton) {
      quarters[currentView] = Number(quarterButton.dataset.quarter);
      renderView();
      return;
    }
    var holidayBtn = e.target.closest('[data-holiday-month]');
    if (holidayBtn) {
      holidayMonth = Number(holidayBtn.getAttribute('data-holiday-month'));
      quarters.holidays = 0;
      renderView();
      return;
    }
    var monthButton = e.target.closest('[data-scene-month]');
    if (monthButton) {
      calMonth = Number(monthButton.dataset.sceneMonth);
      selectedDate = null;
      renderView();
      return;
    }
    var quick = e.target.closest('[data-quick]');
    if (quick) return handleQuick(quick.getAttribute('data-quick'));
    var catBtn = e.target.closest('[data-cat-filter]');
    if (catBtn) return toggleCatFilter(catBtn);
    var siteBtn = e.target.closest('[data-site-filter]');
    if (siteBtn) return toggleSiteFilter(siteBtn);
    var rowBtn = e.target.closest('[data-row-key]');
    if (rowBtn) return openRowByKey(rowBtn.getAttribute('data-row-key'));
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
      window.AdminUI.menu(t, [
        { value: '☐', label: '待办', mark: '☐' },
        { value: '☑', label: '已完成', mark: '☑', tone: 'ok' },
        { value: '☒', label: '未完成', mark: '☒', tone: 'bad' }
      ], { title: '设置核验结果' }).then(function (picked) {
        if (!picked) return;
        setByPath(state, progressPath, picked.value);
        markDirty();
        renderView();
      });
      return;
    }

    var statusPath = t.getAttribute('data-status-path');
    if (statusPath) {
      window.AdminUI.menu(t, statusMenuItems(), { title: '设置执行状态' }).then(function (picked) {
        if (!picked) return;
        setByPath(state, statusPath, picked.value);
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
      });
      return;
    }

    var action = t.getAttribute('data-action');
    if (!action) return;

    if (action === 'cal-evt-del' || action === 'cal-evt-edit' || action === 'cal-day-add' || action === 'cal-day-select') {
      e.stopPropagation();
    }
    if ((action === 'cal-day-add' || action === 'cal-day-select') && e.target.closest('.cal-evt')) return;

    handleAction(action, t);
  }

  function handleQuick(key) {
    if (key === 'new') return workbench.edit(null);
    if (key === 'export') return onExport();
    if (key === 'work' || key === 'catalog' || key === 'b0' || key === 'holidays' || key === 'home') return setView(key);
    if (key === 'today' || key === 'overdue' || key === 'week' || key === 'risk') {
      // "risk" is a lane, not a due-date focus; passing it as smart would show a raw "risk" chip.
      workbench.openQueue(0, '', key === 'risk' ? 'risk' : 'open', '', key === 'risk' ? '' : key);
      return;
    }
  }

  function toggleCatFilter(btn) {
    var key = btn.getAttribute('data-cat-filter');
    activeCat = activeCat === key ? '' : key;
    document.querySelectorAll('[data-cat-filter]').forEach(function (b) {
      b.classList.toggle('active', !!activeCat && b.getAttribute('data-cat-filter') === activeCat);
    });
    document.querySelectorAll('.cal-evt[data-cat]').forEach(function (el) {
      el.hidden = !!activeCat && el.getAttribute('data-cat') !== activeCat;
    });
    if (activeCat) toast('已按分类筛选，再点一次取消');
  }

  function toggleSiteFilter(btn) {
    var key = btn.getAttribute('data-site-filter');
    var active = !btn.classList.contains('active');
    activeSite = active ? key : '';
    document.querySelectorAll('[data-site-filter]').forEach(function (b) { b.classList.remove('active'); });
    if (active) btn.classList.add('active');
    document.querySelectorAll('[data-site-col]').forEach(function (el) {
      el.hidden = active && el.getAttribute('data-site-col') !== key;
    });
  }

  function openRowByKey(key) {
    if (!workbench.editByKey(key)) toast('该事项已变更，请到事项队列中查找', 'warn');
  }

  function selectCalendarDay(modId, isoDate) {
    var mi = moduleIndexById(modId);
    if (mi < 0) return;
    var mod = state.modules[mi];
    selectedDate = isoDate;
    var side = document.getElementById('scene-side');
    if (side) {
      var tmp = document.createElement('div');
      tmp.innerHTML = window.AdminScenes.dayPanel(mod, isoDate, sceneCtx());
      var fresh = tmp.firstElementChild;
      if (fresh) side.replaceWith(fresh);
    }
    document.querySelectorAll('.cal-cell[data-date]').forEach(function (c) {
      c.classList.toggle('selected-day', c.getAttribute('data-date') === isoDate);
    });
  }

  async function promptNewEvent(t) {
    var modId = t.getAttribute('data-mi');
    var date = t.getAttribute('data-date');
    var mi = moduleIndexById(modId);
    if (mi < 0) return;
    var mod = state.modules[mi];
    var fields = [
      { name: 'title', label: '节点标题', required: true, value: '', maxlength: 200, placeholder: '例如：春节团餐 / 月度内控简报' },
      { name: 'date', label: '日期', type: 'date', required: true, value: date },
      { name: 'status', label: '执行状态', type: 'select', value: '●', options: [
        ['●', '● 计划'], ['✓', '✓ 已完成'], ['!', '! 需协调'], ['✗', '✗ 未达成'], ['', '空白 · 节假日']
      ] },
      { name: 'owner', label: '责任人', value: mod.owner || '' },
      { name: 'star', label: '标记', type: 'checkbox', value: true, checkLabel: '设为 ★ 重点交付节点' }
    ];
    if (mod.type === 'catering' && mod.categories && mod.categories.length) {
      fields.splice(3, 0, {
        name: 'category', label: '供餐分类', type: 'select',
        value: dateObjIsFriday(date) ? 'friday' : 'ops',
        options: mod.categories.map(function (c) { return [c.key, c.label]; })
      });
    }
    var v = await window.AdminUI.form({
      kicker: '新增排期节点', title: mod.name + ' · ' + String(date).slice(5),
      fields: fields, submitText: '添加节点',
      note: '添加后会自动汇总到年度计划看板；可在日历上单击节点快速改状态。'
    });
    if (!v) return;
    addCalendarEventAt(modId, v.date || date, v);
  }

  function handleAction(action, t) {
    var mi, mod, i;
    if (action === 'cal-prev') {
      calMonth = calMonth <= 1 ? 12 : calMonth - 1;
      selectedDate = null;
      renderView();
      return;
    }
    if (action === 'cal-next') {
      calMonth = calMonth >= 12 ? 1 : calMonth + 1;
      selectedDate = null;
      renderView();
      return;
    }
    if (action === 'cal-today') {
      var now = new Date();
      calMonth = now.getFullYear() === YEAR ? now.getMonth() + 1 : (now.getFullYear() < YEAR ? 1 : 12);
      selectedDate = now.getFullYear() === YEAR ? window.AdminWorklist.localDate(now) : null;
      renderView();
      toast('已回到 ' + calMonth + ' 月');
      return;
    }
    if (action === 'cal-day-select') {
      selectCalendarDay(t.getAttribute('data-mi'), t.getAttribute('data-date'));
      return;
    }
    if (action === 'cal-day-add') {
      promptNewEvent(t);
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
      flashEvent(mod.events[i].id);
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
      removeWithUndo(mod.events, i, mod.events[i].title || '节点');
      return;
    }
    if (action === 'add-a1-mod') {
      state.a1.modules = state.a1.modules || [];
      state.a1.modules.push({ name: '新模块', achievements: '', highlight: '' });
      markDirty(); renderView(); return;
    }
    if (action === 'del-a1-mod') {
      i = Number(t.getAttribute('data-i'));
      removeWithUndo(state.a1.modules, i, (state.a1.modules[i] && state.a1.modules[i].name) || '模块行');
      return;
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
      var a3list = state.a3[t.getAttribute('data-sec')];
      i = Number(t.getAttribute('data-i'));
      var a3row = a3list[i] || {};
      removeWithUndo(a3list, i, a3row.name || a3row.item || a3row.category || a3row.event || '记录');
      return;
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
      i = Number(t.getAttribute('data-ti'));
      var taskList = state.modules[mi].tasks;
      removeWithUndo(taskList, i, (taskList[i] && taskList[i].item) || '任务');
      return;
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
      i = Number(t.getAttribute('data-ei'));
      var evList = state.modules[mi].events;
      removeWithUndo(evList, i, (evList[i] && evList[i].title) || '节点');
      return;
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
      i = Number(t.getAttribute('data-ti'));
      var themeList = state.modules[mi].themes;
      removeWithUndo(themeList, i, (themeList[i] && themeList[i].month) || '月份主题');
      return;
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
      var extraRows = state.modules[mi].extras[Number(t.getAttribute('data-ei'))].rows;
      i = Number(t.getAttribute('data-ri'));
      removeWithUndo(extraRows, i, '附表第 ' + (i + 1) + ' 行');
      return;
    }
    if (action === 'add-holiday') {
      state.holidays.items = state.holidays.items || [];
      state.holidays.items.push({
        date: YEAR + '-' + String(holidayMonth || Number(quarterMonths()[0])).padStart(2, '0') + '-01',
        weekday: '',
        name: '新节假日',
        category: '',
        off: '',
        impact: ''
      });
      markDirty(); renderView(); return;
    }
    if (action === 'del-holiday') {
      i = Number(t.getAttribute('data-i'));
      removeWithUndo(state.holidays.items, i, (state.holidays.items[i] && state.holidays.items[i].name) || '节假日');
      return;
    }
  }

  // ─── Toolbar & global commands ───────────────────────────────
  async function onExport() {
    if (!state) return;
    if (typeof window.exportAdminBattleExcel !== 'function') {
      toast('导出模块未加载，请刷新页面后重试', 'error');
      return;
    }
    var btn = document.getElementById('btn-export');
    btn.disabled = true;
    toast('正在生成 Excel…');
    try {
      await window.exportAdminBattleExcel(state);
      toast('Excel 已开始下载', 'success');
    } catch (e) {
      console.error(e);
      toast('导出失败：' + (e.message || e), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function onReset() {
    if (!state) return;
    var ok = await window.AdminUI.confirm({
      kicker: '危险操作', title: '恢复为年度模板？',
      message: '当前工作区的全部编辑会被初始种子数据覆盖，且不能通过「撤销」找回。',
      items: ['模块任务、日历节点、跟进记录', '年度总结与专项案例的修改', '节假日与责任人调整'],
      note: '系统会在恢复前自动保存一份快照，可从历史版本找回。',
      confirmText: '确认恢复', danger: true
    });
    if (!ok) return;
    state = deepClone(window.ADMIN_BATTLE_SEED);
    syncYear();
    resetHistory();
    recomputeB0();
    clearTimeout(saveTimer);
    saveTimer = null;
    // If an autosave started while the confirm dialog was open, doSave() below
    // is skipped; marking dirty makes the in-flight save re-queue the reset.
    dirty = true;
    setView(currentView);
    doSave('恢复初始数据');
    toast('已恢复年度模板', 'success');
  }

  // ─── Reports, reminders, next-year plan ──────────────────────
  function openReport(kind) {
    if (!state) return;
    var P = window.AdminPlanning;
    var mode = kind || 'week';
    var ref = P.defaultRef(YEAR);
    var m = window.AdminUI.modal({
      kicker: '汇报文本', title: '周报 / 月报 / 今日提醒', wide: true,
      body: '<div class="report-controls"><div class="seg" role="tablist">' +
        [['week', '周报'], ['month', '月报'], ['remind', '今日提醒']].map(function (o) {
          return '<button type="button" role="tab" data-mode="' + o[0] + '">' + o[1] + '</button>';
        }).join('') + '</div>' +
        '<label class="report-ref">基准日期<input type="date" value="' + esc(ref) + '"></label></div>' +
        '<div class="report-counts"></div>' +
        '<textarea class="report-text" readonly spellcheck="false"></textarea>' +
        '<p class="ui-note">按「截止日期」和「跟进历史」统计；可直接复制到微信、邮件。周从周日开始（埃及工作周）。</p>',
      footer: '<button type="button" class="btn" data-ui="close">关闭</button>' +
        '<button type="button" class="btn btn-primary" data-ui="copy">复制文本</button>'
    });
    var area = m.box.querySelector('.report-text');
    var dateInput = m.box.querySelector('.report-ref input');
    var counts = m.box.querySelector('.report-counts');
    function draw() {
      m.box.querySelectorAll('[data-mode]').forEach(function (b) {
        b.setAttribute('aria-selected', String(b.getAttribute('data-mode') === mode));
      });
      var day = /^\d{4}-\d{2}-\d{2}$/.test(dateInput.value) ? dateInput.value : ref;
      var chips;
      if (mode === 'remind') {
        var r = P.buildReminder(state, day);
        area.value = r.text;
        chips = [['今日到期', r.dueToday], ['已逾期', r.overdue]];
      } else {
        var rep = P.buildReport(state, { kind: mode, ref: day, org: (state.cover && state.cover.dept) || '行政服务部' });
        area.value = rep.text;
        chips = [['完成', rep.counts.done], ['逾期', rep.counts.overdue], ['需协调', rep.counts.risk], [mode === 'month' ? '下月计划' : '下周计划', rep.counts.upcoming]];
      }
      counts.innerHTML = chips.map(function (c) { return '<span><b>' + c[1] + '</b>' + esc(c[0]) + '</span>'; }).join('');
    }
    m.box.querySelectorAll('[data-mode]').forEach(function (b) {
      b.onclick = function () { mode = b.getAttribute('data-mode'); draw(); };
    });
    dateInput.addEventListener('change', draw);
    m.box.querySelector('[data-ui="close"]').onclick = function () { m.close(); };
    m.box.querySelector('[data-ui="copy"]').onclick = function () {
      window.AdminUI.copy(area.value).then(function () { toast('已复制，可直接粘贴发送', 'success'); },
        function () { area.select(); toast('浏览器不允许自动复制，已选中文本，请按 ⌘C', 'warn'); });
    };
    draw();
  }

  function remindOnce() {
    if (!state || offline) return;
    var today = window.AdminWorklist.localDate();
    var key = 'abm-remind-' + SLUG + '-' + today;
    try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch (e) { /* storage unavailable */ }
    var r = window.AdminPlanning.buildReminder(state, today);
    if (!r.dueToday && !r.overdue) return;
    window.AdminUI.toast('今日到期 ' + r.dueToday + ' 项 · 已逾期 ' + r.overdue + ' 项', {
      type: r.overdue ? 'warn' : 'info', icon: '◷', duration: 12000, actionLabel: '去处理',
      onAction: function () { workbench.openQueue(0, '', 'open', '', r.overdue ? 'overdue' : 'today'); }
    });
  }

  async function onRollover() {
    if (!state) return;
    var next = YEAR + 1;
    var v = await window.AdminUI.form({
      kicker: '年度切换', title: '复制为 ' + next + ' 年计划',
      submitText: '生成 ' + next + ' 年计划',
      fields: [{ name: 'archive', label: '存档', type: 'checkbox', value: true, checkLabel: '先下载 ' + YEAR + ' 年完整 Excel 存档' }],
      note: '保留全部服务、任务、排期节点和责任人；状态重置为「计划」，日期顺延一年，跟进记录与临时事项清空。' +
        '伊斯兰节日每年日期不同，生成后请到「节假日安排」核对。保存前会自动留一份云端快照，也可用 ⌘Z 撤销。'
    });
    if (!v) return;
    if (v.archive) await onExport();
    commitHistory();
    var result = window.AdminPlanning.rollOverYear(state);
    state = result.state;
    syncYear();
    recomputeB0();
    calMonth = 1;
    selectedDate = null;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    scheduleHistory();
    dirty = true;
    renderView({ keepScroll: true });
    doSave('复制为下一年计划');
    window.AdminUI.toast('已生成 ' + result.to + ' 年计划：' + result.summary.tasks + ' 项任务、' + result.summary.events +
      ' 个节点；请核对节假日', { type: 'success', duration: 9000, actionLabel: '去核对', onAction: function () { setView('holidays'); } });
  }

  function openPushSettings() {
    window.AdminReminderPush.open({ authHeaders: authHeaders, offline: offline });
  }

  function openMoreMenu(anchor) {
    window.AdminUI.menu(anchor, [
      { value: 'week', label: '生成周报', mark: '✎', hint: '本周完成 / 逾期 / 下周计划' },
      { value: 'month', label: '生成月报', mark: '▤', hint: '按月汇总，可复制' },
      { value: 'remind', label: '今日提醒文本', mark: '◷', hint: '今日到期与逾期清单' },
      { value: 'undo', label: '撤销', mark: '↶', hint: '⌘Z' },
      { value: 'redo', label: '重做', mark: '↷', hint: '⇧⌘Z' },
      { value: 'push', label: '到期提醒推送 · Beta', mark: '✉', tone: 'warn', hint: '内网 WeLink 工号 / 外网微信' },
      { value: 'rollover', label: '复制为下一年计划', mark: '⟳', tone: 'plan', hint: '年度切换' }
    ], { title: '更多操作' }).then(function (picked) {
      if (!picked) return;
      if (picked.value === 'undo') stepHistory(-1);
      else if (picked.value === 'redo') stepHistory(1);
      else if (picked.value === 'rollover') onRollover();
      else if (picked.value === 'push') openPushSettings();
      else openReport(picked.value);
    });
  }

  function paletteItems() {
    var items = [];
    var pages = [
      ['home', '运营首页', '今日聚焦 · 月度概览', '⌂'],
      ['work', '事项队列', '按月份 / 模块 / 责任人跟进', '☷'],
      ['catalog', '服务目录', '15 项行政服务', '▦'],
      ['b0', '年度计划', YEAR + ' 自检看板', '▤'],
      ['holidays', '节假日安排', '埃及节假日与影响', '▥'],
      ['cover', '年度档案 · 卷首', '编制说明与成熟度', '▧'],
      ['a1', 'A1 年度总结', '战略主线与成果', 'A1'],
      ['a2', 'A2 月度实绩', '全年自检看板', 'A2'],
      ['a3', 'A3 专项与案例', '六大专项与关键事件', 'A3']
    ];
    pages.forEach(function (p) {
      items.push({ id: p[0], label: p[1], hint: p[2], group: '页面', icon: p[3], keywords: p[1] + ' ' + p[2] });
    });
    [
      ['new', '＋ 新建事项', '把临时任务加入年度计划', '＋'],
      ['today', '◷ 今日 / 临期待办', '打开事项队列并聚焦临期', '◷'],
      ['save', '⤓ 立即保存', '同步到当前工作区', '⤓'],
      ['export', '⇩ 下载 Excel', '导出完整年度工作簿', '⇩'],
      ['week', '✎ 生成周报', '复制到微信 / 邮件', '✎'],
      ['month', '▤ 生成月报', '按月汇总完成与逾期', '▤'],
      ['remind', '◷ 今日提醒文本', '今日到期与逾期清单', '◷'],
      ['undo', '↶ 撤销上一步', '⌘Z', '↶'],
      ['rollover', '⟳ 复制为下一年计划', '年度切换，保留结构', '⟳'],
      ['push', '✉ 到期提醒推送（Beta）', '内网 WeLink 工号 / 外网微信', '✉']
    ].forEach(function (p) {
      items.push({ id: 'cmd:' + p[0], label: p[1], hint: p[2], group: '快捷操作', icon: p[3], keywords: p[1] + ' ' + p[2] });
    });
    state.modules.forEach(function (m) {
      items.push({ id: 'mod-' + m.id, label: m.name, hint: (window.AdminScenes.groupOf(m.id)) + ' · ' + (m.owner || '待分派'),
        group: '服务模块', icon: '▦', keywords: m.name + ' ' + (m.owner || '') });
    });
    // Every row is searchable; the palette itself caps what it draws.
    window.AdminWorklist.collect(state).forEach(function (r) {
      if (!r.title) return;
      items.push({ id: 'row:' + r.key, label: r.title,
        hint: r.mod.name + ' · ' + r.month + ' 月 · ' + (r.owner || '待分派') + ' · ' + r.flag,
        group: '事项', icon: r.status || '●', keywords: r.title + ' ' + r.mod.name + ' ' + (r.owner || '') });
    });
    return items;
  }

  async function openPalette() {
    if (!state) { toast('数据尚未加载完成，请稍候', 'warn'); return; }
    var picked = await window.AdminUI.palette({
      kicker: '全局搜索', title: '找服务、找事项、执行命令',
      placeholder: '搜索服务 / 事项 / 页面，或输入命令…', items: paletteItems()
    });
    if (!picked) return;
    var id = picked.id;
    if (id.indexOf('cmd:') === 0) {
      var cmd = id.slice(4);
      if (cmd === 'new') workbench.edit(null);
      else if (cmd === 'today') workbench.openQueue(0, '', 'open', '', 'today');
      else if (cmd === 'save') { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } doSave('手动保存'); }
      else if (cmd === 'export') onExport();
      else if (cmd === 'week' || cmd === 'month' || cmd === 'remind') openReport(cmd);
      else if (cmd === 'undo') stepHistory(-1);
      else if (cmd === 'rollover') onRollover();
      else if (cmd === 'push') openPushSettings();
      return;
    }
    if (id.indexOf('row:') === 0) return openRowByKey(id.slice(4));
    setView(id);
  }

  function isTypingTarget(target) {
    if (!target) return false;
    var tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  function onGlobalKey(e) {
    var mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (!window.AdminUI.hasOpenLayers() && !document.querySelector('dialog[open]')) openPalette();
      return;
    }
    if (mod && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      doSave('手动保存');
      return;
    }
    // The follow-up editor is a native <dialog>; single-key shortcuts must not
    // fire behind it (e.g. "N" on a focused button would stack a second editor).
    if (window.AdminUI.hasOpenLayers() || !state || document.querySelector('dialog[open]')) return;
    if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z') && !isTypingTarget(e.target)) {
      // Inside a text field the browser's own text undo stays in charge.
      e.preventDefault();
      stepHistory(e.shiftKey ? 1 : -1);
      return;
    }
    if (mod && !e.altKey && (e.key === 'y' || e.key === 'Y') && !isTypingTarget(e.target)) {
      e.preventDefault();
      stepHistory(1);
      return;
    }
    if (e.altKey || mod) return;
    if (isTypingTarget(e.target)) return;
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); workbench.edit(null); return; }
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); openReport('week'); return; }
    if (e.key === '?' || e.key === '/') {
      e.preventDefault();
      toast('快捷键：⌘K 搜索 · N 新建 · ⌘S 保存 · ⌘Z 撤销 · ⇧⌘Z 重做 · R 周报 · ← → 切月');
      return;
    }
    var calendarScene = /^mod-/.test(currentView) &&
      /scene-calendar|scene-catering/.test(el.root.className);
    if (calendarScene && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      calMonth = e.key === 'ArrowLeft' ? (calMonth <= 1 ? 12 : calMonth - 1) : (calMonth >= 12 ? 1 : calMonth + 1);
      selectedDate = null;
      renderView();
    }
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
    document.getElementById('btn-search').addEventListener('click', openPalette);
    document.getElementById('btn-today').addEventListener('click', function () {
      workbench.openQueue(0, '', 'open', '', 'today');
    });
    document.getElementById('btn-report').addEventListener('click', function () { openReport('week'); });
    document.getElementById('btn-more').addEventListener('click', function (e) { openMoreMenu(e.currentTarget); });
    el.root.addEventListener('dragstart', onDragStart);
    el.root.addEventListener('dragover', onDragOver);
    el.root.addEventListener('drop', onDrop);
    el.root.addEventListener('dragend', onDragEnd);
    fetch('/api/auth/me', { headers: authHeaders() }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (me) { if (me) currentUser = me.displayName || me.name || me.username || ''; })
      .catch(function () { /* anonymous preview */ });
    document.addEventListener('keydown', onGlobalKey);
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
      console.warn('无法读取云端状态，提供本地预览入口', e);
      setSaveStatus('未连接工作区', 'warn');
      el.root.className = 'content';
      el.root.innerHTML = '<div class="preview-gate"><div class="preview-gate-card">' +
        '<div class="ui-kicker">离线预览</div><h2>未连接到工作区</h2>' +
        '<p>当前页面读不到云端数据。可以先用年度模板完整查看改造后的界面与交互；预览期间的所有改动只在本页生效，<b>不会写入云端</b>。</p>' +
        '<div class="preview-gate-actions"><button class="btn btn-primary" id="preview-start">以年度模板预览</button>' +
        '<button class="btn" id="retry-load">重新加载</button></div></div></div>';
      document.getElementById('retry-load').onclick = function () { location.reload(); };
      document.getElementById('preview-start').onclick = function () {
        offline = true;
        state = deepClone(window.ADMIN_BATTLE_SEED);
        syncYear();
        resetHistory();
        recomputeB0();
        setSaveStatus('预览模式 · 不会保存', 'warn');
        setView(viewFromHash(), false);
        toast('已进入预览模式，改动不会写入云端', 'warn');
      };
      return;
    }
    state = loaded || deepClone(window.ADMIN_BATTLE_SEED);
    if (loaded) {
      // Older workspaces may contain the previous name inside notes and monthly assignments.
      const serialized = JSON.stringify(loaded);
      if (serialized.includes('范晓龙')) state = JSON.parse(serialized.replaceAll('范晓龙', '兰小梅'));
    }
    if (!loaded) setSaveStatus('已加载年度模板', 'ok');
    // No native "leave site?" dialog: changes auto-save, and we make a final
    // best-effort save when the tab is hidden or closed instead.
    window.addEventListener('pagehide', function () {
      if (dirty || saveTimer) {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        doSave('离开页面前自动保存');
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden' && (dirty || saveTimer)) {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        doSave('切换标签前自动保存');
      }
    });
    baseSnapshot = loaded ? JSON.stringify(loaded) : null;
    syncYear();
    recomputeB0();
    resetHistory();
    setView(viewFromHash(), false);
    setTimeout(remindOnce, 900);
  }

  window.AdminBattleApp = {
    getState: function () { return state; },
    setState: function (next) {
      state = next;
      syncYear();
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
