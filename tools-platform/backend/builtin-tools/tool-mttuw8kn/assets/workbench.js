(function () {
  'use strict';
  window.createAdminWorkbench = function ({ getState, esc, save, navigate, whoami, ownerListId }) {
    const model = window.AdminWorklist;
    const year = () => Number(getState().meta.year);
    let month, moduleId = '', owner = '', lane = 'open', page = 0, visible = [], query = '', smart = '', sort = 'rank';
    const selected = new Set();
    const smartLabels = { today: '今日到期', overdue: '已逾期', week: '未来 7 天' };
    const sortLabels = [['rank', '按优先级'], ['due', '按截止日期'], ['module', '按业务模块'], ['owner', '按责任人'], ['recent', '最近跟进']];
    const options = (entries, chosen) => entries.map(([value, label]) =>
      '<option value="' + esc(value) + '"' + (String(value) === String(chosen) ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
    const pageSize = 20;
    const lanes = [['open', '待办'], ['risk', '异常'], ['unassigned', '待定责'], ['done', '已完成'], ['all', '全部']];
    const me = () => (typeof whoami === 'function' ? whoami() : '') || '';
    const listAttr = ownerListId ? ' list="' + esc(ownerListId) + '"' : '';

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
    function isoOffset(days) {
      const d = new Date(); d.setDate(d.getDate() + days);
      return model.localDate(d);
    }
    function matchSmart(row, today, weekEnd) {
      if (!smart) return true;
      if (smart === 'today') return row.status !== '✓' && row.due === today;
      if (smart === 'overdue') return row.status !== '✓' && row.due && row.due < today;
      if (smart === 'week') return row.status !== '✓' && row.due && row.due >= today && row.due <= weekEnd;
      return true;
    }
    const lastAt = row => (row.log.length ? row.log[row.log.length - 1].at : '');
    const sorters = {
      rank: null,
      due: (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.rank - b.rank,
      module: (a, b) => a.mod.name.localeCompare(b.mod.name, 'zh') || a.month - b.month || a.rank - b.rank,
      owner: (a, b) => (a.owner || '~').localeCompare(b.owner || '~', 'zh') || (a.due || '9999').localeCompare(b.due || '9999'),
      recent: (a, b) => lastAt(b).localeCompare(lastAt(a)) || a.rank - b.rank
    };
    function compute() {
      const now = new Date();
      month ??= now.getFullYear() < year() ? 1 : now.getFullYear() > year() ? 12 : now.getMonth() + 1;
      const today = model.localDate(), weekEnd = isoOffset(7);
      const all = model.collect(getState());
      const scoped = all.filter(r => (!month || r.month === month) && (!moduleId || r.mod.id === moduleId) && (!owner || r.owner === owner) && matchSmart(r, today, weekEnd));
      const filtered = scoped.filter(r => matches(r, lane) && matchQuery(r));
      if (sorters[sort]) filtered.sort(sorters[sort]);
      page = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
      visible = filtered.slice(page * pageSize, (page + 1) * pageSize);
      // Selection survives paging but never points at rows that no longer exist.
      const keys = new Set(all.map(r => r.key));
      [...selected].forEach(k => { if (!keys.has(k)) selected.delete(k); });
      return { all, scoped, filtered };
    }
    function shortTime(iso) {
      const d = new Date(iso);
      if (isNaN(d)) return '';
      return (d.getMonth() + 1) + '-' + String(d.getDate()).padStart(2, '0') + ' ' +
        String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }
    function logSummary(entry) {
      const parts = [];
      if (entry.status !== undefined) parts.push('状态 → ' + (model.labels[entry.status] || entry.status || '空白'));
      if (entry.owner !== undefined) parts.push('责任人 → ' + (entry.owner || '待定'));
      if (entry.due !== undefined) parts.push('日期 → ' + (entry.due || '待定'));
      if (entry.action !== undefined) parts.push('行动：' + entry.action);
      if (entry.result !== undefined) parts.push('结果：' + entry.result);
      if (entry.links) parts.push('凭据 ' + entry.links + ' 条');
      if (entry.note) parts.push(entry.note);
      return parts.join(' · ') || '更新记录';
    }
    function linkChips(links) {
      if (!links || !links.length) return '';
      return '<div class="work-links">' + links.map((url, i) => {
        let label = '凭据 ' + (i + 1);
        try { label = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { /* keep default */ }
        return '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">↗ ' + esc(label) + '</a>';
      }).join('') + '</div>';
    }
    function batchBar() {
      if (!selected.size) return '';
      return '<div class="work-batch" role="toolbar" aria-label="批量操作"><span>已选 <b>' + selected.size + '</b> 项</span>' +
        '<button type="button" class="btn btn-sm btn-primary" data-work="batch-done">✓ 标记完成</button>' +
        '<button type="button" class="btn btn-sm" data-work="batch-owner">改责任人</button>' +
        '<button type="button" class="btn btn-sm" data-work="batch-due">改截止日期</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-work="batch-clear">取消选择</button></div>';
    }
    function article(r, i) {
      const last = r.log[r.log.length - 1];
      const checked = selected.has(r.key);
      return '<article class="' + (checked ? 'is-picked' : '') + '">' +
        '<label class="work-pick" title="选择"><input type="checkbox" data-work="pick" value="' + esc(r.key) + '"' + (checked ? ' checked' : '') + '><span></span></label>' +
        '<div><small>' + esc(r.mod.name) + ' / ' + esc(r.month) + ' 月</small><h3>' + esc(r.title) + '</h3>' +
        '<p>' + esc(r.status === '✓' ? model.guidance(r) : r.action || r.instructions || model.guidance(r)) + '</p>' +
        linkChips(r.links) +
        (last ? '<div class="work-last">最近跟进 ' + esc(shortTime(last.at)) + (last.by ? ' · ' + esc(last.by) : '') + ' · ' + esc(logSummary(last)) + '</div>' : '') +
        '</div><div class="work-owner">' + esc(r.owner || '待分派') + '<small>' + esc(r.due || '日期待定') + '</small></div>' +
        '<span class="work-flag rank-' + r.rank + '">' + esc(r.flag) + '</span>' +
        '<button class="btn btn-sm" data-work="edit" value="' + i + '">跟进</button></article>';
    }
    function resultsMarkup(scoped, filtered) {
      const pageAll = visible.length && visible.every(r => selected.has(r.key));
      return '<div class="work-lanes">' + lanes.map(([key, label]) => '<button data-work="lane" value="' + key + '" aria-pressed="' + (key === lane) + '">' + label + ' <b>' + scoped.filter(r => matches(r, key) && matchQuery(r)).length + '</b></button>').join('') + '</div>' +
        '<div class="work-listbar"><label class="work-pick work-pick-all" title="全选本页"><input type="checkbox" data-work="pick-page"' + (pageAll ? ' checked' : '') + (visible.length ? '' : ' disabled') + '><span></span>全选本页</label>' +
        '<label class="work-sort">排序<select data-filter="sort">' + options(sortLabels, sort) + '</select></label></div>' +
        batchBar() +
        '<div class="work-queue">' + visible.map(article).join('') +
        (visible.length ? '' : '<p class="work-empty">当前条件下没有事项。</p>') + '</div><footer><span>共 ' + filtered.length + ' 项' + (query ? ' · 搜索「' + esc(query) + '」' : '') + '</span><button class="btn btn-sm" data-work="prev" ' + (!page ? 'disabled' : '') + '>上一页</button><span>' + (page + 1) + ' / ' + Math.max(1, Math.ceil(filtered.length / pageSize)) + '</span><button class="btn btn-sm" data-work="next" ' + ((page + 1) * pageSize >= filtered.length ? 'disabled' : '') + '>下一页</button></footer>';
    }
    function render() {
      const { all, scoped, filtered } = compute();
      const months = Array.from({ length: 12 }, (_, i) => [i + 1, (i + 1) + ' 月']);
      const owners = [...new Set(all.map(r => r.owner).filter(Boolean).concat(owner || []))].sort((a, b) => a.localeCompare(b, 'zh'));
      return '<section class="work"><header class="work-head"><div><small>' + year() + ' 年度运营</small><h2>事项队列</h2></div><button class="btn btn-primary" data-work="new">＋ 新建事项</button></header>' +
        '<div class="work-filters"><label>计划月份<select data-filter="month">' + options([[0, '全年'], ...months], month) + '</select></label>' +
        '<label>业务模块<select data-filter="module">' + options([['', '全部模块'], ...getState().modules.map(m => [m.id, m.name])], moduleId) + '</select></label>' +
        '<label>责任人<select data-filter="owner">' + options([['', '全部责任人'], ...owners.map(o => [o, o])], owner) + '</select></label>' +
        '<label class="work-search">搜索事项<input type="search" data-filter="q" value="' + esc(query) + '" placeholder="标题 / 责任人 / 下一步行动" autocomplete="off"></label></div>' +
        (smart ? '<div class="work-smart"><span>聚焦筛选：<b>' + esc(smartLabels[smart] || smart) + '</b></span><button type="button" class="btn btn-sm" data-work="clear-smart">× 清除</button></div>' : '') +
        '<div class="work-results">' + resultsMarkup(scoped, filtered) + '</div></section>';
    }
    function refreshResults() {
      const { scoped, filtered } = compute();
      const holder = document.querySelector('.work-results');
      if (holder) holder.innerHTML = resultsMarkup(scoped, filtered);
      else navigate('work');
    }

    function parseLinks(text) {
      const lines = String(text || '').split(/\s*[\n,，]\s*/).map(s => s.trim()).filter(Boolean);
      const bad = lines.filter(l => !/^https?:\/\/\S+$/i.test(l));
      return { links: lines.filter(l => /^https?:\/\/\S+$/i.test(l)).slice(0, 12), bad };
    }
    function historyMarkup(row) {
      if (!row || !row.log.length) return '';
      return '<details class="work-history" open><summary>跟进历史 <b>' + row.log.length + '</b></summary><ol>' +
        row.log.slice().reverse().map(e => '<li><time>' + esc(shortTime(e.at)) + '</time><span>' + (e.by ? '<b>' + esc(e.by) + '</b> ' : '') + esc(logSummary(e)) + '</span></li>').join('') +
        '</ol></details>';
    }

    function editor(row) {
      const dialog = document.createElement('dialog');
      dialog.className = 'work-dialog';
      if (!row) dialog.dataset.newOrder = '1';
      dialog.setAttribute('aria-labelledby', 'work-dialog-title');
      const modules = getState().modules;
      dialog.innerHTML = '<form novalidate><h2 id="work-dialog-title">' + (row ? '跟进事项' : '新建事项') + '</h2>' +
        (row ? '<small>' + esc(row.mod.name) + ' / ' + row.month + ' 月</small><h3>' + esc(row.title) + '</h3><p>' + esc(row.instructions) + '</p>' :
          '<label>业务模块<select name="module">' + options(modules.map(m => [m.id, m.name]), moduleId) + '</select></label><label>事项名称<input name="title" maxlength="200" placeholder="例如：1 月供应商对账"></label>') +
        '<div class="work-pair"><label>责任人<input name="owner" maxlength="200" autocomplete="off"' + listAttr + ' value="' + esc(row?.owner || owner) + '"></label><label>截止日期<input type="date" name="due" min="' + year() + '-01-01" max="' + year() + '-12-31" value="' + esc(row?.due || '') + '"></label></div>' +
        '<label>执行状态<select name="status">' + options(Object.entries(model.labels), row?.status || '●') + '</select></label>' +
        (row && row.status !== '✓' && !row.action ? '<aside class="work-guide"><b>跟进建议</b><br>' + esc(model.guidance(row)) + '</aside>' : '') +
        '<label>下一步行动<textarea name="action" maxlength="2000" placeholder="写明要做什么、需要谁配合"></textarea></label>' +
        '<label>交付结果 / 异常原因<textarea name="result" maxlength="2000" placeholder="记录验收结果、凭据位置或阻塞原因"></textarea></label>' +
        '<label>凭据链接<textarea name="links" rows="2" maxlength="3000" placeholder="合同、照片、验收单的网盘链接，每行一个（https://…）"></textarea></label>' +
        historyMarkup(row) +
        '<div class="work-form-error" hidden></div>' +
        '<footer>' + (row ? '<button type="button" class="linkish" data-source>查看模块</button>' : '') + '<button type="button" class="btn" data-close>取消</button><button class="btn btn-primary">保存事项</button></footer></form>';
      // textarea content must be assigned as text, not interpolated into markup
      const form = dialog.querySelector('form');
      form.elements.action.value = row?.action || '';
      form.elements.result.value = row?.result || '';
      form.elements.links.value = (row?.links || []).join('\n');
      document.body.append(dialog);
      dialog.onclose = () => dialog.remove();
      dialog.querySelector('[data-close]').onclick = () => dialog.close();
      if (row) dialog.querySelector('[data-source]').onclick = () => { dialog.close(); navigate('mod-' + row.mod.id); };
      form.onsubmit = e => {
        e.preventDefault();
        const errBox = form.querySelector('.work-form-error');
        errBox.hidden = true;
        const values = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]));
        const parsed = parseLinks(values.links);
        const problems = [];
        if (!values.owner) problems.push('请填写责任人。');
        if (!row && !values.title) problems.push('请填写事项名称。');
        if (values.status !== '●' && !values.result) problems.push('状态不是「待执行」时，请记录交付结果或异常原因。');
        if (!row && !values.due) problems.push('请为新建事项选择截止日期。');
        // Event rows move on the calendar by this date; an empty one would leave month 0.
        else if (row?.kind === 'event' && !values.due) problems.push('排期节点需要日期，否则会从月历中消失。');
        if (values.due && values.due.slice(0, 4) !== String(year())) problems.push('截止日期需在 ' + year() + ' 年内。');
        if (parsed.bad.length) problems.push('凭据链接需以 http:// 或 https:// 开头：' + parsed.bad.slice(0, 2).join('、'));
        if (problems.length) {
          errBox.innerHTML = problems.map(p => '<span>' + esc(p) + '</span>').join('');
          errBox.hidden = false;
          const firstEmpty = ['owner', 'title', 'due', 'result'].find(n => form.elements[n] && !form.elements[n].value);
          if (firstEmpty && form.elements[firstEmpty].focus) form.elements[firstEmpty].focus();
          return;
        }
        values.links = parsed.links;
        values.by = me();
        if (!row) {
          const mod = modules.find(m => m.id === values.module);
          const source = { id: 'ord-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: values.title, month: Number(values.due.slice(5, 7)) };
          (mod.orders ||= []).push(source);
          moduleId = mod.id;
          month = source.month;
          owner = values.owner;
          lane = values.status === '✓' ? 'done' : 'open';
          page = 0;
          row = { mod, source, kind: 'order', log: [], links: [] };
          values.note = '新建事项';
        }
        model.update(row, values);
        if (row.kind === 'order') row.source.month = Number((values.due || '').slice(5, 7)) || row.source.month;
        dialog.close();
        save();
        window.AdminUI && window.AdminUI.toast(dialog.dataset.newOrder ? '事项已创建' : '跟进记录已保存', { type: 'success' });
        if (dialog.dataset.newOrder) navigate('work');
      };
      dialog.showModal();
    }

    function selectedRows() {
      return model.collect(getState()).filter(r => selected.has(r.key));
    }
    function applyBatch(rows, patch, note) {
      const by = me();
      rows.forEach(r => model.update(r, {
        status: r.status, owner: r.owner, due: r.due, action: r.action, result: r.result, links: r.links,
        ...patch, by, note
      }));
      selected.clear();
      save();
    }
    async function batch(kind) {
      const UI = window.AdminUI;
      const rows = selectedRows();
      if (!rows.length) { selected.clear(); return refreshResults(); }
      if (kind === 'done') {
        const v = await UI.form({
          kicker: '批量销项', title: '将 ' + rows.length + ' 项标记为已完成', submitText: '确认完成',
          fields: [{ name: 'result', label: '交付结果', type: 'textarea', required: true, value: '已按计划完成', help: '会写入每一项的交付结果；已有结果的事项保留原记录。' }]
        });
        if (!v) return;
        const by = me();
        rows.forEach(r => model.update(r, { status: '✓', owner: r.owner, due: r.due, action: r.action, result: r.result || v.result, links: r.links, by, note: '批量销项' }));
        selected.clear();
        save();
        UI.toast('已完成 ' + rows.length + ' 项，可用 ⌘Z 撤销', { type: 'success' });
      } else if (kind === 'owner') {
        const v = await UI.form({
          kicker: '批量改派', title: '为 ' + rows.length + ' 项指定责任人', submitText: '改派',
          fields: [{ name: 'owner', label: '责任人', required: true, value: '', list: ownerListId, placeholder: '从已有责任人中选择或输入' }]
        });
        if (!v) return;
        applyBatch(rows, { owner: v.owner }, '批量改派');
        UI.toast('已改派 ' + rows.length + ' 项给 ' + v.owner, { type: 'success' });
      } else if (kind === 'due') {
        const v = await UI.form({
          kicker: '批量改期', title: '调整 ' + rows.length + ' 项的截止日期', submitText: '改期',
          fields: [{ name: 'due', label: '截止日期', type: 'date', required: true, value: '', min: year() + '-01-01', max: year() + '-12-31' }],
          validate: v => v.due && v.due.slice(0, 4) !== String(year()) ? '截止日期需在 ' + year() + ' 年内' : ''
        });
        if (!v) return;
        applyBatch(rows, { due: v.due }, '批量改期');
        UI.toast('已将 ' + rows.length + ' 项改期到 ' + v.due, { type: 'success' });
      }
    }

    function click(button) {
      switch (button.dataset.work) {
        case 'new': return editor();
        case 'edit': return editor(visible[Number(button.value)]);
        case 'pick':
          if (button.checked) selected.add(button.value); else selected.delete(button.value);
          return refreshResults();
        case 'pick-page':
          visible.forEach(r => button.checked ? selected.add(r.key) : selected.delete(r.key));
          return refreshResults();
        case 'batch-clear': selected.clear(); return refreshResults();
        case 'batch-done': return batch('done');
        case 'batch-owner': return batch('owner');
        case 'batch-due': return batch('due');
        case 'lane': lane = button.value; page = 0; break;
        case 'clear-smart': smart = ''; page = 0; break;
        case 'prev': page--; break;
        case 'next': page++; break;
      }
      navigate('work');
    }
    function filter(input) {
      if (input.dataset.filter === 'sort') { sort = input.value; page = 0; return refreshResults(); }
      if (input.dataset.filter === 'month') { month = Number(input.value); smart = ''; }
      if (input.dataset.filter === 'module') moduleId = input.value;
      if (input.dataset.filter === 'owner') owner = input.value;
      page = 0;
      navigate('work');
    }
    function refreshQuery(value) {
      query = String(value || '').trim().toLowerCase();
      page = 0;
      refreshResults();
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
    function editByKey(key) {
      const row = model.collect(getState()).find(r => r.key === key);
      if (row) editor(row);
      return !!row;
    }
    return { render, click, filter, refreshQuery, edit: editor, editByKey, openQueue };
  };
})();
