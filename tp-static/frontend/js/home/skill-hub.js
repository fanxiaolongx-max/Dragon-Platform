// 新版首页「技能·插件·工具」中心：侧栏入口点开后占据主区，顶部切换技能 / 插件与脚本 / 工具，
// 下方分类标签 + 排序 + 卡片网格，分类直接在右侧主区里切换（不再挤在左侧侧栏）。
// 数据复用已有模块：技能 window.HomeSkills（skills-tools.js）、插件与脚本 window.HomeCapabilities（capabilities.js）、
// 工具 window.HomeWorkspace.getTools()（workspace.js）。管理操作（改名、删除、下载）仍在「工具」视图的卡片上。
(function () {
    'use strict';

    const TEXT = {
        'zh-CN': {
            skills: '技能', plugins: '插件与脚本', tools: '工具', search: '搜索{tab}', clearSearch: '清除搜索', all: '全部',
            sortMixed: '综合', sortNewest: '最新', sortName: '名称',
            featuredSkills: '精选技能', featuredTools: '最近使用', featuredPlugins: '常用插件', shuffle: '换一批',
            builtin: '内置', nonBuiltin: '非内置', custom: '自定义', imported: '导入', external: '外部', workspace: '需工作目录', customized: '已自定义', disabled: '已停用', enable: '启用',
            cardLegend: '外框标识', sharedFrame: '卡片外框', iconRing: '图标内圈', sharedWithAll: '全员开放', unsharedOnly: '未全员开放', shared: '全员共享',
            skillSource: '技能来源', createdInChat: '对话创建', externalCommand: '外部命令',
            pluginSource: '插件与脚本标识', toolSource: '工具来源', floatingScripts: '浮窗脚本',
            use: '使用', open: '打开', improve: '完善技能', history: '版本历史',
            market: '查找工具（工具市场）', importTool: '上传工具', compare: '内置工具比对', manage: '管理',
            addSkill: '添加技能', addTool: '添加工具', addPlugin: '前往插件', findSkill: '查找技能', uploadSkill: '上传技能', createSkill: '创建技能',
            installed: '已安装({n})', favorites: '已收藏({n})', moreOptions: '更多操作',
            empty: '没有匹配「{q}」的结果', emptyCat: '这个分类下暂时没有内容', emptySkills: '暂无可用技能（超管分配或个人创建后在此显示）', loading: '正在加载…', count: '{n} 项',
            defaultSkillDesc: '在对话里 @ 使用这个技能', where: '位于 {where}', close: '返回'
        },
        'en-US': {
            skills: 'Skills', plugins: 'Plugins & scripts', tools: 'Tools', search: 'Search {tab}', clearSearch: 'Clear search', all: 'All',
            sortMixed: 'Default', sortNewest: 'Newest', sortName: 'Name',
            featuredSkills: 'Featured skills', featuredTools: 'Recently used', featuredPlugins: 'Popular plugins', shuffle: 'Shuffle',
            builtin: 'Built-in', nonBuiltin: 'Non-builtin', custom: 'Custom', imported: 'Imported', external: 'External', workspace: 'Needs a folder', customized: 'Customized', disabled: 'Turned off', enable: 'Turn on',
            cardLegend: 'Border style', sharedFrame: 'Card border', iconRing: 'Icon ring', sharedWithAll: 'Shared with all', unsharedOnly: 'Not shared', shared: 'Shared',
            skillSource: 'Skill source', createdInChat: 'Created in chat', externalCommand: 'External command',
            pluginSource: 'Plugin & script indicators', toolSource: 'Tool source', floatingScripts: 'Floating scripts',
            use: 'Use', open: 'Open', improve: 'Improve Skill', history: 'History',
            market: 'Find tools (market)', importTool: 'Upload tool', compare: 'Compare built-ins', manage: 'Manage',
            addSkill: 'Add Skill', addTool: 'Add tool', addPlugin: 'Go to plugins', findSkill: 'Find Skills', uploadSkill: 'Upload Skill', createSkill: 'Create Skill',
            installed: 'Installed ({n})', favorites: 'Favorites ({n})', moreOptions: 'More options',
            empty: 'Nothing matches “{q}”', emptyCat: 'Nothing in this category yet', emptySkills: 'No skills available yet', loading: 'Loading…', count: '{n}',
            defaultSkillDesc: 'Use this Skill with @ in chat', where: 'In {where}', close: 'Back'
        }
    };
    const TABS = ['skills', 'plugins', 'tools'];
    const SOURCES = {
        skills: { title: 'skillSource', labels: { builtin: 'builtin', nonBuiltin: 'nonBuiltin', shared: 'sharedWithAll', unshared: 'unsharedOnly', chat: 'createdInChat', import: 'imported', external: 'externalCommand' } },
        plugins: { title: 'pluginSource', labels: { builtin: 'builtin', nonBuiltin: 'nonBuiltin', shared: 'sharedWithAll', unshared: 'unsharedOnly', custom: 'custom', float: 'floatingScripts' } },
        tools: { title: 'toolSource', labels: { builtin: 'builtin', nonBuiltin: 'nonBuiltin', shared: 'shared', unshared: 'unsharedOnly', custom: 'custom' } }
    };
    const STORE_KEY = 'tools_v2_hub';
    const state = { open: false, tab: 'skills', cat: 'all', sort: 'mixed', query: '', seed: 0, mine: false, filterSource: 'all' };
    let root;

    const lang = () => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? 'en-US' : 'zh-CN');
    function t(key, params = {}) {
        const template = TEXT[lang()][key] ?? TEXT['zh-CN'][key] ?? key;
        return Object.keys(params).reduce((text, name) => text.replaceAll(`{${name}}`, params[name]), template);
    }
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const isAdmin = () => { try { return localStorage.getItem('tools_role') === 'admin'; } catch { return false; } };
    const isSuperAdmin = () => {
        try {
            if (typeof window.isNavSuperAdmin === 'function' && window.isNavSuperAdmin() === true) return true;
            const isSuper = localStorage.getItem('tools_super') === '1' || localStorage.getItem('tools_role') === 'admin';
            const isTenantDefault = (localStorage.getItem('tools_tenant_id') || 'default') === 'default';
            return Boolean(isSuper && isTenantDefault);
        } catch { return false; }
    };
    const ico = name => `<span class="v2-ico" data-icon="${name}"></span>`;

    try {
        const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
        if (TABS.includes(saved.tab)) state.tab = saved.tab;
        if (['mixed', 'newest', 'name'].includes(saved.sort)) state.sort = saved.sort;
    } catch { /* 无痕模式 */ }
    const remember = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify({ tab: state.tab, sort: state.sort })); } catch { /* 无痕模式 */ } };

    // ── 三类条目统一成 { key, title, desc, icon, color, cat, catLabel, badges, updatedAt, href, kind } ──
    function skillEntries(source = window.HomeSkills?.items?.() || []) {
        const en = lang() === 'en-US';
        const superAdmin = isSuperAdmin();
        return source.map(item => {
            const isBuiltIn = item.builtIn === true;
            const source = isBuiltIn ? 'builtin' : (window.SkillSource?.kind(item) === 'builtin' ? 'chat' : (window.SkillSource?.kind(item) || 'chat'));
            const cat = isBuiltIn ? 'builtin' : ({ import: 'imported', external: 'external' }[source] || 'custom');
            const isShared = item.sharedAccess === true;
            const extraCats = [item.workspace ? 'workspace' : null, superAdmin ? (isShared ? 'sharedWithAll' : 'unsharedOnly') : null].filter(Boolean);
            const badges = [`@${item.id}`];
            if (superAdmin) {
                badges.push(isShared ? t('sharedWithAll') : t('unsharedOnly'));
            }
            if (item.customized) badges.push(t('customized'));
            if (item.workspace) badges.push(t('workspace'));
            return {
                key: `skill:${item.id}`, kind: 'skill', off: item.hidden === true, shared: item.shared, personal: item.personal, id: item.id, src: item, source,
                sharedAccess: isShared, builtIn: isBuiltIn,
                title: (en ? item.nameEn : '') || item.name || item.id,
                desc: (en ? item.descriptionEn : '') || item.description || t('defaultSkillDesc'),
                icon: item.icon || '✨', color: isBuiltIn ? '#10a37f' : '#f472b6',
                cat, catLabel: t(cat), mine: !isBuiltIn, extraCats,
                badges,
                updatedAt: item.updatedAt || '', href: `/?skill=${encodeURIComponent(item.id)}`
            };
        });
    }
    function pluginEntries() {
        const en = lang() === 'en-US';
        const superAdmin = isSuperAdmin();
        return (window.HomeCapabilities?.groups?.() || []).flatMap(group => group.items.map((item, index) => {
            const isShared = item.sharedAccess === true;
            const extraCats = [superAdmin ? (isShared ? 'sharedWithAll' : 'unsharedOnly') : null].filter(Boolean);
            const badges = [t('where', { where: (en ? group.whereEn : '') || group.where })].filter(Boolean);
            if (superAdmin) {
                badges.push(isShared ? t('sharedWithAll') : t('unsharedOnly'));
            }
            const baseHref = item.href || group.href || '';
            const href = baseHref ? `${baseHref}${baseHref.includes('?') ? '&' : '?'}capability=${encodeURIComponent(item.id)}` : '';
            const isBuiltIn = item.builtIn === true;
            return {
                key: `cap:${group.kind}:${item.id || index}`, kind: 'plugin', capabilityId: item.id, capabilityBadge: item.badge, capabilityKind: item.kind,
                promoteId: item.promoteId || item.id, builtInLocked: item.builtInLocked === true,
                sharedAccess: isShared, builtIn: isBuiltIn,
                source: isBuiltIn ? 'builtin' : (group.kind === 'float' ? 'float' : 'custom'),
                title: (en ? item.nameEn : '') || item.name, desc: (en ? item.descriptionEn : '') || item.description || '',
                icon: item.icon || group.icon || '🧩', color: isBuiltIn ? '#10a37f' : (group.color || '#38bdf8'),
                cat: group.kind, catLabel: (en ? group.labelEn : '') || group.label, extraCats,
                badges,
                updatedAt: item.updatedAt || '', href
            };
        }));
    }
    function parseTime(iso) {
        if (!iso) return 0;
        const time = Date.parse(iso);
        return Number.isFinite(time) ? time : 0;
    }

    function toolEntries() {
        const superAdmin = isSuperAdmin();
        const favorites = new Set((() => { try { return window.NavFavorites?.get?.() || []; } catch { return []; } })());
        const customTools = Array.isArray(window.__homeCustomTools) ? window.__homeCustomTools : [];
        return (window.HomeWorkspace?.getTools?.() || [])
            .filter(tool => tool && tool.href && tool.title && !String(tool.id).startsWith('skill:'))
            .map(tool => {
                let updatedAt = tool.updatedAt || '';
                let updatedText = tool.updatedText || '';
                const slug = String(tool.id || '').startsWith('custom:')
                    ? String(tool.id).slice(7)
                    : (String(tool.id).match(/^(?:\/)?(?:tools|custom-tools)\/([^/?#]+)/)?.[1]
                       || String(tool.href || '').match(/^(?:\/)?(?:tools|custom-tools)\/([^/?#]+)/)?.[1]
                       || null);
                let sharedAccess = tool.sharedAccess === true;
                let shared = tool.shared === true;
                let builtIn = tool.builtIn === true;
                let matchedCustom = false;
                if (customTools.length) {
                    const match = (slug ? customTools.find(t => t.slug === slug) : null)
                        || customTools.find(t => tool.href && t.href === tool.href);
                    if (match) {
                        matchedCustom = true;
                        builtIn = match.builtIn === true;
                        if (match.sharedAccess !== undefined) {
                            sharedAccess = match.sharedAccess === true;
                        }
                        if (match.shared !== undefined) {
                            shared = match.shared === true;
                        }
                        updatedAt = match.updatedAt || match.createdAt || '';
                        if (updatedAt && !updatedText && typeof window.HomeWorkspace?.formatRelative === 'function') {
                            updatedText = window.HomeWorkspace.formatRelative(updatedAt);
                        }
                    }
                }
                let pageId = '';
                let builtInLocked = false;
                if (!slug && !matchedCustom) {
                    if (typeof window.getPlatformPageAccess === 'function') {
                        pageId = window.normalizePlatformPageId?.(tool.id || tool.href) || '';
                        const pageAccess = pageId ? window.getPlatformPageAccess(pageId) : null;
                        if (pageAccess) {
                            builtIn = true;
                            sharedAccess = pageAccess.sharedAccess === true;
                            builtInLocked = pageAccess.locked === true;
                        }
                    } else if (builtIn) {
                        const rawId = String(tool.id || tool.href || '').replace(/^\/+|\/+$/g, '');
                        builtInLocked = ['storage', 'db-explorer', 'netcare-explorer'].includes(rawId);
                        sharedAccess = !builtInLocked;
                    }
                }
                const isShared = Boolean(shared || sharedAccess);
                const source = builtIn ? 'builtin' : (isShared ? 'shared' : 'custom');
                // 「工具」标签底部的「工具来源」已有「全员开放」筛选，顶部分类栏仅超管保留「未全员开放」避免重复
                const extraCats = [superAdmin && !isShared ? 'unsharedOnly' : null].filter(Boolean);
                const badges = [tool.group];
                if (superAdmin) {
                    badges.push(isShared ? t('sharedWithAll') : t('unsharedOnly'));
                }
                if (updatedText) badges.push(updatedText);
                return {
                    key: `tool:${tool.id}`, kind: 'tool', id: tool.id, slug, pageId, builtInLocked, title: tool.title, desc: tool.description || '',
                    icon: tool.icon || '🧩', color: builtIn ? '#10a37f' : (tool.color || '#64748b'), cat: tool.group, catLabel: tool.group,
                    badges, mine: favorites.has(tool.id), updatedAt, href: tool.href,
                    sharedAccess: isShared, shared: Boolean(shared || (!pageId && sharedAccess)), builtIn, source, extraCats
                };
            })
            .filter(entry => entry && (superAdmin || !entry.pageId || entry.sharedAccess));
    }
    // 停用的技能单独成一类，不计入「全部」
    const disabledSkills = () => (state.tab === 'skills' ? skillEntries(window.HomeSkills?.disabled?.() || []) : []);
    const entries = () => (state.tab === 'skills' ? skillEntries() : state.tab === 'plugins' ? pluginEntries() : toolEntries());

    function categories(list) {
        const seen = new Map();
        list.forEach(item => [[item.cat, item.catLabel], ...(item.extraCats || []).map(cat => [cat, t(cat)])].forEach(([id, label]) => {
            if (!id) return;
            const prev = seen.get(id) || { id, label, n: 0 };
            prev.n += 1;
            seen.set(id, prev);
        }));
        return [{ id: 'all', label: t('all'), n: list.length }, ...seen.values()];
    }

    function matches(item, query) {
        if (!query) return true;
        const text = `${item.title} ${item.desc} ${item.catLabel} ${item.badges.join(' ')}`.toLowerCase();
        return text.includes(query) || Boolean(window.ToolsPinyinSearch?.pinyinMatches?.(item.title, query));
    }
    function ensurePinyin() {
        if (window.ToolsPinyinSearch || document.querySelector('script[src="./tp-static/frontend/js/shared/pinyin-search.js"]')) return;
        const script = document.createElement('script');
        script.src = './tp-static/frontend/js/shared/pinyin-search.js';
        script.onload = () => { if (state.query) renderList(); };
        document.head.appendChild(script);
    }

    function recentTools(list) {
        const ids = typeof getRecentNavToolIds === 'function' ? getRecentNavToolIds() : [];
        const nav = typeof getAllNavItems === 'function' ? getAllNavItems() : [];
        const hrefs = ids.map(id => nav.find(item => item.id === id)?.href || id);
        return hrefs.map(href => list.find(item => item.href === href || item.id === href)).filter(Boolean);
    }
    // 精选：工具优先最近使用；技能与插件按「换一批」轮换
    function featured(list) {
        if (state.tab === 'tools') {
            const recent = recentTools(list);
            return (recent.length ? recent : list).slice(0, 3);
        }
        if (list.length <= 3) return list;
        const start = (state.seed * 3) % list.length;
        return [...list.slice(start), ...list.slice(0, start)].slice(0, 3);
    }

    function iconHtml(icon) {
        const value = String(icon || '').trim();
        if (/^(https?:|\/|data:image)/.test(value)) return `<img src="${esc(value)}" alt="" loading="lazy">`;
        return esc(value.length <= 4 ? value : '') || '🧩';
    }
    function renderFilters() {
        if (!root) return;
        const superAdmin = isSuperAdmin();
        if (!superAdmin && (state.filterSource === 'shared' || state.filterSource === 'unshared')) {
            state.filterSource = 'all';
        }
        const sourceMeta = SOURCES[state.tab] || SOURCES.tools;
        const sourceLabel = root.querySelector('[data-hub-filter-label="source"]');
        if (sourceLabel) sourceLabel.textContent = t(sourceMeta.title);
        const sourceSort = root.querySelector('[data-hub-filter-sort="source"]');
        if (sourceSort) {
            const allBtn = `<button type="button" data-hub-filter-source="all" aria-pressed="${state.filterSource === 'all'}">${esc(t('all'))}</button>`;
            const items = Object.entries(sourceMeta.labels).flatMap(([source, labelKey]) => {
                if ((source === 'shared' || source === 'unshared') && !superAdmin) return [];
                const pressed = state.filterSource === source;
                const swatchClass = source === 'builtin' ? ' is-built-in' : (source === 'nonBuiltin' ? ' is-non-builtin' : (source === 'shared' ? ' is-shared-access' : (source === 'unshared' ? ' is-unshared-access' : (source === 'custom' ? ' is-custom' : ''))));
                const badge = `<i class="v2-hub-legend-swatch${swatchClass}" data-src="${esc(source)}" aria-hidden="true"></i>`;
                const labelText = source === 'shared' ? t('sharedWithAll') : (source === 'unshared' ? t('unsharedOnly') : t(labelKey));
                const extraAttr = source === 'shared' ? ' data-hub-shared-filter' : (source === 'unshared' ? ' data-hub-unshared-filter' : '');
                return [`<button type="button" data-hub-filter-source="${esc(source)}"${extraAttr} aria-pressed="${pressed}">${badge}<span>${esc(labelText)}</span></button>`];
            }).join('');
            sourceSort.innerHTML = allBtn + items;
        }
    }

    function card(item) {
        if (item.off) return `<div class="v2-hub-card is-off" data-src="${esc(item.source)}" data-hub-key="${esc(item.key)}" style="--hub-c:${esc(item.color)}" title="${esc(item.title)}">
            <span class="v2-hub-icon">${iconHtml(item.icon)}</span>
            <span class="v2-hub-body">
                <span class="v2-hub-card-title"><strong>${esc(item.title)}</strong><button type="button" class="v2-hub-link" data-hub-enable="${esc(item.id)}">${esc(t('enable'))}</button></span>
                <small>${esc(item.desc)}</small>
                <span class="v2-hub-meta"><span>${esc(t('disabled'))}</span><span>@${esc(item.id)}</span></span>
            </span>
        </div>`;
        const action = item.kind === 'skill' ? `<span class="v2-hub-use">@ ${esc(t('use'))}</span>` : `<span class="v2-hub-use">${ico('arrowUpRight')}</span>`;
        const skillButtons = item.kind === 'skill' ? `
            <button type="button" class="v2-hub-quick-btn" data-hub-act="improve" ${window.HomeToolMenu?.canManage?.() ? '' : 'hidden'} title="${esc(t('improve'))}">${ico('sparkles')}</button>
            <button type="button" class="v2-hub-quick-btn" data-hub-act="history" title="${esc(t('history'))}" ${item.shared && !item.personal ? 'hidden' : ''}>${ico('refresh')}</button>` : '';
        const moreBtn = `<button type="button" class="v2-hub-more-btn" data-hub-act="more" title="${esc(t('moreOptions'))}" aria-label="${esc(t('moreOptions'))}" aria-haspopup="menu">${ico('more')}</button>`;
        const extra = `<span class="v2-hub-more" data-tool-card-actions>${skillButtons}${moreBtn}</span>`;
        const isShared = Boolean(item.sharedAccess);
        const sharedClass = (isSuperAdmin() && isShared) ? ' is-shared-access' : '';
        const builtInClass = item.builtIn ? ' is-built-in' : '';
        const title = window.SkillSource?.label(item.title, item.src, { source: item.source, meaning: t(SOURCES[state.tab].labels[item.source]) }) || esc(item.title);
        const metaBadges = item.badges.slice(0, 4).map(b => {
            if (b === t('sharedWithAll')) return `<span class="v2-badge-shared">${esc(b)}</span>`;
            if (b === t('unsharedOnly')) return `<span class="v2-badge-unshared">${esc(b)}</span>`;
            return `<span>${esc(b)}</span>`;
        }).join('');
        return `<a class="v2-hub-card${sharedClass}${builtInClass}" data-src="${esc(item.source)}" href="${esc(item.href)}" data-hub-key="${esc(item.key)}" style="--hub-c:${esc(item.color)}" title="${esc(item.title)}">
            <span class="v2-hub-icon">${iconHtml(item.icon)}</span>
            <span class="v2-hub-body">
                <span class="v2-hub-card-title"><strong>${title}</strong>${action}</span>
                <small>${esc(item.desc)}</small>
                <span class="v2-hub-meta">${metaBadges}</span>
            </span>
            ${extra}
        </a>`;
    }

    function render() {
        if (!root) return;
        const admin = isAdmin();
        const mineCount = entries().filter(item => item.mine).length;
        const mineBtn = state.tab === 'plugins' ? '' : `<button type="button" class="v2-hub-btn${state.mine ? ' is-on' : ''}" data-hub-do="mine" aria-pressed="${state.mine}">${ico(state.tab === 'skills' ? 'check' : 'sparkles')}<span>${esc(t(state.tab === 'skills' ? 'installed' : 'favorites', { n: mineCount }))}</span></button>`;
        const addLabel = t(state.tab === 'skills' ? 'addSkill' : state.tab === 'plugins' ? 'addPlugin' : 'addTool');
        const actions = `${mineBtn}<div class="v2-hub-add"><button type="button" class="v2-hub-btn is-primary" data-hub-do="addMenu" aria-haspopup="menu" aria-expanded="false"><span class="v2-hub-plus">+</span><span>${esc(addLabel)}</span></button><div class="v2-hub-menu" role="menu" hidden>${addMenu()}</div></div>`;
        root.innerHTML = `
            <header class="v2-hub-top">
                <nav class="v2-hub-tabs" role="tablist">${TABS.map(id => `<button type="button" role="tab" data-hub-tab="${id}" aria-selected="${state.tab === id}">${ico(id === 'skills' ? 'sparkles' : id === 'plugins' ? 'plug' : 'grid')}<span>${esc(t(id))}</span></button>`).join('')}</nav>
                <div class="v2-hub-actions">
                    <label class="v2-hub-search">${ico('search')}<input type="search" name="hub-search" role="searchbox" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other" aria-label="${esc(t('search', { tab: t(state.tab) }))}" placeholder="${esc(t('search', { tab: t(state.tab) }))}" value="${esc(state.query)}"><button type="button" class="v2-hub-search-clear" data-hub-do="clearSearch" aria-label="${esc(t('clearSearch'))}" title="${esc(t('clearSearch'))}"${state.query ? '' : ' hidden'}>×</button></label>
                    ${actions}
                </div>
            </header>
            <section class="v2-hub-featured"></section>
            <div class="v2-hub-bar">
                <div class="v2-hub-chips" role="tablist"></div>
            </div>
            <div class="v2-hub-controls">
                <div class="v2-hub-filters">
                    <div class="v2-hub-filter-group" data-hub-filter-group="source">
                        <span class="v2-hub-filter-label" data-hub-filter-label="source"></span>
                        <div class="v2-hub-sort" role="group" data-hub-filter-sort="source"></div>
                    </div>
                </div>
                <div class="v2-hub-sort" role="group">
                    ${['mixed', 'newest', 'name'].map(id => `<button type="button" data-hub-sort="${id}" aria-pressed="${state.sort === id}">${esc(t(id === 'mixed' ? 'sortMixed' : id === 'newest' ? 'sortNewest' : 'sortName'))}</button>`).join('')}
                </div>
            </div>
            <div class="v2-hub-grid"></div>`;
        window.HomeShell?.fillIcons?.(root);
        renderFilters();
        renderList();
    }

    // 「添加」下拉：技能 = 查找 / 上传 SKILL 包 / 用 @create-skill 创建；工具 = 工具市场 / 上传 / 比对；插件 = 各插件仓库入口
    function addMenu() {
        const row = (icon, label, attr) => `<button type="button" role="menuitem" ${attr}>${ico(icon)}<span>${esc(label)}</span></button>`;
        if (state.tab === 'skills') return [
            row('search', t('findSkill'), 'data-hub-do="find"'),
            row('upload', t('uploadSkill'), 'data-v2-do="importSkill"'),
            row('sparkles', t('createSkill'), 'data-hub-do="createSkill"')
        ].join('');
        if (state.tab === 'tools') return [
            row('store', t('market'), 'data-v2-do="market"'),
            row('upload', t('importTool'), 'data-v2-do="importTool"'),
            window.isNavSuperAdmin?.() ? row('compare', t('compare'), 'data-v2-do="compare"') : ''
        ].join('');
        const en = lang() === 'en-US';
        return (window.HomeCapabilities?.groups?.() || []).map(group => `<a role="menuitem" href="${esc(group.href)}"><span class="v2-hub-menu-emoji">${esc(group.icon)}</span><span>${esc((en ? group.labelEn : '') || group.label)}</span></a>`).join('');
    }
    function toggleMenu(force) {
        const menu = root?.querySelector('.v2-hub-menu');
        if (!menu) return;
        const show = force ?? menu.hidden;
        menu.hidden = !show;
        if (show) {
            // 窄屏工具栏会折行；菜单仍贴近按钮，并保持在当前主区内。
            menu.style.transform = '';
            const rect = menu.getBoundingClientRect(), host = root.closest('.home-main')?.getBoundingClientRect();
            const left = Math.max(12, (host?.left || 0) + 12), right = Math.min(innerWidth - 12, (host?.right || innerWidth) - 12);
            const shift = rect.left < left ? left - rect.left : rect.right > right ? right - rect.right : 0;
            if (shift) menu.style.transform = `translateX(${shift}px)`;
        }
        root.querySelector('[data-hub-do="addMenu"]')?.setAttribute('aria-expanded', String(show));
    }

    function renderList() {
        if (!root?.querySelector('.v2-hub-grid')) return;
        const all = entries();
        const query = state.query.trim().toLowerCase();
        const scoped = all.filter(item => (!state.mine || item.mine) && matches(item, query));
        const counts = new Map(categories(scoped).map(cat => [cat.id, cat.n]));
        const off = disabledSkills().filter(item => matches(item, query));
        const cats = categories(all);
        if (disabledSkills().length) { cats.push({ id: 'disabled', label: t('disabled'), n: off.length }); counts.set('disabled', off.length); }
        if (!cats.some(c => c.id === state.cat)) state.cat = 'all';
        root.querySelector('.v2-hub-chips').innerHTML = cats.map(c => `<button type="button" data-hub-cat="${esc(c.id)}" aria-selected="${state.cat === c.id}">${esc(c.label)}<em>${counts.get(c.id) || 0}</em></button>`).join('');

        const feat = root.querySelector('.v2-hub-featured');
        // Featured entries are shortcuts for this tab, independent of the results below.
        // Keep their space stable while filtering so the category bar never jumps.
        const showFeatured = all.length > 3;
        feat.hidden = !showFeatured;
        if (showFeatured) {
            const title = t(state.tab === 'skills' ? 'featuredSkills' : state.tab === 'plugins' ? 'featuredPlugins' : 'featuredTools');
            feat.innerHTML = `<div class="v2-hub-head"><h2>${esc(title)}</h2>${state.tab === 'tools' ? '' : `<button type="button" class="v2-hub-link" data-hub-do="shuffle">${ico('refresh')}<span>${esc(t('shuffle'))}</span></button>`}</div>
                <div class="v2-hub-cards is-featured">${featured(all).map(card).join('')}</div>`;
        }

        let list = state.cat === 'disabled' ? off : scoped.filter(item => {
            if (state.cat !== 'all' && item.cat !== state.cat && !(item.extraCats || []).includes(state.cat)) {
                return false;
            }
            if (state.filterSource !== 'all') {
                if (state.filterSource === 'builtin') {
                    if (!item.builtIn || item.source !== 'builtin') return false;
                } else if (state.filterSource === 'nonBuiltin') {
                    if (item.builtIn || item.source === 'builtin') return false;
                } else if (state.filterSource === 'shared') {
                    if (item.source !== 'shared' && !item.sharedAccess && !item.shared) return false;
                } else if (state.filterSource === 'unshared') {
                    if (item.sharedAccess || item.shared) return false;
                } else if (state.filterSource === 'custom') {
                    if (item.builtIn || item.source === 'builtin' || item.source !== 'custom') return false;
                } else if (state.filterSource === 'chat') {
                    if (item.builtIn || (item.source !== 'chat' && item.source !== 'custom')) return false;
                } else if (item.builtIn || item.source !== state.filterSource) {
                    return false;
                }
            }
            return true;
        });
        if (state.sort === 'name') {
            list = list.slice().sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), lang(), { numeric: true, sensitivity: 'base' }));
        } else if (state.sort === 'newest') {
            list = list.slice().sort((a, b) => {
                const tb = parseTime(b.updatedAt);
                const ta = parseTime(a.updatedAt);
                if (tb !== ta) return tb - ta;
                return String(a.title || '').localeCompare(String(b.title || ''), lang(), { numeric: true, sensitivity: 'base' });
            });
        }
        const isTabLoading = () => {
            if (state.tab === 'skills') {
                return Boolean(window.HomeSkills && typeof window.HomeSkills.ready === 'function' && !window.HomeSkills.ready());
            }
            if (state.tab === 'plugins') {
                return Boolean(window.HomeCapabilities && typeof window.HomeCapabilities.ready === 'function' && !window.HomeCapabilities.ready());
            }
            return false;
        };
        const loading = isTabLoading();
        const emptyText = loading
            ? t('loading')
            : query
            ? t('empty', { q: state.query.trim() })
            : (!all.length && state.tab === 'skills')
            ? t('emptySkills')
            : t('emptyCat');
        root.querySelector('.v2-hub-grid').innerHTML = list.length
            ? `<div class="v2-hub-cards">${list.map(card).join('')}</div>`
            : `<div class="v2-hub-empty">${esc(emptyText)}</div>`;
        window.HomeShell?.fillIcons?.(root);
        window.SkillSource?.fit?.(root);
    }

    function open(tab) {
        if (!root) { window.addEventListener('home:skill-hub-ready', () => open(tab), { once: true }); return; }
        if (TABS.includes(tab)) { state.tab = tab; state.cat = 'all'; state.query = ''; state.mine = false; state.filterSource = 'all'; state.filterIndicator = 'all'; }
        state.open = true;
        root.hidden = false;
        document.body.classList.add('v2-hub-open');
        window.dispatchEvent(new CustomEvent('home:hub', { detail: { open: true } }));
        render();
        const input = root.querySelector('.v2-hub-search input');
        if (input) input.value = state.query;
        const clearBtn = root.querySelector('.v2-hub-search-clear');
        if (clearBtn) clearBtn.hidden = !state.query;
        document.querySelector('.home-main')?.scrollTo?.({ top: 0 });
        window.scrollTo({ top: 0 });
        remember();
        if (localStorage.getItem('tools_super') === '0') {
            Promise.allSettled([
                window.HomeSkills?.reload?.(),
                window.HomeCapabilities?.reload?.(),
                window.reloadHomeCustomTools?.()
            ]).then(() => {
                if (state.open) renderList();
            });
        }
    }
    function close() {
        if (!state.open) return;
        state.open = false;
        root.hidden = true;
        document.body.classList.remove('v2-hub-open');
        if (location.hash === '#tools' || location.hash === 'tools') {
            try { history.replaceState(history.state, '', location.pathname + location.search); } catch { /* noop */ }
            if (location.hash === '#tools' || location.hash === 'tools') location.hash = '';
        }
        window.dispatchEvent(new CustomEvent('home:hub', { detail: { open: false } }));
    }

    function onClick(event) {
        const tab = event.target.closest('[data-hub-tab]');
        if (!event.target.closest('.v2-hub-add') || event.target.closest('.v2-hub-menu [data-v2-do], .v2-hub-menu a')) toggleMenu(false);
        if (tab) {
            state.tab = tab.dataset.hubTab; state.cat = 'all'; state.query = ''; state.mine = false; state.filterSource = 'all';
            if (state.tab !== 'tools' && (location.hash === '#tools' || location.hash === 'tools')) {
                try { history.replaceState(history.state, '', location.pathname + location.search); } catch { /* noop */ }
            }
            remember(); render(); window.dispatchEvent(new CustomEvent('home:hub', { detail: { open: true } })); return;
        }
        const cat = event.target.closest('[data-hub-cat]');
        if (cat) { state.cat = cat.dataset.hubCat; renderList(); return; }
        const filterSourceBtn = event.target.closest('[data-hub-filter-source]');
        if (filterSourceBtn) {
            const val = filterSourceBtn.dataset.hubFilterSource;
            state.filterSource = state.filterSource === val && val !== 'all' ? 'all' : val;
            renderFilters();
            renderList();
            return;
        }
        const sort = event.target.closest('[data-hub-sort]');
        if (sort) {
            state.sort = sort.dataset.hubSort;
            remember();
            root.querySelectorAll('[data-hub-sort]').forEach(btn => {
                btn.setAttribute('aria-pressed', String(btn.dataset.hubSort === state.sort));
            });
            renderList();
            return;
        }
        const doBtn = event.target.closest('[data-hub-do]');
        if (doBtn) {
            const what = doBtn.dataset.hubDo;
            if (what === 'shuffle') { state.seed += 1; renderList(); }
            else if (what === 'addMenu') toggleMenu();
            else if (what === 'mine') { state.mine = !state.mine; render(); }
            else if (what === 'clearSearch') {
                state.query = '';
                const input = root.querySelector('.v2-hub-search input');
                const clearBtn = root.querySelector('.v2-hub-search-clear');
                if (input) { input.value = ''; input.focus(); }
                if (clearBtn) clearBtn.hidden = true;
                renderList();
            }
            else if (what === 'find') { toggleMenu(false); state.mine = false; state.cat = 'all'; renderList(); root.querySelector('.v2-hub-search input')?.focus(); }
            else if (what === 'createSkill') { close(); window.HomeMode?.set?.('chat'); window.DragonClaw?.startWithSkill?.('create-skill'); }
            return;
        }
        const enableBtn = event.target.closest('[data-hub-enable]');
        if (enableBtn) { enableBtn.disabled = true; window.HomeSkills?.setEnabled?.(enableBtn.dataset.hubEnable, true)?.finally?.(() => { enableBtn.disabled = false; }); return; }
        const cardEl = event.target.closest('.v2-hub-card');
        if (!cardEl || cardEl.classList.contains('is-off')) return;
        const actBtn = event.target.closest('[data-hub-act]');
        const isMoreArea = Boolean(event.target.closest('.v2-hub-more'));
        if (actBtn || isMoreArea) {
            event.preventDefault();
            event.stopPropagation();
            const act = actBtn?.dataset.hubAct || 'more';
            if (act === 'more') {
                const btn = actBtn || cardEl.querySelector('[data-hub-act="more"]') || cardEl.querySelector('.v2-hub-more button');
                const item = entries().find(entry => entry.key === cardEl.dataset.hubKey);
                window.HomeToolMenu?.open({ anchor: btn, item, card: cardEl });
                return;
            }
            const item = entries().find(entry => entry.key === cardEl.dataset.hubKey);
            const skill = item ? window.HomeSkills?.items?.().find(s => s.id === item.id) : null;
            if (act === 'improve' && skill) { close(); window.HomeSkills.improve(skill); }
            else if (act === 'history' && skill) window.HomeSkills.showHistory(skill);
            return;
        }
        const item = entries().find(entry => entry.key === cardEl.dataset.hubKey);
        if (!item) return;
        if (item.kind !== 'skill') return; // 工具与插件按普通链接打开
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        close();
        window.HomeMode?.set?.('chat');
        window.DragonClaw?.startWithSkill?.(item.id);
    }

    function init() {
        const main = document.querySelector('.home-main');
        if (!main) return;
        root = document.createElement('section');
        root.className = 'v2-hub';
        root.id = 'v2SkillHub';
        root.hidden = true;
        root.setAttribute('aria-label', t('skills'));
        main.prepend(root);
        let titleLayoutWidth = 0;
        new ResizeObserver(([entry]) => {
            const width = entry.contentRect.width;
            if (width === titleLayoutWidth) return;
            titleLayoutWidth = width;
            if (state.open) window.SkillSource?.fit?.(root);
        }).observe(root);
        root.addEventListener('click', onClick);
        root.addEventListener('contextmenu', event => {
            const cardEl = event.target.closest('.v2-hub-card');
            if (!cardEl) return;
            const item = entries().find(entry => entry.key === cardEl.dataset.hubKey);
            if (!item) return;
            event.preventDefault();
            event.stopPropagation();
            window.HomeToolMenu?.open({
                x: event.clientX,
                y: event.clientY,
                item,
                card: cardEl
            });
        });
        document.addEventListener('click', event => { if (state.open && !root.contains(event.target)) toggleMenu(false); });
        // 菜单里的 data-v2-do（工具市场、上传）由 home-shell.js 执行，这里只负责收起菜单
        root.addEventListener('input', event => {
            if (!event.target.matches('.v2-hub-search input')) return;
            state.query = event.target.value;
            const clearBtn = root.querySelector('.v2-hub-search-clear');
            if (clearBtn) clearBtn.hidden = !state.query;
            ensurePinyin();
            renderList();
        });
        // 侧栏其他入口（新建对话、频道、会话列表……）或切换对话/工具模式时收起
        document.getElementById('homeSidebar')?.addEventListener('click', event => {
            // 弹窗/菜单入口（包括新版菜单转点的旧侧栏按钮）不属于页面导航。
            if (!state.open || event.target.closest('[data-v2-action="skillHub"], .v2-userbar, .v2-side-tools, [aria-haspopup], #friendLinksManageBtn')) return;
            if (event.target.closest('button, a, [role="button"], [data-conversation-id]')) close();
        });
        window.addEventListener('home:mode', close);
        // 在捕获阶段判断顶层弹窗，避免它先处理 Escape 并消失后，同一次按键又关闭底下的工具中心。
        document.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || event.defaultPrevented || !state.open) return;
            const overlayOpen = [...document.querySelectorAll('.v2-pop.is-open, dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], .skill-history-overlay')].some(node => {
                if (node.matches('.v2-pop, .v2-messages')) return node.classList.contains('is-open');
                return node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
            });
            if (overlayOpen) return;
            if (root.querySelector('.v2-hub-menu:not([hidden])')) { toggleMenu(false); return; }
            close();
        }, true);
        ['skills:changed', 'skills:loaded', 'home:tools-updated', 'home:capabilities', 'tools:catalog-change'].forEach(name => window.addEventListener(name, () => {
            if (!state.open) return;
            setTimeout(() => { renderFilters(); renderList(); }, 0);
        }));
        window.addEventListener('tools:authchange', () => { if (state.open) setTimeout(render, 0); });
        window.addEventListener('tools:languagechange', () => { if (state.open) render(); });
        const syncHash = () => {
            const h = location.hash.replace(/^#/, '');
            if (h === 'tools') open('tools');
            else if (!h && state.open) close();
        };
        window.addEventListener('hashchange', syncHash);
        if (location.hash === '#tools' || location.hash === 'tools') open('tools');
        window.dispatchEvent(new Event('home:skill-hub-ready'));
    }

    window.HomeSkillHub = {
        open, close, isOpen: () => state.open, tab: () => state.tab,
        entries: (tab) => (tab ? (tab === 'skills' ? skillEntries() : tab === 'plugins' ? pluginEntries() : toolEntries()) : entries())
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();
