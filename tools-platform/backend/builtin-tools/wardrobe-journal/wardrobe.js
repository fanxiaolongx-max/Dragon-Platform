'use strict';

// 旧版表单曾把账号和密码拼进网址：打开页面就清掉，不留在地址栏，也不随链接转发
try {
    const url = new URL(location.href);
    const leaked = ['username', 'displayName', 'password', 'confirmPassword', 'note'].filter(key => url.searchParams.has(key));
    if (leaked.length) {
        leaked.forEach(key => url.searchParams.delete(key));
        history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
} catch { /* Embedded preview can block history. */ }

const $ = selector => document.querySelector(selector);
const apiRoot = '/api/custom-tools/wardrobe-journal/private';
const main = $('#main');
const editor = $('#editor');
const viewer = $('#viewer');
const cameraStudio = $('#camera-studio');
const paths = {
    hanger: 'M9 7a3 3 0 0 1 6 0c0 2-3 2-3 4l9 5a2 2 0 0 1-1 4H4a2 2 0 0 1-1-4l9-5',
    camera: 'M3 7h4l2-3h6l2 3h4v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    upload: 'M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6',
    shirt: 'm8 3-5 3-2 5 5 2v8h12v-8l5-2-2-5-5-3a4 4 0 0 1-8 0Z',
    book: 'M3 3h13a3 3 0 0 1 3 3v15H5a2 2 0 0 1-2-2V3Zm4 10 3-4 3 3 2-2 4 4M3 17h16',
    stars: 'm12 2 2.5 6.5L21 11l-6.5 2.5L12 20l-2.5-6.5L3 11l6.5-2.5ZM20 2v5m-2.5-2.5h5',
    person: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 22v-2a8 8 0 0 1 16 0v2',
    rules: 'm2 6 2 2 4-4m-6 9 2 2 4-4m-6 9 2 2 4-4M12 6h9m-9 7h9m-9 7h9',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
    chat: 'M21 11a9 9 0 0 1-9 9H4l1-4A9 9 0 1 1 21 11ZM8 11h.01m4 0h.01m4 0h.01',
    plus: 'M12 4v16M4 12h16',
    close: 'm6 6 12 12M18 6 6 18',
    heart: 'M20 5a5 5 0 0 1 0 7l-8 8-8-8a5 5 0 0 1 7-7l1 1 1-1a5 5 0 0 1 7 0Z',
    download: 'M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4',
    edit: 'm4 16-1 5 5-1L21 7l-4-4ZM14 6l4 4',
    trash: 'M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7',
    logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    flip: 'M20 7h-7l2-2m-2 2 2 2M4 17h7l-2-2m2 2-2 2M4 11V8a2 2 0 0 1 2-2h3m11 7v3a2 2 0 0 1-2 2h-3',
    flash: 'M13 2 4 14h7l-1 8 10-12h-7l0-8Z'
};
const icon = (name, filled = false) => `<svg viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const sectionKeys = ['items', 'looks', 'ideas', 'studio', 'rules'];
const categoryNames = { all: ['全部', 'All'], tops: ['上衣', 'Tops'], bottoms: ['下装', 'Bottoms'], outerwear: ['外套', 'Coats'], shoes: ['鞋子', 'Shoes'], accessories: ['配饰', 'Accessories'] };
const sectionNames = {
    items: ['我的衣柜', 'Wardrobe', 'shirt'], looks: ['穿搭图鉴', 'Lookbook', 'book'],
    ideas: ['穿搭灵感', 'Inspiration', 'stars'], studio: ['模特背景', 'Fitting studio', 'person'],
    rules: ['规则缺口', 'Rules & gaps', 'rules']
};
const photoLabels = {
    front: ['正面全身', 'Full body, front'], side: ['侧面全身', 'Full body, side'],
    back: ['背面全身', 'Full body, back'], portrait: ['脸部参考', 'Face reference'], background: ['试穿背景', 'Fitting background']
};
const studioSamples = {
    front: 'studio-front', side: 'studio-side', back: 'studio-back',
    portrait: 'studio-portrait', background: 'room'
};
const languagePreference = () => {
    try { return localStorage.getItem('tools_lang') || localStorage.getItem('tools_language'); } catch { return null; }
};
let english = /^en/i.test(languagePreference() || document.documentElement.lang);
const t = (zh, en) => english ? en : zh;
const BETA_AUTO_ORIENT_KEY = 'wardrobe_beta_auto_orient';
function readBetaAutoOrient() {
    try { return localStorage.getItem(BETA_AUTO_ORIENT_KEY) === '1'; } catch { return false; }
}
function writeBetaAutoOrient(enabled) {
    try { localStorage.setItem(BETA_AUTO_ORIENT_KEY, enabled ? '1' : '0'); } catch { /* ignore */ }
}
let betaAutoOrient = readBetaAutoOrient();

// 保存穿搭后自动生成上身图：记住选择；试用次数有限，默认不勾
function autoTryOnEnabled() {
    let saved = null;
    try { saved = localStorage.getItem('wardrobe_auto_tryon'); } catch { /* Use the default. */ }
    return saved ? saved === 'on' : authState?.mode !== 'trial';
}
let section = sectionKeys.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'items';
let filter = 'all';
let search = '';
let favoritesOnly = false;
let rulesTab = 'rules';
let rows = [];
let authState = null;
let authTab = 'login';
let authError = '';
let ready = false;
let loadError = '';
let hasModelWork = false;
let hasSaveWork = false;
let notificationTimer;
let activeEdit;
let activeStudio;
let imageQueue = [];
let chat = [];
let compose = '';
let viewerSource;
let swipeStart = null;
const lookViews = new Map();
const busyRenders = new Map();
const rerenders = new Set();
let renderTicker = 0;
const changedImages = new Map();
const demoClothes = [
    ['knit', '奶油色绞花毛衣', 'Ivory cable-knit sweater', 'tops', '奶油白', 'Ivory', '10–20°C', '针织 · 通勤', 'Knit · Work'],
    ['trousers', '炭灰色阔腿西裤', 'Charcoal wide-leg trousers', 'bottoms', '炭灰', 'Charcoal', '8–22°C', '西装 · 通勤', 'Tailored · Work'],
    ['coat', '深咖色束腰风衣', 'Espresso belted trench', 'outerwear', '深咖', 'Espresso', '3–17°C', '叠穿 · 风衣', 'Layering · Trench'],
    ['boots', '酒红色皮革短靴', 'Oxblood ankle boots', 'shoes', '酒红', 'Oxblood', '3–18°C', '真皮 · 秋冬', 'Leather · Autumn'],
    ['tote', '黑色皮革托特包', 'Black leather tote', 'accessories', '黑色', 'Black', '', '通勤 · 大容量', 'Work · Carryall'],
    ['hat', '酒红色罗纹针织帽', 'Burgundy rib-knit beanie', 'accessories', '酒红', 'Burgundy', '−5–10°C', '针织 · 秋冬', 'Knit · Winter']
];
const demoIds = demoClothes.map(([id]) => 'demo-' + id);
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');

function examples() {
    return [
        ...demoClothes.map(([id, zh, en, category, colorZh, colorEn, temperature, tagsZh, tagsEn]) => ({
            kind: 'items', id: 'demo-' + id, sample: id, name: t(zh, en), category, color: t(colorZh, colorEn), temperature, tags: t(tagsZh, tagsEn)
        })),
        {
            kind: 'looks', id: 'demo-look', sample: 'outfit', renderSample: 'model',
            name: t('深咖风衣与奶油针织', 'Espresso trench & ivory knit'), occasion: t('日常通勤', 'Everyday work'),
            temperature: '12°C', itemIds: demoIds.slice(0, 5),
            notes: t('用奶油色针织提亮深咖风衣，下装延续炭灰色的低饱和基调。酒红短靴给整套搭配留一点颜色。', 'Ivory knit brightens the espresso trench. Charcoal trousers keep the palette understated, with oxblood boots adding a little color.'),
            gaps: t('窄版棕色皮带', 'Slim brown leather belt')
        },
        {
            kind: 'ideas', id: 'demo-idea', sample: 'model', name: t('炭灰同色系的层次', 'Layering shades of charcoal'),
            tags: t('同色系，利落剪裁，材质对比', 'Tonal palette, Tailoring, Texture'),
            notes: t('用同色系西装和长裙拉长轮廓。针织、羊毛与皮革给深色搭配增加层次。', 'A matching blazer and long skirt elongate the silhouette. Knit, wool, and leather add depth to the dark palette.')
        },
        { kind: 'rules', id: 'demo-rule-1', name: t('优先从已有衣物中挑一整套。', 'Start with a complete outfit from the wardrobe.'), enabled: true },
        { kind: 'rules', id: 'demo-rule-2', name: t('外套和下装颜色接近时，用内搭提亮。', 'Brighten similarly colored outerwear and bottoms with a lighter layer.'), enabled: true },
        { kind: 'gaps', id: 'demo-gap', name: t('窄版棕色皮带', 'Slim brown leather belt'), notes: t('搭配深咖风衣。', 'For the espresso trench.'), done: false }
    ];
}

function entries(kind) {
    const sample = examples().filter(entry => entry.kind === kind);
    const saved = rows.filter(entry => entry.kind === kind);
    return saved.filter(entry => !entry.deleted).map(entry => ({ ...sample.find(item => item.id === entry.id), ...entry }))
        .concat(sample.filter(entry => !saved.some(item => item.id === entry.id)));
}

const find = (kind, id) => entries(kind).find(entry => entry.id === id);
const keyOf = row => `${row.kind}/${row.id}`;
const sampleImg = name => name ? `./photos/${name}.jpg` : '';
function picture(row, rendered = false) {
    if (!row) return '';
    const version = rendered ? 'rendered' : 'photo';
    return (rendered ? row.hasRender : row.hasPhoto)
        ? `${apiRoot}/image/${keyOf(row)}/${version}?r=${changedImages.get(keyOf(row)) || 0}`
        : sampleImg(rendered ? row.renderSample : row.sample);
}

const DEVICE_STORAGE_KEY = 'wardrobe_journal_device_id';
let memoryDeviceId = '';
function browserDeviceId() {
    try {
        const saved = localStorage.getItem(DEVICE_STORAGE_KEY);
        if (/^[a-f0-9]{64}$/.test(saved || '')) return saved;
    } catch { /* Private browsing can block localStorage; HttpOnly cookie still identifies the browser. */ }
    if (/^[a-f0-9]{64}$/.test(memoryDeviceId)) return memoryDeviceId;
    const fresh = Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, '0')).join('');
    memoryDeviceId = fresh;
    try { localStorage.setItem(DEVICE_STORAGE_KEY, fresh); } catch { /* Fall back to HttpOnly cookie. */ }
    return fresh;
}

async function call(endpoint, { method = 'GET', body } = {}) {
    const headers = { 'X-Wardrobe-Device': browserDeviceId() };
    try {
        const token = localStorage.getItem('tools_token');
        if (token) headers.Authorization = 'Bearer ' + token;
    } catch { /* HttpOnly session cookie also authenticates local requests. */ }
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(apiRoot + endpoint, { method, headers, credentials: 'same-origin', body: body ? JSON.stringify(body) : undefined });
    if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw Object.assign(new Error(payload?.error || t('操作失败，请重试。', 'The request failed. Try again.')), { status: response.status, code: payload?.code || '' });
    }
    return response.json();
}

async function refreshAuth() {
    try {
        authState = await call('/auth/me');
    } catch { /* Keep previous auth state if status refresh fails. */ }
}

function authButtonHtml() {
    if (!authState) return '';
    if (authState.mode === 'account') {
        const label = authState.user?.displayName || authState.user?.username || t('账号', 'Account');
        const logout = t('退出登录', 'Sign out');
        return button('auth-open', label, { glyph: 'person', className: 'auth-pill is-signed-in' })
            + `<button type="button" class="button auth-logout-btn" data-action="auth-logout" aria-label="${logout}">${icon('logout')}<span>${logout}</span></button>`;
    }
    if (authState.mode === 'platform') {
        const label = authState.user?.displayName || authState.user?.username || t('账号', 'Account');
        return button('auth-open', label, { glyph: 'person', className: 'auth-pill is-signed-in' });
    }
    const pending = authState.pendingRegistration?.status === 'pending';
    const approved = authState.pendingRegistration?.status === 'approved';
    const label = pending ? t('审批中', 'Pending') : approved ? t('去登录', 'Sign in') : t('登录 / 注册', 'Sign in');
    return button('auth-open', label, { glyph: 'person', className: `auth-pill${pending ? ' is-pending' : ''}` });
}

function trialBannerHtml() {
    if (!authState || authState.mode !== 'trial') return '';
    const limits = authState.limits;
    const quota = limits
        ? t(
            `试用模式 · 记录 ${limits.entries.used}/${limits.entries.limit} · 今日上传 ${limits.uploadsToday.used}/${limits.uploadsToday.limit} · 今日 AI ${limits.aiToday.used}/${limits.aiToday.limit}`,
            `Trial · ${limits.entries.used}/${limits.entries.limit} items · ${limits.uploadsToday.used}/${limits.uploadsToday.limit} uploads · ${limits.aiToday.used}/${limits.aiToday.limit} AI today`
        )
        : t('试用模式（上传与 AI 有频率和数量限制）', 'Trial mode (limited uploads & AI)');
    const reg = authState.pendingRegistration;
    let statusHtml = '';
    if (reg?.status === 'pending') {
        statusHtml = `<p class="trial-status">${escape(t(`账号「${reg.username}」等待管理员审批中，通过后即可登录解锁无限制。`, `Account "${reg.username}" is awaiting admin approval.`))}</p>`;
    } else if (reg?.status === 'approved') {
        statusHtml = `<p class="trial-status is-ok">${escape(t(`账号「${reg.username}」已通过审批，现在可以登录并无限使用！`, `Account "${reg.username}" is approved. Sign in for unlimited access.`))}</p>`;
    } else if (reg?.status === 'rejected') {
        const suffix = reg.rejectReason ? t(`（${reg.rejectReason}）`, ` (${reg.rejectReason})`) : '';
        statusHtml = `<p class="trial-status is-bad">${escape(t(`账号「${reg.username}」注册未通过${suffix}，可修改后重新申请。`, `Registration for "${reg.username}" was declined${suffix}.`))}</p>`;
    }
    return `<section class="trial-banner" aria-label="${escape(t('试用状态', 'Trial status'))}">
        <div class="trial-copy"><strong>${escape(quota)}</strong>${statusHtml}</div>
        <div class="trial-actions">${reg?.status === 'pending' ? button('auth-refresh', t('刷新状态', 'Refresh')) : ''}${button('auth-open', reg?.status === 'approved' ? t('立即登录', 'Sign in') : t('登录 / 注册解锁无限', 'Sign in / Register'), { className: 'primary' })}</div>
    </section>`;
}

function fmtTokens(value) {
    const n = Math.max(0, Math.round(Number(value) || 0));
    return n.toLocaleString();
}

// 额度按滚动窗口一笔笔恢复：写清几点开始、还有多久、几点全部恢复
function fmtMoment(at) {
    const date = new Date(at);
    const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    const midnight = value => new Date(value).setHours(0, 0, 0, 0);
    const days = Math.round((midnight(at) - midnight(Date.now())) / 86_400_000);
    if (days === 0) return t(`今天 ${time}`, `today ${time}`);
    if (days === 1) return t(`明天 ${time}`, `tomorrow ${time}`);
    return t(`${date.getMonth() + 1}月${date.getDate()}日 ${time}`, `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time}`);
}

function fmtCountdown(at) {
    const mins = Math.max(1, Math.ceil((at - Date.now()) / 60_000));
    const [days, hours, rest] = [Math.floor(mins / 1440), Math.floor(mins % 1440 / 60), mins % 60];
    if (days) return t(`${days} 天${hours ? ` ${hours} 小时` : ''}`, `${days}d${hours ? ` ${hours}h` : ''}`);
    if (hours) return t(`${hours} 小时${rest ? ` ${rest} 分` : ''}`, `${hours}h${rest ? ` ${rest}m` : ''}`);
    return t(`${rest} 分钟`, `${rest}m`);
}

function resetHtml(resetAt, fullAt) {
    const first = Number(resetAt) || 0;
    const full = Number(fullAt) || 0;
    if (first <= Date.now()) return `<strong>${t('已开始恢复', 'Recovering now')}</strong>${full > Date.now() ? `<span>${t(`${fmtMoment(full)} 全部恢复`, `Full ${fmtMoment(full)}`)}</span>` : ''}`;
    const same = full && full - first < 60_000;
    return `<strong>${same ? t(`${fmtCountdown(first)}后全部恢复`, `Full in ${fmtCountdown(first)}`) : t(`${fmtCountdown(first)}后开始恢复`, `Starts recovering in ${fmtCountdown(first)}`)}</strong><span>${same || !full ? fmtMoment(first) : t(`${fmtMoment(first)} 起，${fmtMoment(full)} 全部恢复`, `From ${fmtMoment(first)}, full ${fmtMoment(full)}`)}</span>`;
}

setInterval(() => document.querySelectorAll('.quota-reset').forEach(node => {
    node.innerHTML = resetHtml(node.dataset.reset, node.dataset.full);
}), 20_000);

function tokenMeterHtml(label, win, { exempt = false } = {}) {
    const used = Number(win?.used || 0);
    const limit = Math.max(1, Number(win?.limit || 1));
    const pct = Math.min(100, Math.round((used / limit) * 100));
    const level = !exempt && pct >= 100 ? 'is-full' : !exempt && pct >= 80 ? 'is-warn' : '';
    const reset = !exempt && used > 0 && win?.resetAt ? `<div class="quota-reset" data-reset="${Number(win.resetAt)}" data-full="${Number(win.fullAt) || ''}">${resetHtml(win.resetAt, win.fullAt)}</div>` : '';
    const sub = exempt
        ? t(`近窗口调用 ${win?.calls || 0} 次 · 管理员不受限`, `${win?.calls || 0} calls · Admin exempt`)
        : (pct >= 100
            ? t(`已达上限 · 调用 ${win?.calls || 0} 次`, `Limit reached · ${win?.calls || 0} calls`)
            : t(`剩余 ${fmtTokens(win?.remaining)} tokens · 调用 ${win?.calls || 0} 次`, `${fmtTokens(win?.remaining)} left · ${win?.calls || 0} calls`));
    return `<div class="quota-meter ${level}">
        <div class="quota-meter-head">
            <span>${escape(label)}</span>
            <strong>${escape(fmtTokens(used))} / ${escape(fmtTokens(limit))}</strong>
        </div>
        <div class="quota-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
        <div class="quota-meter-sub">${escape(sub)}</div>${reset}
    </div>`;
}

function openAuthDialog(tab, { forceForm = false } = {}) {
    if (tab) authTab = tab;
    authError = '';
    activeEdit = null;
    if (!forceForm && (authState?.mode === 'account' || authState?.mode === 'platform')) {
        const isPlatform = authState.mode === 'platform';
        const canManageQuota = Boolean(authState.canManageQuota);
        const name = authState.user?.displayName || authState.user?.username || '';
        const username = authState.user?.username || '';
        const usage = authState.tokenUsage;
        const total = usage?.total || { tokens: 0, promptTokens: 0, outputTokens: 0, calls: 0, breakdown: {} };
        const bd = total.breakdown || {};
        const cfg = usage?.config || { fiveHourTokens: 50000, weeklyTokens: 250000, imageFallbackTokens: 8000 };
        const bounds = authState.quotaBounds || { fiveHourMin: 5000, fiveHourMax: 2000000, weeklyMin: 20000, weeklyMax: 10000000 };
        const roleBadge = isPlatform
            ? (canManageQuota ? t('平台管理员 · 可设统一额度', 'Platform admin · Quota manager') : t('平台账号', 'Platform account'))
            : t('衣橱账号', 'Member account');
        const usagePanelHtml = usage ? `<section class="quota-panel" aria-label="${escape(t('AI Token 用量与额度', 'AI token usage & quota'))}">
            <div class="quota-panel-head">
                <h3>${t('AI Token 用量与额度', 'AI token usage & quota')}</h3>
                <span class="meta">${t(`累计 ${fmtTokens(total.tokens)} tokens`, `Total ${fmtTokens(total.tokens)} tokens`)}</span>
            </div>
            ${tokenMeterHtml(t('近 5 小时额度', '5-hour window'), usage.fiveHour, { exempt: usage.exempt })}
            ${tokenMeterHtml(t('近 7 天（周）额度', '7-day weekly window'), usage.weekly, { exempt: usage.exempt })}
            <div class="quota-stats">
                <div><span>${t('输入 / 输出', 'Input / Output')}</span><strong>${escape(fmtTokens(total.promptTokens))} / ${escape(fmtTokens(total.outputTokens))}</strong></div>
                <div><span>${t('累计 AI 调用', 'Total AI calls')}</span><strong>${escape(String(total.calls || 0))} ${t('次', '')}</strong></div>
                <div><span>${t('识别 · 搭配 · 试穿', 'ID · Style · Try-on')}</span><strong>${escape(`${bd.classify || 0} · ${bd.advice || 0} · ${bd.render || 0}`)}</strong></div>
            </div>
            <p class="quota-footnote">${escape(t(`滚动窗口自动释放；上身图如无官方 token 返回，按 ${fmtTokens(cfg.imageFallbackTokens || 8000)} tokens/张折算。`, `Rolling windows reset automatically; try-on renders count as ${fmtTokens(cfg.imageFallbackTokens || 8000)} tokens when providers omit usage.`))}</p>
        </section>` : '';
        const adminQuotaHtml = canManageQuota ? `<form id="quota-config-form" method="post" class="quota-admin">
            <div class="quota-panel-head">
                <h3>${t('全站用户统一额度设置', 'Unified user quota')}</h3>
                <span class="badge">${t('平台管理员', 'Admin')}</span>
            </div>
            <p class="meta">${escape(t(`对所有衣橱独立账号与普通用户生效。控制范围：5 小时 ${fmtTokens(bounds.fiveHourMin)}–${fmtTokens(bounds.fiveHourMax)}；周额度 ${fmtTokens(bounds.weeklyMin)}–${fmtTokens(bounds.weeklyMax)}（且不低于 5 小时额度）。`, `Applies to all non-admin users. Range: 5h ${fmtTokens(bounds.fiveHourMin)}–${fmtTokens(bounds.fiveHourMax)}, weekly ${fmtTokens(bounds.weeklyMin)}–${fmtTokens(bounds.weeklyMax)}.`))}</p>
            <div class="quota-presets">
                <button type="button" class="quota-preset-btn" data-action="quota-preset" data-id="20000:100000">${t('轻量 2万 / 10万', 'Light 20k / 100k')}</button>
                <button type="button" class="quota-preset-btn" data-action="quota-preset" data-id="50000:250000">${t('标准 5万 / 25万', 'Standard 50k / 250k')}</button>
                <button type="button" class="quota-preset-btn" data-action="quota-preset" data-id="150000:800000">${t('宽松 15万 / 80万', 'Generous 150k / 800k')}</button>
            </div>
            <div class="fields">
                ${field(t('5 小时额度 (tokens)', '5-hour limit (tokens)'), 'fiveHourTokens', String(cfg.fiveHourTokens), 'number', ` required min="${bounds.fiveHourMin}" max="${bounds.fiveHourMax}" step="1000"`)}
                ${field(t('周额度 / 7 天 (tokens)', 'Weekly limit (tokens)'), 'weeklyTokens', String(cfg.weeklyTokens), 'number', ` required min="${bounds.weeklyMin}" max="${bounds.weeklyMax}" step="5000"`)}
            </div>
            <p id="quota-error" class="error" role="alert"></p>
            <div class="controls"><button type="submit" class="button primary">${t('保存统一额度', 'Save unified quota')}</button></div>
        </form>` : '';
        editor.innerHTML = `<div class="sheet-head row"><h2>${t('个人中心', 'Personal center')}</h2>${iconButton('close', t('关闭', 'Close'), 'close')}</div>
            <div class="sheet-body">
                <div class="auth-summary">
                    <strong>${escape(name)}</strong>
                    ${username && username !== name ? `<span class="meta">@${escape(username)}</span>` : ''}
                    <span class="badge">${roleBadge}</span>
                </div>
                ${usagePanelHtml}
                ${adminQuotaHtml}
                <p class="meta">${isPlatform
                    ? t('当前使用 Dragon Claw 平台账号。如需退出平台账号请到 Dragon Claw 主页操作；也可在此切换衣橱独立账号，不影响平台登录。', 'Signed in via Dragon Claw platform account. Switching to a standalone wardrobe account will not affect your platform sign-in.')
                    : t('已登录衣橱手记账号，上传与保存无次数限制，AI 功能按 5 小时与周额度自动恢复。', 'Signed in. Uploads and saved items are unlimited; AI usage refreshes on rolling 5-hour and weekly quotas.')}</p>
            </div>
            <div class="sheet-foot row">
                ${isPlatform
                    ? button('auth-switch-standalone', t('切换 / 登录独立账号', 'Use standalone account'))
                    : button('auth-logout', t('退出登录', 'Sign out'), { glyph: 'logout', className: 'danger' })}
                ${button('close', t('完成', 'Done'), { className: 'primary' })}
            </div>`;
        if (!editor.open) editor.showModal();
        return;
    }

    const reg = authState?.pendingRegistration;
    const isLogin = authTab !== 'register';
    const prefillUser = reg?.username || '';
    const regBanner = reg?.status === 'pending'
        ? `<div class="auth-notice">${escape(t(`当前设备提交的账号「${reg.username}」正在等待管理员审批。审批通过后可直接使用该账号登录。`, `Account "${reg.username}" is pending admin approval. Once approved, sign in on the Login tab.`))}</div>`
        : reg?.status === 'approved'
            ? `<div class="auth-notice is-ok">${escape(t(`账号「${reg.username}」已通过审批，请直接登录！`, `Account "${reg.username}" was approved. Sign in below.`))}</div>`
            : reg?.status === 'rejected'
                ? `<div class="auth-notice is-bad">${escape(t(`账号「${reg.username}」申请未通过${reg.rejectReason ? `：${reg.rejectReason}` : ''}，可重新提交注册申请。`, `Registration for "${reg.username}" was declined${reg.rejectReason ? `: ${reg.rejectReason}` : ''}.`))}</div>`
                : '';

    editor.innerHTML = `<div class="sheet-head row"><h2>${t('衣橱账号', 'Wardrobe account')}</h2>${iconButton('close', t('关闭', 'Close'), 'close')}</div>
        <div class="sheet-body">
            <div class="auth-tabs" role="tablist">
                <button type="button" class="tab" role="tab" data-action="auth-tab" data-id="login" aria-pressed="${isLogin}">${t('账号登录', 'Sign in')}</button>
                <button type="button" class="tab" role="tab" data-action="auth-tab" data-id="register" aria-pressed="${!isLogin}">${t('申请注册', 'Register')}</button>
            </div>
            ${regBanner}
            ${isLogin
                ? `<form id="auth-login-form" method="post" class="stack">
                    ${field(t('用户名', 'Username'), 'username', prefillUser, 'text', ' required autocomplete="username" maxlength="32" placeholder="' + escape(t('输入已审批的用户名', 'Enter your username')) + '"')}
                    ${field(t('密码', 'Password'), 'password', '', 'password', ' required autocomplete="current-password" minlength="6" maxlength="128" placeholder="' + escape(t('输入密码', 'Enter your password')) + '"')}
                    <p id="auth-error" class="error" role="alert">${escape(authError)}</p>
                    <div class="controls"><button type="submit" class="button primary">${t('登录并解锁无限制', 'Sign in')}</button></div>
                  </form>`
                : `<form id="auth-register-form" method="post" class="stack">
                    ${field(t('用户名（2–32 位字母、数字或中文）', 'Username (2–32 chars)'), 'username', reg?.status === 'rejected' ? prefillUser : '', 'text', ' required autocomplete="username" maxlength="32" placeholder="' + escape(t('例如：xiaomei', 'e.g. alice')) + '"')}
                    ${field(t('昵称 / 称呼（选填）', 'Display name (optional)'), 'displayName', '', 'text', ' maxlength="40" placeholder="' + escape(t('方便管理员识别是谁', 'Helps the admin recognize you')) + '"')}
                    <div class="fields">
                        ${field(t('密码（至少 6 位）', 'Password (min 6 chars)'), 'password', '', 'password', ' required autocomplete="new-password" minlength="6" maxlength="128"')}
                        ${field(t('确认密码', 'Confirm password'), 'confirmPassword', '', 'password', ' required autocomplete="new-password" minlength="6" maxlength="128"')}
                    </div>
                    ${textarea(t('申请备注（选填）', 'Note for admin (optional)'), 'note', '', 200)}
                    <p class="meta">${t('提交后等待管理员审批，通过后即可登录并自动继承当前试用衣橱。', 'Once approved by an administrator, you can sign in and keep your trial wardrobe.')}</p>
                    <p id="auth-error" class="error" role="alert">${escape(authError)}</p>
                    <div class="controls"><button type="submit" class="button primary">${t('提交注册申请', 'Submit registration')}</button></div>
                  </form>`}
        </div>`;
    if (!editor.open) editor.showModal();
}

function notify(message) {
    const notice = $('#notification');
    clearTimeout(notificationTimer);
    notice.textContent = message;
    notice.hidden = false;
    notificationTimer = setTimeout(() => { notice.hidden = true; }, 4400);
}

// 页面自己的确认弹窗，替代浏览器自带的 confirm：取消、Esc、点空白处都返回 false
const confirmation = document.createElement('dialog');
confirmation.id = 'confirmation';
confirmation.className = 'confirmation';
confirmation.setAttribute('role', 'alertdialog');
confirmation.setAttribute('aria-labelledby', 'confirmation-title');
confirmation.setAttribute('aria-describedby', 'confirmation-detail');
document.body.append(confirmation);

function ask({ heading, detail, accept, glyph, careful = false }) {
    if (confirmation.open) return Promise.resolve(false);
    confirmation.innerHTML = `<div class="confirmation-body"><span class="confirmation-mark">${icon(glyph)}</span>
        <h2 id="confirmation-title">${escape(heading)}</h2><p id="confirmation-detail">${escape(detail)}</p>
        <div class="confirmation-actions"><button type="button" class="button" value="no">${t('取消', 'Cancel')}</button><button type="button" class="button primary" value="yes">${escape(accept)}</button></div></div>`;
    confirmation.returnValue = '';
    confirmation.showModal();
    confirmation.querySelector(`[value="${careful ? 'no' : 'yes'}"]`).focus({ preventScroll: true });
    return new Promise(resolve => confirmation.addEventListener('close', () => resolve(confirmation.returnValue === 'yes'), { once: true }));
}

confirmation.addEventListener('click', event => {
    const choice = event.target.closest('button');
    if (choice) confirmation.close(choice.value);
    else if (event.target === confirmation) confirmation.close('no');
});

function button(action, label, { id = '', kind = '', glyph, className = '', pressed, disabled = false } = {}) {
    return `<button type="button" class="button ${className}" data-action="${action}" data-id="${escape(id)}" data-kind="${escape(kind)}"${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}${disabled ? ' disabled' : ''}>${glyph ? icon(glyph) : ''}${escape(label)}</button>`;
}

function iconButton(action, label, glyph, { id = '', kind = '', pressed } = {}) {
    return `<button type="button" class="icon-button" data-action="${action}" data-id="${escape(id)}" data-kind="${escape(kind)}" title="${escape(label)}" aria-label="${escape(label)}"${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}>${icon(glyph, pressed)}</button>`;
}

function masthead() {
    $('#masthead').innerHTML = `<button class="brand" type="button" data-action="section" data-id="items"><span class="brand-mark">${icon('hanger')}</span><span><strong>${t('衣橱手记', 'Wardrobe Journal')}</strong>${english ? '' : '<small lang="en">Wardrobe Journal</small>'}</span></button>
        <div class="masthead-actions">
            <button type="button" class="button" data-action="language" aria-label="${t('切换为英文', 'Switch to Chinese')}"><span lang="${t('en', 'zh-CN')}">${t('English', '中文')}</span></button>
            ${authButtonHtml()}${button('assistant', t('搭配助手', 'Styling assistant'), { glyph: 'chat' })}
        </div>`;
    const navigation = $('#navigation');
    navigation.setAttribute('aria-label', t('衣橱导航', 'Wardrobe navigation'));
    navigation.innerHTML = sectionKeys.map(key => {
        const [zh, en, glyph] = sectionNames[key];
        return `<button type="button" class="nav-button" data-action="section" data-id="${key}"${section === key ? ' aria-current="page"' : ''}>${icon(glyph)}<span>${t(zh, en)}</span></button>`;
    }).join('');
    const capture = $('#quick-capture');
    const label = t('快速拍照入柜', 'Quick wardrobe capture');
    capture.title = label;
    capture.setAttribute('aria-label', label);
    capture.dataset.action = 'capture';
    capture.innerHTML = icon('camera');
}

const title = (name, description, action = '') => `<div class="section-title"><div><h1>${name}</h1><p>${description}</p></div>${action}</div>`;
const empty = text => `<div class="empty">${escape(text)}</div>`;
const media = (source, alt, lazy = true) => source
    ? `<img src="${escape(source)}" alt="${escape(alt)}"${lazy ? ' loading="lazy"' : ''} decoding="async">` : icon('hanger');
const previewButton = (row, source) => source
    ? `<button type="button" class="image-button" data-action="preview" data-kind="${row.kind}" data-id="${row.id}" aria-label="${escape(t('查看图片 ', 'View image ') + row.name)}">${media(source, row.name)}</button>` : icon('person');

function wardrobeCards() {
    const all = entries('items');
    const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matching = all.filter(row => {
        const haystack = [row.name, row.color, row.tags, row.temperature, t(...categoryNames[row.category])].join(' ').toLowerCase();
        return (filter === 'all' || row.category === filter) && words.every(word => haystack.includes(word));
    });
    $('#wardrobe-grid').innerHTML = matching.length ? matching.map((row, index) => `<article class="garment">
        <button class="garment-open" type="button" data-action="edit" data-kind="items" data-id="${row.id}">
            <span class="garment-photo">${media(picture(row), row.name, index > 3)}<span class="number">${String(index + 1).padStart(2, '0')}</span></span>
            <h3>${escape(row.name)}</h3>
        </button>
        <p class="meta">${escape([t(...categoryNames[row.category]), row.color, row.temperature].filter(Boolean).join(' · '))}</p>
    </article>`).join('') : empty(t('没有符合条件的单品。', 'No pieces match these filters.'));
}

function renderWardrobe() {
    const all = entries('items');
    const photoCard = (action, glyph, name, description) => `<button type="button" class="capture-card" data-action="${action}">${icon(glyph)}<strong>${name}</strong><span>${description}</span></button>`;
    main.innerHTML = title(t('我的衣柜', 'My wardrobe'), t('拍照或从相册选取，整理每一件衣物。', 'Photograph and organize the pieces you wear.'), `<span class="index">${all.length} ${t('件', all.length === 1 ? 'piece' : 'pieces')}</span>`) +
        `<div class="capture-grid">${photoCard('capture', 'camera', t('连拍入柜', 'Capture pieces'), t('实时相机连拍 · 支持稳拍自动拍', 'Live burst camera · Auto-capture when steady'))}
        ${photoCard('gallery', 'upload', t('相册上传', 'Upload photos'), t('可多选，一次添加多件', 'Select multiple photos at once'))}</div>
        <div class="beta-strip">
            <div class="beta-copy">
                <span class="beta-head"><strong>${t('AI 自动识别与转正', 'AI auto-identify & orient')}</strong><span class="beta-tag">BETA</span></span>
                <span class="meta">${t('拍照或选图后，自动交给 AI 识别并纠正侧放/倒放方向', 'Automatically identify & straighten sideways photos with AI')}</span>
            </div>
            <button class="switch" type="button" role="switch" data-action="toggle-beta-orient" aria-label="${escape(t('AI 自动识别与转正 Beta 开关', 'Toggle AI auto-orient beta'))}" aria-checked="${betaAutoOrient}"><span></span></button>
        </div>
        <label class="search">${icon('search')}<input id="wardrobe-search" type="search" value="${escape(search)}" aria-label="${t('搜索衣柜', 'Search wardrobe')}" placeholder="${t('搜索名称、颜色、标签', 'Search names, colors, or tags')}"></label>
        <div class="tabs" aria-label="${t('单品分类', 'Clothing categories')}">${Object.entries(categoryNames).map(([category, names]) => `<button type="button" class="tab" data-action="filter" data-id="${category}" aria-pressed="${filter === category}">${t(...names)}<sup>${category === 'all' ? all.length : all.filter(row => row.category === category).length}</sup></button>`).join('')}</div>
        <div class="wardrobe-grid" id="wardrobe-grid" aria-live="polite"></div>`;
    wardrobeCards();
}

const photoView = row => lookViews.get(row.id) === 'rendered' && picture(row, true) ? 'rendered' : 'photo';

function lookPhoto(row) {
    const view = photoView(row);
    const itemIds = row.itemIds || [];
    const sources = itemIds.map(id => find('items', id)).filter(item => picture(item));
    const source = picture(row, view === 'rendered');
    let content = sources.length ? `<span class="collage">${sources.map(item => media(picture(item), item.name)).join('')}</span>` : empty(t('请选择搭配单品', 'Choose pieces for this look'));
    if (source) content = media(source, row.name);
    return `<div class="look-photo" data-look="${row.id}"><button class="image-button" type="button" data-action="look-preview" data-id="${row.id}" aria-label="${escape(t('放大 ', 'Enlarge ') + row.name)}">${content}</button><span class="badge">${view === 'rendered' ? t('上身图', 'Try-on') : t('单品图', 'Flat lay')}</span></div>
        <div class="look-switch">${[['photo', t('单品图', 'Flat lay')], ['rendered', t('上身图', 'Try-on')]].map(([mode, label]) => `<button class="tab" type="button" data-action="look-mode" data-id="${row.id}" data-kind="${mode}" aria-pressed="${mode === view}">${label}</button>`).join('')}</div>`;
}

function lookCard(row) {
    const names = (row.itemIds || []).map(id => find('items', id)?.name).filter(Boolean);
    return `<article class="card look-card">${lookPhoto(row)}<div class="card-body">
        <div class="card-title"><h3>${escape(row.name)}</h3>${iconButton('favorite', t('收藏穿搭', 'Favorite outfit'), 'heart', { id: row.id, pressed: Boolean(row.favorite) })}</div>
        <div class="controls"><span class="meta">${escape(row.occasion)}</span>${row.temperature ? `<span class="badge">${escape(row.temperature)}</span>` : ''}</div>
        ${names.length ? `<p class="meta">${escape(names.join(' · '))}</p>` : ''}
        ${row.notes ? `<p>${escape(row.notes)}</p>` : ''}
        ${row.gaps ? `<div class="look-gap"><p>${t('这套还缺', 'Missing pieces')} · ${escape(row.gaps)}</p><button type="button" data-action="save-gap" data-id="${row.id}" aria-label="${t('加入缺口清单', 'Add to missing pieces')}">${icon('plus')}${t('加入清单', 'Add to list')}</button></div>` : ''}
        <div class="look-actions">
            ${button('rebuild-look', t('重新排单品图', 'Rebuild flat lay'), { id: row.id, glyph: 'book' })}
            ${busyRenders.has(row.id) ? renderingButton(row.id) : button('render-look', t('生成上身图', 'Generate try-on'), { id: row.id, glyph: 'stars' })}
            ${editActions(row)}
        </div>
    </div></article>`;
}

function renderLooks() {
    const looks = entries('looks').filter(row => !favoritesOnly || row.favorite);
    main.innerHTML = title(t('穿搭图鉴', 'Lookbook'), t('记下整套搭配，切换查看单品图与上身图。', 'Save complete looks and flip between flat lays and try-ons.')) +
        `<div class="bar">${button('new-look', t('记录穿搭', 'New outfit'), { glyph: 'plus', className: 'primary' })}${button('favorites-only', t('只看收藏', 'Favorites only'), { glyph: 'heart', pressed: favoritesOnly, className: favoritesOnly ? 'primary' : '' })}</div>
        <div class="deck">${looks.map(lookCard).join('') || empty(t('这里还没有穿搭。', 'There are no outfits here yet.'))}</div>`;
}

function editActions(row) {
    return iconButton('edit', t('编辑', 'Edit'), 'edit', row) + iconButton('delete', t('删除', 'Delete'), 'trash', row);
}

function renderIdeas() {
    main.innerHTML = title(t('穿搭灵感', 'Inspiration'), t('收集参考图，记下颜色、廓形和搭配要点。', 'Collect references and note colors, silhouettes, and styling details.')) +
        `<div class="bar">${button('new-idea', t('新增灵感', 'Add inspiration'), { glyph: 'plus', className: 'primary' })}</div>
        <div class="deck">${entries('ideas').map(row => `<article class="card">
        ${picture(row) ? `<div class="studio-photo">${previewButton(row, picture(row))}</div>` : ''}
        <div class="card-body"><h3>${escape(row.name)}</h3>
        <div class="controls">${(row.tags || '').split(/[,，]/).filter(Boolean).map(tag => `<span class="badge">${escape(tag.trim())}</span>`).join('')}</div>
        <p>${escape(row.notes)}</p><div class="controls">${editActions(row)}</div></div></article>`).join('') || empty(t('还没有灵感记录。', 'No inspiration saved yet.'))}</div>`;
}

function studioPhoto(id) {
    const labels = photoLabels[id];
    if (!labels) return null;
    return { name: t(...labels), kind: 'studio', id, sample: studioSamples[id], ...find('studio', id) };
}

function renderStudio() {
    const profile = find('studio', 'profile');
    const [height = '', weight = ''] = (profile?.notes || '').split('/');
    const photos = Object.keys(photoLabels).map(id => {
        const row = studioPhoto(id);
        const source = picture(row);
        return `<article class="card"><div class="studio-photo ${id !== 'background' ? 'reference' : ''}">${previewButton(row, source)}${row.sample && !row.hasPhoto ? `<span class="badge">${t('默认示例', 'Default sample')}</span>` : ''}</div>
            <div class="card-body"><div class="row"><h3>${t(...photoLabels[id])}</h3><div class="controls">${iconButton('studio-upload', source ? t('替换参考图', 'Replace reference') : t('上传参考图', 'Upload reference'), 'upload', { id })}${row.hasPhoto ? iconButton('studio-delete', row.sample ? t('恢复默认示例', 'Restore default sample') : t('移除照片', 'Remove photo'), 'trash', row) : ''}</div></div></div>
        </article>`;
    });
    main.innerHTML = title(t('模特与背景', 'Model & background'), t('设置上身图使用的体型、参考照片和场景。', 'Set the proportions, reference photos, and room for try-ons.')) +
        `<div class="stack"><form id="profile-form" class="card card-body">
            <h2>${t('模特资料', 'Model profile')}</h2><div class="fields">
            ${field(t('身高 (cm)', 'Height (cm)'), 'height', height, 'number', ' min="70" max="250" step="0.1"')}
            ${field(t('体重 (kg)', 'Weight (kg)'), 'weight', weight, 'number', ' min="20" max="350" step="0.1"')}
            </div><div class="controls"><button class="button primary" type="submit">${t('保存资料', 'Save profile')}</button></div>
        </form><div class="studio-grid">${photos.join('')}</div></div>`;
}

function renderRules() {
    const records = entries(rulesTab);
    const isRules = rulesTab === 'rules';
    main.innerHTML = title(t('规则与缺口', 'Rules & gaps'), t('管理搭配偏好和衣柜里还缺的单品。', 'Manage styling preferences and the pieces you are missing.')) +
        `<div class="bar"><div class="controls">${button('rules-tab', t('搭配规则', 'Styling rules'), { id: 'rules', pressed: isRules, className: isRules ? 'primary' : '' })}
        ${button('rules-tab', t('缺口清单', 'Missing pieces'), { id: 'gaps', pressed: !isRules, className: !isRules ? 'primary' : '' })}</div>
        ${button('new-rule-gap', isRules ? t('添加规则', 'Add rule') : t('添加缺口', 'Add missing piece'), { glyph: 'plus' })}</div>
        <div class="stack">${records.map((row, index) => `<article class="card card-body"><div class="row">
            <div><h3><span class="rule-number">${index + 1}</span>${escape(row.name)}</h3>${row.notes ? `<p class="meta">${escape(row.notes)}</p>` : ''}</div>
            ${isRules ? `<button class="switch" type="button" role="switch" data-action="toggle-rule" data-id="${row.id}" aria-label="${escape(row.name)}" aria-checked="${row.enabled}"><span></span></button>`
            : button('toggle-gap', row.done ? t('已补齐', 'Acquired') : t('标记补齐', 'Mark acquired'), { id: row.id, pressed: Boolean(row.done) })}</div>
        <div class="controls">${editActions(row)}</div></article>`).join('') || empty(t('暂无记录。', 'No entries yet.'))}</div>`;
}

function render() {
    masthead();
    if (!ready) {
        main.innerHTML = loadError ? `<div class="stack">${empty(loadError)}${button('reload', t('重试', 'Retry'))}</div>` : empty(t('正在加载衣橱…', 'Loading your wardrobe…'));
        return;
    }
    ({ items: renderWardrobe, looks: renderLooks, ideas: renderIdeas, studio: renderStudio, rules: renderRules })[section]();
    const banner = trialBannerHtml();
    if (banner) main.insertAdjacentHTML('afterbegin', banner);
}

async function load() {
    try {
        const [me, list] = await Promise.all([call('/auth/me').catch(() => null), call('/entries')]);
        authState = me;
        rows = list;
        ready = true;
        loadError = '';
    } catch (error) {
        loadError = error.message;
    }
    render();
}

function setSection(next) {
    if (section === next) return;
    section = next;
    try { history.replaceState(null, '', '#' + section); } catch { /* Embedded preview can block history. */ }
    render();
    window.scrollTo(0, 0);
}

function field(label, name, value = '', type = 'text', attributes = ' maxlength="120"') {
    return `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${escape(value)}"${attributes}></label>`;
}

