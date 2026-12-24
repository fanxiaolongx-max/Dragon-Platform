// 共享对话（首页 Dragon Claw）：右键对话「共享」→ 选择账号 / 常用群组 / 最近使用 → 发送邀请，底部可复制共享链接；
// 被邀请者登录后看到横幅（接受 / 拒绝 / 稍后），错过的在左下角消息中心里处理；接受后侧栏最上方出现可折叠的「共享对话」分类。
// 共享的只是上下文：之后每个人的新提问、文件和命令都在自己的账号与团队沙箱里执行。
// 后端：/api/shared-conversations（backend/models/shared-conversations.js）。后端还没有该接口时（未重启），入口全部隐藏。
(function () {
    'use strict';
    if (window.HomeSharedConversations) return;
    const API = '/api/shared-conversations';
    const LAN_API = '/api/lan-share';
    const PENDING_KEY = 'tools_pending_share';
    const LAN_PENDING_KEY = 'tools_pending_lan_share';
    const BANNER_KEY = 'tools_shared_banner_seen';
    const en = () => (window.ToolsI18n?.getLanguage?.() || localStorage.getItem('tools_lang') || '').startsWith('en');
    const L = (zh, english) => (en() ? english : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const toast = message => (window.showToast ? window.showToast(message) : console.info(message));
    const me = () => { try { return localStorage.getItem('tools_user') || ''; } catch { return ''; } };
    // 工号规范形式与后端 employee-id.js 一致：z00569258 与 00569258、dwx1545337 与 wx1545337 视为同一人
    const userKey = u => { const v = String(u || '').trim().toLowerCase(); const m = /^[a-z]?(wx\d{4,}|\d{4,})$/.exec(v); return m ? m[1] : v; };
    const same = (a, b) => userKey(a) === userKey(b);
    const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // 应用挂在网关子路径下时（数字人基座版 window.DH_BASE）：共享链接带上子路径；桌面版为空
    const appBase = () => String(window.DH_BASE || '').replace(/\/+$/, '');

    // 链接 /?share=<token>：先记下来（没登录时会被带去登录页），登录回到首页后再加入
    try {
        const url = new URL(location.href);
        const token = url.searchParams.get('share');
        if (token) {
            localStorage.setItem(PENDING_KEY, token);
            url.searchParams.delete('share');
            history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
        }
        // 内网直连共享：别人电脑上的落地页把链接带到本机桌面版 /?lanjoin=<链接>
        const lanLink = url.searchParams.get('lanjoin');
        if (lanLink) {
            localStorage.setItem(LAN_PENDING_KEY, lanLink);
            url.searchParams.delete('lanjoin');
            history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
        }
    } catch { /* 无痕模式 */ }

    const state = { lan: null, available: null, inbox: [], skillRequests: [], mine: [], bySession: new Map(), sessionDetails: new Map(), sessionFetching: new Set(), closedLocally: new Set(), accounts: null, groups: [], recent: { users: [], groups: [] }, host: null, banner: null, bannerQueue: [], dialog: null, syncing: false, timers: {} };

    async function api(method, path, body, base = API) {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        const url = `${base}${path}`;
        const startedAt = Date.now();
        let res;
        try {
            res = await fetch(url, { method, credentials: 'same-origin', cache: 'no-store', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
        } catch (err) {
            const diagnostics = {
                method,
                url,
                status: 0,
                statusText: '',
                durationMs: Date.now() - startedAt,
                requestId: '',
                contentType: '',
                code: 'NETWORK_ERROR',
                message: err?.message || String(err || 'Network error'),
                rawBody: '',
                timestamp: new Date().toISOString()
            };
            throw Object.assign(new Error(diagnostics.message), { status: 0, code: 'NETWORK_ERROR', diagnostics });
        }
        const rawText = await res.text().catch(() => '');
        let data = {};
        let parseError = '';
        if (rawText) {
            try {
                data = JSON.parse(rawText);
            } catch (err) {
                parseError = err?.message || 'Invalid JSON';
            }
        }
        const diagnostics = {
            method,
            url: res.url || url,
            status: res.status,
            statusText: res.statusText || '',
            durationMs: Date.now() - startedAt,
            requestId: res.headers?.get?.('x-request-id') || '',
            contentType: res.headers?.get?.('content-type') || '',
            code: data?.code || (parseError ? 'INVALID_JSON' : ''),
            message: data?.error || data?.message || parseError || `HTTP ${res.status}`,
            parseError,
            rawBody: rawText.slice(0, 4000),
            timestamp: new Date().toISOString()
        };
        if (!res.ok) throw Object.assign(new Error(diagnostics.message), { status: res.status, code: diagnostics.code, diagnostics });
        if (rawText && parseError) throw Object.assign(new Error(`Invalid JSON (${parseError})`), { status: res.status, code: 'INVALID_JSON', diagnostics });
        return data;
    }

    // ── 头像：账号首字 + 由账号算出的色相，深浅主题都清楚 ──
    function hue(name) { let h = 0; for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; }
    function avatar(name, label = name, size = '') {
        const text = String(label || name || '?').trim();
        const initial = /^[a-z0-9]/i.test(text) ? text.slice(0, 2).toUpperCase() : Array.from(text)[0] || '?';
        return `<span class="shc-avatar${size ? ` is-${size}` : ''}" style="--shc-h:${hue(name)}" aria-hidden="true">${esc(initial)}</span>`;
    }
    const icon = {
        share: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="12" cy="3.5" r="1.8"/><circle cx="4" cy="8" r="1.8"/><circle cx="12" cy="12.5" r="1.8"/><path d="M5.6 7.1 10.4 4.4M5.6 8.9l4.8 2.7"/></svg>',
        people: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="5.5" r="2.3"/><path d="M1.8 13.2c.5-2.3 2.2-3.6 4.2-3.6s3.7 1.3 4.2 3.6"/><path d="M10.6 3.4a2.2 2.2 0 0 1 0 4.2M11.6 9.8c1.4.4 2.3 1.6 2.6 3.4"/></svg>',
        link: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.7 9.3a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.9.9"/><path d="M9.3 6.7a2.6 2.6 0 0 0-3.7 0L3.4 8.9a2.6 2.6 0 0 0 3.7 3.7l.9-.9"/></svg>',
        check: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.4 3 3 6-6.4"/></svg>',
        clock: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><path d="M8 5v3.2l2 1.3"/></svg>',
        plus: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>',
        close: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7"/></svg>',
        search: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.3"/><path d="m10.2 10.2 3.3 3.3"/></svg>'
    };

    // ── 样式 ──
    function ensureStyle() {
        if (document.getElementById('sharedConversationsStyle')) return;
        const style = document.createElement('style');
        style.id = 'sharedConversationsStyle';
        style.textContent = `
.shc-ico svg,.shc-dialog svg,.shc-banner svg,.shc-inbox svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.35;stroke-linecap:round;stroke-linejoin:round;flex:none}
.shc-avatar{--shc-h:210;display:inline-grid;place-items:center;flex:none;width:26px;height:26px;border-radius:50%;font:600 11px/1 system-ui,-apple-system,sans-serif;letter-spacing:-.02em;color:hsl(var(--shc-h) 55% 32%);background:hsl(var(--shc-h) 70% 90%);box-shadow:inset 0 0 0 1px hsl(var(--shc-h) 40% 50% / .18)}
.shc-avatar.is-sm{width:20px;height:20px;font-size:9.5px}
.shc-sync{display:inline-flex;align-items:center;gap:6px;flex:none;margin-left:8px;padding:3px 9px 3px 8px;border-radius:999px;background:var(--v2-accent-soft,rgba(16,163,127,.1));color:var(--v2-accent,#10a37f);font-size:11px;font-weight:500;white-space:nowrap;animation:shcListIn .28s cubic-bezier(.2,.8,.2,1);transition:opacity .3s ease,transform .3s ease}.shc-sync.is-leaving{opacity:0;transform:translateY(-3px)}.shc-sync-bar{position:relative;width:34px;height:3px;border-radius:3px;background:color-mix(in srgb,currentColor 18%,transparent);overflow:hidden}.shc-sync-bar i{position:absolute;inset:0 auto 0 0;width:0;border-radius:inherit;background:currentColor;transition:width .45s cubic-bezier(.2,.8,.2,1)}.shc-sync:not(.is-done) .shc-sync-bar i::after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.7),transparent);animation:shcSyncSweep 1.2s linear infinite}@keyframes shcSyncSweep{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
.shc-presence{display:inline-flex;align-items:center;flex:none;position:relative;margin-left:2px;padding:6px 6px 6px 8px;animation:shcListIn .28s cubic-bezier(.2,.8,.2,1)}
.shc-presence.is-leaving{animation:shcListOut .2s ease forwards}
.shc-pv{--shc-h:210;position:relative;display:inline-grid;place-items:center;flex:none;width:24px;height:24px;margin-left:-4px;border-radius:50%;font:600 10px/1 system-ui,-apple-system,sans-serif;letter-spacing:-.03em;color:hsl(var(--shc-h) 55% 30%);background:hsl(var(--shc-h) 70% 89%);box-shadow:0 0 0 2px var(--v2-surface,#fff);transition:margin .22s cubic-bezier(.2,.8,.2,1),transform .22s cubic-bezier(.2,.8,.2,1)}
.shc-presence > .shc-pv:first-child{margin-left:0}
.shc-presence:hover > .shc-pv{margin-left:2px}
.shc-presence:hover > .shc-pv:first-child{margin-left:0}
.shc-pv.is-more{color:var(--v2-ink2,#4b5563);background:var(--v2-chip,#eef0f3);font-size:9.5px}
.shc-pv.is-asking{box-shadow:0 0 0 2px var(--v2-surface,#fff),0 0 0 3.5px var(--v2-accent,#10a37f);margin-right:5px}
.shc-pv.is-asking::after{content:"";position:absolute;right:-2px;bottom:-2px;width:8px;height:8px;border-radius:50%;background:var(--v2-accent,#10a37f);box-shadow:0 0 0 2px var(--v2-surface,#fff);animation:shcPulse 1.6s ease-in-out infinite}
@keyframes shcPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.55;transform:scale(.8)}}
.shc-pv.is-sm{width:20px;height:20px;margin:0;font-size:9px}
.shc-pv-pop{position:fixed;top:0;left:0;z-index:2700;min-width:200px;max-width:280px;padding:8px;border-radius:12px;background:var(--v2-surface,#fff);border:1px solid var(--v2-line,rgba(15,17,21,.1));box-shadow:0 14px 36px -14px rgba(15,17,21,.3);opacity:0;pointer-events:none;transform:translateY(-4px);transition:opacity .16s ease,transform .22s cubic-bezier(.2,.8,.2,1)}
.shc-presence > .shc-pv-pop{display:none}
.shc-pv-pop.show{opacity:1;pointer-events:auto;transform:none}
.shc-pv-pop b{display:block;font-size:11.5px;font-weight:600;color:var(--v2-ink3,#8a9099);padding:2px 4px 6px}
.shc-pv-row{display:flex;align-items:center;gap:8px;padding:5px 4px;border-radius:8px;font-size:12.5px}
.shc-pv-name{flex:1;min-width:0;color:var(--v2-ink,#1f2328);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.shc-pv-row em{font-style:normal;font-size:11.5px;color:var(--v2-ink3,#8a9099)}
.shc-pv-row em.is-asking{color:var(--v2-accent,#10a37f);font-weight:600}
html[data-theme="dark"] .shc-pv{color:hsl(var(--shc-h) 70% 84%);background:hsl(var(--shc-h) 35% 27%)}
html[data-theme="dark"] .shc-pv-pop{background:var(--v2-surface,#1f2126);border-color:rgba(255,255,255,.08)}
@media (prefers-reduced-motion:reduce){.shc-presence,.shc-pv,.shc-pv-pop,.shc-pv.is-asking::after{animation:none!important;transition:none!important}}
.shc-c-btn{position:relative}
.shc-c-btn svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.35;stroke-linecap:round;stroke-linejoin:round}
.shc-c-btn.has-count::after{content:attr(data-count);position:absolute;top:-3px;right:-4px;min-width:14px;height:14px;padding:0 3px;border-radius:7px;background:var(--v2-accent,#10a37f);color:#fff;font:600 9.5px/14px system-ui,sans-serif;text-align:center}
.dc-msg-tools:has(.shc-c-btn.has-count){opacity:1}
mark.shc-c-hl{background:linear-gradient(var(--c-bg),var(--c-bg));color:inherit;border-radius:3px;padding:0 1px;box-shadow:inset 0 -2px 0 var(--c-line);cursor:pointer;transition:background-color .2s ease,box-shadow .2s ease}
mark.shc-c-hl:hover{box-shadow:inset 0 -2px 0 var(--c-line),0 0 0 2px var(--c-bg)}
mark.shc-c-hl.is-multi{box-shadow:inset 0 -2px 0 var(--c-line),inset 0 -4px 0 color-mix(in srgb,var(--c-line) 45%,transparent)}
mark.shc-c-hl.is-new{animation:shcHlIn .9s cubic-bezier(.2,.8,.2,1)}
mark.shc-c-hl.is-flash{animation:shcHlFlash 1.4s ease}
@keyframes shcHlIn{from{background-size:0 100%;background-repeat:no-repeat}to{background-size:100% 100%}}
@keyframes shcHlFlash{0%,100%{box-shadow:inset 0 -2px 0 var(--c-line)}30%{box-shadow:inset 0 -2px 0 var(--c-line),0 0 0 5px var(--c-bg)}}
.shc-c-bar,.shc-c-card{position:fixed;z-index:2700;background:var(--v2-surface,#fff);color:var(--v2-ink,#1f2328);border:1px solid var(--v2-line,rgba(15,17,21,.1));border-radius:14px;box-shadow:0 18px 48px -16px rgba(15,17,21,.28),0 2px 8px rgba(15,17,21,.06);opacity:0;pointer-events:none;transform:translateY(6px) scale(.97);transform-origin:50% 100%;transition:opacity .18s ease,transform .26s cubic-bezier(.2,.9,.25,1.15)}
.shc-c-bar.is-below,.shc-c-card.is-below{transform:translateY(-6px) scale(.97);transform-origin:50% 0}
.shc-c-bar.show,.shc-c-card.show{opacity:1;pointer-events:auto;transform:none}
.shc-c-bar{padding:10px 10px 10px 12px}
.shc-c-bar-quote{font-size:12px;line-height:1.45;color:var(--v2-ink3,#8a9099);border-left:2px solid var(--v2-accent,#10a37f);padding-left:8px;margin-bottom:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.shc-c-bar-row,.shc-c-compose{display:flex;align-items:flex-end;gap:8px}
.shc-c-bar-row .shc-avatar{margin-bottom:6px}
.shc-c-bar textarea,.shc-c-compose textarea{flex:1;min-width:0;resize:none;border:1px solid var(--v2-line,#e5e7eb);border-radius:10px;padding:7px 10px;font:13px/1.5 inherit;font-family:inherit;color:inherit;background:var(--v2-bg,#fafafa);outline:none;max-height:160px;transition:border-color .15s ease,box-shadow .15s ease}
.shc-c-bar textarea:focus,.shc-c-compose textarea:focus{border-color:var(--v2-accent,#10a37f);box-shadow:0 0 0 3px color-mix(in srgb,var(--v2-accent,#10a37f) 16%,transparent)}
.shc-c-send{flex:none;width:32px;height:32px;border:0;border-radius:10px;display:grid;place-items:center;background:var(--v2-accent,#10a37f);color:#fff;cursor:pointer;transition:transform .15s ease,opacity .15s ease}
.shc-c-send:hover{transform:translateY(-1px)}
.shc-c-send:active{transform:scale(.94)}
.shc-c-send svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.is-busy .shc-c-send{opacity:.55;pointer-events:none}
.shc-c-card{padding:6px;max-height:min(360px,60vh);overflow:auto}
.shc-c-card .shc-c-item{padding:8px}
.shc-c-list{margin:8px 0 2px;max-width:720px;animation:shcListIn .25s cubic-bezier(.2,.8,.2,1)}
.shc-c-list > :is(.shc-c-expanded,.shc-c-compose){max-width:420px}
.dc-msg--user:has(> .shc-c-list){flex-wrap:wrap;row-gap:0}
.dc-msg--user > .shc-c-list{flex:0 0 100%;min-width:0;max-width:100%}
.dc-msg--user > .shc-c-list > *{box-sizing:border-box;max-width:360px;margin-left:auto}
.shc-c-chips{display:flex;flex-wrap:wrap;gap:6px}
.dc-msg--user > .shc-c-list > .shc-c-chips{max-width:min(78%,800px);justify-content:flex-end}
.shc-c-chip{box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;max-width:min(100%,170px);min-width:0;min-height:30px;padding:4px 8px 4px 5px;border:1px solid var(--v2-line-strong,#d8dee6);border-radius:999px;background:var(--v2-chip,#f1f5f9);color:var(--v2-ink2,#475467);font:inherit;font-size:12px;text-align:left;cursor:pointer;transition:background .18s ease,border-color .18s ease}
.shc-c-chip:hover,.shc-c-chip[aria-expanded="true"]{border-color:var(--c-line);background:color-mix(in srgb,var(--c-dot) 12%,var(--v2-chip,#f1f5f9))}
.shc-c-chip:focus-visible{outline:2px solid var(--v2-accent,#0d8461);outline-offset:2px}
.shc-c-chip .shc-avatar{width:18px;height:18px;font-size:9px}
.shc-c-chip b,.shc-c-chip-preview{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shc-c-chip b{flex:0 0 auto;max-width:8ch;font-weight:650;color:var(--v2-ink,#1f2328)}
.shc-c-chip-preview{min-width:0}
.shc-c-chip-quote{flex:none;color:var(--v2-ink2,#475467);font-weight:700}
.shc-c-chevron{flex:none;width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;transition:transform .26s ease}
.shc-c-chip[aria-expanded="true"] .shc-c-chevron{transform:rotate(180deg)}
.shc-c-expanded{display:grid;grid-template-rows:0fr;opacity:0;visibility:hidden;transition:grid-template-rows .26s cubic-bezier(.2,.8,.2,1),opacity .18s ease,visibility 0s linear .26s}
.shc-c-expanded.is-open{grid-template-rows:1fr;opacity:1;visibility:visible;transition-delay:0s}
.shc-c-expanded-inner{min-height:0;overflow:hidden}
.shc-c-expanded .shc-c-item{margin-top:6px;padding:9px 11px;border:1px solid var(--v2-line-strong,#d8dee6);background:var(--v2-chip,#f1f5f9)}
.shc-c-expanded .shc-c-text{max-height:min(40vh,280px);overflow:auto}
.shc-c-expanded .shc-c-del{opacity:1}
.shc-c-list.is-leaving{animation:shcListOut .22s ease forwards}
@keyframes shcListIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
@keyframes shcListOut{to{opacity:0;transform:translateY(-4px)}}
.shc-c-item{display:flex;gap:9px;align-items:flex-start;padding:7px 8px;border-radius:10px;text-align:left;transition:background-color .18s ease}
.shc-c-item:hover{background:var(--c-soft)}
.shc-c-chip.is-new{animation:shcItemIn .42s cubic-bezier(.2,.8,.2,1)}
@keyframes shcItemIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.shc-c-item .shc-avatar{margin-top:1px;box-shadow:0 0 0 2px var(--v2-surface,#fff),0 0 0 3.5px var(--c-dot)}
.shc-c-main{flex:1;min-width:0}
.shc-c-head{display:flex;align-items:baseline;gap:8px;font-size:12px;color:var(--v2-ink3,#8a9099)}
.shc-c-head b{font-weight:600;color:var(--v2-ink,#1f2328);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.shc-c-del{margin-left:auto;border:0;background:none;color:var(--v2-ink3,#8a9099);font-size:15px;line-height:1;cursor:pointer;opacity:0;transition:opacity .15s ease;padding:0 2px}
.shc-c-item:hover .shc-c-del,.shc-c-del:focus-visible{opacity:1}
.shc-c-quote{display:block;max-width:100%;margin:3px 0 2px;padding:1px 0 1px 8px;border:0;border-left:2px solid var(--c-dot);background:none;font:12px/1.45 inherit;font-family:inherit;color:var(--v2-ink3,#8a9099);text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
.shc-c-quote:hover{color:var(--v2-ink2,#4b5563)}
.shc-c-text{font-size:13.5px;line-height:1.55;color:var(--v2-ink2,#3b4048);white-space:pre-wrap;overflow-wrap:anywhere}
.shc-c-compose{padding:6px 4px 2px;animation:shcListIn .28s cubic-bezier(.2,.8,.2,1)}
html[data-theme="dark"] .shc-c-bar,html[data-theme="dark"] .shc-c-card{background:var(--v2-surface,#1f2126);border-color:rgba(255,255,255,.08);box-shadow:0 18px 48px -16px rgba(0,0,0,.6)}
@media (prefers-reduced-motion:reduce){.shc-c-bar,.shc-c-card,.shc-c-list,.shc-c-item,.shc-c-chip,.shc-c-expanded,.shc-c-chevron,mark.shc-c-hl{animation:none!important;transition:none!important}}
.shc-avatar.is-lg{width:34px;height:34px;font-size:13px}
html[data-theme="dark"] .shc-avatar{color:hsl(var(--shc-h) 70% 82%);background:hsl(var(--shc-h) 35% 26%)}
.shc-overlay{position:fixed;inset:0;z-index:2600;display:grid;place-items:center;padding:16px;background:rgba(15,17,21,.28);backdrop-filter:blur(2px);opacity:0;transition:opacity .2s ease}
.shc-overlay.show{opacity:1}
.shc-dialog{width:min(520px,100%);max-height:min(720px,calc(100vh - 32px));display:flex;flex-direction:column;background:var(--v2-bg,#fff);color:var(--v2-ink,#1f2328);border:1px solid var(--v2-line,#e7e7ea);border-radius:16px;box-shadow:0 24px 64px rgba(0,0,0,.18),0 2px 8px rgba(0,0,0,.06);transform:translateY(10px) scale(.97);transition:transform .26s cubic-bezier(.2,.9,.25,1.15);overflow:hidden}
.shc-overlay.show .shc-dialog{transform:none}
.shc-head{display:flex;align-items:flex-start;gap:12px;padding:18px 18px 10px}
.shc-head-ico{display:grid;place-items:center;width:34px;height:34px;border-radius:10px;background:color-mix(in srgb,var(--v2-accent,#10a37f) 12%,transparent);color:var(--v2-accent,#10a37f);flex:none}
.shc-head h3{margin:0;font-size:15.5px;font-weight:600}
.shc-head p{margin:3px 0 0;font-size:12.5px;color:var(--v2-ink3,#8a9099);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:360px}
.shc-head>div{flex:1;min-width:0}
.shc-x{border:0;background:transparent;color:var(--v2-ink3,#8a9099);padding:6px;border-radius:8px;cursor:pointer;display:grid;place-items:center}
.shc-x:hover{background:var(--v2-chip,#f2f2f4);color:var(--v2-ink,#1f2328)}
.shc-body{flex:1;min-height:0;overflow:auto;padding:4px 18px 12px}
.shc-picker{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-height:42px;padding:6px 10px;border:1px solid var(--v2-line-strong,#d6d6db);border-radius:12px;background:var(--v2-bg,#fff);transition:border-color .15s,box-shadow .15s;cursor:text}
.shc-picker:focus-within{border-color:var(--v2-accent,#10a37f);box-shadow:0 0 0 3px color-mix(in srgb,var(--v2-accent,#10a37f) 16%,transparent)}
.shc-picker>.shc-ico{color:var(--v2-ink3,#8a9099);display:flex}
.shc-picker input,.shc-picker input:focus,.shc-picker input:focus-visible{flex:1;min-width:120px;border:0!important;outline:0!important;box-shadow:none!important;background:transparent;color:inherit;font:inherit;font-size:13.5px;padding:4px 2px}
.shc-chip{display:inline-flex;align-items:center;gap:5px;max-width:180px;padding:2px 4px 2px 3px;border-radius:999px;background:var(--v2-chip,#f2f2f4);font-size:12.5px;animation:shcPop .2s cubic-bezier(.2,.9,.3,1.3)}
.shc-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shc-chip button{border:0;background:transparent;color:var(--v2-ink3,#8a9099);cursor:pointer;padding:2px;border-radius:50%;display:grid;place-items:center}
.shc-chip button:hover{background:var(--v2-line,#e7e7ea);color:var(--v2-ink,#1f2328)}
.shc-chip button svg{width:12px;height:12px}
@keyframes shcPop{from{opacity:0;transform:scale(.7)}to{opacity:1;transform:none}}
.shc-label{display:flex;align-items:center;gap:6px;margin:14px 0 7px;font-size:11.5px;font-weight:600;letter-spacing:.02em;color:var(--v2-ink3,#8a9099)}
.shc-label .shc-ico{display:flex}
.shc-label svg{width:13px;height:13px}
.shc-label em{font-style:normal;font-weight:500;margin-left:auto}
.shc-suggest{display:flex;flex-wrap:wrap;gap:6px}
.shc-pill{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:4px 10px 4px 4px;border:1px solid var(--v2-line,#e7e7ea);border-radius:999px;background:var(--v2-bg,#fff);color:inherit;font:inherit;font-size:12.5px;cursor:pointer;transition:background .15s,border-color .15s,transform .12s;animation:shcIn .24s ease both;animation-delay:calc(var(--i,0) * 22ms)}
.shc-pill:hover{background:var(--v2-chip,#f2f2f4)}
.shc-pill:active{transform:scale(.96)}
.shc-pill.is-on{border-color:color-mix(in srgb,var(--v2-accent,#10a37f) 55%,transparent);background:color-mix(in srgb,var(--v2-accent,#10a37f) 9%,var(--v2-bg,#fff))}
.shc-pill.is-group{padding-left:9px}
.shc-pill .shc-n{color:var(--v2-ink3,#8a9099);font-size:11.5px}
.shc-pill .shc-del{display:none;margin:-2px -4px -2px 0;padding:2px;border-radius:50%;color:var(--v2-ink3,#8a9099)}
.shc-pill:hover .shc-del{display:grid}
.shc-pill .shc-del:hover{background:var(--v2-line,#e7e7ea);color:var(--v2-danger,#ef4444)}
.shc-pill .shc-del svg{width:11px;height:11px}
.shc-pill.is-new{border-style:dashed;color:var(--v2-ink2,#4b5563);padding-left:8px}
@keyframes shcIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.shc-list{position:relative;max-height:236px;overflow:auto;margin:0 -6px;padding:2px 6px;border-radius:10px;scroll-behavior:smooth}
.shc-row{display:flex;align-items:center;gap:10px;width:100%;padding:7px 8px;border:0;border-radius:9px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;animation:shcIn .2s ease both;animation-delay:calc(var(--i,0) * 14ms)}
.shc-row:hover,.shc-row.is-active{background:var(--v2-hover,var(--v2-chip,#f2f2f4))}
.shc-row-text{flex:1;min-width:0;display:grid}
.shc-row-text b{font-weight:500;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shc-row-text small{font-size:11.5px;color:var(--v2-ink3,#8a9099);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shc-row mark{background:color-mix(in srgb,var(--v2-accent,#10a37f) 22%,transparent);color:inherit;border-radius:3px;padding:0 1px}
.shc-check{display:grid;place-items:center;width:18px;height:18px;border-radius:6px;border:1.5px solid var(--v2-line-strong,#d6d6db);color:#fff;flex:none;transition:background .15s,border-color .15s,transform .15s}
.shc-check svg{width:12px;height:12px;stroke-width:2;opacity:0;transform:scale(.6);transition:opacity .15s,transform .18s cubic-bezier(.2,.9,.3,1.4)}
.shc-row.is-on .shc-check{background:var(--v2-accent,#10a37f);border-color:var(--v2-accent,#10a37f)}
.shc-row.is-on .shc-check svg{opacity:1;transform:none}
.shc-row.is-member{cursor:default;opacity:.62}
.shc-tag{font-size:11px;padding:1px 7px;border-radius:999px;background:var(--v2-chip,#f2f2f4);color:var(--v2-ink2,#4b5563);flex:none}
.shc-tag.is-ok{color:var(--v2-accent,#10a37f);background:color-mix(in srgb,var(--v2-accent,#10a37f) 12%,transparent)}
.shc-empty{padding:18px 8px;text-align:center;font-size:12.5px;color:var(--v2-ink3,#8a9099)}
.shc-more{height:28px;display:grid;place-items:center;font-size:11.5px;color:var(--v2-ink3,#8a9099)}
.shc-newgroup{display:flex;gap:6px;margin-top:8px;animation:shcIn .2s ease}
.shc-newgroup input{flex:1;min-width:0;border:1px solid var(--v2-line-strong,#d6d6db);border-radius:9px;padding:6px 10px;background:var(--v2-bg,#fff);color:inherit;font:inherit;font-size:13px;outline:0}
.shc-newgroup input:focus{border-color:var(--v2-accent,#10a37f)}
.shc-members{display:grid;gap:2px}
.shc-member{display:flex;align-items:center;gap:9px;padding:5px 6px;border-radius:9px;font-size:13px}
.shc-member>span:nth-child(2){flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shc-member .shc-x{padding:3px;opacity:0;transition:opacity .15s}
.shc-member:hover .shc-x{opacity:1}
.shc-foot{border-top:1px solid var(--v2-line,#e7e7ea);padding:12px 18px 16px;background:color-mix(in srgb,var(--v2-chip,#f2f2f4) 45%,var(--v2-bg,#fff))}
.shc-link{display:flex;align-items:center;gap:8px;padding:5px 5px 5px 10px;border:1px solid var(--v2-line,#e7e7ea);border-radius:11px;background:var(--v2-bg,#fff)}
.shc-link>.shc-ico{color:var(--v2-ink3,#8a9099);display:flex}
.shc-link input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--v2-ink2,#4b5563);font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace;text-overflow:ellipsis}
.shc-link.is-error{border-color:color-mix(in srgb,var(--v2-danger,#ef4444) 45%,transparent);background:color-mix(in srgb,var(--v2-danger,#ef4444) 5%,var(--v2-bg,#fff))}
.shc-link.is-error>.shc-ico,.shc-link.is-error input{color:var(--v2-danger,#ef4444)}
.shc-lan-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:6px 2px 0;font-size:11.5px;color:var(--v2-ink3,#8a9099)}
.shc-lan-meta b{color:var(--v2-ink2,#4b5563);font-weight:600}
.shc-dot{width:7px;height:7px;border-radius:50%;background:var(--v2-ink3,#8a9099);display:inline-block;flex:none}
.shc-dot.is-on{background:var(--v2-accent,#10a37f)}
.shc-lan-join{display:flex;gap:6px;margin-top:8px}
.shc-scan{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:10px;border:1px solid var(--v2-line,#e5e7eb);border-radius:10px}
.shc-scan-qr{width:128px;height:128px;flex:none;display:grid;place-items:center;background:#fff;border-radius:8px;overflow:hidden;color:#6b7280;font-size:11.5px;text-align:center}
.shc-scan-qr img{width:100%;height:100%;object-fit:contain}
.shc-scan-qr pre{font:4px/1 monospace;color:#000;margin:0}
.shc-scan-body{flex:1 1 180px;min-width:0;font-size:12.5px;line-height:1.55;color:var(--v2-ink2,#4b5563)}
.shc-scan-body b{display:block;color:var(--v2-ink,#1f2328);font-size:13px;margin-bottom:4px}
.shc-scan-body .is-error{color:#d14343}
.shc-scan-actions{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap}
.shc-lan-join input{flex:1;min-width:0;border:1px solid var(--v2-line,#e7e7ea);border-radius:9px;padding:6px 9px;background:var(--v2-bg,#fff);color:var(--v2-ink,#1f2328);font:12px ui-monospace,SFMono-Regular,Menlo,monospace;outline:0}
.shc-lan-join input:focus{border-color:var(--v2-accent,#10a37f)}
.shc-hint{margin:7px 2px 0;font-size:11.5px;line-height:1.55;color:var(--v2-ink3,#8a9099)}
.shc-actions{display:flex;align-items:center;gap:8px;margin-top:12px}
.shc-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:0 14px;border:1px solid var(--v2-line-strong,#d6d6db);border-radius:9px;background:var(--v2-bg,#fff);color:var(--v2-ink,#1f2328);font:inherit;font-size:13px;cursor:pointer;transition:background .15s,transform .1s,filter .15s,opacity .15s;white-space:nowrap}
.shc-btn:hover{background:var(--v2-chip,#f2f2f4)}
.shc-btn:active{transform:scale(.97)}
.shc-btn:disabled{opacity:.45;cursor:default;transform:none}
.shc-btn.primary{background:var(--v2-accent,#10a37f);border-color:var(--v2-accent,#10a37f);color:#fff}
.shc-btn.primary:hover{filter:brightness(1.06)}
.shc-btn.ghost{border-color:transparent;background:transparent;color:var(--v2-ink2,#4b5563)}
.shc-btn.ghost:hover{background:var(--v2-chip,#f2f2f4)}
.shc-btn.danger{border-color:transparent;background:transparent;color:var(--v2-danger,#ef4444);padding:0 8px}
.shc-btn.danger:hover{background:color-mix(in srgb,var(--v2-danger,#ef4444) 9%,transparent)}
.shc-btn.sm{min-height:28px;padding:0 10px;font-size:12.5px}
.shc-btn.is-done{color:var(--v2-accent,#10a37f)}
.shc-spacer{flex:1}
.shc-count{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:rgba(255,255,255,.25);font-size:11px;font-weight:600}
@media (max-width:560px){.shc-overlay{align-items:end;padding:0}.shc-dialog{border-radius:16px 16px 0 0;max-height:92vh}.shc-head p{max-width:240px}}
.shc-banner{position:fixed;top:14px;left:50%;z-index:2550;width:min(460px,calc(100vw - 24px));display:flex;gap:12px;align-items:flex-start;padding:14px 14px 12px;border:1px solid var(--v2-line,#e7e7ea);border-radius:14px;background:var(--v2-bg,#fff);color:var(--v2-ink,#1f2328);box-shadow:0 18px 48px rgba(0,0,0,.16);transform:translate(-50%,-140%);transition:transform .38s cubic-bezier(.2,.9,.25,1.1)}
.shc-banner.show{transform:translate(-50%,0)}
.shc-banner-text{flex:1;min-width:0}
.shc-banner-text strong{display:block;font-size:13.5px;font-weight:600;line-height:1.4}
.shc-banner-text p{margin:3px 0 0;font-size:12px;color:var(--v2-ink3,#8a9099);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.shc-banner .shc-actions{margin-top:10px}
.shc-banner .shc-queue{margin-left:auto;font-size:11.5px;color:var(--v2-ink3,#8a9099)}
.shc-inbox{width:min(1060px,100% - 80px);margin:8px auto 4px}
.shc-inbox[hidden]{display:none}
.shc-inbox-head{display:flex;align-items:center;gap:8px;margin:10px 0 8px;font-size:12.5px;font-weight:500;color:var(--v2-ink3,#8a9099)}
.shc-inbox-head b{background:var(--v2-accent,#10a37f);color:#fff;border-radius:999px;padding:0 7px;font-size:11px;line-height:18px}
.shc-card{display:flex;gap:12px;align-items:center;border:1px solid color-mix(in srgb,var(--v2-accent,#10a37f) 28%,var(--v2-line,#e7e7ea));background:color-mix(in srgb,var(--v2-accent,#10a37f) 4%,var(--v2-bg,#fff));border-radius:12px;padding:12px;margin-bottom:10px;animation:shcIn .22s ease both;transition:opacity .25s,transform .25s}
.shc-card.is-leaving{opacity:0;transform:translateX(16px)}
.shc-card .shc-banner-text strong{font-weight:500}
.shc-card .shc-actions{margin:0;flex:none;flex-wrap:wrap}
@container dc-chat (max-width:640px){.shc-inbox{width:calc(100% - 24px)}.shc-card{flex-wrap:wrap;align-items:flex-start}.shc-card .shc-actions{width:100%;justify-content:flex-end}}
@media (max-width:700px){.shc-inbox{width:calc(100% - 32px)}.shc-card{flex-wrap:wrap;align-items:flex-start}.shc-card .shc-actions{width:100%;justify-content:flex-end}}
.dc-msg-author{display:flex;align-items:center;gap:6px;margin:0 0 5px;font-size:11.5px;color:var(--v2-ink3,#8a9099);animation:shcIn .2s ease}
.dc-msg--user .dc-msg-author{justify-content:flex-end}
.dc-msg-author b{font-weight:600;color:var(--v2-ink2,#4b5563)}
.dc-shared-busy-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:7px 12px;margin:4px 0 8px;background:color-mix(in srgb,var(--v2-accent,#10a37f) 8%,var(--v2-bg,#fff));border:1px solid color-mix(in srgb,var(--v2-accent,#10a37f) 25%,transparent);border-radius:10px;font-size:12.5px;color:var(--v2-ink,#1f2328);overflow-wrap:anywhere;animation:shcIn .2s ease}
.dc-shared-busy-bar .shc-live{width:7px;height:7px;border-radius:50%;background:var(--v2-accent,#10a37f);box-shadow:0 0 0 0 color-mix(in srgb,var(--v2-accent,#10a37f) 50%,transparent);animation:shcLive 1.4s ease-in-out infinite;flex:none}
.dc-msg[data-shc-live="ai"].is-streaming .dc-msg-author b::after{content:' · 实时同步中';font-weight:400;color:var(--v2-accent,#10a37f);font-size:11px}
.dc-shared-live-error{color:var(--v2-danger,#f04438);margin-top:6px}
.dc-msg-author .shc-avatar{width:18px;height:18px;font-size:9px}
.shc-thread-bar{position:relative;display:flex;align-items:center;gap:8px;width:fit-content;max-width:calc(100% - 24px);margin:0 auto 6px;padding:5px 6px 5px 10px;border:1px solid var(--v2-line,#e7e7ea);border-radius:999px;background:color-mix(in srgb,var(--v2-bg,#fff) 88%,transparent);backdrop-filter:blur(8px);font-size:12px;color:var(--v2-ink2,#4b5563);animation:shcIn .25s ease}
.shc-thread-bar .shc-stack{display:flex}
.shc-thread-bar .shc-stack .shc-avatar{width:20px;height:20px;font-size:9px;margin-left:-5px;box-shadow:0 0 0 2px var(--v2-bg,#fff)}
.shc-thread-bar .shc-stack .shc-avatar:first-child{margin-left:0}
.shc-thread-bar .shc-live{width:7px;height:7px;border-radius:50%;background:var(--v2-accent,#10a37f);box-shadow:0 0 0 0 color-mix(in srgb,var(--v2-accent,#10a37f) 50%,transparent);animation:shcLive 2.2s ease-in-out infinite}
@keyframes shcLive{0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--v2-accent,#10a37f) 45%,transparent)}50%{box-shadow:0 0 0 5px transparent}}
.shc-thread-bar button{border:0;background:transparent;color:inherit;font:inherit;font-size:12px;padding:3px 8px;border-radius:999px;cursor:pointer}
.shc-thread-bar button:hover{background:var(--v2-chip,#f2f2f4)}
.home-chat-shared-ico{display:inline-grid;place-items:center;width:16px;height:16px;flex:none;margin-right:6px;color:var(--v2-accent,#10a37f)}
.home-chat-shared-ico svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}
.home-chat-item.has-shared-unread .home-chat-title{font-weight:600}
.home-chat-item.has-shared-unread .home-chat-meta::before{content:'';display:inline-block;width:6px;height:6px;margin-right:6px;border-radius:50%;background:var(--v2-accent,#10a37f);vertical-align:middle}
.shc-card.is-skill{border-color:color-mix(in srgb,#f59e0b 36%,var(--v2-line,#e7e7ea));background:color-mix(in srgb,#f59e0b 6%,var(--v2-bg,#fff))}
.shc-cap-bar{flex:none;display:grid;grid-template-rows:0fr;width:min(860px,calc(100% - 24px));max-width:240px;margin:0 auto;border:1px solid color-mix(in srgb,var(--v2-accent,#10a37f) 28%,var(--v2-line,#e7e7ea));border-radius:999px;background:color-mix(in srgb,var(--v2-card,var(--v2-bg,#fff)) 94%,var(--v2-accent,#10a37f) 6%);box-shadow:0 8px 24px rgba(0,0,0,.12);font-size:12px;color:var(--v2-ink2,#4b5563);opacity:0;overflow:hidden;transform-origin:center top;transition:grid-template-rows .34s cubic-bezier(.22,1,.36,1),max-width .36s cubic-bezier(.22,1,.36,1),border-radius .34s cubic-bezier(.22,1,.36,1),opacity .24s ease,margin-top .3s ease}
.shc-cap-bar.is-open{grid-template-rows:1fr;max-width:min(860px,calc(100% - 24px));margin-top:8px;border-radius:14px;opacity:1}
.shc-cap-bar.is-closing{grid-template-rows:0fr;max-width:220px;margin-top:0;border-radius:999px;opacity:0;pointer-events:none}
.shc-cap-inner{min-height:0;display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:9px 12px}
body:not(.dc-chatting) .shc-cap-bar{display:none}
.shc-cap-title{font-weight:600;color:var(--v2-ink,#1f2328);display:inline-flex;align-items:center;gap:5px}
.shc-cap-item{display:inline-flex;flex-wrap:wrap;align-items:center;gap:6px;max-width:100%;padding:3px 8px;border-radius:999px;border:1px solid var(--v2-line,#e7e7ea);background:var(--v2-bg,#fff);overflow-wrap:anywhere}
.shc-cap-item code{font-size:11.5px;font-weight:600;color:var(--v2-ink,#1f2328)}
.shc-cap-note{font-size:11.5px;color:var(--v2-ink3,#8a9099)}
.shc-cap-close{margin-left:auto;width:24px;height:24px;border:0;border-radius:999px;background:transparent;color:var(--v2-ink3,#8a9099);font-size:15px;line-height:1;cursor:pointer;display:grid;place-items:center;flex:none;transition:background .15s,color .15s}
.shc-cap-close:hover{background:var(--v2-chip,#f2f2f4);color:var(--v2-ink,#1f2328)}
@media (prefers-reduced-motion: reduce){.shc-overlay,.shc-dialog,.shc-banner,.shc-card,.shc-row,.shc-pill,.shc-chip,.dc-msg-author,.shc-thread-bar,.shc-cap-bar{animation:none!important;transition:none!important}}
`;
        document.head.appendChild(style);
    }

    // ── 数据：可用性、邀请、Skill 审批、我的共享对话 ──
    function emit() {
        window.dispatchEvent(new CustomEvent('tools:shared-inbox', { detail: { total: count() } }));
    }
    function count() { return state.available ? (state.inbox.length + state.skillRequests.length) : 0; }

    async function refreshInbox() {
        try {
            const data = await api('GET', '/inbox');
            state.available = true;
            state.inbox = data.items || [];
            state.skillRequests = data.skillRequests || [];
        } catch (error) {
            if ([401, 403, 404].includes(error.status)) { state.available = false; state.inbox = []; state.skillRequests = []; }
        }
        emit();
        renderInbox();
        queueBanners();
    }

    async function refreshMine() {
        if (state.available === false) return;
        try {
            const data = await api('GET', '/mine');
            const before = JSON.stringify(state.mine.map(item => [item.sessionId, item.unread, item.members.length, item.title, item.status]));
            const oldTitles = new Map(state.mine.map(item => [item.sessionId, item.title]));
            state.mine = (data.items || []).filter(item => item && item.status === 'active' && !state.closedLocally.has(item.sessionId));
            state.bySession = new Map(state.mine.map(item => [item.sessionId, item]));
            for (const sid of [...state.sessionDetails.keys()]) {
                if (!state.bySession.has(sid)) state.sessionDetails.delete(sid);
            }
            if (JSON.stringify(state.mine.map(item => [item.sessionId, item.unread, item.members.length, item.title, item.status])) !== before) {
                window.dispatchEvent(new CustomEvent('home:conversation-list-changed', { detail: { source: 'mine' } }));
            }
            // 发起者改了名：服务端已把本地副本的列表名换成新标题，重新拉一次列表设置让侧栏显示新名字
            if (state.mine.some(item => oldTitles.has(item.sessionId) && oldTitles.get(item.sessionId) !== item.title)) window.HomeConversationList?.refresh?.();
            renderThreadBar();
        } catch { /* 保留旧列表 */ }
    }

    // ── 横幅：登录后收到的新邀请与私有 Skill 审批请求 ──
    function seenBanners() { try { return new Set(JSON.parse(sessionStorage.getItem(BANNER_KEY) || '[]')); } catch { return new Set(); } }
    function markBanner(id) { const seen = seenBanners(); seen.add(id); try { sessionStorage.setItem(BANNER_KEY, JSON.stringify([...seen].slice(-100))); } catch { /* ignore */ } }
    function queueBanners(force = []) {
        const seen = seenBanners();
        for (const item of state.inbox) {
            const key = item.shareId;
            if ((seen.has(key) && !force.includes(key)) || state.bannerQueue.some(row => row.key === key) || state.banner?.key === key) continue;
            state.bannerQueue.push({ kind: 'invite', key, item });
        }
        for (const req of state.skillRequests) {
            const key = `skill:${req.id}`;
            if ((seen.has(key) && !force.includes(key)) || state.bannerQueue.some(row => row.key === key) || state.banner?.key === key) continue;
            state.bannerQueue.push({ kind: 'skill', key, item: req });
        }
        if (!state.banner) showNextBanner();
    }
    function inviteLine(item) {
        return item.via === 'link'
            ? L(`通过链接打开了 ${item.ownerName} 共享的对话`, `You opened a conversation shared by ${item.ownerName}`)
            : L(`${item.invitedByName || item.ownerName} 邀请你加入共享对话`, `${item.invitedByName || item.ownerName} invited you to a shared conversation`);
    }
    function inviteMeta(item) {
        return [L(`${item.messageCount} 条消息`, `${item.messageCount} messages`), L(`${item.memberCount} 人已加入`, `${item.memberCount} joined`)].join(' · ');
    }
    function skillRequestLine(item) {
        return L(`${item.requestedByName || item.requestedBy} 申请在共享对话中使用你的私有技能`, `${item.requestedByName || item.requestedBy} requested access to your skill in shared chat`);
    }
    function skillRequestMeta(item) {
        return L(`@${item.skillId}（${item.skillName || item.skillId}） · 同意后仅共享给本对话成员`, `@${item.skillId} (${item.skillName || item.skillId}) · shared with chat members only`);
    }
    function showNextBanner() {
        const entry = state.bannerQueue.shift();
        if (!entry) return;
        const exists = entry.kind === 'skill'
            ? state.skillRequests.some(row => row.id === entry.item.id)
            : state.inbox.some(row => row.shareId === entry.item.shareId);
        if (!exists) { if (state.bannerQueue.length) showNextBanner(); return; }
        ensureStyle();
        markBanner(entry.key);
        const node = document.createElement('div');
        node.className = 'shc-banner';
        node.setAttribute('role', 'alertdialog');
        const item = entry.item;
        if (entry.kind === 'skill') {
            node.setAttribute('aria-label', L('私有技能授权申请', 'Skill access approval'));
            node.innerHTML = `${avatar(item.requestedBy, item.requestedByName, 'lg')}
                <div class="shc-banner-text"><strong>${esc(skillRequestLine(item))}</strong><p>「${esc(item.title || '')}」 · ${esc(skillRequestMeta(item))}</p>
                <div class="shc-actions"><button type="button" class="shc-btn primary sm" data-shc-skill-respond="approve">${esc(L('同意并共享', 'Approve & share'))}</button><button type="button" class="shc-btn sm" data-shc-skill-respond="reject">${esc(L('拒绝', 'Reject'))}</button><button type="button" class="shc-btn ghost sm" data-shc-later>${esc(L('稍后', 'Later'))}</button>${state.bannerQueue.length ? `<span class="shc-queue">${esc(L(`还有 ${state.bannerQueue.length} 个`, `${state.bannerQueue.length} more`))}</span>` : ''}</div></div>`;
        } else {
            node.setAttribute('aria-label', L('共享对话邀请', 'Shared conversation invite'));
            node.innerHTML = `${avatar(item.invitedBy || item.owner, item.invitedByName || item.ownerName, 'lg')}
                <div class="shc-banner-text"><strong>${esc(inviteLine(item))}</strong><p>「${esc(item.title)}」 · ${esc(inviteMeta(item))}</p>
                <div class="shc-actions"><button type="button" class="shc-btn primary sm" data-shc-respond="accept">${esc(L('接受并打开', 'Accept & open'))}</button><button type="button" class="shc-btn sm" data-shc-respond="decline">${esc(L('拒绝', 'Decline'))}</button><button type="button" class="shc-btn ghost sm" data-shc-later>${esc(L('稍后', 'Later'))}</button>${state.bannerQueue.length ? `<span class="shc-queue">${esc(L(`还有 ${state.bannerQueue.length} 个`, `${state.bannerQueue.length} more`))}</span>` : ''}</div></div>`;
        }
        document.body.appendChild(node);
        state.banner = { node, item, key: entry.key, kind: entry.kind };
        requestAnimationFrame(() => requestAnimationFrame(() => node.classList.add('show')));
        node.addEventListener('click', async event => {
            if (event.target.closest('[data-shc-later]')) { hideBanner(); toast(L('可以随时在左下角消息中心里处理', 'You can respond later from the message center')); return; }
            const skillBtn = event.target.closest('[data-shc-skill-respond]');
            if (skillBtn) {
                node.querySelectorAll('button').forEach(button => { button.disabled = true; });
                const ok = await respondSkill(item, skillBtn.dataset.shcSkillRespond);
                if (ok) hideBanner(); else node.querySelectorAll('button').forEach(button => { button.disabled = false; });
                return;
            }
            const respondBtn = event.target.closest('[data-shc-respond]');
            if (!respondBtn) return;
            node.querySelectorAll('button').forEach(button => { button.disabled = true; });
            const ok = await respond(item, respondBtn.dataset.shcRespond);
            if (ok) hideBanner(); else node.querySelectorAll('button').forEach(button => { button.disabled = false; });
        });
        clearTimeout(state.timers.banner);
        state.timers.banner = setTimeout(() => { if (state.banner?.node === node && !node.matches(':hover,:focus-within')) hideBanner(); }, 20000);
    }
    function hideBanner() {
        const current = state.banner;
        if (!current) return;
        state.banner = null;
        current.node.classList.remove('show');
        setTimeout(() => { current.node.remove(); showNextBanner(); }, reduced() ? 0 : 380);
    }

    async function respond(item, action) {
        try {
            const result = await api('POST', `/invites/${encodeURIComponent(item.shareId)}/respond`, { action });
            state.inbox = state.inbox.filter(row => row.shareId !== item.shareId);
            emit();
            renderInbox();
            if (action === 'accept' && result.sessionId) {
                state.closedLocally.delete(result.sessionId);
                await refreshMine();
                toast(L(`已加入共享对话「${item.title}」`, `Joined “${item.title}”`));
                window.dispatchEvent(new CustomEvent('tools:close-messages'));
                openSession(result.sessionId);
            } else if (action === 'decline') toast(L('已拒绝邀请', 'Invite declined'));
            else toast(L('已忽略，之后仍可通过共享链接加入', 'Ignored. You can still join from the link.'));
            return true;
        } catch (error) {
            toast(error.message);
            if (error.status === 404 || error.status === 409) { state.inbox = state.inbox.filter(row => row.shareId !== item.shareId); emit(); renderInbox(); return true; }
            return false;
        }
    }

    async function respondSkill(item, action) {
        try {
            const result = await api('POST', `/skill-requests/${encodeURIComponent(item.id)}/respond`, { action });
            state.skillRequests = state.skillRequests.filter(row => row.id !== item.id);
            state.sessionDetails.delete(item.sessionId);
            emit();
            renderInbox();
            if (currentSession()) await loadSessionDetails(currentSession(), true);
            window.DragonClawSkills?.refresh?.();
            if (action === 'approve') {
                toast(L(`已同意并在共享对话内授权 @${item.skillId}（覆盖 ${result.grantedCount || 1} 位成员）`, `Approved @${item.skillId} for shared chat members`));
            } else {
                toast(L(`已拒绝 @${item.skillId} 的共享授权申请`, `Declined @${item.skillId} access request`));
            }
            return true;
        } catch (error) {
            toast(error.message);
            if ([403, 404, 409].includes(error.status)) {
                state.skillRequests = state.skillRequests.filter(row => row.id !== item.id);
                emit();
                renderInbox();
                return true;
            }
            return false;
        }
    }

    function openSession(sessionId) {
        const go = () => window.DragonClaw?.openChat?.({ id: sessionId });
        if (window.DragonClaw?.openChat) go();
        else window.addEventListener('load', go, { once: true });
    }

    // ── 消息中心：顶部列出待处理的共享邀请与私有 Skill 授权审批 ──
    let inboxLimit = 3;
    function renderInto(host) {
        if (!host) return;
        ensureStyle();
        if (state.host !== host) {
            state.host = host;
            inboxLimit = 3;
            host.addEventListener('click', async event => {
                const lanJoinBtn = event.target.closest('[data-shc-lan-join]');
                if (lanJoinBtn) {
                    const input = host.querySelector('[data-shc-lan-input]');
                    const link = input?.value.trim();
                    if (!link) { input?.focus(); return; }
                    lanJoinBtn.disabled = true;
                    if (await joinLanLink(link) && input) input.value = '';
                    lanJoinBtn.disabled = false;
                    return;
                }
                if (event.target.closest('[data-shc-inbox-more]')) {
                    inboxLimit += 5;
                    renderInbox();
                    return;
                }
                const skillBtn = event.target.closest('[data-shc-skill-respond]');
                if (skillBtn) {
                    const card = skillBtn.closest('[data-request-id]');
                    const item = state.skillRequests.find(row => row.id === card?.dataset.requestId);
                    if (!item) return;
                    card.querySelectorAll('button').forEach(node => { node.disabled = true; });
                    card.classList.add('is-leaving');
                    if (!await respondSkill(item, skillBtn.dataset.shcSkillRespond)) {
                        card.classList.remove('is-leaving');
                        card.querySelectorAll('button').forEach(node => { node.disabled = false; });
                    }
                    return;
                }
                const button = event.target.closest('[data-shc-respond]');
                if (!button) return;
                const card = button.closest('[data-share-id]');
                const item = state.inbox.find(row => row.shareId === card?.dataset.shareId);
                if (!item) return;
                card.querySelectorAll('button').forEach(node => { node.disabled = true; });
                card.classList.add('is-leaving');
                if (!await respond(item, button.dataset.shcRespond)) { card.classList.remove('is-leaving'); card.querySelectorAll('button').forEach(node => { node.disabled = false; }); }
            });
        }
        renderInbox();
    }
    function renderInbox() {
        const host = state.host;
        if (!host?.isConnected) return;
        host.classList.add('shc-inbox');
        const lanJoin = state.lan?.available ? `<div class="shc-inbox-head"><span class="shc-ico">${icon.link}</span>${esc(L('通过内网链接加入共享对话', 'Join via intranet link'))}</div>
            <div class="shc-lan-join"><input type="text" data-shc-lan-input spellcheck="false" autocomplete="off" placeholder="http://10.x.x.x:3030/lan-share/…" aria-label="${esc(L('内网共享链接', 'Intranet share link'))}"><button type="button" class="shc-btn primary sm" data-shc-lan-join>${esc(L('加入', 'Join'))}</button></div>` : '';
        const hasAny = state.inbox.length > 0 || state.skillRequests.length > 0;
        host.hidden = !hasAny && !lanJoin;
        if (!hasAny && !lanJoin) { host.innerHTML = ''; return; }
        const inviteHtml = state.inbox.length ? `<div class="shc-inbox-head"><span class="shc-ico">${icon.people}</span>${esc(L('共享对话邀请', 'Shared conversation invites'))}<b>${state.inbox.length}</b></div>` + state.inbox.slice(0, inboxLimit).map((item, index) => `
            <div class="shc-card" data-share-id="${esc(item.shareId)}" style="animation-delay:${index * 30}ms">${avatar(item.invitedBy || item.owner, item.invitedByName || item.ownerName, 'lg')}
                <div class="shc-banner-text"><strong>「${esc(item.title)}」</strong><p>${esc(inviteLine(item))} · ${esc(inviteMeta(item))}</p></div>
                <div class="shc-actions"><button type="button" class="shc-btn primary sm" data-shc-respond="accept">${esc(L('接受', 'Accept'))}</button><button type="button" class="shc-btn sm" data-shc-respond="decline">${esc(L('拒绝', 'Decline'))}</button><button type="button" class="shc-btn ghost sm" data-shc-respond="ignore">${esc(L('忽略', 'Ignore'))}</button></div>
            </div>`).join('') : '';
        const skillHtml = state.skillRequests.length ? `<div class="shc-inbox-head"><span class="shc-ico">${icon.share}</span>${esc(L('私有技能授权审批', 'Private skill access requests'))}<b>${state.skillRequests.length}</b></div>` + state.skillRequests.slice(0, inboxLimit).map((item, index) => `
            <div class="shc-card is-skill" data-request-id="${esc(item.id)}" style="animation-delay:${index * 30}ms">${avatar(item.requestedBy, item.requestedByName, 'lg')}
                <div class="shc-banner-text"><strong>「${esc(item.title || '')}」 · @${esc(item.skillId)}（${esc(item.skillName || item.skillId)}）</strong><p>${esc(skillRequestLine(item))} · ${esc(L('同意后仅向本共享对话成员开放', 'Shared only with members of this conversation'))}</p></div>
                <div class="shc-actions"><button type="button" class="shc-btn primary sm" data-shc-skill-respond="approve">${esc(L('同意并共享', 'Approve'))}</button><button type="button" class="shc-btn sm" data-shc-skill-respond="reject">${esc(L('拒绝', 'Reject'))}</button></div>
            </div>`).join('') : '';
        const more = Math.max(state.inbox.length, state.skillRequests.length) > inboxLimit;
        const draft = host.querySelector('[data-shc-lan-input]')?.value || '';
        host.innerHTML = inviteHtml + skillHtml + (more ? `<button type="button" class="shc-btn sm" data-shc-inbox-more>${esc(L('查看更多待处理请求', 'Show more requests'))}</button>` : '') + lanJoin;
        const lanInput = host.querySelector('[data-shc-lan-input]');
        if (lanInput && draft) lanInput.value = draft;
    }

    // ── 共享链接加入 ──
    async function consumePendingLink() {
        let token = '';
        try { token = localStorage.getItem(PENDING_KEY) || ''; } catch { token = ''; }
        if (!token || !me() || state.available === false) return;
        try {
            const result = await api('POST', `/link/${encodeURIComponent(token)}`);
            try { localStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
            if (result.status === 'accepted' && result.sessionId) { await refreshMine(); openSession(result.sessionId); return; }
            await refreshInbox();
            queueBanners([result.shareId]);
        } catch (error) {
            if (error.status === 401) return; // 还没登录：留着，登录后再加入
            try { localStorage.removeItem(PENDING_KEY); } catch { /* ignore */ }
            window.AppDialog?.alert ? window.AppDialog.alert(error.message, { title: L('无法打开共享对话', 'Cannot open shared conversation'), tone: 'error' }) : toast(error.message);
        }
    }

    // ── 内网直连共享：用别人电脑上的链接加入 ──
    async function refreshLanStatus() {
        try { state.lan = await api('GET', '/status', undefined, LAN_API); } catch { state.lan = { available: false }; }
        renderInbox();
        return state.lan;
    }
    async function joinLanLink(link) {
        try {
            toast(L('正在连接共享者的电脑…', 'Connecting to the sharer’s computer…'));
            const result = await api('POST', '/join', { link }, LAN_API);
            await refreshMine();
            if (result.sessionId) openSession(result.sessionId);
            toast(result.own ? L('这是你自己发起的共享对话', 'This is your own shared conversation') : L('已加入内网共享对话', 'Joined the shared conversation'));
            return true;
        } catch (error) {
            if (error.status === 401) return false;
            window.AppDialog?.alert ? window.AppDialog.alert(error.message, { title: L('无法加入内网共享对话', 'Cannot join shared conversation'), tone: 'error' }) : toast(error.message);
            return false;
        }
    }
    async function consumePendingLanLink() {
        let link = '';
        try { link = localStorage.getItem(LAN_PENDING_KEY) || ''; } catch { link = ''; }
        if (!link || !me()) return;
        try { localStorage.removeItem(LAN_PENDING_KEY); } catch { /* ignore */ }
        await joinLanLink(link);
    }

    // ── 侧栏：共享对话分类 ──
    function isShared(sessionId) { return state.bySession.has(sessionId); }
    function info(sessionId) { return state.bySession.get(sessionId) || null; }
    function listItems() { return state.mine.slice(); }
    function rowIcon() { return `<span class="home-chat-shared-ico" title="${esc(L('共享对话', 'Shared conversation'))}">${icon.people}</span>`; }

    // ── 打开中的共享对话：顶部成员条 + 缺失能力与待审批栏 + 定时同步 ──
    function currentSession() { return window.DragonClaw?.isExternal?.() ? '' : (window.DragonClaw?.currentSessionId?.() || ''); }
    async function loadSessionDetails(sessionId, force = false) {
        if (!sessionId || !isShared(sessionId)) return null;
        if (!force && state.sessionDetails.has(sessionId)) return state.sessionDetails.get(sessionId);
        if (state.sessionFetching.has(sessionId)) return state.sessionDetails.get(sessionId) || null;
        state.sessionFetching.add(sessionId);
        try {
            const prevMissing = (state.sessionDetails.get(sessionId)?.missingCapabilities?.skills || []).length;
            const res = await api('GET', `/session/${encodeURIComponent(sessionId)}`);
            if (res?.share) {
                state.sessionDetails.set(sessionId, res.share);
                if (sessionId === currentSession()) refreshLanAuthors();
                const nextMissing = (res.share.missingCapabilities?.skills || []).length;
                if (prevMissing > nextMissing) window.DragonClawSkills?.refresh?.();
                renderThreadBar();
                return res.share;
            }
        } catch { /* ignore */ } finally { state.sessionFetching.delete(sessionId); }
        return null;
    }
    async function sendSkillRequest(sessionId, skillId) {
        const sid = sessionId || currentSession();
        if (!sid || !skillId) return null;
        const res = await api('POST', `/session/${encodeURIComponent(sid)}/skill-requests`, {
            skillId,
            linkBase: location.origin + appBase()
        });
        if (res?.share) state.sessionDetails.set(sid, res.share);
        if (res?.alreadyAvailable) {
            toast(L('该技能现已可用', 'Skill is already available'));
            window.DragonClawSkills?.refresh?.();
        } else if (res?.deduplicated) {
            toast(L('已存在待审批申请，请等待归属人确认', 'Approval request is already pending'));
        } else {
            toast(L('已向技能归属人发送授权申请', 'Sent skill authorization request to owner'));
        }
        renderThreadBar();
        return res;
    }

    async function promptSkillRequest(skillId, overrideMeta = null) {
        const sid = currentSession();
        if (!sid || !isShared(sid) || !skillId) return false;
        const cleanId = String(skillId).replace(/^@/, '').trim().toLowerCase();
        const detail = state.sessionDetails.get(sid) || await loadSessionDetails(sid);
        const found = (detail?.missingCapabilities?.skills || []).find(item => item.id === cleanId);
        const skill = found ? { ...overrideMeta, ...found } : overrideMeta;
        if (!skill) return false;
        const label = skill.name && skill.name !== skill.id ? `@${skill.id}（${skill.name}）` : `@${skill.id}`;
        const ownerLabel = skill.ownerName || skill.owner || L('平台管理员', 'Owner');
        if (skill.status === 'pending') {
            toast(L(`已向 ${ownerLabel} 提交了 ${label} 的使用申请，请等待审批`, `Pending approval for ${label} from ${ownerLabel}`));
            return false;
        }
        if (!skill.canRequest) {
            toast(L(`${label} 在当前共享对话中暂不可用（${skill.reason || '权限受限'}）`, `${label} is unavailable here`));
            return false;
        }
        const ok = window.AppDialog?.confirm
            ? await window.AppDialog.confirm(
                L(`当前共享对话需要使用私有技能 ${label}。是否向技能归属人「${ownerLabel}」发起授权申请？`, `This shared conversation uses private skill ${label}. Send an access request to ${ownerLabel}?`),
                { title: L('申请使用私有技能', 'Request private skill access'), confirmText: L('发送申请', 'Request access'), cancelText: L('暂不申请', 'Not now') }
            )
            : window.confirm(L(`是否向「${ownerLabel}」申请使用 ${label}？`, `Request access to ${label} from ${ownerLabel}?`));
        if (!ok) return false;
        try {
            await sendSkillRequest(sid, skill.id);
        } catch (error) {
            toast(error.message);
        }
        return false;
    }

    async function checkSkillBeforeSend(sessionId, text, { keptSkills = [] } = {}) {
        if (!sessionId || !isShared(sessionId)) return true;
        const detail = state.sessionDetails.get(sessionId) || await loadSessionDetails(sessionId);
        const missing = detail?.missingCapabilities?.skills || [];
        if (!missing.length) return true;
        const mentioned = new Set((Array.isArray(keptSkills) ? keptSkills : []).map(id => String(id || '').replace(/^@/, '').trim().toLowerCase()).filter(Boolean));
        for (const m of String(text || '').matchAll(/(?:^|[\s(（[【"'`])@([a-z][a-z0-9_-]{0,63})\b/gi)) {
            mentioned.add(String(m[1]).toLowerCase());
        }
        const hit = missing.find(item => mentioned.has(String(item.id || '').toLowerCase()));
        if (!hit) return true;
        return promptSkillRequest(hit.id, hit);
    }

    const dismissedCapSigs = new Set();
    function closeCapBar(capBar, sig) {
        if (!capBar || capBar.classList.contains('is-closing')) return;
        if (sig) dismissedCapSigs.add(sig);
        capBar.classList.remove('is-open');
        capBar.classList.add('is-closing');
        setTimeout(() => { if (capBar.classList.contains('is-closing')) capBar.remove(); }, reduced() ? 0 : 360);
    }

    function renderCapabilitiesBar(thread, sessionId, detail, bar) {
        const host = thread.parentElement || thread;
        let capBar = host.querySelector(':scope > .shc-cap-bar') || thread.querySelector(':scope > .shc-cap-bar');
        const pendingForMe = detail?.pendingSkillRequests || [];
        // 历史缺失能力仅在用户主动触发或调用对应技能时弹窗申请，平时不常驻顶栏打扰；仅归属人有待审批申请时显示审批卡
        if (!pendingForMe.length) { capBar?.remove(); return; }
        const capSig = JSON.stringify([sessionId, pendingForMe, en()]);
        if (dismissedCapSigs.has(capSig)) { capBar?.remove(); return; }
        ensureStyle();
        const created = !capBar;
        if (!capBar) {
            capBar = document.createElement('div');
            capBar.className = 'shc-cap-bar';
            capBar.addEventListener('click', async event => {
                if (event.target.closest('[data-shc-cap-close]')) {
                    closeCapBar(capBar, capBar.dataset.sig);
                    return;
                }
                const respBtn = event.target.closest('[data-shc-skill-respond]');
                if (respBtn) {
                    const card = respBtn.closest('[data-request-id]');
                    const cur = state.sessionDetails.get(currentSession());
                    const item = (cur?.pendingSkillRequests || []).find(row => row.id === card?.dataset.requestId)
                        || state.skillRequests.find(row => row.id === card?.dataset.requestId);
                    if (!item) return;
                    respBtn.disabled = true;
                    await respondSkill(item, respBtn.dataset.shcSkillRespond);
                }
            });
        }
        if (host === thread) { if (bar.nextElementSibling !== capBar) bar.after(capBar); }
        else if (capBar.parentElement !== host || capBar.nextElementSibling !== thread) { thread.before(capBar); }
        if (capBar.dataset.sig === capSig) return;
        capBar.dataset.sig = capSig;
        const ownerCards = pendingForMe.map(req => `
            <div class="shc-cap-item" data-request-id="${esc(req.id)}">
                <span>${esc(L(`${req.requestedByName || req.requestedBy} 申请使用`, `${req.requestedByName || req.requestedBy} requests`))} <code>@${esc(req.skillId)}</code></span>
                <button type="button" class="shc-btn primary sm" data-shc-skill-respond="approve">${esc(L('同意并共享', 'Approve'))}</button>
                <button type="button" class="shc-btn ghost sm" data-shc-skill-respond="reject">${esc(L('拒绝', 'Reject'))}</button>
            </div>`).join('');
        capBar.innerHTML = `<div class="shc-cap-inner"><span class="shc-cap-title">${esc(L('待我审批的技能共享', 'Pending skill approvals'))}</span>${ownerCards}<button type="button" class="shc-cap-close" data-shc-cap-close title="${esc(L('收起提示', 'Dismiss'))}" aria-label="${esc(L('收起提示', 'Dismiss'))}">×</button></div>`;
        if (created) {
            capBar.classList.remove('is-closing');
            requestAnimationFrame(() => requestAnimationFrame(() => capBar.classList.add('is-open')));
        } else {
            capBar.classList.remove('is-closing');
            capBar.classList.add('is-open');
        }
    }
    function renderThreadBar() {
        const thread = document.getElementById('dcThread');
        if (!thread) return;
        const sessionId = currentSession();
        const share = info(sessionId);
        const detail = state.sessionDetails.get(sessionId);
        const sharedWs = (share?.status === 'active') ? (share.sharedWorkspace || detail?.sharedWorkspace || null) : null;
        window.DragonClawWorkspace?.setSharedWorkspace?.(sharedWs);
        let bar = thread.querySelector(':scope > .shc-thread-bar');
        thread.classList.toggle('is-shared-thread', Boolean(share));
        if (!share) { bar?.remove(); thread.querySelector(':scope > .shc-cap-bar')?.remove(); thread.parentElement?.querySelector(':scope > .shc-cap-bar')?.remove(); return; }
        ensureStyle();
        if (!bar) { bar = document.createElement('div'); bar.className = 'shc-thread-bar'; thread.prepend(bar); bar.addEventListener('click', event => { if (event.target.closest('[data-shc-manage]')) openDialog({ sessionId: currentSession(), title: info(currentSession())?.title }); }); }
        else if (bar !== thread.firstElementChild) thread.prepend(bar);
        const joined = share.members.filter(member => member.status === 'accepted');
        const signature = JSON.stringify([share.id, joined.map(member => member.username), share.status, en()]);
        if (bar.dataset.sig !== signature) {
            bar.dataset.sig = signature;
            bar.innerHTML = `<span class="shc-live" aria-hidden="true"></span><span class="shc-stack">${joined.slice(0, 5).map(member => avatar(member.username, member.name, 'sm')).join('')}</span><span>${esc(share.status === 'active' ? L(`共享中 · ${joined.length} 人`, `Shared · ${joined.length}`) : L('已停止共享', 'Sharing stopped'))}</span>${share.status === 'active' ? `<button type="button" data-shc-manage>${esc(L('成员与邀请', 'Members'))}</button>` : ''}`;
        }
        if (!detail) loadSessionDetails(sessionId);
        renderCapabilitiesBar(thread, sessionId, detail, bar);
    }

    // 内网直连的作者 lan:<电脑>:<账号>：按那台电脑现在的显示名（WeLink 姓名（工号）或 账号（内网 IP））署名，不露内部编号
    function lanAuthorName(author, fallback) {
        if (!String(author || '').startsWith('lan:')) return fallback;
        const peer = String(author).split(':')[1];
        const hit = (state.sessionDetails.get(currentSession())?.members || []).find(member => member.username === `lan:${peer}`);
        return hit?.name && !hit.name.startsWith('lan:') ? hit.name : fallback;
    }
    function authorHtml(author, stored, isAi) {
        const lan = String(author || '').startsWith('lan:');
        const name = lanAuthorName(author, stored || (lan ? String(author).split(':').slice(2).join(':') : '') || author);
        const label = isAi ? L(`${name} 的 AI 回答`, `Answered for ${name}`) : name;
        return `${avatar(author, name)}<span><b>${esc(label)}</b>${!isAi && !lan && name !== author ? ` · ${esc(author)}` : ''}</span>`;
    }
    function decorateMessage(message, events) {
        const author = (Array.isArray(events) ? events : []).find(event => event?.type === 'shared_author');
        if (!author || !message || message.querySelector('.dc-msg-author')) return;
        ensureStyle();
        const node = document.createElement('div');
        node.className = 'dc-msg-author';
        node.dataset.shcAuthor = author.author || '';
        node.dataset.shcName = author.name || '';
        node.innerHTML = authorHtml(author.author, author.name, message.classList.contains('dc-msg--ai'));
        message.querySelector('.dc-msg-main')?.prepend(node);
    }
    /** 成员表到了 / 有人换了名字：已渲染的内网作者署名跟着更新 */
    function refreshLanAuthors() {
        for (const node of document.querySelectorAll('.dc-msg-author[data-shc-author^="lan:"]')) {
            const html = authorHtml(node.dataset.shcAuthor, node.dataset.shcName, Boolean(node.closest('.dc-msg--ai')));
            if (node.innerHTML !== html) node.innerHTML = html;
        }
    }
    // 共享对话里自己发的消息也标出账号，大家看到的是同一套署名
    function decorateOwn(thread) {
        if (!thread.classList.contains('is-shared-thread')) return;
        const mine = me();
        for (const message of thread.querySelectorAll('.dc-msg--user:not([data-shc-own])')) {
            message.dataset.shcOwn = '';
            if (message.querySelector('.dc-msg-author')) continue;
            const node = document.createElement('div');
            node.className = 'dc-msg-author';
            node.innerHTML = `<span><b>${esc(L('我', 'Me'))}</b> · ${esc(mine)}</span>${avatar(mine)}`;
            message.querySelector('.dc-msg-main')?.prepend(node);
        }
    }

    function handleSyncClose(sessionId, result) {
        if (liveSessionId === sessionId) disconnectLive();
        const firstTime = !state.closedLocally.has(sessionId);
        state.closedLocally.add(sessionId);
        state.sessionDetails.delete(sessionId);
        state.mine = state.mine.filter(item => item.sessionId !== sessionId);
        state.bySession.delete(sessionId);
        window.dispatchEvent(new CustomEvent('home:conversation-list-changed', { detail: { source: 'mine' } }));
        if (result?.revoked) {
            window.dispatchEvent(new CustomEvent('home:session-revoked', { detail: { sessionId } }));
        }
        renderThreadBar();
        refreshMine();
        if (firstTime) {
            toast(result?.revoked
                ? L('发起者已停止共享，该对话已收回', 'Sharing was stopped by the owner and this conversation has been removed')
                : L('发起者已停止共享，当前对话已转为各自独立对话', 'Sharing was stopped by the owner'));
        }
    }

    // ── 共享对话多端实时流监听（被共享者实时同步看回答） ──
    let liveAbort = null;
    let liveSessionId = '';
    let liveRetryTimer = null;
    let liveRetryDelay = 0;
    let liveRevokedSession = ''; // 被移出 / 共享已停止的对话：轮询不再自动重连，重新打开对话时（force）才再试

    // force：对话历史刚渲染完，重新连一次拿最新的追流内容（之前轮询提前连上时收到的可能被历史渲染覆盖）
    function connectLive(sessionId, force = false) {
        if (!sessionId || !isShared(sessionId)) {
            disconnectLive();
            return;
        }
        if (!force && liveSessionId === sessionId && liveAbort) return;
        if (!force && liveRevokedSession === sessionId) return;
        liveRevokedSession = '';
        disconnectLive();
        liveSessionId = sessionId;
        const controller = new AbortController();
        liveAbort = controller;
        let revoked = false;

        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        fetch(`${API}/session/${encodeURIComponent(sessionId)}/live`, {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                Accept: 'application/x-ndjson',
            },
            signal: controller.signal,
        }).then(async res => {
            if (res.status === 403 || res.status === 404) { revoked = true; return; }
            if (!res.ok || !res.body) return;
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            while (true) {
                const { value, done } = await reader.read();
                buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() || '';
                for (const line of lines) {
                    const raw = line.trim();
                    if (!raw) continue;
                    let event;
                    try { event = JSON.parse(raw); } catch { continue; }
                    liveAliveAt = Date.now();
                    if (event.type === 'ping') continue;
                    liveRetryDelay = 0;
                    if (event.type === 'appended') { syncSoon(); continue; }
                    if (event.type === 'revoked') { revoked = true; continue; }
                    if (event.type === 'comments') { refreshComments(true); continue; }
                    if (event.type === 'presence') { applyPresence(sessionId, event); continue; }
                    if (event.type === 'sync') { showSyncProgress(sessionId, event); continue; }
                    try { window.DragonClaw?.handleSharedLiveEvent?.(event); } catch {}
                    if (event.type === 'turn_ended' || event.type === 'stream_finish') syncSoon();
                }
                if (done) break;
            }
        }).catch(() => {}).finally(() => {
            // 只处理还是“当前连接”的这一条：被主动断开或已换成新连接的不管
            if (liveAbort !== controller) return;
            liveAbort = null;
            liveSessionId = '';
            clearPresence();
            // 连接断了：本地的“有人在提问”状态可能已经过时，交给 idle 收尾，再用落库消息对齐
            try { window.DragonClaw?.handleSharedLiveEvent?.({ type: 'turn_idle' }); } catch {}
            if (revoked) { liveRevokedSession = sessionId; syncActive(true); return; }
            // 服务重启、代理空闲断开等：退避重连（3s 起，最长 30s）
            liveRetryDelay = Math.min(30000, liveRetryDelay ? liveRetryDelay * 2 : 3000);
            clearTimeout(liveRetryTimer);
            liveRetryTimer = setTimeout(() => {
                liveRetryTimer = null;
                if (currentSession() === sessionId && isShared(sessionId) && !liveAbort) connectLive(sessionId);
            }, liveRetryDelay);
        });
    }

    function disconnectLive() {
        clearPresence();
        clearTimeout(liveRetryTimer);
        liveRetryTimer = null;
        if (liveAbort) {
            const controller = liveAbort;
            liveAbort = null;
            try { controller.abort(); } catch {}
        }
        liveSessionId = '';
    }

    // /live 最近还在收事件（含 15 秒一次的 ping）：实时通道健康，兜底轮询可以放慢
    let liveAliveAt = 0;
    const liveHealthy = sessionId => Boolean(liveAbort) && liveSessionId === sessionId && Date.now() - liveAliveAt < 40000;
    let syncSoonTimer = null;
    function syncSoon() {
        clearTimeout(syncSoonTimer);
        syncSoonTimer = setTimeout(() => syncActive(true), 300);
    }

    let lastSession = '';
    async function syncActive(force = false) {
        const sessionId = currentSession();
        if (sessionId !== lastSession) {
            lastSession = sessionId;
            renderThreadBar();
            if (sessionId && isShared(sessionId)) connectLive(sessionId);
            else disconnectLive();
        }
        renderPresence(); // 顶栏被重绘或换了对话：补上 / 收起在线头像
        if (state.syncing && force) state.syncAgain = true; // 正在同步时来了新通知：这一轮结束后再对齐一次
        if (!sessionId || !isShared(sessionId) || state.syncing || (document.hidden && !force)) return;
        refreshComments(); // /live 没连上时的兜底，内部 15 秒节流
        state.syncing = true;
        try {
            const askedAt = Date.now();
            const data = await api('POST', `/session/${encodeURIComponent(sessionId)}/sync`);
            if (data.result?.pulled || state.pendingAppend === sessionId) {
                state.pendingAppend = sessionId;
                if (await window.DragonClaw?.appendSharedMessages?.(sessionId)) state.pendingAppend = '';
            }
            if (data.result?.closed) {
                disconnectLive();
                handleSyncClose(sessionId, data.result);
                return;
            }
            // /live 没连上时的兜底：有人在提问就锁输入框；没人提问了就解锁并补拉落库消息
            const turn = data.result?.activeTurn;
            if (turn && !same(turn.by, me())) {
                window.DragonClaw?.handleSharedLiveEvent?.({ type: 'turn_busy', by: turn.by, name: turn.name, question: turn.question });
            } else if (!turn && 'activeTurn' in (data.result || {})) {
                window.DragonClaw?.handleSharedLiveEvent?.({ type: 'turn_idle', since: askedAt });
            }
            if (data.result?.pulled) {
                refreshMine();
                loadSessionDetails(sessionId, true);
            } else if (!state.sessionDetails.has(sessionId)) {
                loadSessionDetails(sessionId);
            }
            if (!liveAbort && isShared(sessionId)) connectLive(sessionId);
        } catch { /* 下次再试 */ } finally {
            state.syncing = false;
            if (state.syncAgain) { state.syncAgain = false; syncSoon(); }
        }
    }

    // ── 共享面板 ──
    function loadPinyin() {
        if (window.ToolsPinyinSearch) return Promise.resolve();
        return new Promise(resolve => {
            const script = document.createElement('script');
            script.src = './tp-static/frontend/js/shared/pinyin-search.js';
            script.onload = resolve; script.onerror = resolve;
            document.head.appendChild(script);
        });
    }
    function matches(account, query) {
        const q = query.trim().toLowerCase();
        if (!q) return true;
        return account.username.toLowerCase().includes(q) || account.name.toLowerCase().includes(q)
            || Boolean(window.ToolsPinyinSearch?.isPinyinQuery?.(q) && window.ToolsPinyinSearch.pinyinMatches(account.name, q));
    }
    function highlight(text, query) {
        const q = query.trim();
        const index = q ? String(text).toLowerCase().indexOf(q.toLowerCase()) : -1;
        if (index < 0) return esc(text);
        return `${esc(text.slice(0, index))}<mark>${esc(text.slice(index, index + q.length))}</mark>${esc(text.slice(index + q.length))}`;
    }

    // 对话标题里可能带附件链接 [名称](<路径>)：只保留名称
    const cleanTitle = value => String(value || '').replace(/\[([^\]]*)\]\(<[^>]*>\)/g, '$1').replace(/\s*\[[^\]]*$/, '').replace(/\s+/g, ' ').trim().slice(0, 160);
    async function openDialog({ sessionId, title = '' } = {}) {
        if (!sessionId) return;
        title = cleanTitle(title);
        if (state.available === false) return toast(L('当前服务还不支持共享对话，请升级或重启服务后再试', 'Sharing is not available on this server yet'));
        ensureStyle();
        closeDialog(true);
        const d = { sessionId, title, selected: new Map(), query: '', limit: 40, active: -1, share: null, busy: false, creatingGroup: false };
        state.dialog = d;
        const overlay = document.createElement('div');
        overlay.className = 'shc-overlay';
        overlay.innerHTML = `<div class="shc-dialog" role="dialog" aria-modal="true" aria-labelledby="shcTitle">
            <div class="shc-head"><span class="shc-head-ico">${icon.share}</span><div><h3 id="shcTitle">${esc(L('共享对话', 'Share conversation'))}</h3><p>${esc(title || L('当前对话', 'This conversation'))}</p></div><button type="button" class="shc-x" data-shc-close aria-label="${esc(L('关闭', 'Close'))}">${icon.close}</button></div>
            <div class="shc-body">
                <label class="shc-picker"><span class="shc-ico">${icon.search}</span><span class="shc-chips" style="display:contents"></span><input type="text" autocomplete="off" spellcheck="false" placeholder="${esc(L('输入账号名或姓名搜索（支持拼音）', 'Search accounts by name or pinyin'))}" aria-label="${esc(L('搜索账号', 'Search accounts'))}" role="combobox" aria-expanded="true" aria-controls="shcList"></label>
                <div class="shc-suggest-wrap"></div>
                <div class="shc-label"><span class="shc-ico">${icon.people}</span><span class="shc-list-title">${esc(L('全部账号', 'All accounts'))}</span><em class="shc-list-count"></em></div>
                <div class="shc-list" id="shcList" role="listbox" aria-multiselectable="true"><div class="shc-empty">${esc(L('正在加载账号…', 'Loading accounts…'))}</div></div>
                <div class="shc-members-wrap"></div>
            </div>
            <div class="shc-foot">
                <div class="shc-link"><span class="shc-ico">${icon.link}</span><input type="text" readonly value="${esc(L('正在读取共享状态…', 'Loading sharing status…'))}" aria-label="${esc(L('共享链接', 'Share link'))}"><button type="button" class="shc-btn sm" data-shc-copy disabled>${esc(L('复制链接', 'Copy link'))}</button></div>
                <div class="shc-lan-wrap" data-shc-lan hidden></div>
                <p class="shc-hint">${esc(L('对方点开链接、登录平台后即可接受共享。对话上下文、历史附件、工具生成的 HTML/文件及图片都会同步为对方可读的副本；之后的提问与生成各自在自己账号下执行，并实时互相可见。', 'Anyone with an account can open the link and accept after signing in. Conversation history, attachments, generated HTML/files and images sync as readable copies; new questions and edits run under each person’s own account and sync live.'))}</p>
                <div class="shc-actions"><span class="shc-leave"></span><span class="shc-spacer"></span><button type="button" class="shc-btn ghost" data-shc-close>${esc(L('取消', 'Cancel'))}</button><button type="button" class="shc-btn primary" data-shc-send disabled>${esc(L('发送邀请', 'Send invites'))}</button></div>
            </div></div>`;
        document.body.appendChild(overlay);
        d.overlay = overlay;
        d.input = overlay.querySelector('.shc-picker input');
        d.list = overlay.querySelector('.shc-list');
        if (state.lan?.available) overlay.querySelector('.shc-link').style.display = 'none'; // 内网可用：等内网链接一栏出来，不闪一下账号链接
        requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add('show')));
        setTimeout(() => d.input.focus({ preventScroll: true }), 60);
        bindDialog(d);
        loadPinyin().then(() => {
            if (state.dialog === d && d.query.trim()) renderList(d, true);
        });
        loadLan(d);
        const [accounts, groups, recent, current] = await Promise.allSettled([
            state.accounts ? Promise.resolve({ items: state.accounts }) : api('GET', '/accounts'),
            api('GET', '/groups'), api('GET', '/recent'),
            api('GET', `/session/${encodeURIComponent(sessionId)}`)
        ]);
        if (state.dialog !== d) return;
        if (accounts.status === 'fulfilled') state.accounts = accounts.value.items || [];
        if (groups.status === 'fulfilled') state.groups = groups.value.items || [];
        if (recent.status === 'fulfilled') state.recent = recent.value;
        if (current.status === 'fulfilled') {
            d.share = current.value.share?.status === 'active' ? current.value.share : null;
            d.ready = true;
            d.prepareError = '';
        } else {
            d.prepareError = current.reason?.message || L('读取共享状态失败', 'Could not load sharing status');
        }
        renderDialog(d);
        if (accounts.status === 'rejected') d.list.innerHTML = `<div class="shc-empty">${esc(accounts.reason?.message || L('账号列表加载失败', 'Could not load accounts'))}</div>`;
    }

    // ── 共享面板：内网直连链接（桌面版 + 内网） ──
    async function loadLan(d, refresh = false) {
        try {
            const info = await api('GET', `/session/${encodeURIComponent(d.sessionId)}${refresh ? '?refresh=1' : ''}`, undefined, LAN_API);
            if (state.dialog !== d) return;
            d.lanInfo = info;
        } catch { d.lanInfo = null; }
        if (state.dialog === d) { renderLan(d); renderMembers(d); }
    }
    function renderLan(d) {
        const host = d.overlay.querySelector('[data-shc-lan]');
        if (!host) return;
        const info = d.lanInfo;
        const lan = info?.lan;
        host.hidden = !(info?.available || lan);
        // 桌面版在内网：只给内网直连链接，不再显示本机 127.0.0.1 的账号邀请链接（对方打不开，多一行反而看不懂）
        const regular = d.overlay.querySelector('.shc-link:not(.is-lan)');
        if (regular) regular.style.display = host.hidden ? '' : 'none';
        const hint = d.overlay.querySelector('.shc-hint');
        if (hint) {
            if (!hint.dataset.accountHint) hint.dataset.accountHint = hint.textContent;
            hint.textContent = host.hidden ? hint.dataset.accountHint : L('同在公司内网的同事用自己的 Dragon Claw 桌面版打开这个链接即可加入，不需要在你的电脑上登录。之后大家的提问与回答经你的电脑实时互相同步；你的 IP 变了，已加入的成员会自动跟随。', 'Colleagues on the intranet open this link in their own Dragon Claw desktop app to join; no account on your PC is needed. Questions and answers sync live through your PC, and members follow automatically if your IP changes.');
        }
        if (host.hidden) { host.innerHTML = ''; return; }
        if (d.lanScan) { host.innerHTML = lanScanHtml(d); return; }
        const online = (lan?.members || []).filter(member => member.online).length;
        const hostMember = lan?.members?.find(member => member.host);
        const meta = lan
            ? `<span class="shc-dot is-on"></span><span>${esc(L('内网直连', 'Intranet'))} · ${lan.isHost ? `<b>${esc(L('本机主持', 'Hosted on this PC'))}</b>` : `${esc(L('当前主持', 'Host'))} <b>${esc(hostMember?.name || lan.hostName || '')}</b>`}${lan.isHost && !lan.isOrigin ? esc(L('（发起者离线，临时接任）', ' (standing in for the owner)')) : ''}</span><span>· ${esc(L(`${online}/${lan.members.length} 台电脑在线`, `${online}/${lan.members.length} online`))}</span>`
            : `<span class="shc-dot"></span><span>${esc(L(`检测到内网环境（${info.address}），可生成同事直接访问的内网链接`, `Intranet detected (${info.address}); create a direct link for colleagues`))}</span>`;
        host.innerHTML = `<div class="shc-link is-lan"><span class="shc-ico">${icon.people}</span><input type="text" readonly value="${esc(lan?.link || (d.lanCreating ? d.lanCreatingText || L('正在生成内网链接…', 'Creating intranet link…') : L('同事用桌面版打开即可加入，无需在本机登录', 'Colleagues open it in their desktop app; no account here needed')))}" aria-label="${esc(L('内网共享链接', 'Intranet share link'))}"><button type="button" class="shc-btn sm" data-shc-lan-copy ${d.lanCreating ? 'disabled' : ''}>${esc(lan?.link ? L('复制内网链接', 'Copy') : L('生成内网链接', 'Create link'))}</button></div>
            <div class="shc-lan-meta">${meta}</div>`;
    }
    // 生成内网链接前：本机从没扫码登录过 welink-cli 就推荐扫一下，同事看到的是姓名和工号；也可以跳过直接分享
    function lanScanHtml(d) {
        const scan = d.lanScan;
        const qr = scan.qrUrl ? `<img src="${esc(scan.qrUrl)}" alt="WeLink QR" draggable="false">`
            : scan.qrText ? `<pre>${esc(scan.qrText)}</pre>`
                : `<span>${esc(scan.phase === 'failed' ? L('未获取到二维码', 'No QR code') : L('正在获取二维码…', 'Loading QR code…'))}</span>`;
        const fallback = scan.id?.displayName || '';
        return `<div class="shc-scan"><div class="shc-scan-qr">${qr}</div><div class="shc-scan-body">
            <b>${esc(L('用手机 WeLink 扫码，同事看到的是你的姓名和工号', 'Scan with WeLink so colleagues see your name and employee ID'))}</b>
            <span>${esc(fallback ? L(`不扫码也能分享，内网里会显示为「${fallback}」。`, `You can share without scanning; you will appear as “${fallback}”.`) : L('不扫码也能分享。', 'You can share without scanning.'))}</span>
            <div class="${scan.phase === 'failed' ? 'is-error' : ''}">${esc(scan.text || '')}</div>
            <div class="shc-scan-actions">${scan.phase === 'failed' ? `<button type="button" class="shc-btn sm" data-shc-lan-scan>${esc(L('重新扫码', 'Try again'))}</button>` : ''}<button type="button" class="shc-btn sm${scan.phase === 'failed' ? '' : ' ghost'}" data-shc-lan-skip ${scan.phase === 'done' ? 'disabled' : ''}>${esc(L('跳过，直接分享', 'Skip and share'))}</button></div>
        </div></div>`;
    }
    async function startLanScan(d) {
        d.lanScan?.controller?.abort();
        const controller = new AbortController();
        const scan = d.lanScan = { ...(d.lanScan || {}), phase: 'running', text: L('正在连接 WeLink PC…', 'Connecting to WeLink PC…'), qrUrl: '', qrText: '', controller };
        renderLan(d);
        const fail = message => { scan.phase = 'failed'; scan.text = message; };
        try {
            const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
            const res = await fetch('/api/channels/welink-cli/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: '{}', signal: controller.signal });
            if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop();
                for (const line of lines) {
                    let msg;
                    try { msg = JSON.parse(line); } catch { continue; }
                    const ev = msg.event || {};
                    if (msg.type === 'done') { scan.phase = 'done'; scan.text = L('登录成功，正在生成内网链接…', 'Signed in. Creating the link…'); }
                    else if (msg.type === 'error') fail(msg.error || L('扫码登录未完成', 'Sign-in did not finish'));
                    else if (ev.type === 'qrcode') { scan.qrUrl = ev.url; scan.text = L('请用手机 WeLink 扫码登录', 'Scan with WeLink on your phone'); }
                    else if (ev.type === 'qrtext') { scan.qrText = ev.text; scan.text = L('请用手机 WeLink 扫码登录', 'Scan with WeLink on your phone'); }
                    else if (ev.type === 'scanned') scan.text = L('已扫码，请在手机上确认', 'Scanned. Confirm on your phone');
                    else if (ev.type === 'expired') fail(L('二维码已过期，请重新扫码', 'QR code expired. Try again'));
                }
                if (state.dialog === d && d.lanScan === scan) renderLan(d);
            }
            if (scan.phase === 'running') fail(L('扫码登录未完成', 'Sign-in did not finish'));
        } catch (error) {
            if (error.name === 'AbortError') return;
            fail(error.message);
        }
        if (state.dialog !== d || d.lanScan !== scan) return;
        if (scan.phase !== 'done') { renderLan(d); return; }
        renderLan(d);
        await api('GET', '/identity?refresh=1', undefined, LAN_API).catch(() => null);
        window.dispatchEvent(new CustomEvent('tools:welink-identity'));
        if (state.dialog !== d || d.lanScan !== scan) return;
        d.lanScan = null;
        createLanLink(d);
    }
    function skipLanScan(d) {
        d.lanScan?.controller?.abort();
        d.lanScan = null;
        createLanLink(d);
    }
    async function handleLanAction(d, button) {
        if (d.lanCreating) return;
        const lan = d.lanInfo?.lan;
        if (!lan?.link) {
            if (!d.identityChecked) {
                d.identityChecked = true;
                d.lanCreating = true;
                d.lanCreatingText = L('正在确认本机 WeLink 身份…', 'Checking WeLink identity…');
                renderLan(d);
                const id = await api('GET', '/identity', undefined, LAN_API).catch(() => null);
                d.lanCreating = false;
                d.lanCreatingText = '';
                if (state.dialog !== d) return;
                if (id?.recommendScan) { d.lanScan = { id }; startLanScan(d); return; }
            }
            return createLanLink(d);
        }
        // 每次复制前刷新一次：IP 变了会拿到新地址的链接
        await loadLan(d, true);
        const value = d.lanInfo?.lan?.link || lan.link;
        try { await navigator.clipboard.writeText(value); }
        catch { const input = d.overlay.querySelector('[data-shc-lan] input'); input.select(); document.execCommand?.('copy'); }
        const fresh = d.overlay.querySelector('[data-shc-lan-copy]');
        if (fresh) { fresh.classList.add('is-done'); fresh.innerHTML = `${icon.check}${esc(L('已复制', 'Copied'))}`; }
        clearTimeout(d.lanCopyTimer);
        d.lanCopyTimer = setTimeout(() => { if (state.dialog === d) renderLan(d); }, 1800);
    }
    async function createLanLink(d) {
        if (d.lanCreating) return;
        d.lanCreating = true;
        renderLan(d);
        try {
            const result = await api('POST', `/session/${encodeURIComponent(d.sessionId)}/link`, { title: d.title }, LAN_API);
            d.lanInfo = { ...(d.lanInfo || {}), available: true, lan: result.lan };
            state.closedLocally.delete(d.sessionId);
            const current = await api('GET', `/session/${encodeURIComponent(d.sessionId)}`).catch(() => null);
            if (current?.share?.status === 'active') d.share = current.share;
        } catch (error) {
            toast(error.message);
        } finally {
            d.lanCreating = false;
            if (state.dialog === d) renderDialog(d);
        }
    }
    function lanMember(d, username) {
        if (!String(username).startsWith('lan:')) return null;
        const peerId = String(username).split(':')[1];
        return d.lanInfo?.lan?.members?.find(member => member.peerId === peerId) || null;
    }

    function memberStatus(username, d) { return d.share?.members?.find(member => member.username === username && ['accepted', 'pending'].includes(member.status))?.status || ''; }

    function renderDialog(d) {
        renderLan(d);
        renderChips(d);
        renderSuggest(d);
        renderList(d);
        renderMembers(d);
        renderLink(d);
        const leave = d.overlay.querySelector('.shc-leave');
        leave.innerHTML = d.share ? `<button type="button" class="shc-btn danger sm" data-shc-leave>${esc(d.share.isOwner ? L('停止共享', 'Stop sharing') : L('退出共享', 'Leave'))}</button>` : '';
        updateSend(d);
    }
    function renderLink(d) {
        const linkBox = d.overlay.querySelector('.shc-link');
        const input = linkBox.querySelector('input');
        const button = linkBox.querySelector('[data-shc-copy]');
        const link = d.share?.link;
        const error = link || d.creatingLink ? '' : d.prepareError;
        linkBox.classList.toggle('is-error', Boolean(error));
        if (link) input.value = new URL(appBase() + link, location.origin).href;
        else if (d.creatingLink) input.value = L('正在生成共享链接…', 'Generating link…');
        else input.value = error || L('尚未生成共享链接', 'No share link yet');
        clearTimeout(d.copyTimer);
        button.classList.remove('is-done');
        button.textContent = link ? L('复制链接', 'Copy link') : L('生成链接', 'Generate link');
        button.disabled = !d.ready || d.creatingLink || (!link && d.busy);
    }
    function updateSend(d) {
        const button = d.overlay.querySelector('[data-shc-send]');
        const n = d.selected.size;
        button.disabled = !n || d.busy || d.creatingLink || !d.ready;
        button.title = !d.share && d.prepareError ? d.prepareError : '';
        button.innerHTML = `${esc(d.busy ? L('正在发送…', 'Sending…') : L('发送邀请', 'Send invites'))}${n && !d.busy ? ` <span class="shc-count">${n}</span>` : ''}`;
    }
    function renderChips(d) {
        const host = d.overlay.querySelector('.shc-chips');
        const existing = new Set([...host.querySelectorAll('[data-chip]')].map(node => node.dataset.chip));
        host.innerHTML = [...d.selected.values()].map(account => `<span class="shc-chip" data-chip="${esc(account.username)}"${existing.has(account.username) ? ' style="animation:none"' : ''}>${avatar(account.username, account.name, 'sm')}<span>${esc(account.name)}</span><button type="button" data-shc-unpick="${esc(account.username)}" aria-label="${esc(L(`移除 ${account.name}`, `Remove ${account.name}`))}">${icon.close}</button></span>`).join('');
    }
    function accountOf(username) {
        return state.accounts?.find(account => account.username === username) || null;
    }
    function renderSuggest(d) {
        const host = d.overlay.querySelector('.shc-suggest-wrap');
        if (d.query.trim()) { host.innerHTML = ''; return; }
        const users = (state.recent.users || []).filter(user => accountOf(user.username) && !memberStatus(user.username, d));
        const recentGroups = state.recent.groups || [];
        const otherGroups = state.groups.filter(group => !recentGroups.some(row => row.id === group.id));
        let i = 0;
        const groupPill = group => `<button type="button" class="shc-pill is-group${group.members.every(name => d.selected.has(name) || memberStatus(name, d)) ? ' is-on' : ''}" data-shc-group="${esc(group.id)}" style="--i:${i++}" title="${esc(group.members.map(name => accountOf(name)?.name || name).join('、'))}"><span class="shc-ico">${icon.people}</span><span>${esc(group.name)}</span><span class="shc-n">${group.members.length}</span><span class="shc-del" data-shc-delgroup="${esc(group.id)}" role="button" aria-label="${esc(L('删除群组', 'Delete group'))}">${icon.close}</span></button>`;
        const parts = [];
        if (users.length || recentGroups.length) {
            parts.push(`<div class="shc-label"><span class="shc-ico">${icon.clock}</span>${esc(L('最近共享过', 'Recently shared with'))}</div><div class="shc-suggest">${recentGroups.map(groupPill).join('')}${users.map(user => { const account = accountOf(user.username); return `<button type="button" class="shc-pill${d.selected.has(user.username) ? ' is-on' : ''}" data-shc-pick="${esc(user.username)}" style="--i:${i++}">${avatar(user.username, account.name, 'sm')}<span>${esc(account.name)}</span></button>`; }).join('')}</div>`);
        }
        parts.push(`<div class="shc-label"><span class="shc-ico">${icon.people}</span>${esc(L('常用群组', 'Saved groups'))}</div><div class="shc-suggest">${otherGroups.map(groupPill).join('')}<button type="button" class="shc-pill is-new" data-shc-newgroup style="--i:${i++}"><span class="shc-ico">${icon.plus}</span><span>${esc(d.selected.size ? L(`把已选的 ${d.selected.size} 人存为群组`, `Save ${d.selected.size} selected as group`) : L('新建群组（先勾选成员）', 'New group (select people first)'))}</span></button></div>`);
        if (d.creatingGroup) parts.push(`<div class="shc-newgroup"><input type="text" maxlength="40" placeholder="${esc(L('群组名称，如「北美研发」', 'Group name'))}" data-shc-groupname><button type="button" class="shc-btn primary sm" data-shc-savegroup>${esc(L('保存', 'Save'))}</button><button type="button" class="shc-btn ghost sm" data-shc-cancelgroup>${esc(L('取消', 'Cancel'))}</button></div>`);
        host.innerHTML = parts.join('');
        if (d.creatingGroup) setTimeout(() => host.querySelector('[data-shc-groupname]')?.focus(), 30);
    }
    function filtered(d) {
        const list = (state.accounts || []).filter(account => matches(account, d.query));
        // 搜索时：精确 / 前缀命中排前面；不搜索时：最近用过的排前面
        const q = d.query.trim().toLowerCase();
        const recentRank = new Map((state.recent.users || []).map((user, index) => [user.username, index]));
        return list.sort((a, b) => {
            if (q) {
                const rank = account => (account.username.toLowerCase() === q || account.name.toLowerCase() === q ? 0 : account.username.toLowerCase().startsWith(q) || account.name.toLowerCase().startsWith(q) ? 1 : 2);
                return rank(a) - rank(b) || a.username.localeCompare(b.username, undefined, { numeric: true });
            }
            return (recentRank.has(a.username) ? recentRank.get(a.username) : 999) - (recentRank.has(b.username) ? recentRank.get(b.username) : 999) || a.username.localeCompare(b.username, undefined, { numeric: true });
        });
    }
    function renderList(d, keepScroll = false) {
        if (!state.accounts) return;
        const rows = filtered(d);
        d.rows = rows;
        const top = d.list.scrollTop;
        d.overlay.querySelector('.shc-list-title').textContent = d.query.trim() ? L('搜索结果', 'Results') : L('全部账号', 'All accounts');
        d.overlay.querySelector('.shc-list-count').textContent = rows.length ? L(`${rows.length} 个`, `${rows.length}`) : '';
        if (!rows.length) { d.list.innerHTML = `<div class="shc-empty">${esc(d.query ? L('没有匹配的账号', 'No matching accounts') : L('平台上还没有其他账号', 'No other accounts yet'))}</div>`; return; }
        const shown = rows.slice(0, d.limit);
        d.list.innerHTML = shown.map((account, index) => {
            const status = memberStatus(account.username, d);
            const on = d.selected.has(account.username);
            return `<button type="button" class="shc-row${on ? ' is-on' : ''}${status ? ' is-member' : ''}${index === d.active ? ' is-active' : ''}" role="option" aria-selected="${on}" data-shc-row="${esc(account.username)}" style="--i:${keepScroll ? 0 : Math.min(index, 12)}"${status ? ' aria-disabled="true"' : ''}>
                ${avatar(account.username, account.name)}<span class="shc-row-text"><b>${highlight(account.name, d.query)}</b><small>${highlight(account.username, d.query)}</small></span>
                ${status ? `<span class="shc-tag${status === 'accepted' ? ' is-ok' : ''}">${esc(status === 'accepted' ? L('已加入', 'Joined') : L('待接受', 'Pending'))}</span>` : `<span class="shc-check">${icon.check}</span>`}</button>`;
        }).join('') + (rows.length > shown.length ? `<div class="shc-more" data-shc-more>${esc(L('继续下滑加载更多…', 'Scroll for more…'))}</div>` : '');
        if (keepScroll) d.list.scrollTop = top;
    }
    function renderMembers(d) {
        const host = d.overlay.querySelector('.shc-members-wrap');
        const members = (d.share?.members || []).filter(member => ['accepted', 'pending'].includes(member.status));
        if (members.length < 2 && !members.some(member => member.username !== me())) { host.innerHTML = ''; return; }
        // 内网直连：自己也按内网里的显示名（WeLink 姓名（工号）或 账号（IP））显示，和别人电脑上看到的一致
        const lanSelf = d.lanInfo?.lan?.members?.find(member => member.self);
        const nameOf = member => (member.username === me() && lanSelf?.name) || member.name;
        host.innerHTML = `<div class="shc-label"><span class="shc-ico">${icon.share}</span>${esc(L('共享成员', 'Members'))}<em>${members.length}</em></div><div class="shc-members">${members.map(member => `<div class="shc-member">${avatar(member.username, nameOf(member), 'sm')}<span>${esc(nameOf(member))}${member.username === me() ? ` <span class="shc-n">(${esc(L('我', 'me'))})</span>` : ''}</span><span class="shc-tag${member.status === 'accepted' ? ' is-ok' : ''}">${esc(member.role === 'owner' ? L('发起者', 'Owner') : member.status === 'accepted' ? L('已加入', 'Joined') : L('待接受', 'Pending'))}</span>${lanMember(d, member.username) ? `<span class="shc-tag" title="${esc(lanMember(d, member.username).url || '')}"><span class="shc-dot${lanMember(d, member.username).online ? ' is-on' : ''}"></span> ${esc(lanMember(d, member.username).host ? L('主持', 'Host') : lanMember(d, member.username).online ? L('在线', 'Online') : L('离线', 'Offline'))}</span>` : ''}${d.share.isOwner && member.username !== me() ? `<button type="button" class="shc-x" data-shc-remove="${esc(member.username)}" aria-label="${esc(L('移除', 'Remove'))}">${icon.close}</button>` : ''}</div>`).join('')}</div>`;
    }

    function toggle(d, username, force) {
        const account = accountOf(username);
        if (!account || memberStatus(username, d)) return;
        const on = force ?? !d.selected.has(username);
        if (on) d.selected.set(username, account); else d.selected.delete(username);
    }

    function bindDialog(d) {
        const { overlay } = d;
        overlay.addEventListener('mousedown', event => { if (event.target === overlay) d.backdrop = true; });
        overlay.addEventListener('click', async event => {
            if (event.target === overlay && d.backdrop) return closeDialog();
            d.backdrop = false;
            const target = event.target;
            if (target.closest('[data-shc-close]')) return closeDialog();
            const delGroup = target.closest('[data-shc-delgroup]');
            if (delGroup) {
                event.stopPropagation();
                const group = state.groups.find(row => row.id === delGroup.dataset.shcDelgroup);
                const ok = window.AppDialog?.confirm ? await window.AppDialog.confirm(L(`删除常用群组「${group?.name || ''}」？不影响已发出的邀请。`, `Delete group “${group?.name || ''}”?`), { title: L('删除群组', 'Delete group'), confirmText: L('删除', 'Delete'), tone: 'danger' }) : true;
                if (!ok) return;
                await api('DELETE', `/groups/${encodeURIComponent(delGroup.dataset.shcDelgroup)}`).catch(error => toast(error.message));
                state.groups = state.groups.filter(row => row.id !== delGroup.dataset.shcDelgroup);
                state.recent.groups = (state.recent.groups || []).filter(row => row.id !== delGroup.dataset.shcDelgroup);
                return renderSuggest(d);
            }
            const row = target.closest('[data-shc-row]');
            if (row) { toggle(d, row.dataset.shcRow); renderChips(d); renderSuggest(d); renderList(d, true); updateSend(d); d.input.focus({ preventScroll: true }); return; }
            const pick = target.closest('[data-shc-pick]');
            if (pick) { toggle(d, pick.dataset.shcPick); renderChips(d); renderSuggest(d); renderList(d, true); updateSend(d); return; }
            const unpick = target.closest('[data-shc-unpick]');
            if (unpick) { event.preventDefault(); toggle(d, unpick.dataset.shcUnpick, false); renderChips(d); renderSuggest(d); renderList(d, true); updateSend(d); d.input.focus(); return; }
            const group = target.closest('[data-shc-group]');
            if (group) {
                const item = state.groups.find(row => row.id === group.dataset.shcGroup) || (state.recent.groups || []).find(row => row.id === group.dataset.shcGroup);
                if (!item) return;
                const all = item.members.filter(name => accountOf(name) && !memberStatus(name, d));
                const on = !all.every(name => d.selected.has(name));
                all.forEach(name => toggle(d, name, on));
                d.groupIds = new Set([...(d.groupIds || [])]);
                if (on) d.groupIds.add(item.id); else d.groupIds.delete(item.id);
                renderChips(d); renderSuggest(d); renderList(d, true); updateSend(d);
                return;
            }
            if (target.closest('[data-shc-newgroup]')) {
                if (!d.selected.size) { toast(L('先在下面勾选要加入群组的人', 'Select people first')); d.input.focus(); return; }
                d.creatingGroup = true; return renderSuggest(d);
            }
            if (target.closest('[data-shc-cancelgroup]')) { d.creatingGroup = false; return renderSuggest(d); }
            if (target.closest('[data-shc-savegroup]')) return saveGroup(d);
            if (target.closest('[data-shc-lan-skip]')) return skipLanScan(d);
            if (target.closest('[data-shc-lan-scan]')) return startLanScan(d);
            const lanButton = target.closest('[data-shc-lan-copy]');
            if (lanButton) return handleLanAction(d, lanButton);
            const linkButton = target.closest('[data-shc-copy]');
            if (linkButton) return handleLinkAction(d, linkButton);
            if (target.closest('[data-shc-send]')) return send(d);
            const remove = target.closest('[data-shc-remove]');
            if (remove) {
                try {
                    const result = await api('POST', `/session/${encodeURIComponent(d.sessionId)}/remove`, { username: remove.dataset.shcRemove });
                    d.share = result.share; renderDialog(d); refreshMine();
                } catch (error) { toast(error.message); }
                return;
            }
            if (target.closest('[data-shc-leave]')) return leave(d);
        });
        overlay.addEventListener('keydown', event => {
            if (event.key === 'Escape') { event.stopPropagation(); if (d.creatingGroup) { d.creatingGroup = false; renderSuggest(d); } else closeDialog(); return; }
            if (event.target.matches('[data-shc-groupname]') && event.key === 'Enter') { event.preventDefault(); saveGroup(d); return; }
            if (event.target !== d.input) return;
            const rows = d.rows || [];
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const max = Math.min(rows.length, d.limit) - 1;
                if (max < 0) return;
                d.active = event.key === 'ArrowDown' ? Math.min(max, d.active + 1) : Math.max(0, d.active - 1);
                if (d.active >= d.limit - 3 && rows.length > d.limit) d.limit += 40;
                renderList(d, true);
                d.list.querySelector('.is-active')?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
            } else if (event.key === 'Enter') {
                event.preventDefault();
                const row = rows[d.active >= 0 ? d.active : 0];
                if (row && (d.active >= 0 || d.query.trim())) { toggle(d, row.username); d.query = ''; d.input.value = ''; d.active = -1; renderChips(d); renderSuggest(d); renderList(d); updateSend(d); }
                else if (d.selected.size) send(d);
            } else if (event.key === 'Backspace' && !d.input.value && d.selected.size) {
                const last = [...d.selected.keys()].at(-1);
                d.selected.delete(last); renderChips(d); renderSuggest(d); renderList(d, true); updateSend(d);
            }
        });
        d.input.addEventListener('input', () => { d.query = d.input.value; d.limit = 40; d.active = d.query.trim() ? 0 : -1; d.list.scrollTop = 0; renderSuggest(d); renderList(d); });
        // 渐进加载：列表滚到底部附近再渲染下一批
        d.list.addEventListener('scroll', () => {
            if (d.list.scrollTop + d.list.clientHeight < d.list.scrollHeight - 60 || !d.rows || d.rows.length <= d.limit) return;
            d.limit += 40; renderList(d, true);
        }, { passive: true });
    }

    async function saveGroup(d) {
        const input = d.overlay.querySelector('[data-shc-groupname]');
        const name = input?.value.trim();
        if (!name) { input?.focus(); return; }
        try {
            const { item } = await api('POST', '/groups', { name, members: [...d.selected.keys()] });
            state.groups = [item, ...state.groups];
            d.groupIds = new Set([...(d.groupIds || []), item.id]);
            d.creatingGroup = false;
            renderSuggest(d);
            toast(L(`已保存常用群组「${item.name}」`, `Saved group “${item.name}”`));
        } catch (error) { toast(error.message); }
    }

    async function handleLinkAction(d, button) {
        if (!d.ready || d.creatingLink) return;
        if (!d.share?.link) {
            if (d.busy) return;
            d.creatingLink = true;
            renderLink(d);
            updateSend(d);
            try {
                const result = await api('POST', `/session/${encodeURIComponent(d.sessionId)}/prepare`, { title: d.title });
                if (!result.share?.link) throw new Error(L('无法生成共享链接', 'Could not create a link'));
                state.closedLocally.delete(d.sessionId);
                d.share = result.share;
                d.prepareError = '';
            } catch (error) {
                d.prepareError = error.message;
            } finally {
                d.creatingLink = false;
                if (state.dialog === d) renderDialog(d);
            }
            return;
        }
        const value = d.overlay.querySelector('.shc-link input').value;
        try { await navigator.clipboard.writeText(value); }
        catch { const input = d.overlay.querySelector('.shc-link input'); input.select(); document.execCommand?.('copy'); }
        button.classList.add('is-done');
        button.innerHTML = `${icon.check}${esc(L('已复制', 'Copied'))}`;
        clearTimeout(d.copyTimer);
        d.copyTimer = setTimeout(() => { if (button.isConnected) { button.classList.remove('is-done'); button.textContent = L('复制链接', 'Copy link'); } }, 1800);
    }

    async function send(d) {
        if (!d.selected.size || d.busy || d.creatingLink || !d.ready) return;
        d.busy = true; renderLink(d); updateSend(d);
        try {
            const result = await api('POST', `/session/${encodeURIComponent(d.sessionId)}/invite`, { title: d.title, usernames: [...d.selected.keys()], groupIds: [...(d.groupIds || [])], linkBase: location.origin + appBase() });
            state.closedLocally.delete(d.sessionId);
            const names = result.invited.map(name => accountOf(name)?.name || name);
            toast(names.length ? L(`已邀请 ${names.slice(0, 3).join('、')}${names.length > 3 ? ` 等 ${names.length} 人` : ''}，对方登录后会收到通知`, `Invited ${names.length} people`) : L('所选成员都已在共享中', 'Everyone selected is already in this conversation'));
            d.share = result.share;
            d.prepareError = '';
            d.selected.clear();
            d.groupIds = new Set();
            api('GET', '/recent').then(recent => { state.recent = recent; if (state.dialog === d) renderSuggest(d); }).catch(() => {});
            await refreshMine();
            d.busy = false;
            renderDialog(d);
            setTimeout(() => { if (state.dialog === d && !d.selected.size) closeDialog(); }, 650);
        } catch (error) {
            d.busy = false; renderLink(d); updateSend(d);
            window.AppDialog?.alert ? window.AppDialog.alert(error.message, { title: L('邀请失败', 'Could not invite'), tone: 'error' }) : toast(error.message);
        }
    }

    async function leave(d) {
        const owner = d.share?.isOwner;
        const message = owner
            ? L('停止共享后，其他成员列表中的该共享对话将被收回并移除，仅保留你自己的原对话。确定停止？', 'Stopping sharing will revoke and remove this conversation from other members’ lists, keeping only your original conversation. Stop sharing?')
            : L('退出后你保留本地的对话副本，但不再收到其他成员的新消息。确定退出？', 'You keep your copy, but will stop receiving new messages. Leave?');
        const ok = window.AppDialog?.confirm ? await window.AppDialog.confirm(message, { title: owner ? L('停止共享', 'Stop sharing') : L('退出共享', 'Leave'), confirmText: owner ? L('停止共享', 'Stop') : L('退出', 'Leave'), tone: 'danger' }) : true;
        if (!ok) return;
        try {
            await api('POST', `/session/${encodeURIComponent(d.sessionId)}/leave`);
            state.closedLocally.add(d.sessionId);
            state.sessionDetails.delete(d.sessionId);
            state.mine = state.mine.filter(item => item.sessionId !== d.sessionId);
            state.bySession.delete(d.sessionId);
            window.dispatchEvent(new CustomEvent('home:conversation-list-changed', { detail: { source: 'mine' } }));
            await refreshMine();
            renderThreadBar();
            closeDialog();
            // 成员退出：副本留在侧栏普通列表里，当前对话区直接回到新对话（发起者停止共享仍留在自己的原对话）
            if (!owner && currentSession() === d.sessionId) {
                if (liveSessionId === d.sessionId) disconnectLive();
                if (!window.DragonClaw?.getRunStatus?.().generating) window.DragonClaw?.newChat?.();
            }
            toast(owner ? L('已停止共享', 'Sharing stopped') : L('已退出共享对话', 'Left the shared conversation'));
        } catch (error) { toast(error.message); }
    }

    function closeDialog(immediate = false) {
        const d = state.dialog;
        if (!d) return;
        d.lanScan?.controller?.abort();
        state.dialog = null;
        d.overlay.classList.remove('show');
        setTimeout(() => d.overlay.remove(), immediate || reduced() ? 0 : 200);
    }

    // ── 在线观看：顶部标题右侧叠放正在看这个共享对话的人，正在提问的人带高亮圈 ──
    const presence = { sessionId: '', viewers: [], askingBy: '', askingName: '' };
    /** 头像文字：中文姓名取后两个字（张三丰 → 三丰），英文取首字母，工号取前两位；括号里的工号 / IP 不算 */
    function presenceInitials(name, username) {
        const base = String(name || '').replace(/[（(][^）)]*[）)]/g, '').trim() || String(username || '').split(':').pop();
        const chars = Array.from(base.replace(/\s+/g, ''));
        if (/[㐀-鿿]/.test(base)) { const cjk = chars.filter(ch => /[㐀-鿿]/.test(ch)); return (cjk.length > 2 ? cjk.slice(-2) : cjk).join(''); }
        const words = base.split(/[\s._-]+/).filter(Boolean);
        if (words.length > 1 && /^[a-z]/i.test(words[0]) && /^[a-z]/i.test(words[1])) return (words[0][0] + words[1][0]).toUpperCase();
        return chars.slice(0, 2).join('').toUpperCase();
    }
    /** 本机扫码登录过 WeLink（桌面版账号区记下的）：自己的头像按姓名或工号显示，不显示 admin */
    function myWelinkName() {
        try {
            const saved = JSON.parse(localStorage.getItem('tools_welink_identity') || 'null');
            return saved && saved.user === me() ? saved.name || saved.employeeNumber || '' : '';
        } catch { return ''; }
    }
    function applyPresence(sessionId, event) {
        presence.sessionId = sessionId;
        presence.viewers = Array.isArray(event.viewers) ? event.viewers : [];
        presence.askingBy = String(event.askingBy || '');
        presence.askingName = String(event.askingName || '');
        renderPresence();
    }
    // ── 内网共享补拉较早消息时的进度：标题旁一枚细胶囊，拉完淡出；过程中把新到的消息接到对话里 ──
    let syncPill = { sessionId: '', timer: null, appendAt: 0 };
    function showSyncProgress(sessionId, event) {
        if (currentSession() !== sessionId) return;
        const title = document.querySelector('.dc-chat-head .dc-chat-title');
        if (!title) return;
        let pill = title.querySelector(':scope > .shc-sync');
        const total = Math.max(1, Number(event.total) || 0);
        const pct = Math.min(100, Math.round(((Number(event.done) || 0) / total) * 100));
        if (!pill && !event.finished) {
            pill = document.createElement('span');
            pill.className = 'shc-sync';
            pill.setAttribute('role', 'status');
            pill.innerHTML = '<span class="shc-sync-bar"><i></i></span><span class="shc-sync-text"></span>';
            title.appendChild(pill);
        }
        syncPill.sessionId = sessionId;
        clearTimeout(syncPill.timer);
        if (pill) {
            pill.querySelector('i').style.width = `${event.finished ? 100 : pct}%`;
            pill.querySelector('.shc-sync-text').textContent = event.finished ? L('同步完成', 'Synced') : L(`正在同步消息 ${pct}%`, `Syncing messages ${pct}%`);
            pill.classList.toggle('is-done', Boolean(event.finished));
            if (event.finished) syncPill.timer = setTimeout(() => { pill.classList.add('is-leaving'); setTimeout(() => pill.remove(), 300); }, 1200);
        }
        // 边同步边上屏：最多每 1.5 秒对齐一次落库消息
        if (event.finished || Date.now() - syncPill.appendAt > 1500) {
            syncPill.appendAt = Date.now();
            syncActive(true);
        }
    }

    function clearPresence() {
        presence.sessionId = ''; presence.viewers = []; presence.askingBy = ''; presence.askingName = '';
        renderPresence();
    }
    function renderPresence() {
        const title = document.querySelector('.dc-chat-head .dc-chat-title');
        if (!title) return;
        let host = title.querySelector(':scope > .shc-presence');
        const sid = currentSession();
        const mine = me();
        const list = sid && presence.sessionId === sid && isShared(sid) ? presence.viewers.map(viewer => ({ ...viewer, name: same(viewer.username, mine) && myWelinkName() ? myWelinkName() : viewer.name })) : [];
        if (list.length && presence.askingBy && !list.some(viewer => viewer.username === presence.askingBy)) list.push({ username: presence.askingBy, name: presence.askingName || presence.askingBy, away: true });
        const others = list.filter(viewer => !same(viewer.username, mine));
        if (!others.length) {
            document.getElementById('shcPresencePop')?.classList.remove('show');
            if (host && !host.classList.contains('is-leaving')) { host.classList.add('is-leaving'); setTimeout(() => { if (host.classList.contains('is-leaving')) host.remove(); }, reduced() ? 0 : 200); }
            return;
        }
        ensureStyle();
        // 提问者在前，其他人随后，自己放最后
        const ordered = [...others.filter(viewer => viewer.username === presence.askingBy), ...others.filter(viewer => viewer.username !== presence.askingBy), ...list.filter(viewer => same(viewer.username, mine))];
        const shown = ordered.slice(0, 5);
        const label = viewer => `${viewer.name || viewer.username}${same(viewer.username, mine) ? L('（我）', ' (me)') : ''}`;
        const state = viewer => viewer.username === presence.askingBy ? L('正在提问', 'Asking') : viewer.away ? L('在其他设备', 'Elsewhere') : L('正在看', 'Viewing');
        const html = `${shown.map((viewer, i) => `<span class="shc-pv${viewer.username === presence.askingBy ? ' is-asking' : ''}" style="--shc-h:${hue(viewer.username)};z-index:${10 - i}" title="${esc(`${label(viewer)} · ${state(viewer)}`)}">${esc(presenceInitials(viewer.name, viewer.username))}</span>`).join('')}${ordered.length > shown.length ? `<span class="shc-pv is-more" title="${esc(ordered.slice(5).map(label).join('、'))}">+${ordered.length - shown.length}</span>` : ''}
            <div class="shc-pv-pop" role="tooltip"><b>${esc(L(`${ordered.length} 人在线`, `${ordered.length} online`))}</b>${ordered.map(viewer => `<div class="shc-pv-row"><span class="shc-pv is-sm${viewer.username === presence.askingBy ? ' is-asking' : ''}" style="--shc-h:${hue(viewer.username)}">${esc(presenceInitials(viewer.name, viewer.username))}</span><span class="shc-pv-name">${esc(label(viewer))}</span><em${viewer.username === presence.askingBy ? ' class="is-asking"' : ''}>${esc(state(viewer))}</em></div>`).join('')}</div>`;
        if (!host) {
            host = document.createElement('div');
            host.className = 'shc-presence';
            host.setAttribute('role', 'group');
            const name = title.querySelector('.dc-chat-name');
            name ? name.after(host) : title.append(host);
            // 标题栏裁切 / 形成定位容器：浮层挂到 body，悬停时按头像位置摆放
            let hideTimer = 0;
            const floating = () => {
                let pop = document.getElementById('shcPresencePop');
                if (!pop) {
                    pop = document.createElement('div');
                    pop.id = 'shcPresencePop';
                    pop.className = 'shc-pv-pop';
                    pop.setAttribute('role', 'tooltip');
                    pop.addEventListener('mouseenter', () => clearTimeout(hideTimer));
                    pop.addEventListener('mouseleave', () => { hideTimer = setTimeout(() => pop.classList.remove('show'), 150); });
                    document.body.append(pop);
                }
                return pop;
            };
            host.addEventListener('mouseenter', () => {
                clearTimeout(hideTimer);
                const source = host.querySelector('.shc-pv-pop');
                if (!source) return;
                const pop = floating();
                pop.innerHTML = source.innerHTML;
                const rect = host.getBoundingClientRect();
                pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 288, rect.left))}px`;
                pop.style.top = `${rect.bottom + 8}px`;
                requestAnimationFrame(() => pop.classList.add('show'));
            });
            host.addEventListener('mouseleave', () => { hideTimer = setTimeout(() => document.getElementById('shcPresencePop')?.classList.remove('show'), 150); });
        }
        host.classList.remove('is-leaving');
        host.setAttribute('aria-label', L(`${ordered.length} 人正在看这个对话`, `${ordered.length} people viewing this conversation`));
        if (host.dataset.sig !== html) { host.dataset.sig = html; host.innerHTML = html; }
    }

    // ── 评论：选中消息里的文字或点消息下方的评论按钮发表评论，所有共享成员可见 ──
    // 评论挂在「消息指纹」上（各成员本地副本的消息 id 不同）：角色 + 正文去掉文件链接目标、绝对路径与空白后的 FNV-1a 哈希，
    // 同一对话里相同指纹按出现顺序编号。后端 shared-comments.js（基座版 comment-service.js）用同一算法，三处一起改。
    const cmt = { sessionId: '', comments: [], anchorById: new Map(), anchors: [], fetchedAt: 0, loading: null, pending: null, bar: null, card: null, cardTimer: 0, expanded: null, open: new Set(), seen: new Set() };
    let commentPanelId = 0;
    const commentIcon = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 3.2h9.6a1 1 0 0 1 1 1v5.9a1 1 0 0 1-1 1H8.4L5.3 13.4v-2.3H3.2a1 1 0 0 1-1-1V4.2a1 1 0 0 1 1-1Z"/><path d="M5.2 6.3h5.6M5.2 8.3h3.4"/></svg>';
    function normalizeForAnchor(text) {
        return String(text || '')
            .replace(/\]\(<[^>]*>\)/g, ']').replace(/\]\([^)]*\)/g, ']')
            .replace(/(?:[A-Za-z]:\\|\/)[^\s)>\]"'`]+/g, '')
            .replace(/\s+/g, '')
            .slice(0, 4000);
    }
    function fingerprint(role, text) {
        const value = normalizeForAnchor(text);
        let hash = 0x811c9dc5;
        for (let i = 0; i < value.length; i += 1) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
        return `${role === 'model' ? 'm' : 'u'}${hash.toString(36)}`;
    }
    const cmtThread = () => { const thread = document.getElementById('dcThread'); return thread?.classList.contains('is-shared-thread') ? thread : null; };
    const cmtActive = () => Boolean(currentSession() && isShared(currentSession()) && cmtThread());
    const msgText = message => message.querySelector(':scope > .dc-msg-main > .dc-msg-tools [data-dc-copy], .dc-msg-tools [data-dc-copy]')?.dataset.dcCopy ?? null;
    const msgRole = message => message.classList.contains('dc-msg--ai') ? 'model' : 'user';
    function anchorOf(message) {
        const id = message.dataset.msgId;
        if (id && cmt.anchorById.has(id)) return cmt.anchorById.get(id);
        const text = msgText(message);
        if (text === null) return '';
        const fp = `${fingerprint(msgRole(message), text)}.`;
        let found = '';
        for (const item of cmt.anchors) if (item.anchor.startsWith(fp)) found = item.anchor; // 刚生成、还没带 id 的消息：取最近一次出现
        return found;
    }
    const authorColor = (author, alpha) => `hsl(${hue(author)} 72% 52% / ${alpha})`;
    function cmtTime(ms) {
        const diff = Date.now() - ms;
        if (diff < 60000) return L('刚刚', 'just now');
        if (diff < 3600000) return L(`${Math.floor(diff / 60000)} 分钟前`, `${Math.floor(diff / 60000)} min ago`);
        const date = new Date(ms);
        const pad = n => String(n).padStart(2, '0');
        const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
        return new Date().toDateString() === date.toDateString() ? hm : `${date.getMonth() + 1}-${date.getDate()} ${hm}`;
    }

    async function refreshComments(force = false) {
        const sessionId = currentSession();
        if (!sessionId || !isShared(sessionId)) { if (cmt.sessionId) resetComments(); return; }
        if (sessionId !== cmt.sessionId) { resetComments(); cmt.sessionId = sessionId; }
        if (cmt.loading) return cmt.loading;
        if (!force && Date.now() - cmt.fetchedAt < 15000) return applyComments();
        cmt.loading = api('GET', `/session/${encodeURIComponent(sessionId)}/comments`).then(data => {
            if (cmt.sessionId !== sessionId) return;
            cmt.comments = Array.isArray(data.comments) ? data.comments : [];
            cmt.anchors = Array.isArray(data.anchors) ? data.anchors : [];
            cmt.anchorById = new Map(cmt.anchors.map(item => [String(item.id), item.anchor]));
            cmt.fetchedAt = Date.now();
            applyComments();
        }).catch(() => {}).finally(() => { cmt.loading = null; });
        return cmt.loading;
    }
    function resetComments() {
        cmt.sessionId = ''; cmt.comments = []; cmt.anchors = []; cmt.anchorById = new Map(); cmt.fetchedAt = 0; cmt.open.clear(); cmt.seen.clear();
        collapseExpanded();
        hideCommentBar(true); hideCommentCard(true);
        document.querySelectorAll('.shc-c-list,.shc-c-btn').forEach(node => node.remove());
        document.querySelectorAll('mark.shc-c-hl').forEach(unwrapMark);
    }

    // ── 把评论画到消息上：底色标记 + 消息下方的评论列表 + 复制旁的评论按钮 ──
    function applyComments() {
        const thread = cmtThread();
        if (!thread || !cmtActive()) return;
        ensureStyle();
        const byAnchor = new Map();
        for (const item of cmt.comments) { if (!byAnchor.has(item.anchor)) byAnchor.set(item.anchor, []); byAnchor.get(item.anchor).push(item); }
        for (const message of thread.querySelectorAll('.dc-msg')) {
            const tools = message.querySelector('.dc-msg-tools');
            if (!tools || message.classList.contains('is-writing')) continue;
            if (!tools.querySelector('[data-shc-cmt]')) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'dc-msg-tool dc-msg-icon shc-c-btn';
                button.dataset.shcCmt = '';
                button.title = button.ariaLabel = L('评论', 'Comment');
                button.innerHTML = commentIcon;
                const copy = tools.querySelector('[data-dc-copy]');
                copy ? copy.after(button) : tools.prepend(button);
            }
            const anchor = anchorOf(message);
            const items = anchor ? byAnchor.get(anchor) || [] : [];
            const button = tools.querySelector('[data-shc-cmt]');
            button.dataset.count = items.length || '';
            button.classList.toggle('has-count', items.length > 0);
            paintHighlights(message, items.filter(item => item.quote));
            renderCommentList(message, anchor, items);
        }
        for (const item of cmt.comments) cmt.seen.add(item.id);
    }
    function unwrapMark(mark) {
        const parent = mark.parentNode;
        if (!parent) return;
        while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
        parent.removeChild(mark);
        parent.normalize();
    }
    /** 在正文里找回被评论的那段文字：多处相同时用前后文与原位置挑最像的一处 */
    function locateQuote(text, item) {
        const quote = item.quote;
        if (!quote) return -1;
        const hits = [];
        for (let at = text.indexOf(quote); at !== -1 && hits.length < 50; at = text.indexOf(quote, at + 1)) hits.push(at);
        if (!hits.length) return -1;
        const score = at => {
            let s = 0;
            const before = text.slice(Math.max(0, at - item.prefix.length), at);
            const after = text.slice(at + quote.length, at + quote.length + item.suffix.length);
            for (let i = 1; i <= Math.min(before.length, item.prefix.length); i += 1) { if (before[before.length - i] !== item.prefix[item.prefix.length - i]) break; s += 1; }
            for (let i = 0; i < Math.min(after.length, item.suffix.length); i += 1) { if (after[i] !== item.suffix[i]) break; s += 1; }
            return s * 1000 - (item.start >= 0 ? Math.abs(at - item.start) : 0);
        };
        return hits.reduce((best, at) => (score(at) > score(best) ? at : best), hits[0]);
    }
    function paintHighlights(message, items) {
        const body = message.querySelector('.dc-msg-body');
        if (!body) return;
        const sig = items.map(item => item.id).join(',');
        if (body.dataset.shcHl === sig && (!sig || body.querySelector('mark.shc-c-hl'))) return;
        body.querySelectorAll('mark.shc-c-hl').forEach(unwrapMark);
        body.dataset.shcHl = sig;
        if (!items.length) return;
        // 每段文字的起止位置 → 区间合并：同一段被多人评论时叠在一个标记里
        const text = body.textContent;
        const spans = [];
        for (const item of items) {
            const at = locateQuote(text, item);
            if (at >= 0) spans.push({ from: at, to: at + item.quote.length, items: [item] });
        }
        spans.sort((a, b) => a.from - b.from);
        const merged = [];
        for (const span of spans) {
            const last = merged[merged.length - 1];
            if (last && span.from < last.to) { last.to = Math.max(last.to, span.to); last.items.push(...span.items); } else merged.push({ ...span, items: [...span.items] });
        }
        for (const span of merged.reverse()) wrapRange(body, span);
    }
    function wrapRange(body, span) {
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        const parts = [];
        let pos = 0;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const end = pos + node.nodeValue.length;
            if (end > span.from && pos < span.to) parts.push({ node, from: Math.max(0, span.from - pos), to: Math.min(node.nodeValue.length, span.to - pos) });
            pos = end;
            if (pos >= span.to) break;
        }
        const first = span.items[0];
        const isNew = span.items.some(item => !cmt.seen.has(item.id));
        for (const part of parts) {
            if (!part.node.nodeValue.slice(part.from, part.to).trim() || part.node.parentElement?.closest('pre,code,svg,.katex')) continue;
            const range = document.createRange();
            range.setStart(part.node, part.from);
            range.setEnd(part.node, part.to);
            const mark = document.createElement('mark');
            mark.className = `shc-c-hl${isNew ? ' is-new' : ''}${span.items.length > 1 ? ' is-multi' : ''}`;
            mark.dataset.ids = span.items.map(item => item.id).join(',');
            mark.style.setProperty('--c-bg', authorColor(first.author, .2));
            mark.style.setProperty('--c-line', authorColor(first.author, .75));
            try { range.surroundContents(mark); } catch { /* 跨元素的片段：跳过这一小段 */ }
        }
    }

    // ── 消息下方的评论列表 ──
    function renderCommentList(message, anchor, items) {
        // 提问侧的评论单独占一行，避免参与原消息卡片的宽度计算。
        const host = msgRole(message) === 'user' ? message : message.querySelector('.dc-msg-main');
        let list = host.querySelector(':scope > .shc-c-list');
        const composing = anchor && cmt.open.has(anchor);
        if (!items.length && !composing) {
            if (list && !list.classList.contains('is-leaving')) {
                if (list.contains(cmt.expanded)) collapseExpanded();
                list.classList.add('is-leaving');
                setTimeout(() => { if (list.classList.contains('is-leaving')) list.remove(); }, reduced() ? 0 : 220);
            }
            return;
        }
        const sig = `${items.map(item => item.id).join(',')}|${composing ? 1 : 0}|${en() ? 'en' : 'zh'}`;
        const activeChip = list?.contains(cmt.expanded) ? cmt.expanded : null;
        const keepChipFocus = activeChip && document.activeElement === activeChip;
        const draftArea = list?.querySelector('textarea');
        const draft = draftArea?.value || '';
        const keepDraftFocus = draftArea && document.activeElement === draftArea;
        if (!list) {
            list = document.createElement('div');
            list.className = 'shc-c-list';
            list.dataset.panel = `shc-comment-panel-${++commentPanelId}`;
            host.append(list);
        }
        list.classList.remove('is-leaving');
        if (list.dataset.sig === sig) return;
        if (activeChip) cmt.expanded = null;
        list.dataset.sig = sig;
        list.dataset.anchor = anchor;
        const panelId = list.dataset.panel;
        list.innerHTML = `${items.length ? `<div class="shc-c-chips">${items.map(item => commentChipHtml(item, panelId)).join('')}</div>
            <div class="shc-c-expanded" id="${panelId}" inert><div class="shc-c-expanded-inner"></div></div>` : ''}${composing ? `<form class="shc-c-compose" data-shc-cmt-form>
            <textarea rows="1" maxlength="2000" placeholder="${esc(L('写下评论，Enter 发送，Shift+Enter 换行', 'Write a comment. Enter to send, Shift+Enter for a new line'))}"></textarea>
            <button type="submit" class="shc-c-send" aria-label="${esc(L('发送评论', 'Send comment'))}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8h9.5M8.5 4.2 12.3 8l-3.8 3.8"/></svg></button></form>` : ''}`;
        const area = list.querySelector('textarea');
        if (area) {
            area.value = draft;
            autoGrow(area);
            if (keepDraftFocus) area.focus({ preventScroll: true });
        }
        if (activeChip) {
            const chip = Array.from(list.querySelectorAll('[data-shc-cmt-chip]')).find(button => button.dataset.shcCmtChip === activeChip.dataset.shcCmtChip);
            if (chip) {
                expandItem(chip);
                if (keepChipFocus) chip.focus({ preventScroll: true });
            }
        }
    }
    function commentChipHtml(item, panelId) {
        return `<button type="button" class="shc-c-chip${cmt.seen.has(item.id) ? '' : ' is-new'}" data-shc-cmt-chip="${esc(item.id)}" aria-controls="${panelId}" aria-expanded="false" style="--c-dot:${authorColor(item.author, 1)};--c-line:${authorColor(item.author, .6)}">
            ${avatar(item.author, item.name, 'sm')}<b>${esc(item.name)}</b>${item.quote ? '<span class="shc-c-chip-quote" aria-hidden="true">“</span>' : ''}
            <span class="shc-c-chip-preview">${esc(item.body.replace(/\s+/g, ' '))}</span>
            <svg class="shc-c-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg></button>`;
    }
    function commentHtml(item) {
        return `<div class="shc-c-item" style="--c-dot:${authorColor(item.author, 1)};--c-soft:${authorColor(item.author, .1)}">
            ${avatar(item.author, item.name, 'sm')}
            <div class="shc-c-main"><div class="shc-c-head"><b>${esc(item.name)}</b><span>${esc(cmtTime(item.createdAt))}</span>${item.canDelete ? `<button type="button" class="shc-c-del" data-shc-cmt-del="${esc(item.id)}" aria-label="${esc(L('删除评论', 'Delete comment'))}" title="${esc(L('删除', 'Delete'))}">×</button>` : ''}</div>
            ${item.quote ? `<button type="button" class="shc-c-quote" data-shc-cmt-jump="${esc(item.id)}" title="${esc(L('定位到原文', 'Show in message'))}">${esc(item.quote.replace(/\s+/g, ' ').slice(0, 120))}</button>` : ''}
            <div class="shc-c-text">${esc(item.body)}</div></div></div>`;
    }
    function autoGrow(area) { area.style.height = 'auto'; area.style.height = `${Math.min(area.scrollHeight, 160)}px`; }
    const commentPanel = chip => document.getElementById(chip.getAttribute('aria-controls'));
    function collapseExpanded() {
        const chip = cmt.expanded;
        cmt.expanded = null;
        if (!chip) return;
        chip.setAttribute('aria-expanded', 'false');
        const panel = commentPanel(chip);
        if (panel) {
            panel.classList.remove('is-open');
            panel.inert = true;
        }
    }
    function expandItem(chip) {
        if (cmt.expanded === chip) return collapseExpanded();
        const item = cmt.comments.find(comment => comment.id === chip.dataset.shcCmtChip);
        const panel = commentPanel(chip);
        if (!item || !panel) return;
        if (cmt.expanded && commentPanel(cmt.expanded) === panel) cmt.expanded.setAttribute('aria-expanded', 'false');
        else collapseExpanded();
        panel.firstElementChild.innerHTML = commentHtml(item);
        panel.inert = false;
        panel.classList.add('is-open');
        chip.setAttribute('aria-expanded', 'true');
        cmt.expanded = chip;
    }

    async function postComment(payload) {
        const sessionId = currentSession();
        const result = await api('POST', `/session/${encodeURIComponent(sessionId)}/comments`, payload);
        if (result?.comment && cmt.sessionId === sessionId && !cmt.comments.some(item => item.id === result.comment.id)) cmt.comments.push(result.comment);
        applyComments();
        refreshComments(true);
        return result?.comment;
    }
    async function ensureAnchor(message) {
        let anchor = anchorOf(message);
        if (!anchor) { await refreshComments(true); anchor = anchorOf(message); }
        if (!anchor) toast(L('这条消息还在保存，稍后再评论', 'This message is still being saved. Try again in a moment.'));
        return anchor;
    }

    // ── 选中文字 → 悬浮评论栏 ──
    function selectionTarget() {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
        const range = selection.getRangeAt(0);
        const quote = range.toString();
        if (!quote.trim() || quote.length > 1000) return null;
        const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
        const endEl = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
        const body = startEl?.closest('.dc-msg-body');
        if (!body || body !== endEl?.closest('.dc-msg-body')) return null;
        const message = body.closest('.dc-msg');
        if (!message || !message.closest('.is-shared-thread') || message.classList.contains('is-writing') || !message.querySelector('.dc-msg-tools')) return null;
        const before = document.createRange();
        before.setStart(body, 0);
        before.setEnd(range.startContainer, range.startOffset);
        const start = before.toString().length;
        const text = body.textContent;
        return { message, range: range.cloneRange(), quote, start, prefix: text.slice(Math.max(0, start - 32), start), suffix: text.slice(start + quote.length, start + quote.length + 32) };
    }
    function showCommentBar(target) {
        hideCommentCard(true);
        let bar = cmt.bar;
        if (!bar) {
            bar = cmt.bar = document.createElement('form');
            bar.className = 'shc-c-bar';
            bar.innerHTML = `<div class="shc-c-bar-quote"></div><div class="shc-c-bar-row">${avatar(me(), me(), 'sm')}<textarea rows="1" maxlength="2000"></textarea><button type="submit" class="shc-c-send" aria-label="${esc(L('发送评论', 'Send comment'))}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8h9.5M8.5 4.2 12.3 8l-3.8 3.8"/></svg></button></div>`;
            document.body.append(bar);
            const area = bar.querySelector('textarea');
            area.addEventListener('input', () => autoGrow(area));
            area.addEventListener('keydown', event => {
                if (event.key === 'Escape') { event.preventDefault(); hideCommentBar(); }
                else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); bar.requestSubmit(); }
            });
            bar.addEventListener('submit', async event => {
                event.preventDefault();
                const pending = cmt.pending;
                const body = area.value.trim();
                if (!pending || !body || bar.classList.contains('is-busy')) return;
                bar.classList.add('is-busy');
                try {
                    const anchor = await ensureAnchor(pending.message);
                    if (!anchor) return;
                    await postComment({ anchor, quote: pending.quote, prefix: pending.prefix, suffix: pending.suffix, start: pending.start, body });
                    area.value = '';
                    hideCommentBar();
                    window.getSelection()?.removeAllRanges();
                } catch (error) { toast(error.message); } finally { bar.classList.remove('is-busy'); }
            });
        }
        cmt.pending = target;
        bar.querySelector('.shc-c-bar-quote').textContent = target.quote.replace(/\s+/g, ' ').slice(0, 140);
        bar.querySelector('textarea').placeholder = L('评论选中的内容…', 'Comment on the selection…');
        const rect = target.range.getBoundingClientRect();
        const width = Math.min(360, window.innerWidth - 24);
        const left = Math.max(12, Math.min(window.innerWidth - width - 12, rect.left + rect.width / 2 - width / 2));
        const below = rect.top < 150;
        bar.style.width = `${width}px`;
        bar.style.left = `${left}px`;
        bar.style.top = below ? `${rect.bottom + 10}px` : '';
        bar.style.bottom = below ? '' : `${window.innerHeight - rect.top + 10}px`;
        bar.classList.toggle('is-below', below);
        if (!bar.classList.contains('show')) requestAnimationFrame(() => bar.classList.add('show'));
    }
    function hideCommentBar(immediate = false) {
        cmt.pending = null;
        const bar = cmt.bar;
        if (!bar) return;
        bar.classList.remove('show');
        if (immediate) bar.querySelector('textarea').value = '';
    }

    // ── 悬停底色：显示这段文字上的评论 ──
    function showCommentCard(mark) {
        const ids = String(mark.dataset.ids || '').split(',');
        const items = cmt.comments.filter(item => ids.includes(item.id));
        if (!items.length) return;
        let card = cmt.card;
        if (!card) {
            card = cmt.card = document.createElement('div');
            card.className = 'shc-c-card';
            document.body.append(card);
            card.addEventListener('mouseenter', () => clearTimeout(cmt.cardTimer));
            card.addEventListener('mouseleave', () => hideCommentCard());
        }
        clearTimeout(cmt.cardTimer);
        card.innerHTML = items.map(commentHtml).join('');
        card.dataset.ids = ids.join(',');
        const rect = mark.getBoundingClientRect();
        const width = Math.min(320, window.innerWidth - 24);
        card.style.width = `${width}px`;
        card.style.left = `${Math.max(12, Math.min(window.innerWidth - width - 12, rect.left))}px`;
        const below = rect.top < 200;
        card.style.top = below ? `${rect.bottom + 8}px` : '';
        card.style.bottom = below ? '' : `${window.innerHeight - rect.top + 8}px`;
        card.classList.toggle('is-below', below);
        requestAnimationFrame(() => card.classList.add('show'));
    }
    function hideCommentCard(immediate = false) {
        clearTimeout(cmt.cardTimer);
        const hide = () => cmt.card?.classList.remove('show');
        if (immediate) hide(); else cmt.cardTimer = setTimeout(hide, 180);
    }

    async function deleteComment(id) {
        const ok = window.AppDialog?.confirm ? await window.AppDialog.confirm(L('删除这条评论？所有成员都将看不到它。', 'Delete this comment for everyone?'), { title: L('删除评论', 'Delete comment'), confirmText: L('删除', 'Delete'), tone: 'danger' }) : true;
        if (!ok) return;
        try {
            await api('DELETE', `/session/${encodeURIComponent(currentSession())}/comments/${encodeURIComponent(id)}`);
            cmt.comments = cmt.comments.filter(item => item.id !== id);
            hideCommentCard(true);
            applyComments();
        } catch (error) { toast(error.message); }
    }
    function jumpToQuote(id) {
        const mark = [...document.querySelectorAll('mark.shc-c-hl')].find(node => node.dataset.ids.split(',').includes(id));
        if (!mark) return toast(L('原文已变化，找不到这段文字', 'The quoted text is no longer in this message'));
        mark.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
        mark.classList.remove('is-flash');
        void mark.offsetWidth;
        mark.classList.add('is-flash');
    }

    function initComments() {
        let selTimer = 0;
        const checkSelection = () => {
            clearTimeout(selTimer);
            selTimer = setTimeout(() => {
                if (!cmtActive()) return;
                if (cmt.bar?.contains(document.activeElement)) return;
                const target = selectionTarget();
                if (target) showCommentBar(target); else if (!cmt.bar?.querySelector('textarea').value) hideCommentBar();
            }, 180);
        };
        document.addEventListener('mouseup', event => { if (!cmt.bar?.contains(event.target)) checkSelection(); });
        document.addEventListener('keyup', event => { if (event.shiftKey || event.key === 'Shift') checkSelection(); });
        document.addEventListener('selectionchange', () => { if (matchMedia('(pointer: coarse)').matches) checkSelection(); });
        document.addEventListener('pointerdown', event => {
            if (cmt.bar?.classList.contains('show') && !cmt.bar.contains(event.target) && !event.target.closest?.('.dc-msg-body')) hideCommentBar();
            if (cmt.expanded && !commentPanel(cmt.expanded)?.contains(event.target) && !event.target.closest?.('[data-shc-cmt-chip]')) collapseExpanded();
            if (cmt.card?.classList.contains('show') && !cmt.card.contains(event.target)) hideCommentCard(true);
        }, true);
        // 滑走：展开的评论离开视口就收起；悬浮卡片和评论栏跟不上滚动，直接收起
        document.addEventListener('scroll', event => {
            if (cmt.card?.classList.contains('show') && !cmt.card.contains(event.target)) hideCommentCard(true);
            if (cmt.expanded) {
                const rect = cmt.expanded.getBoundingClientRect();
                if (rect.bottom < 0 || rect.top > window.innerHeight) collapseExpanded();
            }
            if (cmt.pending && !cmt.bar?.querySelector('textarea').value) hideCommentBar();
        }, true);
        document.addEventListener('mouseover', event => {
            const mark = event.target.closest?.('mark.shc-c-hl');
            if (mark) { if (cmt.card?.dataset.ids !== mark.dataset.ids || !cmt.card.classList.contains('show')) showCommentCard(mark); else clearTimeout(cmt.cardTimer); }
        });
        document.addEventListener('mouseout', event => { if (event.target.closest?.('mark.shc-c-hl') && !event.relatedTarget?.closest?.('mark.shc-c-hl, .shc-c-card')) hideCommentCard(); });
        document.addEventListener('click', async event => {
            const target = event.target;
            if (!target.closest) return;
            const del = target.closest('[data-shc-cmt-del]');
            if (del) { event.preventDefault(); return deleteComment(del.dataset.shcCmtDel); }
            const jump = target.closest('[data-shc-cmt-jump]');
            if (jump) { event.preventDefault(); hideCommentCard(true); return jumpToQuote(jump.dataset.shcCmtJump); }
            const button = target.closest('[data-shc-cmt]');
            if (button) {
                const message = button.closest('.dc-msg');
                const anchor = await ensureAnchor(message);
                if (!anchor) return;
                if (cmt.open.has(anchor)) cmt.open.delete(anchor); else cmt.open.add(anchor);
                applyComments();
                const area = message.querySelector('.shc-c-list textarea');
                if (area) area.focus({ preventScroll: false });
                return;
            }
            const chip = target.closest('[data-shc-cmt-chip]');
            if (chip) expandItem(chip);
        });
        document.addEventListener('input', event => { if (event.target.matches?.('.shc-c-compose textarea')) autoGrow(event.target); });
        document.addEventListener('keydown', event => {
            const area = event.target.closest?.('.shc-c-compose textarea');
            if (!area) {
                if (event.key === 'Escape' && cmt.expanded) {
                    const chip = cmt.expanded;
                    if (commentPanel(chip)?.contains(document.activeElement)) chip.focus({ preventScroll: true });
                    collapseExpanded();
                }
                return;
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); area.form.requestSubmit(); }
            else if (event.key === 'Escape') { const anchor = area.closest('.shc-c-list').dataset.anchor; cmt.open.delete(anchor); area.value = ''; applyComments(); }
        });
        document.addEventListener('submit', async event => {
            const form = event.target.closest?.('[data-shc-cmt-form]');
            if (!form) return;
            event.preventDefault();
            const area = form.querySelector('textarea');
            const body = area.value.trim();
            const anchor = form.closest('.shc-c-list')?.dataset.anchor;
            if (!body || !anchor || form.classList.contains('is-busy')) return;
            form.classList.add('is-busy');
            try { await postComment({ anchor, body }); area.value = ''; cmt.open.delete(anchor); applyComments(); }
            catch (error) { toast(error.message); } finally { form.classList.remove('is-busy'); }
        });
        // 消息渲染完（工具栏出现）或换了对话：补上评论按钮与标记（只监听 #dcThread，避免全局 body 任意 class 变动触发扫描）
        let applyTimer = 0;
        const schedule = () => { clearTimeout(applyTimer); applyTimer = setTimeout(() => { if (cmtActive()) refreshComments(); else if (cmt.sessionId) resetComments(); }, 120); };
        const attachCommentObserver = () => {
            const thread = document.getElementById('dcThread');
            if (!thread || thread.dataset.shcCmtObserved) return Boolean(thread);
            thread.dataset.shcCmtObserved = '1';
            new MutationObserver(records => {
                for (const record of records) {
                    if (record.type === 'attributes') { if (record.target === thread) return schedule(); continue; }
                    if (record.target.closest?.('.dc-msg-body')) continue; // 流式输出只改正文，不会出现新消息或工具栏
                    for (const node of record.addedNodes) {
                        if (node.nodeType === 1 && (node.classList.contains('dc-msg') || node.classList.contains('dc-msg-tools') || node.querySelector?.('.dc-msg-tools'))) return schedule();
                    }
                }
            }).observe(thread, { childList: true, subtree: true });
            new MutationObserver(() => schedule()).observe(thread, { attributes: true, attributeFilter: ['class'] });
            return true;
        };
        if (!attachCommentObserver()) {
            const waiter = new MutationObserver(() => { if (attachCommentObserver()) waiter.disconnect(); });
            waiter.observe(document.body, { childList: true, subtree: true });
        }
    }

    // ── 启动 ──
    function init() {
        ensureStyle();
        initComments();
        refreshInbox().then(() => { if (state.available) { refreshMine(); consumePendingLink(); refreshLanStatus().then(consumePendingLanLink); } });
        const homeVisible = () => !document.hidden && !window.HomeToolFrame?.isOpen?.();
        const loop = () => {
            clearTimeout(state.timers.loop);
            const sid = currentSession();
            const delay = window.HomeToolFrame?.isOpen?.() ? 30000 : (!isShared(sid) ? 8000 : liveHealthy(sid) ? 25000 : 4000);
            state.timers.loop = setTimeout(async () => { if (homeVisible()) await syncActive(); loop(); }, delay);
        };
        loop();
        clearInterval(state.timers.slow);
        state.timers.slow = setInterval(() => { if (homeVisible()) { refreshInbox(); refreshMine(); } }, 30000);
        document.addEventListener('visibilitychange', () => { if (homeVisible()) { refreshInbox(); refreshMine(); syncActive(true); } });
        window.addEventListener('home:tool-frame', event => { if (!event.detail?.open && !document.hidden) { refreshInbox(); refreshMine(); syncActive(true); loop(); } });
        const resetForAuth = () => {
            const hadMine = state.mine.length > 0;
            state.accounts = null; state.mine = []; state.bySession.clear(); state.sessionDetails.clear(); state.sessionFetching.clear(); state.closedLocally.clear(); state.inbox = []; state.skillRequests = []; state.bannerQueue = []; state.available = null;
            window.DragonClawWorkspace?.setSharedWorkspace?.(null);
            if (hadMine) window.dispatchEvent(new CustomEvent('home:conversation-list-changed', { detail: { source: 'mine' } }));
            refreshInbox().then(() => { if (state.available) { refreshMine(); consumePendingLink(); refreshLanStatus().then(consumePendingLanLink); } });
        };
        window.addEventListener('tools:authchange', resetForAuth);
        window.addEventListener('storage', event => { if (!event.key || ['tools_user', 'tools_tenant_id', 'tools_token'].includes(event.key)) resetForAuth(); });
        window.addEventListener('tools:languagechange', () => { renderInbox(); const thread = document.getElementById('dcThread'); const bar = thread?.querySelector('.shc-thread-bar'); if (bar) bar.dataset.sig = ''; renderThreadBar(); });
        const thread = document.getElementById('dcThread');
        if (thread) new MutationObserver(() => { if (currentSession() !== lastSession) { lastSession = currentSession(); renderThreadBar(); } else if (info(currentSession()) && !thread.querySelector(':scope > .shc-thread-bar')) renderThreadBar(); decorateOwn(thread); }).observe(thread, { childList: true });
    }

    function onSessionDeleted(sessionId) {
        if (!sessionId) return;
        state.sessionDetails.delete(sessionId);
        state.mine = state.mine.filter(item => item.sessionId !== sessionId);
        state.bySession.delete(sessionId);
        renderThreadBar();
        window.dispatchEvent(new CustomEvent('home:conversation-list-changed', { detail: { source: 'mine' } }));
    }

    window.HomeSharedConversations = {
        openDialog, renderInto, count, isShared, info, items: listItems, rowIcon, decorateMessage, refresh: () => Promise.all([refreshInbox(), refreshMine()]),
        promptSkillRequest, checkSkillBeforeSend, onSessionDeleted, joinLanLink,
        // 侧栏右键「共享」只给 Dragon Claw 自己的对话：第三方 Agent、频道对话不共享
        available: () => state.available !== false,
        beforeOpen: async sessionId => {
            // 切换对话先断开旧的实时流；新对话的历史渲染完后由 dragon-claw.js 调 connectLive
            disconnectLive();
            if (!isShared(sessionId)) return { ok: true, skipped: true };
            try {
                const res = await api('POST', `/session/${encodeURIComponent(sessionId)}/sync`);
                if (res?.result?.closed) {
                    handleSyncClose(sessionId, res.result);
                    if (res.result.revoked) throw Object.assign(new Error('SHARE_REVOKED'), { revoked: true });
                    return { ok: true, closed: true, result: res.result };
                }
                await refreshMine();
                return { ok: true };
            } catch (error) {
                if (error?.revoked) throw error;
                return {
                    ok: false,
                    syncError: {
                        message: error?.message || String(error || 'Sync failed'),
                        status: error?.status || 0,
                        code: error?.code || '',
                        diagnostics: error?.diagnostics || null
                    }
                };
            }
        },
        syncAfterOpen: sessionId => {
            if (!sessionId || !isShared(sessionId)) return;
            if (currentSession() === sessionId) syncActive(true);
        },
        connectLive,
        disconnectLive,
        sync: syncActive
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
