/* Admin Battle Map — scene-specific shells.
 * Each menu family gets its own navigation shape, accent and information
 * architecture instead of one shared tab strip + one shared wide table.
 */
(function () {
  'use strict';

  var GROUPS = [
    ['员工生活', ['catering', 'health', 'housing', 'sports']],
    ['办公与出行', ['environment', 'ifm', 'fleet', 'visa', 'vip']],
    ['运营与治理', ['finance', 'procurement', 'security', 'risk']],
    ['沟通与外联', ['brand', 'external']]
  ];
  var ARCHIVE = [
    ['cover', '卷首', '编制说明 · 成熟度模型', '00'],
    ['a1', '年度总结', '战略主线 · 十五模块成果', 'A1'],
    ['a2', '月度实绩', '全年自检看板 · 红黄绿', 'A2'],
    ['a3', '专项与案例', '六大专项 · 关键事件', 'A3']
  ];
  var TYPE_LABEL = {
    tasks: '任务清单型',
    calendar: '活动排期型',
    catering: '供餐排期型',
    themes: '站点矩阵型'
  };
  var STATUS_META = {
    '': ['空白', '待更新'],
    '●': ['计划', 'plan'],
    '✓': ['已完成', 'ok'],
    '!': ['需协调', 'warn'],
    '✗': ['未达成', 'bad']
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function short(s, n) {
    var t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n) + '…' : t;
  }
  function groupOf(id) {
    for (var i = 0; i < GROUPS.length; i++) {
      if (GROUPS[i][1].indexOf(id) >= 0) return GROUPS[i][0];
    }
    return '其他服务';
  }
  function isModuleView(v) { return /^(mod|profile|tracking)-/.test(v || ''); }
  function isArchive(v) { return ARCHIVE.some(function (a) { return a[0] === v; }); }
  function moduleStats(mod, ctx) {
    var rows = ctx.collect().filter(function (r) { return r.mod.id === mod.id; });
    var pending = rows.filter(function (r) { return r.status !== '✓'; });
    return {
      total: rows.length,
      pending: pending.length,
      done: rows.length - pending.length,
      risk: rows.filter(function (r) { return r.rank <= 1; }).length,
      rate: rows.length ? Math.round((rows.length - pending.length) / rows.length * 100) : 0
    };
  }
  function sceneClass(view, state) {
    var cls = [];
    if (isModuleView(view)) {
      var id = view.slice(view.indexOf('-') + 1);
      var mod = (state.modules || []).find(function (m) { return m.id === id; });
      var type = mod ? (mod.type || 'tasks') : 'tasks';
      cls.push('scene-mod', 'scene-' + type);
      if (view.indexOf('profile-') === 0) cls.push('scene-profile');
      if (view.indexOf('tracking-') === 0) cls.push('scene-tracking');
    } else if (isArchive(view)) {
      cls.push('scene-archive-page', 'scene-doc-' + view);
    } else {
      cls.push('scene-page', 'scene-page-' + view);
    }
    return cls.join(' ');
  }

  // ─── Shared head ─────────────────────────────────────────────
  function headTop(mod, ctx, view) {
    var st = moduleStats(mod, ctx);
    var isProfile = view.indexOf('profile-') === 0;
    return '<header class="scene-head">' +
      '<div class="scene-crumb"><button type="button" class="linkish" data-goto="catalog">服务目录</button>' +
      '<span aria-hidden="true">›</span><span>' + esc(groupOf(mod.id)) + '</span>' +
      (isProfile ? '<span aria-hidden="true">›</span><span>服务资料</span>' : '') +
      '<button type="button" class="scene-head-btn" data-service-queue="' + esc(mod.id) + '">查看服务待办 →</button></div>' +
      '<div class="scene-headline"><div class="scene-ident">' +
      '<span class="scene-type">' + esc(TYPE_LABEL[mod.type] || '任务清单型') + '</span>' +
      '<h2>' + esc(mod.name) + '</h2>' +
      '<p>' + esc(short(mod.strategy || mod.subtitle || '按年度作战地图推进执行与闭环', 84)) + '</p></div>' +
      '<div class="scene-kpis">' +
      '<div><b>' + st.pending + '</b><span>全年待办</span></div>' +
      '<div><b>' + st.done + '</b><span>已完成</span></div>' +
      '<div class="' + (st.risk ? 'is-risk' : '') + '"><b>' + st.risk + '</b><span>需协调</span></div>' +
      '<div><b>' + esc(mod.owner || '待分派') + '</b><span>责任人</span></div>' +
      '</div></div></header>';
  }

  // ─── Navigation variants ────────────────────────────────────
  function navItem(id, view, inner) {
    return '<button type="button" data-goto="' + esc(id) + '"' +
      (id === view ? ' aria-current="page" class="active"' : ' class=""') + '>' + inner + '</button>';
  }

  function stepsNav(mod, view) {
    var items = [
      ['mod-' + mod.id, '01', '执行清单', '按类别推进 · 状态闭环'],
      ['profile-' + mod.id, '02', '服务资料', '策略 · 指标 · 附表']
    ];
    if (mod.type === 'catering') {
      items.splice(1, 0, ['tracking-' + mod.id, '02', '月度核验', '节点勾选 · 全年汇总']);
      items[2][1] = '03';
    }
    return '<nav class="scene-nav scene-nav-steps" aria-label="场景步骤">' +
      items.map(function (it) {
        return navItem(it[0], view,
          '<i>' + it[1] + '</i><span><strong>' + esc(it[2]) + '</strong><small>' + esc(it[3]) + '</small></span>');
      }).join('') + '</nav>';
  }

  function monthBar(ctx) {
    var y = ctx.year;
    var m = ctx.month;
    var dots = '';
    for (var i = 1; i <= 12; i++) {
      dots += '<button type="button" data-scene-month="' + i + '" class="' + (i === m ? 'active' : '') +
        '" title="' + y + ' 年 ' + i + ' 月" aria-label="' + i + ' 月">' + i + '</button>';
    }
    return '<div class="scene-monthbar">' +
      '<div class="scene-month-ctrl">' +
      '<button type="button" class="btn btn-sm" data-action="cal-prev" aria-label="上月">‹</button>' +
      '<div class="scene-month-label"><b>' + y + '</b><span>' + m + ' 月</span></div>' +
      '<button type="button" class="btn btn-sm" data-action="cal-next" aria-label="下月">›</button>' +
      '<button type="button" class="btn btn-sm" data-action="cal-today">回到本月</button>' +
      '</div><div class="scene-month-dots">' + dots + '</div></div>';
  }

  function pillsNav(mod, view, ctx) {
    var base = [['mod-' + mod.id, '月历视图', '▦'], ['profile-' + mod.id, '服务资料', '▤']];
    if (mod.type === 'catering') base.splice(1, 0, ['tracking-' + mod.id, '月度核验', '☑']);
    return '<div class="scene-nav-pills-wrap">' +
      '<nav class="scene-nav scene-nav-pills" aria-label="视图切换">' +
      base.map(function (it) {
        return navItem(it[0], view, '<span aria-hidden="true">' + it[2] + '</span>' + esc(it[1]));
      }).join('') + '</nav>' +
      '<div class="scene-pills-hint">埃及工作周：周日–周四 · 周五/周六为周末</div></div>' + monthBar(ctx);
  }

  function cardsNav(mod, view, ctx) {
    var st = moduleStats(mod, ctx);
    var events = mod.events || [];
    var friday = events.filter(function (e) { return e.category === 'friday'; }).length;
    var onCalendar = view.indexOf('mod-') === 0;
    var cards = [
      ['mod-' + mod.id, '供餐排期', '🍽', events.length + ' 个节点', '按日历排布节日与周五特色'],
      ['tracking-' + mod.id, '月度核验', '☑', st.done + '/' + st.total + ' 已完成', '逐月勾选 · 自动汇总'],
      ['profile-' + mod.id, '服务资料', '▤', esc(mod.owner || '待分派'), '体系 · 策略 · 责任人']
    ];
    return '<nav class="scene-nav scene-nav-cards" aria-label="供餐场景">' +
      cards.map(function (c) {
        return navItem(c[0], view,
          '<span class="scene-card-ico" aria-hidden="true">' + c[2] + '</span>' +
          '<strong>' + esc(c[1]) + '</strong><b>' + esc(c[3]) + '</b><small>' + esc(c[4]) + '</small>');
      }).join('') + '</nav>' +
      // Category chips filter calendar events and the month bar drives the
      // calendar, so both only belong on the schedule view (the module's own
      // .cal-toolbar is hidden by scenes.css).
      (onCalendar ? '<div class="scene-catering-strip"><span class="scene-strip-title">周五特色</span>' +
      '<span>全年 <b>' + friday + '</b> 次</span>' +
      (mod.categories || []).map(function (c) {
        return '<button type="button" class="scene-cat-chip" data-cat-filter="' + esc(c.key) + '">' +
          '<i style="background:' + esc(c.color || '#eef1f6') + '"></i>' + esc(c.label) + '</button>';
      }).join('') + '</div>' + monthBar(ctx) : '');
  }

  function sitesNav(mod, view) {
    return '<nav class="scene-nav scene-nav-sites" aria-label="站点矩阵">' +
      [['SV', 'SV'], ['CFC', 'CFC'], ['Odin', 'Odin (GNOC)'], ['安朴', '安朴公寓']].map(function (s) {
        return '<button type="button" data-site-filter="' + esc(s[0]) + '" class="scene-site-chip">' +
          '<i></i>' + esc(s[1]) + '</button>';
      }).join('') +
      navItem('profile-' + mod.id, view, '<span class="site-profile-link">服务资料 →</span>') +
      '</nav>';
  }

  function backNav(mod, view) {
    return '<nav class="scene-nav scene-nav-back" aria-label="资料导航">' +
      '<button type="button" class="linkish" data-goto="mod-' + esc(mod.id) + '">← 返回执行视图</button>' +
      '<span class="scene-back-tag">服务资料 · 只读速览与可编辑字段</span></nav>';
  }

  function moduleNav(mod, view, ctx) {
    if (view.indexOf('profile-') === 0) return backNav(mod, view);
    switch (mod.type) {
      case 'calendar': return pillsNav(mod, view, ctx);
      case 'catering': return cardsNav(mod, view, ctx);
      case 'themes': return sitesNav(mod, view);
      default: return stepsNav(mod, view);
    }
  }

  // ─── Side panels ─────────────────────────────────────────────
  function dayPanel(mod, dateIso, ctx) {
    var events = (mod.events || []).filter(function (e) {
      // Same fallback as the calendar renderers for events stored with month/day only.
      var d = e.date ? String(e.date).slice(0, 10)
        : dateIso.slice(0, 4) + '-' + String(e.month).padStart(2, '0') + '-' + String(e.day).padStart(2, '0');
      return d === dateIso;
    });
    var d = dateIso.slice(5);
    var html = '<aside class="scene-side" id="scene-side">' +
      '<div class="scene-side-head"><span>当日节点</span><b>' + esc(d) + '</b></div>';
    if (!events.length) {
      html += '<p class="scene-side-empty">这一天暂无排期。<br>点下面的按钮直接加一个。</p>';
    } else {
      html += '<div class="scene-side-list">' + events.map(function (e) {
        var meta = STATUS_META[e.status] || STATUS_META[''];
        return '<button type="button" class="scene-side-evt" data-action="cal-evt-edit" data-mi="' + esc(mod.id) +
          '" data-eid="' + esc(e.id) + '"><span class="scene-side-mark tone-' + meta[1] + '">' + esc(e.status || '·') + '</span>' +
          '<span><strong>' + esc(e.title) + '</strong><small>' + esc(e.owner || mod.owner || '待分派') + '</small></span></button>';
      }).join('') + '</div>';
    }
    html += '<button type="button" class="btn btn-primary btn-sm scene-side-add" data-action="cal-day-add" data-mi="' +
      esc(mod.id) + '" data-date="' + esc(dateIso) + '">＋ 在 ' + esc(d) + ' 新增节点</button>';
    html += '<div class="scene-side-tip">在左侧月历点任意日期，这里会跟着切换。</div></aside>';
    return html;
  }

  function tasksSide(mod, ctx) {
    var rows = ctx.collect().filter(function (r) { return r.mod.id === mod.id && r.status !== '✓'; })
      .sort(function (a, b) { return a.rank - b.rank; }).slice(0, 6);
    var st = moduleStats(mod, ctx);
    return '<aside class="scene-side" id="scene-side">' +
      '<div class="scene-side-head"><span>优先跟进</span><b>全年</b></div>' +
      '<div class="scene-ring" style="--pct:' + st.rate + '%"><div><b>' + st.rate + '%</b><span>全年完成率</span></div></div>' +
      (rows.length ? '<div class="scene-side-list">' + rows.map(function (r) {
        return '<button type="button" class="scene-side-evt" data-work="edit" data-row-key="' + esc(r.mod.id + '|' + r.kind + '|' + r.month + '|' + (r.title || '')) + '">' +
          '<span class="scene-side-mark tone-' + (r.rank <= 1 ? 'bad' : 'plan') + '">' + esc(r.status) + '</span>' +
          '<span><strong>' + esc(r.title) + '</strong><small>' + esc(r.month) + ' 月 · ' + esc(r.owner || '待分派') + ' · ' + esc(r.flag) + '</small></span></button>';
      }).join('') + '</div>' : '<p class="scene-side-empty">当前没有待办，保持住。</p>') +
      '<button type="button" class="btn btn-sm scene-side-add" data-goto="work">打开事项队列 →</button>' +
      '<div class="scene-side-tip">状态格改为点选菜单，避免误触循环。</div></aside>';
  }

  function profileSide(mod, ctx) {
    var metrics = mod.metrics || [];
    return '<aside class="scene-side" id="scene-side">' +
      '<div class="scene-side-head"><span>服务速览</span><b>' + esc((mod.sheet || '').replace(/^\S+\s*/, '')) + '</b></div>' +
      '<div class="scene-profile-owner"><span>责任人</span><strong>' + esc(mod.owner || '待分派') + '</strong></div>' +
      (metrics.length ? '<div class="scene-profile-metrics">' + metrics.map(function (m) {
        return '<div><b>' + esc(m.value) + '</b><span>' + esc(m.label) + '</span></div>';
      }).join('') + '</div>' : '') +
      '<div class="scene-side-tip">策略与附表在左侧正文中直接编辑，改动会自动保存。</div></aside>';
  }

  function sidePanel(mod, view, ctx) {
    if (view.indexOf('profile-') === 0) return profileSide(mod, ctx);
    if (mod.type === 'calendar' || mod.type === 'catering') {
      var iso = ctx.year + '-' + String(ctx.month).padStart(2, '0') + '-' + String(new Date().getDate()).padStart(2, '0');
      if (ctx.year !== new Date().getFullYear() || ctx.month !== new Date().getMonth() + 1) {
        iso = ctx.year + '-' + String(ctx.month).padStart(2, '0') + '-01';
      }
      return dayPanel(mod, ctx.selectedDate || iso, ctx);
    }
    if (mod.type === 'themes') return tasksSide(mod, ctx);
    return tasksSide(mod, ctx);
  }

  function moduleHeader(mod, view, ctx) {
    return '<div class="scene-shell">' + headTop(mod, ctx, view) + moduleNav(mod, view, ctx) + '</div>';
  }

  // ─── Archive (document reader) ───────────────────────────────
  function archiveHeader(view, ctx) {
    var meta = ARCHIVE.find(function (a) { return a[0] === view; }) || ARCHIVE[0];
    return '<div class="scene-archive">' +
      '<aside class="scene-archive-nav">' +
      '<div class="scene-archive-label">2026 年度档案 · PART A</div>' +
      ARCHIVE.map(function (a) {
        return '<button type="button" data-goto="' + esc(a[0]) + '"' + (a[0] === view ? ' aria-current="page" class="active"' : '') + '>' +
          '<i>' + esc(a[3]) + '</i><span><strong>' + esc(a[1]) + '</strong><small>' + esc(a[2]) + '</small></span></button>';
      }).join('') +
      '<div class="scene-archive-tip"><b>阅读模式</b><br>正文可直接编辑；切到「年度计划」看 2027 执行看板。</div>' +
      '<button type="button" class="btn btn-sm" data-goto="b0">→ 2027 年度计划</button>' +
      '</aside><div class="scene-archive-body">' +
      '<div class="scene-doc-banner"><span>' + esc(meta[3]) + ' · ' + esc(meta[1]) + '</span>' +
      '<small>埃及代表处行政服务部 · ' + esc(ctx.year - 1) + ' 年度复盘</small></div>';
  }

  // ─── Quarter / month navigation for board pages ──────────────
  function quarterNav(view, ctx) {
    var quarter = ctx.quarters || 0;
    if (view === 'holidays') {
      var months = '';
      for (var i = 1; i <= 12; i++) {
        months += '<button type="button" data-holiday-month="' + i + '" class="' +
          ((ctx.holidayMonth || 0) === i ? 'active' : '') + '">' + i + '月</button>';
      }
      return '<nav class="scene-nav scene-nav-months" aria-label="按月份浏览">' +
        '<button type="button" data-holiday-month="0" class="' + (!ctx.holidayMonth ? 'active' : '') + '">全年</button>' +
        months + '</nav>';
    }
    if (view === 'b0') {
      var labels = ['全年', 'Q1', 'Q2', 'Q3', 'Q4'];
      var ranges = ['1–12 月', '1–3 月', '4–6 月', '7–9 月', '10–12 月'];
      return '<nav class="scene-nav scene-nav-quarters" aria-label="按季度查看">' +
        labels.map(function (l, i) {
          return '<button type="button" data-quarter="' + i + '"' + (quarter === i ? ' aria-current="page" class="active"' : '') + '>' +
            '<b>' + l + '</b><small>' + ranges[i] + '</small></button>';
        }).join('') + '</nav>';
    }
    return '<nav class="scene-nav scene-nav-chips" aria-label="按季度查看">' +
      ['全年', '第一季度', '第二季度', '第三季度', '第四季度'].map(function (l, i) {
        return '<button type="button" data-quarter="' + i + '"' + (quarter === i ? ' aria-current="page" class="active"' : '') + '>' + l + '</button>';
      }).join('') + '</nav>';
  }

  // ─── Wrap ────────────────────────────────────────────────────
  function wrap(view, inner, ctx) {
    if (isArchive(view)) {
      return archiveHeader(view, ctx) + inner + '</div></div>';
    }
    if (isModuleView(view)) {
      var id = view.slice(view.indexOf('-') + 1);
      var mod = (ctx.state.modules || []).find(function (m) { return m.id === id; });
      if (!mod) return inner;
      var layout = (mod.type === 'calendar' || mod.type === 'catering') && view.indexOf('mod-') === 0
        ? ' scene-layout-calendar' : ' scene-layout-side';
      return moduleHeader(mod, view, ctx) +
        '<div class="scene-layout' + layout + '"><div class="scene-main">' + inner + '</div>' +
        sidePanel(mod, view, ctx) + '</div>';
    }
    return inner;
  }

  window.AdminScenes = {
    wrap: wrap,
    sceneClass: sceneClass,
    moduleHeader: moduleHeader,
    archiveHeader: archiveHeader,
    quarterNav: quarterNav,
    dayPanel: dayPanel,
    groupOf: groupOf,
    isModuleView: isModuleView,
    isArchive: isArchive,
    esc: esc
  };
})();