function textarea(label, name, value = '', max = 2000) {
    return `<label class="field"><span>${label}</span><textarea name="${name}" rows="3" maxlength="${max}">${escape(value)}</textarea></label>`;
}

function picker(selected) {
    return `<fieldset><legend>${t('选择衣柜单品', 'Choose wardrobe pieces')}</legend><div class="picker">${entries('items').map(item => `<label><input type="checkbox" name="itemIds" value="${item.id}"${selected?.includes(item.id) ? ' checked' : ''}>${picture(item) ? media(picture(item), '') : ''}<span>${escape(item.name)}</span></label>`).join('')}</div></fieldset>`;
}

function sheetHead(titleText) {
    return `<div class="sheet-head row"><h2>${titleText}</h2>${iconButton('close', t('关闭', 'Close'), 'close')}</div>`;
}

function edit(row, upload = '') {
    activeEdit = { row, upload };
    const { kind } = row;
    const labels = { items: [t('编辑单品', 'Edit piece'), t('确认入柜', 'Review piece')], looks: [t('编辑穿搭', 'Edit outfit'), t('记录穿搭', 'New outfit')],
        ideas: [t('编辑灵感', 'Edit inspiration'), t('新增灵感', 'Add inspiration')], rules: [t('编辑规则', 'Edit rule'), t('添加规则', 'Add rule')], gaps: [t('编辑缺口', 'Edit missing piece'), t('添加缺口', 'Add missing piece')] };
    const source = upload || picture(row);
    const photoFields = kind === 'items' || kind === 'ideas'
        ? `<img id="edit-preview" class="preview" alt=""${source ? ` src="${escape(source)}"` : ' hidden'}>
           <label class="field">${source ? t('替换照片', 'Replace photo') : t('选择照片', 'Choose photo')}<input name="photo" type="file" accept="image/*,.heic,.heif"></label>`
        : '';
    let fields = '';
    if (kind === 'items') fields = `<div class="fields"><label class="field"><span>${t('分类', 'Category')}</span><select name="category">
        ${Object.entries(categoryNames).filter(([key]) => key !== 'all').map(([key, value]) => `<option value="${key}"${(row.category || 'accessories') === key ? ' selected' : ''}>${t(...value)}</option>`).join('')}</select></label>
        ${field(t('颜色', 'Color'), 'color', row.color)}${field(t('适合温度', 'Temperature range'), 'temperature', row.temperature)}${field(t('标签', 'Tags'), 'tags', row.tags)}</div>`;
    if (kind === 'looks') fields = `<div class="fields">${field(t('场合', 'Occasion'), 'occasion', row.occasion)}${field(t('温度', 'Temperature'), 'temperature', row.temperature)}</div>
        ${picker(row.itemIds)}<label class="auto-tryon"><input type="checkbox" name="autoTryOn"${autoTryOnEnabled() ? ' checked' : ''}><span><strong>${t('保存后自动生成上身图', 'Generate a try-on after saving')}</strong>
        <small>${t('换了单品或还没有上身图时生成；衣物、模特和背景图会发给平台绘图模型。', 'Runs when pieces change or there is no try-on yet; garment, model, and background photos go to the platform image model.')}</small></span></label>${textarea(t('缺少的单品', 'Missing pieces'), 'gaps', row.gaps, 600)}`;
    if (kind === 'ideas') fields = field(t('标签，以逗号分隔', 'Tags, separated by commas'), 'tags', row.tags);
    editor.innerHTML = `<form id="edit-form">${sheetHead(labels[kind][row.name && !upload ? 0 : 1])}<div class="sheet-body">${photoFields}
        ${kind === 'items' ? '<p class="orient-note" id="edit-orient-note" hidden></p>' : ''}
        ${imageQueue.length && kind === 'items' ? `<p class="meta">${t(`还有 ${imageQueue.length} 张待确认`, `${imageQueue.length} more to review`)}</p>` : ''}
        ${kind === 'items' ? `<div class="controls">${button('classify', t('AI 识别', 'Identify with AI'), { glyph: 'stars' })}${button('capture', t('再拍一件', 'Capture another'), { glyph: 'camera' })}</div>` : ''}
        ${field(kind === 'rules' ? t('搭配规则', 'Styling rule') : t('名称', 'Name'), 'name', row.name, 'text', ' maxlength="120" required')}
        ${fields}${textarea(t('备注', 'Notes'), 'notes', row.notes)}
        <p class="error" id="edit-error" role="alert"></p></div>
        <div class="sheet-foot controls"><button class="button primary" type="submit">${t('保存', 'Save')}</button>${button('close', t('取消', 'Cancel'))}${kind === 'items' && find(kind, row.id) ? button('delete-piece', t('删除', 'Delete'), { ...row, glyph: 'trash', className: 'danger sheet-delete' }) : ''}</div></form>`;
    if (!editor.open) editor.showModal();
}

