(function () {
  'use strict';
  window.createAdminWorkbench = function ({ getState, esc, save, navigate }) {
    const model = window.AdminWorklist;
    const year = () => Number(getState().meta.year);
    let month, moduleId = '', owner = '', lane = 'open', page = 0, visible = [], query = '', smart = '';
    const smartLabels = { today: '今日到期', overdue: '已逾期', week: '未来 7 天' };
    const options = (entries, selected) => entries.map(([value, label]) =>
      '<option value="' + esc(value) + '"' + (String(value) === String(selected) ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
    const pageSize = 20;
    const lanes = [['open', '待办'], ['risk', '异常'], ['unassigned','待定责'], ['done', '已完成'], ['all', '全部']];
    function matches(row, key) {
      if (key === 'all') return true;
      if (key === 'risk') return row.rank <= 1;
      if (key === 'unassigned') return row.status !== '✓' && model.needsOwner(row);
      return key === 'done' ? row.status === '✓' : row.status !== '✓';
    }
    function matchQuery(row) {
      if (!query) return true;
      return [row.title, row.mod.name, row.owner, row.action, row.result, row.instructions, row.flag]
        .join(' ').toLowerCase().includes(query);
    }
    function matchSmart(row) {
      if (!smart) return true;
      const today = model.localDate();
      const end = new Date(); end.setDate(end.getDate() + 7);
      const weekEnd = [end.getFullYear(), String(end.getMonth()+1).padStart(2,'0'), String(end.getDate()).padStart(2,'0')].join('-');
      if (smart === 'today') return row.status !== '✓' && row.due === today;
      if (smart === 'overdue') return row.status !== '✓' && row.due && row.due < today;
      if (smart === 'week') return row.status !== '✓' && row.due && row.due >= today && row.due <= weekEnd;
      return true;
    }
    function compute() {
      const now = new Date();
      month ??= now.getFullYear() < year() ? 1 : now.getFullYear() > year() ? 12 : now.getMonth() + 1;
      const all = model.collect(getState());
      const scoped = all.filter(r => (!month || r.month === month) && (!moduleId || r.mod.id === moduleId) && (!owner || r.owner === owner) && matchSmart(r));
      const filtered = scoped.filter(r => matches(r, lane) && matchQuery(r));
      page = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
      visible = filtered.slice(page * pageSize, (page + 1) * pageSize);
      return { all, scoped, filtered };
    }
    function resultsMarkup(scoped, filtered) {
      return '<div class="work-lanes">' + lanes.map(([key,label])=>'<button data-work="lane" value="'+key+'" aria-pressed="'+(key===lane)+'">'+label+' <b>'+scoped.filter(r=>matches(r,key)&&matchQuery(r)).length+'</b></button>').join('')+'</div>' +
        '<div class="work-queue">' + visible.map((r,i)=>'<article><div><small>'+esc(r.mod.name)+' / '+esc(r.month)+' 月</small><h3>'+esc(r.title)+'</h3><p>'+esc(r.status === '✓' ? model.guidance(r) : r.action || r.instructions || model.guidance(r))+'</p></div><div class="work-owner">'+esc(r.owner || '待分派')+'<small>'+esc(r.due || '日期待定')+'</small></div><span class="work-flag rank-'+r.rank+'">'+esc(r.flag)+'</span><button class="btn btn-sm" data-work="edit" value="'+i+'">跟进</button></article>').join('') +
        (visible.length ? '' : '<p class="work-empty">当前条件下没有事项。</p>') + '</div><footer><span>共 '+filtered.length+' 项'+(query?' · 搜索「'+esc(query)+'」':'')+'</span><button class="btn btn-sm" data-work="prev" '+(!page?'disabled':'')+'>上一页</button><span>'+(page+1)+' / '+Math.max(1,Math.ceil(filtered.length/pageSize))+'</span><button class="btn btn-sm" data-work="next" '+((page+1)*pageSize>=filtered.length?'disabled':'')+'>下一页</button></footer>';
    }
    function render() {
      const { all, scoped, filtered } = compute();
      const months = Array.from({length: 12}, (_, i) => [i + 1, (i + 1) + ' 月']);
      const owners = [...new Set(all.map(r => r.owner).filter(Boolean).concat(owner || []))].sort();
      return '<section class="work"><header class="work-head"><div><small>' + year() + ' 年度运营</small><h2>事项队列</h2></div><button class="btn btn-primary" data-work="new">＋ 新建事项</button></header>' +
        '<div class="work-filters"><label>计划月份<select data-filter="month">' + options([[0,'全年'], ...months],month) + '</select></label>' +
        '<label>业务模块<select data-filter="module">' + options([['','全部模块'], ...getState().modules.map(m => [m.id,m.name])],moduleId) + '</select></label>' +
        '<label>责任人<select data-filter="owner">' + options([['','全部责任人'], ...owners.map(o=>[o,o])],owner) + '</select></label>' +
        '<label class="work-search">搜索事项<input type="search" data-filter="q" value="'+esc(query)+'" placeholder="标题 / 责任人 / 下一步行动" autocomplete="off"></label></div>' +
        (smart ? '<div class="work-smart"><span>聚焦筛选：<b>'+esc(smartLabels[smart] || smart)+'</b></span><button type="button" class="btn btn-sm" data-work="clear-smart">× 清除</button></div>' : '') +
        '<div class="work-results">' + resultsMarkup(scoped, filtered) + '</div></section>';
    }

    function editor(row) {
      const dialog = document.createElement('dialog');
      dialog.className = 'work-dialog';
      if (!row) dialog.dataset.newOrder = '1';
      dialog.setAttribute('aria-labelledby','work-dialog-title');
      const modules = getState().modules;
      dialog.innerHTML = '<form novalidate><h2 id="work-dialog-title">'+(row?'跟进事项':'新建事项')+'</h2>' +
        (row ? '<small>'+esc(row.mod.name)+' / '+row.month+' 月</small><h3>'+esc(row.title)+'</h3><p>'+esc(row.instructions)+'</p>' :
          '<label>业务模块<select name="module">'+options(modules.map(m=>[m.id,m.name]),moduleId)+'</select></label><label>事项名称<input name="title" maxlength="200" placeholder="例如：1 月供应商对账"></label>') +
        '<div class="work-pair"><label>责任人<input name="owner" maxlength="200" value="'+esc(row?.owner || owner)+'"></label><label>截止日期<input type="date" name="due" min="'+year()+'-01-01" max="'+year()+'-12-31" value="'+esc(row?.due || '')+'"></label></div>'+
        '<label>执行状态<select name="status">'+options(Object.entries(model.labels),row?.status || '●')+'</select></label>'+
        (row && row.status !== '✓' && !row.action ? '<aside class="work-guide"><b>跟进建议</b><br>'+esc(model.guidance(row))+'</aside>' : '')+
        '<label>下一步行动<textarea name="action" maxlength="2000" placeholder="写明要做什么、需要谁配合"></textarea></label>'+
        '<label>交付结果 / 异常原因<textarea name="result" maxlength="2000" placeholder="记录验收结果、凭据位置或阻塞原因"></textarea></label>'+
        '<div class="work-form-error" hidden></div>'+
        '<footer>'+(row?'<button type="button" class="linkish" data-source>查看模块</button>':'')+'<button type="button" class="btn" data-close>取消</button><button class="btn btn-primary">保存事项</button></footer></form>';
      // textarea content must be assigned as text, not interpolated into markup
      const form = dialog.querySelector('form');
      const actionEl = form.querySelector('[name="action"]'), resultEl = form.querySelector('[name="result"]');
      if (actionEl) actionEl.value = row?.action || '';
      if (resultEl) resultEl.value = row?.result || '';
      document.body.append(dialog);
      dialog.onclose = () => dialog.remove();
      dialog.querySelector('[data-close]').onclick = () => dialog.close();
      if (row) dialog.querySelector('[data-source]').onclick = () => { dialog.close(); navigate('mod-'+row.mod.id); };
      form.onsubmit = e => {
        e.preventDefault();
        const errBox = form.querySelector('.work-form-error');
        errBox.hidden = true;
        const values = Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,String(v).trim()]));
        const problems = [];
        if (!values.owner) problems.push('请填写责任人。');
        if (!row && !values.title) problems.push('请填写事项名称。');
        if (values.status !== '●' && !values.result) problems.push('状态不是「待执行」时，请记录交付结果或异常原因。');
        if (!row && !values.due) problems.push('请为新建事项选择截止日期。');
        // Event rows move on the calendar by this date; an empty one would leave month 0.
        else if (row?.kind === 'event' && !values.due) problems.push('排期节点需要日期，否则会从月历中消失。');
        if (values.due && values.due.slice(0, 4) !== String(year())) problems.push('截止日期需在 ' + year() + ' 年内。');
        if (problems.length) {
          errBox.innerHTML = problems.map(p=>'<span>'+esc(p)+'</span>').join('');
          errBox.hidden = false;
          const firstEmpty = ['owner','title','due','result'].find(n => form.elements[n] && !form.elements[n].value);
          if (firstEmpty && form.elements[firstEmpty].focus) form.elements[firstEmpty].focus();
          return;
        }
        if (!row) {
          const mod = modules.find(m=>m.id===values.module);
          const source = { title: values.title, month: Number(values.due.slice(5,7)) };
          (mod.orders ||= []).push(source);
          moduleId = mod.id;
          month = source.month;
          owner = values.owner;
          lane = values.status === '✓' ? 'done' : 'open';
          page = 0;
          row = { mod, source, kind: 'order' };
        }
        model.update(row, values);
        if (row.kind === 'order') row.source.month = Number((values.due || '').slice(5,7)) || row.source.month;
        dialog.close();
        save();
        window.AdminUI && window.AdminUI.toast(row.kind === 'order' ? '事项已创建' : '跟进记录已保存', { type: 'success' });
        if (dialog.dataset.newOrder) navigate('work');
      };
      dialog.showModal();
    }
    function click(button) {
      switch (button.dataset.work) {
        case 'new': return editor();
        case 'edit': return editor(visible[Number(button.value)]);
        case 'lane': lane = button.value; page = 0; break;
        case 'clear-smart': smart = ''; page = 0; break;
        case 'prev': page--; break;
        case 'next': page++; break;
      }
      navigate('work');
    }
    function filter(input) {
      if (input.dataset.filter === 'month') { month = Number(input.value); smart = ''; }
      if (input.dataset.filter === 'module') moduleId = input.value;
      if (input.dataset.filter === 'owner') owner = input.value;
      page = 0;
      navigate('work');
    }
    function refreshQuery(value) {
      query = String(value || '').trim().toLowerCase();
      page = 0;
      const { scoped, filtered } = compute();
      const holder = document.querySelector('.work-results');
      if (holder) holder.innerHTML = resultsMarkup(scoped, filtered);
    }
    function openQueue(selectedMonth, selectedModule, selectedLane, selectedQuery, selectedSmart) {
      month = selectedMonth;
      moduleId = selectedModule;
      owner = '';
      lane = selectedLane;
      query = selectedQuery || '';
      smart = selectedSmart || '';
      page = 0;
      navigate('work');
    }
    return { render, click, filter, refreshQuery, edit: editor, openQueue };
  };
})();
