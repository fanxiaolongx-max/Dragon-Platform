/* Navigation, service catalogue and monthly operations overview. */
window.createOperations = function ({ state, esc, queue, edit, navigate }) {
  const groups = [
    ['员工生活', ['catering', 'health', 'housing', 'sports']],
    ['办公与出行', ['environment', 'ifm', 'fleet', 'visa', 'vip']],
    ['运营与治理', ['finance', 'procurement', 'security', 'risk']],
    ['沟通与外联', ['brand', 'external']]
  ];
  const archive = [['cover','年度档案'],['a1','工作总结'],['a2','月度实绩'],['a3','专项与案例']];
  const primary = [
    ['home','运营首页','工作空间','⌂'], ['work','事项队列','工作空间','☷'],
    ['catalog','服务目录','服务管理','▦'], ['b0','年度计划','服务管理','▤'],
    ['holidays','节假日安排','服务管理','▥'], ['cover','复盘与档案','知识与复盘','▧']
  ];
  let period, priorities = [];

  function serviceGroups() {
    const modules = state().modules;
    const categories = groups.map(([name, ids]) => [name, modules.filter(m => ids.includes(m.id))]);
    const other = modules.filter(m => !groups.some(([,ids]) => ids.includes(m.id)));
    if (other.length) categories.push(['其他服务', other]);
    return categories.filter(([,items]) => items.length);
  }
  function routes() {
    return [...primary, ...archive.slice(1), ...state().modules.flatMap(m => [
      ['mod-'+m.id, m.name], ['profile-'+m.id, m.name + ' · 服务资料'],
      ...(m.type === 'catering' ? [['tracking-'+m.id, m.name + ' · 月度核验']] : [])
    ])];
  }
  function parent(id) {
    if (archive.some(([key]) => key === id)) return 'cover';
    if (/^(mod|profile|tracking)-/.test(id)) return 'catalog';
    return id;
  }
  function tabs(items, active) {
    return '<nav class="context-tabs" aria-label="页面菜单">' + items.map(([id,label]) =>
      '<button type="button" data-goto="'+esc(id)+'" '+(id===active?'aria-current="page"':'')+'>'+esc(label)+'</button>').join('')+'</nav>';
  }
  function recentServices() {
    try {
      const ids = JSON.parse(localStorage.getItem('abm-recent') || '[]');
      return ids.map(id => state().modules.find(m => m.id === id)).filter(Boolean).slice(0, 4);
    } catch (e) { return []; }
  }
  function isoDate(d) {
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  }

  function catalog() {
    const rows = window.AdminWorklist.collect(state());
    const mods = state().modules;
    const pending = rows.filter(r => r.status !== '✓');
    const risky = pending.filter(r => r.rank <= 1);
    const unassigned = pending.filter(window.AdminWorklist.needsOwner);
    return '<header class="desk-title"><div><small>服务管理 · 15 个作战模块</small><h2>服务目录</h2></div>' +
      '<button class="btn btn-primary" data-goto="work">打开事项队列 →</button></header>' +
      '<div class="catalog-toolbar"><label class="catalog-search"><span aria-hidden="true">⌕</span>' +
      '<input type="search" id="catalog-search" data-catalog-search placeholder="搜索服务名称、责任人…" autocomplete="off"></label>' +
      '<div class="catalog-stats"><span><b>'+mods.length+'</b> 项服务</span><span><b>'+pending.length+'</b> 项待办</span>' +
      '<span class="is-risk"><b>'+risky.length+'</b> 需协调</span><span><b>'+unassigned.length+'</b> 待定责</span></div></div>' +
      '<div id="catalog-groups">' + serviceGroups().map(([name,mods])=>
        '<section class="service-section" data-group-name="'+esc(name)+'"><h3>'+esc(name)+'<small>'+mods.length+' 项</small></h3><div class="service-grid">'+mods.map(m => {
          const list = rows.filter(r=>r.mod===m);
          const open = list.filter(r=>r.status!=='✓');
          const risk = open.filter(r=>r.rank<=1).length;
          return '<button class="service-card" data-goto="mod-'+esc(m.id)+'" data-search-text="'+esc((m.name+' '+(m.owner||'')+' '+name).toLowerCase())+'">' +
            '<strong>'+esc(m.name)+'</strong><span>'+esc(m.owner || '待分派')+'</span>' +
            '<small>全年待办 '+open.length+' 项'+(risk?' · <em>需协调 '+risk+'</em>':'')+'<span aria-hidden="true"> →</span></small></button>';
        }).join('')+'</div></section>').join('') + '</div>' +
      '<p class="catalog-empty" id="catalog-empty" hidden>没有匹配的服务，换个关键词试试。</p>';
  }

  function home() {
    const data = state(), year = Number(data.meta.year), now = new Date();
    period ??= year > now.getFullYear() ? 1 : year < now.getFullYear() ? 12 : now.getMonth()+1;
    const all = window.AdminWorklist.collect(data);
    const rows = all.filter(r=>r.month===period);
    const pending = rows.filter(r=>r.status!=='✓');
    priorities = pending.slice(0,5);
    const today = isoDate(now);
    const weekEnd = isoDate(new Date(now.getTime() + 7*86400000));
    const overdue = all.filter(r=>r.status!=='✓' && r.due && r.due < today);
    const dueToday = all.filter(r=>r.status!=='✓' && r.due === today);
    const thisWeek = all.filter(r=>r.status!=='✓' && r.due && r.due >= today && r.due <= weekEnd);
    const stats = [['open','待办事项',pending.length],['risk','需优先协调',pending.filter(r=>r.rank<=1).length],['unassigned','待明确责任人',pending.filter(window.AdminWorklist.needsOwner).length],['done','已完成交付',rows.length-pending.length]];
    const volumes = serviceGroups().map(([name,mods])=>[name,pending.filter(r=>mods.includes(r.mod)).length]);
    const max = Math.max(1,...volumes.map(([,count])=>count));
    const recent = recentServices();

    return '<header class="desk-title"><div><small>埃及代表处 · 行政服务</small><h2>运营首页</h2></div><button class="btn btn-primary" data-work="new">＋ 新建事项</button></header>'+
      '<section class="today-strip"><div class="today-date"><b>'+now.getDate()+'</b><span>'+(now.getMonth()+1)+' 月 · '+['周日','周一','周二','周三','周四','周五','周六'][now.getDay()]+'</span></div>' +
      '<button type="button" data-quick="today"><b>'+dueToday.length+'</b><span>今日到期</span></button>' +
      '<button type="button" data-quick="overdue" class="'+(overdue.length?'has-risk':'')+'"><b>'+overdue.length+'</b><span>已逾期</span></button>' +
      '<button type="button" data-quick="week"><b>'+thisWeek.length+'</b><span>未来 7 天</span></button>' +
      '<button type="button" data-quick="risk"><b>'+all.filter(r=>r.status!=='✓'&&r.rank<=1).length+'</b><span>全年需协调</span></button>' +
      '<div class="today-actions"><button class="btn btn-sm" data-quick="work">事项队列</button><button class="btn btn-sm" data-quick="catalog">服务目录</button><button class="btn btn-sm" data-quick="b0">年度计划</button><button class="btn btn-sm" data-quick="holidays">节假日</button></div></section>' +
      (recent.length ? '<section class="recent-strip"><span>最近打开</span>' + recent.map(m =>
        '<button type="button" class="recent-chip" data-goto="mod-'+esc(m.id)+'">'+esc(m.name)+' ↗</button>').join('') + '</section>' : '') +
      '<section class="period-panel"><header><h3>月度工作概览</h3><select aria-label="概览月份" data-period>'+Array.from({length:12},(_,i)=>'<option value="'+(i+1)+'" '+(period===i+1?'selected':'')+'>'+year+' 年 '+(i+1)+' 月</option>').join('')+'</select></header><div class="desk-metrics">'+stats.map(([key,label,count])=>'<button data-lane="'+key+'"><span>'+label+'</span><b>'+count+'</b><small>查看事项 →</small></button>').join('')+'</div></section>'+
      '<div class="desk-columns"><section class="desk-panel"><header><h3>优先跟进</h3><button class="linkish" data-lane="open">全部待办 →</button></header>'+priorities.map((r,i)=>'<button class="priority-item" data-priority="'+i+'"><time>'+esc(r.due?.slice(5) || '待排期')+'</time><span><strong>'+esc(r.title)+'</strong><small>'+esc(r.mod.name)+' · '+esc(r.owner || '待分派')+'</small></span><em class="flag-'+(r.rank<=1?'risk':r.rank===2?'today':'')+'">'+esc(r.flag)+'</em></button>').join('')+(priorities.length?'':'<p>该月没有待办事项。</p>')+'</section>'+
      '<section class="desk-panel"><header><h3>服务待办分布</h3><button class="linkish" data-quick="catalog">全部服务 →</button></header>'+volumes.map(([name,n])=>'<div class="volume"><span>'+esc(name)+'</span><b>'+n+' 项</b><meter min="0" max="'+max+'" value="'+n+'">'+n+'</meter></div>').join('')+'<button class="linkish" data-goto="catalog">浏览服务目录 →</button></section></div>' +
      '<p class="home-hint">快捷键：<kbd>Ctrl/⌘ K</kbd> 全局搜索 · <kbd>N</kbd> 新建事项 · <kbd>Ctrl/⌘ S</kbd> 立即保存 · <kbd>← →</kbd> 切换月份</p>';
  }

  function moduleMenu(mod, id) {
    return '<header class="desk-title"><div><button class="linkish" data-goto="catalog">服务目录</button><h2>'+esc(mod.name)+'</h2></div><button class="btn" data-service-queue="'+esc(mod.id)+'">查看服务待办 →</button></header>'+
      tabs([['mod-'+mod.id, ['calendar','catering'].includes(mod.type)?'活动排期':mod.type==='themes'?'站点计划':'任务计划'],...(mod.type==='catering' ? [['tracking-'+mod.id,'月度核验']] : []),['profile-'+mod.id,'责任人及服务资料']],id);
  }
  function click(t) {
    if (t.hasAttribute('data-lane')) queue(period,'',t.dataset.lane);
    else if (t.hasAttribute('data-service-queue')) queue(0,t.dataset.serviceQueue,'open');
    else if (t.hasAttribute('data-priority')) edit(priorities[Number(t.dataset.priority)]);
  }
  return { primary, routes, parent, home, catalog, moduleMenu, click,
    archiveMenu: id => tabs(archive,id),
    setPeriod(value) { period = Number(value); navigate('home'); } };
};