async function resizePhotoDataUrl(dataUrl, maxEdge = 512, quality = 0.74) {
    const image = await openImage(dataUrl);
    const w = image.naturalWidth || image.width;
    const h = image.naturalHeight || image.height;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#faf8f4';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
}

async function rotatePhotoDataUrl(dataUrl, degrees) {
    const deg = ((Number(degrees) % 360) + 360) % 360;
    if (![90, 180, 270].includes(deg)) return dataUrl;
    const image = await openImage(dataUrl);
    const w = image.naturalWidth || image.width;
    const h = image.naturalHeight || image.height;
    const swap = deg === 90 || deg === 270;
    const canvas = document.createElement('canvas');
    canvas.width = swap ? h : w;
    canvas.height = swap ? w : h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#faf8f4';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((deg * Math.PI) / 180);
    ctx.drawImage(image, -w / 2, -h / 2, w, h);
    return canvas.toDataURL('image/jpeg', 0.86);
}

async function compressPhoto(file) {
    const url = URL.createObjectURL(file);
    try {
        const image = await openImage(url);
        const scale = Math.min(1, 1440 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        context.fillStyle = '#faf8f4';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', .84);
    } catch {
        throw new Error(t('这张照片无法读取。请尝试 JPEG、PNG，或用手机将 HEIC 导出为 JPEG。', 'This photo could not be read. Try JPEG, PNG, or export HEIC as JPEG on your phone.'));
    } finally {
        URL.revokeObjectURL(url);
    }
}

function openImage(url) {
    const image = new Image();
    image.src = url;
    return image.decode().then(() => image);
}

async function reviewNext() {
    while (imageQueue.length) {
        const file = imageQueue.shift();
        try {
            const photo = await compressPhoto(file);
            edit({ kind: 'items', id: newId() }, photo);
            if (betaAutoOrient) void classify({ auto: true });
            return;
        } catch (error) {
            notify(error.message);
        }
    }
}

async function save(row, photo = '', draw = true) {
    const { kind, id } = row;
    await call('/entries/' + keyOf(row), { method: 'PUT', body: { ...row, photo } });
    const previous = rows.find(entry => entry.kind === kind && entry.id === id);
    rows = [{ ...row, hasPhoto: Boolean(photo || previous?.hasPhoto || row.hasPhoto), hasRender: Boolean(previous?.hasRender || row.hasRender) },
        ...rows.filter(entry => entry.kind !== kind || entry.id !== id)];
    if (photo) changedImages.set(keyOf(row), Date.now());
    if (authState?.mode === 'trial') await refreshAuth();
    if (draw) render();
}

async function deleteRow(row) {
    if (!row) return false;
    const restores = row.kind === 'studio' && Boolean(row.sample || studioSamples[row.id]);
    if (!await ask({
        heading: restores ? t('恢复默认示例？', 'Restore the default sample?') : t(`删除「${row.name}」？`, `Delete “${row.name}”?`),
        detail: restores ? t('你上传的照片会被删除，无法恢复。', 'Your uploaded photo will be deleted and cannot be recovered.')
            : row.kind === 'looks' ? t('上身图会一起删除，无法恢复。单品仍保留在衣柜里。', 'Its try-on image is deleted too and cannot be recovered. The pieces stay in your wardrobe.')
            : row.hasPhoto ? t('照片会一起删除，无法恢复。', 'Its photo is deleted too and cannot be recovered.')
            : t('删除后无法恢复。', 'This cannot be undone.'),
        accept: restores ? t('恢复示例', 'Restore') : t('删除', 'Delete'), glyph: 'trash', careful: true
    })) return false;
    await call('/entries/' + keyOf(row), { method: 'DELETE' });
    rows = rows.filter(entry => entry.kind !== row.kind || entry.id !== row.id);
    if (row.id.startsWith('demo-')) rows.push({ kind: row.kind, id: row.id, deleted: true });
    if (authState?.mode === 'trial') await refreshAuth();
    render();
    return true;
}

function showImage(name, source) {
    viewerSource = { name, source };
    viewer.innerHTML = `<div class="row"><strong>${escape(name)}</strong><div class="controls">${iconButton('download', t('下载图片', 'Download image'), 'download')}${iconButton('close-viewer', t('关闭', 'Close'), 'close')}</div></div>${media(source, name, false)}`;
    if (!viewer.open) viewer.showModal();
}

async function flatLay(row) {
    const urls = row.itemIds.map(id => picture(find('items', id))).filter(Boolean);
    if (!urls.length) throw new Error(t('请先为穿搭选择有照片的单品。', 'Choose pieces with photos first.'));
    const images = await Promise.all(urls.map(openImage));
    const canvas = document.createElement('canvas');
    const columns = images.length < 7 ? 2 : 3;
    canvas.width = 1000;
    canvas.height = 1250;
    const context = canvas.getContext('2d');
    context.fillStyle = '#faf8f4';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const width = canvas.width / columns;
    const height = canvas.height / Math.ceil(images.length / columns);
    images.forEach((image, index) => {
        const scale = Math.min((width - 24) / image.width, (height - 24) / image.height);
        const w = image.width * scale;
        const h = image.height * scale;
        context.drawImage(image, index % columns * width + (width - w) / 2, Math.floor(index / columns) * height + (height - h) / 2, w, h);
    });
    return canvas.toDataURL('image/jpeg', .9);
}

async function switchLook(id, mode) {
    const row = find('looks', id);
    if (!row) return;
    if (mode === 'rendered' && !picture(row, true)) {
        notify(t('还没有上身图，可以点击「生成上身图」。', 'No try-on yet. Select Generate try-on to create one.'));
        return;
    }
    lookViews.set(id, mode);
    renderLooks();
}

function startAssistant() {
    activeEdit = null;
    editor.innerHTML = `<form id="chat-form">${sheetHead(t('私人搭配助手', 'Personal styling assistant'))}
        <div class="sheet-body">
        <p class="muted">${t('告诉我场合、天气或想穿的单品。我会参考已入柜的衣物和启用的规则。', 'Describe the occasion, weather, or an item. I will use your saved wardrobe and active rules.')}</p>
        ${chat.map(turn => `<div class="chat-entry ${turn.role === 'user' ? 'user' : ''}">${escape(turn.text)}${turn.look ? `<div class="controls">${button('save-suggestion', t('存到图鉴', 'Save to lookbook'), { id: turn.look.id, glyph: 'plus' })}${button('suggestion-render', t('生成上身图', 'Generate try-on'), { id: turn.look.id, glyph: 'stars' })}</div>` : ''}</div>`).join('')}
        ${textarea(t('穿搭需求', 'Outfit request'), 'message', compose, 1600)}
        <p class="error" id="edit-error" role="alert"></p></div>
        <div class="sheet-foot"><button class="button primary" type="submit"${hasModelWork ? ' disabled' : ''}>${hasModelWork ? t('搭配中…', 'Styling…') : t('发送', 'Send')}</button></div></form>`;
    if (!editor.open) editor.showModal();
    editor.scrollTop = editor.scrollHeight;
}

async function classify({ auto = false } = {}) {
    const form = $('#edit-form');
    const draft = activeEdit;
    if (!form || !draft || draft.classifying) return;
    draft.classifying = true;
    const btn = form.querySelector('[data-action="classify"]');
    const note = form.querySelector('#edit-orient-note');
    const wantOrient = betaAutoOrient;
    if (btn) btn.disabled = true;
    if (note && wantOrient) {
        note.textContent = t('AI 正在自动识别并校正衣物方向…', 'AI is identifying and straightening the photo…');
        note.classList.remove('is-done');
        note.hidden = false;
    }
    try {
        const stored = picture(draft.row);
        const photo = draft.upload || (stored ? await compressPhoto(await (await fetch(stored)).blob()) : '');
        if (!photo) throw new Error(t('请先选择单品照片。', 'Choose a garment photo first.'));
        const probePhoto = await resizePhotoDataUrl(photo, 512, 0.74);
        const result = await call('/classify', { method: 'POST', body: { photo: probePhoto, lang: t('zh', 'en'), autoOrient: wantOrient } });
        if (activeEdit !== draft) return;
        const preserveExisting = auto && Boolean(draft.row.name);
        for (const key of ['name', 'category', 'color', 'temperature', 'tags']) {
            if (!result[key] || !form.elements[key]) continue;
            if (preserveExisting && form.elements[key].value) continue;
            form.elements[key].value = result[key];
        }
        if (wantOrient) {
            const rot = Number(result.rotation);
            if ([90, 180, 270].includes(rot)) {
                const rotated = await rotatePhotoDataUrl(photo, rot);
                if (activeEdit !== draft) return;
                draft.upload = rotated;
                const preview = $('#edit-preview');
                if (preview) {
                    preview.src = rotated;
                    preview.hidden = false;
                }
                const msg = t(`AI 已自动顺时针旋转 ${rot}° 转正`, `AI auto-rotated ${rot}° upright`);
                if (note) {
                    note.textContent = msg;
                    note.classList.add('is-done');
                    note.hidden = false;
                }
                notify(msg);
            } else if (note) {
                note.textContent = t('AI 已识别，衣物方向已正', 'Identified by AI — photo is already upright');
                note.classList.add('is-done');
                note.hidden = false;
            }
        }
        if (note && result.others?.length) {
            const names = result.others.join(t('、', ', '));
            const extra = t(`图里还有：${names}。可以点“再拍一件”分别入柜。`, `Also in this photo: ${names}. Use “Capture another” to add them separately.`);
            note.textContent = [note.hidden ? '' : note.textContent, extra].filter(Boolean).join(t('；', '. '));
            note.classList.add('is-done');
            note.hidden = false;
        }
        const errEl = form.querySelector('#edit-error');
        if (errEl) errEl.textContent = '';
    } catch (error) {
        if (activeEdit === draft) {
            if (note) note.hidden = true;
            const errEl = form.querySelector('#edit-error');
            if (errEl) errEl.textContent = error.message;
        }
    } finally {
        draft.classifying = false;
        if (btn && btn.isConnected) btn.disabled = false;
        if (auto && authState?.mode === 'trial') {
            await refreshAuth();
            if (!editor.open) render();
        }
    }
}

async function renderTryOn(row) {
    if (!row || busyRenders.has(row.id)) return;
    if (!await ask({
        heading: t('生成上身图？', 'Generate a try-on?'),
        detail: t('所选衣物、当前模特参考图和背景图，会发给平台配置的绘图模型。', 'The selected garments and the current model and background references are sent to the platform image model.'),
        accept: t('开始生成', 'Generate'), glyph: 'stars'
    })) return;
    await generateTryOn(row);
}

const redrawLooks = () => { if (section === 'looks') render(); };

async function generateTryOn(row) {
    const { id } = row;
    // 生成途中又改了单品：等这次结束后按最新搭配再生成一次
    if (busyRenders.has(id)) { rerenders.add(id); return; }
    busyRenders.set(id, { started: Date.now(), done: false });
    redrawLooks();
    renderTicker ||= setInterval(paintProgress, 200);
    let again = false;
    try {
        if (!rows.some(entry => entry.kind === 'looks' && entry.id === id)) await save(row, '', false);
        await call('/render/' + id, { method: 'POST', body: {} });
        const job = busyRenders.get(id);
        rememberRenderTime(Date.now() - job.started);
        job.done = true;
        paintProgress();
        const saved = rows.find(entry => entry.kind === 'looks' && entry.id === id);
        if (saved) saved.hasRender = true;
        changedImages.set(keyOf(row), Date.now());
        lookViews.set(id, 'rendered');
        await new Promise(resolve => setTimeout(resolve, 450)); // 让边框走完一圈再换成新图
        if (!rerenders.has(id)) notify(t('上身图已生成。', 'Try-on generated.'));
    } catch (error) {
        // 这次的搭配已经过期或被删除，不必报错
        if (!rerenders.has(id) && find('looks', id)) throw error;
    } finally {
        again = rerenders.delete(id);
        busyRenders.delete(id);
        if (!busyRenders.size) { clearInterval(renderTicker); renderTicker = 0; }
        redrawLooks();
    }
    const latest = again && find('looks', id);
    if (latest) await generateTryOn(latest);
}

async function autoTryOn(row) {
    try {
        await generateTryOn(row);
    } catch (error) {
        notify(t('上身图没有生成：', 'Try-on failed: ') + error.message);
    }
    if (authState?.mode === 'trial') {
        await refreshAuth();
        if (!editor.open) redrawLooks();
    }
}

// 模型不返回真实进度：按最近几次的用时估算，走到 90% 后放慢，图片真正回来才到 100%
function renderProgress(id) {
    const job = busyRenders.get(id);
    if (!job) return 0;
    if (job.done) return 100;
    const ratio = (Date.now() - job.started) / expectedRenderTime();
    return Math.floor(ratio < 1 ? ratio * 90 : 90 + 9 * (1 - Math.exp(1 - ratio)));
}

function expectedRenderTime() {
    try { return Math.min(120000, Math.max(4000, Number(localStorage.getItem('wardrobe_render_ms')) || 15000)); } catch { return 15000; }
}

function rememberRenderTime(ms) {
    try { localStorage.setItem('wardrobe_render_ms', String(Math.round(expectedRenderTime() * .6 + ms * .4))); } catch { /* Estimates fall back to the default. */ }
}

function renderingButton(id) {
    const percent = renderProgress(id);
    return `<button type="button" class="button rendering" data-rendering="${escape(id)}" disabled aria-label="${t('正在生成上身图', 'Generating try-on')}">
        <svg class="render-ring" aria-hidden="true"><rect pathLength="100" style="stroke-dashoffset:${100 - percent}"></rect></svg>${icon('stars')}<span>${t('生成中', 'Generating')} <b>${percent}%</b></span></button>`;
}

function paintProgress() {
    document.querySelectorAll('[data-rendering]').forEach(node => {
        const percent = renderProgress(node.dataset.rendering);
        node.querySelector('rect').style.strokeDashoffset = 100 - percent;
        node.querySelector('b').textContent = percent + '%';
    });
}

async function download() {
    const { source, name } = viewerSource;
    const response = await fetch(source);
    if (!response.ok) throw new Error(t('图片下载失败。', 'The image could not be downloaded.'));
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const extension = ({ 'image/webp': 'webp', 'image/png': 'png' })[blob.type] || 'jpg';
    link.href = url;
    link.download = (name || 'wardrobe').replace(/[\\/:*?"<>|]/g, '-') + '.' + extension;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function closeEditor() {
    activeEdit = null;
    editor.close();
}

// ── 实时连拍 & 扫描全能王式「换件稳拍自动拍」相机工作台 ──
const CAM_ANALYZE_W = 64;
const CAM_ANALYZE_H = 80;
const CAM_RING_LEN = 226.2; // 2 * Math.PI * 36
const CAM_STEADY_MS = 1100;
const CAM_MOTION_LIMIT = 14;
const CAM_NEW_SCENE_LIMIT = 16;
const cam = {
    stream: null,
    facing: 'environment',
    autoMode: false,
    torchSupported: false,
    torchOn: false,
    shots: [],
    timer: 0,
    prevFrame: null,
    lastShotFrame: null,
    stableFrame: null,
    stableSince: 0,
    cooldownUntil: 0,
    capturing: false,
    error: '',
    analyzeCanvas: null,
    analyzeCtx: null
};

function playShutterClick() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(920, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(240, ctx.currentTime + 0.055);
        gain.gain.setValueAtTime(0.14, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.06);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.065);
        setTimeout(() => ctx.close().catch(() => {}), 140);
    } catch { /* Silent fallback if audio playback is blocked. */ }
}

function resetCameraStability() {
    cam.stableFrame = null;
    cam.stableSince = 0;
}

function stopCameraStream() {
    clearInterval(cam.timer);
    cam.timer = 0;
    if (cam.stream) {
        cam.stream.getTracks().forEach(track => { try { track.stop(); } catch { /* ignore */ } });
        cam.stream = null;
    }
    cam.torchSupported = false;
    cam.torchOn = false;
    cam.prevFrame = null;
    resetCameraStability();
}

function resetCameraShots() {
    cam.shots.forEach(shot => { try { URL.revokeObjectURL(shot.url); } catch { /* ignore */ } });
    cam.shots = [];
}

function closeCameraStudio({ keepShots = false } = {}) {
    stopCameraStream();
    if (!keepShots) resetCameraShots();
    cam.lastShotFrame = null;
    cam.error = '';
    if (cameraStudio?.open) cameraStudio.close();
}

function sampleVideoLuma(video) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
    if (!cam.analyzeCanvas) {
        cam.analyzeCanvas = document.createElement('canvas');
        cam.analyzeCanvas.width = CAM_ANALYZE_W;
        cam.analyzeCanvas.height = CAM_ANALYZE_H;
        cam.analyzeCtx = cam.analyzeCanvas.getContext('2d', { willReadFrequently: true });
    }
    const ctx = cam.analyzeCtx;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    // 取画面中央 4:5 区域进行灰度降采样分析，避开边缘抖动
    const targetRatio = CAM_ANALYZE_W / CAM_ANALYZE_H;
    let sx = 0, sy = 0, sw = vw, sh = vh;
    if (vw / vh > targetRatio) {
        sw = Math.round(vh * targetRatio);
        sx = Math.floor((vw - sw) / 2);
    } else {
        sh = Math.round(vw / targetRatio);
        sy = Math.floor((vh - sh) / 2);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, CAM_ANALYZE_W, CAM_ANALYZE_H);
    const { data } = ctx.getImageData(0, 0, CAM_ANALYZE_W, CAM_ANALYZE_H);
    const luma = new Uint8Array(CAM_ANALYZE_W * CAM_ANALYZE_H);
    for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
        luma[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }
    return luma;
}

