/* The workbench and the workbook share this projection of the annual plan. */
(function () {
  'use strict';
  const labels = { '●': '待执行', '!': '需协调', '✗': '未达成', '✓': '已完成' };

  function localDate(now = new Date()) {
    return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  }

  function needsOwner(row) {
    return !row.owner || row.owner.includes('待定');
  }

  function guidance(row) {
    if (row.status === '✓') return row.result || '已完成，可补记交付物或验收记录。';
    if (row.action) return row.action;
    if (row.status === '!' || row.status === '✗') return '联系责任人确认阻塞原因，记录协调人和恢复安排。';
    if (needsOwner(row)) return '先确认承办人，再约定交付日期。';
    if (row.rank === 0) return '核实实际完成情况，记录延期原因和补救安排。';
    if (!row.due) return '与责任人确认本月执行日期及交付物。';
    if (row.kind === 'event') return '确认活动地点、参与方和现场准备，完成后记录执行结果。';
    if (row.kind === 'theme') return '与各站点确认布置方案和验收日期。';
    return '按执行要求推进，到期核对交付物并记录结果。';
  }

  function collect(state, today = localDate()) {
    const rows = [];
    for (const mod of state.modules) {
      function add(source, kind, month, title, instructions, raw, date = '', index = 0) {
        const monthly = kind === 'task';
        const detail = monthly ? source.followUp?.[month] || {} : source.followUp || {};
        const textPlan = monthly && raw && !labels[raw];
        const status = (textPlan ? detail.status : raw) || '●';
        const due = detail.due || date;
        const owner = detail.owner || source.owner || mod.owner || '';
        const overdue = Boolean(due && due < today && status !== '✓');
        rows.push({ mod, source, kind, month: Number(month), title, instructions, status, owner, due,
          // Stable identity for selection, deep links and the side panel; titles are not unique.
          key: [mod.id, kind, source.id || index, month].join(':'),
          action: detail.action || '', result: detail.result || '', textPlan,
          links: Array.isArray(detail.links) ? detail.links : [],
          log: Array.isArray(detail.log) ? detail.log : [],
          flag: status === '✓' ? '已完成' : overdue ? '已逾期' : status === '!' || status === '✗' ? labels[status] :
            due === today ? '今日到期' : !owner || owner.includes('待定') ? '待定责' : due ? '已排期' : '待定日期',
          rank: status === '✓' ? 5 : overdue ? 0 : status === '!' || status === '✗' ? 1 : due === today ? 2 : due ? 3 : 4 });
      }
      (mod.tasks || []).forEach((task, i) => {
        for (const [month, raw] of Object.entries(task.months || {})) {
          if (raw) add(task, 'task', month, task.item, [labels[raw] ? '' : raw, task.content].filter(Boolean).join(' · '), raw, '', i);
        }
      });
      (mod.events || []).forEach((event, i) => add(event, 'event', event.month, event.title, '', event.status, event.date, i));
      (mod.themes || []).forEach((theme, i) => {
        const sites = [['SV', theme.sv], ['CFC', theme.cfc], ['Odin', theme.odin], ['安朴', theme.anpu]];
        add(theme, 'theme', theme.monthNum, '环境点亮 · ' + theme.month, sites.filter(s => s[1] && s[1] !== '—').map(s => s.join(' · ')).join('\n'), theme.status, '', i);
      });
      (mod.orders || []).forEach((order, i) => add(order, 'order', order.month, order.title, '', order.status, '', i));
    }
    return rows.sort((a, b) => a.rank - b.rank || (a.due || '9999').localeCompare(b.due || '9999') || a.month - b.month);
  }

  const LOG_LIMIT = 60;
  const LOGGED = ['status', 'owner', 'due', 'action', 'result'];

  // Appends one history entry describing what this save changed, so a later
  // follow-up never silently overwrites the previous one.
  function withLog(previous, row, values) {
    const log = Array.isArray(previous.log) ? previous.log.slice() : [];
    const before = { status: row.status, owner: row.owner, due: row.due, action: row.action, result: row.result };
    const changed = LOGGED.filter(k => values[k] !== undefined && String(values[k] || '') !== String(before[k] || ''));
    const links = Array.isArray(values.links) ? values.links : (previous.links || []);
    const linksChanged = JSON.stringify(links) !== JSON.stringify(previous.links || []);
    if (changed.length || linksChanged || values.note) {
      const entry = { at: values.at || new Date().toISOString(), by: values.by || '', changed };
      LOGGED.forEach(k => { if (changed.includes(k)) entry[k] = values[k] || ''; });
      if (linksChanged) entry.links = links.length;
      if (values.note) entry.note = values.note;
      log.push(entry);
    }
    return { log: log.slice(-LOG_LIMIT), links };
  }

  function update(row, values) {
    const { source, month } = row;
    const previous = (row.kind === 'task' ? source.followUp?.[month] : source.followUp) || {};
    const detail = { action: values.action, result: values.result, due: values.due, owner: values.owner, ...withLog(previous, row, values) };
    if (row.kind === 'task') {
      if (row.textPlan) detail.status = values.status;
      else source.months[month] = values.status;
      (source.followUp ||= {})[month] = detail;
    } else {
      if (row.kind === 'event') {
        if (/^\d{4}-\d{2}-\d{2}$/.test(values.due || '')) {
          source.date = values.due;
          source.month = Number(values.due.slice(5, 7));
          source.day = Number(values.due.slice(8));
        }
        source.owner = values.owner;
        delete detail.due;
        delete detail.owner;
      }
      source.status = values.status;
      source.followUp = detail;
    }
  }

  window.AdminWorklist = { collect, update, labels, localDate, guidance, needsOwner };
})();
