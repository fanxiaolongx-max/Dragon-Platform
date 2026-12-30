// 全局设置 › 频道对接：WeLink / 微信 / Telegram 助理的连接配置、扫码授权、连通性测试、黑白名单、推送范围、联系人与日志；
// WeLink 另有个人身份（welink-cli）卡片，见 welink-cli-settings.js；「数字人」标签是基座对接配置，见 digital-human-settings.js。
// 两个频道只有「运行状态」「连接配置」不同，助理行为、访问控制、主动推送、联系人、日志共用同一套卡片。
// 由 platform-core.js 在切换到 channels 标签时按需加载；依赖 channels.js（目标选择器与 API）与 qr-code.js。
(function () {
    'use strict';
    if (window.ToolsChannelSettings) return;

    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    // 本文件由 platform-core.js 按需加载：优先用统一弹窗 AppDialog，未加载时直接复用导航栏弹窗（同一套样式）
    const confirmDialog = (message, options = {}) => (window.AppDialog
        ? window.AppDialog.confirm(message, { cancelText: L('取消', 'Cancel'), ...options })
        : window.showPlatformConfirm({ message, cancelText: L('取消', 'Cancel'), ...options }));
    const promptDialog = (message, options = {}) => (window.AppDialog
        ? window.AppDialog.prompt(message, { cancelText: L('取消', 'Cancel'), ...options })
        : window.showPlatformFormDialog({ title: options.title, message, cancelText: L('取消', 'Cancel'), fields: [{ name: 'value', value: options.defaultValue || '', maxLength: options.maxLength }] })
            .then(values => (values ? String(values.value ?? '') : null)));
    const STATE_LABEL = {
        idle: ['未连接', 'Disconnected'],
        starting: ['连接中', 'Connecting'],
        ready: ['已连接', 'Connected'],
        reconnecting: ['重连中', 'Reconnecting'],
        stopping: ['断开中', 'Stopping'],
        failed: ['连接失败', 'Failed']
    };
    const MODE_LABEL = {
        all: ['所有人可用', 'Everyone'],
        whitelist: ['仅白名单', 'Allowlist only'],
        blacklist: ['黑名单禁止', 'Blocklist']
    };

    const CHANNEL_TABS = [
        { id: 'welink', icon: '💼', label: ['WeLink', 'WeLink'] },
        { id: 'weixin', icon: '💬', label: ['微信', 'WeChat'] },
        { id: 'telegram', icon: '✈️', label: ['Telegram', 'Telegram'] },
        { id: 'whatsapp', icon: '🟢', label: ['WhatsApp', 'WhatsApp'] },
        { id: 'ops', icon: '📣', label: ['运营', 'Ops'] }, // 自动化运营群组（channel-ops-settings.js）
        { id: 'digital-human', icon: '🤖', label: ['数字人', 'Digital Human'] } // 数字人基座对接（digital-human-settings.js）
    ];
    // 独立面板：自己加载数据和绑定事件，不走频道的配置 / 状态 / 保存栏
    const PANELS = {
        ops: { src: './tp-static/frontend/js/shared/channel-ops-settings.js', global: 'ToolsChannelOps' },
        'digital-human': { src: './tp-static/frontend/js/shared/digital-human-settings.js', global: 'ToolsDigitalHuman' }
    };
    const CHANNEL_STORE_KEY = 'tools_channel_settings_tab';

    const view = {
        channel: (() => { try { const saved = localStorage.getItem(CHANNEL_STORE_KEY); return ['weixin', 'telegram', 'whatsapp', 'ops', 'digital-human'].includes(saved) ? saved : 'welink'; } catch (_) { return 'welink'; } })(),
        content: null,
        config: null,
        draft: null,
        status: null,
        models: [],
        dirty: false,
        busy: '',
        notice: null,
        saveNotice: null,
        testResult: null,
        qr: null,
        waPairingCode: null,
        targetFilter: { kind: 'all', q: '' },
        targets: [],
        messages: [],
        // 消息日志按需分页：滚动到日志卡片才加载第一页，表格滚到底再加载下一页
        messageLog: { loaded: false, loading: false, hasMore: false, total: 0, error: '', expanded: new Set(), observer: null, epoch: 0 },
        networkPolicy: { weixinDisabled: false, telegramDisabled: false, whatsappDisabled: false, intranet: false },
        loadSeq: 0,
        pollTimer: null
    };
    const MESSAGE_PAGE_SIZE = 30;
    const MESSAGE_PREVIEW_CHARS = 300;
    const channelCache = new Map();
    const scriptPromises = new Map();
    let sharedModelsCache = null;
    let sharedNetworkCache = null;

    const api = (method, path, body) => window.ToolsChannels.request(method, path, body, view.channel);
    const isWeixin = () => view.channel === 'weixin';
    const isTelegram = () => view.channel === 'telegram';
    const isWhatsapp = () => view.channel === 'whatsapp';
    const isPanel = () => Boolean(PANELS[view.channel]);
    const channelLabel = () => (isWeixin() ? L('微信', 'WeChat') : isTelegram() ? 'Telegram' : isWhatsapp() ? 'WhatsApp' : 'WeLink');
    function isChannelDisabledOnIntranet(channelId = view.channel) {
        if (!['weixin', 'telegram', 'whatsapp'].includes(channelId)) return false;
        const policy = view.networkPolicy || {};
        if (channelId === view.channel && view.status?.disabledByIntranet) return true;
        if (channelId === 'weixin') return Boolean(policy.weixinDisabled || policy.intranet);
        if (channelId === 'telegram') return Boolean(policy.telegramDisabled || policy.intranet);
        if (channelId === 'whatsapp') return Boolean(policy.whatsappDisabled || policy.intranet);
        return false;
    }
    const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
    const isCurrentTab = () => typeof window.__isCurrentNavSettingsRender !== 'function' || window.__isCurrentNavSettingsRender('channels', view.content);

    // 按需加载的组件带上内容版本号（与 navbar 的 loadNavLazyScript 一致），更新后浏览器不会继续用旧缓存；并发/重复调用共用同一 Promise
    function loadScript(src, globalName) {
        if (window[globalName]) return Promise.resolve();
        if (scriptPromises.has(src)) return scriptPromises.get(src);
        const pending = (async () => {
            let url = src;
            try {
                const res = await fetch(`/api/asset-version?path=${encodeURIComponent(src)}`, { cache: 'no-store' });
                const data = res.ok ? await res.json() : null;
                if (data && data.version) url = `${src}?v=${encodeURIComponent(data.version)}`;
            } catch (_) { /* 拿不到版本号时按原地址加载 */ }
            await new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = url;
                script.onload = resolve;
                script.onerror = () => reject(new Error(`${src} load failed`));
                document.head.appendChild(script);
            });
        })().catch(error => {
            scriptPromises.delete(src);
            throw error;
        });
        scriptPromises.set(src, pending);
        return pending;
    }

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function ensureStyle() {
        if (document.getElementById('tools-channel-settings-style')) return;
        const style = document.createElement('style');
        style.id = 'tools-channel-settings-style';
        style.textContent = `
.nch{display:flex;flex-direction:column;gap:14px;padding-bottom:70px;color:#0f172a}
.nch-card{border:1px solid #e2e8f0;border-radius:12px;background:#fff;padding:14px 16px}
.nch-card h4{margin:0 0 4px;font-size:14px;font-weight:850;display:flex;align-items:center;gap:8px}
.nch-card>p.nch-desc{margin:0 0 12px;color:#64748b;font-size:12px;line-height:1.6}
.nch-status{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.nch-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:800;background:#f1f5f9;color:#475569}
.nch-pill i{width:8px;height:8px;border-radius:50%;background:currentColor;display:inline-block}
.nch-pill.ok{background:#dcfce7;color:#166534}.nch-pill.warn{background:#fef3c7;color:#92400e}.nch-pill.bad{background:#fee2e2;color:#991b1b}
.nch-actions{display:flex;flex-wrap:wrap;gap:8px;margin-left:auto}
.nch-sdk-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px;padding-top:10px;border-top:1px dashed #e2e8f0}
.nch-sdk-row .nch-muted{flex:1 1 260px;min-width:0;word-break:break-all}
.nch-btn{height:30px;padding:0 12px;border-radius:7px;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap}
.nch-btn:hover:not(:disabled){border-color:#93c5fd;color:#1d4ed8}
.nch-btn.primary{background:#2563eb;border-color:#2563eb;color:#fff}
.nch-btn.danger{color:#b91c1c}
.nch-btn:disabled{opacity:.5;cursor:not-allowed}
.nch-alert{margin-top:10px;padding:10px 12px;border-radius:9px;font-size:12px;line-height:1.6;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412}
.nch-alert.info{background:#eff6ff;border-color:#bfdbfe;color:#1e3a8a}
.nch-alert.ok{background:#f0fdf4;border-color:#bbf7d0;color:#166534}
.nch-alert.bad{background:#fef2f2;border-color:#fecaca;color:#991b1b}
.nch-alert code{font-size:11px;background:rgba(15,23,42,.06);padding:1px 4px;border-radius:4px;word-break:break-all}
.nch-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px 14px}
.nch-field{display:flex;flex-direction:column;gap:5px;font-size:12px;min-width:0}
.nch-field>span{color:#475569;font-weight:700}
.nch-field small{color:#94a3b8;font-weight:500;line-height:1.5}
.nch-field input,.nch-field select,.nch-field textarea{height:32px;border:1px solid #cbd5e1;border-radius:8px;padding:0 10px;font-size:13px;background:#fff;color:#0f172a;min-width:0}
.nch-field textarea{height:64px;padding:8px 10px;resize:vertical;font-family:inherit}
.nch-wide{grid-column:1/-1}
.nch-switch{display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:700;cursor:pointer;user-select:none}
.nch-switch input{width:16px;height:16px;flex:0 0 16px;margin:0;cursor:pointer}
.nch-steps{margin:10px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px;font-size:12px}
.nch-steps li{display:grid;grid-template-columns:20px 110px minmax(0,1fr);gap:6px;align-items:start}
.nch-steps li span:last-child{color:#64748b;word-break:break-all}
.nch-qr{display:flex;flex-wrap:wrap;gap:16px;align-items:center;margin-top:12px;padding:12px;border:1px dashed #cbd5e1;border-radius:10px;background:#f8fafc}
.nch-qr-img{width:184px;height:184px;background:#fff;border-radius:8px;display:flex;align-items:center;justify-content:center;padding:4px}
.nch-qr-img svg{width:100%;height:100%}
.nch-qr-info{flex:1 1 220px;font-size:12px;line-height:1.7;color:#334155;min-width:0}
.nch-qr-info a{color:#2563eb;word-break:break-all}
.nch-access{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px}
.nch-access-col{border:1px solid #e2e8f0;border-radius:10px;padding:12px;background:#f8fafc;min-width:0}
.nch-access-col h5{margin:0 0 8px;font-size:13px;font-weight:850}
.nch-seg{display:inline-flex;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;margin-bottom:10px;max-width:100%}
.nch-seg button{border:0;background:#fff;color:#334155;padding:0 10px;height:28px;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap}
.nch-seg button.active{background:#2563eb;color:#fff}
.nch-chips{display:flex;flex-wrap:wrap;gap:6px;min-height:28px;align-items:center}
.nch-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:3px 4px 3px 9px;border-radius:999px;background:#e0e7ff;color:#3730a3;font-size:12px;font-weight:700}
.nch-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nch-chip button{border:0;background:transparent;color:inherit;cursor:pointer;font-size:14px;line-height:1;padding:0 4px}
.nch-chip.black{background:#fee2e2;color:#991b1b}
.nch-chip.group{background:#dcfce7;color:#166534}
.nch-muted{color:#94a3b8;font-size:12px}
.nch-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px}
.nch-row input:not([type="checkbox"]):not([type="radio"]){flex:1 1 160px;min-width:0;height:30px;border:1px solid #cbd5e1;border-radius:7px;padding:0 8px;font-size:12px}
.nch-row .nch-switch{white-space:nowrap;flex-shrink:0}
.nch-row .nch-switch input{flex:0 0 16px;width:16px;height:16px;min-width:16px;max-width:16px;padding:0;border:0}
.nch-table-wrap{overflow:auto;max-height:340px;border:1px solid #e2e8f0;border-radius:10px;margin-top:10px}
.nch-table{width:100%;border-collapse:collapse;font-size:12px}
.nch-table th,.nch-table td{padding:7px 10px;border-bottom:1px solid #f1f5f9;text-align:left;vertical-align:top}
.nch-table th{position:sticky;top:0;background:#f8fafc;color:#475569;font-weight:800;z-index:1;white-space:nowrap}
.nch-table td.nch-text{max-width:360px;white-space:pre-wrap;word-break:break-word;color:#334155}
.nch-table .nch-id{color:#94a3b8;font-size:11px;word-break:break-all}
.nch-badge{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:800;background:#f1f5f9;color:#475569;white-space:nowrap}
.nch-badge.ok{background:#dcfce7;color:#166534}.nch-badge.bad{background:#fee2e2;color:#991b1b}.nch-badge.warn{background:#fef3c7;color:#92400e}
.nch-link{border:0;background:none;color:#2563eb;cursor:pointer;font-size:12px;padding:0 4px}
.nch-link.danger{color:#b91c1c}
.nch-code{margin:8px 0 0;padding:10px 12px;border-radius:8px;background:#0f172a;color:#e2e8f0;font-size:11px;line-height:1.6;overflow:auto;white-space:pre}
.nch-diag pre{max-height:320px;overflow:auto;background:#0f172a;color:#e2e8f0;border-radius:8px;padding:10px;font-size:11px;white-space:pre-wrap;word-break:break-all}
.nch-tabs{display:flex;gap:8px;flex-wrap:wrap}
.nch-tab{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 14px;border-radius:9px;border:1px solid #cbd5e1;background:#fff;color:#334155;font-size:13px;font-weight:800;cursor:pointer}
.nch-tab.active{background:#0f172a;border-color:#0f172a;color:#fff}
.nch-tab i{width:7px;height:7px;border-radius:50%;background:#cbd5e1;display:inline-block}
.nch-tab i.ok{background:#22c55e}
.nch-kv{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px 14px;margin-top:10px;font-size:12px}
.nch-kv div{min-width:0;word-break:break-all}.nch-kv b{color:#475569;margin-right:6px}
.nch-savebar{position:sticky;bottom:0;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:flex-end;padding:10px 12px;margin-top:-4px;border:1px solid #e2e8f0;border-radius:12px;background:#fff;box-shadow:0 -6px 18px rgba(15,23,42,.06);z-index:2}
.nch-savebar [data-role="save-state"]{flex:1 1 160px;font-size:12px;color:#475569;overflow-wrap:anywhere}
.nch-savebar [data-role="save-state"].dirty{color:#92400e;font-weight:800}
.nch-savebar [data-role="save-state"].bad{color:#b91c1c}
:is(html[data-theme="dark"],html[data-platform-theme="dark"]) .nch-savebar{background:var(--nsw-side,#15181d);border-color:var(--nsw-line,#334155)}
:is(html[data-theme="dark"],html[data-platform-theme="dark"]) .nch-savebar [data-role="save-state"]{color:var(--nsw-ink2,#cbd5e1)}
:is(html[data-theme="dark"],html[data-platform-theme="dark"]) .nch-savebar [data-role="save-state"].dirty{color:#fcd34d}
:is(html[data-theme="dark"],html[data-platform-theme="dark"]) .nch-savebar [data-role="save-state"].bad{color:#fca5a5}
@media (max-width:640px){.nch-actions{margin-left:0}.nch-steps li{grid-template-columns:20px minmax(0,1fr)}.nch-steps li span:last-child{grid-column:2}}
`;
        document.head.appendChild(style);
    }

    // ── 数据 ─────────────────────────────────────────────
    function saveChannelCache(channel) {
        if (!channel || PANELS[channel] || !view.config || !view.status) return;
        channelCache.set(channel, {
            config: clone(view.config),
            status: clone(view.status),
            models: view.models.slice(),
            networkPolicy: view.networkPolicy ? { ...view.networkPolicy } : { weixinDisabled: false, telegramDisabled: false, whatsappDisabled: false, intranet: false },
            targets: view.targets.slice()
        });
    }

    function applyChannelCache(channel, { preserveDraft = false } = {}) {
        const cached = channelCache.get(channel);
        if (!cached) return false;
        view.config = clone(cached.config);
        if (!preserveDraft || !view.dirty || !view.draft) {
            view.draft = clone(cached.config);
            view.draft.sk = '';
            view.draft.token = '';
            view.dirty = false;
        }
        view.status = clone(cached.status);
        view.models = (cached.models.length ? cached.models : (sharedModelsCache || [])).slice();
        view.networkPolicy = {
            weixinDisabled: false,
            telegramDisabled: false,
            whatsappDisabled: false,
            intranet: false,
            ...(cached.networkPolicy || {}),
            ...(sharedNetworkCache || {})
        };
        if (cached.status?.disabledByIntranet && channel === 'weixin') view.networkPolicy.weixinDisabled = true;
        if (cached.status?.disabledByIntranet && channel === 'telegram') view.networkPolicy.telegramDisabled = true;
        if (cached.status?.disabledByIntranet && channel === 'whatsapp') view.networkPolicy.whatsappDisabled = true;
        view.targets = cached.targets.slice();
        resetMessageLog();
        return true;
    }

    function updateModelSelectOptions() {
        const select = view.content?.querySelector('select[data-path="modelId"]');
        if (!select || !view.draft) return;
        const currentValue = view.draft.modelId || '';
        const optionsHtml = `<option value="">${esc(L('跟随当前激活方案', 'Follow active profile'))}</option>` +
            view.models.map(model => `<option value="${esc(model.id)}" ${currentValue === model.id ? 'selected' : ''}>${esc(model.name || model.id)}</option>`).join('');
        select.innerHTML = optionsHtml;
    }

    function rerenderChannelTabs() {
        const el = view.content?.querySelector('[data-role="channel-tabs"]');
        if (el) el.outerHTML = renderChannelTabsHtml();
    }

    async function fetchTargetsData() {
        try {
            const params = new URLSearchParams({ limit: '500' });
            if (view.targetFilter.kind !== 'all') params.set('kind', view.targetFilter.kind);
            if (view.targetFilter.q) params.set('q', view.targetFilter.q);
            return (await api('GET', `/targets?${params}`)).items || [];
        } catch (_) {
            return null;
        }
    }

    // 关键路径只等待 config + status，慢速外部探测（/available）与大数据量接口（/targets、/models）并发加载后渐进刷新
    async function loadAll({ silent = false } = {}) {
        const channel = view.channel;
        const seq = ++view.loadSeq;
        if (isPanel()) {
            // 独立面板（运营 / 数字人）自己加载数据；这里只占位，避免频道相关逻辑读到空配置
            Object.assign(view, { config: {}, draft: {}, status: {}, dirty: false });
            await loadScript(PANELS[channel].src, PANELS[channel].global);
            if (seq === view.loadSeq && view.channel === channel && isCurrentTab()) render();
            return;
        }
        const configP = api('GET', '/config');
        const statusP = api('GET', '/status');
        const modelsP = fetch('/api/ai/models', { headers: authHeaders() })
            .then(res => (res.ok ? res.json() : { items: [] }))
            .catch(() => ({ items: [] }));
        const availP = fetch('/api/channels/available', { headers: authHeaders(), cache: 'no-store' })
            .then(r => (r.ok ? r.json() : null))
            .catch(() => null);
        const targetsP = fetchTargetsData();

        const [config, status] = await Promise.all([configP, statusP]);
        if (seq !== view.loadSeq || view.channel !== channel || !isCurrentTab()) return;

        const keepDraft = silent && view.dirty && view.draft;
        view.config = config;
        if (!keepDraft) {
            view.draft = clone(config);
            view.draft.sk = '';
            view.draft.token = '';
            view.dirty = false;
            resetMessageLog();
        }
        view.status = status;
        if (!view.models.length && sharedModelsCache) view.models = sharedModelsCache.slice();
        const statusIntranet = Boolean(status?.disabledByIntranet && status?.disabledReason === 'INTRANET_DISABLED');
        view.networkPolicy = {
            weixinDisabled: Boolean(sharedNetworkCache?.weixinDisabled || view.networkPolicy?.weixinDisabled || (channel === 'weixin' && status?.disabledByIntranet) || statusIntranet),
            telegramDisabled: Boolean(sharedNetworkCache?.telegramDisabled || view.networkPolicy?.telegramDisabled || (channel === 'telegram' && status?.disabledByIntranet) || statusIntranet),
            whatsappDisabled: Boolean(sharedNetworkCache?.whatsappDisabled || view.networkPolicy?.whatsappDisabled || (channel === 'whatsapp' && status?.disabledByIntranet) || statusIntranet),
            intranet: Boolean(sharedNetworkCache?.intranet || view.networkPolicy?.intranet || statusIntranet)
        };
        saveChannelCache(channel);
        render();

        Promise.allSettled([modelsP, availP, targetsP]).then(([modelsRes, availRes, targetsRes]) => {
            if (seq !== view.loadSeq || view.channel !== channel || !isCurrentTab()) return;
            if (modelsRes.status === 'fulfilled' && modelsRes.value) {
                const nextModels = Array.isArray(modelsRes.value.items) ? modelsRes.value.items : (Array.isArray(modelsRes.value.models) ? modelsRes.value.models : []);
                sharedModelsCache = nextModels;
                if (nextModels.length !== view.models.length || nextModels.some((m, idx) => view.models[idx]?.id !== m.id)) {
                    view.models = nextModels;
                    updateModelSelectOptions();
                }
            }
            if (availRes.status === 'fulfilled' && availRes.value) {
                const avail = availRes.value;
                const net = avail.network || {};
                const nextPolicy = {
                    weixinDisabled: Boolean(net.weixinDisabled ?? avail?.summary?.weixin?.disabledByIntranet),
                    telegramDisabled: Boolean(net.telegramDisabled ?? avail?.summary?.telegram?.disabledByIntranet),
                    whatsappDisabled: Boolean(net.whatsappDisabled ?? avail?.summary?.whatsapp?.disabledByIntranet),
                    intranet: Boolean(net.intranet)
                };
                sharedNetworkCache = nextPolicy;
                const changed = ['weixinDisabled', 'telegramDisabled', 'whatsappDisabled', 'intranet']
                    .some(k => Boolean(view.networkPolicy?.[k]) !== Boolean(nextPolicy[k]));
                view.networkPolicy = nextPolicy;
                if (changed) {
                    rerenderChannelTabs();
                    renderStatusCard();
                    if (isWeixin() || isTelegram() || isWhatsapp()) rerenderConnection();
                }
            }
            if (targetsRes.status === 'fulfilled' && Array.isArray(targetsRes.value)) {
                view.targets = targetsRes.value;
                rerenderSection('targets-card', renderTargetsCard());
            }
            saveChannelCache(channel);
        });
    }

    function authHeaders() {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        return token ? { Authorization: `Bearer ${token}` } : {};
    }

    async function loadTargets() {
        const items = await fetchTargetsData();
        view.targets = items || [];
    }

    function resetMessageLog() {
        const log = view.messageLog;
        log.observer?.disconnect();
        Object.assign(log, { loaded: false, loading: false, hasMore: false, total: 0, error: '', observer: null, epoch: log.epoch + 1 });
        log.expanded.clear();
        view.messages = [];
    }

    // reset：重新取第一页（刷新、测试推送后）；否则按最后一条 id 取更早一页
    async function loadMessages({ reset = false } = {}) {
        const log = view.messageLog;
        if (log.loading && !reset) return;
        if (!reset && log.loaded && !log.hasMore) return;
        const epoch = reset ? ++log.epoch : log.epoch;
        const before = reset ? 0 : view.messages[view.messages.length - 1]?.id || 0;
        log.loading = true;
        log.error = '';
        rerenderMessageLog();
        try {
            const data = await api('GET', `/messages?limit=${MESSAGE_PAGE_SIZE}${before ? `&before=${before}` : ''}`);
            if (epoch !== log.epoch) return; // 期间刷新过，丢弃旧请求
            const items = Array.isArray(data.items) ? data.items : [];
            view.messages = reset ? items : [...view.messages, ...items.filter(item => !view.messages.some(row => row.id === item.id))];
            if (reset) log.expanded.clear();
            Object.assign(log, { loaded: true, hasMore: Boolean(data.hasMore), total: Number(data.total) || view.messages.length });
        } catch (error) {
            if (epoch === log.epoch) log.error = error.message || String(error);
        } finally {
            if (epoch === log.epoch) {
                log.loading = false;
                // 刷新回到最新一页的顶部，避免沿用旧滚动位置立刻触发下一页
                rerenderMessageLog({ toTop: reset });
            }
        }
    }

    async function refreshStatus() {
        if (isPanel()) return;
        try {
            const wasConfigured = Boolean(view.status?.configured);
            view.status = await api('GET', '/status');
            if (isWhatsapp() && view.waPairingCode && !wasConfigured && view.status?.configured) {
                view.waPairingCode = null;
                await loadAll({ silent: true });
                setNotice('ok', L('WhatsApp 设备配对成功，凭据已保存', 'WhatsApp device linked and credentials saved'));
                return;
            }
            renderStatusCard();
        } catch (_) { /* 轮询失败忽略 */ }
    }

    function markDirty() {
        view.dirty = true;
        view.saveNotice = null;
        renderSaveBar();
    }

    function renderSaveBar() {
        const bar = view.content?.querySelector('[data-role="save-state"]');
        if (!bar) return;
        const saving = view.busy === 'save';
        const notice = view.saveNotice;
        const savedAt = view.config.updatedAt && new Date(view.config.updatedAt).toLocaleString();
        bar.textContent = saving ? L('正在保存配置…', 'Saving settings…')
            : notice?.text || (view.dirty ? L('有未保存的修改', 'Unsaved changes')
                : savedAt ? L('上次保存：' + savedAt, 'Last saved: ' + savedAt) : L('尚未保存过配置', 'Not saved yet'));
        bar.classList.toggle('dirty', view.dirty && !notice && !saving);
        bar.classList.toggle('bad', notice?.kind === 'bad' && !saving);
        for (const button of bar.parentElement.querySelectorAll('button')) {
            button.disabled = !view.dirty || Boolean(view.busy);
        }
    }

    function setNotice(kind, text) {
        view.notice = text ? { kind, text } : null;
        renderStatusCard();
    }

    async function runAction(name, task) {
        if (view.busy) return;
        view.busy = name;
        renderStatusCard();
        renderSaveBar();
        try {
            await task();
        } catch (error) {
            if (name === 'save') view.saveNotice = { kind: 'bad', text: L('保存失败：' + error.message, 'Save failed: ' + error.message) };
            else setNotice('bad', error.message);
        } finally {
            view.busy = '';
            renderStatusCard();
            renderSaveBar();
        }
    }

    // ── 渲染 ─────────────────────────────────────────────
    function statePill(status, name = L('网关', 'Gateway')) {
        const state = status?.runtime?.state || 'idle';
        const cls = state === 'ready' ? 'ok' : (['starting', 'reconnecting', 'stopping'].includes(state) ? 'warn' : (state === 'failed' ? 'bad' : ''));
        const label = STATE_LABEL[state] || [state, state];
        return `<span class="nch-pill ${cls}"><i></i>${esc(name)}：${esc(L(label[0], label[1]))}</span>`;
    }

    function renderWeixinStatusHtml() {
        const status = view.status || {};
        const isIntranetDisabled = Boolean(status.disabledByIntranet || view.networkPolicy?.weixinDisabled);
        if (isIntranetDisabled) {
            return `
                <div class="nch-status">
                    <span class="nch-pill bad"><i></i>${esc(L('华为内网已自动禁用', 'Disabled on Huawei intranet'))}</span>
                    <span class="nch-pill"><i></i>${esc(L('长轮询：已停止', 'Polling: stopped'))}</span>
                    <span class="nch-muted">${esc(status.disabledHint || L('华为内网无法访问微信外网服务（ilinkai.weixin.qq.com）', 'Cannot reach WeChat on Huawei intranet'))}</span>
                </div>
                <div class="nch-alert" style="background:#fef3c7;border-color:#fde68a;color:#92400e;margin-top:12px">
                    🌐 <strong>${esc(L('华为内网环境提示', 'Huawei Intranet Notice'))}</strong>：${esc(status.disabledHint || L('当前系统处于华为内网环境，无法连接微信外网服务器（ilinkai.weixin.qq.com）。微信助理所有功能（长轮询、扫码登录、主动推送等）已自动禁用。如需在平台中使用频道推送与协同，请使用 WeLink 频道。', 'The system is running on the Huawei intranet and cannot reach the WeChat server (ilinkai.weixin.qq.com). All WeChat assistant features are automatically disabled. Please use WeLink instead.'))}
                </div>`;
        }
        const summary = status.summary || {};
        const running = Boolean(status.runtime && status.runtime.state !== 'idle');
        const busy = view.busy;
        const failure = status.runtime?.failureReason || status.lastError?.message;
        const test = view.testResult;
        const oc = status.openclaw || {};
        const conflict = oc.sameToken && oc.pluginEnabled;
        return `
            <div class="nch-status">
                <span class="nch-pill ${status.configured ? 'ok' : 'bad'}"><i></i>${esc(status.configured ? L('已登录 bot', 'Bot linked') : L('未登录', 'Not linked'))}</span>
                ${statePill(status, L('长轮询', 'Polling'))}
                <span class="nch-pill ${status.enabled ? 'ok' : ''}"><i></i>${esc(status.enabled ? L('已启用', 'Enabled') : L('未启用', 'Disabled'))}</span>
                <span class="nch-muted">${esc(L(`联系人 ${summary.users || 0}（可推送 ${summary.pushableUsers || 0}）`, `Contacts ${summary.users || 0} (${summary.pushableUsers || 0} pushable)`))}</span>
                <div class="nch-actions">
                    <button type="button" class="nch-btn primary" data-action="test" ${busy ? 'disabled' : ''}>${esc(busy === 'test' ? L('测试中…', 'Testing…') : L('测试连通性', 'Test connection'))}</button>
                    ${running
                        ? `<button type="button" class="nch-btn" data-action="restart" ${busy ? 'disabled' : ''}>${esc(busy === 'restart' ? L('重启中…', 'Restarting…') : L('重启连接', 'Restart'))}</button>
                           <button type="button" class="nch-btn danger" data-action="disconnect" ${busy ? 'disabled' : ''}>${esc(L('断开', 'Disconnect'))}</button>`
                        : `<button type="button" class="nch-btn" data-action="connect" ${busy || !status.configured ? 'disabled' : ''}>${esc(busy === 'connect' ? L('连接中…', 'Connecting…') : L('立即连接', 'Connect'))}</button>`}
                </div>
            </div>
            <div class="nch-kv">
                <div><b>Bot</b>${esc(status.bot?.id || '—')}</div>
                <div><b>${esc(L('绑定微信', 'Owner'))}</b>${esc(status.bot?.ownerUserId || '—')}</div>
                <div><b>${esc(L('凭据来源', 'Source'))}</b>${esc(({ qrcode: L('平台扫码', 'QR login'), openclaw: L('OpenClaw 导入', 'From OpenClaw'), manual: L('手动', 'Manual') })[status.bot?.source] || '—')}</div>
                <div><b>${esc(L('最近轮询', 'Last poll'))}</b>${esc(status.lastPollAt ? window.ToolsChannels.relativeTime(status.lastPollAt) : '—')}</div>
            </div>
            <div class="nch-sdk-row">
                <span class="nch-muted">${esc(oc.available
                    ? L(`本机 OpenClaw 已登录微信 bot ${oc.accountId}${oc.sameToken ? '（与平台当前使用的是同一个）' : ''}；OpenClaw 微信插件：${oc.pluginEnabled === false ? '已暂停' : '运行中'}`, `Local OpenClaw has WeChat bot ${oc.accountId}${oc.sameToken ? ' (same as the platform)' : ''}; OpenClaw WeChat plugin: ${oc.pluginEnabled === false ? 'paused' : 'running'}`)
                    : L('未检测到本机 OpenClaw 的微信登录信息，可直接用下方「扫码登录」。', 'No local OpenClaw WeChat login found; use QR login below.'))}</span>
                ${oc.available ? `<button type="button" class="nch-btn ${status.configured ? '' : 'primary'}" data-action="openclaw-import" ${busy ? 'disabled' : ''}>${esc(busy === 'openclaw-import' ? L('导入中…', 'Importing…') : L('导入 OpenClaw 微信凭据', 'Import from OpenClaw'))}</button>` : ''}
                ${oc.available && oc.pluginEnabled !== false ? `<button type="button" class="nch-btn ${conflict ? 'primary' : ''}" data-action="openclaw-pause" ${busy ? 'disabled' : ''}>${esc(busy === 'openclaw-pause' ? L('暂停中…', 'Pausing…') : L('暂停 OpenClaw 微信', 'Pause OpenClaw WeChat'))}</button>` : ''}
                ${oc.available && oc.pluginEnabled === false ? `<button type="button" class="nch-link" data-action="openclaw-resume" ${busy ? 'disabled' : ''}>${esc(L('恢复 OpenClaw 微信', 'Resume OpenClaw WeChat'))}</button>` : ''}
            </div>
            ${conflict ? `<div class="nch-alert">⚠️ ${esc(L('OpenClaw 微信插件仍在使用同一个 bot：一个 bot 同时只能由一个客户端收消息，两边会互相抢收。请点击「暂停 OpenClaw 微信」，优先保障本平台。', 'OpenClaw is still polling the same bot; only one client can receive messages. Pause the OpenClaw WeChat plugin.'))}</div>` : ''}
            ${status.stale ? `<div class="nch-alert info">${esc(L('连接参数已修改，当前连接仍使用旧配置；点击「重启连接」生效。', 'Connection settings changed; restart the connection to apply them.'))}</div>` : ''}
            ${failure && status.runtime?.state !== 'ready' ? `<div class="nch-alert bad">${esc(L('最近错误：', 'Last error: '))}${esc(failure)}</div>` : ''}
            ${view.notice ? `<div class="nch-alert ${esc(view.notice.kind)}">${esc(view.notice.text)}</div>` : ''}
            ${test ? `<div class="nch-alert ${test.ok ? 'ok' : 'bad'}"><b>${esc(test.ok ? L('连通性测试通过', 'Connection test passed') : L('连通性测试未通过', 'Connection test failed'))}</b>
                <ul class="nch-steps">${test.steps.map(step => `<li><span>${step.ok ? '✅' : '❌'}</span><b>${esc(step.label)}</b><span>${esc(step.detail)}</span></li>`).join('')}</ul></div>` : ''}`;
    }

    function renderStatusCardHtml() {
        if (isWeixin()) return renderWeixinStatusHtml();
        if (isTelegram()) return renderTelegramStatusHtml();
        if (isWhatsapp()) return renderWhatsappStatusHtml();
        const status = view.status || {};
        const sdk = status.sdk || {};
        const summary = status.summary || {};
        const running = Boolean(status.runtime && status.runtime.state !== 'idle');
        const busy = view.busy;
        // SDK 缺失时只展示上面的安装/导入提示，不重复显示同一原因的连接错误
        const failure = sdk.available ? (status.runtime?.failureReason || status.lastError?.message) : '';
        const test = view.testResult;
        return `
            <div class="nch-status">
                ${sdk.available
                    ? `<span class="nch-pill ok" title="${esc(sdk.packageDir || '')}"><i></i>SDK ${esc(/unknown/.test(sdk.version || '') ? L('版本未知', 'unknown version') : (sdk.version || ''))} · ${esc(({ imported: L('已导入', 'imported'), builtin: L('平台内置', 'built-in'), global: L('全局安装', 'global'), custom: L('自定义路径', 'custom path') })[sdk.source] || L('项目依赖', 'local'))}</span>`
                    : `<span class="nch-pill bad"><i></i>${esc(L('SDK 未安装', 'SDK missing'))}</span>`}
                ${statePill(status)}
                <span class="nch-pill ${status.enabled ? 'ok' : ''}"><i></i>${esc(status.enabled ? L('已启用', 'Enabled') : L('未启用', 'Disabled'))}</span>
                ${status.assistantInfo?.name ? `<span class="nch-pill">🤖 ${esc(status.assistantInfo.name)}</span>` : ''}
                <span class="nch-muted">${esc(L(`人员 ${summary.users || 0}（可推送 ${summary.pushableUsers || 0}） · 群组 ${summary.groups || 0}（可推送 ${summary.pushableGroups || 0}）`, `People ${summary.users || 0} (${summary.pushableUsers || 0} pushable) · Groups ${summary.groups || 0} (${summary.pushableGroups || 0} pushable)`))}</span>
                <div class="nch-actions">
                    <button type="button" class="nch-btn" data-action="recheck" ${busy ? 'disabled' : ''}>${esc(busy === 'recheck' ? L('检测中…', 'Checking…') : L('重新检测 SDK', 'Re-detect SDK'))}</button>
                    <button type="button" class="nch-btn primary" data-action="test" ${busy ? 'disabled' : ''}>${esc(busy === 'test' ? L('测试中…', 'Testing…') : L('测试连通性', 'Test connection'))}</button>
                    ${running
                        ? `<button type="button" class="nch-btn" data-action="restart" ${busy ? 'disabled' : ''}>${esc(busy === 'restart' ? L('重启中…', 'Restarting…') : L('重启连接', 'Restart'))}</button>
                           <button type="button" class="nch-btn danger" data-action="disconnect" ${busy ? 'disabled' : ''}>${esc(L('断开', 'Disconnect'))}</button>`
                        : `<button type="button" class="nch-btn" data-action="connect" ${busy || !sdk.available ? 'disabled' : ''}>${esc(busy === 'connect' ? L('连接中…', 'Connecting…') : L('立即连接', 'Connect'))}</button>`}
                </div>
            </div>
            <div class="nch-sdk-row">
                <span class="nch-muted">${esc(sdk.available
                    ? L(`SDK 来源：${sdk.packageDir || ''}${sdk.importedAt ? `（${new Date(sdk.importedAt).toLocaleString()} 导入）` : ''}`, `SDK source: ${sdk.packageDir || ''}${sdk.importedAt ? ` (imported ${new Date(sdk.importedAt).toLocaleString()})` : ''}`)
                    : L('内网环境可直接导入 SDK：选择 welink-cli 或 Bot 工程里的 @wecode 文件夹即可。', 'Offline? Import the SDK by choosing the @wecode folder from welink-cli or a bot project.'))}</span>
                <button type="button" class="nch-btn ${sdk.available ? '' : 'primary'}" data-action="sdk-import-folder" ${busy ? 'disabled' : ''}>${esc(busy === 'sdk-import' ? L('导入中…', 'Importing…') : (sdk.available ? L('更新 SDK（文件夹）', 'Update SDK (folder)') : L('导入 SDK 文件夹', 'Import SDK folder')))}</button>
                <button type="button" class="nch-btn" data-action="sdk-import-file" ${busy ? 'disabled' : ''}>${esc(L('选择 index.js', 'Choose index.js'))}</button>
                ${sdk.source === 'imported' ? `<button type="button" class="nch-link danger" data-action="sdk-remove" ${busy ? 'disabled' : ''}>${esc(L('移除已导入', 'Remove imported'))}</button>` : ''}
                <input type="file" data-role="sdk-folder" webkitdirectory directory multiple hidden>
                <input type="file" data-role="sdk-file" accept=".js,.mjs" hidden>
            </div>
            ${!sdk.available ? `<div class="nch-alert">⚠️ ${esc(L(sdk.hint || '', sdk.hintEn || sdk.hint || ''))}${sdk.customPathInvalid ? `<br>${esc(L('当前填写的 SDK 路径下未找到 SDK。', 'No SDK found under the configured SDK path.'))}` : ''}</div>` : ''}
            ${status.stale ? `<div class="nch-alert info">${esc(status.staleReason === 'sdk'
                ? L('SDK 已更新，当前连接仍在使用旧版本；点击「重启连接」生效。', 'The SDK was updated; restart the connection to use it.')
                : L('连接参数已修改，当前连接仍使用旧配置；点击「重启连接」生效。', 'Connection settings changed; restart the connection to apply them.'))}</div>` : ''}
            ${failure && status.runtime?.state !== 'ready' ? `<div class="nch-alert bad">${esc(L('最近错误：', 'Last error: '))}${esc(failure)}</div>` : ''}
            ${view.notice ? `<div class="nch-alert ${esc(view.notice.kind)}">${esc(view.notice.text)}</div>` : ''}
            ${test ? `<div class="nch-alert ${test.ok ? 'ok' : 'bad'}"><b>${esc(test.ok ? L('连通性测试通过', 'Connection test passed') : L('连通性测试未通过', 'Connection test failed'))}</b>
                <ul class="nch-steps">${test.steps.map(step => `<li><span>${step.ok ? '✅' : '❌'}</span><b>${esc(step.label)}</b><span>${esc(step.detail)}</span></li>`).join('')}</ul></div>` : ''}`;
    }

    function renderStatusCard() {
        const el = view.content?.querySelector('[data-role="status-card"]');
        if (el) el.innerHTML = `<h4>📡 ${esc(L('运行状态', 'Status'))}</h4>${renderStatusCardHtml()}`;
    }

    function field(label, inner, hint, wide) {
        return `<label class="nch-field ${wide ? 'nch-wide' : ''}"><span>${esc(label)}</span>${inner}${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
    }

    function input(path, value, attrs = '') {
        return `<input data-path="${esc(path)}" value="${esc(value ?? '')}" ${attrs}>`;
    }

    function renderWeixinConnectionCard() {
        const d = view.draft;
        const qr = view.qr;
        const disabled = Boolean(view.status?.disabledByIntranet || view.networkPolicy?.weixinDisabled);
        return `
            <h4>🔌 ${esc(L('连接配置', 'Connection'))}</h4>
            <p class="nch-desc">${esc(L('平台通过微信 ClawBot（iLink 协议，与 OpenClaw 微信插件同一套接口）接入个人微信：可直接导入本机 OpenClaw 已登录的 bot，或在这里扫码登录一个。配置按数据空间隔离。', 'The platform connects to personal WeChat via ClawBot (iLink, the same API as the OpenClaw WeChat plugin): import the bot already linked in local OpenClaw, or scan to link one here. Settings are for this platform.'))}</p>
            ${disabled ? `<div class="nch-alert" style="background:#fef3c7;border-color:#fde68a;color:#92400e;margin-bottom:12px">🌐 <strong>${esc(L('华为内网环境提示', 'Huawei Intranet Notice'))}</strong>：${esc(view.status?.disabledHint || L('当前检测到华为内网环境，无法访问微信外网服务（ilinkai.weixin.qq.com），微信配置与连接已自动锁定禁用。', 'Huawei intranet environment detected; WeChat servers unreachable, assistant configuration locked.'))}</div>` : ''}
            <label class="nch-switch" style="margin-bottom:12px;${disabled ? 'opacity:0.6;cursor:not-allowed' : ''}"><input type="checkbox" data-path="enabled" ${d.enabled && !disabled ? 'checked' : ''} ${disabled ? 'disabled' : ''}> ${esc(disabled ? L('启用微信助理（华为内网已自动禁用）', 'Enable WeChat assistant (disabled on Huawei intranet)') : L('启用微信助理（保存后自动连接，平台重启后自动恢复）', 'Enable WeChat assistant (connects after saving and on platform start)'))}</label>
            <div class="nch-grid">
                ${field('Bot Token', `<input type="password" data-path="token" value="" maxlength="500" autocomplete="new-password" ${disabled ? 'disabled ' : ''}placeholder="${esc(view.config.hasToken ? L(`已保存 ${view.config.maskedToken}，留空不修改`, `Saved ${view.config.maskedToken}; leave blank to keep`) : L('未设置，建议扫码或从 OpenClaw 导入', 'Not set; scan or import from OpenClaw'))}">`, L('只在服务端保存，界面与日志只显示掩码', 'Stored server-side only; masked in UI and logs'))}
                ${field(L('接口地址', 'API base URL'), input('baseUrl', d.baseUrl, `${disabled ? 'disabled ' : ''}maxlength="500"`), L('扫码或导入时自动填写，一般无需修改', 'Filled by login/import; usually unchanged'))}
                ${field('Bot Agent', input('botAgent', d.botAgent, `${disabled ? 'disabled ' : ''}maxlength="120"`), L('上报给微信的客户端标识（Name/Version）', 'Client identity reported to WeChat (Name/Version)'))}
            </div>
            <div class="nch-row">
                <button type="button" class="nch-btn primary" data-action="qr" ${qr && qr.running || disabled ? 'disabled' : ''}>📱 ${esc(qr && qr.running ? L('等待扫码…', 'Waiting for scan…') : L('扫码登录', 'Scan to link'))}</button>
                ${view.config.hasToken ? `<button type="button" class="nch-btn danger" data-action="clear-token" ${disabled ? 'disabled' : ''}>${esc(L('清除已保存 Token', 'Clear saved token'))}</button>` : ''}
                <span class="nch-muted">${esc(disabled ? L('内网环境下无法与微信服务器建立连接，扫码已停用。', 'Cannot connect to WeChat server on intranet; QR disabled.') : L('用手机微信扫码并确认，成功后自动保存凭据并连接。', 'Scan with WeChat and confirm; credentials are saved and connected automatically.'))}</span>
            </div>
            ${qr && !disabled ? renderQr(qr) : ''}`;
    }

    const BOT_STATE = { ready: 'ok', starting: 'warn', reconnecting: 'warn', failed: 'bad' };

    function renderTelegramStatusHtml() {
        const status = view.status || {};
        const isIntranetDisabled = isChannelDisabledOnIntranet('telegram');
        if (isIntranetDisabled) {
            return `
                <div class="nch-status">
                    <span class="nch-pill bad"><i></i>${esc(L('华为内网已自动禁用', 'Disabled on Huawei intranet'))}</span>
                    <span class="nch-pill"><i></i>${esc(L('收消息：已停止', 'Polling: stopped'))}</span>
                    <span class="nch-muted">${esc(status.disabledHint || L('华为内网无法访问 Telegram 外网服务（api.telegram.org）', 'Cannot reach Telegram on Huawei intranet'))}</span>
                </div>
                <div class="nch-alert" style="background:#fef3c7;border-color:#fde68a;color:#92400e;margin-top:12px">
                    🌐 <strong>${esc(L('华为内网环境提示', 'Huawei Intranet Notice'))}</strong>：${esc(status.disabledHint || L('当前系统处于华为内网环境，无法连接 Telegram 外网服务器（api.telegram.org）。Telegram 助理所有功能（长轮询、Bot 管理、主动推送等）已自动禁用。如需在平台中使用频道推送与协同，请使用 WeLink 频道。', 'The system is running on the Huawei intranet and cannot reach Telegram servers (api.telegram.org). All Telegram assistant features are automatically disabled. Please use WeLink instead.'))}
                </div>`;
        }
        const summary = status.summary || {};
        const bots = status.bots || [];
        const busy = view.busy;
        const running = Boolean(status.runtime && status.runtime.state !== 'idle');
        const test = view.testResult;
        return `
            <div class="nch-status">
                <span class="nch-pill ${status.configured ? 'ok' : 'bad'}"><i></i>${esc(status.configured ? L(`${bots.length} 个 Bot`, `${bots.length} bots`) : L('还没有 Bot', 'No bots'))}</span>
                ${statePill(status, L('收消息', 'Polling'))}
                <span class="nch-pill ${status.enabled ? 'ok' : ''}"><i></i>${esc(status.enabled ? L('已启用', 'Enabled') : L('未启用', 'Disabled'))}</span>
                <span class="nch-muted">${esc(L(`联系人 ${summary.users || 0} · 群组 ${summary.groups || 0}`, `Contacts ${summary.users || 0} · Groups ${summary.groups || 0}`))}</span>
                <div class="nch-actions">
                    <button type="button" class="nch-btn primary" data-action="test" ${busy ? 'disabled' : ''}>${esc(busy === 'test' ? L('测试中…', 'Testing…') : L('测试连通性', 'Test connection'))}</button>
                    ${running
                        ? `<button type="button" class="nch-btn" data-action="restart" ${busy ? 'disabled' : ''}>${esc(busy === 'restart' ? L('重启中…', 'Restarting…') : L('重启连接', 'Restart'))}</button>
                           <button type="button" class="nch-btn danger" data-action="disconnect" ${busy ? 'disabled' : ''}>${esc(L('断开', 'Disconnect'))}</button>`
                        : `<button type="button" class="nch-btn" data-action="connect" ${busy || !status.configured ? 'disabled' : ''}>${esc(busy === 'connect' ? L('连接中…', 'Connecting…') : L('立即连接', 'Connect'))}</button>`}
                </div>
            </div>
            ${bots.length ? `<div class="nch-table-wrap"><table class="nch-table"><thead><tr><th>Bot</th><th>${esc(L('状态', 'Status'))}</th><th>${esc(L('最近收取', 'Last poll'))}</th><th></th></tr></thead><tbody>${bots.map(bot => {
                const label = STATE_LABEL[bot.state] || [bot.state, bot.state];
                return `<tr><td><b>${esc(bot.name)}</b><div class="nch-id">@${esc(bot.username)}</div></td>
                    <td><span class="nch-badge ${BOT_STATE[bot.state] || ''}">${esc(L(label[0], label[1]))}</span>${bot.failureReason ? `<div class="nch-id">${esc(bot.failureReason)}</div>` : ''}</td>
                    <td>${esc(bot.lastPollAt ? window.ToolsChannels.relativeTime(bot.lastPollAt) : '—')}</td>
                    <td style="white-space:nowrap"><button type="button" class="nch-link" data-action="tg-rename" data-id="${esc(bot.id)}" ${busy ? 'disabled' : ''}>${esc(L('改名', 'Rename'))}</button><button type="button" class="nch-link danger" data-action="tg-remove" data-id="${esc(bot.id)}" ${busy ? 'disabled' : ''}>${esc(L('移除', 'Remove'))}</button></td></tr>`;
            }).join('')}</tbody></table></div>` : ''}
            ${status.configured && !status.ownerUserId ? `<div class="nch-alert">⚠️ ${esc(L('还没有填写机主 Telegram ID，目前没有人能使用这些 Bot。请在下方「连接配置」里填写。', 'Set the owner Telegram ID below; nobody can use these bots yet.'))}</div>` : ''}
            ${!running && status.lastError ? `<div class="nch-alert bad">${esc(L('最近错误：', 'Last error: '))}${esc(status.lastError.message)}</div>` : ''}
            ${view.notice ? `<div class="nch-alert ${esc(view.notice.kind)}">${esc(view.notice.text)}</div>` : ''}
            ${test ? `<div class="nch-alert ${test.ok ? 'ok' : 'bad'}"><b>${esc(test.ok ? L('连通性测试通过', 'Connection test passed') : L('连通性测试未通过', 'Connection test failed'))}</b>
                <ul class="nch-steps">${test.steps.map(step => `<li><span>${step.ok ? '✅' : '❌'}</span><b>${esc(step.label)}</b><span>${esc(step.detail)}</span></li>`).join('')}</ul></div>` : ''}`;
    }

    function renderTelegramConnectionCard() {
        const d = view.draft;
        const found = view.status?.openclaw?.available || 0;
        const disabled = isChannelDisabledOnIntranet('telegram');
        return `
            <h4>🔌 ${esc(L('连接配置', 'Connection'))}</h4>
            <p class="nch-desc">${esc(L('可以接入多个 Bot，每个 Bot 的对话互相独立。单聊直接发消息即可；群里需要 @Bot 或回复它的消息。', 'Connect several bots; each keeps separate conversations. In groups, mention the bot or reply to it.'))}</p>
            ${disabled ? `<div class="nch-alert" style="background:#fef3c7;border-color:#fde68a;color:#92400e;margin-bottom:12px">🌐 <strong>${esc(L('华为内网环境提示', 'Huawei Intranet Notice'))}</strong>：${esc(view.status?.disabledHint || L('当前检测到华为内网环境，无法访问 Telegram 外网服务（api.telegram.org），Telegram 配置与连接已自动锁定禁用。', 'Huawei intranet environment detected; Telegram servers unreachable, assistant configuration locked.'))}</div>` : ''}
            <label class="nch-switch" style="margin-bottom:12px;${disabled ? 'opacity:0.6;cursor:not-allowed' : ''}"><input type="checkbox" data-path="enabled" ${d.enabled && !disabled ? 'checked' : ''} ${disabled ? 'disabled' : ''}> ${esc(disabled ? L('启用 Telegram 助理（华为内网已自动禁用）', 'Enable Telegram assistant (disabled on Huawei intranet)') : L('启用 Telegram 助理（保存后自动连接，平台重启后自动恢复）', 'Enable Telegram assistant (connects after saving and on platform start)'))}</label>
            <div class="nch-grid">
                ${field(L('机主 Telegram ID', 'Owner Telegram ID'), input('ownerUserId', d.ownerUserId, `${disabled ? 'disabled ' : ''}inputmode="numeric" maxlength="20" placeholder="123456789"`), L('你本人的数字 ID，可给 @userinfobot 发消息查看。机主始终在白名单内，单聊时拥有这台电脑的完全访问权限', 'Your numeric ID (ask @userinfobot). The owner is always allowed and gets full access to this computer in direct chats'))}
            </div>
            <div class="nch-row">
                <input type="password" data-role="tg-token" maxlength="200" autocomplete="new-password" ${disabled ? 'disabled' : ''} placeholder="${esc(L('粘贴 @BotFather 给的 Bot 令牌', 'Paste the bot token from @BotFather'))}">
                <button type="button" class="nch-btn primary" data-action="tg-add" ${disabled ? 'disabled' : ''}>${esc(L('添加 Bot', 'Add bot'))}</button>
                ${found ? `<button type="button" class="nch-btn" data-action="tg-import" ${disabled ? 'disabled' : ''}>${esc(L(`从 OpenClaw 导入（${found} 个）`, `Import from OpenClaw (${found})`))}</button>` : ''}
            </div>
            <div class="nch-muted" style="margin-top:6px">${esc(disabled ? L('内网环境下无法与 Telegram 服务器建立连接，添加与导入已停用。', 'Cannot connect to Telegram servers on intranet; bot linking disabled.') : L('令牌只保存在服务端，界面与日志不显示。', 'Tokens stay on the server and are never shown.'))}</div>`;
    }

    function renderWhatsappStatusHtml() {
        const status = view.status || {};
        const isIntranetDisabled = isChannelDisabledOnIntranet('whatsapp');
        if (isIntranetDisabled) {
            return `
                <div class="nch-status">
                    <span class="nch-pill bad"><i></i>${esc(L('华为内网已自动禁用', 'Disabled on Huawei intranet'))}</span>
                    <span class="nch-pill"><i></i>${esc(L('多设备连接：已停止', 'Connection: stopped'))}</span>
                    <span class="nch-muted">${esc(status.disabledHint || L('华为内网无法访问 WhatsApp 外网服务（web.whatsapp.com）', 'Cannot reach WhatsApp on Huawei intranet'))}</span>
                </div>
                <div class="nch-alert" style="background:#fef3c7;border-color:#fde68a;color:#92400e;margin-top:12px">
                    🌐 <strong>${esc(L('华为内网环境提示', 'Huawei Intranet Notice'))}</strong>：${esc(status.disabledHint || L('当前系统处于华为内网环境，无法连接 WhatsApp 外网服务（web.whatsapp.com）。WhatsApp 助理所有功能（扫码绑定、配对码、收发消息与主动推送）已自动禁用。如需在平台中使用频道推送与协同，请使用 WeLink 频道。', 'The system is running on the Huawei intranet and cannot reach WhatsApp servers (web.whatsapp.com). All WhatsApp assistant features are automatically disabled. Please use WeLink instead.'))}
                </div>`;
        }
        const summary = status.summary || {};
        const account = status.account || {};
        const running = Boolean(status.runtime && status.runtime.state !== 'idle');
        const busy = view.busy;
        const failure = status.runtime?.failureReason || status.lastError?.message;
        const test = view.testResult;
        return `
            <div class="nch-status">
                <span class="nch-pill ${status.configured ? 'ok' : 'bad'}"><i></i>${esc(status.configured ? L('已绑定设备', 'Device linked') : L('未绑定', 'Not linked'))}</span>
                ${statePill(status, L('多设备连接', 'Multi-device'))}
                <span class="nch-pill ${status.enabled ? 'ok' : ''}"><i></i>${esc(status.enabled ? L('已启用', 'Enabled') : L('未启用', 'Disabled'))}</span>
                <span class="nch-muted">${esc(L(`联系人 ${summary.users || 0} · 群组 ${summary.groups || 0}`, `Contacts ${summary.users || 0} · Groups ${summary.groups || 0}`))}</span>
                <div class="nch-actions">
                    <button type="button" class="nch-btn primary" data-action="test" ${busy ? 'disabled' : ''}>${esc(busy === 'test' ? L('测试中…', 'Testing…') : L('测试连通性', 'Test connection'))}</button>
                    ${running
                        ? `<button type="button" class="nch-btn" data-action="restart" ${busy ? 'disabled' : ''}>${esc(busy === 'restart' ? L('重启中…', 'Restarting…') : L('重启连接', 'Restart'))}</button>
                           <button type="button" class="nch-btn danger" data-action="disconnect" ${busy ? 'disabled' : ''}>${esc(L('断开', 'Disconnect'))}</button>`
                        : `<button type="button" class="nch-btn" data-action="connect" ${busy || !status.configured ? 'disabled' : ''}>${esc(busy === 'connect' ? L('连接中…', 'Connecting…') : L('立即连接', 'Connect'))}</button>`}
                </div>
            </div>
            <div class="nch-kv">
                <div><b>${esc(L('绑定手机号', 'Linked phone'))}</b>${esc(account.phone || '—')}</div>
                <div><b>${esc(L('账号昵称', 'Display name'))}</b>${esc(account.name || '—')}</div>
                <div><b>${esc(L('绑定方式', 'Link method'))}</b>${esc(({ qrcode: L('扫码登录', 'QR scan'), 'pairing-code': L('配对码', 'Pairing code') })[account.source] || '—')}</div>
                <div><b>${esc(L('最近活动', 'Last activity'))}</b>${esc(status.lastEventAt ? window.ToolsChannels.relativeTime(status.lastEventAt) : '—')}</div>
            </div>
            ${failure && status.runtime?.state !== 'ready' ? `<div class="nch-alert bad">${esc(L('最近错误：', 'Last error: '))}${esc(failure)}</div>` : ''}
            ${view.notice ? `<div class="nch-alert ${esc(view.notice.kind)}">${esc(view.notice.text)}</div>` : ''}
            ${test ? `<div class="nch-alert ${test.ok ? 'ok' : 'bad'}"><b>${esc(test.ok ? L('连通性测试通过', 'Connection test passed') : L('连通性测试未通过', 'Connection test failed'))}</b>
                <ul class="nch-steps">${test.steps.map(step => `<li><span>${step.ok ? '✅' : '❌'}</span><b>${esc(step.label)}</b><span>${esc(step.detail)}</span></li>`).join('')}</ul></div>` : ''}`;
    }

    function renderWhatsappConnectionCard() {
        const d = view.draft;
        const qr = view.qr;
        const pair = view.waPairingCode;
        const disabled = isChannelDisabledOnIntranet('whatsapp');
        const linked = Boolean(view.status?.configured || view.config?.linked);
        return `
            <h4>🔌 ${esc(L('连接配置', 'Connection'))}</h4>
            <p class="nch-desc">${esc(L('通过 WhatsApp Web 多设备协议接入个人或业务 WhatsApp（支持「扫码登录」或「8 位手机号配对码」）。人员和群组默认仅白名单，保护亲友对话不被误回；绑定后可直接在 WhatsApp 里「发给自己」与助理对话，群聊中需 @ 提及或回复助理消息触发。', 'Connect personal or business WhatsApp via Linked Devices (QR scan or 8-character pairing code). People and groups default to allowlist-only; after linking, message yourself in WhatsApp to chat directly, or mention/reply to the assistant in groups.'))}</p>
            ${disabled ? `<div class="nch-alert" style="background:#fef3c7;border-color:#fde68a;color:#92400e;margin-bottom:12px">🌐 <strong>${esc(L('华为内网环境提示', 'Huawei Intranet Notice'))}</strong>：${esc(view.status?.disabledHint || L('当前检测到华为内网环境，无法访问 WhatsApp 外网服务（web.whatsapp.com），WhatsApp 配置与连接已自动锁定禁用。', 'Huawei intranet environment detected; WhatsApp servers unreachable, assistant configuration locked.'))}</div>` : ''}
            <label class="nch-switch" style="margin-bottom:8px;${disabled ? 'opacity:0.6;cursor:not-allowed' : ''}"><input type="checkbox" data-path="enabled" ${d.enabled && !disabled ? 'checked' : ''} ${disabled ? 'disabled' : ''}> ${esc(disabled ? L('启用 WhatsApp 助理（华为内网已自动禁用）', 'Enable WhatsApp assistant (disabled on Huawei intranet)') : L('启用 WhatsApp 助理（保存后自动连接，平台重启后自动恢复）', 'Enable WhatsApp assistant (connects after saving and on platform start)'))}</label>
            <div><label class="nch-switch" style="margin-bottom:12px;${disabled ? 'opacity:0.6;cursor:not-allowed' : ''}"><input type="checkbox" data-path="selfChatEnabled" ${d.selfChatEnabled !== false ? 'checked' : ''} ${disabled ? 'disabled' : ''}> ${esc(L('允许「发给自己」直接与助理对话（机主本人在自己的聊天窗里提问）', 'Allow "Message Yourself" chat with the assistant'))}</label></div>
            <div class="nch-grid">
                ${field(L('机主 WhatsApp 手机号', 'Owner WhatsApp phone'), input('ownerPhone', d.ownerPhone, `${disabled ? 'disabled ' : ''}inputmode="numeric" maxlength="20" placeholder="8613800138000"`), L('含国家码纯数字（扫码或配对成功后自动回填）。机主始终在白名单内，单聊拥有完全访问权限', 'Digits with country code (auto-filled after linking). Owner is always allowed with full DM access'))}
            </div>
            <div class="nch-row">
                <button type="button" class="nch-btn primary" data-action="qr" ${qr && qr.running || disabled ? 'disabled' : ''}>📱 ${esc(qr && qr.running ? L('等待扫码…', 'Waiting for scan…') : L('扫码登录', 'Scan QR to link'))}</button>
                ${linked ? `<button type="button" class="nch-btn danger" data-action="wa-logout" ${view.busy ? 'disabled' : ''}>${esc(L('退出关联设备', 'Unlink device'))}</button>` : ''}
                <span class="nch-muted">${esc(disabled ? L('内网环境下无法连接 WhatsApp 服务器，扫码与配对已停用。', 'Cannot connect to WhatsApp servers on intranet; linking disabled.') : L('打开手机 WhatsApp → 设置 → 已关联的设备 → 关联设备 扫码即可。', 'Open WhatsApp → Settings → Linked Devices → Link a Device to scan.'))}</span>
            </div>
            <div class="nch-row">
                <input data-role="wa-pair-phone" inputmode="numeric" maxlength="20" ${disabled ? 'disabled' : ''} value="${esc(d.ownerPhone || '')}" placeholder="${esc(L('或输入含国家码手机号（如 8613800138000）获取配对码', 'Or enter phone with country code (e.g. 8613800138000) for pairing code'))}">
                <button type="button" class="nch-btn" data-action="wa-pair-code" ${disabled || view.busy ? 'disabled' : ''}>🔢 ${esc(view.busy === 'wa-pair-code' ? L('生成中…', 'Generating…') : L('获取 8 位配对码', 'Get pairing code'))}</button>
            </div>
            ${pair && !disabled ? `<div class="nch-alert info" style="margin-top:10px">
                <div><b>${esc(L('WhatsApp 手机号配对码：', 'WhatsApp Pairing Code: '))}</b><code style="font-size:16px;font-weight:800;letter-spacing:2px;padding:3px 8px">${esc(pair.code)}</code></div>
                <div style="margin-top:4px">${esc(L(`请在手机 WhatsApp（${pair.phone}）打开「设置 → 已关联的设备 → 关联设备 → 改用手机号关联」，输入上方 8 位配对码完成绑定（约 3 分钟内有效）。`, `Open WhatsApp (${pair.phone}) → Settings → Linked Devices → Link with phone number instead and enter the 8-character code above (valid for ~3 minutes).`))}</div>
            </div>` : ''}
            ${qr && !disabled ? renderQr(qr) : ''}`;
    }

    // Bot 的增删改立即生效，不走「保存配置」；页面上还没保存的其他修改保留
    function runTelegram(name, method, path, body, done) {
        return runAction(name, async () => {
            view.notice = null;
            const result = await api(method, path, body);
            view.status = result.status;
            view.config = result.config;
            view.draft.bots = clone(result.config.bots);
            rerenderConnection();
            setNotice(result.errors?.length ? 'bad' : 'ok', `${done(result)}${result.errors?.length ? `；${result.errors.join('；')}` : ''}`);
        });
    }

    function renderConnectionCard() {
        if (isWeixin()) return renderWeixinConnectionCard();
        if (isTelegram()) return renderTelegramConnectionCard();
        if (isWhatsapp()) return renderWhatsappConnectionCard();
        const d = view.draft;
        const qr = view.qr;
        const isUnsupported = Boolean(view.status?.sdk?.unsupported);
        return `
            <h4>🔌 ${esc(L('连接配置', 'Connection'))}</h4>
            <p class="nch-desc">${esc(L('平台作为第三方智能助理接入 WeLink 网关。推荐使用「扫码授权」自动创建助理并获取 AK/SK；也可手动填写。配置按数据空间隔离，与 AI 配置一致。', 'The platform registers as a third-party assistant on the WeLink gateway. Scan-to-authorize creates the assistant and fills AK/SK automatically, or enter them manually. Settings are for this platform, like AI settings.'))}</p>
            ${isUnsupported ? `<p class="nch-desc" style="background:var(--v2-chip, #f1f5f9);color:var(--v2-ink3, #475569);border:1px solid var(--v2-line, transparent);padding:8px 10px;border-radius:8px;margin-bottom:12px">💻 ${esc(L('WeLink 频道对接仅支持 Windows 系统，在当前系统上已自动禁用。', 'WeLink channel is only supported on Windows and is automatically disabled on this system.'))}</p>` : ''}
            <label class="nch-switch" style="margin-bottom:12px"><input type="checkbox" data-path="enabled" ${d.enabled && !isUnsupported ? 'checked' : ''} ${isUnsupported ? 'disabled' : ''}> ${esc(L('启用 WeLink 助理（保存后自动连接，平台重启后自动恢复）', 'Enable WeLink assistant (connects after saving and on platform start)'))}</label>
            <div class="nch-grid">
                ${field(L('环境', 'Environment'), `<select data-path="environment" ${isUnsupported ? 'disabled' : ''}><option value="prod" ${d.environment === 'prod' ? 'selected' : ''}>${esc(L('生产 prod', 'Production (prod)'))}</option><option value="uat" ${d.environment === 'uat' ? 'selected' : ''}>${esc(L('测试 uat', 'Test (uat)'))}</option></select>`)}
                ${field('Channel', input('channel', d.channel, `${isUnsupported ? 'disabled ' : ''}maxlength="100" placeholder="GDEClaw"`), L('业务渠道标识，由 WeLink 侧分配', 'Business channel assigned by WeLink'))}
                ${field('Tool Version', input('toolVersion', d.toolVersion, `${isUnsupported ? 'disabled ' : ''}maxlength="40"`))}
                ${field('AK', input('ak', d.ak, `${isUnsupported ? 'disabled ' : ''}maxlength="200" autocomplete="off" spellcheck="false"`))}
                ${field('SK', `<input type="password" data-path="sk" value="" maxlength="200" autocomplete="new-password" ${isUnsupported ? 'disabled ' : ''}placeholder="${esc(view.config.hasSk ? L(`已保存 ${view.config.maskedSk}，留空不修改`, `Saved ${view.config.maskedSk}; leave blank to keep`) : L('未设置', 'Not set'))}">`, L('只在服务端保存，界面与日志只显示掩码', 'Stored server-side only; masked in UI and logs'))}
                ${field(L('网关地址（可选）', 'Gateway URL (optional)'), input('gatewayUrl', d.gatewayUrl, `${isUnsupported ? 'disabled ' : ''}maxlength="500" placeholder="${esc(L('默认使用 SDK 内置地址', 'Uses the SDK default'))}"`))}
                ${field(L('SDK 路径（可选）', 'SDK path (optional)'), input('sdkPath', d.sdkPath, `${isUnsupported ? 'disabled ' : ''}maxlength="500" placeholder="${esc(L('welink-cli 安装目录或 node_modules', 'welink-cli install folder or node_modules'))}"`), L('留空时依次使用平台内置 SDK、项目依赖、npm 全局目录', 'Blank = built-in SDK, then project and npm global modules'), true)}
            </div>
            <div class="nch-row">
                <button type="button" class="nch-btn primary" data-action="qr" ${qr && qr.running || isUnsupported ? 'disabled' : ''}>📱 ${esc(qr && qr.running ? L('等待扫码…', 'Waiting for scan…') : L('扫码授权', 'Scan to authorize'))}</button>
                ${view.config.hasSk ? `<button type="button" class="nch-btn danger" data-action="clear-sk">${esc(L('清除已保存 SK', 'Clear saved SK'))}</button>` : ''}
                <span class="nch-muted">${esc(L('扫码使用上方填写的环境与 Channel，确认后自动保存凭据。', 'Uses the environment and Channel above; credentials are saved after confirmation.'))}</span>
            </div>
            ${qr ? renderQr(qr) : ''}`;
    }

    function renderQr(qr) {
        const display = qr.display || {};
        let image = '';
        if (qr.type === 'qrcode_generated' && (display.weUrl || display.qrcode || qr.qrcode)) {
            try {
                image = window.ToolsQrCode ? window.ToolsQrCode.toSvg(display.weUrl || display.qrcode || qr.qrcode, { scale: 4, border: 2 }) : '';
            } catch (_) { image = ''; }
        }
        const messages = {
            starting: L('正在生成二维码…', 'Generating QR code…'),
            qrcode_generated: isWeixin()
                ? L('请使用手机微信扫描二维码并确认。', 'Scan with WeChat and confirm.')
                : isWhatsapp()
                    ? L('请打开手机 WhatsApp → 设置 → 已关联的设备 → 关联设备，扫描二维码。', 'Open WhatsApp → Settings → Linked Devices → Link a Device and scan this QR code.')
                    : L('请使用 WeLink 扫描二维码并确认授权。', 'Scan with WeLink and confirm.'),
            need_verifycode: qr.retry ? L('数字不匹配，请重新输入手机微信上显示的数字：', 'Mismatch. Re-enter the number shown in WeChat:') : L('请输入手机微信上显示的数字以继续：', 'Enter the number shown in WeChat to continue:'),
            scanned: L('已扫码，正在完成设备绑定…', 'Scanned. Finishing device linking…'),
            expired: L('二维码已过期，正在刷新…', 'QR expired, refreshing…'),
            cancelled: L('已在手机上取消授权。', 'Authorization cancelled.'),
            confirmed: (isWeixin() || isWhatsapp()) ? L('登录成功，凭据已保存。', 'Linked. Credentials saved.') : L('授权成功，AK/SK 已保存。', 'Authorized. AK/SK saved.'),
            failed: L('授权失败：', 'Authorization failed: '),
            error: L('授权失败：', 'Authorization failed: ')
        };
        const failDetail = qr.type === 'failed' ? (qr.serviceError?.message || qr.serviceError?.error || qr.reasonCode || '') : (qr.type === 'error' ? qr.error : '');
        return `<div class="nch-qr">
            ${image ? `<div class="nch-qr-img">${image}</div>` : ''}
            <div class="nch-qr-info">
                <b>${esc(messages[qr.type] || qr.type)}${esc(failDetail || '')}</b>
                ${qr.expiresAt ? `<div>${esc(L('有效期至', 'Expires'))} ${esc(new Date(qr.expiresAt).toLocaleTimeString())}</div>` : ''}
                ${display.pcUrl ? `<div><a href="${esc(display.pcUrl)}" target="_blank" rel="noopener">${esc(L('在 WeLink 桌面端打开授权', 'Open in WeLink desktop'))}</a></div>` : ''}
                ${display.weUrl ? `<div class="nch-muted">${esc(display.weUrl)}</div>` : ''}
                ${qr.type === 'need_verifycode' ? `<div class="nch-row"><input data-role="qr-verify-code" inputmode="numeric" maxlength="12" placeholder="${esc(L('手机上显示的数字', 'Number on phone'))}"><button type="button" class="nch-btn primary" data-action="qr-verify">${esc(L('提交', 'Submit'))}</button></div>` : ''}
                ${qr.assistantInfo ? `<div>🤖 ${esc(qr.assistantInfo.name || '')} ${qr.assistantInfo.desc ? `· ${esc(qr.assistantInfo.desc)}` : ''}</div>` : ''}
            </div>
        </div>`;
    }

    function renderBehaviorCard() {
        const d = view.draft;
        const modelOptions = view.models.map(model => `<option value="${esc(model.id)}" ${d.modelId === model.id ? 'selected' : ''}>${esc(model.name || model.id)}</option>`).join('');
        return `
            <h4>🧠 ${esc(L('助理行为', 'Assistant behavior'))}</h4>
            <p class="nch-desc">${esc(view.channel === 'welink' ? L('通过人员和群组访问名单校验后，WeLink 对话以完全访问模式使用 Dragon Claw 的工具、Skill 和 Dragon 浏览器。系统自动分配按会话归属隔离的 welink-sdk 工作目录；工具操作无需逐项审批。', 'After user and group access checks, WeLink conversations use Dragon Claw tools, Skills and the Dragon browser in full access mode, without per-action approval. A dedicated welink-sdk workspace is isolated by conversation owner.') : (isTelegram() || isWhatsapp()) ? L('机主和超级管理员单聊时可使用 Dragon Claw 的全部工具，工具操作无需逐项审批；名单里的其他人只能查询平台知识与数据。对话记录保存在聊天记录中心。', 'The owner and super admins can use every Dragon Claw tool in direct chats without per-action approval; other allowed people can only query platform knowledge and data. Conversations are saved in the chat history center.') : L(`${channelLabel()} 用户的消息默认交给 Dragon Claw 回答（只读平台知识与数据，不开放工作区与写操作），对话记录按「${view.channel}:账号」保存在聊天记录中心。`, `Messages are answered by Dragon Claw by default (read-only platform knowledge and data, no workspace or write tools). Conversations are saved in the chat history center as "${view.channel}:<account>".`))}</p>
            <div class="nch-grid">
                ${field(L('回复引擎', 'Reply engine'), `<select data-path="replyEngine"><option value="dragon-claw" ${d.replyEngine === 'dragon-claw' ? 'selected' : ''}>Dragon Claw ${esc(L('智能回复', 'AI reply'))}</option><option value="rule" ${d.replyEngine === 'rule' ? 'selected' : ''}>${esc(L('规则回复（不调用模型）', 'Rule reply (no model)'))}</option></select>`)}
                ${field(L('对话模型', 'Model'), `<select data-path="modelId"><option value="">${esc(L('跟随当前激活方案', 'Follow active profile'))}</option>${modelOptions}</select>`, L('来自「AI 助手」中的模型映射', 'From model aliases in AI settings'))}
                <div class="nch-field">
                    <span>${esc(L('便捷指令', 'Shortcuts'))}</span>
                    <label class="nch-switch" style="height:32px"><input type="checkbox" data-path="slashCommandsEnabled" ${d.slashCommandsEnabled ? 'checked' : ''}> ${esc(L('启用斜杠命令 /help /new /whoami /status', 'Enable slash commands /help /new /whoami /status'))}</label>
                </div>
                ${field(L('无权限时的回复', 'Reply when access is denied'), `<textarea data-path="deniedReply" maxlength="500">${esc(d.deniedReply)}</textarea>`, L('留空则静默不回复', 'Leave blank to stay silent'), true)}
            </div>`;
    }

    function chipList(items, kind, cls, removeAction) {
        if (!items.length) return `<span class="nch-muted">${esc(L('名单为空', 'Empty'))}</span>`;
        const names = new Map(view.targets.map(item => [`${item.kind}:${item.id}`, item.name]));
        return items.map((id, index) => {
            const name = names.get(`${kind}:${id}`);
            return `<span class="nch-chip ${cls}" title="${esc(id)}"><span>${esc(name && name !== id ? `${name} (${id})` : id)}</span><button type="button" aria-label="remove" data-action="${removeAction}" data-index="${index}">×</button></span>`;
        }).join('');
    }

    function renderAccessColumn(scope) {
        const rule = view.draft.access[scope];
        const kind = scope === 'users' ? 'user' : 'group';
        const listKey = rule.mode === 'blacklist' ? 'blacklist' : 'whitelist';
        const listLabel = rule.mode === 'blacklist' ? L('黑名单', 'Blocklist') : L('白名单', 'Allowlist');
        return `<div class="nch-access-col">
            <h5>${scope === 'users' ? '👤 ' + esc(L('人员', 'People')) : '👥 ' + esc(L('群组', 'Groups'))}</h5>
            <div class="nch-seg">${['all', 'whitelist', 'blacklist'].map(mode => `<button type="button" class="${rule.mode === mode ? 'active' : ''}" data-action="access-mode" data-scope="${scope}" data-mode="${mode}">${esc(L(MODE_LABEL[mode][0], MODE_LABEL[mode][1]))}</button>`).join('')}</div>
            ${rule.mode === 'all'
                ? `<div class="nch-muted">${esc(scope === 'users' ? L('所有人员都可以使用助理。', 'Everyone can use the assistant.') : (isTelegram() || isWhatsapp()) ? L('不限制群，但群里的人仍要符合左边的人员规则。', 'Any group is fine, but people in it must still pass the People rule.') : L('所有群都可以使用助理。', 'All groups can use the assistant.'))}${rule.whitelist.length || rule.blacklist.length ? esc(L(`（已保存白名单 ${rule.whitelist.length} / 黑名单 ${rule.blacklist.length}，切换模式即可启用）`, ` (saved: ${rule.whitelist.length} allowed / ${rule.blacklist.length} blocked)`)) : ''}</div>`
                : `<div class="nch-muted" style="margin-bottom:6px">${esc(listLabel)} · ${rule[listKey].length}</div>
                   <div class="nch-chips">${((isTelegram() && view.draft.ownerUserId) || (isWhatsapp() && view.draft.ownerPhone)) && scope === 'users' && rule.mode === 'whitelist' ? `<span class="nch-chip"><span>${esc(L('机主本人（始终可用）', 'Owner (always allowed)'))}</span></span>${rule.whitelist.length ? '' : `<span class="nch-muted">${esc(L('其他人都不能用', 'Nobody else can use it'))}</span>`}` : ''}${((isTelegram() && view.draft.ownerUserId) || (isWhatsapp() && view.draft.ownerPhone)) && scope === 'users' && rule.mode === 'whitelist' && !rule.whitelist.length ? '' : chipList(rule[listKey], kind, rule.mode === 'blacklist' ? 'black' : (kind === 'group' ? 'group' : ''), `access-remove-${scope}`)}</div>
                   <div class="nch-row">
                       <button type="button" class="nch-btn" data-action="access-pick" data-scope="${scope}">${esc(L('从历史选择', 'Pick from history'))}</button>
                       <input data-role="access-input-${scope}" maxlength="200" placeholder="${esc(scope === 'users' ? L('输入账号，回车添加', 'Account, Enter to add') : L('输入群 ID，回车添加', 'Group ID, Enter to add'))}">
                       ${rule[listKey].length ? `<button type="button" class="nch-link danger" data-action="access-clear" data-scope="${scope}">${esc(L('清空', 'Clear'))}</button>` : ''}
                   </div>`}
        </div>`;
    }

    function renderAccessCard() {
        const superAdmins = Array.isArray(view.draft.superAdmins) ? view.draft.superAdmins : [];
        const chips = superAdmins.length
            ? superAdmins.map((id, index) => `<span class="nch-chip" title="${esc(id)}"><span>👑 ${esc(id)}</span><button type="button" aria-label="remove" data-action="super-admin-remove" data-index="${index}">×</button></span>`).join('')
            : `<span class="nch-muted">${esc(isTelegram() ? L('机主默认就是超级管理员；可另外添加 Telegram ID', 'The owner is a super admin by default; add more Telegram IDs if needed') : isWhatsapp() ? L('绑定账号的机主默认就是超级管理员；可另外添加 WhatsApp 手机号（含国家码）', 'The linked account owner is a super admin by default; add more WhatsApp phone numbers if needed') : isWeixin() ? L('默认自动识别扫码绑定者本人；可添加其他特权管理员微信 ID', 'Defaults to Bot QR owner; add extra super admins if needed') : L('默认自动识别本机登录的 WeLink 工号；可在此添加同事工号以开放完全控制权限', 'Defaults to local WeLink CLI UID; add colleague IDs here for full access'))}</span>`;
        return `
            <h4>🛡️ ${esc(L('访问控制（黑白名单）', 'Access control'))}</h4>
            <p class="nch-desc">${esc(L('消息需同时通过人员规则与群组规则（群聊时）才会被处理；主动推送同样遵守。白名单模式下只有名单内可用，黑名单模式下名单内被禁止。不知道账号或群 ID 时，可让对方给助理发送 /whoami 查看。', 'A message must pass the people rule and, in groups, the group rule. Pushes follow the same rules. Ask someone to send /whoami to the assistant to find their account or group ID.'))}</p>
            <div class="nch-access">${renderAccessColumn('users')}${renderAccessColumn('groups')}</div>
            <div style="margin-top:16px;padding-top:14px;border-top:1px dashed #e2e8f0">
                <h5>👑 ${esc(L('超级管理员名单（单聊完全访问 & 跨群/单聊查询特权）', 'Super Admins (Full DM Access & Cross-Chat Query)'))}</h5>
                <p class="nch-desc">${esc(L('名单内的用户（及本机 welink-cli 登录本人）与助理单聊时，直接获得宿主机超级管理员权限（完全访问系统、工作区及磁盘文件）；无论在群聊还是单聊中 @助理，均可通过助理查询任何群聊、任何单聊的聊天记录及个人办公内容。群内非名单普通成员仅限查询当前所在本群的内容，无法查询其他群或任何单聊。', 'Super admins (and the local welink-cli signed-in user) get full host access in direct chats, and can ask the assistant in any group or DM to query messages across any group or direct chat. Regular group members can only query messages within their current group.'))}</p>
                <div class="nch-chips" style="margin-bottom:8px">${chips}</div>
                <div class="nch-row">
                    <button type="button" class="nch-btn" data-action="super-admin-pick">${esc(L('从历史选择', 'Pick from history'))}</button>
                    <input data-role="super-admin-input" maxlength="200" placeholder="${esc(isTelegram() ? L('或直接输入 Telegram ID，回车添加', 'Or enter a Telegram ID, Enter to add') : isWhatsapp() ? L('或直接输入 WhatsApp 手机号（含国家码），回车添加', 'Or enter WhatsApp phone with country code, Enter to add') : isWeixin() ? L('或直接输入微信 ID，回车添加', 'Or enter WeChat ID, Enter to add') : L('或直接输入工号/账号，回车添加', 'Or enter WeLink ID, Enter to add'))}">
                    ${superAdmins.length ? `<button type="button" class="nch-link danger" data-action="super-admin-clear">${esc(L('清空', 'Clear'))}</button>` : ''}
                </div>
            </div>`;
    }

    function renderPushCard() {
        const push = view.draft.push;
        const names = new Map(view.targets.map(item => [`${item.kind}:${item.id}`, item]));
        const chips = push.defaultTargets.length
            ? push.defaultTargets.map((item, index) => {
                const known = names.get(`${item.kind}:${item.id}`);
                return `<span class="nch-chip ${item.kind === 'group' ? 'group' : ''}" title="${esc(item.id)}"><span>${item.kind === 'group' ? '👥' : '👤'} ${esc(known?.name || item.id)}${known && !known.canPush ? ' ⚠️' : ''}</span><button type="button" aria-label="remove" data-action="push-remove" data-index="${index}">×</button></span>`;
            }).join('')
            : `<span class="nch-muted">${esc(L('未设置默认推送范围', 'No default recipients'))}</span>`;
        return `
            <h4>📨 ${esc(L('主动推送', 'Proactive push'))}</h4>
            <p class="nch-desc">${esc(isTelegram() ? L('平台其他页面、后台任务可调用推送能力（channel: \'telegram\'）。未指定对象时推送到下方默认范围。只有给 Bot 发过消息的人和群才会出现在可选列表里；消息由对方联系过的那个 Bot 发出。', 'Other pages and jobs can push with channel \'telegram\'. Only people and groups that have messaged a bot are listed; the same bot sends the message.') : isWhatsapp() ? L('平台其他页面、后台任务可调用推送能力（channel: \'whatsapp\'）。未指定对象时推送到下方默认范围，支持向白名单内的联系人与 WhatsApp 群推送。', 'Other pages and jobs can push with channel \'whatsapp\'. Supports pushing to allowlisted contacts and WhatsApp groups.') : isWeixin() ? L('平台其他页面、后台任务可调用推送能力（channel: \'weixin\'）。未指定对象时推送到下方默认范围。只有给助理发过消息的微信联系人才能接收推送（⚠️ 表示暂无可用会话）；微信助理暂不支持向群推送。', 'Other pages and jobs can push with channel \'weixin\'. Only contacts who have messaged the assistant can receive pushes (⚠️ = none yet); group push is not supported.') : L('平台其他页面、后台任务与 Dragon Claw 可调用推送能力。未指定对象时推送到下方默认范围。只有与助理单聊过的人员、使用过助理的群才能接收推送（⚠️ 表示暂无可用会话）。', 'Other pages, background jobs and Dragon Claw can push messages. Without explicit recipients, messages go to the default scope below. Only people who have chatted with the assistant and groups that used it can receive pushes (⚠️ = no session yet).'))}</p>
            <div class="nch-muted" style="margin-bottom:6px">${esc(L('默认推送范围', 'Default recipients'))} · ${push.defaultTargets.length}</div>
            <div class="nch-chips">${chips}</div>
            <div class="nch-row">
                <button type="button" class="nch-btn" data-action="push-pick">${esc(L('从历史选择', 'Pick from history'))}</button>
                ${push.defaultTargets.length ? `<button type="button" class="nch-link danger" data-action="push-clear">${esc(L('清空', 'Clear'))}</button>` : ''}
            </div>
            <label class="nch-switch" style="margin-top:12px"><input type="checkbox" data-path="push.allowUserPush" ${push.allowUserPush ? 'checked' : ''}> ${esc(L('允许普通登录用户调用推送（仅限默认推送范围内的目标）', 'Allow non-admin users to push (default recipients only)'))}</label>
            <div class="nch-grid" style="margin-top:12px">
                ${field(L('测试推送内容', 'Test message'), `<textarea data-role="test-push-text" maxlength="2000">${esc(L('这是一条来自平台的测试推送 ✅', 'Test push from the platform ✅'))}</textarea>`, '', true)}
            </div>
            <div class="nch-row">
                <button type="button" class="nch-btn primary" data-action="push-test-default">${esc(L('发送到默认范围', 'Send to default scope'))}</button>
                <button type="button" class="nch-btn" data-action="push-test-pick">${esc(L('选择对象发送…', 'Choose recipients…'))}</button>
                <span class="nch-muted" data-role="push-result"></span>
            </div>
            <details style="margin-top:10px"><summary class="nch-muted" style="cursor:pointer">${esc(L('开发者调用方式', 'Developer usage'))}</summary>
<pre class="nch-code">// 前端页面（引入 /js/shared/channels.js）
const targets = await ToolsChannels.pickTargets({ channel: '${view.channel}', pushableOnly: true });
await ToolsChannels.push({ channel: '${view.channel}', text: '**月报已发布**', targets, source: '月报' });

// 后端模块（请求上下文内，或先 runWithTenant）
const channels = require('./models/channels');
await channels.push({ channel: '${view.channel}', text: '告警：xxx', targets: [{ kind: '${isWeixin() ? 'user' : 'group'}', id: '${isWeixin() ? '微信用户ID' : '群ID'}' }] });

// Dragon Claw（工作区模式）可调用工具 welink_list_targets / welink_send_message（需审批）</pre></details>`;
    }

    function renderTargetsCard() {
        const rows = view.targets.map(item => `<tr>
            <td>${item.kind === 'group' ? '👥 ' + esc(L('群组', 'Group')) : '👤 ' + esc(L('人员', 'Person'))}</td>
            <td><b>${esc(item.name)}</b><div class="nch-id">${esc(item.id)}</div></td>
            <td>${esc(window.ToolsChannels.relativeTime(item.lastActiveAt))}<div class="nch-id">${esc(new Date(item.lastActiveAt).toLocaleString())}</div></td>
            <td>${esc(item.messageCount)}</td>
            <td>${item.canPush ? `<span class="nch-badge ok">${esc(L('可推送', 'Yes'))}</span>` : `<span class="nch-badge">${esc(item.kind === 'user' ? L('未单聊', 'No DM') : L('无会话', 'No session'))}</span>`}</td>
            <td style="white-space:nowrap"><button type="button" class="nch-link" data-action="target-alias" data-kind="${esc(item.kind)}" data-id="${esc(item.id)}">${esc(L('备注', 'Alias'))}</button><button type="button" class="nch-link danger" data-action="target-delete" data-kind="${esc(item.kind)}" data-id="${esc(item.id)}">${esc(L('删除', 'Delete'))}</button></td>
        </tr>`).join('');
        return `
            <h4>👥 ${esc(L('联系人与群组', 'Contacts & groups'))}</h4>
            <p class="nch-desc">${esc(L('与助理互动过的人员和群组，按最近活跃由近及远排序。可设置备注方便在名单与推送中识别。', 'People and groups that have used the assistant, most recent first. Add aliases to recognise them in lists.'))}</p>
            <div class="nch-row" style="margin-top:0">
                <div class="nch-seg" style="margin:0">${['all', 'user', 'group'].map(kind => `<button type="button" class="${view.targetFilter.kind === kind ? 'active' : ''}" data-action="target-kind" data-kind="${kind}">${esc(kind === 'all' ? L('全部', 'All') : kind === 'user' ? L('人员', 'People') : L('群组', 'Groups'))}</button>`).join('')}</div>
                <input type="search" data-role="target-q" value="${esc(view.targetFilter.q)}" placeholder="${esc(L('搜索账号、名称或备注', 'Search'))}">
                <button type="button" class="nch-btn" data-action="target-refresh">${esc(L('刷新', 'Refresh'))}</button>
            </div>
            <div class="nch-table-wrap"><table class="nch-table">
                <thead><tr><th>${esc(L('类型', 'Type'))}</th><th>${esc(L('名称 / ID', 'Name / ID'))}</th><th>${esc(L('最近活跃', 'Last active'))}</th><th>${esc(L('消息', 'Msgs'))}</th><th>${esc(L('推送', 'Push'))}</th><th></th></tr></thead>
                <tbody>${rows || `<tr><td colspan="6" class="nch-muted">${esc(L('暂无记录', 'No records yet'))}</td></tr>`}</tbody>
            </table></div>`;
    }

    function renderMessageLog() {
        const statusBadge = status => {
            if (status === 'ok') return `<span class="nch-badge ok">${esc(L('成功', 'OK'))}</span>`;
            if (status === 'denied') return `<span class="nch-badge warn">${esc(L('已拒绝', 'Denied'))}</span>`;
            if (status === 'aborted') return `<span class="nch-badge">${esc(L('已中止', 'Aborted'))}</span>`;
            return `<span class="nch-badge bad">${esc(L('失败', 'Error'))}</span>`;
        };
        const log = view.messageLog;
        const rows = view.messages.map(item => {
            const long = item.text.length > MESSAGE_PREVIEW_CHARS;
            const open = log.expanded.has(item.id);
            return `<tr>
            <td style="white-space:nowrap">${esc(new Date(item.createdAt).toLocaleString())}</td>
            <td style="white-space:nowrap">${item.direction === 'in' ? '⬇️ ' + esc(L('收到', 'In')) : '⬆️ ' + esc(item.trigger === 'reply' ? L('回复', 'Reply') : L('推送', 'Push'))}</td>
            <td>${item.kind === 'group' ? '👥' : '👤'} ${esc(item.targetId)}${item.sender && item.sender !== item.targetId ? `<div class="nch-id">${esc(item.sender)}</div>` : ''}</td>
            <td>${statusBadge(item.status)}${item.error ? `<div class="nch-id">${esc(item.error)}</div>` : ''}</td>
            <td class="nch-text">${esc(long && !open ? `${item.text.slice(0, MESSAGE_PREVIEW_CHARS)}…` : item.text)}${long ? ` <button type="button" class="nch-link" data-action="message-expand" data-id="${esc(item.id)}">${esc(open ? L('收起', 'Less') : L('展开全文', 'Show all'))}</button>` : ''}${item.source ? `<div class="nch-id">${esc(item.source)}</div>` : ''}</td>
        </tr>`;
        }).join('');
        // 末行：加载状态 / 加载更多（滚到底自动触发）/ 已全部显示
        const footer = !log.loaded && !log.error
            ? `<tr data-role="messages-more"><td colspan="5" class="nch-muted">${esc(log.loading ? L('正在加载消息日志…', 'Loading message log…') : L('滚动到这里时加载', 'Loads when scrolled into view'))}</td></tr>`
            : log.error
                ? `<tr data-role="messages-more"><td colspan="5" class="nch-muted">${esc(L('加载失败：', 'Failed to load: '))}${esc(log.error)} <button type="button" class="nch-link" data-action="${log.loaded ? 'messages-more' : 'messages-refresh'}">${esc(L('重试', 'Retry'))}</button></td></tr>`
                : !view.messages.length
                    ? `<tr><td colspan="5" class="nch-muted">${esc(L('暂无消息', 'No messages yet'))}</td></tr>`
                    : log.hasMore
                        ? `<tr data-role="messages-more"><td colspan="5" class="nch-muted">${log.loading ? esc(L('正在加载更早的消息…', 'Loading earlier messages…')) : `<button type="button" class="nch-link" data-action="messages-more">${esc(L(`加载更多（已显示 ${view.messages.length} / 共 ${log.total} 条）`, `Load more (${view.messages.length} of ${log.total})`))}</button>`}</td></tr>`
                        : `<tr><td colspan="5" class="nch-muted">${esc(L(`已显示全部 ${view.messages.length} 条`, `All ${view.messages.length} shown`))}</td></tr>`;
        return `
            <h4>🧾 ${esc(L('消息日志', 'Message log'))} <button type="button" class="nch-link" data-action="messages-refresh">${esc(L('刷新', 'Refresh'))}</button>${log.loaded ? `<span class="nch-muted" style="font-weight:400;font-size:12px;margin-left:6px">${esc(L(`共 ${log.total} 条`, `${log.total} total`))}</span>` : ''}</h4>
            <div class="nch-table-wrap" data-role="messages-log"><table class="nch-table">
                <thead><tr><th>${esc(L('时间', 'Time'))}</th><th>${esc(L('方向', 'Direction'))}</th><th>${esc(L('对象', 'Target'))}</th><th>${esc(L('状态', 'Status'))}</th><th>${esc(L('内容', 'Content'))}</th></tr></thead>
                <tbody>${rows}${footer}</tbody>
            </table></div>`;
    }

    function renderMessagesCard() {
        return `<div data-role="messages-log-area">${renderMessageLog()}</div>
            <details class="nch-diag" style="margin-top:12px" data-role="diag"><summary class="nch-muted" style="cursor:pointer">${esc(L('诊断信息（网关状态、调用轨迹、运行日志）', 'Diagnostics (gateway state, traces, logs)'))}</summary><pre data-role="diag-body">${esc(L('展开后加载…', 'Loads when expanded…'))}</pre></details>`;
    }

    function renderChannelTabsHtml() {
        return `<div class="nch-tabs" data-role="channel-tabs">${CHANNEL_TABS.map(tab => {
            const isIntranetDisabled = isChannelDisabledOnIntranet(tab.id);
            const badge = isIntranetDisabled ? ` <span class="nch-pill warn" style="padding:1px 6px;font-size:10px;margin-left:4px">${esc(L('内网禁用', 'Disabled'))}</span>` : '';
            return `<button type="button" class="nch-tab ${tab.id === view.channel ? 'active' : ''}" data-action="channel-tab" data-channel="${tab.id}">${tab.icon} ${esc(L(tab.label[0], tab.label[1]))}${badge}${tab.id === view.channel && !PANELS[tab.id] ? `<i class="${view.status?.connected ? 'ok' : ''}"></i>` : ''}</button>`;
        }).join('')}</div>`;
    }

    function render() {
        const content = view.content;
        if (!content || !view.draft || !isCurrentTab()) return;
        const tabs = renderChannelTabsHtml();
        if (isPanel()) {
            content.innerHTML = `<div class="nch">${tabs}<div data-role="panel-root" style="display:flex;flex-direction:column;gap:14px"></div></div>`;
            window[PANELS[view.channel].global].render(content.querySelector('[data-role="panel-root"]'));
            return;
        }
        content.innerHTML = `
            <div class="nch">
                ${tabs}
                <section class="nch-card" data-role="status-card"></section>
                <section class="nch-card">${renderConnectionCard()}</section>
                ${view.channel !== 'welink' ? '' : '<section class="nch-card" data-role="welink-cli-card"></section>'}
                ${view.channel !== 'welink' ? '' : '<section class="nch-card" data-role="welink-slash-commands-card"></section>'}
                <section class="nch-card">${renderBehaviorCard()}</section>
                <section class="nch-card" data-role="access-card">${renderAccessCard()}</section>
                <section class="nch-card" data-role="push-card">${renderPushCard()}</section>
                <section class="nch-card" data-role="targets-card">${renderTargetsCard()}</section>
                <section class="nch-card" data-role="messages-card">${renderMessagesCard()}</section>
                <div class="nch-savebar">
                    <span data-role="save-state" role="status"></span>
                    <button type="button" class="nch-btn" data-action="reload">${esc(L('放弃修改', 'Discard'))}</button>
                    <button type="button" class="nch-btn primary" data-action="save">${esc(L('保存配置', 'Save'))}</button>
                </div>
            </div>`;
        renderStatusCard();
        renderSaveBar();
        bindMessageLog();
        renderWelinkCliCard();
        renderWelinkSlashCommandsCard();
    }

    // 个人身份（welink-cli）卡片独立维护状态，按需加载（welink-cli-settings.js）
    function renderWelinkCliCard() {
        const el = view.content?.querySelector('[data-role="welink-cli-card"]');
        if (!el) return;
        loadScript('./tp-static/frontend/js/shared/welink-cli-settings.js', 'ToolsWelinkCli')
            .then(() => { if (document.body.contains(el)) window.ToolsWelinkCli.render(el); })
            .catch(error => { el.innerHTML = `<p class="nch-desc">${esc(error.message)}</p>`; });
    }

    // WeLink 斜杠命令管理卡片（测试版 / Beta）按需加载（welink-slash-commands-settings.js）
    function renderWelinkSlashCommandsCard() {
        const el = view.content?.querySelector('[data-role="welink-slash-commands-card"]');
        if (!el) return;
        loadScript('./tp-static/frontend/js/shared/welink-slash-commands-settings.js', 'ToolsWelinkSlashCommands')
            .then(() => { if (document.body.contains(el)) window.ToolsWelinkSlashCommands.render(el); })
            .catch(error => { el.innerHTML = `<p class="nch-desc">${esc(error.message)}</p>`; });
    }

    function rerenderSection(role, html) {
        const el = view.content?.querySelector(`[data-role="${role}"]`);
        if (el) el.innerHTML = html;
        if (role === 'messages-card') bindMessageLog();
    }

    // 只重绘日志表格：保留诊断面板的展开状态与表格滚动位置
    function rerenderMessageLog({ toTop = false } = {}) {
        const area = view.content?.querySelector('[data-role="messages-log-area"]');
        if (!area) return;
        const scrollTop = toTop ? 0 : area.querySelector('[data-role="messages-log"]')?.scrollTop || 0;
        area.innerHTML = renderMessageLog();
        const wrap = area.querySelector('[data-role="messages-log"]');
        if (wrap) wrap.scrollTop = scrollTop;
        bindMessageLog();
    }

    // 日志卡片进入视口才取第一页；表格内滚到末行附近再取下一页。不支持 IntersectionObserver 时直接加载，末行按钮可手动翻页
    function bindMessageLog() {
        const log = view.messageLog;
        log.observer?.disconnect();
        log.observer = null;
        const sentinel = view.content?.querySelector('[data-role="messages-more"]');
        if (!sentinel || log.loading || log.error || (log.loaded && !log.hasMore)) return;
        if (!('IntersectionObserver' in window)) {
            if (!log.loaded) loadMessages({ reset: true });
            return;
        }
        const wrap = view.content.querySelector('[data-role="messages-log"]');
        log.observer = new IntersectionObserver(entries => {
            if (!entries.some(entry => entry.isIntersecting)) return;
            log.observer?.disconnect();
            log.observer = null;
            loadMessages({ reset: !log.loaded });
        }, { root: log.loaded ? wrap : null, rootMargin: log.loaded ? '0px 0px 120px 0px' : '0px 0px 200px 0px' });
        log.observer.observe(sentinel);
    }

    // ── 交互 ─────────────────────────────────────────────
    function setPath(path, value) {
        const parts = path.split('.');
        let cursor = view.draft;
        parts.slice(0, -1).forEach(part => { cursor = cursor[part]; });
        cursor[parts.at(-1)] = value;
        markDirty();
    }

    function addAccessId(scope, id) {
        const rule = view.draft.access[scope];
        const key = rule.mode === 'blacklist' ? 'blacklist' : 'whitelist';
        const value = String(id || '').trim();
        if (!value || rule[key].includes(value)) return;
        rule[key].push(value);
        markDirty();
    }

    async function save(extra = {}) {
        const payload = clone(view.draft);
        if (!payload.sk) delete payload.sk;
        if (!payload.token) delete payload.token;
        Object.assign(payload, extra);
        const result = await api('PUT', '/config', payload);
        view.config = result.config;
        view.draft = clone(result.config);
        view.draft.sk = '';
        view.draft.token = '';
        view.status = result.status;
        view.dirty = false;
        saveChannelCache(view.channel);
        render();
        const st = result.status || {};
        const showResult = (kind, text) => {
            if (view.busy === 'save') view.saveNotice = { kind, text };
            else setNotice(kind, text);
        };
        if (st.enabled && !st.connected && view.channel === 'welink' && !st.sdk?.available) showResult('ok', L('配置已保存（SDK 就绪后即可连接）', 'Settings saved (connect once the SDK is available)'));
        else if (st.lastError && st.enabled && !st.connected) showResult('bad', L(`已保存，但连接失败：${st.lastError.message}`, `Saved, but connection failed: ${st.lastError.message}`));
        else showResult('ok', L('配置已保存', 'Settings saved'));
    }

    async function runQr() {
        if (view.dirty) await save();
        view.waPairingCode = null;
        view.qr = { type: 'starting', running: true };
        render();
        await loadScript('./tp-static/frontend/js/shared/qr-code.js', 'ToolsQrCode').catch(() => {});
        try {
            const res = await fetch(`/api/channels/${view.channel}/qrcode-auth`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...authHeaders() },
                body: JSON.stringify((isWeixin() || isWhatsapp()) ? {} : { environment: view.draft.environment, channel: view.draft.channel })
            });
            if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let final = null;
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop();
                lines.filter(Boolean).forEach(line => {
                    const event = JSON.parse(line);
                    if (event.type === 'snapshot') {
                        // 等待输入验证码时保留已生成的二维码，避免重绘时清掉输入框外的内容
                        view.qr = { ...event.snapshot, running: !['confirmed', 'cancelled', 'failed'].includes(event.snapshot.type) };
                    }
                    if (event.type === 'error') view.qr = { type: 'error', error: event.error, running: false };
                    if (event.type === 'done') final = event;
                });
                rerenderConnection();
            }
            if (view.qr) view.qr.running = false;
            if (final?.saved) {
                view.qr = { type: 'confirmed', assistantInfo: (isWeixin() || isWhatsapp()) ? null : view.config.assistantInfo, running: false };
                await loadAll({ silent: true });
                return;
            }
        } catch (error) {
            view.qr = { type: 'error', error: error.message, running: false };
        }
        rerenderConnection();
    }

    function rerenderConnection() {
        const card = view.content?.querySelector('[data-action="qr"],[data-action="tg-add"],[data-action="wa-pair-code"]')?.closest('.nch-card');
        if (card) card.innerHTML = renderConnectionCard();
    }

    async function sendTestPush(targets) {
        const text = view.content.querySelector('[data-role="test-push-text"]')?.value || '';
        const resultEl = view.content.querySelector('[data-role="push-result"]');
        resultEl.textContent = L('发送中…', 'Sending…');
        try {
            const result = await window.ToolsChannels.push({ channel: view.channel, text, targets, source: L('频道对接 · 测试推送', 'Channels · test push') });
            const failures = result.results.filter(item => !item.ok).map(item => `${item.name}：${item.error}`);
            resultEl.textContent = L(`成功 ${result.sent}，失败 ${result.failed}`, `${result.sent} sent, ${result.failed} failed`) + (failures.length ? ` — ${failures.slice(0, 3).join('；')}` : '');
            if (view.messageLog.loaded) await loadMessages({ reset: true });
        } catch (error) {
            resultEl.textContent = error.message;
        }
    }

    // 从所选文件夹（或单个文件）中找出 bridge-runtime-sdk 的 dist/index.js、index.d.ts 与 package.json
    async function readSdkFiles(fileList) {
        const files = Array.from(fileList || []);
        const rel = file => String(file.webkitRelativePath || file.name).replace(/\\/g, '/');
        let candidates = files.filter(file => /(^|\/)dist\/index\.m?js$/.test(rel(file)));
        if (!candidates.length && files.length === 1 && /\.m?js$/i.test(files[0].name)) candidates = files;
        const preferred = candidates.filter(file => rel(file).includes('bridge-runtime-sdk/'));
        if (preferred.length) candidates = preferred;
        if (!candidates.length) throw new Error(L('所选内容里没有找到 bridge-runtime-sdk/dist/index.js，请选择 @wecode 或 bridge-runtime-sdk 文件夹。', 'No bridge-runtime-sdk/dist/index.js found. Choose the @wecode or bridge-runtime-sdk folder.'));
        if (candidates.length > 1) throw new Error(L('找到多个 dist/index.js，请直接选择 bridge-runtime-sdk 文件夹。', 'Several dist/index.js files found. Choose the bridge-runtime-sdk folder itself.'));
        const entry = candidates[0];
        const dir = rel(entry).replace(/[^/]*$/, '');
        const pkgDir = dir.replace(/dist\/$/, '');
        const types = files.find(file => rel(file) === `${dir}index.d.ts`);
        const pkg = files.find(file => rel(file) === `${pkgDir}package.json`) || files.find(file => rel(file) === `${dir}package.json`);
        return {
            entry: await entry.text(),
            types: types ? await types.text() : '',
            packageJson: pkg ? await pkg.text() : '',
            fileName: rel(entry)
        };
    }

    async function importSdkFrom(fileList) {
        if (!fileList || !fileList.length) return;
        await runAction('sdk-import', async () => {
            view.notice = null;
            const payload = await readSdkFiles(fileList);
            const result = await api('POST', '/sdk/import', payload);
            view.status = result.status;
            const caps = result.sdk.capabilities || {};
            const running = result.status?.runtime && result.status.runtime.state !== 'idle';
            const shownVersion = /unknown/.test(result.sdk.version || '') ? L('（版本未知）', ' (unknown version)') : ` ${result.sdk.version}`;
            setNotice('ok', L(`已导入 SDK${shownVersion}${caps.qrcodeAuth ? '（支持扫码授权）' : '（不含扫码授权）'}${running ? '，点击「重启连接」后生效' : ''}`,
                `Imported SDK${shownVersion}${caps.qrcodeAuth ? ' (QR auth supported)' : ' (no QR auth)'}${running ? '; restart the connection to apply' : ''}`));
        });
    }

    async function switchChannel(channel) {
        if (view.busy || !CHANNEL_TABS.some(tab => tab.id === channel) || channel === view.channel) return undefined;
        if (view.dirty && !await confirmDialog(L('当前频道有未保存的修改，切换后将丢失。继续？', 'Unsaved changes will be lost. Continue?'), { title: L('切换频道', 'Switch channel'), confirmText: L('切换', 'Switch') })) return undefined;
        view.channel = channel;
        try { localStorage.setItem(CHANNEL_STORE_KEY, channel); } catch (_) { /* 仅记住选项卡 */ }
        Object.assign(view, { notice: null, saveNotice: null, testResult: null, qr: null, waPairingCode: null, busy: '', dirty: false, targetFilter: { kind: 'all', q: '' } });
        const hadCache = !isPanel() && applyChannelCache(channel);
        if (hadCache) {
            render();
        } else {
            view.content.innerHTML = `<div class="nav-settings-empty">${esc(L('正在加载频道对接配置…', 'Loading channel settings…'))}</div>`;
        }
        try {
            await loadAll({ silent: hadCache });
        } catch (error) {
            if (!hadCache && view.content && isCurrentTab()) {
                view.content.innerHTML = `<div class="nav-settings-empty">${esc(L('加载失败：', 'Failed to load: '))}${esc(error.message)}</div>`;
            }
        }
        return undefined;
    }

    async function onClick(event) {
        const button = event.target.closest('[data-action]');
        if (!button || !view.content.contains(button)) return;
        const action = button.dataset.action;
        const scope = button.dataset.scope;
        if (action === 'recheck') return runAction('recheck', async () => { view.status = await api('POST', '/sdk/recheck'); setNotice(view.status.sdk.available ? 'ok' : 'bad', view.status.sdk.available ? L('已检测到 SDK', 'SDK detected') : ''); });
        if (action === 'sdk-import-folder' || action === 'sdk-import-file') {
            const input = view.content.querySelector(`[data-role="${action === 'sdk-import-folder' ? 'sdk-folder' : 'sdk-file'}"]`);
            input.value = '';
            input.onchange = () => importSdkFrom(input.files);
            input.click();
            return undefined;
        }
        if (action === 'sdk-remove') {
            if (!await confirmDialog(L('移除已导入的 SDK？之后将回退到平台内置或 welink-cli 安装的版本。', 'Remove the imported SDK? The built-in or welink-cli version will be used instead.'), { title: L('移除 SDK', 'Remove SDK'), tone: 'danger', confirmText: L('移除', 'Remove') })) return undefined;
            return runAction('sdk-remove', async () => { const result = await api('DELETE', '/sdk/import'); view.status = result.status; setNotice('ok', L('已移除导入的 SDK', 'Imported SDK removed')); });
        }
        if (action === 'test') return runAction('test', async () => { view.notice = null; view.testResult = await api('POST', '/test'); view.status = await api('GET', '/status'); });
        if (action === 'connect' || action === 'restart' || action === 'disconnect') {
            return runAction(action, async () => { view.notice = null; view.status = await api('POST', `/${action}`); });
        }
        if (action === 'save' && view.dirty) return runAction('save', () => save());
        if (action === 'reload' && view.dirty && !view.busy) {
            view.draft = { ...clone(view.config), sk: '', token: '' };
            view.dirty = false;
            view.saveNotice = { kind: 'ok', text: L('已放弃未保存的修改', 'Unsaved changes discarded') };
            return render();
        }
        if (action === 'clear-sk') {
            if (!await confirmDialog(L('确定清除已保存的 SK？清除后无法连接网关。', 'Clear the saved SK? The gateway connection will stop working.'), { title: L('清除 SK', 'Clear SK'), tone: 'danger', confirmText: L('清除', 'Clear') })) return;
            return runAction('save', () => save({ clearSk: true }));
        }
        if (action === 'qr') return runQr();
        if (action === 'channel-tab') return switchChannel(button.dataset.channel);
        if (action === 'qr-verify') {
            const code = view.content.querySelector('[data-role="qr-verify-code"]')?.value || '';
            await api('POST', '/qrcode-auth/verify', { code });
            view.qr = { ...view.qr, type: 'scanned' };
            return rerenderConnection();
        }
        if (action === 'clear-token') {
            if (!await confirmDialog(L('确定清除已保存的微信 bot token？清除后微信助理将无法收发消息。', 'Clear the saved WeChat bot token? The assistant will stop working.'), { title: L('清除 Token', 'Clear token'), tone: 'danger', confirmText: L('清除', 'Clear') })) return undefined;
            return runAction('save', () => save({ clearToken: true }));
        }
        if (action === 'openclaw-import') {
            if (view.config.hasToken && !await confirmDialog(L('用本机 OpenClaw 已登录的微信 bot 覆盖当前凭据？', 'Replace the current credentials with the bot linked in local OpenClaw?'), { title: L('导入 OpenClaw 凭据', 'Import from OpenClaw'), confirmText: L('导入', 'Import') })) return undefined;
            return runAction('openclaw-import', async () => {
                if (view.dirty) await save();
                const result = await api('POST', '/openclaw/import');
                await loadAll();
                render();
                const oc = result.status?.openclaw || {};
                setNotice('ok', L(`已导入 OpenClaw 微信 bot ${result.accountId}${oc.pluginEnabled !== false ? '。OpenClaw 仍在收这个 bot 的消息，请点击「暂停 OpenClaw 微信」' : ''}${result.status?.enabled ? '' : '；勾选「启用微信助理」并保存后开始收消息'}`, `Imported OpenClaw bot ${result.accountId}${oc.pluginEnabled !== false ? '. OpenClaw is still polling it; pause the OpenClaw WeChat plugin' : ''}`));
            });
        }
        if (action === 'openclaw-pause' || action === 'openclaw-resume') {
            const pause = action === 'openclaw-pause';
            if (!await confirmDialog(pause
                ? L('暂停 OpenClaw 的微信插件并重启 OpenClaw 网关？OpenClaw 将不再收发微信消息，其他频道不受影响（网关重启期间短暂不可用）。', 'Disable the OpenClaw WeChat plugin and restart the OpenClaw gateway? Other OpenClaw channels keep working.')
                : L('恢复 OpenClaw 的微信插件并重启 OpenClaw 网关？若与本平台使用同一个 bot，两边会抢收消息。', 'Re-enable the OpenClaw WeChat plugin and restart its gateway? If it shares the bot with the platform, both will compete for messages.'),
            { title: pause ? L('暂停 OpenClaw 微信', 'Pause OpenClaw WeChat') : L('恢复 OpenClaw 微信', 'Resume OpenClaw WeChat'), tone: pause ? 'danger' : undefined, confirmText: pause ? L('暂停', 'Pause') : L('恢复', 'Resume') })) return undefined;
            return runAction(action, async () => {
                const result = await api('POST', `/openclaw/${pause ? 'pause' : 'resume'}`);
                view.status = result.status;
                setNotice(result.restartNote ? 'bad' : 'ok', result.restartNote
                    ? L(`已修改 OpenClaw 配置，但网关重启失败，请手动执行 openclaw gateway restart：${result.restartNote}`, `Config changed but gateway restart failed: ${result.restartNote}`)
                    : (pause ? L('已暂停 OpenClaw 微信插件，OpenClaw 网关已重启', 'OpenClaw WeChat plugin paused; gateway restarted') : L('已恢复 OpenClaw 微信插件', 'OpenClaw WeChat plugin resumed')));
            });
        }
        if (action === 'wa-pair-code') {
            const phone = view.content.querySelector('[data-role="wa-pair-phone"]')?.value.trim();
            if (!phone) return setNotice('bad', L('请先输入包含国家码的 WhatsApp 手机号（例如 8613800138000）', 'Enter your WhatsApp phone number with country code first'));
            return runAction('wa-pair-code', async () => {
                view.notice = null;
                view.qr = null;
                const result = await api('POST', '/pairing-code', { phone });
                view.waPairingCode = { phone: result.phone, code: result.code };
                if (view.draft && !view.draft.ownerPhone) view.draft.ownerPhone = result.phone;
                rerenderConnection();
                setNotice('ok', L(`配对码已生成：${result.code}，请在手机 WhatsApp 输入完成绑定`, `Pairing code ready: ${result.code}. Enter it in WhatsApp on your phone.`));
            });
        }
        if (action === 'wa-logout') {
            if (!await confirmDialog(L('退出 WhatsApp 关联设备并清除本地认证凭据？之后需要重新扫码或配对才能继续使用。', 'Unlink this WhatsApp device and clear saved credentials? You will need to link again to reconnect.'), { title: L('退出 WhatsApp', 'Unlink WhatsApp'), tone: 'danger', confirmText: L('退出', 'Unlink') })) return undefined;
            return runAction('wa-logout', async () => {
                const result = await api('POST', '/logout');
                view.waPairingCode = null;
                view.qr = null;
                view.status = result.status;
                view.config = result.config;
                view.draft = clone(result.config);
                view.dirty = false;
                render();
                setNotice('ok', L('已退出 WhatsApp 关联设备并清除凭据', 'WhatsApp device unlinked and credentials cleared'));
            });
        }
        if (action === 'tg-add') {
            const token = view.content.querySelector('[data-role="tg-token"]')?.value.trim();
            if (!token) return setNotice('bad', L('请先粘贴 Bot 令牌', 'Paste a bot token first'));
            return runTelegram('tg-add', 'POST', '/bots', { token }, result => L(`已添加 @${result.added[0].username}`, `Added @${result.added[0].username}`));
        }
        if (action === 'tg-import') return runTelegram('tg-import', 'POST', '/openclaw/import', undefined, result => L(`已导入 ${result.added.length} 个 Bot`, `Imported ${result.added.length} bots`));
        if (action === 'tg-rename' || action === 'tg-remove') {
            const bot = (view.status?.bots || []).find(item => item.id === button.dataset.id);
            if (!bot) return undefined;
            const url = `/bots/${encodeURIComponent(bot.id)}`;
            if (action === 'tg-remove') {
                if (!await confirmDialog(L(`从平台移除「${bot.name}」（@${bot.username}）？Telegram 里的 Bot 不会被删除，以后可以重新添加。`, `Remove "${bot.name}" (@${bot.username}) from the platform? The Telegram bot itself is not deleted.`), { title: L('移除 Bot', 'Remove bot'), tone: 'danger', confirmText: L('移除', 'Remove') })) return undefined;
                return runTelegram('tg-remove', 'DELETE', url, undefined, () => L(`已移除 @${bot.username}`, `Removed @${bot.username}`));
            }
            const name = await promptDialog(L('Telegram 里所有人看到的名字，@用户名不变', 'The name everyone sees in Telegram; the @username stays'), { title: L('给 Bot 改名', 'Rename bot'), defaultValue: bot.name, maxLength: 64 });
            if (name === null || !name.trim() || name.trim() === bot.name) return undefined;
            return runTelegram('tg-rename', 'PUT', url, { name: name.trim() }, () => L(`已改名为「${name.trim()}」`, `Renamed to "${name.trim()}"`));
        }
        if (action === 'access-mode') {
            view.draft.access[scope].mode = button.dataset.mode;
            markDirty();
            return rerenderSection('access-card', renderAccessCard());
        }
        if (action === 'access-pick') {
            const rule = view.draft.access[scope];
            const key = rule.mode === 'blacklist' ? 'blacklist' : 'whitelist';
            const kind = scope === 'users' ? 'user' : 'group';
            const picked = await window.ToolsChannels.pickTargets({
                channel: view.channel,
                title: `${scope === 'users' ? L('人员', 'People') : L('群组', 'Groups')} · ${key === 'blacklist' ? L('黑名单', 'Blocklist') : L('白名单', 'Allowlist')}`,
                kind,
                lockKind: true,
                selected: rule[key].map(id => ({ kind, id }))
            });
            if (!picked) return;
            rule[key] = picked.map(item => item.id);
            markDirty();
            return rerenderSection('access-card', renderAccessCard());
        }
        if (action === 'access-clear') {
            const rule = view.draft.access[scope];
            rule[rule.mode === 'blacklist' ? 'blacklist' : 'whitelist'] = [];
            markDirty();
            return rerenderSection('access-card', renderAccessCard());
        }
        if (action.startsWith('access-remove-')) {
            const target = action.slice('access-remove-'.length);
            const rule = view.draft.access[target];
            rule[rule.mode === 'blacklist' ? 'blacklist' : 'whitelist'].splice(Number(button.dataset.index), 1);
            markDirty();
            return rerenderSection('access-card', renderAccessCard());
        }
        if (action === 'super-admin-pick') {
            if (!Array.isArray(view.draft.superAdmins)) view.draft.superAdmins = [];
            const picked = await window.ToolsChannels.pickTargets({
                channel: view.channel,
                title: L('选择超级管理员（单聊完全访问）', 'Choose Super Admins'),
                kind: 'user',
                lockKind: true,
                selected: view.draft.superAdmins.map(id => ({ kind: 'user', id }))
            });
            if (!picked) return;
            view.draft.superAdmins = picked.map(item => item.id);
            markDirty();
            return rerenderSection('access-card', renderAccessCard());
        }
        if (action === 'super-admin-remove') {
            if (!Array.isArray(view.draft.superAdmins)) view.draft.superAdmins = [];
            view.draft.superAdmins.splice(Number(button.dataset.index), 1);
            markDirty();
            return rerenderSection('access-card', renderAccessCard());
        }
        if (action === 'super-admin-clear') {
            view.draft.superAdmins = [];
            markDirty();
            return rerenderSection('access-card', renderAccessCard());
        }
        if (action === 'push-pick') {
            const picked = await window.ToolsChannels.pickTargets({
                channel: view.channel,
                title: L('默认推送范围', 'Default recipients'),
                description: L('可多选人员与群组，按最近使用由近及远排序；支持全选、反选与过滤。', 'Choose people and groups, most recent first; select all, invert and filter are supported.'),
                selected: view.draft.push.defaultTargets,
                pushableOnly: true
            });
            if (!picked) return;
            view.draft.push.defaultTargets = picked.map(item => ({ kind: item.kind, id: item.id }));
            markDirty();
            return rerenderSection('push-card', renderPushCard());
        }
        if (action === 'push-remove') {
            view.draft.push.defaultTargets.splice(Number(button.dataset.index), 1);
            markDirty();
            return rerenderSection('push-card', renderPushCard());
        }
        if (action === 'push-clear') {
            view.draft.push.defaultTargets = [];
            markDirty();
            return rerenderSection('push-card', renderPushCard());
        }
        if (action === 'push-test-default') {
            if (view.dirty) await save();
            return sendTestPush(undefined);
        }
        if (action === 'push-test-pick') {
            const picked = await window.ToolsChannels.pickTargets({ channel: view.channel, title: L('选择测试推送对象', 'Choose test recipients'), pushableOnly: true });
            if (picked && picked.length) return sendTestPush(picked.map(item => ({ kind: item.kind, id: item.id })));
            return undefined;
        }
        if (action === 'target-kind') {
            view.targetFilter.kind = button.dataset.kind;
            await loadTargets();
            return rerenderSection('targets-card', renderTargetsCard());
        }
        if (action === 'target-refresh') {
            await Promise.all([loadTargets(), refreshStatus()]);
            return rerenderSection('targets-card', renderTargetsCard());
        }
        if (action === 'target-alias') {
            const current = view.targets.find(item => item.kind === button.dataset.kind && item.id === button.dataset.id);
            const alias = await promptDialog(L('设置备注（留空清除）', 'Alias (blank to clear)'), { title: L('设置备注', 'Set alias'), defaultValue: current?.alias || '', maxLength: 80 });
            if (alias === null) return undefined;
            await api('PUT', `/targets/${encodeURIComponent(button.dataset.kind)}/${encodeURIComponent(button.dataset.id)}`, { alias });
            await loadTargets();
            rerenderSection('targets-card', renderTargetsCard());
            rerenderSection('access-card', renderAccessCard());
            return rerenderSection('push-card', renderPushCard());
        }
        if (action === 'target-delete') {
            if (!await confirmDialog(L('删除该记录？对方再次使用助理时会重新出现；删除后在其再次发消息前无法向其推送。', 'Delete this record? It reappears when they use the assistant again; pushes to it stop until then.'), { title: L('删除记录', 'Delete record'), tone: 'danger', confirmText: L('删除', 'Delete') })) return undefined;
            await api('DELETE', `/targets/${encodeURIComponent(button.dataset.kind)}/${encodeURIComponent(button.dataset.id)}`);
            await loadTargets();
            return rerenderSection('targets-card', renderTargetsCard());
        }
        if (action === 'messages-refresh') return loadMessages({ reset: true });
        if (action === 'messages-more') return loadMessages();
        if (action === 'message-expand') {
            const id = Number(button.dataset.id);
            if (view.messageLog.expanded.has(id)) view.messageLog.expanded.delete(id);
            else view.messageLog.expanded.add(id);
            return rerenderMessageLog();
        }
        return undefined;
    }

    function onInput(event) {
        const el = event.target;
        if (el.dataset.path) {
            setPath(el.dataset.path, el.type === 'checkbox' ? el.checked : el.value);
            return;
        }
        if (el.dataset.role === 'target-q') {
            clearTimeout(view.searchTimer);
            view.searchTimer = setTimeout(async () => {
                view.targetFilter.q = el.value;
                await loadTargets();
                const card = view.content.querySelector('[data-role="targets-card"] tbody');
                if (card) {
                    const fresh = document.createElement('div');
                    fresh.innerHTML = renderTargetsCard();
                    card.replaceWith(fresh.querySelector('tbody'));
                }
            }, 250);
        }
    }

    function onKeydown(event) {
        const el = event.target;
        const match = /^access-input-(users|groups)$/.exec(el.dataset.role || '');
        if (match && event.key === 'Enter') {
            event.preventDefault();
            addAccessId(match[1], el.value);
            rerenderSection('access-card', renderAccessCard());
            view.content.querySelector(`[data-role="access-input-${match[1]}"]`)?.focus();
        }
        if (el.dataset.role === 'super-admin-input' && event.key === 'Enter') {
            event.preventDefault();
            const val = String(el.value || '').trim();
            if (val) {
                if (!Array.isArray(view.draft.superAdmins)) view.draft.superAdmins = [];
                if (!view.draft.superAdmins.includes(val)) {
                    view.draft.superAdmins.push(val);
                    markDirty();
                    rerenderSection('access-card', renderAccessCard());
                }
            }
            view.content.querySelector('[data-role="super-admin-input"]')?.focus();
        }
    }

    async function onToggle(event) {
        const details = event.target;
        if (details.dataset?.role !== 'diag' || !details.open) return;
        const body = details.querySelector('[data-role="diag-body"]');
        try {
            const diag = await api('GET', '/diagnostics');
            body.textContent = JSON.stringify({ runtime: diag.runtime, provider: diag.status?.provider, logs: diag.logs }, null, 2);
        } catch (error) {
            body.textContent = error.message;
        }
    }

    function startPolling() {
        clearInterval(view.pollTimer);
        view.pollTimer = setInterval(() => {
            if (!view.content || !document.body.contains(view.content) || !view.content.querySelector('.nch')) {
                clearInterval(view.pollTimer);
                return;
            }
            if (!view.busy) refreshStatus();
        }, 5000);
    }

    async function renderInto(content) {
        ensureStyle();
        view.content = content;
        view.saveNotice = null;
        view.notice = null;
        view.testResult = null;
        view.qr = null;
        view.waPairingCode = null;
        if (!content.dataset.channelSettingsBound) {
            content.dataset.channelSettingsBound = '1';
            content.addEventListener('click', event => { if (view.content === content && content.querySelector('.nch')) onClick(event).catch(error => setNotice('bad', error.message)); });
            content.addEventListener('input', event => { if (view.content === content && content.querySelector('.nch')) onInput(event); });
            content.addEventListener('change', event => { if (view.content === content && content.querySelector('.nch') && event.target.matches('select,input[type=checkbox]')) onInput(event); });
            content.addEventListener('keydown', event => { if (view.content === content && content.querySelector('.nch')) onKeydown(event); });
            content.addEventListener('toggle', event => { if (view.content === content && content.querySelector('.nch')) onToggle(event); }, true);
        }
        const preserveDraft = Boolean(view.dirty && view.draft && view.config);
        const hadCache = !isPanel() && applyChannelCache(view.channel, { preserveDraft });
        if (hadCache && window.ToolsChannels) {
            render();
        } else {
            content.innerHTML = `<div class="nav-settings-empty">${esc(L('正在加载频道对接配置…', 'Loading channel settings…'))}</div>`;
        }
        try {
            await loadScript('./tp-static/frontend/js/shared/channels.js', 'ToolsChannels'); // 读取配置就要用到，必须先就绪
            if (view.content !== content || !isCurrentTab()) return;
            await loadAll({ silent: hadCache });
            loadScript('./tp-static/frontend/js/shared/qr-code.js', 'ToolsQrCode').catch(() => {});
        } catch (error) {
            if (!hadCache && isCurrentTab()) {
                content.innerHTML = `<div class="nav-settings-empty">${esc(L('加载失败：', 'Failed to load: '))}${esc(error.message)}</div>`;
            }
            return;
        }
        startPolling();
    }

    window.ToolsChannelSettings = { render: renderInto };
})();