function frameMotion(current, reference, radius = 3) {
    let best = Infinity;
    // 在中心区域找最接近的小位移，再扣除有限的整体亮度变化（相机自动曝光）。
    const count = ((CAM_ANALYZE_H - 16) / 2) * ((CAM_ANALYZE_W - 12) / 2);
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            let sum = 0, squares = 0;
            const offset = dy * CAM_ANALYZE_W + dx;
            for (let y = 8; y < CAM_ANALYZE_H - 8; y += 2) {
                const row = y * CAM_ANALYZE_W;
                for (let x = 6; x < CAM_ANALYZE_W - 6; x += 2) {
                    const delta = current[row + x] - reference[row + x + offset];
                    sum += delta;
                    squares += delta * delta;
                }
            }
            const mean = sum / count;
            const exposure = Math.max(-12, Math.min(12, mean));
            const error = Math.sqrt(Math.max(0, squares / count - 2 * exposure * mean + exposure ** 2));
            best = Math.min(best, error + 0.5 * (Math.abs(dx) + Math.abs(dy)));
        }
    }
    return best;
}

function updateCamHud({ text = '', progress = 0, locking = false, readyState = false } = {}) {
    if (!cameraStudio?.open) return;
    const status = cameraStudio.querySelector('#cam-status');
    if (status && text) status.textContent = text;
    const ring = cameraStudio.querySelector('.cam-ring .progress');
    if (ring) ring.style.strokeDashoffset = String(CAM_RING_LEN * (1 - Math.max(0, Math.min(1, progress))));
    const frame = cameraStudio.querySelector('.cam-frame');
    if (frame) {
        frame.classList.toggle('is-locking', Boolean(locking));
        frame.classList.toggle('is-ready', Boolean(readyState));
    }
}

