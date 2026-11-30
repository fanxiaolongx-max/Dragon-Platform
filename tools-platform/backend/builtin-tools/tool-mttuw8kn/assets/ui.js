/* Admin Battle Map — in-app interaction layer.
 * Replaces every browser-native alert / confirm / prompt / validation bubble
 * with consistent, theme-aware overlays, toasts and menus.
 */
(function () {
  'use strict';

  var host = null;
  var layers = [];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function root() {
    if (host && document.body.contains(host)) return host;
    host = document.createElement('div');
    host.id = 'ui-root';
    document.body.appendChild(host);
    return host;
  }

  function register(el, cleanup) {
    var entry = { el: el, cleanup: cleanup };
    layers.push(entry);
    return function close() {
      var i = layers.indexOf(entry);
      if (i < 0) return;
      layers.splice(i, 1);
      if (cleanup) cleanup();
      if (el.parentNode) el.parentNode.removeChild(el);
    };
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && layers.length) {
      var top = layers[layers.length - 1];
      e.preventDefault();
      e.stopPropagation();
      if (top && top.el._uiCancel) top.el._uiCancel();
    }
  }, true);

  function toastHost() {
    var r = root();
    var c = r.querySelector('.ui-toasts');
    if (!c) {
      c = document.createElement('div');
      c.className = 'ui-toasts';
      r.appendChild(c);
    }
    return c;
  }

  // ─── Toast ───────────────────────────────────────────────────
  function toast(message, opts) {
    opts = opts || {};
    var el = document.createElement('div');
    el.className = 'ui-toast ui-toast-' + (opts.type || 'info');
    el.setAttribute('role', opts.type === 'error' ? 'alert' : 'status');
    el.innerHTML =
      '<span class="ui-toast-icon" aria-hidden="true">' + esc(opts.icon || (opts.type === 'error' ? '!' : opts.type === 'success' ? '✓' : 'i')) + '</span>' +
      '<span class="ui-toast-msg">' + esc(message) + '</span>' +
      (opts.actionLabel ? '<button type="button" class="ui-toast-action">' + esc(opts.actionLabel) + '</button>' : '') +
      '<button type="button" class="ui-toast-close" aria-label="关闭">×</button>';
    toastHost().appendChild(el);
    requestAnimationFrame(function () { el.classList.add('show'); });

    var timer = null;
    function close() {
      if (timer) clearTimeout(timer);
      el.classList.remove('show');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }
    el.querySelector('.ui-toast-close').onclick = close;
    var actionBtn = el.querySelector('.ui-toast-action');
    if (actionBtn) {
      actionBtn.onclick = function () {
        close();
        if (typeof opts.onAction === 'function') opts.onAction();
      };
    }
    timer = setTimeout(close, opts.duration || (opts.actionLabel ? 7000 : 4200));
    return { close: close, el: el };
  }

  // ─── Base modal ──────────────────────────────────────────────
  function modal(opts) {
    var overlay = document.createElement('div');
    overlay.className = 'ui-overlay';
    var box = document.createElement('div');
    box.className = 'ui-modal' + (opts.wide ? ' ui-modal-wide' : '');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'ui-modal-title');
    box.innerHTML =
      '<div class="ui-modal-head"><div>' +
      (opts.kicker ? '<div class="ui-kicker">' + esc(opts.kicker) + '</div>' : '') +
      '<h2 id="ui-modal-title">' + esc(opts.title || '') + '</h2></div>' +
      '<button type="button" class="ui-modal-x" aria-label="关闭">×</button></div>' +
      '<div class="ui-modal-body">' + (opts.body || '') + '</div>' +
      (opts.footer === null ? '' : '<div class="ui-modal-foot">' + (opts.footer || '') + '</div>');
    overlay.appendChild(box);
    root().appendChild(overlay);

    var close = register(overlay, function () {
      // Keep the scroll lock while another modal is still stacked underneath.
      if (!layers.some(function (l) { return l.el.classList.contains('ui-overlay'); })) {
        document.body.classList.remove('ui-locked');
      }
    });
    document.body.classList.add('ui-locked');
    overlay._uiCancel = function () { if (opts.onCancel) opts.onCancel(); close(); };
    box.querySelector('.ui-modal-x').onclick = overlay._uiCancel;
    overlay.addEventListener('mousedown', function (e) {
      if (e.target === overlay) overlay._uiCancel();
    });
    requestAnimationFrame(function () { overlay.classList.add('show'); });
    return { overlay: overlay, box: box, close: close };
  }

  // ─── Confirm ─────────────────────────────────────────────────
  function confirm(opts) {
    opts = typeof opts === 'string' ? { message: opts } : (opts || {});
    return new Promise(function (resolve) {
      var items = (opts.items || []).map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('');
      var m = modal({
        kicker: opts.kicker || '请确认',
        title: opts.title || '确认操作',
        body:
          '<p class="ui-confirm-msg">' + esc(opts.message || '') + '</p>' +
          (items ? '<ul class="ui-confirm-list">' + items + '</ul>' : '') +
          (opts.note ? '<p class="ui-note">' + esc(opts.note) + '</p>' : ''),
        footer:
          '<button type="button" class="btn" data-ui="cancel">' + esc(opts.cancelText || '取消') + '</button>' +
          '<button type="button" class="btn ' + (opts.danger === false ? 'btn-primary' : 'btn-danger-solid') + '" data-ui="ok">' +
          esc(opts.confirmText || '确认') + '</button>',
        onCancel: function () { resolve(false); }
      });
      m.box.querySelector('[data-ui="cancel"]').onclick = function () { resolve(false); m.close(); };
      m.box.querySelector('[data-ui="ok"]').onclick = function () { resolve(true); m.close(); };
      var ok = m.box.querySelector('[data-ui="ok"]');
      setTimeout(function () { ok.focus(); }, 30);
    });
  }

  // ─── Form dialog ─────────────────────────────────────────────
  function fieldHtml(f) {
    var id = 'ui-f-' + f.name;
    // A <div> wrapper (not <label>) keeps the checkbox's own <label> valid.
    var label = '<div class="ui-field"><span>' + esc(f.label) +
      (f.required ? ' <em>*</em>' : '') + '</span>';
    var common = 'id="' + esc(id) + '" name="' + esc(f.name) + '" aria-label="' + esc(f.label) + '"';
    var ctrl;
    if (f.type === 'select') {
      ctrl = '<select ' + common + '>' + (f.options || []).map(function (o) {
        var v = Array.isArray(o) ? o[0] : o.value;
        var l = Array.isArray(o) ? o[1] : o.label;
        return '<option value="' + esc(v) + '"' + (String(v) === String(f.value) ? ' selected' : '') + '>' + esc(l) + '</option>';
      }).join('') + '</select>';
    } else if (f.type === 'textarea') {
      ctrl = '<textarea ' + common + ' rows="' + (f.rows || 3) + '" placeholder="' + esc(f.placeholder || '') + '">' + esc(f.value || '') + '</textarea>';
    } else if (f.type === 'checkbox') {
      ctrl = '<label class="ui-check"><input type="checkbox" ' + common + (f.value ? ' checked' : '') + '><span>' + esc(f.checkLabel || '') + '</span></label>';
    } else {
      ctrl = '<input ' + common + ' type="' + esc(f.type || 'text') + '" value="' + esc(f.value == null ? '' : f.value) + '"' +
        (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : '') +
        (f.min ? ' min="' + esc(f.min) + '"' : '') + (f.max ? ' max="' + esc(f.max) + '"' : '') +
        (f.maxlength ? ' maxlength="' + esc(f.maxlength) + '"' : '') +
        (f.list ? ' list="' + esc(f.list) + '" autocomplete="off"' : '') + '>';
    }
    return label + ctrl + (f.help ? '<small>' + esc(f.help) + '</small>' : '') + '<b class="ui-field-error" hidden></b></div>';
  }

  function form(opts) {
    opts = opts || {};
    var fields = opts.fields || [];
    return new Promise(function (resolve) {
      var m = modal({
        kicker: opts.kicker || '录入信息',
        title: opts.title || '填写表单',
        wide: opts.wide,
        body: '<form class="ui-form" novalidate>' + fields.map(fieldHtml).join('') +
          (opts.note ? '<p class="ui-note">' + esc(opts.note) + '</p>' : '') + '</form>',
        footer:
          '<button type="button" class="btn" data-ui="cancel">' + esc(opts.cancelText || '取消') + '</button>' +
          '<button type="button" class="btn btn-primary" data-ui="ok">' + esc(opts.submitText || '保存') + '</button>',
        onCancel: function () { resolve(null); }
      });
      var f = m.box.querySelector('form');
      function values() {
        var out = {};
        fields.forEach(function (def) {
          var el = f.elements[def.name];
          if (!el) return;
          out[def.name] = def.type === 'checkbox' ? el.checked : el.value.trim();
        });
        return out;
      }
      function submit() {
        var v = values();
        var bad = null;
        fields.forEach(function (def) {
          if (def.required && !String(v[def.name] || '').trim()) {
            setFieldError(f, def.name, '请填写「' + def.label + '」');
            if (!bad) bad = f.elements[def.name];
          }
        });
        if (opts.validate) {
          var msg = opts.validate(v);
          if (msg) {
            var first = fields[0] && f.elements[fields[0].name];
            setFieldError(f, fields[0] && fields[0].name, msg);
            if (first) first.focus();
            return;
          }
        }
        if (bad) { bad.focus(); return; }
        resolve(v);
        m.close();
      }
      m.box.querySelector('[data-ui="cancel"]').onclick = function () { resolve(null); m.close(); };
      m.box.querySelector('[data-ui="ok"]').onclick = submit;
      f.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); submit(); }
      });
      f.addEventListener('input', function (e) { clearFieldError(f, e.target.name); });
      setTimeout(function () { var first = f.querySelector('input,select,textarea'); if (first) { first.focus(); if (first.select) first.select(); } }, 40);
    });
  }

  function setFieldError(formEl, name, msg) {
    if (!formEl || !name) return;
    var el = formEl.elements[name];
    if (!el) return;
    var wrap = el.closest('.ui-field') || el.parentNode;
    var err = wrap && wrap.querySelector('.ui-field-error');
    if (err) { err.textContent = msg; err.hidden = false; }
    el.setAttribute('aria-invalid', 'true');
    el.classList.add('invalid');
  }
  function clearFieldError(formEl, name) {
    if (!formEl || !name) return;
    var el = formEl.elements[name];
    if (!el) return;
    var wrap = el.closest('.ui-field') || el.parentNode;
    var err = wrap && wrap.querySelector('.ui-field-error');
    if (err) err.hidden = true;
    el.removeAttribute('aria-invalid');
    el.classList.remove('invalid');
  }
  function clearFieldErrors(formEl) {
    if (!formEl) return;
    Array.prototype.forEach.call(formEl.querySelectorAll('.invalid'), function (el) { clearFieldError(formEl, el.name); });
  }

  // ─── Command palette ─────────────────────────────────────────
  function palette(opts) {
    opts = opts || {};
    var items = opts.items || [];
    return new Promise(function (resolve) {
      var m = modal({
        kicker: opts.kicker || '快速跳转',
        title: opts.title || '搜索与命令',
        wide: true,
        body:
          '<div class="ui-palette-search"><span aria-hidden="true">⌕</span>' +
          '<input id="ui-palette-input" type="search" autocomplete="off" placeholder="' + esc(opts.placeholder || '搜索服务、事项、页面…') + '"></div>' +
          '<div class="ui-palette-list" id="ui-palette-list"></div>' +
          '<div class="ui-palette-hint">↑↓ 选择 · Enter 打开 · Esc 关闭' + (opts.hint ? ' · ' + esc(opts.hint) : '') + '</div>',
        footer: null,
        onCancel: function () { resolve(null); }
      });
      var input = m.box.querySelector('#ui-palette-input');
      var list = m.box.querySelector('#ui-palette-list');
      var index = 0;
      var shown = [];

      function norm(s) { return String(s || '').toLowerCase(); }
      function draw() {
        var q = norm(input.value.trim());
        shown = items.filter(function (it) {
          return !q || norm([it.label, it.hint, it.group, it.keywords].join(' ')).indexOf(q) >= 0;
        }).slice(0, 40);
        index = Math.min(index, Math.max(0, shown.length - 1));
        if (!shown.length) {
          list.innerHTML = '<div class="ui-palette-empty">没有匹配结果，换个关键词试试。</div>';
          return;
        }
        var lastGroup = null;
        list.innerHTML = shown.map(function (it, i) {
          var head = it.group && it.group !== lastGroup ? '<div class="ui-palette-group">' + esc(it.group) + '</div>' : '';
          lastGroup = it.group;
          return head + '<button type="button" class="ui-palette-item' + (i === index ? ' active' : '') + '" data-i="' + i + '">' +
            '<span class="ui-palette-icon">' + esc(it.icon || '›') + '</span>' +
            '<span class="ui-palette-text"><strong>' + esc(it.label) + '</strong>' + (it.hint ? '<small>' + esc(it.hint) + '</small>' : '') + '</span>' +
            '<span class="ui-palette-arrow">↗</span></button>';
        }).join('');
        Array.prototype.forEach.call(list.querySelectorAll('.ui-palette-item'), function (b) {
          b.onclick = function () { pick(Number(b.dataset.i)); };
        });
        var active = list.querySelector('.ui-palette-item.active');
        if (active) active.scrollIntoView({ block: 'nearest' });
      }
      function pick(i) {
        var it = shown[i];
        resolve(it || null);
        m.close();
      }
      input.addEventListener('input', function () { index = 0; draw(); });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); index = Math.min(index + 1, shown.length - 1); draw(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); index = Math.max(index - 1, 0); draw(); }
        else if (e.key === 'Enter') { e.preventDefault(); pick(index); }
      });
      draw();
      setTimeout(function () { input.focus(); }, 40);
    });
  }

  // ─── Anchor menu (status picker etc.) ────────────────────────
  function menu(anchor, items, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      // Close any open menu through its own cancel path so its layer entry,
      // outside-click listener and pending promise are all released.
      var existing = document.querySelector('.ui-anchor-menu');
      if (existing) {
        var sameAnchor = existing._uiAnchor === anchor;
        if (existing._uiCancel) existing._uiCancel();
        else if (existing.parentNode) existing.parentNode.removeChild(existing);
        // A second click on the same cell toggles the menu closed.
        if (sameAnchor) { resolve(null); return; }
      }
      var el = document.createElement('div');
      el._uiAnchor = anchor;
      el.className = 'ui-anchor-menu';
      el.innerHTML = (opts.title ? '<div class="ui-anchor-title">' + esc(opts.title) + '</div>' : '') +
        items.map(function (it, i) {
          return '<button type="button" class="ui-anchor-item' + (it.tone ? ' tone-' + esc(it.tone) : '') + '" data-v="' + esc(it.value) + '" data-i="' + i + '">' +
            '<span class="ui-anchor-mark">' + esc(it.mark || '') + '</span>' +
            '<span>' + esc(it.label) + '</span>' +
            (it.hint ? '<small>' + esc(it.hint) + '</small>' : '') + '</button>';
        }).join('');
      root().appendChild(el);
      var r = anchor.getBoundingClientRect();
      var w = el.offsetWidth || 210;
      var left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
      var top = r.bottom + 6;
      if (top + el.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - el.offsetHeight - 6);
      el.style.left = left + 'px';
      el.style.top = top + 'px';
      requestAnimationFrame(function () { el.classList.add('show'); });

      var close = register(el, function () {
        document.removeEventListener('mousedown', outside, true);
      });
      el._uiCancel = function () { resolve(null); close(); };
      function outside(e) {
        if (!el.contains(e.target) && e.target !== anchor) { resolve(null); close(); }
      }
      setTimeout(function () { document.addEventListener('mousedown', outside, true); }, 0);
      Array.prototype.forEach.call(el.querySelectorAll('.ui-anchor-item'), function (b) {
        b.onclick = function () {
          resolve(items[Number(b.dataset.i)]);
          close();
        };
      });
    });
  }

  // ─── Clipboard ───────────────────────────────────────────────
  function copy(text) {
    var value = String(text == null ? '' : text);
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      return ok ? Promise.resolve(true) : Promise.reject(new Error('copy failed'));
    }
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(value).then(function () { return true; }, fallback);
    }
    return fallback();
  }

  window.AdminUI = {
    copy: copy,
    toast: toast,
    confirm: confirm,
    form: form,
    palette: palette,
    menu: menu,
    modal: modal,
    setFieldError: setFieldError,
    clearFieldError: clearFieldError,
    clearFieldErrors: clearFieldErrors,
    esc: esc,
    hasOpenLayers: function () { return layers.length > 0; }
  };
})();
