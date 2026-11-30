/* Admin Battle Map — daily due-date push (Beta) settings sheet.
 * Intranet: welink-cli personal identity → employee ids. Extranet: WeChat assistant → contacts.
 * Server side: /api/admin-map-reminder (settings, preview, send-now, scheduler).
 */
(function () {
  'use strict';
  var API = '/api/admin-map-reminder';
  var DAYS = ['日', '一', '二', '三', '四', '五', '六'];

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  async function call(method, url, body, headers) {
    var res = await fetch(url, {
      method: method,
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}),
      body: body ? JSON.stringify(body) : undefined
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('请求失败（HTTP ' + res.status + '）'));
    return data;
  }

  // "工号 责任人" per line ↔ [{ account, owner }]
  function welinkToText(list) {
    return (list || []).map(function (r) { return r.account + (r.owner ? ' ' + r.owner : ''); }).join('\n');
  }
  function textToWelink(text) {
    return String(text || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
      var parts = l.split(/[\s,，]+/);
      return { account: parts[0], owner: parts.slice(1).join(' ') };
    });
  }
  // "联系人ID, 显示名, 责任人" per line ↔ [{ id, name, owner }]
  function weixinToText(list) {
    return (list || []).map(function (r) { return [r.id, r.name, r.owner].filter(function (v, i) { return i === 0 || v; }).join(', '); }).join('\n');
  }
  function textToWeixin(text) {
    return String(text || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
      var parts = l.split(/\s*[,，]\s*/);
      return { id: parts[0], name: parts[1] || '', owner: parts[2] || '' };
    });
  }

  function runLine(run) {
    var when = new Date(run.at);
    var time = isNaN(when) ? run.at : (when.getMonth() + 1) + '-' + String(when.getDate()).padStart(2, '0') + ' ' +
      String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0');
    var via = run.channel === 'welink' ? 'WeLink' : run.channel === 'weixin' ? '微信' : '';
    var trig = run.trigger === 'manual' ? '手动' : '定时';
    if (run.skipped) return '<li><time>' + esc(time) + '</time><span>' + trig + ' · ' + esc(run.skipped) + '</span></li>';
    var results = run.results || [];
    var ok = results.filter(function (r) { return r.ok && !r.skipped; }).length;
    var failed = results.filter(function (r) { return !r.ok; });
    return '<li class="' + (failed.length ? 'has-fail' : '') + '"><time>' + esc(time) + '</time><span>' + trig + ' · ' + esc(via) +
      ' · 成功 ' + ok + (failed.length ? ' · 失败 ' + failed.length + '：' + esc(failed.map(function (f) { return f.to + '（' + f.error + '）'; }).join('；')) : '') +
      '</span></li>';
  }

  async function open(opts) {
    opts = opts || {};
    var UI = window.AdminUI;
    var headers = (opts.authHeaders && opts.authHeaders()) || {};
    if (opts.offline) {
      UI.toast('预览模式未连接工作区，无法配置推送', { type: 'warn' });
      return;
    }
    var info;
    try {
      info = await call('GET', API, null, headers);
    } catch (e) {
      UI.toast('读取推送设置失败：' + e.message, { type: 'error' });
      return;
    }
    var s = info.settings;
    var m = UI.modal({
      kicker: 'Beta · 实验功能', title: '每日到期提醒推送', wide: true,
      body:
        '<div class="push-route"><span class="push-badge">' + (info.route.channel === 'welink' ? 'WeLink' : '微信') + '</span>' +
        '<span>当前通道：' + esc(info.route.reason) + '</span></div>' +
        '<form class="ui-form push-form" novalidate>' +
        '<label class="ui-check push-toggle"><input type="checkbox" name="enabled"' + (s.enabled ? ' checked' : '') + '><span>开启每日推送（默认关闭）</span></label>' +
        '<div class="push-row">' +
        '<div class="ui-field"><span>发送时间（服务器时间）</span><input type="time" name="time" value="' + esc(s.time) + '"></div>' +
        '<div class="ui-field"><span>网络 / 通道</span><select name="network">' +
        [['auto', '自动判断（内网 → WeLink，外网 → 微信）'], ['intranet', '内网 · welink-cli 按工号发送'], ['extranet', '外网 · 微信助理']].map(function (o) {
          return '<option value="' + o[0] + '"' + (s.network === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
        }).join('') + '</select></div></div>' +
        '<div class="ui-field"><span>发送日</span><div class="push-days">' + DAYS.map(function (d, i) {
          return '<label><input type="checkbox" name="day" value="' + i + '"' + (s.workdays.indexOf(i) >= 0 ? ' checked' : '') + '><span>' + d + '</span></label>';
        }).join('') + '</div></div>' +
        '<div class="ui-field"><span>内网 · WeLink 工号</span>' +
        '<textarea name="welink" rows="3" placeholder="每行一个：工号 责任人（可选）&#10;例如：a00123456 兰小梅"></textarea>' +
        '<small>填了责任人只推送此人负责的事项；不填则推送全部。以本机登录 welink-cli 的个人身份发送' +
        (info.welinkCliAllowed ? '' : '，<b>当前团队不可用（仅默认团队）</b>') + '。</small></div>' +
        '<div class="ui-field"><span>外网 · 微信联系人</span>' +
        '<textarea name="weixin" rows="3" placeholder="每行一个：联系人ID, 显示名, 责任人（后两项可选）"></textarea>' +
        '<small>联系人需先给平台的微信助理发过消息才能接收推送；ID 可在「频道对接 › 微信 › 联系人」查看。</small></div>' +
        '<label class="ui-check"><input type="checkbox" name="skipEmpty"' + (s.skipEmpty ? ' checked' : '') + '><span>当天无到期、无逾期时不打扰</span></label>' +
        '</form>' +
        '<div class="push-preview" hidden></div>' +
        '<details class="work-history push-runs"' + (info.runs.length ? '' : ' hidden') + '><summary>最近发送 <b>' + info.runs.length + '</b></summary><ol>' +
        info.runs.map(runLine).join('') + '</ol></details>',
      footer:
        '<button type="button" class="btn" data-push="preview">预览消息</button>' +
        '<button type="button" class="btn" data-push="send">立即发送一次</button>' +
        '<span class="push-spacer"></span>' +
        '<button type="button" class="btn" data-push="cancel">取消</button>' +
        '<button type="button" class="btn btn-primary" data-push="save">保存设置</button>'
    });
    var form = m.box.querySelector('form');
    form.elements.welink.value = welinkToText(s.welink);
    form.elements.weixin.value = weixinToText(s.weixin);
    var previewBox = m.box.querySelector('.push-preview');

    function collect() {
      return {
        enabled: form.elements.enabled.checked,
        time: form.elements.time.value,
        network: form.elements.network.value,
        skipEmpty: form.elements.skipEmpty.checked,
        workdays: Array.prototype.filter.call(form.querySelectorAll('input[name="day"]'), function (c) { return c.checked; })
          .map(function (c) { return Number(c.value); }),
        welink: textToWelink(form.elements.welink.value),
        weixin: textToWeixin(form.elements.weixin.value)
      };
    }
    async function save(quiet) {
      var v = collect();
      if (v.enabled && !v.workdays.length) throw new Error('至少选择一个发送日');
      var out = await call('PUT', API + '/settings', v, headers);
      if (!quiet) UI.toast(out.settings.enabled ? '已开启：每个发送日 ' + out.settings.time + ' 推送' : '设置已保存（推送未开启）', { type: 'success' });
      return out.settings;
    }
    function busy(btn, on) { btn.disabled = on; }

    m.box.querySelector('[data-push="cancel"]').onclick = function () { m.close(); };
    m.box.querySelector('[data-push="save"]').onclick = async function (e) {
      busy(e.currentTarget, true);
      try { await save(false); m.close(); } catch (err) { UI.toast(err.message, { type: 'error' }); } finally { busy(e.currentTarget, false); }
    };
    m.box.querySelector('[data-push="preview"]').onclick = async function (e) {
      var btn = e.currentTarget;
      busy(btn, true);
      try {
        await save(true);
        var p = await call('POST', API + '/preview', {}, headers);
        previewBox.hidden = false;
        previewBox.innerHTML = '<div class="push-preview-head">' + esc(p.today) + ' · ' + esc(p.route.reason) + '</div>' +
          (p.messages.length ? p.messages.map(function (msg) {
            return '<article><header><b>' + esc(msg.label) + '</b>' + (msg.owner ? '<span>只含 ' + esc(msg.owner) + ' 的事项</span>' : '') +
              '<em class="' + (msg.empty ? 'is-empty' : '') + '">' + (msg.empty ? '无事项' : '今日 ' + msg.dueToday + ' · 逾期 ' + msg.overdue) + '</em></header>' +
              '<pre>' + esc(msg.text) + '</pre></article>';
          }).join('') : '<p class="ui-note">当前通道下还没有配置接收人。</p>');
        previewBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } catch (err) {
        UI.toast('预览失败：' + err.message, { type: 'error' });
      } finally { busy(btn, false); }
    };
    m.box.querySelector('[data-push="send"]').onclick = async function (e) {
      var btn = e.currentTarget;
      var v = collect();
      var route = v.network === 'intranet' ? 'welink' : v.network === 'extranet' ? 'weixin' : info.route.channel;
      var list = route === 'welink' ? v.welink.map(function (r) { return r.account; }) : v.weixin.map(function (r) { return r.name || r.id; });
      if (!list.length) { UI.toast('当前通道下还没有接收人', { type: 'warn' }); return; }
      var ok = await UI.confirm({
        kicker: '真实发送', title: '立即通过' + (route === 'welink' ? ' WeLink（你本人身份）' : '微信助理') + '发送？',
        message: '以下接收人会马上收到今天的到期 / 逾期提醒：', items: list,
        note: '不占用今天的定时推送；发送记录会显示在设置底部。', confirmText: '确认发送', danger: false
      });
      if (!ok) return;
      busy(btn, true);
      try {
        await save(true);
        var run = await call('POST', API + '/send-now', {}, headers);
        var results = run.results || [];
        var fails = results.filter(function (r) { return !r.ok; });
        UI.toast(run.skipped ? '未发送：' + run.skipped : fails.length ? '部分失败：' + fails.map(function (f) { return f.to + '（' + f.error + '）'; }).join('；') :
          '已发送 ' + results.filter(function (r) { return !r.skipped; }).length + ' 人', { type: run.skipped || fails.length ? 'warn' : 'success', duration: 9000 });
        var runs = m.box.querySelector('.push-runs');
        runs.hidden = false;
        runs.querySelector('ol').insertAdjacentHTML('afterbegin', runLine(run));
      } catch (err) {
        UI.toast('发送失败：' + err.message, { type: 'error' });
      } finally { busy(btn, false); }
    };
  }

  window.AdminReminderPush = { open: open };
})();