function renderCamStrip() {
    if (!cameraStudio?.open) return;
    const strip = cameraStudio.querySelector('#cam-strip');
    const doneBtn = cameraStudio.querySelector('#cam-done');
    if (strip) {
        strip.innerHTML = cam.shots.length
            ? cam.shots.map((shot, idx) => `<div class="cam-thumb"><img src="${shot.url}" alt="${escape(t(`第 ${idx + 1} 张`, `Shot ${idx + 1}`))}"><button type="button" data-action="cam-drop" data-id="${escape(shot.id)}" aria-label="${escape(t('删除这张', 'Remove shot'))}">×</button></div>`).join('')
            : `<span class="cam-strip-empty">${escape(cam.autoMode
                ? t('换好下一件衣物并拿稳，画面稳定后自动连拍', 'Swap garment and hold steady to auto-capture')
                : t('点击下方快门可连续拍多件，也可开启顶部「自动稳拍」', 'Tap shutter for burst capture, or enable Auto-capture above'))}</span>`;
        strip.scrollLeft = strip.scrollWidth;
    }
    if (doneBtn) {
        doneBtn.disabled = cam.shots.length === 0;
        doneBtn.textContent = cam.shots.length
            ? t(`完成 (${cam.shots.length})`, `Done (${cam.shots.length})`)
            : t('完成', 'Done');
    }
}

