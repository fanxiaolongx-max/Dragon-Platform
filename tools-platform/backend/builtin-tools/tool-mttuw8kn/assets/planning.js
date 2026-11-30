/* Admin Battle Map — planning helpers without DOM access:
 * period reports, next-year rollover and three-way merge for save conflicts.
 */
(function () {
  'use strict';
  const W = () => window.AdminWorklist;
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const COUNTABLE = { '●': 1, '✓': 1, '!': 1, '✗': 1 };

  // ─── Dates ───────────────────────────────────────────────────
  function parse(iso) { return new Date(iso + 'T00:00:00'); }
  function addDays(iso, n) { const d = parse(iso); d.setDate(d.getDate() + n); return W().localDate(d); }
  function monthEnd(iso) { return W().localDate(new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)); }
  // Egypt's work week starts on Sunday.
  function weekStart(iso) { const d = parse(iso); d.setDate(d.getDate() - d.getDay()); return W().localDate(d); }
  const md = iso => (iso ? iso.slice(5) : '');

  // Reference date for a plan year: today when inside it, else its nearest edge.
  function defaultRef(year, today) {
    today = today || W().localDate();
    const y = Number(today.slice(0, 4));
    if (y === year) return today;
    return y < year ? year + '-01-01' : year + '-12-31';
  }

  // ─── Reports ─────────────────────────────────────────────────
  function periodOf(kind, ref) {
    if (kind === 'month') {
      const start = ref.slice(0, 8) + '01', end = monthEnd(ref);
      const nextStart = addDays(end, 1);
      return { start, end, nextStart, nextEnd: monthEnd(nextStart),
        title: Number(ref.slice(5, 7)) + ' 月月报', next: '下月计划', current: '本月完成' };
    }
    const start = weekStart(ref), end = addDays(start, 6);
    const nextStart = addDays(end, 1);
    return { start, end, nextStart, nextEnd: addDays(nextStart, 6),
      title: '周报', next: '下周计划', current: '本周完成' };
  }

  function lastTouched(row) {
    const last = row.log[row.log.length - 1];
    return last ? W().localDate(new Date(last.at)) : '';
  }

  function sections(state, kind, ref) {
    const rows = W().collect(state, ref);
    const p = periodOf(kind, ref);
    const inRange = (d, a, b) => !!d && d >= a && d <= b;
    const done = rows.filter(r => r.status === '✓' &&
      (inRange(lastTouched(r), p.start, p.end) || (!r.log.length && inRange(r.due, p.start, p.end))));
    const overdue = rows.filter(r => r.status !== '✓' && r.due && r.due < ref);
    const overdueSet = new Set(overdue);
    const risk = rows.filter(r => (r.status === '!' || r.status === '✗') && !overdueSet.has(r));
    const dueNow = rows.filter(r => r.status !== '✓' && !overdueSet.has(r) && inRange(r.due, ref, p.end));
    const upcoming = rows.filter(r => r.status !== '✓' && inRange(r.due, p.nextStart, p.nextEnd));
    return { p, done, overdue, risk, dueNow, upcoming };
  }

  function line(r, extra) {
    return '· ' + r.mod.name + '｜' + r.title + '（' + (r.owner || '待定责') + (extra ? '，' + extra : '') + '）';
  }
  function block(title, list, fmt, limit = 30) {
    if (!list.length) return title + '（0）\n  无';
    const sorted = list.slice().sort((a, b) => a.mod.name.localeCompare(b.mod.name, 'zh') || (a.due || '').localeCompare(b.due || ''));
    const body = sorted.slice(0, limit).map(r => '  ' + fmt(r)).join('\n');
    return title + '（' + list.length + '）\n' + body + (list.length > limit ? '\n  …另有 ' + (list.length - limit) + ' 项' : '');
  }

  function buildReport(state, opts) {
    const kind = opts.kind === 'month' ? 'month' : 'week';
    const ref = opts.ref;
    const org = opts.org || '行政服务部';
    const s = sections(state, kind, ref);
    const head = '【' + org + ' ' + s.p.title + '】' + s.p.start + ' ~ ' + md(s.p.end) +
      '\n完成 ' + s.done.length + ' 项 · 逾期 ' + s.overdue.length + ' 项 · 需协调 ' + s.risk.length + ' 项';
    const parts = [
      block('一、' + s.p.current, s.done, r => line(r) + (r.result ? ' — ' + r.result : '')),
      block('二、已逾期', s.overdue, r => line(r, '截止 ' + md(r.due)) + (r.action ? ' — 下一步：' + r.action : '')),
      block('三、需协调', s.risk, r => line(r) + (r.result ? ' — ' + r.result : r.action ? ' — ' + r.action : '')),
      block('四、' + (kind === 'month' ? '本月剩余' : '本周剩余'), s.dueNow, r => md(r.due) + ' ' + line(r).slice(2)),
      block('五、' + s.p.next, s.upcoming, r => md(r.due) + ' ' + line(r).slice(2))
    ];
    return { text: head + '\n\n' + parts.join('\n\n'), counts: {
      done: s.done.length, overdue: s.overdue.length, risk: s.risk.length, dueNow: s.dueNow.length, upcoming: s.upcoming.length
    }, period: s.p };
  }

  // owner: limit to one person's items (each push receiver can get only their own list).
  function buildReminder(state, today, opts) {
    const owner = String((opts && opts.owner) || '').trim();
    const rows = W().collect(state, today).filter(r => r.status !== '✓' && (!owner || String(r.owner || '').includes(owner)));
    const dueToday = rows.filter(r => r.due === today);
    const overdue = rows.filter(r => r.due && r.due < today);
    const text = '【行政事项提醒】' + today + (owner ? ' · ' + owner : '') + '\n' +
      block('今日到期', dueToday, r => line(r) + (r.action ? ' — ' + r.action : ''), 20) + '\n\n' +
      block('已逾期', overdue, r => line(r, '截止 ' + md(r.due)), 20);
    return { text, dueToday: dueToday.length, overdue: overdue.length };
  }

  // ─── Next-year rollover ──────────────────────────────────────
  function shiftDate(value, from, to) {
    return String(value || '').replace(new RegExp('(^|[^0-9])' + from + '-(\\d{2})-(\\d{2})', 'g'), (m, pre, mm, dd) => {
      // 29 Feb only exists in leap years.
      const day = mm === '02' && dd === '29' && new Date(to, 1, 29).getMonth() !== 1 ? '28' : dd;
      return pre + to + '-' + mm + '-' + day;
    });
  }

  function rollOverYear(source) {
    const state = clone(source);
    const from = Number(state.meta.year), to = from + 1;
    const swapYear = v => (typeof v === 'string' ? v.split(String(from)).join(String(to)) : v);
    const summary = { tasks: 0, events: 0, themes: 0, ordersDropped: 0, holidays: 0 };
    state.meta.year = to;
    if (state.b0) {
      state.b0.title = swapYear(state.b0.title);
      state.b0.subtitle = swapYear(state.b0.subtitle);
      (state.b0.rows || []).forEach(row => {
        Object.keys(row.months || {}).forEach(k => { if (COUNTABLE[row.months[k]]) row.months[k] = ''; });
        if (row.note) row.note = '';
      });
    }
    (state.modules || []).forEach(mod => {
      mod.title = swapYear(mod.title);
      mod.subtitle = swapYear(mod.subtitle);
      (mod.tasks || []).forEach(task => {
        Object.keys(task.months || {}).forEach(k => { if (COUNTABLE[task.months[k]]) task.months[k] = '●'; });
        delete task.followUp;
        summary.tasks++;
      });
      (mod.events || []).forEach(ev => {
        if (ev.date) {
          ev.date = shiftDate(ev.date, from, to);
          ev.month = Number(ev.date.slice(5, 7));
          ev.day = Number(ev.date.slice(8, 10));
        }
        if (COUNTABLE[ev.status]) ev.status = '●';
        delete ev.followUp;
        summary.events++;
      });
      (mod.themes || []).forEach(th => { th.status = ''; delete th.followUp; summary.themes++; });
      summary.ordersDropped += (mod.orders || []).length;
      mod.orders = [];
      if (mod.progress) {
        mod.progress.title = swapYear(mod.progress.title);
        (mod.progress.months || []).forEach(m => {
          (m.items || []).forEach(it => { it.status = '☐'; });
          m.fridayDone = 0;
        });
      }
    });
    if (state.holidays) {
      state.holidays.title = swapYear(state.holidays.title);
      state.holidays.subtitle = swapYear(state.holidays.subtitle);
      (state.holidays.items || []).forEach(h => { h.date = shiftDate(h.date, from, to); h.weekday = ''; summary.holidays++; });
    }
    return { state, from, to, summary };
  }

  // ─── Three-way merge ─────────────────────────────────────────
  function Conflict(index) { this.index = index; }
  const KEY_LABELS = {
    meta: '基础信息', cover: '卷首', a1: '年度总结', a2: '月度实绩', a3: '专项与案例', b0: '年度计划', holidays: '节假日',
    modules: '服务', tasks: '任务', events: '排期节点', themes: '站点主题', orders: '临时事项', items: '条目', rows: '行',
    title: '标题', subtitle: '副标题', owner: '责任人', status: '状态', months: '月度状态', date: '日期', followUp: '跟进记录',
    action: '下一步行动', result: '交付结果', due: '截止日期', strategy: '策略', note: '备注', log: '跟进历史', links: '凭据链接'
  };
  const labelOf = v => (isObj(v) ? v.title || v.name || v.item || v.module || v.id || '' : '');

  function mergeNode(base, local, remote, path, conflicts) {
    if (same(local, remote)) return clone(local);
    if (same(base, local)) return clone(remote);
    if (same(base, remote)) return clone(local);
    if (isObj(local) && isObj(remote)) {
      const b = isObj(base) ? base : {};
      const out = {};
      const keys = [...new Set([...Object.keys(remote), ...Object.keys(local)])];
      keys.forEach(k => {
        const inL = k in local, inR = k in remote, inB = k in b;
        if (inB && !inL && same(b[k], remote[k])) return; // deleted here, untouched there
        if (inB && !inR && same(b[k], local[k])) return; // deleted there, untouched here
        const v = mergeNode(b[k], local[k], remote[k], path.concat([KEY_LABELS[k] || k]), conflicts);
        if (v !== undefined) out[k] = v;
      });
      return out;
    }
    if (Array.isArray(local) && Array.isArray(remote)) {
      const keyed = arr => arr.every(x => isObj(x) && x.id);
      if (keyed(local) && keyed(remote)) {
        const b = Array.isArray(base) && keyed(base) ? base : [];
        const bMap = new Map(b.map(x => [x.id, x]));
        const lMap = new Map(local.map(x => [x.id, x]));
        const rMap = new Map(remote.map(x => [x.id, x]));
        const ids = [...remote.map(x => x.id), ...local.map(x => x.id).filter(id => !rMap.has(id))];
        const out = [];
        ids.forEach(id => {
          const l = lMap.get(id), r = rMap.get(id), o = bMap.get(id);
          const label = path.concat([labelOf(l || r) || id]);
          if (l && r) out.push(mergeNode(o, l, r, label, conflicts));
          else if (r) { if (!(o && same(o, r))) out.push(clone(r)); }
          else if (l) { if (!(o && same(o, l))) out.push(clone(l)); }
        });
        return out;
      }
      if (Array.isArray(base) && base.length === local.length && local.length === remote.length) {
        return local.map((l, i) => mergeNode(base[i], l, remote[i], path.concat([labelOf(l) || String(i + 1)]), conflicts));
      }
    }
    conflicts.push({ path, local: clone(local), remote: clone(remote) });
    return new Conflict(conflicts.length - 1);
  }

  // Replaces conflict markers with the local value and remembers where each sits,
  // so the caller can later switch any of them to the remote value.
  function bindConflicts(node, conflicts) {
    if (Array.isArray(node) || isObj(node)) {
      Object.keys(node).forEach(k => {
        const v = node[k];
        if (v instanceof Conflict) {
          const c = conflicts[v.index];
          node[k] = clone(c.local);
          c.useRemote = () => { node[k] = clone(c.remote); };
          if (node[k] === undefined) delete node[k];
        } else bindConflicts(v, conflicts);
      });
    }
  }

  function merge3(base, local, remote) {
    const conflicts = [];
    let merged = mergeNode(base, local, remote, [], conflicts);
    if (merged instanceof Conflict) {
      merged = clone(local);
      conflicts[0].useRemote = () => { merged = clone(remote); };
      return { get merged() { return merged; }, conflicts };
    }
    bindConflicts(merged, conflicts);
    return { merged, conflicts };
  }

  window.AdminPlanning = { buildReport, buildReminder, rollOverYear, merge3, defaultRef, addDays, periodOf };
})();
