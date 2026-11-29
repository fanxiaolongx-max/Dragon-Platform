(function () {
  'use strict';
  window.createAdminWorkbench = function ({ getState, esc, save, navigate }) {
    const model = window.AdminWorklist;
    const year = () => Number(getState().meta.year);
    let month, moduleId = '', owner = '', lane = 'open', page = 0, visible = [];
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
    function render() {
      const now = new Date();
      month ??= now.getFullYear() < year() ? 1 : now.getFullYear() > year() ? 12 : now.getMonth() + 1;
      const all = model.collect(getState());
      const scoped = all.filter(r => (!month || r.month === month) && (!moduleId || r.mod.id === moduleId) && (!owner || r.owner === owner));
      const filtered = scoped.filter(r => matches(r, lane));
      page = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
      visible = filtered.slice(page * pageSize, (page + 1) * pageSize);
      const months = Array.from({length: 12}, (_, i) => [i + 1, (i + 1) + ' 月']);
      const owners = [...new Set(all.map(r => r.owner).filter(Boolean).concat(owner || []))].sort();
      return '<section class="work"><header class="work-head"><div><small>' + year() + ' 年度运营</small><h2>事项队列</h2></div><button class="btn btn-primary" data-work="new">＋ 新建事项</button></header>' +
        '<div class="work-filters"><label>计划月份<select data-filter="month">' + options([[0,'全年'], ...months],month) + '</select></label>' +
        '<label>业务模块<select data-filter="module">' + options([['','全部模块'], ...getState().modules.map(m => [m.id,m.name])],moduleId) + '</select></label>' +
        '<label>责任人<select data-filter="owner">' + options([['','全部责任人'], ...owners.map(o=>[o,o])],owner) + '</select></label></div>' +
        '<div class="work-lanes">' + lanes.map(([key,label])=>'<button data-work="lane" value="'+key+'" aria-pressed="'+(key===lane)+'">'+label+' <b>'+scoped.filter(r=>matches(r,key)).length+'</b></button>').join('')+'</div>' +
        '<div class="work-queue">' + visible.map((r,i)=>'<article><div><small>'+esc(r.mod.name)+' / '+esc(r.month)+' 月</small><h3>'+esc(r.title)+'</h3><p>'+esc(r.status === '✓' ? model.guidance(r) : r.action || r.instructions || model.guidance(r))+'</p></div><div class="work-owner">'+esc(r.owner || '待分派')+'<small>'+esc(r.due || '日期待定')+'</small></div><span class="work-flag rank-'+r.rank+'">'+esc(r.flag)+'</span><button class="btn btn-sm" data-work="edit" value="'+i+'">跟进</button></article>').join('') +
        (visible.length ? '' : '<p class="work-empty">当前条件下没有事项。</p>') + '</div><footer><span>共 '+filtered.length+' 项</span><button class="btn btn-sm" data-work="prev" '+(!page?'disabled':'')+'>上一页</button><span>'+(page+1)+' / '+Math.max(1,Math.ceil(filtered.length/pageSize))+'</span><button class="btn btn-sm" data-work="next" '+((page+1)*pageSize>=filtered.length?'disabled':'')+'>下一页</button></footer></section>';
    }

    function editor(row) {
      const dialog = document.createElement('dialog');
      dialog.className = 'work-dialog';
      if (!row) dialog.dataset.newOrder = '1';
      dialog.setAttribute('aria-labelledby','work-dialog-title');
      const modules = getState().modules;
      dialog.innerHTML = '<form><h2 id="work-dialog-title">'+(row?'跟进事项':'新建事项')+'</h2>' +
        (row ? '<small>'+esc(row.mod.name)+' / '+row.month+' 月</small><h3>'+esc(row.title)+'</h3><p>'+esc(row.instructions)+'</p>' :
          '<label>业务模块<select name="module">'+options(modules.map(m=>[m.id,m.name]),moduleId)+'</select></label><label>事项名称<input name="title" maxlength="200" required></label>') +
        '<div class="work-pair"><label>责任人<input name="owner" maxlength="200" required value="'+esc(row?.owner || owner)+'"></label><label>截止日期<input type="date" name="due" min="'+year()+'-01-01" max="'+year()+'-12-31" '+(!row || ['event','order'].includes(row.kind)?'required':'')+' value="'+esc(row?.due || '')+'"></label></div>'+
        '<label>执行状态<select name="status">'+options(Object.entries(model.labels),row?.status || '●')+'</select></label>'+
        (row && row.status !== '✓' && !row.action ? '<aside class="work-guide"><b>跟进建议</b><br>'+esc(model.guidance(row))+'</aside>' : '')+
        '<label>下一步行动<textarea name="action" maxlength="2000" placeholder="写明要做什么、需要谁配合">'+esc(row?.action || '')+'</textarea></label>'+
        '<label>交付结果 / 异常原因<textarea name="result" maxlength="2000" placeholder="记录验收结果、凭据位置或阻塞原因">'+esc(row?.result || '')+'</textarea></label>'+
        '<footer>'+(row?'<button type="button" class="linkish" data-source>查看模块</button>':'')+'<button type="button" class="btn" data-close>取消</button><button class="btn btn-primary">保存事项</button></footer></form>';
      document.body.append(dialog);
      const form = dialog.querySelector('form');
      dialog.onclose = () => dialog.remove();
      dialog.querySelector('[data-close]').onclick = () => dialog.close();
      if (row) dialog.querySelector('[data-source]').onclick = () => { dialog.close(); navigate('mod-'+row.mod.id); };
      form.onsubmit = e => {
        e.preventDefault();
        const values = Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]));
        const required = !values.owner ? 'owner' : !row && !values.title ? 'title' : values.status !== '●' && !values.result ? 'result' : '';
        if (required) {
          const input = form.elements[required];
          input.setCustomValidity(required === 'result' ? '请记录交付结果或异常原因。' : '请填写此项。');
          input.reportValidity();
          input.setCustomValidity('');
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
        if (dialog.dataset.newOrder) navigate('work');
      };
      dialog.showModal();
    }
    function click(button) {
      switch (button.dataset.work) {
        case 'new': return editor();
        case 'edit': return editor(visible[Number(button.value)]);
        case 'lane': lane = button.value; page = 0; break;
        case 'prev': page--; break;
        case 'next': page++; break;
      }
      navigate('work');
    }
    function filter(input) {
      if (input.dataset.filter === 'month') month = Number(input.value);
      if (input.dataset.filter === 'module') moduleId = input.value;
      if (input.dataset.filter === 'owner') owner = input.value;
      page = 0;
      navigate('work');
    }
    function openQueue(selectedMonth, selectedModule, selectedLane) {
      month = selectedMonth;
      moduleId = selectedModule;
      owner = '';
      lane = selectedLane;
      page = 0;
      navigate('work');
    }
    return { render, click, filter, edit: editor, openQueue };
  };
})();