async function snapCameraShot({ auto = false, frame } = {}) {
    if (cam.capturing || !cam.stream) return;
    const video = cameraStudio.querySelector('#cam-video');
    if (!video || !video.videoWidth || !video.videoHeight) return;
    cam.capturing = true;
    try {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const scale = Math.min(1, 1440 / Math.max(vw, vh));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext('2d');
        if (cam.facing === 'user') {
            ctx.translate(canvas.width, 0);
            ctx.scale(-1, 1);
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const shotFrame = frame || sampleVideoLuma(video);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
        if (!blob) throw new Error(t('拍照失败，请重试。', 'Could not capture frame.'));
        const file = new File([blob], `wardrobe-${Date.now()}.jpg`, { type: 'image/jpeg' });
        const url = URL.createObjectURL(file);
        cam.shots.push({ id: newId(), file, url });
        const flash = cameraStudio.querySelector('.cam-flash');
        if (flash) {
            flash.classList.add('show');
            requestAnimationFrame(() => setTimeout(() => flash.classList.remove('show'), 45));
        }
        playShutterClick();
        try { navigator.vibrate?.(25); } catch { /* ignore */ }
        // 记录本次成片帧作为参照，自动模式需等画面明显变化（换下一件）后再触发下一次稳拍
        cam.lastShotFrame = shotFrame;
        resetCameraStability();
        cam.cooldownUntil = Date.now() + 1800;
        renderCamStrip();
        updateCamHud({
            text: cam.autoMode
                ? t(`已${auto ? '自动' : ''}拍第 ${cam.shots.length} 件 · 请换下一件衣物`, `Captured #${cam.shots.length} · Swap to next garment`)
                : t(`已拍 ${cam.shots.length} 件 · 可继续连拍`, `${cam.shots.length} captured · Keep shooting`),
            progress: 0,
            readyState: true
        });
    } finally {
        cam.capturing = false;
    }
}

function tickAutoCapture() {
    if (!cameraStudio?.open || !cam.stream) return;
    if (!cam.autoMode) {
        updateCamHud({ progress: 0, locking: false });
        return;
    }
    const video = cameraStudio.querySelector('#cam-video');
    const curr = sampleVideoLuma(video);
    if (!curr) return;
    const now = Date.now();
    const previous = cam.prevFrame;
    cam.prevFrame = curr;

    if (now < cam.cooldownUntil) {
        updateCamHud({ text: t(`已拍 ${cam.shots.length} 件 · 请换下一件衣物`, `${cam.shots.length} captured · Swap to next garment`), progress: 0, locking: false });
        return;
    }
    if (cam.lastShotFrame && frameMotion(curr, cam.lastShotFrame, 4) < CAM_NEW_SCENE_LIMIT) {
        resetCameraStability();
        updateCamHud({ text: t('请移走或更换下一件衣物', 'Move or swap to the next piece'), progress: 0, locking: false });
        return;
    }
    // 同时和锁定开始时的画面对比，避免每帧只移动一点却一直在缓慢扫过衣物。
    const anchor = cam.stableFrame || previous;
    if (previous && frameMotion(curr, previous) < CAM_MOTION_LIMIT &&
        (anchor === previous || frameMotion(curr, anchor) < CAM_MOTION_LIMIT)) {
        if (!cam.stableFrame) {
            cam.stableFrame = previous;
            cam.stableSince = now;
        }
        const progress = Math.min(1, (now - cam.stableSince) / CAM_STEADY_MS);
        updateCamHud({
            text: progress > 0.7 ? t('即将自动拍照…', 'Capturing…') : t('画面稳定中，请保持不动…', 'Hold steady to auto-capture…'),
            progress,
            locking: true
        });
        if (progress >= 1) void snapCameraShot({ auto: true, frame: curr });
    } else {
        resetCameraStability();
        updateCamHud({ text: t('对准衣物后停稳即可自动拍', 'Frame the piece and hold steady'), progress: 0, locking: false });
    }
}

function renderCameraStudioShell() {
    if (!cameraStudio) return;
    const hasStream = Boolean(cam.stream);
    cameraStudio.innerHTML = `<div class="cam-top">
            <button type="button" class="cam-pill" data-action="cam-close" aria-label="${escape(t('关闭相机', 'Close camera'))}">${icon('close')}<span>${t('取消', 'Cancel')}</span></button>
            <div class="cam-top-group">
                <button type="button" class="cam-pill" data-action="cam-auto" aria-pressed="${cam.autoMode}"><span class="cam-dot" aria-hidden="true"></span><span>${cam.autoMode ? t('自动稳拍：开', 'Auto: ON') : t('自动稳拍', 'Auto-capture')}</span></button>
                ${cam.torchSupported ? `<button type="button" class="cam-pill" data-action="cam-torch" aria-pressed="${cam.torchOn}">${icon('flash')}<span>${cam.torchOn ? t('补光开', 'Flash on') : t('补光', 'Flash')}</span></button>` : ''}
                ${hasStream ? `<button type="button" class="cam-pill" data-action="cam-flip" aria-label="${escape(t('切换前后摄像头', 'Flip camera'))}">${icon('flip')}</button>` : ''}
            </div>
        </div>
        <div class="cam-stage${cam.facing === 'user' ? ' is-mirrored' : ''}">
            <video id="cam-video" class="cam-video" autoplay playsinline muted${hasStream ? '' : ' hidden'}></video>
            ${hasStream ? `<div class="cam-frame"></div><div class="cam-flash"></div><div id="cam-status" class="cam-status">${escape(cam.autoMode ? t('对准衣物后停稳即可自动拍', 'Frame the piece and hold steady') : t('对准衣物后点击快门，支持连续拍摄多件', 'Tap shutter to capture multiple pieces'))}</div>` : ''}
            ${cam.error ? `<div class="cam-fallback">
                <h3>${t('无法开启实时摄像头', 'Live camera unavailable')}</h3>
                <p>${escape(cam.error)}</p>
                <div class="controls">
                    <button type="button" class="button primary" data-action="cam-native">${icon('camera')}${t('改用系统相机 / 选图', 'Use system camera / file')}</button>
                    <button type="button" class="button" data-action="cam-retry">${t('重试开启', 'Retry')}</button>
                </div>
            </div>` : ''}
        </div>
        <div class="cam-bottom">
            <div id="cam-strip" class="cam-strip"></div>
            <div class="cam-controls">
                <button type="button" class="cam-sec-btn" data-action="cam-native">${t('系统相机', 'System cam')}</button>
                <div class="cam-shutter-wrap">
                    <svg class="cam-ring" viewBox="0 0 78 78" aria-hidden="true"><circle class="track" cx="39" cy="39" r="36"/><circle class="progress" cx="39" cy="39" r="36"/></svg>
                    <button type="button" class="cam-shutter" data-action="cam-snap" aria-label="${escape(t('拍照', 'Take photo'))}"${hasStream ? '' : ' disabled'}></button>
                </div>
                <button id="cam-done" type="button" class="cam-done" data-action="cam-done"${cam.shots.length ? '' : ' disabled'}>${cam.shots.length ? t(`完成 (${cam.shots.length})`, `Done (${cam.shots.length})`) : t('完成', 'Done')}</button>
            </div>
        </div>`;
    renderCamStrip();
}

async function startCameraStream() {
    stopCameraStream();
    cam.error = '';
    if (!navigator.mediaDevices?.getUserMedia) {
        cam.error = location.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(location.hostname)
            ? t('当前网页不是 HTTPS 加密地址，手机浏览器禁止直接调用实时摄像头。请用 HTTPS 打开，或点击下方改用系统相机拍照。', 'Live camera requires HTTPS on mobile browsers. Open via HTTPS or use the system camera below.')
            : t('当前浏览器不支持实时调用摄像头，可改用系统相机拍照。', 'This browser does not support live camera capture. Use the system camera below.');
        renderCameraStudioShell();
        return;
    }
    try {
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: cam.facing }, width: { ideal: 1600 }, height: { ideal: 2000 } },
                audio: false
            });
        } catch {
            stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        if (!cameraStudio?.open) {
            stream.getTracks().forEach(track => track.stop());
            return;
        }
        cam.stream = stream;
        const track = stream.getVideoTracks()[0];
        cam.torchSupported = Boolean(track?.getCapabilities?.()?.torch);
        cam.torchOn = false;
        renderCameraStudioShell();
        const video = cameraStudio.querySelector('#cam-video');
        if (video) {
            video.srcObject = stream;
            await video.play().catch(() => {});
        }
        cam.prevFrame = null;
        resetCameraStability();
        cam.cooldownUntil = Date.now() + 900;
        cam.timer = setInterval(tickAutoCapture, 120);
    } catch (error) {
        cam.error = error?.name === 'NotAllowedError'
            ? t('未授予摄像头权限，请在浏览器设置中允许访问摄像头，或改用系统相机拍照。', 'Camera permission denied. Allow access in browser settings or use the system camera.')
            : t('未能打开摄像头（可能未连接摄像头或被其他应用占用），可改用系统相机选图。', 'Could not open camera (not found or in use). You can use the system camera / picker instead.');
        renderCameraStudioShell();
    }
}

async function openCameraStudio() {
    if (!cameraStudio) {
        $('#camera-input').click();
        return;
    }
    cam.error = '';
    cam.lastShotFrame = null;
    renderCameraStudioShell();
    if (!cameraStudio.open) cameraStudio.showModal();
    await startCameraStream();
}

async function finishCameraShots() {
    if (!cam.shots.length) return;
    const files = cam.shots.map(shot => shot.file);
    closeCameraStudio();
    imageQueue.push(...files);
    if (activeEdit) {
        notify(t(`已加入 ${files.length} 张待确认，共剩余 ${imageQueue.length} 张。`, `Added ${files.length} shots. ${imageQueue.length} left to review.`));
    } else {
        await reviewNext();
    }
}

const actions = {
    language() {
        const lang = t('en-US', 'zh-CN');
        try {
            localStorage.setItem('tools_lang', lang);
            localStorage.setItem('tools_language', lang);
        } catch { /* The current page can still switch languages. */ }
        setLanguage(lang);
        if (window.parent !== window) window.parent.postMessage({ type: 'tools-custom-tool-language', lang }, location.origin);
    },
    section: id => setSection(id),
    reload: () => load(),
    capture: () => openCameraStudio(),
    'cam-close': () => closeCameraStudio(),
    'cam-snap': () => snapCameraShot({ auto: false }),
    'cam-done': () => finishCameraShots(),
    'cam-native'() {
        closeCameraStudio();
        $('#camera-input').click();
    },
    'cam-retry': () => startCameraStream(),
    async 'cam-flip'() {
        cam.facing = cam.facing === 'environment' ? 'user' : 'environment';
        await startCameraStream();
    },
    'cam-auto'() {
        cam.autoMode = !cam.autoMode;
        cam.prevFrame = null;
        resetCameraStability();
        cam.cooldownUntil = Date.now() + 700;
        const btn = cameraStudio?.querySelector('[data-action="cam-auto"]');
        if (btn) {
            btn.setAttribute('aria-pressed', String(cam.autoMode));
            const span = btn.querySelector('span:last-child');
            if (span) span.textContent = cam.autoMode ? t('自动稳拍：开', 'Auto: ON') : t('自动稳拍', 'Auto-capture');
        }
        renderCamStrip();
        updateCamHud({
            text: cam.autoMode
                ? (cam.lastShotFrame ? t('请移走或更换下一件衣物', 'Swap to the next piece') : t('对准衣物后停稳即可自动拍', 'Frame the piece and hold steady'))
                : t('已切回手动拍照，点击快门连拍', 'Manual shutter mode'),
            progress: 0,
            locking: false
        });
    },
    async 'cam-torch'() {
        const track = cam.stream?.getVideoTracks?.()[0];
        if (!track || !cam.torchSupported) return;
        const next = !cam.torchOn;
        try {
            await track.applyConstraints({ advanced: [{ torch: next }] });
            cam.torchOn = next;
            const btn = cameraStudio?.querySelector('[data-action="cam-torch"]');
            if (btn) {
                btn.setAttribute('aria-pressed', String(cam.torchOn));
                const span = btn.querySelector('span:last-child');
                if (span) span.textContent = cam.torchOn ? t('补光开', 'Flash on') : t('补光', 'Flash');
            }
        } catch {
            notify(t('当前设备不支持开关补光灯。', 'Flashlight is not supported on this device.'));
        }
    },
    'cam-drop'(id) {
        const idx = cam.shots.findIndex(shot => shot.id === id);
        if (idx < 0) return;
        const [removed] = cam.shots.splice(idx, 1);
        try { URL.revokeObjectURL(removed.url); } catch { /* ignore */ }
        if (!cam.shots.length) {
            cam.lastShotFrame = null;
            resetCameraStability();
        }
        renderCamStrip();
    },
    gallery: () => $('#gallery-input').click(),
    filter(id) {
        filter = id;
        main.querySelectorAll('[data-action="filter"]').forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.id === id)));
        wardrobeCards();
    },
    'favorites-only'() { favoritesOnly = !favoritesOnly; renderLooks(); },
    'new-look': () => edit({ kind: 'looks', id: newId() }),
    'new-idea': () => edit({ kind: 'ideas', id: newId() }),
    'rules-tab'(id) { rulesTab = id; renderRules(); },
    'new-rule-gap': () => edit({ kind: rulesTab, id: newId(), enabled: true }),
    edit: (id, kind) => { const row = find(kind, id); if (row) edit(row); },
    delete: (id, kind) => deleteRow(find(kind, id)),
    async 'delete-piece'(id, kind) {
        const draft = activeEdit;
        if (!await deleteRow(find(kind, id))) return;
        if (activeEdit === draft) closeEditor();
        notify(t('已删除。', 'Deleted.'));
    },
    'toggle-beta-orient'() {
        betaAutoOrient = !betaAutoOrient;
        writeBetaAutoOrient(betaAutoOrient);
        const sw = main.querySelector('[data-action="toggle-beta-orient"]');
        if (sw) sw.setAttribute('aria-checked', String(betaAutoOrient));
        notify(betaAutoOrient
            ? t('已开启「AI 自动识别与转正 (Beta)」：拍照或选图后将自动由 AI 纠正方向。', 'Enabled AI auto-orient (Beta): photos will be straightened automatically by AI.')
            : t('已关闭「AI 自动识别与转正 (Beta)」。', 'Disabled AI auto-orient (Beta).'));
    },
    'toggle-rule': id => { const row = find('rules', id); return save({ ...row, enabled: !row.enabled }); },
    'toggle-gap': id => { const row = find('gaps', id); return save({ ...row, done: !row.done }); },
    favorite: id => { const row = find('looks', id); return save({ ...row, favorite: !row.favorite }); },
    preview(id, kind) {
        const row = kind === 'studio' ? studioPhoto(id) : find(kind, id);
        if (row) showImage(row.name, picture(row));
    },
    async 'look-preview'(id) {
        const row = find('looks', id);
        const rendered = photoView(row) === 'rendered';
        const source = rendered ? picture(row, true) : picture(row) || await flatLay(row);
        showImage(row.name, source);
    },
    'look-mode': (id, mode) => switchLook(id, mode),
    async 'rebuild-look'(id) {
        const row = find('looks', id);
        await save(row, await flatLay(row), false);
        await switchLook(id, 'photo');
        notify(t('单品图已更新。', 'Flat lay updated.'));
    },
    'render-look': id => renderTryOn(find('looks', id)),
    'save-gap'(id) {
        const row = find('looks', id);
        edit({ kind: 'gaps', id: newId(), name: row.gaps.slice(0, 120), notes: row.name, done: false });
    },
    'studio-upload'(id) { activeStudio = id; $('#studio-input').click(); },
    'studio-delete': id => deleteRow(find('studio', id)),
    classify: () => classify(),
    assistant: () => startAssistant(),
    async 'save-suggestion'(id) {
        const row = chat.find(entry => entry.look?.id === id)?.look;
        if (!row) return;
        await save(row);
        closeEditor();
        setSection('looks');
        notify(t('已存到穿搭图鉴。', 'Saved to the lookbook.'));
    },
    async 'suggestion-render'(id) {
        await actions['save-suggestion'](id);
        await renderTryOn(find('looks', id));
    },
    async 'auth-open'() {
        await refreshAuth();
        openAuthDialog(authState?.pendingRegistration?.status === 'approved' ? 'login' : authTab);
    },
    'quota-preset'(id) {
        const [fiveHour, weekly] = String(id || '').split(':');
        const form = $('#quota-config-form');
        if (!form || !fiveHour || !weekly) return;
        form.elements.fiveHourTokens.value = fiveHour;
        form.elements.weeklyTokens.value = weekly;
        const err = form.querySelector('#quota-error');
        if (err) err.textContent = '';
    },
    'auth-switch-standalone': () => openAuthDialog('login', { forceForm: true }),
    'auth-tab': id => openAuthDialog(id, { forceForm: true }),
    async 'auth-refresh'() {
        await refreshAuth();
        render();
        const status = authState?.pendingRegistration?.status;
        if (status === 'approved') notify(t('审批已通过，请点击「立即登录」！', 'Approved! You can sign in now.'));
        else if (status === 'rejected') notify(t('审批未通过，请查看原因。', 'Registration was declined.'));
        else notify(t('仍在等待管理员审批。', 'Still pending admin approval.'));
    },
    async 'auth-logout'() {
        if (authState?.mode !== 'account') return;
        await call('/auth/logout', { method: 'POST', body: {} });
        closeEditor();
        chat = [];
        await load();
        notify(authState?.mode === 'platform'
            ? t('已退出衣橱独立账号，已恢复为 Dragon Claw 平台账号。', 'Signed out of standalone account. Returned to your Dragon Claw account.')
            : t('已退出衣橱账号，已切回试用模式。', 'Signed out. Returned to trial mode.'));
    },
    close: closeEditor,
    'close-viewer': () => viewer.close(),
    download
};

document.addEventListener('click', async event => {
    const control = event.target.closest('[data-action]');
    if (!control || control.disabled) return;
    const { action, id, kind } = control.dataset;
    if (!ready && !['section', 'language', 'reload', 'auth-open', 'auth-switch-standalone', 'auth-tab', 'auth-refresh', 'auth-logout', 'close'].includes(action)) return;
    const editorAtClick = editor.open;
    const focusKey = ['language', 'favorite', 'toggle-rule', 'toggle-gap', 'look-mode'].includes(action);
    try {
        control.disabled = true;
        await actions[action]?.(id, kind);
        if (authState?.mode === 'trial' && ['classify', 'render-look', 'suggestion-render'].includes(action)) {
            await refreshAuth();
            if (!editor.open) render();
        }
    } catch (error) {
        if (editorAtClick && editor.open && $('#edit-error')) $('#edit-error').textContent = error.message;
        else notify(error.message);
        if (authState?.mode === 'trial' && error.status === 429) {
            await refreshAuth();
            if (!editor.open) render();
        }
    } finally {
        control.disabled = false;
        if (focusKey && !control.isConnected) {
            const equivalent = Array.from(document.querySelectorAll('[data-action]')).find(button =>
                button.dataset.action === action && button.dataset.id === id && button.dataset.kind === kind);
            equivalent?.focus({ preventScroll: true });
        } else if (control.isConnected && document.activeElement === document.body) {
            control.focus({ preventScroll: true });
        }
    }
});

document.addEventListener('input', event => {
    if (event.target.id === 'wardrobe-search') {
        search = event.target.value;
        wardrobeCards();
    }
    if (event.target.name === 'message' && event.target.closest('#chat-form')) compose = event.target.value;
});

document.addEventListener('change', async event => {
    const input = event.target;
    try {
        if (input.id === 'gallery-input' || input.id === 'camera-input') {
            const files = Array.from(input.files);
            input.value = '';
            imageQueue.push(...files);
            if (activeEdit) {
                notify(t(`已加入待确认队列，剩余 ${imageQueue.length} 张。`, `Added to the queue. ${imageQueue.length} left to review.`));
            } else {
                await reviewNext();
            }
        }
        if (input.id === 'studio-input' && input.files[0]) {
            const id = activeStudio;
            const file = input.files[0];
            input.value = '';
            await save({ kind: 'studio', id, name: t(...photoLabels[id]) }, await compressPhoto(file));
            notify(t('参考照片已保存。', 'Reference photo saved.'));
        }
        if (input.name === 'photo' && input.files[0] && activeEdit) {
            const draft = activeEdit;
            const photo = await compressPhoto(input.files[0]);
            if (draft !== activeEdit) return;
            draft.upload = photo;
            const preview = $('#edit-preview');
            preview.src = photo;
            preview.hidden = false;
            if (betaAutoOrient && draft.row?.kind === 'items') void classify({ auto: true });
        }
    } catch (error) {
        if (editor.open && $('#edit-error')) $('#edit-error').textContent = error.message;
        else notify(error.message);
    }
});

// 必填、长度和范围提示写在输入框下面，不用浏览器自带的气泡
let invalidForm = null;
document.addEventListener('invalid', event => {
    const input = event.target;
    const label = input.closest('.field');
    if (!label) return;
    event.preventDefault();
    const { validity: v } = input;
    const name = (label.querySelector('span')?.textContent || '').replace(/[（(].*$/, '').trim();
    label.querySelector('.field-error')?.remove();
    const hint = document.createElement('small');
    hint.className = 'field-error';
    hint.setAttribute('role', 'alert');
    hint.textContent = v.valueMissing ? t(`请填写${name}。`, `${name} is required.`)
        : v.tooShort ? t(`至少输入 ${input.minLength} 个字符。`, `Enter at least ${input.minLength} characters.`)
        : v.rangeUnderflow || v.rangeOverflow ? (input.min && input.max ? t(`请输入 ${input.min} 到 ${input.max} 之间的数字。`, `Enter a number from ${input.min} to ${input.max}.`)
            : v.rangeUnderflow ? t(`不能小于 ${input.min}。`, `Must be at least ${input.min}.`) : t(`不能大于 ${input.max}。`, `Must be at most ${input.max}.`))
        : t('内容格式不正确，请检查。', 'Please check this value.');
    label.append(hint);
    input.setAttribute('aria-invalid', 'true');
    if (invalidForm === input.form) return;
    invalidForm = input.form;
    input.focus();
    setTimeout(() => { invalidForm = null; });
}, true);
document.addEventListener('input', event => {
    if (!event.target.hasAttribute?.('aria-invalid')) return;
    event.target.removeAttribute('aria-invalid');
    event.target.closest('.field')?.querySelector('.field-error')?.remove();
});

document.addEventListener('submit', async event => {
    const form = event.target;
    if (!['edit-form', 'chat-form', 'profile-form', 'auth-login-form', 'auth-register-form', 'quota-config-form'].includes(form.id)) return;
    event.preventDefault();
    if (hasSaveWork || form.id === 'chat-form' && hasModelWork) return;
    const data = new FormData(form);
    const values = Object.fromEntries(data);
    const submit = form.querySelector('[type="submit"]');
    const authErrEl = form.querySelector('#auth-error');
    if (authErrEl) authErrEl.textContent = '';
    const quotaErrEl = form.querySelector('#quota-error');
    if (quotaErrEl) quotaErrEl.textContent = '';
    submit.disabled = true;
    try {
        if (form.id === 'quota-config-form') {
            const fiveHourTokens = Number(values.fiveHourTokens);
            const weeklyTokens = Number(values.weeklyTokens);
            await call('/quota-config', { method: 'PUT', body: { fiveHourTokens, weeklyTokens } });
            await refreshAuth();
            openAuthDialog();
            notify(t('统一额度已更新，对所有用户立即生效。', 'Unified user quota updated.'));
            return;
        }
        if (form.id === 'auth-login-form') {
            const res = await call('/auth/login', { method: 'POST', body: { username: values.username, password: values.password } });
            closeEditor();
            chat = [];
            await load();
            notify(t(`欢迎回来，${res.user?.displayName || res.user?.username || ''}！已解锁无限制使用。`, `Welcome back, ${res.user?.displayName || res.user?.username || ''}! Unlimited access enabled.`));
            return;
        }
        if (form.id === 'auth-register-form') {
            if (values.password !== values.confirmPassword) throw new Error(t('两次输入的密码不一致。', 'Passwords do not match.'));
            const res = await call('/auth/register', {
                method: 'POST',
                body: { username: values.username, password: values.password, displayName: values.displayName, note: values.note }
            });
            await refreshAuth();
            authTab = 'login';
            closeEditor();
            render();
            notify(res.message || t('注册申请已提交，请等待管理员审批。', 'Registration submitted. Waiting for admin approval.'));
            return;
        }
        if (form.id === 'edit-form') {
            hasSaveWork = true;
            const draft = activeEdit;
            delete values.photo;
            const wantsTryOn = values.autoTryOn === 'on';
            delete values.autoTryOn;
            const row = { ...draft.row, ...values };
            let tryOn = false;
            if (row.kind === 'looks') {
                row.itemIds = data.getAll('itemIds').slice(0, 12);
                try { localStorage.setItem('wardrobe_auto_tryon', wantsTryOn ? 'on' : 'off'); } catch { /* Keep this choice for now only. */ }
                const pieces = ids => [...(ids || [])].sort().join();
                tryOn = wantsTryOn && row.itemIds.length > 0 && (!draft.row.hasRender || pieces(draft.row.itemIds) !== pieces(row.itemIds));
            }
            await save(row, draft.upload);
            notify(tryOn ? t('已保存，正在生成上身图。', 'Saved. Generating the try-on.') : t('已保存。', 'Saved.'));
            if (tryOn) void autoTryOn(row);
            if (activeEdit === draft) {
                if (imageQueue.length) {
                    await reviewNext();
                    if (activeEdit === draft) closeEditor();
                } else closeEditor();
            }
        }
        if (form.id === 'profile-form') {
            hasSaveWork = true;
            await save({ kind: 'studio', id: 'profile', name: t('模特资料', 'Model profile'), notes: `${values.height}/${values.weight}` });
            notify(t('模特资料已保存。', 'Model profile saved.'));
        }
        if (form.id === 'chat-form' && values.message.trim()) {
            const message = values.message.trim();
            const previous = chat.slice(-2).map(turn => turn.text).join('\n').slice(0, 1400);
            compose = '';
            chat.push({ role: 'user', text: message });
            hasModelWork = true;
            startAssistant();
            try {
                const look = await call('/advice', { method: 'POST', body: { message, previous, lang: t('zh', 'en') } });
                chat.push({ role: 'assistant', text: [look.name, look.notes, look.gaps].filter(Boolean).join('\n'), look: { ...look, kind: 'looks', id: newId() } });
                if (authState?.mode === 'trial') await refreshAuth();
            } catch (error) {
                chat.push({ role: 'assistant', text: error.message });
                if (authState?.mode === 'trial') await refreshAuth();
            } finally {
                hasModelWork = false;
                if (editor.open && $('#chat-form')) startAssistant();
            }
        }
    } catch (error) {
        if (form.isConnected && form.querySelector('#quota-error')) form.querySelector('#quota-error').textContent = error.message;
        else if (form.isConnected && form.querySelector('#auth-error')) form.querySelector('#auth-error').textContent = error.message;
        else if (form.isConnected && form.querySelector('#edit-error')) form.querySelector('#edit-error').textContent = error.message;
        else notify(error.message);
        if (authState?.mode === 'trial' && error.status === 429) {
            await refreshAuth();
            if (!editor.open) render();
        }
    } finally {
        hasSaveWork = false;
        submit.disabled = false;
    }
});

editor.addEventListener('close', () => {
    if (!editor.open) {
        activeEdit = null;
        imageQueue = [];
    }
});
cameraStudio?.addEventListener('close', () => {
    stopCameraStream();
    resetCameraShots();
});
window.addEventListener('pagehide', () => stopCameraStream());
main.addEventListener('touchstart', event => {
    const look = event.target.closest('[data-look]');
    if (look) swipeStart = { id: look.dataset.look, x: event.changedTouches[0].clientX, y: event.changedTouches[0].clientY };
}, { passive: true });
main.addEventListener('touchend', event => {
    if (!swipeStart) return;
    const start = swipeStart;
    swipeStart = null;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    if (Math.abs(dx) > 38 && Math.abs(dx) > Math.abs(touch.clientY - start.y) * 1.4) switchLook(start.id, dx < 0 ? 'rendered' : 'photo');
}, { passive: true });
main.addEventListener('touchcancel', () => { swipeStart = null; }, { passive: true });

function setLanguage(lang) {
    const next = /^en/i.test(lang || '');
    if (next === english) return;
    english = next;
    document.documentElement.lang = t('zh-CN', 'en');
    document.title = t('衣橱手记', 'Wardrobe Journal');
    render();
}

window.addEventListener('message', event => {
    if (event.origin === location.origin && event.source === window.parent && event.data?.type === 'tools-platform-language') setLanguage(event.data.lang);
});
window.addEventListener('storage', event => {
    if (['tools_lang', 'tools_language'].includes(event.key)) setLanguage(event.newValue);
});

document.documentElement.lang = t('zh-CN', 'en');
document.title = t('衣橱手记', 'Wardrobe Journal');
render();
document.documentElement.dataset.dkReady = 'true';
if (window.parent !== window) window.parent.postMessage({ type: 'datacom-first-screen-ready' }, location.origin);
load();
