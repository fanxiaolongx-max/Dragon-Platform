/**
 * Platform settings panels, loaded lazily by platform-settings-controller.js.
 * Uses platform-core.js state and platform-dialogs.js; contains no navigation bar.
 */

function moveArrayItem(arr, index, delta) {
    const next = index + delta;
    if (index < 0 || next < 0 || next >= arr.length) return arr;
    const copy = arr.slice();
    const [item] = copy.splice(index, 1);
    copy.splice(next, 0, item);
    return copy;
}

function renderNavigationRestorePanel() {
    return `
        <section class="nav-settings-restore-card">
            <div>
                <strong>${navEscape(navT('nav.set.restore.title'))}</strong>
                <p>${navEscape(navT('nav.set.restore.desc'))}</p>
            </div>
            <div class="nav-settings-restore-actions">
                <button type="button" class="nav-settings-btn-restore" onclick="restoreSystemNavigationDefaults()">${navEscape(navT('nav.set.restore.button'))}</button>
                <button type="button" class="nav-settings-btn-setdefault" onclick="setCurrentNavigationAsDefault()">${navEscape(navT('nav.set.default.button'))}</button>
            </div>
        </section>
    `;
}

window.restoreSystemNavigationDefaults = async function () {
    const confirmed = await showPlatformConfirm({
        title: navT('nav.set.restore.confirmTitle'),
        message: navT('nav.set.restore.confirmMessage'),
        hint: navT('nav.set.restore.confirmHint'),
        cancelText: navT('nav.set.restore.cancel'),
        confirmText: navT('nav.set.restore.action')
    });
    if (!confirmed) return;

    clearTimeout(navState.saveTimer);
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = navT('nav.set.restore.restoring');
    try {
        const res = await fetch('/api/nav-settings/restore-defaults', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: '{}'
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload.settings) throw new Error(payload.error || `HTTP ${res.status}`);
        navState.settings = normalizeNavSettings(payload.settings);
        writeNavigationBootstrapCache();
        publishPlatformCatalog();
        window.dispatchEvent(new Event('tools:nav-layout-change'));
        renderNavSettingsContent();
        const nextIndicator = document.getElementById('navSettingsSaveState');
        if (nextIndicator) {
            nextIndicator.textContent = navT('nav.set.restore.success', {
                tools: Number(payload.preservedCustomToolCount || 0),
                categories: Number(payload.preservedCustomCategoryCount || 0)
            });
        }
    } catch (error) {
        const nextIndicator = document.getElementById('navSettingsSaveState');
        if (nextIndicator) nextIndicator.textContent = navT('nav.set.restore.fail') + error.message;
    }
};

window.setCurrentNavigationAsDefault = async function () {
    const confirmed = await showPlatformConfirm({
        title: navT('nav.set.default.confirmTitle'),
        message: navT('nav.set.default.confirmMessage'),
        hint: navT('nav.set.default.confirmHint'),
        cancelText: navT('nav.set.restore.cancel'),
        confirmText: navT('nav.set.default.action')
    });
    if (!confirmed) return;

    clearTimeout(navState.saveTimer);
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = navT('nav.set.default.saving');
    try {
        const res = await fetch('/api/nav-settings/set-as-default', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ settings: navState.settings })
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload.success) throw new Error(payload.error || `HTTP ${res.status}`);
        if (payload.settings) {
            navState.settings = normalizeNavSettings(payload.settings);
        }
        writeNavigationBootstrapCache();
        publishPlatformCatalog();
        window.dispatchEvent(new Event('tools:nav-layout-change'));
        renderNavSettingsContent();
        const nextIndicator = document.getElementById('navSettingsSaveState');
        if (nextIndicator) {
            nextIndicator.textContent = navT('nav.set.default.success');
        }
    } catch (error) {
        const nextIndicator = document.getElementById('navSettingsSaveState');
        if (nextIndicator) nextIndicator.textContent = navT('nav.set.default.fail') + error.message;
    }
};

function getPrimarySettingsItems() {
    const items = getAllNavItems();
    const visible = hasHomeSidebarMenu() ? items.filter(item => isNavSidebarShortcut(item.href) && !NAV_WORKFLOW_IDS.includes(item.id)) : items;
    return sortNavItems(visible, navState.settings.primaryIds);
}

function renderPrimarySettings(content) {
    const sidebar = hasHomeSidebarMenu();
    const items = getPrimarySettingsItems();
    const primaryIds = new Set(navState.settings.primaryIds);
    const lastCheckedIndex = sidebar ? items.filter(item => primaryIds.has(item.id)).length - 1 : primaryIds.size - 1;
    content.innerHTML = `
        ${renderNavigationRestorePanel()}
        <div class="nav-settings-help">${navEscape(navT(sidebar ? 'nav.set.help.sidebar' : 'nav.set.help.primary'))}</div>
        <div class="nav-settings-list">
            ${items.map((item, rowIndex) => {
        const index = sidebar ? (primaryIds.has(item.id) ? rowIndex : -1) : navState.settings.primaryIds.indexOf(item.id);
        return `
                    <div class="nav-settings-row">
                        <label class="nav-settings-check">
                            <input type="checkbox" ${primaryIds.has(item.id) ? 'checked' : ''} onchange="togglePrimaryNavItem('${navEscape(item.id)}', this.checked)">
                            <span>${item.icon} ${navEscape(getNavLabel(item))}</span>
                        </label>
                        <div class="nav-settings-actions">
                            <button onclick="movePrimaryNavItem('${navEscape(item.id)}', -1)" ${index <= 0 ? 'disabled' : ''}>${navEscape(navT('nav.set.btn.up'))}</button>
                            <button onclick="movePrimaryNavItem('${navEscape(item.id)}', 1)" ${index < 0 || index >= lastCheckedIndex ? 'disabled' : ''}>${navEscape(navT('nav.set.btn.down'))}</button>
                        </div>
                    </div>
                `;
    }).join('')}
        </div>
    `;
}

window.togglePrimaryNavItem = function (id, checked) {
    if (hasHomeSidebarMenu() && NAV_WORKFLOW_IDS.includes(id)) return;
    const ids = navState.settings.primaryIds || [];
    if (checked && !ids.includes(id)) ids.push(id);
    if (!checked) navState.settings.primaryIds = ids.filter(item => item !== id);
    else navState.settings.primaryIds = ids;
    renderNavSettingsContent();
    scheduleNavSettingsSave();
};

window.movePrimaryNavItem = function (id, delta) {
    if (hasHomeSidebarMenu() && NAV_WORKFLOW_IDS.includes(id)) return;
    const ids = navState.settings.primaryIds || [];
    const index = ids.indexOf(id);
    if (hasHomeSidebarMenu()) {
        const visible = getPrimarySettingsItems().map(item => item.id).filter(itemId => ids.includes(itemId));
        const neighbor = ids.indexOf(visible[visible.indexOf(id) + delta]);
        if (index < 0 || neighbor < 0) return;
        [ids[index], ids[neighbor]] = [ids[neighbor], ids[index]];
    } else {
        navState.settings.primaryIds = moveArrayItem(ids, index, delta);
    }
    renderNavSettingsContent();
    scheduleNavSettingsSave();
};

function renderCategorySettings(content) {
    const categories = navState.settings.categories || [];
    content.innerHTML = `
        ${renderNavigationRestorePanel()}
        <div class="nav-settings-help">${navEscape(navT(hasHomeSidebarMenu() ? 'nav.set.help.toolCategories' : 'nav.set.help.categories'))}</div>
        <div class="nav-settings-list">
            ${categories.map((cat, index) => `
                <div class="nav-settings-row" style="flex-wrap: wrap; gap: 8px; padding-bottom: 12px;">
                    <div style="display: flex; gap: 8px; flex: 1; min-width: min(300px, 100%);">
                        <input class="nav-settings-input" placeholder="${navEscape(navT('nav.set.placeholder.zh'))}" value="${navEscape(cat.name)}" oninput="renameNavCategory('${navEscape(cat.id)}', this.value, 'zh')">
                        <input class="nav-settings-input" placeholder="${navEscape(navT('nav.set.placeholder.en'))}" value="${navEscape(cat.nameEn || '')}" oninput="renameNavCategory('${navEscape(cat.id)}', this.value, 'en')">
                    </div>
                    <div class="nav-settings-actions" style="margin-left: auto;">
                        <button onclick="moveNavCategory(${index}, -1)" ${index === 0 ? 'disabled' : ''}>${navEscape(navT('nav.set.btn.up'))}</button>
                        <button onclick="moveNavCategory(${index}, 1)" ${index === categories.length - 1 ? 'disabled' : ''}>${navEscape(navT('nav.set.btn.down'))}</button>
                        <button onclick="deleteNavCategory('${navEscape(cat.id)}')" ${categories.length <= 1 ? 'disabled' : ''}>${navEscape(navT('nav.set.btn.delete'))}</button>
                    </div>
                </div>
            `).join('')}
        </div>
        <button class="nav-settings-add" onclick="addNavCategory()">${navEscape(navT('nav.set.btn.addCategory'))}</button>
    `;
}

window.renameNavCategory = function (id, name, lang = 'zh') {
    const cat = (navState.settings.categories || []).find(item => item.id === id);
    if (cat) {
        if (lang === 'zh') cat.name = name.trim();
        else if (lang === 'en') cat.nameEn = name.trim();
    }
    scheduleNavSettingsSave();
};

window.moveNavCategory = function (index, delta) {
    navState.settings.categories = moveArrayItem(navState.settings.categories || [], index, delta);
    renderNavSettingsContent();
    scheduleNavSettingsSave();
};

window.addNavCategory = function () {
    const id = `cat_${Date.now().toString(36)}`;
    navState.settings.categories.push({ id, name: navT('nav.set.newCategory') });
    renderNavSettingsContent();
    scheduleNavSettingsSave();
};

window.deleteNavCategory = function (id) {
    const categories = navState.settings.categories || [];
    const fallback = categories.find(item => item.id !== id);
    navState.settings.categories = categories.filter(item => item.id !== id);
    Object.keys(navState.settings.categoryByItem || {}).forEach(itemId => {
        if (navState.settings.categoryByItem[itemId] === id && fallback) {
            navState.settings.categoryByItem[itemId] = fallback.id;
        }
    });
    renderNavSettingsContent();
    scheduleNavSettingsSave();
};

function getItemCategorySettingsGroups() {
    const settings = navState.settings;
    const allItems = getAllNavItems();
    const workflow = { items: window.NavWorkflow.links() };
    const configurable = allItems.filter(item => !NAV_WORKFLOW_IDS.includes(item.id));
    if (hasHomeSidebarMenu()) {
        const workspaceIds = (window.HomeWorkspace?.getTools?.() || []).map(tool => tool.id);
        const order = [...new Set([...settings.itemOrder, ...workspaceIds])];
        const groups = new Map(settings.categories.map(cat => [cat.id, { items: [] }]));
        groups.set('', { items: [] });
        sortNavItems(configurable.filter(item => isNavSidebarShortcut(item.href)), order).forEach(item => {
            const preferred = settings.categoryByItem[item.id] || item.defaultCategory;
            const fallback = item.id.startsWith('custom:') && groups.has('custom') ? 'custom' : '';
            const categoryId = groups.has(preferred) ? preferred : fallback;
            groups.get(categoryId).items.push({ ...item, categoryId });
        });
        return [workflow, ...[...groups.values()].filter(group => group.items.length)];
    }
    const primaryIds = new Set(settings.primaryIds || []);
    return [workflow, { items: sortNavItems(configurable.filter(item => !primaryIds.has(item.id)), settings.itemOrder) }];
}

function renderItemCategorySettings(content) {
    const settings = navState.settings;
    const groups = getItemCategorySettingsGroups();
    const categories = settings.categories || [];
    const sidebar = hasHomeSidebarMenu();
    content.innerHTML = `
        ${renderNavigationRestorePanel()}
        <div class="nav-settings-help">${navEscape(navT(sidebar ? 'nav.set.help.toolOrder' : 'nav.set.help.items'))}</div>
        <div class="nav-settings-list">
        ${groups.flatMap(({ items }) => items.map((item, index) => {
                    const label = navEscape(getNavLabel(item));
                    if (NAV_WORKFLOW_IDS.includes(item.id)) return `
                        <div class="nav-settings-row">
                            <div class="nav-settings-item-name">${item.icon} ${label}</div>
                            <span class="nav-settings-fixed-category">${navEscape(window.NavWorkflow.label())}</span>
                        </div>`;
                    const selected = item.categoryId ?? (settings.categoryByItem[item.id] || item.defaultCategory || categories[0]?.id || '');
                    return `
                        <div class="nav-settings-row">
                            <div class="nav-settings-item-name">${item.icon} ${label}</div>
                            <select class="nav-settings-select" aria-label="${label}" onchange="setNavItemCategory('${navEscape(item.id)}', this.value)">
                                ${sidebar && !selected ? `<option value="" disabled selected>${navEscape(navT('nav.set.otherTools'))}</option>` : ''}
                                ${categories.map(cat => `<option value="${navEscape(cat.id)}" ${cat.id === selected ? 'selected' : ''}>${navEscape(getNavCategoryName(cat))}</option>`).join('')}
                            </select>
                            <div class="nav-settings-actions">
                                <button onclick="moveOverflowNavItem('${navEscape(item.id)}', -1)" ${index === 0 ? 'disabled' : ''}>${navEscape(navT('nav.set.btn.up'))}</button>
                                <button onclick="moveOverflowNavItem('${navEscape(item.id)}', 1)" ${index === items.length - 1 ? 'disabled' : ''}>${navEscape(navT('nav.set.btn.down'))}</button>
                            </div>
                        </div>
                    `;
                })).join('') || `<div class="nav-settings-empty">${navEscape(navT('nav.set.emptyItems'))}</div>`}
        </div>
    `;
}

window.setNavItemCategory = function (id, categoryId) {
    if (NAV_WORKFLOW_IDS.includes(id) || categoryId === NAV_WORKFLOW_CATEGORY) return;
    navState.settings.categoryByItem[id] = categoryId;
    scheduleNavSettingsSave();
    if (hasHomeSidebarMenu()) queueMicrotask(renderNavSettingsContent);
};

window.moveOverflowNavItem = function (id, delta) {
    if (NAV_WORKFLOW_IDS.includes(id)) return;
    const group = getItemCategorySettingsGroups().find(({ items }) => items.some(item => item.id === id));
    if (!group) return;
    const ids = group.items.map(item => item.id);
    const moved = moveArrayItem(ids, ids.indexOf(id), delta);
    const movedIds = new Set(moved);
    const rest = (navState.settings.itemOrder || []).filter(itemId => !movedIds.has(itemId));
    navState.settings.itemOrder = [...moved, ...rest];
    renderNavSettingsContent();
    scheduleNavSettingsSave();
};

function sourceLabelForAiSettings(source) {
    if (source === 'stored') return navT('nav.ai.srcStored');
    if (source === 'env') return navT('nav.ai.srcEnv');
    return navT('nav.ai.srcNone');
}

function keyHealthLabelForAiSettings(settings) {
    if (settings.authMode === 'none' && !settings.maskedApiKey) return navT('nav.ai.authNoneReady');
    if (!settings.hasApiKey) return navT('nav.ai.keyNone');
    if (!settings.keyLooksValid) return navT('nav.ai.keyInvalid') + (settings.maskedApiKey || '');
    return navT('nav.ai.keyValid') + (settings.maskedApiKey || '');
}

function resolveAiAuthModeForUi(settings = {}) {
    const mode = String(settings.authMode || '').trim().toLowerCase();
    if (['bearer', 'x-api-key', 'api-key', 'x-goog-api-key', 'none', 'custom'].includes(mode)) return mode;
    if (settings.provider === 'anthropic' && settings.anthropicAuthType === 'ANTHROPIC_API_KEY') return 'x-api-key';
    if (settings.provider === 'gemini') return 'x-goog-api-key';
    return 'bearer';
}

async function fetchAiSettingsForNav() {
    const res = await fetch('/api/ai-settings', { headers: getAuthHeaderForNav() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    navState.aiSettings = await res.json();
    const profiles = Array.isArray(navState.aiSettings.profiles) ? navState.aiSettings.profiles : [];
    if (!profiles.some(item => item.id === navState.aiSelectedProfileId)) {
        navState.aiSelectedProfileId = navState.aiSettings.activeProfileId || profiles[0]?.id || null;
    }
    return navState.aiSettings;
}

function formatAiUsageNumber(value) {
    const number = Number(value || 0);
    if (number >= 1000000) return `${(number / 1000000).toFixed(number >= 10000000 ? 1 : 2)}M`;
    if (number >= 1000) return `${(number / 1000).toFixed(number >= 100000 ? 1 : 2)}K`;
    return Math.round(number).toLocaleString();
}

function logoUploadError(error) {
    const messages = {
        LOGO_FORMAT: navLocaleText('请选择 PNG、JPG 或 WEBP 图片。', 'Choose a PNG, JPG or WEBP image.'),
        LOGO_SIZE: navLocaleText('图片不能超过 25 MB。', 'The image must be 25 MB or smaller.'),
        LOGO_DECODE: navLocaleText('无法读取图片，请检查文件是否损坏。', 'Cannot decode the image. Check that the file is valid.'),
        LOGO_BUSY: navLocaleText('正在处理另一张图标，请稍后重试。', 'Another logo is being processed. Please retry shortly.')
    };
    return messages[error.code || error.message] || error.message;
}

async function renderLogoSettings(content) {
    const text = navLocaleText;
    const renderHtml = statusData => {
        if (navState.settingsTab !== 'logo') return;
        const logoUrl = navEscape(statusData.logoUrl || './tp-static/frontend/assets/logo.png');
        const timestamp = statusData.updatedAt ? new Date(statusData.updatedAt).toLocaleString() : text('默认内置', 'Bundled default');
        const runtime = statusData.storageMode === 'runtime';
        content.innerHTML = `
        <div class="logo-settings-container">
            <div class="logo-settings-card">
                <h3>✏️ ${text('平台标识与名称设定', 'Platform identity & names')}</h3>
                <p>${text('支持配置中英文主名称、副标题与登录页专属标语。在中文界面优先显示中文名称，英文界面自动倒置为主英辅中。保存后自动同步为平台全局默认配置。', 'Configure Chinese and English platform names, subtitle and login slogan. Display order reverses automatically based on current language. Saved values become the system defaults.')}</p>
                <form onsubmit="event.preventDefault(); savePlatformName()">
                    <input type="hidden" id="platformNameInput" value="${navEscape(navState.settings.platformName || 'Dragon Claw')}">
                    <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(260px, 1fr));gap:14px;margin-top:12px;">
                        <div>
                            <label for="platformNameZhInput" style="display:block;font-size:12.5px;font-weight:600;margin-bottom:6px;">🇨🇳 ${text('主名称 (中文)', 'Main Name (Chinese)')}</label>
                            <input id="platformNameZhInput" class="nav-settings-input" style="width:100%;box-sizing:border-box" maxlength="80" value="${navEscape(navState.settings.platformNameZh || (/[^\x00-\x7F]/.test(navState.settings.platformName || '') ? navState.settings.platformName : 'Dragon Claw'))}" placeholder="Dragon Claw" autocomplete="off" oninput="document.getElementById('platformNameInput').value = this.value">
                        </div>
                        <div>
                            <label for="platformNameEnInput" style="display:block;font-size:12.5px;font-weight:600;margin-bottom:6px;">🇬🇧 ${text('主名称 (英文)', 'Main Name (English)')}</label>
                            <input id="platformNameEnInput" class="nav-settings-input" style="width:100%;box-sizing:border-box" maxlength="80" value="${navEscape(navState.settings.platformNameEn || (!/[^\x00-\x7F]/.test(navState.settings.platformName || '') && navState.settings.platformName ? navState.settings.platformName : 'Dragon Claw'))}" placeholder="Dragon Claw" autocomplete="off">
                        </div>
                        <div>
                            <label for="platformSubtitleInput" style="display:block;font-size:12.5px;font-weight:600;margin-bottom:6px;">📑 ${text('页面副标题 (中文)', 'Page Subtitle (Chinese)')}</label>
                            <input id="platformSubtitleInput" class="nav-settings-input" style="width:100%;box-sizing:border-box" maxlength="120" value="${navEscape(navState.settings.platformSubtitle || '埃及 CS 工具与知识中心')}" placeholder="埃及 CS 工具与知识中心" autocomplete="off">
                        </div>
                        <div>
                            <label for="platformSubtitleEnInput" style="display:block;font-size:12.5px;font-weight:600;margin-bottom:6px;">📑 ${text('页面副标题 (英文)', 'Page Subtitle (English)')}</label>
                            <input id="platformSubtitleEnInput" class="nav-settings-input" style="width:100%;box-sizing:border-box" maxlength="120" value="${navEscape(navState.settings.platformSubtitleEn || 'Egypt CS Tools & Knowledge Center')}" placeholder="Egypt CS Tools & Knowledge Center" autocomplete="off">
                        </div>
                        <div style="grid-column: 1 / -1;">
                            <label for="platformSloganInput" style="display:block;font-size:12.5px;font-weight:600;margin-bottom:6px;">✨ ${text('登录页标语 (中文)', 'Login Page Slogan (Chinese)')}</label>
                            <input id="platformSloganInput" class="nav-settings-input" style="width:100%;box-sizing:border-box" maxlength="200" value="${navEscape(navState.settings.platformSlogan || '“认真做好每一个工具，让日常工作更省心。”')}" placeholder="“认真做好每一个工具，让日常工作更省心。”" autocomplete="off">
                        </div>
                        <div style="grid-column: 1 / -1;">
                            <label for="platformSloganEnInput" style="display:block;font-size:12.5px;font-weight:600;margin-bottom:6px;">✨ ${text('登录页标语 (英文)', 'Login Page Slogan (English)')}</label>
                            <input id="platformSloganEnInput" class="nav-settings-input" style="width:100%;box-sizing:border-box" maxlength="200" value="${navEscape(navState.settings.platformSloganEn || '“Build every tool with care. Make everyday work easier.”')}" placeholder="“Build every tool with care. Make everyday work easier.”" autocomplete="off">
                        </div>
                    </div>
                    <div style="margin-top:14px">
                        <label for="platformGuideVideoUrlInput">${text('平台使用介绍视频（可选）', 'Platform introduction video (optional)')}</label>
                        <input type="url" id="platformGuideVideoUrlInput" class="nav-settings-input" style="width:100%;box-sizing:border-box;margin-top:6px" maxlength="2048" value="${navEscape(navState.settings.platformGuideVideoUrl || '')}" placeholder="https://…">
                        <p style="font-size:12px;opacity:.7">${text('AI 回答平台使用问题时附上此链接；清空后关闭视频推荐。', 'AI adds this link to platform usage answers. Leave blank to disable.')}</p>
                    </div>
                    <div class="nav-settings-actions" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:14px">
                        <button type="submit" class="primary" id="platformNameSaveBtn">${text('保存标识设置', 'Save identity settings')}</button>
                        <span id="platformNameSaveStatus" role="status" style="font-size:12px"></span>
                    </div>
                </form>
            </div>
            <div class="logo-ci-banner">
                <strong>✦ ${text('平台品牌与应用图标', 'Platform branding and app icons')}</strong>
                <span>${runtime
                    ? text('新 Logo 保存在本机用户数据目录，页面、浏览器图标及运行中的托盘图标会更新，重启后仍保留。', 'Your logo is saved in local user data. Pages, favicons and the running tray update, and the logo persists after restart.')
                    : text('上传后生成页面 Logo、浏览器图标及各平台打包图标，可将生成的资源提交到源码仓库用于下次打包。', 'Uploading generates page logos, favicons and packaging assets. Commit the generated assets to your source repository for the next build.')}</span><br>
                <span>${text('EXE 文件图标、macOS 应用包与安装包图标在重新打包后生效。', 'EXE file icons, macOS application bundles and installer icons change after rebuilding.')}</span>
            </div>
            <div class="logo-settings-card">
                <h3>👁 ${text('实时多场景预览', 'Live previews')}</h3>
                <p>${text('检查透明边缘、浅色背景和桌面图标的清晰度。', 'Check transparent edges, light backgrounds and desktop icon clarity.')}</p>
                <div class="logo-preview-grid">
                    <div class="logo-preview-box dark-bg">
                        <span class="logo-preview-tag">${text('深色背景', 'Dark background')}</span>
                        <div class="logo-preview-img-row">
                            <div style="text-align:center"><img src="${logoUrl}" alt="Logo 24px" class="brand-logo-img" style="width:24px;height:24px;object-fit:contain"><div>24px</div></div>
                            <div style="text-align:center"><img src="${logoUrl}" alt="Logo 72px" style="width:72px;height:72px;object-fit:contain"><div>72px</div></div>
                        </div>
                    </div>
                    <div class="logo-preview-box light-bg">
                        <span class="logo-preview-tag">${text('浅色背景', 'Light background')}</span>
                        <img src="${logoUrl}" alt="Logo" style="width:72px;height:72px;object-fit:contain">
                    </div>
                    <div class="logo-preview-box neutral-bg">
                        <span class="logo-preview-tag">${text('桌面应用图标预览', 'Desktop icon preview')}</span>
                        <div class="logo-preview-img-row">
                            <div style="text-align:center"><img src="./tp-static/frontend/assets/icon-windows.png?t=${statusData.updatedAt}" alt="Standard" style="width:48px;height:48px;object-fit:contain"><div>${text('标准版', 'Standard')}</div></div>
                            <div style="text-align:center"><img src="./tp-static/frontend/assets/icon-windows-portable.png?t=${statusData.updatedAt}" alt="Portable" style="width:48px;height:48px;object-fit:contain"><div>${text('便携版（P 标）', 'Portable (P)')}</div></div>
                        </div>
                    </div>
                </div>
            </div>
            <div class="logo-settings-card">
                <h3>📤 ${text('上传 Logo 并生成各尺寸', 'Upload a logo and generate all sizes')}</h3>
                <p>${text('支持 PNG、JPG、JPEG、WEBP，最大 25 MB；建议使用 512×512 或更高分辨率。', 'PNG, JPG, JPEG and WEBP, up to 25 MB; 512×512 or higher is recommended.')}</p>
                <div class="logo-upload-zone" id="logoDropZone" onclick="document.getElementById('logoFileInput').click()">
                    <span class="logo-upload-icon">📁</span>
                    <span class="logo-upload-title" id="logoUploadTitle">${text('点击选择图片，或拖拽到此处', 'Choose an image or drop it here')}</span>
                    <span class="logo-upload-hint">${text('支持白底和透明底，保留图标比例及透明图片内部白色细节。', 'White or transparent backgrounds; preserves proportions and white details in transparent artwork.')}</span>
                    <input type="file" id="logoFileInput" accept="image/png,image/jpeg,image/webp" style="display:none" onchange="handleLogoFileSelect(event)">
                </div>
                <div class="logo-option-row">
                    <label class="logo-option-item"><input type="checkbox" id="logoOptCropBottom" checked><span><b>${text('自动裁切下方附加文本（推荐，仅保留核心主体徽标）', 'Auto crop bottom text (recommended: keep main badge only)')}</b></span></label>
                    <label class="logo-option-item"><input type="checkbox" id="logoOptRemoveBg" checked><span><b>${text('移除外围白色背景', 'Remove outer white background')}</b></span></label>
                    <label class="logo-option-item"><input type="checkbox" id="logoOptDarkEnhance" checked><span><b>${text('暗色背景边缘微光', 'Subtle edge glow on dark backgrounds')}</b></span></label>
                </div>
                <div class="nav-settings-actions" style="margin-top:14px;display:flex;align-items:center;gap:12px;flex-wrap:wrap">
                    <button type="button" class="primary" id="logoUploadSubmitBtn" onclick="submitLogoUpload()" disabled>${text('生成并应用图标', 'Generate and apply icons')}</button>
                    <button type="button" id="logoDownloadBundleBtn" onclick="downloadLogoBundle()" ${statusData.hasLogo ? '' : 'disabled'}>📦 ${text('一键下载全部运营物料资产包 (.zip)', 'Download brand assets bundle (.zip)')}</button>
                    <span id="logoUploadStatus" role="status" style="font-size:12px">${text('最近更新：', 'Last updated: ')}${navEscape(timestamp)}</span>
                </div>
                <label for="logoStoreScreenshots" style="display:block;margin-top:14px;font-size:12px">${text('商店截图（可选，1–5 张 PNG/JPEG，每张不超过 10 MB）', 'Store screenshots (optional, 1–5 PNG/JPEG files, up to 10 MB each)')}</label>
                <input id="logoStoreScreenshots" type="file" accept="image/png,image/jpeg" multiple style="display:block;margin-top:8px;max-width:100%">
                <p style="font-size:12px;margin-top:8px">${text('资产包包含商店图标 128×128、小型宣传图 440×280、顶部宣传图 1400×560 和标准宣传截图 1280×800。未选择截图时由服务端自动生成标准宣传截图；若用于插件上架，可选择该插件的真实界面截图。视频需自行上传 YouTube 后填写网址。', 'Includes a 128×128 store icon, 440×280 small promo, 1400×560 marquee and standard 1280×800 promo screenshots. With no selected images, the server automatically generates standard promo screenshots. For an extension listing, you can select actual screenshots of that extension. Upload videos to YouTube separately.')}</p>
                <div id="logoUploadResultDetail" style="margin-top:12px;font-size:11px;white-space:pre-wrap;display:none"></div>
            </div>
        </div>`;
        const dropZone = document.getElementById('logoDropZone');
        if (dropZone) {
            dropZone.ondragover = event => { event.preventDefault(); dropZone.classList.add('dragover'); };
            dropZone.ondragleave = () => dropZone.classList.remove('dragover');
            dropZone.ondrop = event => {
                event.preventDefault(); dropZone.classList.remove('dragover');
                if (event.dataTransfer.files?.[0]) handleLogoFileSelect({ target: { files: event.dataTransfer.files } });
            };
        }
    };

    const cached = navState._logoStatusCache;
    if (cached) renderHtml(cached);
    else content.innerHTML = `<div class="nav-settings-empty">${text('正在加载平台标识…', 'Loading platform identity…')}</div>`;

    let statusData;
    try {
        const res = await fetch('/api/platform-logo/status', { headers: getAuthHeaderForNav() });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        statusData = await res.json();
    } catch (error) {
        if (!cached && navState.settingsTab === 'logo') {
            content.innerHTML = `<div class="nav-settings-empty">${text('无法读取图标状态：', 'Could not load logo status: ')}${navEscape(error.message)}</div>`;
        }
        return;
    }
    const prevSerialized = cached ? JSON.stringify(cached) : '';
    navState._logoStatusCache = statusData;
    if (navState.settingsTab !== 'logo') return;
    if (!cached || (prevSerialized !== JSON.stringify(statusData) && !content.contains(document.activeElement))) {
        renderHtml(statusData);
    }
}

window.savePlatformName = async function () {
    const input = document.getElementById('platformNameInput');
    const button = document.getElementById('platformNameSaveBtn');
    const status = document.getElementById('platformNameSaveStatus');
    if (!input || !button || button.disabled) return;

    const zhInput = document.getElementById('platformNameZhInput');
    const enInput = document.getElementById('platformNameEnInput');
    const subInput = document.getElementById('platformSubtitleInput');
    const subEnInput = document.getElementById('platformSubtitleEnInput');
    const sloganInput = document.getElementById('platformSloganInput');
    const sloganEnInput = document.getElementById('platformSloganEnInput');

    const clean = (val, max = 120) => typeof val === 'string'
        ? val.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
        : '';

    const rawInput = clean(input.value, 80);
    const platformNameZh = zhInput
        ? (clean(zhInput.value, 80) || rawInput || 'Dragon Claw')
        : (rawInput || 'Dragon Claw');
    const platformNameEn = enInput
        ? (clean(enInput.value, 80) || navState.settings?.platformNameEn || 'Dragon Claw')
        : (rawInput || 'Dragon Claw');
    const platformSubtitle = (subInput ? clean(subInput.value, 120) : '') || navState.settings?.platformSubtitle || '埃及 CS 工具与知识中心';
    const platformSubtitleEn = (subEnInput ? clean(subEnInput.value, 120) : '') || navState.settings?.platformSubtitleEn || 'Egypt CS Tools & Knowledge Center';
    const platformSlogan = (sloganInput ? clean(sloganInput.value, 200) : '') || navState.settings?.platformSlogan || '“认真做好每一个工具，让日常工作更省心。”';
    const platformSloganEn = (sloganEnInput ? clean(sloganEnInput.value, 200) : '') || navState.settings?.platformSloganEn || '“Build every tool with care. Make everyday work easier.”';
    const platformName = rawInput || platformNameZh;

    button.disabled = true;
    if (status) status.textContent = navT('nav.set.saving');
    clearTimeout(navState.saveTimer);
    try {
        const response = await fetch('/api/nav-settings', {
            method: 'PUT', headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({
                ...navState.settings,
                platformGuideVideoUrl: document.getElementById('platformGuideVideoUrlInput')?.value.trim() ?? navState.settings.platformGuideVideoUrl,
                platformName,
                platformNameZh,
                platformNameEn,
                platformSubtitle,
                platformSubtitleEn,
                platformSlogan,
                platformSloganEn
            })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        navState.settings = normalizeNavSettings(data);
        writeNavigationBootstrapCache();
        publishPlatformCatalog();
        input.value = navState.settings.platformName;
        if (zhInput) zhInput.value = navState.settings.platformNameZh;
        if (enInput) enInput.value = navState.settings.platformNameEn;
        if (subInput) subInput.value = navState.settings.platformSubtitle;
        if (subEnInput) subEnInput.value = navState.settings.platformSubtitleEn;
        if (sloganInput) sloganInput.value = navState.settings.platformSlogan;
        if (sloganEnInput) sloganEnInput.value = navState.settings.platformSloganEn;
        if (status) status.textContent = navT('nav.set.saved');
    } catch (error) {
        if (status) status.textContent = navT('nav.set.saveFail') + error.message;
    } finally {
        button.disabled = false;
    }
};

window.handleLogoFileSelect = function (event) {
    const file = event.target.files?.[0];
    if (!file) return;
    window._selectedLogoFile = file;
    const title = document.getElementById('logoUploadTitle');
    if (title) title.textContent = `${navLocaleText('已选择：', 'Selected: ')}${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
    const button = document.getElementById('logoUploadSubmitBtn');
    if (button) button.disabled = false;
};

window.submitLogoUpload = async function () {
    const file = window._selectedLogoFile || document.getElementById('logoFileInput')?.files?.[0];
    if (!file) {
        await showPlatformNotice({ title: navLocaleText('选择图片', 'Choose an image'), message: navLocaleText('请先选择 Logo 图片。', 'Select a logo image first.') });
        return;
    }
    const button = document.getElementById('logoUploadSubmitBtn');
    if (button?.disabled) return;
    const status = document.getElementById('logoUploadStatus');
    const detail = document.getElementById('logoUploadResultDetail');
    const cropBottom = document.getElementById('logoOptCropBottom')?.checked ?? true;
    const removeBg = document.getElementById('logoOptRemoveBg')?.checked ?? true;
    const darkEnhance = document.getElementById('logoOptDarkEnhance')?.checked ?? true;
    if (button) { button.disabled = true; button.textContent = navLocaleText('正在生成…', 'Generating…'); }
    if (status) status.textContent = navLocaleText('正在处理图片并生成 PNG / ICO / BMP…', 'Processing image and generating PNG / ICO / BMP…');
    if (detail) { detail.style.display = 'none'; detail.textContent = ''; }
    try {
        const prepared = await window.PlatformLogoUpload.prepareFile(file);
        const body = new FormData();
        body.append('logo', prepared);
        body.append('cropBottomText', String(cropBottom));
        body.append('removeBg', String(removeBg));
        body.append('darkEnhance', String(darkEnhance));
        const response = await fetch('/api/platform-logo/upload', { method: 'POST', headers: getAuthHeaderForNav(), body });
        const data = await response.json().catch(() => { throw new Error(navLocaleText(`服务返回异常（HTTP ${response.status}），请检查后端或代理。`, `Unexpected response (HTTP ${response.status}); check the backend or proxy.`)); });
        if (!response.ok || !data.ok) { const error = new Error(data.error || `HTTP ${response.status}`); error.code = data.code; throw error; }
        document.querySelectorAll('.brand-logo-img, .hero-logo-img, #navBrandLogo, #homeHeroLogo').forEach(image => { image.src = data.logoUrl; });
        const favicon = document.querySelector('link[rel="icon"]');
        if (favicon) favicon.href = `/favicon.ico?t=${data.updatedAt}`;
        const content = document.getElementById('navSettingsContent');
        if (content && navState.settingsTab === 'logo') await renderLogoSettings(content);
        const updatedStatus = document.getElementById('logoUploadStatus');
        if (updatedStatus) updatedStatus.textContent = navLocaleText(`已生成 ${data.assetCount} 处图标并应用。`, `Generated and applied ${data.assetCount} icon assets.`);
        const downloadBtn = document.getElementById('logoDownloadBundleBtn');
        if (downloadBtn) downloadBtn.disabled = false;
    } catch (error) {
        const message = logoUploadError(error);
        if (status) status.textContent = navLocaleText('处理失败：', 'Failed: ') + message;
        await showPlatformNotice({ title: navLocaleText('图标更新失败', 'Logo update failed'), message, tone: 'error' });
    } finally {
        if (button) { button.disabled = false; button.textContent = navLocaleText('生成并应用图标', 'Generate and apply icons'); }
    }
};

// 平台服务的每个响应都带 X-Request-Id（server.js 请求 ID 中间件）；缺失说明请求被本机代理、
// 企业安全软件或网关拦截，没有到达平台服务，给出可排查的提示而不是只有状态码。
async function describeLogoBundleFailure(response) {
    const requestId = response.headers.get('x-request-id');
    const raw = await response.text().catch(() => '');
    let data = {};
    try { data = JSON.parse(raw); } catch (_) {}
    if (data.error) return requestId ? `${data.error} (${requestId})` : data.error;
    if (response.status === 403) {
        const adminMsg = navLocaleText('权限不足，需要超级管理员账号 (HTTP 403)', 'Permission denied: Super administrator role required (HTTP 403)');
        return requestId ? `${adminMsg} (${requestId})` : adminMsg;
    }
    if (!requestId) {
        return navLocaleText(
            `HTTP ${response.status}：请求未到达平台服务，可能被本机代理或企业安全软件（如上传/DLP 管控）拦截`,
            `HTTP ${response.status}: the request never reached the platform service; a local proxy or security software (upload/DLP control) may have blocked it`
        );
    }
    return `HTTP ${response.status} (${requestId})`;
}

window.downloadLogoBundle = async function () {
    const button = document.getElementById('logoDownloadBundleBtn');
    const status = document.getElementById('logoUploadStatus');
    const originalText = button ? button.textContent : '';
    if (button) {
        button.disabled = true;
        button.textContent = navLocaleText('正在打包资产…', 'Packaging assets…');
    }
    if (status) status.textContent = navLocaleText('正在打包全套运营物料与各端徽标，请稍候…', 'Packaging brand and icon assets, please wait…');
    try {
        const screenshotInput = document.getElementById('logoStoreScreenshots');
        const customFiles = Array.from(screenshotInput?.files || []);
        let response;

        if (customFiles.length > 0) {
            // 用户显式上传了自定义截图：使用 store-assets 验证并以 multipart/form-data POST 上传
            if (!window.ToolsStoreAssets) await new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = './tp-static/frontend/js/shared/store-assets.js';
                script.onload = resolve;
                script.onerror = () => reject(new Error(navLocaleText('无法加载商店物料组件', 'Store assets component could not load')));
                document.head.appendChild(script);
            });
            const body = await window.ToolsStoreAssets.form(customFiles);
            response = await fetch('/api/platform-logo/download-bundle', {
                method: 'POST',
                body,
                headers: getAuthHeaderForNav()
            });
        } else {
            // 默认情况：前端单纯发起 GET 下载请求，全套物料与标准宣传截图由服务端纯后台生成，无需前端截屏与大文件 POST
            response = await fetch('/api/platform-logo/download-bundle', {
                method: 'GET',
                headers: getAuthHeaderForNav()
            });
        }

        if (!response.ok) throw new Error(await describeLogoBundleFailure(response));
        const blob = await response.blob();
        const disposition = response.headers.get('content-disposition') || '';
        const match = disposition.match(/filename="?([^";]+)"?/i);
        const filename = match ? match[1] : `brand-assets-${new Date().toISOString().slice(0, 10)}.zip`;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        if (status) status.textContent = `${navLocaleText('下载完成：', 'Downloaded: ')}${filename} (${(blob.size / 1024).toFixed(1)} KB)`;
    } catch (error) {
        await showPlatformNotice({
            title: navLocaleText('物料包下载失败', 'Download failed'),
            message: error.message || navLocaleText('无法下载运营物料资产包', 'Could not download brand assets bundle'),
            tone: 'error'
        });
        if (status) status.textContent = navLocaleText('下载失败：', 'Download failed: ') + error.message;
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = originalText;
        }
    }
};

function buildAiUsageChart(series) {
    const rows = Array.isArray(series) ? series : [];
    const width = 720, height = 260, left = 62, right = 24;
    const plotWidth = width - left - right;
    const tokenBand = { top: 24, height: 78 };
    const costBand = { top: 132, height: 78 };
    const maxTokens = Math.max(1, ...rows.map(item => Number(item.tokens || 0)));
    const maxCost = Math.max(0.000001, ...rows.map(item => Number(item.costCny || 0)));
    const x = index => rows.length <= 1 ? left + plotWidth / 2 : left + index * plotWidth / (rows.length - 1);
    const bandY = (value, max, band) => band.top + band.height - Number(value || 0) / max * band.height;
    const tokenY = value => bandY(value, maxTokens, tokenBand);
    const costY = value => bandY(value, maxCost, costBand);
    const tokenPoints = rows.map((item, index) => `${x(index).toFixed(1)},${tokenY(item.tokens).toFixed(1)}`).join(' ');
    const costPoints = rows.map((item, index) => `${x(index).toFixed(1)},${costY(item.costCny).toFixed(1)}`).join(' ');
    const labelStep = Math.max(1, Math.ceil(rows.length / 7));
    const grid = [tokenBand, costBand].map(band => [0, .5, 1].map(rate => {
        const y = band.top + band.height * rate;
        return `<line x1="${left}" y1="${y}" x2="${width - right}" y2="${y}" class="nav-ai-chart-grid"/>`;
    }).join('')).join('');
    const labels = rows.map((item, index) => (index % labelStep === 0 || index === rows.length - 1)
        ? `<text x="${x(index)}" y="${height - 9}" text-anchor="middle" class="nav-ai-chart-label">${navEscape(item.label)}</text>`
        : '').join('');
    const tokenDots = rows.map((item, index) => `<circle cx="${x(index)}" cy="${tokenY(item.tokens)}" r="3" class="nav-ai-chart-token-dot"><title>${navEscape(item.label)} · ${Number(item.tokens || 0).toLocaleString()} Tokens</title></circle>`).join('');
    const costDots = rows.map((item, index) => `<circle cx="${x(index)}" cy="${costY(item.costCny)}" r="3" class="nav-ai-chart-cost-dot"><title>${navEscape(item.label)} · ¥${Number(item.costCny || 0).toFixed(4)}</title></circle>`).join('');
    return `<svg class="nav-ai-usage-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${navEscape(navT('nav.ai.usageTitle'))}">
        ${grid}
        <text x="8" y="${tokenBand.top + 10}" class="nav-ai-chart-band-title token">Token</text>
        <text x="8" y="${tokenBand.top + 24}" class="nav-ai-chart-band-max">${navEscape(formatAiUsageNumber(maxTokens))}</text>
        <polyline points="${tokenPoints}" class="nav-ai-chart-token-line"/>${tokenDots}
        <text x="8" y="${costBand.top + 10}" class="nav-ai-chart-band-title cost">${navEscape(navT('nav.ai.usageChartCost'))}</text>
        <text x="8" y="${costBand.top + 24}" class="nav-ai-chart-band-max">¥${Number(maxCost).toFixed(4)}</text>
        <polyline points="${costPoints}" class="nav-ai-chart-cost-line"/>${costDots}${labels}
    </svg>`;
}

function renderAiUsageDashboard(data) {
    const host = document.getElementById('navAiUsageBody');
    if (!host) return;
    const models = Array.isArray(data?.models) ? data.models : [];
    // Model buttons only for models configured in a profile now; older ones stay in the detail list below for clearing.
    // Usage is grouped per profile and model: a group counts when that profile still exists and still uses that model.
    const profiles = navState.aiSettings?.profiles || [];
    const configured = new Set(profiles.map(profile => `${profile.id}|${profile.provider}|${profile.model}`));
    const isConfigured = item => configured.has(`${item.profileId}|${item.provider}|${item.model}`);
    const shownModels = configured.size ? models.filter(isConfigured) : models;
    const selectedKey = navState.aiUsageModelKey || 'all';
    const selectedModel = shownModels.find(item => item.key === selectedKey) || null;
    if (selectedKey !== 'all' && !selectedModel) navState.aiUsageModelKey = 'all';
    const totals = selectedModel?.totals || data?.totals || {};
    const series = Array.isArray(selectedModel?.series) ? selectedModel.series : (Array.isArray(data?.series) ? data.series : []);
    const period = series.reduce((sum, item) => ({ tokens: sum.tokens + Number(item.tokens || 0), costCny: sum.costCny + Number(item.costCny || 0) }), { tokens: 0, costCny: 0 });
    const unclassified = data?.unclassified || {};
    host.innerHTML = `
        <div style="margin:12px 0 10px;display:flex;align-items:center;flex-wrap:wrap;gap:7px;padding-bottom:3px;">
            <button type="button" class="nav-settings-add ${selectedModel ? 'secondary' : ''}" onclick="setAiUsageModel('all')" style="margin:0;white-space:nowrap;">${navEscape(navT('nav.ai.usageAllModels'))}</button>
            ${shownModels.map(item => `<button type="button" class="nav-settings-add ${selectedModel?.key === item.key ? '' : 'secondary'}" onclick="setAiUsageModel('${navEscape(item.key)}')" style="margin:0;white-space:nowrap;">${navEscape(item.profileName || item.provider)} · ${navEscape(item.model)} · ${formatAiUsageNumber(item.totals?.tokens)}</button>`).join('')}
            ${selectedModel ? `
                <button type="button" class="nav-settings-add danger" onclick="clearSelectedModelAiUsage()" style="margin:0 0 0 auto;white-space:nowrap;font-size:12px;padding:3px 10px;height:28px;" title="${navEscape(navT('nav.ai.clearSelectedHint'))}">🗑 ${navEscape(navT('nav.ai.clearModelUsage'))}</button>
            ` : (models.length > 0 ? `
                <button type="button" class="nav-settings-add secondary" onclick="promptClearAllAiUsage()" style="margin:0 0 0 auto;white-space:nowrap;font-size:12px;padding:3px 10px;height:28px;" title="${navEscape(navT('nav.ai.clearAllHint'))}">🗑 ${navEscape(navT('nav.ai.clearAllModelUsage'))}…</button>
            ` : '')}
        </div>
        <div style="font-size:11px;color:#64748b;margin-bottom:8px;">${navEscape(navT('nav.ai.usageByModel'))}${Number(unclassified.tokens || 0) > 0 ? ` · ${navEscape(navT('nav.ai.usageLegacy'))} ${formatAiUsageNumber(unclassified.tokens)} Tokens` : ''}</div>
        <div class="nav-ai-usage-kpis">
            <div><span>${navEscape(navT('nav.ai.usageTokens'))}</span><strong>${formatAiUsageNumber(totals.tokens)}</strong><small>${Number(totals.tokens || 0).toLocaleString()} tokens</small></div>
            <div><span>${navEscape(navT('nav.ai.usageCostCny'))}</span><strong>¥${Number(totals.costCny || 0).toFixed(4)}</strong><small>${navEscape(navT('nav.ai.usageCostUsd'))} $${Number(totals.costUsd || 0).toFixed(4)}</small></div>
            <div><span>${navEscape(navT('nav.ai.usageRequests'))}</span><strong>${Number(totals.requests || 0).toLocaleString()}</strong><small>${navEscape(navT('nav.ai.usagePeriod'))} ${formatAiUsageNumber(period.tokens)} tokens</small></div>
        </div>
        <div class="nav-ai-usage-legend"><span class="tokens">Token</span><span class="cost">${navEscape(navT('nav.ai.costLegend'))}</span><b>${navEscape(navT('nav.ai.usagePeriod'))}：${formatAiUsageNumber(period.tokens)} Tokens · ¥${period.costCny.toFixed(4)}</b></div>
        <div class="nav-ai-chart-wrap">${buildAiUsageChart(series)}</div>
        ${models.length > 0 ? `
        <div class="nav-ai-usage-history" style="margin-top:12px;background:var(--v2-side, rgba(248,250,252,0.78));border:1px solid var(--v2-line, #e2e8f0);border-radius:10px;padding:10px 12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:7px;">
                <span style="font-size:12px;font-weight:600;color:var(--v2-ink, #334155);">${navEscape(navT('nav.ai.usageHistory'))} (${models.length})</span>
                <span style="font-size:11px;color:var(--v2-ink3, #64748b);">${navEscape(navT('nav.ai.usageHistoryHelp'))}</span>
            </div>
            <div style="display:flex;flex-direction:column;gap:5px;max-height:150px;overflow-y:auto;padding-right:2px;">
                ${models.map(item => {
                    const displayName = `${item.profileName || item.provider} · ${item.model}`;
                    return `
                    <div style="display:flex;align-items:center;justify-content:space-between;background:var(--v2-chip, #fff);border:1px solid var(--v2-line, #edf2f7);border-radius:8px;padding:5px 9px;font-size:12px;">
                        <div style="display:flex;align-items:center;gap:7px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                            <strong style="color:var(--v2-ink, #1e293b);">${navEscape(displayName)}</strong>${configured.size && !isConfigured(item) ? `<em style="font-style:normal;font-size:10.5px;color:var(--v2-ink3, #94a3b8);border:1px solid var(--v2-line, #e2e8f0);border-radius:8px;padding:0 6px;">${navEscape(navT('nav.ai.unconfigured'))}</em>` : ''}
                            <span style="color:var(--v2-ink3, #64748b);font-size:11px;">(${formatAiUsageNumber(item.totals?.tokens)} Tokens · ¥${Number(item.totals?.costCny || 0).toFixed(4)})</span>
                        </div>
                        <button type="button" class="nav-settings-add danger" onclick="clearSpecificModelUsage('${navEscape(item.key)}', '${navEscape(displayName)}', ${item.totals?.tokens || 0}, ${Number(item.totals?.costCny || 0).toFixed(4)})" style="margin:0;font-size:11px;padding:2px 8px;height:24px;line-height:20px;" title="${navEscape(navT('nav.ai.clearModelUsage'))}">🗑 ${navEscape(navT('nav.ai.clearModelUsage'))}</button>
                    </div>
                    `;
                }).join('')}
            </div>
        </div>
        ` : ''}
    `;
}

window.setAiUsageModel = function (key) {
    navState.aiUsageModelKey = key || 'all';
    if (navState.aiUsageData) renderAiUsageDashboard(navState.aiUsageData);
};

window.clearSpecificModelUsage = async function (key, displayName, tokens, costCny) {
    const confirmed = await showPlatformConfirm({
        title: navLocaleText('清空模型统计信息', 'Clear Model Statistics'),
        message: navLocaleText(
            `确定清空模型 “${displayName}” 的全部历史 Token 用量与计费统计吗？`,
            `Clear all historical token usage and cost statistics for “${displayName}”?`
        ),
        hint: navLocaleText(
            `当前累计：${formatAiUsageNumber(tokens)} Tokens，¥${costCny} 元。清空后不可恢复。`,
            `Current totals: ${formatAiUsageNumber(tokens)} Tokens, ¥${costCny}. This cannot be undone.`
        ),
        tone: 'danger',
        confirmText: navLocaleText('确认清空', 'Clear Statistics')
    });
    if (!confirmed) return;

    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = navT('nav.ai.clearingModel');
    try {
        const res = await fetch(`/api/ai-settings/usage?key=${encodeURIComponent(key)}`, {
            method: 'DELETE',
            headers: getAuthHeaderForNav()
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (navState.aiUsageModelKey === key) navState.aiUsageModelKey = 'all';
        if (indicator) indicator.textContent = `${navT('nav.ai.clearedModel', { name: displayName })}`;
        await loadAiUsageDashboard(navState.aiUsageDimension);
    } catch (err) {
        if (indicator) indicator.textContent = navT('nav.ai.clearFail') + err.message;
        showPlatformNotice({ title: navT('nav.dialog.error'), message: navT('nav.ai.clearStatsFail') + err.message, tone: 'error' });
    }
};

window.clearSelectedModelAiUsage = async function () {
    const models = Array.isArray(navState.aiUsageData?.models) ? navState.aiUsageData.models : [];
    const selected = models.find(item => item.key === navState.aiUsageModelKey);
    if (!selected) return;
    const displayName = `${selected.profileName || selected.provider} · ${selected.model}`;
    await clearSpecificModelUsage(selected.key, displayName, selected.totals?.tokens || 0, Number(selected.totals?.costCny || 0).toFixed(4));
};

window.promptClearAllAiUsage = async function () {
    const totals = navState.aiUsageData?.totals || {};
    const confirmed = await showPlatformConfirm({
        title: navLocaleText('清空全部模型统计信息', 'Clear All Models Statistics'),
        message: navLocaleText(
            '确定清空全部模型的历史 Token 用量与计费统计吗？',
            'Are you sure you want to clear historical token usage and cost statistics for ALL models?'
        ),
        hint: navLocaleText(
            `当前全部累计：${formatAiUsageNumber(totals.tokens)} Tokens，¥${Number(totals.costCny || 0).toFixed(4)} 元。清空后全部模型与每日图表都将归零，不可恢复。`,
            `Current all totals: ${formatAiUsageNumber(totals.tokens)} Tokens, ¥${Number(totals.costCny || 0).toFixed(4)}. Cannot be undone.`
        ),
        tone: 'danger',
        confirmText: navLocaleText('全部清空', 'Clear All')
    });
    if (!confirmed) return;

    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = navT('nav.ai.clearingAll');
    try {
        const res = await fetch('/api/ai-settings/usage?clearAll=true', {
            method: 'DELETE',
            headers: getAuthHeaderForNav()
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        navState.aiUsageModelKey = 'all';
        if (indicator) indicator.textContent = navT('nav.ai.clearedAll');
        await loadAiUsageDashboard(navState.aiUsageDimension);
    } catch (err) {
        if (indicator) indicator.textContent = navT('nav.ai.clearFail') + err.message;
        showPlatformNotice({ title: navT('nav.dialog.error'), message: navT('nav.ai.clearFail') + err.message, tone: 'error' });
    }
};

async function loadAiUsageDashboard(dimension = navState.aiUsageDimension || 'day') {
    navState.aiUsageDimension = ['day', 'week', 'month', 'year'].includes(dimension) ? dimension : 'day';
    document.querySelectorAll('[data-ai-usage-dimension]').forEach(button => button.classList.toggle('active', button.dataset.aiUsageDimension === navState.aiUsageDimension));
    const host = document.getElementById('navAiUsageBody');
    if (host) host.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.ai.usageLoading'))}</div>`;
    try {
        const expectedDimension = navState.aiUsageDimension;
        const res = await fetch(`/api/ai-settings/usage?dimension=${encodeURIComponent(expectedDimension)}`, { headers: getAuthHeaderForNav() });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (expectedDimension !== navState.aiUsageDimension) return;
        navState.aiUsageData = data;
        renderAiUsageDashboard(data);
    } catch (err) {
        if (host) host.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.ai.usageFail'))}${navEscape(err.message)}</div>`;
    }
}

window.setAiUsageDimension = function (dimension) {
    loadAiUsageDashboard(dimension);
};

window.toggleAiUsagePanel = function (event) {
    if (event && event.target && event.target.closest('.nav-ai-usage-dimensions')) return;
    navState.aiUsageExpanded = !navState.aiUsageExpanded;
    const panel = document.getElementById('navAiUsagePanel');
    if (!panel) return;
    const isExpanded = !!navState.aiUsageExpanded;
    panel.classList.toggle('is-expanded', isExpanded);
    panel.classList.toggle('is-collapsed', !isExpanded);

    const head = panel.querySelector('.nav-ai-usage-head');
    if (head) {
        head.title = navT(isExpanded ? 'nav.ai.usageCollapse' : 'nav.ai.usageExpand');
    }

    const chevron = panel.querySelector('.nav-ai-usage-chevron');
    if (chevron) {
        chevron.textContent = isExpanded ? '▾' : '▸';
    }

    const toggleBtn = document.getElementById('navAiUsageToggleBtn');
    if (toggleBtn) {
        toggleBtn.setAttribute('aria-expanded', String(isExpanded));
        toggleBtn.title = navT(isExpanded ? 'nav.ai.usageCollapse' : 'nav.ai.usageExpand');
        const textSpan = toggleBtn.querySelector('.nav-ai-usage-toggle-text');
        if (textSpan) textSpan.textContent = navT(isExpanded ? 'nav.ai.usageCollapse' : 'nav.ai.usageExpand');
        const arrowSpan = toggleBtn.querySelector('.nav-ai-usage-toggle-arrow');
        if (arrowSpan) arrowSpan.textContent = isExpanded ? '▴' : '▾';
    }

    const body = document.getElementById('navAiUsageBody');
    if (isExpanded) {
        if (!navState.aiUsageData) {
            loadAiUsageDashboard(navState.aiUsageDimension);
        } else if (body && !body.querySelector('.nav-ai-usage-kpis')) {
            renderAiUsageDashboard(navState.aiUsageData);
        }
    }
};

// 频道对接（WeLink 助理）设置页按需加载，逻辑在 shared/channel-settings.js
async function renderChannelSettings(content) {
    try {
        if (!window.ToolsChannelSettings) await loadNavLazyScript('./tp-static/frontend/js/shared/channel-settings.js', navLocaleText('无法加载频道对接组件', 'Channel settings component could not load'));
        await window.ToolsChannelSettings.render(content);
    } catch (error) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(error.message)}</div>`;
    }
}

// 智能体工具设置页（MCP 服务、工具清单）按需加载，逻辑在 shared/agent-tools-settings.js
async function renderAgentToolsSettings(content) {
    try {
        if (!window.ToolsAgentToolsSettings) await loadNavLazyScript('./tp-static/frontend/js/shared/agent-tools-settings.js', navLocaleText('无法加载智能体工具组件', 'Agent tools component could not load'));
        await window.ToolsAgentToolsSettings.render(content);
    } catch (error) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(error.message)}</div>`;
    }
}

// 保险箱设置页按需加载，逻辑在 shared/vault-settings.js
async function renderVaultSettings(content) {
    try {
        if (!window.ToolsVaultSettings) await loadNavLazyScript('./tp-static/frontend/js/shared/vault-settings.js', navLocaleText('无法加载保险箱组件', 'Vault component could not load'));
        await window.ToolsVaultSettings.render(content);
    } catch (error) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(error.message)}</div>`;
    }
}

// 硬件设备设置页按需加载，逻辑在 shared/device-settings.js
async function renderDeviceSettings(content) {
    try {
        if (!window.ToolsDeviceSettings) await loadNavLazyScript('./tp-static/frontend/js/shared/device-settings.js', navLocaleText('无法加载硬件设备组件', 'Device settings component could not load'));
        await window.ToolsDeviceSettings.render(content);
    } catch (error) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(error.message)}</div>`;
    }
}

// 平台推广设置页按需加载，逻辑在 shared/promotion-settings.js
async function renderPromotionSettings(content) {
    try {
        if (!window.ToolsPromotionSettings) await loadNavLazyScript('./tp-static/frontend/js/shared/promotion-settings.js', navLocaleText('无法加载平台推广组件', 'Promotion settings component could not load'));
        await window.ToolsPromotionSettings.render(content);
    } catch (error) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(error.message)}</div>`;
    }
}

function isHttpDomainUrl(rawUrl) {
    const value = String(rawUrl || '').trim();
    if (!/^http:\/\//i.test(value)) return false;
    try {
        const host = new URL(value).hostname.toLowerCase();
        if (!host || host === 'localhost' || host.endsWith('.local')) return false;
        if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || /^\[/.test(host)) return false;
        return host.includes('.');
    } catch (_) {
        return false;
    }
}

function normalizeZeroOneBaseUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
    let base = trimmed || 'http://models.ascend.huawei.com';
    if (!/^https?:\/\//i.test(base)) base = `http://${base}`;
    base = base.replace(/\/+$/, '').replace(/\/(?:chat\/completions|images\/generations)$/i, '').replace(/\/+$/, '');
    if (!/\/v\d+[a-z0-9]*$/i.test(base)) base = `${base}/v1`;
    return base;
}

function isBuiltInSampleAiProfile(profile) {
    if (!profile || profile.locked) return false;
    if (profile.category === 'image' || profile.category === 'video') return false;
    if (profile.id !== 'default' && profile.id !== 'default-profile') return false;
    if (profile.apiKeySource === 'stored' || profile.hasToken) return false;
    if (String(profile.apiBaseUrl || '').trim()) return false;
    const models = Array.isArray(profile.models) && profile.models.length ? profile.models : [profile.model].filter(Boolean);
    if (models.length > 1) return false;
    const modelName = models[0] || '';
    return !modelName || modelName === 'gemini-2.5-flash' || modelName === 'gpt-4o-mini';
}

function hasUserAddedAiModels(allProfiles = []) {
    const list = Array.isArray(allProfiles) ? allProfiles : [];
    if (!list.length) return false;
    const own = list.filter(p => !p.locked);
    if (!own.length) return false;
    if (own.length > 1) return true;
    return !isBuiltInSampleAiProfile(own[0]);
}

// 「01 平台接入」只在公司内网显示（后端按 WeLink 内网域名探测，外网也拒绝接入）；探测结果在本页缓存
function ensureZeroOneAvailability() {
    if (navState.aiQuickAvailable !== undefined || navState.aiQuickAvailabilityPending) return;
    navState.aiQuickAvailabilityPending = true;
    fetch('/api/ai-settings/quick-connect', { headers: getAuthHeaderForNav() })
        .then(res => (res.ok ? res.json() : { available: false }))
        .catch(() => ({ available: false }))
        .then(data => {
            navState.aiQuickAvailable = data.available === true;
            navState.aiQuickAvailabilityPending = false;
            const content = document.getElementById('navSettingsContent');
            if (content && (document.getElementById('navAiTestResult') || content.querySelector('.nav-ai-tab-empty'))) renderAiSettings(content);
        });
}

function renderZeroOneOnboardingCard({ hasOwnModels = false } = {}) {
    if (navState.aiQuickAvailable !== true) {
        ensureZeroOneAvailability();
        return '';
    }
    const showCard = !hasOwnModels || navState.aiQuickForceOpen === true;
    if (!showCard) {
        return `<div class="nav-ai-quick-collapsed-bar">
            <span>${navEscape(navLocaleText('需要快速接入 01 平台或一键重置/补齐文字、生图与视频默认模型？', 'Need quick 01 Platform setup for text, image & video models?'))}</span>
            <button type="button" class="nav-settings-add secondary" id="navAiQuickOpenBtn" onclick="toggleZeroOneQuickCard(true)">⚡ ${navEscape(navLocaleText('01平台接入', '01 Platform Setup'))}</button>
        </div>`;
    }
    const statusHtml = navState.aiQuickLastStatus
        ? `<div id="navAiQuickStatus" class="nav-ai-quick-status ${navEscape(navState.aiQuickLastStatus.tone || '')}" aria-live="polite">${navEscape(navState.aiQuickLastStatus.text || '')}${navState.aiQuickLastStatus.hint ? `<small>${navEscape(navState.aiQuickLastStatus.hint)}</small>` : ''}</div>`
        : `<div id="navAiQuickStatus" class="nav-ai-quick-status" aria-live="polite" hidden></div>`;
    return `
        <section class="nav-ai-quick-card" id="navAiQuickCard">
            ${!hasOwnModels ? `<div class="nav-ai-quick-guide-banner">${navEscape(navLocaleText('检测到当前仅含系统默认样例配置，尚未新增自定义模型：可直接接入「01平台」，一键自动完成全局文字、生图与视频 AI 模型配置（已有配置会原地更新，不会重复新建）。', 'No custom models added yet (only the built-in sample exists). Connect to 01 Platform below to configure global text, image, and video models automatically.'))}</div>` : ''}
            <div class="nav-ai-quick-head">
                <div class="nav-ai-quick-title">
                    <span class="nav-ai-quick-badge">01</span>
                    <strong>${navEscape(navLocaleText('01平台接入', '01 Platform Quick Connect'))}</strong>
                </div>
                <div class="nav-ai-quick-head-actions">
                    <button type="button" class="nav-settings-add" id="navAiQuickTestBtn" onclick="testZeroOneQuickConfig()">${navEscape(navLocaleText('测试连接', 'Test connection'))}</button>
                    ${hasOwnModels ? `<button type="button" class="nav-settings-add secondary" id="navAiQuickHideBtn" onclick="toggleZeroOneQuickCard(false)">${navEscape(navLocaleText('收起', 'Hide'))}</button>` : ''}
                </div>
            </div>
            <div class="nav-ai-quick-row">
                <label class="nav-ai-quick-token-label" for="navAiQuickToken">${navEscape(navLocaleText('API TOKEN · default 分组', 'API TOKEN · default group'))}</label>
                <div class="nav-ai-quick-input-group">
                    <input id="navAiQuickToken" type="${navState.aiQuickShowToken ? 'text' : 'password'}" class="nav-settings-input nav-ai-quick-token-input" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" value="${navEscape(navState.aiQuickDraftToken || '')}" placeholder="${navEscape(navLocaleText('粘贴 API Token（输入后自动测试连接）', 'Paste API Token (auto-tests after input)'))}" oninput="handleZeroOneTokenInput()" onpaste="setTimeout(handleZeroOneTokenInput, 20)" onkeydown="if(event.key==='Enter'){event.preventDefault();testZeroOneQuickConfig();}">
                    <button type="button" class="nav-ai-quick-eye" id="navAiQuickEyeBtn" aria-pressed="${navState.aiQuickShowToken ? 'true' : 'false'}" aria-label="${navEscape(navLocaleText('显示或隐藏 API Token', 'Show or hide API Token'))}" title="${navEscape(navLocaleText('显示/隐藏密钥', 'Show/Hide'))}" onclick="toggleZeroOneTokenVisibility()">👁</button>
                    <button type="button" class="nav-settings-add" id="navAiQuickSaveBtn" onclick="saveZeroOneQuickConfig()">${navEscape(navLocaleText('保存', 'Save'))}</button>
                    <button type="button" class="nav-settings-add secondary" id="navAiQuickClearBtn" onclick="clearZeroOneQuickConfig()">${navEscape(navLocaleText('清空', 'Clear'))}</button>
                </div>
            </div>
            <div class="nav-ai-quick-steps">
                <a href="http://models.ascend.huawei.com/sign-up?aff=KizX" target="_blank" rel="noopener noreferrer">${navEscape(navLocaleText('点这里注册', 'Sign up here'))}</a>
                <span>${navEscape(navLocaleText(' → 登录① 点击「API 密钥」② 创建 API 密钥，分组选 default③ 复制粘贴到上方', ' → Sign in ① Click “API Keys” ② Create API key in group “default” ③ Paste above'))}</span>
            </div>
            ${statusHtml}
            <div class="nav-ai-quick-url-row">
                <label for="navAiQuickBaseUrl">${navEscape(navLocaleText('平台地址', 'Platform URL'))}</label>
                <input id="navAiQuickBaseUrl" type="text" class="nav-settings-input" value="${navEscape(navState.aiQuickDraftBaseUrl || 'http://models.ascend.huawei.com')}" placeholder="http://models.ascend.huawei.com" oninput="navState.aiQuickDraftBaseUrl = this.value">
                <small>${navEscape(navLocaleText('平台地址填到域名即可，不用带 /v1（接口路径已内置；带了也会自动兼容）', 'Enter the platform domain only without /v1 (built in; trailing /v1 is also compatible)'))}</small>
            </div>
            <div class="nav-ai-quick-models-preview">
                <span>${navEscape(navLocaleText('保存后将自动配置并启用全局设置（已存在则原地更新不重复）：', 'Saving automatically configures & activates global settings without duplicates:'))}</span>
                <code>💬 qwen3.8-27b</code>
                <code>🎨 qwen-image-2.1</code>
                <code>🎬 minimax-h3</code>
            </div>
        </section>
    `;
}

// 外网免费模型快速接入：NVIDIA build.nvidia.com（OpenAI 兼容，注册即可拿免费 API Key，有调用频率限制）。
// 只接对话模型（NVIDIA 免费目录里没有 OpenAI 兼容的生图/视频接口）；内网显示 01 平台卡片时不显示它。
// 模型列表优先实时拉取 NVIDIA 官方 /v1/models 动态更新，离线或未拉取完成时使用下方保底列表。
const NVIDIA_QUICK = {
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    name: 'NVIDIA 免费模型',
    model: 'z-ai/glm-5.3-flash',
    models: [
        'z-ai/glm-5.3-flash',
        'moonshotai/kimi-k3.1-pro',
        'minimaxai/minimax-m3.1-flash',
        'qwen/qwen4-35b-a3b',
        'stepfun-ai/step-5-preview',
        'nvidia/nemotron-3.5-super-vl-120b-a12b',
        'nvidia/nemotron-3.5-lightning-30b-a3b',
        'nvidia/nemotron-3-ultra-550b-a55b'
    ]
};

function isNvidiaProfile(profile) {
    return /integrate\.api\.nvidia\.com/i.test(String(profile?.apiBaseUrl || ''));
}

function getOwnNvidiaChatProfile() {
    const profiles = Array.isArray(navState.aiSettings?.profiles) ? navState.aiSettings.profiles : [];
    return profiles.find(p => !p.locked && (p.category || 'chat') === 'chat' && isNvidiaProfile(p)) || null;
}

function getNvidiaPreviewModels() {
    const catalog = navState.aiNvCatalog;
    const mode = navState.aiNvSyncMode === 'all' ? 'all' : 'recommended';
    if (catalog && Array.isArray(catalog.chatModels) && catalog.chatModels.length) {
        return mode === 'all'
            ? catalog.chatModels
            : (Array.isArray(catalog.recommendedModels) && catalog.recommendedModels.length ? catalog.recommendedModels : catalog.chatModels.slice(0, 8));
    }
    return NVIDIA_QUICK.models;
}

function buildNvidiaQuickModelsPreviewHtml() {
    const catalog = navState.aiNvCatalog;
    const loading = Boolean(navState.aiNvCatalogLoading);
    const mode = navState.aiNvSyncMode === 'all' ? 'all' : 'recommended';
    const recCount = catalog?.recommendedModels?.length || NVIDIA_QUICK.models.length;
    const allChatCount = catalog?.chatModels?.length || 0;
    const list = getNvidiaPreviewModels();
    const working = String(navState.aiNvWorkingModel || '').trim();
    const summaryText = loading
        ? navLocaleText('正在拉取 NVIDIA 官方实时模型目录…', 'Fetching live NVIDIA official model catalog…')
        : (catalog && allChatCount > 0
            ? navLocaleText(
                `官方实时目录（${allChatCount} 个对话模型 / 共 ${catalog.allCount || allChatCount} 个），保存后自动动态同步并启用：`,
                `Live official catalog (${allChatCount} chat / ${catalog.allCount || allChatCount} total), synced & activated on save:`
            )
            : navLocaleText('保存后会按 NVIDIA 官方目录自动同步并启用一套对话模型（已接入则原地更新）：', 'Saving syncs & activates live official NVIDIA chat models (updates in place if connected):'));
    return `
        <div class="nav-ai-nv-preview-head">
            <span>${navEscape(summaryText)}</span>
            <div class="nav-ai-nv-preview-controls">
                <button type="button" class="nav-ai-nv-mode-btn ${mode === 'recommended' ? 'is-active' : ''}" onclick="setNvidiaSyncMode('recommended')">${navEscape(navLocaleText(`推荐主力 (${recCount})`, `Recommended (${recCount})`))}</button>
                <button type="button" class="nav-ai-nv-mode-btn ${mode === 'all' ? 'is-active' : ''}" onclick="setNvidiaSyncMode('all')">${navEscape(allChatCount ? navLocaleText(`全部官方 (${allChatCount})`, `All official (${allChatCount})`) : navLocaleText('全部官方', 'All official'))}</button>
                <button type="button" class="nav-ai-nv-mode-btn" onclick="loadNvidiaOfficialCatalog({ refresh: true })" ${loading ? 'disabled' : ''} title="${navEscape(navLocaleText('重新从 build.nvidia.com 拉取最新模型列表', 'Refresh live model list from NVIDIA'))}">↻ ${navEscape(navLocaleText('刷新目录', 'Refresh'))}</button>
            </div>
        </div>
        <div class="nav-ai-nv-preview-chips">
            ${list.map(m => {
                const shortName = m.split('/').pop();
                const isWinner = working && m === working;
                return `<code class="${isWinner ? 'is-verified' : ''}" title="${navEscape(m)}">${isWinner ? '✅ ' : '💬 '}${navEscape(shortName)}</code>`;
            }).join('')}
        </div>
    `;
}

function buildNvidiaProfileSyncBannerHtml(profile) {
    if (!profile || profile.locked || !isNvidiaProfile(profile)) return '';
    const loading = Boolean(navState.aiNvCatalogLoading);
    const syncedMsg = navState.aiNvLastSyncBanner;
    if (syncedMsg && syncedMsg.profileId === profile.id) {
        return `<div class="nav-ai-nv-sync-banner ${navEscape(syncedMsg.tone || 'ok')}">
            <span>${navEscape(syncedMsg.text)}</span>
        </div>`;
    }
    const catalog = navState.aiNvCatalog;
    if (loading && !catalog) {
        return `<div class="nav-ai-nv-sync-banner muted"><span>${navEscape(navLocaleText('正在检查 NVIDIA 官方最新模型目录…', 'Checking NVIDIA live official model catalog…'))}</span></div>`;
    }
    if (!catalog || !Array.isArray(catalog.chatModels) || !catalog.chatModels.length) {
        const errText = navState.aiNvCatalogError;
        if (!errText) return '';
        return `<div class="nav-ai-nv-sync-banner warn"><span>${navEscape(errText)}</span></div>`;
    }
    const current = getNavAiEditingModels();
    const currentSet = new Set(current);
    const officialSet = new Set(catalog.chatModels);
    const removed = current.filter(m => !officialSet.has(m));
    const recAdded = (catalog.recommendedModels || []).filter(m => !currentSet.has(m));
    const allAdded = catalog.chatModels.filter(m => !currentSet.has(m));
    if (removed.length > 0 || recAdded.length > 0) {
        const parts = [];
        if (recAdded.length) parts.push(navLocaleText(`新增 ${recAdded.length} 个官方主力模型`, `${recAdded.length} new recommended`));
        if (removed.length) parts.push(navLocaleText(`清理 ${removed.length} 个已下线模型`, `${removed.length} deprecated`));
        return `<div class="nav-ai-nv-sync-banner info">
            <span>${navEscape(navLocaleText(`NVIDIA 官方目录有更新（共 ${catalog.chatModels.length} 个对话模型）：可${parts.join('、')}`, `NVIDIA official catalog updated (${catalog.chatModels.length} chat models): ${parts.join(', ')}`))}</span>
            <button type="button" class="nav-ai-nv-inline-btn" onclick="syncCurrentNvidiaProfile('recommended')">${navEscape(navLocaleText('一键同步', 'Sync now'))}</button>
        </div>`;
    }
    return `<div class="nav-ai-nv-sync-banner muted">
        <span>${navEscape(navLocaleText(
            `已同步 NVIDIA 官方主力模型（官方共 ${catalog.chatModels.length} 个对话模型${allAdded.length ? `，另有 ${allAdded.length} 个可选` : ''}）`,
            `Up to date with NVIDIA recommended models (${catalog.chatModels.length} official chat models total)`
        ))}</span>
    </div>`;
}

function updateNvidiaDatalistOptions() {
    const dl = document.getElementById('navAiModelOptions');
    const catalog = navState.aiNvCatalog;
    const profile = currentAiProfile();
    const urlInputVal = document.getElementById('navAiApiBaseUrl')?.value || profile?.apiBaseUrl || '';
    if (!dl || !catalog?.chatModels?.length || !isNvidiaProfile({ apiBaseUrl: urlInputVal })) return;
    dl.innerHTML = catalog.chatModels.map(m => `<option value="${navEscape(m)}"></option>`).join('');
}

function refreshNvidiaCatalogUi() {
    const previewEl = document.getElementById('navAiNvModelsPreview');
    if (previewEl) {
        previewEl.innerHTML = buildNvidiaQuickModelsPreviewHtml();
    }
    const bannerEl = document.getElementById('navAiNvSyncBanner');
    const profile = currentAiProfile();
    if (bannerEl && profile) {
        const html = buildNvidiaProfileSyncBannerHtml(profile);
        bannerEl.innerHTML = html;
        bannerEl.hidden = !html;
    }
    updateNvidiaDatalistOptions();
}

window.setNvidiaSyncMode = function (mode) {
    navState.aiNvSyncMode = mode === 'all' ? 'all' : 'recommended';
    refreshNvidiaCatalogUi();
};

window.loadNvidiaOfficialCatalog = async function ({ refresh = false, profileId = '' } = {}) {
    if (navState.aiNvCatalogLoading && !refresh) return navState.aiNvCatalog || null;
    navState.aiNvCatalogLoading = true;
    navState.aiNvCatalogError = '';
    refreshNvidiaCatalogUi();
    try {
        const params = new URLSearchParams();
        if (refresh) params.set('refresh', '1');
        if (profileId) params.set('profileId', profileId);
        const query = params.toString();
        const res = await fetch(`/api/ai-settings/nvidia/models${query ? `?${query}` : ''}`, {
            headers: { ...getAuthHeaderForNav() }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        navState.aiNvCatalog = data;
        navState.aiNvCatalogError = '';
        return data;
    } catch (e) {
        navState.aiNvCatalogError = navLocaleText(`暂未拉取到 NVIDIA 官方目录：${e.message}`, `Failed to load NVIDIA official catalog: ${e.message}`);
        return null;
    } finally {
        navState.aiNvCatalogLoading = false;
        refreshNvidiaCatalogUi();
    }
};

function renderNvidiaQuickCard({ hasChatModels = false } = {}) {
    if (navState.aiQuickAvailable !== false) return ''; // 探测中或内网（内网用 01 平台）
    const connectedProfile = getOwnNvidiaChatProfile();
    const connected = Boolean(connectedProfile);
    const showCard = navState.aiNvForceOpen === true || (!hasChatModels && !connected);
    if (!showCard) {
        return `<div class="nav-ai-quick-collapsed-bar">
            <span>${navEscape(connected
                ? navLocaleText('已接入 NVIDIA 免费模型，可在这里更换 API Key 或按官方最新目录一键同步模型。', 'NVIDIA free models connected; update the API key or sync latest official models here.')
                : navLocaleText('没有现成的模型？可以一键接入 NVIDIA 免费对话模型（自动跟进官方最新模型）。', 'No model yet? Connect NVIDIA free chat models with automatic official catalog sync.'))}</span>
            <button type="button" class="nav-settings-add secondary" onclick="toggleNvidiaQuickCard(true)">⚡ ${navEscape(navLocaleText('免费模型接入', 'Free model setup'))}</button>
        </div>`;
    }
    const st = navState.aiNvLastStatus;
    const statusHtml = st
        ? `<div id="navAiNvStatus" class="nav-ai-quick-status ${navEscape(st.tone || '')}" aria-live="polite">${navEscape(st.text || '')}${st.hint ? `<small>${navEscape(st.hint)}</small>` : ''}</div>`
        : `<div id="navAiNvStatus" class="nav-ai-quick-status" aria-live="polite" hidden></div>`;
    const keyPlaceholder = connectedProfile?.maskedApiKey
        ? `${navLocaleText('留空保留已保存 Key（', 'Leave blank to keep saved key (')}${connectedProfile.maskedApiKey}${navLocaleText('），或粘贴新 Key', '), or paste a new key')}`
        : navLocaleText('粘贴 nvapi- 开头的 API Key', 'Paste your nvapi- API key');
    return `
        <section class="nav-ai-quick-card" id="navAiNvCard">
            ${!hasChatModels ? `<div class="nav-ai-quick-guide-banner">${navEscape(navLocaleText('当前团队还没有可用的对话模型。可以联系超级管理员分配公共模型，或者用下面的 NVIDIA 免费额度自己接入（几分钟就能拿到 Key）。', 'This team has no chat model yet. Ask the super admin to share a public model, or connect NVIDIA free models below (a key takes a few minutes).'))}</div>` : ''}
            <div class="nav-ai-quick-head">
                <div class="nav-ai-quick-title">
                    <span class="nav-ai-quick-badge">N</span>
                    <strong>${navEscape(navLocaleText('NVIDIA 免费模型接入', 'NVIDIA Free Models'))}</strong>
                </div>
                <div class="nav-ai-quick-head-actions">
                    <button type="button" class="nav-settings-add" id="navAiNvTestBtn" onclick="testNvidiaQuickConfig()">${navEscape(navLocaleText('测试连接', 'Test connection'))}</button>
                    ${hasChatModels ? `<button type="button" class="nav-settings-add secondary" onclick="toggleNvidiaQuickCard(false)">${navEscape(navLocaleText('收起', 'Hide'))}</button>` : ''}
                </div>
            </div>
            <div class="nav-ai-quick-row">
                <label class="nav-ai-quick-token-label" for="navAiNvToken">API KEY · nvapi-…</label>
                <div class="nav-ai-quick-input-group">
                    <input id="navAiNvToken" type="password" class="nav-settings-input nav-ai-quick-token-input" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" value="${navEscape(navState.aiNvDraftToken || '')}" placeholder="${navEscape(keyPlaceholder)}" oninput="navState.aiNvDraftToken = this.value.trim()" onkeydown="if(event.key==='Enter'){event.preventDefault();testNvidiaQuickConfig();}">
                    <button type="button" class="nav-settings-add" id="navAiNvSaveBtn" onclick="saveNvidiaQuickConfig()">${navEscape(navLocaleText('保存并同步', 'Save & sync'))}</button>
                </div>
            </div>
            <div class="nav-ai-quick-steps">
                <a href="https://build.nvidia.com/settings/api-keys" target="_blank" rel="noopener noreferrer">${navEscape(navLocaleText('打开 build.nvidia.com', 'Open build.nvidia.com'))}</a>
                <span>${navEscape(navLocaleText(' → ① 用邮箱注册/登录 NVIDIA 账号 ② 点「Generate API Key」③ 复制 nvapi- 开头的 Key 粘贴到上方。免费使用，但有每分钟调用次数限制，适合试用和小团队。', ' → ① Sign up / sign in with email ② Click “Generate API Key” ③ Paste the nvapi- key above. Free with per-minute rate limits; good for trials and small teams.'))}</span>
            </div>
            ${statusHtml}
            <div id="navAiNvModelsPreview" class="nav-ai-quick-models-preview nav-ai-nv-models-preview">
                ${buildNvidiaQuickModelsPreviewHtml()}
            </div>
            <small class="nav-settings-help">${navEscape(navLocaleText('生图和视频模型 NVIDIA 免费目录里没有，需要的话在「丹青」「光影」里自行新建。', 'NVIDIA’s free catalog has no image/video models; add those yourself under the image and video tabs.'))}</small>
        </section>
    `;
}

function renderNvidiaQuickStatus(tone, text, hint = '') {
    navState.aiNvLastStatus = tone ? { tone, text, hint } : null;
    const el = document.getElementById('navAiNvStatus');
    if (!el) return;
    el.hidden = !tone;
    el.className = `nav-ai-quick-status ${tone || ''}`;
    el.innerHTML = tone ? `${navEscape(text)}${hint ? `<small>${navEscape(hint)}</small>` : ''}` : '';
}

window.toggleNvidiaQuickCard = function (open) {
    navState.aiNvForceOpen = Boolean(open);
    if (!open) navState.aiNvLastStatus = null;
    renderAiSettings(document.getElementById('navSettingsContent'));
};

function readNvidiaToken() {
    const input = document.getElementById('navAiNvToken');
    const token = (input ? input.value : navState.aiNvDraftToken || '').trim();
    navState.aiNvDraftToken = token;
    return token;
}

window.testNvidiaQuickConfig = async function () {
    const token = readNvidiaToken();
    const existing = getOwnNvidiaChatProfile();
    if (token.length < 12 && !existing?.hasToken) {
        renderNvidiaQuickStatus('fail', navLocaleText('请先粘贴完整的 NVIDIA API Key（nvapi- 开头）。', 'Paste the full NVIDIA API key (starts with nvapi-).'));
        return false;
    }
    const testBtn = document.getElementById('navAiNvTestBtn');
    if (testBtn) testBtn.disabled = true;
    renderNvidiaQuickStatus(
        'testing',
        navLocaleText('正在拉取 NVIDIA 官方最新模型目录，并并发探测响应最快的可用模型…', 'Fetching live NVIDIA catalog & probing fastest available models…')
    );
    const payload = {
        apiBaseUrl: NVIDIA_QUICK.baseUrl,
        verifySsl: true,
        ...(token.length >= 12 ? { apiKey: token } : { profileId: existing.id })
    };
    try {
        const { res, data, rawText } = await runSingleAiTestRequest('/api/ai-settings/nvidia/test', payload);
        if (Array.isArray(data.chatModels) && data.chatModels.length) {
            navState.aiNvCatalog = {
                baseUrl: NVIDIA_QUICK.baseUrl,
                fetchedAt: data.fetchedAt || new Date().toISOString(),
                allCount: data.officialCount || data.chatModels.length,
                chatModels: data.chatModels,
                recommendedModels: data.recommendedModels || data.chatModels.slice(0, 8)
            };
        }
        if (!res.ok || !data.success) {
            navState.aiNvWorkingModel = '';
            refreshNvidiaCatalogUi();
            const msg = data.error || buildAiTestHttpError(res, data, rawText, payload, Date.now()).message;
            renderNvidiaQuickStatus('fail', `${navLocaleText('连接测试失败：', 'Connection test failed: ')}${msg}`, data.hint || '');
            return false;
        }
        navState.aiNvWorkingModel = data.workingModel || '';
        refreshNvidiaCatalogUi();
        const shortWinner = String(data.workingModel || '').split('/').pop() || data.workingModel;
        const modelCount = Array.isArray(data.chatModels) ? data.chatModels.length : 0;
        renderNvidiaQuickStatus(
            'ok',
            navLocaleText(
                `连接成功 · ${shortWinner} 响应正常（${data.durationMs || 0}ms），已获取 ${modelCount} 个官方对话模型`,
                `Connected · ${shortWinner} replied in ${data.durationMs || 0}ms (${modelCount} live chat models)`
            ),
            navLocaleText('点击「保存并同步」即可自动启用官方最新模型列表（优先将刚验证通过的快速模型设为默认）。', 'Click Save & sync to activate the latest official models (with the verified model as default).')
        );
        return true;
    } catch (e) {
        renderNvidiaQuickStatus('fail', `${navLocaleText('连接测试失败：', 'Connection test failed: ')}${e.message}`);
        return false;
    } finally {
        if (testBtn) testBtn.disabled = false;
    }
};

window.saveNvidiaQuickConfig = async function () {
    const token = readNvidiaToken();
    const existing = getOwnNvidiaChatProfile();
    if (token.length < 12 && !existing?.hasToken) {
        renderNvidiaQuickStatus('fail', navLocaleText('请先粘贴完整的 NVIDIA API Key（nvapi- 开头）。', 'Paste the full NVIDIA API key (starts with nvapi-).'));
        return;
    }
    const saveBtn = document.getElementById('navAiNvSaveBtn');
    if (saveBtn) saveBtn.disabled = true;
    clearTimeout(navState.aiSaveTimer);
    try {
        renderNvidiaQuickStatus('testing', navLocaleText('正在同步 NVIDIA 官方最新模型并启用…', 'Syncing live NVIDIA models & activating…'));
        const mode = navState.aiNvSyncMode === 'all' ? 'all' : 'recommended';
        const resData = await requestAiProfile('/api/ai-settings/nvidia/sync', {
            method: 'POST',
            body: JSON.stringify({
                apiBaseUrl: NVIDIA_QUICK.baseUrl,
                mode,
                activate: true,
                fromQuickCard: true,
                preferredDefault: navState.aiNvWorkingModel || '',
                ...(token.length >= 12 ? { apiKey: token } : (existing ? { profileId: existing.id } : {}))
            })
        });
        const synced = resData.synced || null;
        navState.aiSettings = resData;
        navState.currentEditingModels = null;
        navState.aiCategory = 'chat';
        navState.aiSelectedProfileId = resData?.activeProfileId || null;
        navState.aiNvForceOpen = false;
        navState.aiNvDraftToken = '';
        navState.aiNvLastStatus = null;
        navState.aiNvWorkingModel = '';
        if (synced && navState.aiSelectedProfileId) {
            navState.aiNvLastSyncBanner = {
                profileId: navState.aiSelectedProfileId,
                tone: 'ok',
                text: navLocaleText(
                    `已按 NVIDIA 官方目录同步 ${synced.models?.length || 0} 个模型（默认：${synced.model || '-'}）`,
                    `Synced ${synced.models?.length || 0} official NVIDIA models (default: ${synced.model || '-'})`
                )
            };
        }
        const indicator = document.getElementById('navSettingsSaveState');
        if (indicator) {
            indicator.textContent = synced
                ? navLocaleText(`已同步 ${synced.models?.length || 0} 个 NVIDIA 官方模型`, `Synced ${synced.models?.length || 0} NVIDIA models`)
                : navT('nav.ai.saved');
        }
        await renderAiSettings(document.getElementById('navSettingsContent'));
    } catch (e) {
        renderNvidiaQuickStatus('fail', `${navLocaleText('保存失败：', 'Save failed: ')}${e.message}`);
    } finally {
        if (saveBtn) saveBtn.disabled = false;
    }
};

window.syncCurrentNvidiaProfile = async function (mode = 'recommended') {
    const profile = currentAiProfile();
    if (!profile || profile.locked) return;
    const urlInput = document.getElementById('navAiApiBaseUrl');
    const apiBaseUrl = String(urlInput?.value || profile.apiBaseUrl || '').trim();
    if (!isNvidiaProfile({ apiBaseUrl })) return;
    const indicator = document.getElementById('navSettingsSaveState');
    const bannerEl = document.getElementById('navAiNvSyncBanner');
    if (bannerEl) {
        bannerEl.hidden = false;
        bannerEl.innerHTML = `<div class="nav-ai-nv-sync-banner muted"><span>${navEscape(navLocaleText('正在从 NVIDIA 官方拉取最新目录并同步模型列表…', 'Syncing models from NVIDIA official catalog…'))}</span></div>`;
    }
    try {
        clearTimeout(navState.aiSaveTimer);
        const tokenInput = document.getElementById('navAiApiKey');
        const draftKey = tokenInput ? tokenInput.value.trim() : '';
        const resData = await requestAiProfile('/api/ai-settings/nvidia/sync', {
            method: 'POST',
            body: JSON.stringify({
                profileId: profile.id,
                apiBaseUrl,
                mode: mode === 'all' ? 'all' : 'recommended',
                ...(draftKey.length >= 12 ? { apiKey: draftKey } : {})
            })
        });
        const synced = resData.synced || {};
        navState.aiSettings = resData;
        navState.currentEditingModels = null;
        navState.aiSelectedProfileId = profile.id;
        navState.aiNvCatalog = {
            ...(navState.aiNvCatalog || {}),
            fetchedAt: synced.fetchedAt || new Date().toISOString()
        };
        const addedCount = Array.isArray(synced.added) ? synced.added.length : 0;
        const removedCount = Array.isArray(synced.removed) ? synced.removed.length : 0;
        navState.aiNvLastSyncBanner = {
            profileId: profile.id,
            tone: 'ok',
            text: navLocaleText(
                `✅ 已同步 NVIDIA 官方目录：新增 ${addedCount} 个、清理下线 ${removedCount} 个，当前共 ${synced.models?.length || 0} 个模型（官方对话模型共 ${synced.chatModelCount || 0} 个）`,
                `Synced with NVIDIA catalog: +${addedCount} added, -${removedCount} deprecated, ${synced.models?.length || 0} active (${synced.chatModelCount || 0} official chat models)`
            )
        };
        if (indicator) indicator.textContent = navLocaleText('NVIDIA 官方模型已同步', 'NVIDIA models synced');
        await renderAiSettings(document.getElementById('navSettingsContent'));
    } catch (e) {
        navState.aiNvLastSyncBanner = {
            profileId: profile.id,
            tone: 'warn',
            text: navLocaleText(`同步失败：${e.message}`, `Sync failed: ${e.message}`)
        };
        refreshNvidiaCatalogUi();
        if (indicator) indicator.textContent = navLocaleText(`同步失败：${e.message}`, `Sync failed: ${e.message}`);
    }
};

async function renderAiSettings(content) {
    content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.ai.empty'))}</div>`;
    try {
        const settingsStore = await fetchAiSettingsForNav();
        const allProfiles = Array.isArray(settingsStore.profiles) ? settingsStore.profiles : [];
        const hasOwnModels = hasUserAddedAiModels(allProfiles);
        // Three categories as tabs: 文心 (chat), 丹青 (image), and 光影 (video); each lists, creates and activates its own.
        const picked = allProfiles.find(item => item.id === navState.aiSelectedProfileId);
        const category = navState.aiCategory || picked?.category || 'chat';
        navState.aiCategory = category;
        const profiles = allProfiles.filter(item => (item.category || 'chat') === category);
        const settings = profiles.find(item => item.id === navState.aiSelectedProfileId) || profiles.find(item => item.isActive) || profiles[0] || null;
        if (settings) navState.aiSelectedProfileId = settings.id;
        const isImage = category === 'image';
        const isVideo = category === 'video';
        const isMedia = isImage || isVideo;
        const isActiveProfile = !!settings?.isActive;
        const isUsageExpanded = !!navState.aiUsageExpanded;
        // 公共模型（超级管理员分配给所有团队）在团队里只读；超级管理员在自己的空间里可勾选「分配给所有团队」
        const lockedProfile = !!settings?.locked;
        const canShare = isNavSuperAdmin() && !navState.viewingTeam;
        const chatCount = allProfiles.filter(item => (item.category || 'chat') === 'chat').length;
        const imageCount = allProfiles.filter(item => item.category === 'image').length;
        const videoCount = allProfiles.filter(item => item.category === 'video').length;
        const tabs = `<div class="nav-ai-tabs" role="tablist" aria-label="${navEscape(navT('nav.ai.categoryLabel'))}">
            <button type="button" role="tab" class="nav-ai-tab ${category === 'chat' ? 'is-active' : ''}" aria-selected="${category === 'chat'}" onclick="switchAiCategory('chat')"><span class="nav-ai-tab-icon">${navEscape(navT('nav.ai.chatIcon'))}</span><span><b>${navEscape(navT('nav.ai.chatTitle'))}</b><small>${navEscape(navT('nav.ai.chatSummary', { count: chatCount }))}</small></span></button>
            <button type="button" role="tab" class="nav-ai-tab ${isImage ? 'is-active' : ''}" aria-selected="${isImage}" onclick="switchAiCategory('image')"><span class="nav-ai-tab-icon">${navEscape(navT('nav.ai.imageIcon'))}</span><span><b>${navEscape(navT('nav.ai.imageTitle'))}</b><small>${navEscape(navT('nav.ai.imageSummary', { count: imageCount }))}</small></span></button>
            <button type="button" role="tab" class="nav-ai-tab ${isVideo ? 'is-active' : ''}" aria-selected="${isVideo}" onclick="switchAiCategory('video')"><span class="nav-ai-tab-icon">${navEscape(navT('nav.ai.videoIcon'))}</span><span><b>${navEscape(navT('nav.ai.videoTitle'))}</b><small>${navEscape(navT('nav.ai.videoSummary', { count: videoCount }))}</small></span></button>
        </div>`;
        const quickCardHtml = renderZeroOneOnboardingCard({ hasOwnModels }) + renderNvidiaQuickCard({ hasChatModels: chatCount > 0 });
        if (!settings) {
            const emptyKey = isVideo ? 'video' : (isImage ? 'image' : 'chat');
            const emptyTitle = navT(`nav.ai.${emptyKey}Empty`);
            const emptyHelp = navT(`nav.ai.${emptyKey}EmptyHelp`);
            const emptyNew = navT(`nav.ai.${emptyKey}New`);
            // 团队成员（非超级管理员）找不到模型时，提示可以找超级管理员分配公共模型
            const askAdmin = !isNavSuperAdmin() || navState.viewingTeam ? `<span>${navEscape(navT('nav.ai.emptyAskAdmin'))}</span>` : '';
            content.innerHTML = `${tabs}${quickCardHtml}<div class="nav-ai-tab-empty"><strong>${navEscape(emptyTitle)}</strong><span>${navEscape(emptyHelp)}</span>${askAdmin}<button type="button" class="nav-settings-add" onclick="createAiProfile()">${navEscape(emptyNew)}</button></div>`;
            if (document.getElementById('navAiNvCard')) {
                if (navState.aiNvCatalog) refreshNvidiaCatalogUi();
                else loadNvidiaOfficialCatalog({ refresh: false });
            }
            return;
        }
        const effectiveAuthMode = resolveAiAuthModeForUi(settings);
        const tokenPlaceholder = settings.maskedApiKey
            ? `${navT('nav.ai.plhKeep')}${settings.maskedApiKey}`
            : (effectiveAuthMode === 'none' ? navT('nav.ai.plhTokenNone') : navT('nav.ai.plhToken'));
        const catHelp = isVideo ? navT('nav.ai.videoHelp') : (isImage ? navT('nav.ai.imageHelp') : navEscape(navT('nav.ai.help')));
        const catProfilesTitle = isVideo ? navT('nav.ai.videoProfiles') : (isImage ? navT('nav.ai.imageProfiles') : navT('nav.ai.chatProfiles'));
        const catProfilesHelp = isVideo ? navT('nav.ai.videoProfilesHelp') : (isImage ? navT('nav.ai.imageProfilesHelp') : navT('nav.ai.chatProfilesHelp'));
        const activeBtnText = isActiveProfile
            ? (isVideo ? navT('nav.ai.videoActive') : (isImage ? navT('nav.ai.imageActive') : navT('nav.ai.chatActive')))
            : (isVideo ? navT('nav.ai.videoActivate') : (isImage ? navT('nav.ai.imageActivate') : navT('nav.ai.chatActivate')));
        const activeStatusText = isActiveProfile
            ? (isVideo ? navT('nav.ai.videoStatus') : (isImage ? navT('nav.ai.imageStatus') : navT('nav.ai.chatStatus')))
            : navT('nav.ai.inactiveStatus');
        content.innerHTML = `
            ${tabs}
            ${quickCardHtml}
            <div class="nav-settings-help">${catHelp}</div>
            <section class="nav-ai-profile-panel">
                <div class="nav-ai-profile-head">
                    <div>
                        <strong>${catProfilesTitle}</strong>
                        <span>${catProfilesHelp}</span>
                    </div>
                    <div class="nav-ai-profile-head-actions">
                        <button type="button" class="nav-settings-add" onclick="createAiProfile()">${navEscape(navT('nav.ai.profileNew'))}</button>
                        <button type="button" class="nav-settings-add secondary" onclick="cloneAiProfile()">${navEscape(navT('nav.ai.profileClone'))}</button>
                    </div>
                </div>
                <div class="nav-ai-profile-list">
                    ${profiles.map(profile => {
                        const profileModels = Array.isArray(profile.models) && profile.models.length
                            ? profile.models
                            : [profile.model].filter(Boolean);
                        const countStr = profileModels.length > 1 ? ` · ${profileModels.length}个模型` : ` · ${profile.model}`;
                        return `
                        <button type="button" class="nav-ai-profile-card ${profile.id === settings.id ? 'selected' : ''} ${profile.isActive ? 'active' : ''}" onclick="selectAiProfile('${navEscape(profile.id)}')">
                            <span class="nav-ai-profile-card-top"><b>${navEscape(profile.name)}</b>${profile.isActive ? `<em>${navEscape(navT('nav.ai.profileActive'))}</em>` : ''}${profile.shared ? `<em title="${navEscape(profile.locked ? navLocaleText('超级管理员提供的公共模型，只读', 'Public model from the super admin (read-only)') : navLocaleText('已分配给所有团队', 'Shared with all teams'))}">${navEscape(profile.locked ? navLocaleText('公共', 'Public') : navLocaleText('已共享', 'Shared'))}</em>` : ''}</span>
                            <span>${navEscape(profile.provider)}${navEscape(countStr)}${profile.authMode && profile.authMode !== 'bearer' ? ` · ${navEscape(profile.authMode)}` : (profile.provider === 'anthropic' || /claude/i.test(profile.model) ? ` · ${profile.anthropicAuthType === 'ANTHROPIC_API_KEY' ? 'x-api-key' : 'bearer'}` : '')}</span>
                            <div class="nav-ai-card-models">${profileModels.map(m => `<span class="nav-ai-model-tag${m === profile.model ? ' is-primary' : ''}${(profile.disabledModels || []).includes(m) ? ' is-off' : ''}">${navEscape(m)}</span>`).join('')}</div>
                            <small class="${profile.keyLooksValid ? 'ready' : ''}">${profile.authMode === 'none' && !profile.maskedApiKey ? navEscape(navT('nav.ai.authNoneBadge')) : (profile.keyLooksValid ? navT('nav.ai.tokenReady') : navT('nav.ai.tokenNotReady'))}</small>
                        </button>
                    `;}).join('')}
                </div>
                ${isMedia ? '' : `<label class="nav-settings-check nav-ai-autoswitch-check" style="margin-top:8px;padding:9px 10px;border:1px solid var(--v2-line, rgba(129,140,248,.24));border-radius:10px;background:var(--v2-chip, rgba(255,255,255,.68));display:flex;align-items:center;gap:8px;color:var(--v2-ink, inherit);">
                    <input id="navAiAutoSwitch" type="checkbox" ${settingsStore.autoSwitchEnabled ? 'checked' : ''} onchange="scheduleAiSettingsSave()">
                    <span><b>${navEscape(navT('nav.ai.autoSwitch'))}</b><small style="display:block;margin-top:2px;color:var(--v2-ink3, #64748b);font-weight:500;">${navEscape(navT('nav.ai.autoSwitchHelp'))}</small></span>
                </label>`}
                <div class="nav-ai-profile-toolbar">
                    <label>
                        <span>${navEscape(navT('nav.ai.profileName'))}</span>
                        <input id="navAiProfileName" class="nav-settings-input" maxlength="60" value="${navEscape(settings.name || navT('nav.ai.profileDefault'))}" oninput="scheduleAiSettingsSave()" ${lockedProfile ? 'disabled' : ''}>
                    </label>
                    <div>
                        <button type="button" class="nav-settings-add" onclick="testAiSettingsNow()">${navEscape(navT('nav.ai.testConnection'))}</button>
                        <button type="button" class="nav-settings-add activate" onclick="activateAiProfile()" ${isActiveProfile ? 'disabled' : ''}>${activeBtnText}</button>
                        ${lockedProfile ? '' : `<button type="button" class="nav-settings-add danger" onclick="deleteAiProfile()" ${!isMedia && profiles.length <= 1 ? 'disabled' : ''}>${navEscape(navT('nav.ai.profileDelete'))}</button>`}
                    </div>
                </div>
                ${canShare ? `<label class="nav-settings-check" style="margin-top:8px;display:flex;align-items:center;gap:8px">
                    <input id="navAiShared" type="checkbox" ${settings.shared ? 'checked' : ''} onchange="scheduleAiSettingsSave()">
                    <span><b>${navEscape(navLocaleText('分配给所有团队', 'Share with all teams'))}</b><small style="display:block;color:var(--v2-ink3, #64748b)">${navEscape(navLocaleText('勾选后每个团队都能看到并使用这个模型，但不能修改、删除，也看不到 API Key；团队没有自己的模型时默认用它。', 'Every team can see and use this model but cannot edit or delete it or see its API key; teams without their own model use it by default.'))}</small></span>
                </label>` : ''}
                ${lockedProfile ? `<div class="nav-settings-help" style="margin-top:8px">${navEscape(navLocaleText('这是超级管理员提供的公共模型：可以选用、测试连通性，但不能修改或删除。需要别的模型可以点「新建」添加团队自己的配置。', 'This public model is provided by the super admin: you can use and test it but not edit or delete it. Click New to add your team’s own model.'))}</div>` : ''}
            </section>
            ${isMedia ? '' : `<p class="nav-settings-help">${navEscape(navT('nav.ai.modelIdentityHelp'))}</p>`}
            <div class="nav-ai-status">
                <span>${activeStatusText}</span>
                <span>${navEscape(navT('nav.ai.sourcePrefix'))}${navEscape(sourceLabelForAiSettings(settings.apiKeySource))}</span>
                <span class="${settings.hasApiKey && !settings.keyLooksValid ? 'warning' : ''}">${navEscape(keyHealthLabelForAiSettings(settings))}</span>
            </div>
            <section id="navAiUsagePanel" class="nav-ai-usage-panel ${isUsageExpanded ? 'is-expanded' : 'is-collapsed'}">
                <div class="nav-ai-usage-head" onclick="toggleAiUsagePanel(event)" title="${navEscape(navT(isUsageExpanded ? 'nav.ai.usageCollapse' : 'nav.ai.usageExpand'))}">
                    <div>
                        <div class="nav-ai-usage-title-row">
                            <span class="nav-ai-usage-chevron" aria-hidden="true">${isUsageExpanded ? '▾' : '▸'}</span>
                            <strong>${navEscape(navT('nav.ai.usageTitle'))}</strong>
                        </div>
                        <span>${navEscape(navT('nav.ai.usageHelp'))}</span>
                    </div>
                    <div class="nav-ai-usage-head-actions">
                        <div class="nav-ai-usage-dimensions" onclick="event.stopPropagation()">
                            <button type="button" data-ai-usage-dimension="day" onclick="setAiUsageDimension('day')">${navEscape(navT('nav.ai.usageDay'))}</button>
                            <button type="button" data-ai-usage-dimension="week" onclick="setAiUsageDimension('week')">${navEscape(navT('nav.ai.usageWeek'))}</button>
                            <button type="button" data-ai-usage-dimension="month" onclick="setAiUsageDimension('month')">${navEscape(navT('nav.ai.usageMonth'))}</button>
                            <button type="button" data-ai-usage-dimension="year" onclick="setAiUsageDimension('year')">${navEscape(navT('nav.ai.usageYear'))}</button>
                        </div>
                        <button type="button" class="nav-ai-usage-toggle-btn" id="navAiUsageToggleBtn" aria-expanded="${isUsageExpanded}" onclick="event.stopPropagation(); toggleAiUsagePanel();" title="${navEscape(navT(isUsageExpanded ? 'nav.ai.usageCollapse' : 'nav.ai.usageExpand'))}">
                            <span class="nav-ai-usage-toggle-text">${navEscape(navT(isUsageExpanded ? 'nav.ai.usageCollapse' : 'nav.ai.usageExpand'))}</span>
                            <span class="nav-ai-usage-toggle-arrow">${isUsageExpanded ? '▴' : '▾'}</span>
                        </button>
                    </div>
                </div>
                <div id="navAiUsageBody" class="nav-ai-usage-body"><div class="nav-settings-empty">${navEscape(navT('nav.ai.usageLoading'))}</div></div>
            </section>
            <fieldset class="nav-ai-grid" ${lockedProfile ? 'disabled style="border:0;padding:0;margin:0;min-width:0;opacity:.72"' : 'style="border:0;padding:0;margin:0;min-width:0"'}>
                <label class="nav-ai-field nav-ai-field-wide">
                    <span>${navEscape(navT('nav.ai.lblProvider'))}</span>
                    <select id="navAiProvider" class="nav-settings-input" onchange="handleAiProviderChange()">
                        <option value="gemini" ${settings.provider === 'gemini' ? 'selected' : ''}>Gemini</option>
                        <option value="openai" ${settings.provider === 'openai' ? 'selected' : ''}>OpenAI</option>
                        <option value="anthropic" ${settings.provider === 'anthropic' ? 'selected' : ''}>Anthropic</option>
                        <option value="minimax" ${settings.provider === 'minimax' ? 'selected' : ''}>MiniMax</option>
                        <option value="openai-compatible" ${settings.provider === 'openai-compatible' ? 'selected' : ''}>OpenAI Compatible</option>
                    </select>
                </label>
                <label class="nav-ai-field ${effectiveAuthMode === 'custom' ? '' : 'nav-ai-field-wide'}" id="navAiAuthModeWrap">
                    <span>${navEscape(navT('nav.ai.authModeLabel'))}</span>
                    <select id="navAiAuthMode" class="nav-settings-input" onchange="handleAiAuthModeChange()">
                        <option value="bearer" ${effectiveAuthMode === 'bearer' ? 'selected' : ''}>bearer</option>
                        <option value="x-api-key" ${effectiveAuthMode === 'x-api-key' ? 'selected' : ''}>x-api-key</option>
                        <option value="api-key" ${effectiveAuthMode === 'api-key' ? 'selected' : ''}>api-key</option>
                        <option value="x-goog-api-key" ${effectiveAuthMode === 'x-goog-api-key' ? 'selected' : ''}>x-goog-api-key</option>
                        <option value="none" ${effectiveAuthMode === 'none' ? 'selected' : ''}>none</option>
                        <option value="custom" ${effectiveAuthMode === 'custom' ? 'selected' : ''}>custom</option>
                    </select>
                </label>
                <label class="nav-ai-field" id="navAiCustomAuthHeaderWrap" style="${effectiveAuthMode === 'custom' ? '' : 'display:none;'}">
                    <span>${navEscape(navT('nav.ai.customAuthHeaderLabel'))}</span>
                    <input id="navAiCustomAuthHeader" class="nav-settings-input" maxlength="80" value="${navEscape(settings.customAuthHeader || '')}" placeholder="${navEscape(navT('nav.ai.customAuthHeaderPlaceholder'))}" oninput="scheduleAiSettingsSave()">
                </label>
                <label class="nav-ai-field nav-ai-field-wide">
                    <span>${navEscape(navT('nav.ai.lblApiUrl'))}</span>
                    <input id="navAiApiBaseUrl" class="nav-settings-input" value="${navEscape(settings.apiBaseUrl || '')}" placeholder="${navEscape(navT('nav.ai.plhApiUrl'))}" oninput="handleAiApiBaseUrlInput()">
                </label>
                <label class="nav-settings-check nav-ai-verify-ssl-check nav-ai-field-wide">
                    <input id="navAiVerifySsl" type="checkbox" ${settings.verifySsl === true ? 'checked' : ''} onchange="this.dataset.userTouched='1';scheduleAiSettingsSave()">
                    <span><b>${navEscape(navT('nav.ai.verifySslLabel'))}</b><small>${navEscape(navT('nav.ai.verifySslHelp'))}</small></span>
                </label>
                <label class="nav-ai-field nav-ai-field-wide">
                    <span>${navEscape(navT('nav.ai.lblToken'))}</span>
                    <div class="nav-ai-token-row">
                        <input id="navAiApiKey" type="text" inputmode="text" class="nav-settings-input nav-ai-token-input" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" placeholder="${navEscape(tokenPlaceholder)}" onfocus="this.dataset.userTouched='1'" oninput="scheduleAiSettingsSave({ tokenTouched: this.dataset.userTouched === '1' })">
                        <button type="button" class="nav-settings-add" onclick="clearAiApiKey()">${navEscape(navT('nav.ai.btnClear'))}</button>
                    </div>
                </label>
                <div class="nav-ai-field nav-ai-field-wide nav-ai-models-box">
                    <div class="nav-ai-models-header">
                        <div>
                            <b>${navEscape(navT('nav.ai.channelModelsTitle'))}</b>
                            <small style="display:block;margin-top:2px;">${navEscape(navT('nav.ai.channelModelsHelp'))}</small>
                        </div>
                        ${(!lockedProfile && !isMedia && isNvidiaProfile(settings)) ? `<div class="nav-ai-nv-sync-actions" id="navAiNvSyncActions">
                            <button type="button" class="nav-settings-add" onclick="syncCurrentNvidiaProfile('recommended')" title="${navEscape(navLocaleText('按 NVIDIA 官方实时目录同步主力对话模型并自动清理已下线模型', 'Sync recommended chat models from live NVIDIA official catalog'))}">↻ ${navEscape(navLocaleText('同步官方推荐', 'Sync recommended'))}</button>
                            <button type="button" class="nav-settings-add secondary" onclick="syncCurrentNvidiaProfile('all')" title="${navEscape(navLocaleText('同步 NVIDIA 官方当前全部对话模型', 'Sync all live NVIDIA official chat models'))}">${navEscape(navLocaleText('同步全部', 'Sync all'))}</button>
                        </div>` : `<div class="nav-ai-nv-sync-actions" id="navAiNvSyncActions" hidden></div>`}
                    </div>
                    <div id="navAiNvSyncBanner"${(!lockedProfile && !isMedia && isNvidiaProfile(settings)) ? '' : ' hidden'}></div>
                    <input id="navAiModel" type="hidden" value="${navEscape(settings.model)}">
                    <div id="navAiModelsList" class="nav-ai-models-chips"></div>
                    <div class="nav-ai-add-model-bar">
                        <input id="navAiAddModelInput" class="nav-settings-input" list="navAiModelOptions" placeholder="${navEscape(navT('nav.ai.plhAddModel'))}" onkeydown="if(event.key==='Enter'){event.preventDefault();navAiAddModel();}">
                        <button type="button" class="nav-settings-add" onclick="navAiAddModel()">${navEscape(navT('nav.ai.btnAddModel'))}</button>
                    </div>
                    <datalist id="navAiModelOptions">
                        <option value="gemini-2.5-flash"></option>
                        <option value="gemini-2.5-pro"></option>
                        <option value="gemini-1.5-flash"></option>
                        <option value="gpt-4o-mini"></option>
                        <option value="gpt-4o"></option>
                        <option value="gpt-4.1-mini"></option>
                        <option value="claude-3-5-sonnet-latest"></option>
                        <option value="claude-3-5-haiku-latest"></option>
                        <option value="MiniMax-M2.7-highspeed"></option>
                        <option value="MiniMax-M2.7"></option>
                        <option value="MiniMax-M3"></option>
                    </datalist>
                </div>
                <label class="nav-ai-field">
                    <span>${navEscape(navT('nav.ai.temperature'))}</span>
                    <input id="navAiTemperature" type="number" min="0" max="2" step="0.1" class="nav-settings-input" value="${navEscape(settings.temperature)}" oninput="scheduleAiSettingsSave()">
                </label>
                <label class="nav-ai-field">
                    <span>${navEscape(navT('nav.ai.lblMax'))}</span>
                    <input id="navAiMaxTokens" type="number" min="128" max="8192" step="128" class="nav-settings-input" value="${navEscape(settings.maxOutputTokens)}" oninput="scheduleAiSettingsSave()">
                </label>
                <label class="nav-ai-field">
                    <span>${navEscape(navT('nav.ai.lblContext'))}</span>
                    <input id="navAiContextWindow" type="number" min="0" max="10000000" step="1000" class="nav-settings-input" value="${navEscape(settings.contextWindowTokens || 0)}" oninput="scheduleAiSettingsSave()">
                </label>
                <label class="nav-ai-field">
                    <span>${navEscape(navT('nav.ai.lblInputCost'))}</span>
                    <input id="navAiInputCost" type="number" min="0" step="0.001" class="nav-settings-input" value="${navEscape(settings.inputCostPerMillionUsd)}" oninput="scheduleAiSettingsSave()">
                </label>
                <label class="nav-ai-field">
                    <span>${navEscape(navT('nav.ai.lblOutputCost'))}</span>
                    <input id="navAiOutputCost" type="number" min="0" step="0.001" class="nav-settings-input" value="${navEscape(settings.outputCostPerMillionUsd)}" oninput="scheduleAiSettingsSave()">
                </label>
                <label class="nav-ai-field">
                    <span>${navEscape(navT('nav.ai.lblUsdCny'))}</span>
                    <input id="navAiUsdToCny" type="number" min="0" step="0.01" class="nav-settings-input" value="${navEscape(settings.usdToCny)}" oninput="scheduleAiSettingsSave()">
                </label>
                <label class="nav-ai-field nav-ai-field-wide">
                    <span>${navEscape(navT('nav.ai.lblPrompt'))}</span>
                    <textarea id="navAiSystemPrompt" class="nav-ai-textarea" maxlength="5000" placeholder="${navEscape(navT('nav.ai.plhPrompt'))}" oninput="scheduleAiSettingsSave()">${navEscape(settings.systemPrompt || '')}</textarea>
                </label>
                <details class="nav-ai-advanced-details nav-ai-field-wide" style="margin-top:10px;padding:10px 12px;border:1px solid var(--v2-line, rgba(129,140,248,.24));border-radius:10px;background:var(--v2-chip, rgba(255,255,255,.68));">
                    <summary style="cursor:pointer;font-weight:600;color:var(--v2-ink, inherit);">${navEscape(navT('nav.ai.advancedTitle'))}</summary>
                    <p class="nav-settings-help" style="margin:8px 0 10px;">${navEscape(navT('nav.ai.advancedHelp'))}</p>
                    <div style="display:flex;flex-direction:column;gap:10px;">
                        <label class="nav-ai-field nav-ai-field-wide">
                            <span>${navEscape(navT('nav.ai.extraHeadersLabel'))}</span>
                            <textarea id="navAiExtraHeaders" class="nav-ai-textarea" rows="3" spellcheck="false" placeholder="${settings.hasHeaders ? navEscape(navT('nav.ai.jsonSavedPlaceholder')) : navEscape(navT('nav.ai.extraHeadersPlaceholder'))}" oninput="scheduleAiSettingsSave()"></textarea>
                        </label>
                        <label class="nav-ai-field nav-ai-field-wide">
                            <span>${navEscape(navT('nav.ai.extraBodyLabel'))}</span>
                            <textarea id="navAiExtraBody" class="nav-ai-textarea" rows="3" spellcheck="false" placeholder="${settings.hasExtraBody ? navEscape(navT('nav.ai.jsonSavedPlaceholder')) : navEscape(navT('nav.ai.extraBodyPlaceholder'))}" oninput="scheduleAiSettingsSave()"></textarea>
                        </label>
                    </div>
                </details>
            </fieldset>
            <div class="nav-ai-field nav-ai-field-wide">
                <span>${navEscape(navT('nav.ai.testResult'))}</span>
                <div id="navAiTestResult" class="nav-ai-test-result"></div>
            </div>
        `;
        navState.currentEditingModels = Array.isArray(settings.models) && settings.models.length
            ? [...settings.models]
            : [settings.model].filter(Boolean);
        navState.currentDisabledModels = [...(settings.disabledModels || [])];
        renderNavAiModelChips(settings);
        const nvCardVisible = Boolean(document.getElementById('navAiNvCard'));
        const isEditableNvidia = !lockedProfile && !isMedia && isNvidiaProfile(settings);
        if (nvCardVisible || isEditableNvidia) {
            if (navState.aiNvCatalog) {
                refreshNvidiaCatalogUi();
            } else {
                loadNvidiaOfficialCatalog({ refresh: false, profileId: isEditableNvidia ? settings.id : '' });
            }
        }
        if (isUsageExpanded) {
            loadAiUsageDashboard(navState.aiUsageDimension);
        }
    } catch (e) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.ai.failLoad'))}${navEscape(e.message)}</div>`;
    }
}

function collectAiSettingsPayload(options = {}) {
    const tokenInput = document.getElementById('navAiApiKey');
    const provider = document.getElementById('navAiProvider')?.value || 'gemini';
    const authMode = document.getElementById('navAiAuthMode')?.value || (provider === 'gemini' ? 'x-goog-api-key' : 'bearer');
    const customAuthHeader = document.getElementById('navAiCustomAuthHeader')?.value?.trim() || '';
    const verifySslInput = document.getElementById('navAiVerifySsl');
    const verifySsl = verifySslInput ? verifySslInput.checked === true : false;
    const models = getNavAiEditingModels();
    const primaryModel = document.getElementById('navAiModel')?.value || models[0] || 'gemini-2.5-flash';
    const payload = {
        profileId: navState.aiSelectedProfileId,
        name: document.getElementById('navAiProfileName')?.value || 'AI 配置',
        provider,
        authMode,
        customAuthHeader,
        verifySsl,
        anthropicAuthType: authMode === 'x-api-key' ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN',
        apiBaseUrl: document.getElementById('navAiApiBaseUrl')?.value || '',
        model: primaryModel,
        models: models,
        disabledModels: (navState.currentDisabledModels || []).filter(name => models.includes(name)),
        temperature: document.getElementById('navAiTemperature')?.value || 0.7,
        maxOutputTokens: document.getElementById('navAiMaxTokens')?.value || 2048,
        contextWindowTokens: document.getElementById('navAiContextWindow')?.value || 0,
        inputCostPerMillionUsd: document.getElementById('navAiInputCost')?.value || 0.075,
        outputCostPerMillionUsd: document.getElementById('navAiOutputCost')?.value || 0.3,
        usdToCny: document.getElementById('navAiUsdToCny')?.value || 7.2,
        systemPrompt: document.getElementById('navAiSystemPrompt')?.value || ''
    };
    // Only the chat tab shows the failover switch; saving a drawing profile leaves the setting as it is.
    const autoSwitch = document.getElementById('navAiAutoSwitch');
    if (autoSwitch) payload.autoSwitchEnabled = autoSwitch.checked === true;
    const token = tokenInput ? tokenInput.value.trim() : '';
    if (token) payload.apiKey = token;
    if (options.clearApiKey) payload.clearApiKey = true;
    const headersInput = document.getElementById('navAiExtraHeaders');
    const extraBodyInput = document.getElementById('navAiExtraBody');
    if (headersInput) {
        const val = headersInput.value.trim();
        if (val) {
            try {
                const parsed = JSON.parse(val);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
                payload.headers = parsed;
            } catch (_) {
                throw new Error(`${navT('nav.ai.extraHeadersLabel')} ${navT('nav.ai.jsonInvalid')}`);
            }
        }
    }
    if (extraBodyInput) {
        const val = extraBodyInput.value.trim();
        if (val) {
            try {
                const parsed = JSON.parse(val);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
                payload.extraBody = parsed;
            } catch (_) {
                throw new Error(`${navT('nav.ai.extraBodyLabel')} ${navT('nav.ai.jsonInvalid')}`);
            }
        }
    }
    const shared = document.getElementById('navAiShared');
    if (shared) payload.shared = shared.checked === true;
    // 公共模型在团队里只读：只同步「自动切换」开关
    if (currentAiProfile()?.locked) return { profileId: payload.profileId, ...(autoSwitch ? { autoSwitchEnabled: payload.autoSwitchEnabled } : {}) };
    return payload;
}

function currentAiProfile() {
    const profiles = Array.isArray(navState.aiSettings?.profiles) ? navState.aiSettings.profiles : [];
    return profiles.find(item => item.id === navState.aiSelectedProfileId) || profiles[0] || null;
}

async function requestAiProfile(url, options = {}) {
    const res = await fetch(url, {
        ...options,
        headers: {
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...getAuthHeaderForNav(),
            ...(options.headers || {})
        }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (options.method && options.method !== 'GET') window.dispatchEvent(new Event('tools:ai-models-changed'));
    return data;
}

window.switchAiCategory = async function (category) {
    if (navState.aiCategory === category) return;
    const indicator = document.getElementById('navSettingsSaveState');
    try {
        clearTimeout(navState.aiSaveTimer);
        if (document.getElementById('navAiProvider')) await saveAiSettingsNow();
        navState.aiCategory = category;
        const profiles = (navState.aiSettings?.profiles || []).filter(item => (item.category || 'chat') === category);
        navState.aiSelectedProfileId = (profiles.find(item => item.isActive) || profiles[0])?.id || null;
        renderAiSettings(document.getElementById('navSettingsContent'));
    } catch (error) {
        if (indicator) indicator.textContent = navT('nav.ai.switchSaveFail') + error.message;
    }
};

window.selectAiProfile = async function (profileId) {
    if (profileId === navState.aiSelectedProfileId) return;
    const indicator = document.getElementById('navSettingsSaveState');
    try {
        clearTimeout(navState.aiSaveTimer);
        await saveAiSettingsNow();
        navState.currentEditingModels = null;
        navState.aiSelectedProfileId = profileId;
        renderAiSettings(document.getElementById('navSettingsContent'));
    } catch (error) {
        if (indicator) indicator.textContent = navT('nav.ai.switchSaveFail') + error.message;
    }
};

window.createAiProfile = async function () {
    const indicator = document.getElementById('navSettingsSaveState');
    try {
        clearTimeout(navState.aiSaveTimer);
        await saveAiSettingsNow();
        navState.currentEditingModels = null;
        if (indicator) indicator.textContent = navT('nav.ai.creating');
        const createBody = navState.aiCategory === 'image'
            ? { name: navT('nav.ai.newImageName'), category: 'image', provider: 'gemini' }
            : (navState.aiCategory === 'video'
                ? (navState.aiQuickAvailable === false
                    ? { name: navT('nav.ai.newVideoName'), category: 'video', provider: 'gemini', model: 'gemini-omni-1.1-flash', models: ['gemini-omni-1.1-flash'] }
                    : { name: navT('nav.ai.newVideoName'), category: 'video', provider: 'openai-compatible', model: 'minimax-h3', models: ['minimax-h3'] })
                : { name: navT('nav.ai.newChatName'), category: 'chat' });
        const data = await requestAiProfile('/api/ai-settings/profiles', {
            method: 'POST',
            body: JSON.stringify(createBody)
        });
        navState.aiSettings = data;
        navState.aiSelectedProfileId = data.createdProfileId;
        if (indicator) indicator.textContent = navT('nav.ai.created');
        renderAiSettings(document.getElementById('navSettingsContent'));
    } catch (error) {
        if (indicator) indicator.textContent = navT('nav.ai.createFail') + error.message;
    }
};

window.cloneAiProfile = async function () {
    const profile = currentAiProfile();
    if (!profile) return;
    const indicator = document.getElementById('navSettingsSaveState');
    try {
        clearTimeout(navState.aiSaveTimer);
        await saveAiSettingsNow();
        navState.currentEditingModels = null;
        const sourceName = document.getElementById('navAiProfileName')?.value.trim() || profile.name;
        const data = await requestAiProfile('/api/ai-settings/profiles', {
            method: 'POST',
            body: JSON.stringify({ sourceProfileId: profile.id, name: `${sourceName} ${navT('nav.ai.copySuffix')}` })
        });
        navState.aiSettings = data;
        navState.aiSelectedProfileId = data.createdProfileId;
        if (indicator) indicator.textContent = navT('nav.ai.cloned');
        renderAiSettings(document.getElementById('navSettingsContent'));
    } catch (error) {
        if (indicator) indicator.textContent = navT('nav.ai.cloneFail') + error.message;
    }
};

window.activateAiProfile = async function () {
    const profileId = navState.aiSelectedProfileId;
    if (!profileId) return;
    const indicator = document.getElementById('navSettingsSaveState');
    try {
        clearTimeout(navState.aiSaveTimer);
        await saveAiSettingsNow();
        if (indicator) indicator.textContent = navT('nav.ai.activating');
        navState.aiSettings = await requestAiProfile(`/api/ai-settings/profiles/${encodeURIComponent(profileId)}/activate`, { method: 'POST' });
        if (indicator) indicator.textContent = navT('nav.ai.activated');
        renderAiSettings(document.getElementById('navSettingsContent'));
    } catch (error) {
        if (indicator) indicator.textContent = navT('nav.ai.activateFail') + error.message;
    }
};

window.deleteAiProfile = async function () {
    const profile = currentAiProfile();
    if (!profile) return;
    const confirmed = await showPlatformConfirm({
        title: navLocaleText('删除 AI 配置', 'Delete AI profile'),
        message: navLocaleText(`确定删除 AI 配置“${profile.name}”吗？`, `Delete the AI profile “${profile.name}”?`),
        hint: navLocaleText('删除后无法恢复，当前业务调用不会自动切换到该配置。', 'This cannot be undone. Active requests will no longer use this profile.'),
        tone: 'danger',
        confirmText: navLocaleText('删除配置', 'Delete profile')
    });
    if (!confirmed) return;
    const indicator = document.getElementById('navSettingsSaveState');
    try {
        clearTimeout(navState.aiSaveTimer);
        const data = await requestAiProfile(`/api/ai-settings/profiles/${encodeURIComponent(profile.id)}`, { method: 'DELETE' });
        navState.aiSettings = data;
        navState.aiSelectedProfileId = data.activeProfileId;
        if (indicator) indicator.textContent = navT('nav.ai.deleted');
        renderAiSettings(document.getElementById('navSettingsContent'));
    } catch (error) {
        if (indicator) indicator.textContent = navT('nav.ai.deleteFail') + error.message;
    }
};

function getNavAiEditingModels() {
    if (Array.isArray(navState.currentEditingModels) && navState.currentEditingModels.length) {
        return navState.currentEditingModels;
    }
    const settings = (navState.aiSettings?.profiles || []).find(p => p.id === navState.aiSelectedProfileId) || navState.aiSettings || {};
    return Array.isArray(settings.models) && settings.models.length
        ? [...settings.models]
        : [settings.model || 'gemini-2.5-flash'].filter(Boolean);
}

function renderNavAiModelChips(settings) {
    const host = document.getElementById('navAiModelsList');
    if (!host) return;
    const models = getNavAiEditingModels();
    const primaryInput = document.getElementById('navAiModel');
    let primaryModel = primaryInput ? primaryInput.value.trim() : (settings?.model || models[0]);
    if (!models.includes(primaryModel) && models.length > 0) {
        primaryModel = models[0];
        if (primaryInput) primaryInput.value = primaryModel;
    }
    const mediaTest = ['image', 'video'].includes(settings?.category || currentAiProfile()?.category || navState.aiCategory);
    const testLabel = mediaTest ? navLocaleText('试生成', 'Test generation') : navT('nav.ai.modelTest');
    // 停用只对对话模型有意义；正在用的默认模型不能停用
    const inUse = Boolean((settings || currentAiProfile())?.isActive);
    const off = new Set(navState.currentDisabledModels || []);
    host.innerHTML = models.map(m => {
        const isPrimary = m === primaryModel;
        const isOff = off.has(m) && !(isPrimary && inUse);
        return `
            <div class="nav-ai-chip ${isPrimary ? 'is-primary' : ''} ${isOff ? 'is-off' : ''}" data-model="${navEscape(m)}">
                <span class="nav-ai-chip-name">${navEscape(m)}</span>
                ${isPrimary
                    ? `<span class="nav-ai-chip-star" title="${navEscape(navT('nav.ai.modelPrimary'))}">${navEscape(navT('nav.ai.modelPrimary'))}</span>`
                    : `<button type="button" class="nav-ai-chip-star" onclick="navAiSetPrimaryModel('${navEscape(m)}')" title="${navEscape(navT('nav.ai.modelSetPrimary'))}">☆ ${navEscape(navT('nav.ai.modelSetPrimary'))}</button>`
                }
                <button type="button" class="nav-ai-chip-test" onclick="testAiSettingsNow('${navEscape(m)}', ${mediaTest})" title="${navEscape(testLabel)}">⌁ ${navEscape(testLabel)}</button>
                ${mediaTest || (isPrimary && inUse) ? '' : `<button type="button" class="nav-ai-chip-test" onclick="navAiToggleModel('${navEscape(m)}')" title="${navEscape(navLocaleText('停用后对话里选不到它，也不会自动切换到它', 'When off, it is not offered in chat and never used for automatic switching'))}">${navEscape(isOff ? navLocaleText('启用', 'Turn on') : navLocaleText('停用', 'Turn off'))}</button>`}
                ${models.length > 1
                    ? `<button type="button" class="nav-ai-chip-del" onclick="navAiRemoveModel('${navEscape(m)}')" title="删除模型">✕</button>`
                    : ''
                }
            </div>
        `;
    }).join('');
}

window.navAiAddModel = function () {
    const input = document.getElementById('navAiAddModelInput');
    if (!input) return;
    const raw = input.value.trim();
    if (!raw) return;
    const tokens = raw.split(/[\r\n,，\s]+/).map(t => t.trim()).filter(Boolean);
    if (!tokens.length) return;
    const current = getNavAiEditingModels();
    for (const t of tokens) {
        if (!current.includes(t)) {
            current.push(t);
        }
    }
    navState.currentEditingModels = current;
    input.value = '';
    renderNavAiModelChips();
    scheduleAiSettingsSave();
};

window.navAiRemoveModel = function (modelName) {
    let current = getNavAiEditingModels().filter(m => m !== modelName);
    if (!current.length) current = ['gemini-2.5-flash'];
    navState.currentEditingModels = current;
    const primaryInput = document.getElementById('navAiModel');
    if (primaryInput && primaryInput.value === modelName) {
        primaryInput.value = current[0];
        navState.currentDisabledModels = (navState.currentDisabledModels || []).filter(name => name !== current[0]);
    }
    renderNavAiModelChips();
    scheduleAiSettingsSave();
};

window.navAiToggleModel = function (modelName) {
    const off = new Set(navState.currentDisabledModels || []);
    if (!off.delete(modelName)) off.add(modelName);
    navState.currentDisabledModels = [...off];
    renderNavAiModelChips();
    scheduleAiSettingsSave();
};

window.navAiSetPrimaryModel = function (modelName) {
    const current = getNavAiEditingModels();
    if (!current.includes(modelName)) return;
    navState.currentDisabledModels = (navState.currentDisabledModels || []).filter(name => name !== modelName);
    const updated = [modelName, ...current.filter(m => m !== modelName)];
    navState.currentEditingModels = updated;
    const primaryInput = document.getElementById('navAiModel');
    if (primaryInput) primaryInput.value = modelName;
    renderNavAiModelChips();
    scheduleAiSettingsSave();
};

function syncAiAuthModeControls() {
    const modeSelect = document.getElementById('navAiAuthMode');
    const mode = modeSelect?.value || 'bearer';
    const modeWrap = document.getElementById('navAiAuthModeWrap');
    const customWrap = document.getElementById('navAiCustomAuthHeaderWrap');
    if (customWrap) customWrap.style.display = mode === 'custom' ? '' : 'none';
    if (modeWrap) modeWrap.classList.toggle('nav-ai-field-wide', mode !== 'custom');
    const tokenInput = document.getElementById('navAiApiKey');
    const saved = currentAiProfile();
    if (tokenInput && !tokenInput.value.trim()) {
        tokenInput.placeholder = saved?.maskedApiKey
            ? `${navT('nav.ai.plhKeep')}${saved.maskedApiKey}`
            : (mode === 'none' ? navT('nav.ai.plhTokenNone') : navT('nav.ai.plhToken'));
    }
}

window.handleAiAuthModeChange = function () {
    syncAiAuthModeControls();
    scheduleAiSettingsSave();
};

const PROVIDER_DEFAULT_MODELS = {
    gemini: 'gemini-2.5-flash',
    openai: 'gpt-4o-mini',
    anthropic: 'claude-3-5-sonnet-latest',
    minimax: 'MiniMax-M2.7-highspeed',
    'openai-compatible': 'gpt-4o-mini'
};
const ALL_PROVIDER_DEFAULT_MODELS = new Set(Object.values(PROVIDER_DEFAULT_MODELS));
const ALL_PROVIDER_DEFAULT_BASE_URLS = new Set([
    'https://generativelanguage.googleapis.com/v1beta',
    'https://api.openai.com/v1',
    'https://api.anthropic.com/v1',
    'https://api.minimax.io/v1'
]);

window.handleAiApiBaseUrlInput = function () {
    const urlInput = document.getElementById('navAiApiBaseUrl');
    const verifySslInput = document.getElementById('navAiVerifySsl');
    if (urlInput && verifySslInput && verifySslInput.dataset.userTouched !== '1') {
        if (isHttpDomainUrl(urlInput.value) && !verifySslInput.checked) {
            verifySslInput.checked = true;
        }
    }
    const actionsEl = document.getElementById('navAiNvSyncActions');
    const bannerEl = document.getElementById('navAiNvSyncBanner');
    const profile = currentAiProfile();
    if (actionsEl && urlInput && profile && !profile.locked && (profile.category || 'chat') === 'chat') {
        const isNv = isNvidiaProfile({ apiBaseUrl: urlInput.value });
        actionsEl.hidden = !isNv;
        if (isNv && !actionsEl.innerHTML.trim()) {
            actionsEl.innerHTML = `
                <button type="button" class="nav-settings-add" onclick="syncCurrentNvidiaProfile('recommended')">↻ ${navEscape(navLocaleText('同步官方推荐', 'Sync recommended'))}</button>
                <button type="button" class="nav-settings-add secondary" onclick="syncCurrentNvidiaProfile('all')">${navEscape(navLocaleText('同步全部', 'Sync all'))}</button>
            `;
        }
        if (isNv) {
            if (!navState.aiNvCatalog && !navState.aiNvCatalogLoading) {
                loadNvidiaOfficialCatalog({ refresh: false, profileId: profile.id });
            } else {
                updateNvidiaDatalistOptions();
            }
        } else if (bannerEl) {
            bannerEl.hidden = true;
        }
    }
    scheduleAiSettingsSave();
};

window.handleAiProviderChange = function () {
    const provider = document.getElementById('navAiProvider')?.value || 'gemini';
    const modelInput = document.getElementById('navAiModel');
    const authSelect = document.getElementById('navAiAuthMode');
    const apiBaseUrlInput = document.getElementById('navAiApiBaseUrl');
    const currentUrl = apiBaseUrlInput ? apiBaseUrlInput.value.trim() : '';

    // 切换协议时保留用户已选的自定义/免认证等认证方式，仅在默认认证冲突（x-goog-api-key <-> bearer）时平滑适配
    if (authSelect) {
        const curAuth = authSelect.value;
        if (provider === 'gemini' && !currentUrl && curAuth === 'bearer') {
            authSelect.value = 'x-goog-api-key';
        } else if (provider !== 'gemini' && curAuth === 'x-goog-api-key') {
            authSelect.value = 'bearer';
        }
    }
    syncAiAuthModeControls();

    // 切换供应商协议时绝不清空用户已填写的接口地址、Token 与模型列表；仅当模型列表仍为初始默认占位且未填自定义网关/密钥时才切换默认样例模型
    const currentModels = getNavAiEditingModels();
    const tokenInput = document.getElementById('navAiApiKey');
    const saved = currentAiProfile();
    const hasCustomUrlOrToken = Boolean(currentUrl || (tokenInput && tokenInput.value.trim()) || saved?.apiKeySource === 'stored');
    const isUntouchedDefault = currentModels.length <= 1 && (!currentModels[0] || ALL_PROVIDER_DEFAULT_MODELS.has(currentModels[0]));
    if (!hasCustomUrlOrToken && isUntouchedDefault && PROVIDER_DEFAULT_MODELS[provider]) {
        navState.currentEditingModels = [PROVIDER_DEFAULT_MODELS[provider]];
        if (modelInput) modelInput.value = PROVIDER_DEFAULT_MODELS[provider];
        renderNavAiModelChips();
    }

    if (apiBaseUrlInput) {
        if (!currentUrl || ALL_PROVIDER_DEFAULT_BASE_URLS.has(currentUrl.replace(/\/+$/, ''))) {
            apiBaseUrlInput.value = provider === 'minimax' ? 'https://api.minimax.io/v1' : '';
        }
    }
    scheduleAiSettingsSave();
};

window.updateAiModelAuthVisibility = function () {
    syncAiAuthModeControls();
};

function formatAiTestFailureReport(failure) {
    if (!failure) return '';
    const d = failure.details || {};
    const rows = [
        [navLocaleText('测试摘要', 'Summary'), failure.summaryLine || ''],
        [navT('nav.ai.testHintLabel').replace(/[:：]\s*$/, ''), d.hint || ''],
        [navT('nav.ai.testMetaProvider'), d.provider || ''],
        [navT('nav.ai.testMetaModel'), d.model || ''],
        [navT('nav.ai.testMetaEndpoint'), d.endpoint || ''],
        [navT('nav.ai.testMetaStatus'), d.upstreamStatus && d.upstreamStatus !== d.httpStatus ? `${d.httpStatus} (upstream ${d.upstreamStatus})` : (d.httpStatus || '')],
        [navT('nav.ai.testMetaCode'), d.errorCode || ''],
        [navT('nav.ai.testMetaCause'), d.cause || ''],
        [navT('nav.ai.testMetaLatency'), Number.isFinite(Number(d.durationMs)) ? `${d.durationMs}ms` : ''],
        [navT('nav.ai.testMetaParams'), d.requestSummaryText || ''],
        [navT('nav.ai.testMetaHeaders'), d.headersText || ''],
        [navT('nav.ai.testMetaTime'), d.timestamp || '']
    ];
    const lines = rows.filter(([, value]) => String(value || '').trim()).map(([label, value]) => `${label}: ${value}`);
    if (d.rawDetail) {
        lines.push('', `--- ${navT('nav.ai.testRawLabel')} ---`, d.rawDetail);
    }
    return lines.join('\n');
}

function summarizeAiTestParams(reqMeta) {
    if (!reqMeta || typeof reqMeta !== 'object') return '';
    const parts = [];
    if (reqMeta.authMode) {
        parts.push(reqMeta.authMode === 'custom' && reqMeta.customAuthHeader
            ? `auth=custom(${reqMeta.customAuthHeader})`
            : `auth=${reqMeta.authMode}`);
    }
    if (reqMeta.verifySsl === false) parts.push('verifySsl=false');
    if (reqMeta.stream === false) parts.push('stream=false');
    else if (reqMeta.stream === true) parts.push('stream=true');
    if (reqMeta.maxOutputTokens) parts.push(`max_tokens=${reqMeta.maxOutputTokens}`);
    if (reqMeta.temperature !== null && reqMeta.temperature !== undefined) parts.push(`temp=${reqMeta.temperature}`);
    if (reqMeta.hasCustomHeaders) parts.push(navLocaleText('含自定义请求头', 'custom headers'));
    if (reqMeta.hasExtraBody) parts.push(navLocaleText('含附加请求参数', 'extra body'));
    return parts.join(', ');
}

function renderAiTestFailureResult(resultEl, { modelTag = '', message = '', details = null } = {}) {
    if (!resultEl) return;
    const summaryLine = `${modelTag}${navT('nav.ai.testFail')}${message}`;
    const meta = details && typeof details === 'object' ? { ...details } : {};
    const statusText = meta.upstreamStatus && meta.upstreamStatus !== meta.httpStatus
        ? `HTTP ${meta.httpStatus} / ${navLocaleText('上游', 'Upstream')} ${meta.upstreamStatus}${meta.upstreamStatusText ? ` (${meta.upstreamStatusText})` : ''}`
        : (meta.httpStatus ? `HTTP ${meta.httpStatus}${meta.upstreamStatusText ? ` (${meta.upstreamStatusText})` : ''}` : '');
    const requestSummaryText = summarizeAiTestParams(meta.request);
    const headersText = meta.responseHeaders && typeof meta.responseHeaders === 'object' && Object.keys(meta.responseHeaders).length
        ? Object.entries(meta.responseHeaders).map(([k, v]) => `${k}: ${v}`).join(' | ')
        : '';
    meta.requestSummaryText = requestSummaryText;
    meta.headersText = headersText;
    navState.aiLastTestFailure = { summaryLine, details: meta };

    const badges = [];
    if (meta.upstreamStatus) badges.push(`Upstream ${meta.upstreamStatus}`);
    else if (meta.httpStatus) badges.push(`HTTP ${meta.httpStatus}`);
    if (meta.errorCode) badges.push(meta.errorCode);
    if (Number.isFinite(Number(meta.durationMs))) badges.push(`${meta.durationMs}ms`);

    const kvRows = [
        [navT('nav.ai.testMetaProvider'), meta.provider],
        [navT('nav.ai.testMetaModel'), meta.model],
        [navT('nav.ai.testMetaEndpoint'), meta.endpoint],
        [navT('nav.ai.testMetaStatus'), statusText],
        [navT('nav.ai.testMetaCode'), meta.errorCode],
        [navT('nav.ai.testMetaCause'), meta.cause],
        [navT('nav.ai.testMetaLatency'), Number.isFinite(Number(meta.durationMs)) ? `${meta.durationMs}ms` : ''],
        [navT('nav.ai.testMetaParams'), requestSummaryText],
        [navT('nav.ai.testMetaHeaders'), headersText],
        [navT('nav.ai.testMetaTime'), meta.timestamp]
    ].filter(([, val]) => String(val ?? '').trim());

    resultEl.className = 'nav-ai-test-result fail';
    resultEl.innerHTML = `
        <div class="nav-ai-test-summary-row">
            <span class="nav-ai-test-summary-text">${navEscape(summaryLine)}</span>
            ${badges.length ? `<span class="nav-ai-test-badges">${badges.map(badge => `<span class="nav-ai-test-badge">${navEscape(badge)}</span>`).join('')}</span>` : ''}
        </div>
        ${meta.hint ? `<div class="nav-ai-test-hint"><strong>${navEscape(navT('nav.ai.testHintLabel'))}</strong><span>${navEscape(meta.hint)}</span></div>` : ''}
        <details class="nav-ai-test-details">
            <summary class="nav-ai-test-details-summary">
                <span class="nav-ai-test-details-arrow" aria-hidden="true">▸</span>
                <span class="nav-ai-test-details-label-open">${navEscape(navT('nav.ai.testDetailsExpand'))}</span>
                <span class="nav-ai-test-details-label-close">${navEscape(navT('nav.ai.testDetailsCollapse'))}</span>
            </summary>
            <div class="nav-ai-test-details-body">
                <div class="nav-ai-test-details-toolbar">
                    <button type="button" class="nav-ai-test-copy-btn" onclick="copyAiTestFailureDetails(this)">${navEscape(navT('nav.ai.testCopyDetails'))}</button>
                </div>
                ${kvRows.length ? `<dl class="nav-ai-test-kv">${kvRows.map(([k, v]) => `<div class="nav-ai-test-kv-row"><dt>${navEscape(k)}</dt><dd>${navEscape(String(v))}</dd></div>`).join('')}</dl>` : ''}
                ${meta.rawDetail ? `<div class="nav-ai-test-raw-wrap"><div class="nav-ai-test-raw-label">${navEscape(navT('nav.ai.testRawLabel'))}</div><pre class="nav-ai-test-raw">${navEscape(meta.rawDetail)}</pre></div>` : ''}
            </div>
        </details>
    `;
}

window.copyAiTestFailureDetails = async function (btn) {
    const text = formatAiTestFailureReport(navState.aiLastTestFailure);
    if (!text) return;
    const originalLabel = navT('nav.ai.testCopyDetails');
    let copied = false;
    try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
            copied = true;
        }
    } catch { }
    if (!copied && typeof document.execCommand === 'function') {
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            copied = document.execCommand('copy');
            ta.remove();
        } catch { }
    }
    if (btn) {
        btn.textContent = navT(copied ? 'nav.ai.testCopied' : 'nav.ai.testCopyFail');
        setTimeout(() => { if (btn.isConnected) btn.textContent = originalLabel; }, 1800);
    }
};

async function runSingleAiTestRequest(testUrl, payload) {
    const res = await fetch(testUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaderForNav()
        },
        body: JSON.stringify(payload)
    });
    const rawText = await res.text().catch(() => '');
    let data = {};
    if (rawText) {
        try { data = JSON.parse(rawText); } catch { data = {}; }
    }
    return { res, data, rawText };
}

function getAutoRetryVerifySslTarget(res, data, payload) {
    if (!payload || typeof payload !== 'object') return null;
    const upstreamStatus = data?.details?.upstreamStatus;
    if (upstreamStatus) return null;
    const msg = `${data?.details?.errorCode || ''} ${data?.details?.cause || ''} ${data?.error || ''}`;
    if (!payload.verifySsl) {
        const status = data?.details?.httpStatus || res.status;
        if (status === 504 || status === 502 || status === 0 || /timeout|aborted|fetch failed/i.test(msg)) {
            return true;
        }
        return null;
    }
    if (/DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_|ERR_TLS_|证书校验失败/i.test(msg)) {
        return false;
    }
    return null;
}

function buildAiTestHttpError(res, data, rawText, payload, startedAt) {
    const err = new Error(data.error || `HTTP ${res.status}${res.statusText ? ` (${res.statusText})` : ''}`);
    err.details = data.details || {
        provider: payload.provider,
        model: payload.model,
        endpoint: payload.apiBaseUrl || '',
        httpStatus: res.status,
        upstreamStatusText: res.statusText || '',
        durationMs: Date.now() - startedAt,
        contentType: res.headers?.get?.('content-type') || '',
        hint: navLocaleText('服务端返回了非预期错误或非 JSON 响应，请展开查看返回细节。', 'Unexpected server error or non-JSON response. Expand details below to inspect.'),
        rawDetail: rawText ? rawText.slice(0, 4000) : '',
        timestamp: new Date().toISOString()
    };
    return err;
}

window.testAiSettingsNow = async function (specificModel, testGeneration = false) {
    const resultEl = document.getElementById('navAiTestResult');
    const indicator = document.getElementById('navSettingsSaveState');
    navState.aiLastTestFailure = null;
    const targetModel = specificModel || document.getElementById('navAiModel')?.value;
    const testingLabel = targetModel ? `${navT('nav.ai.testing')} [${targetModel}]` : navT('nav.ai.testing');
    if (resultEl) {
        resultEl.className = 'nav-ai-test-result testing';
        resultEl.textContent = testingLabel;
    }
    if (indicator) indicator.textContent = testingLabel;
    const startedAt = Date.now();
    let payload = null;
    try {
        const profileId = navState.aiSelectedProfileId;
        payload = collectAiSettingsPayload();
        payload.category = currentAiProfile()?.category || navState.aiCategory || 'chat';
        if (specificModel) payload.model = specificModel;
        if (testGeneration) payload.testGeneration = true;
        const testUrl = `/api/ai-settings/profiles/${encodeURIComponent(profileId)}/test`;
        let { res, data, rawText } = await runSingleAiTestRequest(testUrl, payload);
        let autoVerifySwitchedTo = null;
        if ((!res.ok || !data.success) && !testGeneration && !currentAiProfile()?.locked) {
            const retryVerifySsl = getAutoRetryVerifySslTarget(res, data, payload);
            if (retryVerifySsl !== null) {
                const retryLabel = navLocaleText(
                    `${testingLabel}（当前策略连接失败，正自动${retryVerifySsl ? '开启' : '关闭'}「校验 HTTPS 证书」重试…）`,
                    `${testingLabel} (retrying with verifySsl=${retryVerifySsl}…)`
                );
                if (resultEl) {
                    resultEl.className = 'nav-ai-test-result testing';
                    resultEl.textContent = retryLabel;
                }
                if (indicator) indicator.textContent = retryLabel;
                const retry = await runSingleAiTestRequest(testUrl, { ...payload, verifySsl: retryVerifySsl });
                if (retry.res.ok && retry.data.success) {
                    res = retry.res;
                    data = retry.data;
                    rawText = retry.rawText;
                    autoVerifySwitchedTo = retryVerifySsl;
                }
            }
        }
        if (!res.ok || !data.success) {
            throw buildAiTestHttpError(res, data, rawText, payload, startedAt);
        }
        if (autoVerifySwitchedTo !== null) {
            const verifySslInput = document.getElementById('navAiVerifySsl');
            if (verifySslInput) {
                verifySslInput.checked = autoVerifySwitchedTo;
                verifySslInput.dataset.userTouched = '1';
                await saveAiSettingsNow().catch(() => {});
            }
        }
        const resultLabel = data.probeOnly ? navLocaleText('连通性探测', 'Connectivity probe') : navT('nav.ai.testOk');
        const reply = data.reply ? `：${data.reply}` : '';
        const modelTag = data.model ? `[${data.model}] ` : '';
        const verifyNote = autoVerifySwitchedTo !== null
            ? navLocaleText(
                `（已自动${autoVerifySwitchedTo ? '开启' : '关闭'}「校验 HTTPS 证书」并保存）`,
                ` (auto-${autoVerifySwitchedTo ? 'enabled' : 'disabled'} verifySsl & saved)`
            )
            : '';
        const durationTag = Number.isFinite(Number(data.durationMs)) ? ` (${data.durationMs}ms)` : '';
        if (resultEl) {
            resultEl.className = 'nav-ai-test-result ok';
            resultEl.textContent = `${modelTag}${resultLabel}${verifyNote}${reply}${durationTag}`;
        }
        if (indicator) indicator.textContent = `${modelTag}${resultLabel}${verifyNote}${durationTag}`;
    } catch (e) {
        const modelTag = targetModel ? `[${targetModel}] ` : '';
        const fallbackDetails = e.details || {
            provider: payload?.provider || document.getElementById('navAiProvider')?.value || '',
            model: targetModel || '',
            endpoint: payload?.apiBaseUrl || document.getElementById('navAiApiBaseUrl')?.value || '',
            durationMs: Date.now() - startedAt,
            hint: navLocaleText('请求未能完成，可能是配置参数格式有误、本地服务未就绪或网络连接中断。', 'Request could not complete. Check form fields, local service status, or network connectivity.'),
            rawDetail: String(e.stack || e.message || ''),
            timestamp: new Date().toISOString()
        };
        renderAiTestFailureResult(resultEl, { modelTag, message: e.message, details: fallbackDetails });
        if (resultEl && typeof resultEl.scrollIntoView === 'function') {
            resultEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        if (indicator) indicator.textContent = `${modelTag}${navT('nav.ai.testFail')}${e.message}`;
    }
};

function renderZeroOneQuickStatus(tone, text, hint = '') {
    navState.aiQuickLastStatus = tone ? { tone, text, hint } : null;
    const statusEl = document.getElementById('navAiQuickStatus');
    if (!statusEl) return;
    if (!tone) {
        statusEl.hidden = true;
        statusEl.className = 'nav-ai-quick-status';
        statusEl.innerHTML = '';
        return;
    }
    statusEl.hidden = false;
    statusEl.className = `nav-ai-quick-status ${tone}`;
    statusEl.innerHTML = `${navEscape(text)}${hint ? `<small>${navEscape(hint)}</small>` : ''}`;
}

window.toggleZeroOneQuickCard = function (open) {
    navState.aiQuickForceOpen = Boolean(open);
    if (!open) navState.aiQuickLastStatus = null;
    renderAiSettings(document.getElementById('navSettingsContent'));
};

window.toggleZeroOneTokenVisibility = function () {
    const input = document.getElementById('navAiQuickToken');
    const btn = document.getElementById('navAiQuickEyeBtn');
    navState.aiQuickShowToken = !navState.aiQuickShowToken;
    if (input) input.type = navState.aiQuickShowToken ? 'text' : 'password';
    if (btn) btn.setAttribute('aria-pressed', navState.aiQuickShowToken ? 'true' : 'false');
};

window.handleZeroOneTokenInput = function () {
    const input = document.getElementById('navAiQuickToken');
    const token = input ? input.value.trim() : '';
    navState.aiQuickDraftToken = token;
    navState.aiQuickVerified = null;
    clearTimeout(navState.aiQuickTestTimer);
    if (!token) {
        renderZeroOneQuickStatus('', '');
        return;
    }
    if (token.length >= 12) {
        navState.aiQuickTestTimer = setTimeout(() => {
            testZeroOneQuickConfig({ auto: true });
        }, 350);
    }
};

window.testZeroOneQuickConfig = async function (options = {}) {
    const tokenInput = document.getElementById('navAiQuickToken');
    const urlInput = document.getElementById('navAiQuickBaseUrl');
    const token = (tokenInput ? tokenInput.value : navState.aiQuickDraftToken || '').trim();
    const rawUrl = (urlInput ? urlInput.value : navState.aiQuickDraftBaseUrl || 'http://models.ascend.huawei.com').trim();
    navState.aiQuickDraftToken = token;
    navState.aiQuickDraftBaseUrl = rawUrl || 'http://models.ascend.huawei.com';
    if (!token) {
        if (!options.auto) renderZeroOneQuickStatus('fail', navLocaleText('请先粘贴 01 平台 API Token。', 'Please paste your 01 Platform API Token first.'));
        return false;
    }
    if (token.length < 12) {
        if (!options.auto) renderZeroOneQuickStatus('fail', navLocaleText('API Token 格式疑似过短（至少 12 位），请检查是否复制完整。', 'Token looks too short (at least 12 characters). Please verify the full key.'));
        return false;
    }
    const baseUrl = normalizeZeroOneBaseUrl(rawUrl);
    const verifySsl = isHttpDomainUrl(baseUrl);
    renderZeroOneQuickStatus('testing', navLocaleText('正在验证 Token 与 01 平台连通性（qwen3.8-27b）…', 'Testing 01 Platform connection (qwen3.8-27b)…'));
    const payload = {
        provider: 'openai-compatible',
        authMode: 'bearer',
        verifySsl,
        apiBaseUrl: baseUrl,
        model: 'qwen3.8-27b',
        models: ['qwen3.8-27b'],
        apiKey: token,
        dryRun: true
    };
    try {
        let { res, data, rawText } = await runSingleAiTestRequest('/api/ai-settings/test', payload);
        let usedVerifySsl = verifySsl;
        if (!res.ok || !data.success) {
            const retryVerify = getAutoRetryVerifySslTarget(res, data, payload);
            if (retryVerify !== null) {
                const retry = await runSingleAiTestRequest('/api/ai-settings/test', { ...payload, verifySsl: retryVerify });
                if (retry.res.ok && retry.data.success) {
                    res = retry.res;
                    data = retry.data;
                    rawText = retry.rawText;
                    usedVerifySsl = retryVerify;
                }
            }
        }
        if (!res.ok || !data.success) {
            const err = buildAiTestHttpError(res, data, rawText, payload, Date.now());
            renderZeroOneQuickStatus('fail', `${navLocaleText('连接测试失败：', 'Connection test failed: ')}${err.message}`, err.details?.hint || '');
            return false;
        }
        navState.aiQuickVerified = { token, baseUrl, verifySsl: usedVerifySsl };
        const ms = Number.isFinite(Number(data.durationMs || data.latencyMs)) ? ` (${data.durationMs || data.latencyMs}ms)` : '';
        renderZeroOneQuickStatus('ok', `${navLocaleText('连接成功 · Token 验证通过', 'Connected · Token verified')}${ms}`);
        return true;
    } catch (e) {
        renderZeroOneQuickStatus('fail', `${navLocaleText('连接测试失败：', 'Connection test failed: ')}${e.message}`);
        return false;
    }
};

window.saveZeroOneQuickConfig = async function () {
    const tokenInput = document.getElementById('navAiQuickToken');
    const urlInput = document.getElementById('navAiQuickBaseUrl');
    const saveBtn = document.getElementById('navAiQuickSaveBtn');
    const indicator = document.getElementById('navSettingsSaveState');
    const token = (tokenInput ? tokenInput.value : navState.aiQuickDraftToken || '').trim();
    const rawUrl = (urlInput ? urlInput.value : navState.aiQuickDraftBaseUrl || 'http://models.ascend.huawei.com').trim();
    navState.aiQuickDraftToken = token;
    navState.aiQuickDraftBaseUrl = rawUrl || 'http://models.ascend.huawei.com';
    if (!token || token.length < 12) {
        renderZeroOneQuickStatus('fail', navLocaleText('请先输入有效的 API Token（至少 12 位）后再保存。', 'Enter a valid API Token (at least 12 characters) before saving.'));
        return;
    }
    const baseUrl = normalizeZeroOneBaseUrl(rawUrl);
    const verifySsl = navState.aiQuickVerified?.token === token && navState.aiQuickVerified?.baseUrl === baseUrl
        ? navState.aiQuickVerified.verifySsl
        : isHttpDomainUrl(baseUrl);
    if (saveBtn) saveBtn.disabled = true;
    clearTimeout(navState.aiSaveTimer);
    clearTimeout(navState.aiQuickTestTimer);
    try {
        renderZeroOneQuickStatus('testing', navLocaleText('正在保存并启用全局文字（qwen3.8-27b）、生图（qwen-image-2.1）与视频（minimax-h3）模型…', 'Saving and activating global text (qwen3.8-27b), image (qwen-image-2.1) & video (minimax-h3) models…'));
        let latestStore = null;
        // 优先走原子幂等接口：原地更新并去重，不会产生冗余配置
        const applyRes = await fetch('/api/ai-settings/quick-connect/apply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ apiBaseUrl: baseUrl, apiKey: token, verifySsl })
        });
        if (applyRes.ok) {
            latestStore = await applyRes.json();
        } else if (applyRes.status !== 404) {
            const errBody = await applyRes.json().catch(() => ({}));
            throw new Error(errBody.error || `HTTP ${applyRes.status}`);
        } else {
            // 兼容旧后端 / 测试环境：按三类分别防重查找并更新或新建
            const allProfiles = Array.isArray(navState.aiSettings?.profiles) ? navState.aiSettings.profiles : [];
            const own = allProfiles.filter(p => !p.locked);
            const usedIds = new Set();
            const upsertOne = async ({ category, name, model, allowSample = false }) => {
                const target = own.find(p => !usedIds.has(p.id) && (p.category || 'chat') === category && (p.name === name || String(p.model || '').toLowerCase() === model.toLowerCase() || /models\.ascend\.huawei\.com/i.test(p.apiBaseUrl || '')))
                    || (category === 'video' ? own.find(p => !usedIds.has(p.id) && /models\.ascend\.huawei\.com/i.test(p.apiBaseUrl || '') && /^minimax-h\d+/i.test(String(p.model || ''))) : null)
                    || (allowSample && own.length === 1 && isBuiltInSampleAiProfile(own[0]) ? own[0] : null);
                const payload = {
                    name,
                    category,
                    provider: 'openai-compatible',
                    authMode: 'bearer',
                    verifySsl,
                    apiBaseUrl: baseUrl,
                    model,
                    models: [model],
                    apiKey: token
                };
                if (target) {
                    usedIds.add(target.id);
                    await requestAiProfile(`/api/ai-settings/profiles/${encodeURIComponent(target.id)}`, {
                        method: 'PUT',
                        body: JSON.stringify(payload)
                    });
                    return requestAiProfile(`/api/ai-settings/profiles/${encodeURIComponent(target.id)}/activate`, {
                        method: 'POST'
                    });
                }
                let resStore = await requestAiProfile('/api/ai-settings/profiles', {
                    method: 'POST',
                    body: JSON.stringify({ ...payload, activate: true })
                });
                const createdId = resStore?.createdProfileId
                    || (resStore?.profiles || []).find(p => !p.locked && (p.category || 'chat') === category && p.name === name)?.id;
                const activeField = category === 'image' ? 'activeImageProfileId' : (category === 'video' ? 'activeVideoProfileId' : 'activeProfileId');
                if (createdId && resStore?.[activeField] !== createdId) {
                    resStore = await requestAiProfile(`/api/ai-settings/profiles/${encodeURIComponent(createdId)}/activate`, {
                        method: 'POST'
                    });
                }
                return resStore;
            };
            latestStore = await upsertOne({ category: 'chat', name: '01 平台 · qwen3.8-27b', model: 'qwen3.8-27b', allowSample: true });
            latestStore = await upsertOne({ category: 'image', name: '01 平台 · qwen-image-2.1', model: 'qwen-image-2.1' });
            latestStore = await upsertOne({ category: 'video', name: '01 平台 · minimax-h3', model: 'minimax-h3' });
        }

        navState.aiSettings = latestStore;
        navState.currentEditingModels = null;
        navState.aiSelectedProfileId = navState.aiCategory === 'image'
            ? (navState.aiSettings?.activeImageProfileId || null)
            : (navState.aiCategory === 'video'
                ? (navState.aiSettings?.activeVideoProfileId || null)
                : (navState.aiSettings?.activeProfileId || null));
        navState.aiQuickForceOpen = false;
        navState.aiQuickDraftToken = '';
        navState.aiQuickLastStatus = {
            tone: 'ok',
            text: navLocaleText('连接成功 · 已保存并激活全局文字（qwen3.8-27b）、生图（qwen-image-2.1）与视频（minimax-h3）模型配置', 'Saved & activated global text (qwen3.8-27b), image (qwen-image-2.1) and video (minimax-h3) models')
        };
        if (indicator) indicator.textContent = navT('nav.ai.saved');
        await renderAiSettings(document.getElementById('navSettingsContent'));
    } catch (e) {
        renderZeroOneQuickStatus('fail', `${navLocaleText('保存失败：', 'Save failed: ')}${e.message}`);
    } finally {
        if (saveBtn) saveBtn.disabled = false;
    }
};

window.clearZeroOneQuickConfig = function () {
    clearTimeout(navState.aiQuickTestTimer);
    navState.aiQuickDraftToken = '';
    navState.aiQuickVerified = null;
    const input = document.getElementById('navAiQuickToken');
    if (input) input.value = '';
    renderZeroOneQuickStatus('', '');
};

async function saveAiSettingsNow(options = {}) {
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = navT('nav.ai.saving');
    const profileId = navState.aiSelectedProfileId;
    if (!profileId) throw new Error(navT('nav.ai.noProfile'));
    const res = await fetch(`/api/ai-settings/profiles/${encodeURIComponent(profileId)}`, {
        method: 'PUT',
        headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaderForNav()
        },
        body: JSON.stringify(collectAiSettingsPayload(options))
    });
    if (!res.ok) {
        let message = `HTTP ${res.status}`;
        try {
            const data = await res.json();
            if (data && data.error) message = data.error;
        } catch (e) { }
        throw new Error(message);
    }
    navState.aiSettings = await res.json();
    window.dispatchEvent(new Event('tools:ai-models-changed'));
    const savedProfile = currentAiProfile();
    const tokenInput = document.getElementById('navAiApiKey');
    if (tokenInput) {
        tokenInput.value = '';
        const mode = savedProfile?.authMode || document.getElementById('navAiAuthMode')?.value || 'bearer';
        tokenInput.placeholder = savedProfile?.maskedApiKey
            ? `${navT('nav.ai.plhKeep')}${savedProfile.maskedApiKey}`
            : (mode === 'none' ? navT('nav.ai.plhTokenNone') : navT('nav.ai.plhToken'));
    }
    const headersInput = document.getElementById('navAiExtraHeaders');
    if (headersInput && headersInput.value.trim()) {
        headersInput.value = '';
        headersInput.placeholder = savedProfile?.hasHeaders
            ? navT('nav.ai.jsonSavedPlaceholder')
            : navT('nav.ai.extraHeadersPlaceholder');
    }
    const extraBodyInput = document.getElementById('navAiExtraBody');
    if (extraBodyInput && extraBodyInput.value.trim()) {
        extraBodyInput.value = '';
        extraBodyInput.placeholder = savedProfile?.hasExtraBody
            ? navT('nav.ai.jsonSavedPlaceholder')
            : navT('nav.ai.extraBodyPlaceholder');
    }
    const status = document.querySelector('.nav-ai-status');
    if (status) {
        status.innerHTML = `
            <span>${navEscape(navT(savedProfile?.isActive ? (savedProfile.category === 'video' ? 'nav.ai.videoStatus' : (savedProfile.category === 'image' ? 'nav.ai.imageStatus' : 'nav.ai.chatStatus')) : 'nav.ai.inactiveStatus'))}</span>
            <span>${navEscape(navT('nav.ai.sourcePrefix'))}${navEscape(sourceLabelForAiSettings(savedProfile?.apiKeySource))}</span>
            <span class="${savedProfile?.hasApiKey && !savedProfile?.keyLooksValid ? 'warning' : ''}">${navEscape(keyHealthLabelForAiSettings(savedProfile || {}))}</span>
        `;
    }
    if (indicator) indicator.textContent = navT('nav.ai.saved');
}

window.scheduleAiSettingsSave = function (options = {}) {
    const tokenInput = document.getElementById('navAiApiKey');
    if (tokenInput && tokenInput.value.trim() && !options.tokenTouched) {
        tokenInput.value = '';
        return;
    }
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = navT('nav.ai.waitSave');
    clearTimeout(navState.aiSaveTimer);
    navState.aiSaveTimer = setTimeout(async () => {
        try {
            await saveAiSettingsNow();
        } catch (e) {
            if (indicator) indicator.textContent = navT('nav.set.saveFail') + e.message;
        }
    }, 700);
};

window.clearAiApiKey = async function () {
    try {
        clearTimeout(navState.aiSaveTimer);
        await saveAiSettingsNow({ clearApiKey: true });
    } catch (e) {
        const indicator = document.getElementById('navSettingsSaveState');
        if (indicator) indicator.textContent = `清除失败: ${e.message}`;
    }
};

function updaterStateLabel(state) {
    const key = `nav.up.state.${state || 'idle'}`;
    const label = navT(key);
    return label === key ? (state || 'idle') : label;
}

function setUpdaterBusy(isBusy) {
    document.querySelectorAll('[data-updater-action]').forEach(btn => {
        btn.disabled = Boolean(isBusy);
    });
}

function updateUpdaterPanel(status = navState.updaterStatus || {}) {
    navState.updaterStatus = status || {};
    const state = navState.updaterStatus.state || 'idle';
    const progress = Math.max(0, Math.min(100, Number(navState.updaterStatus.progress) || 0));
    const latest = navState.updaterStatus.latestVersion || '-';
    const message = navState.updaterStatus.message || updaterStateLabel(state);

    const latestEl = document.getElementById('navUpdaterLatest');
    const statusEl = document.getElementById('navUpdaterStatus');
    const progressEl = document.getElementById('navUpdaterProgress');
    const progressTextEl = document.getElementById('navUpdaterProgressText');
    const checkBtn = document.getElementById('navUpdaterCheckBtn');
    const downloadBtn = document.getElementById('navUpdaterDownloadBtn');
    const installBtn = document.getElementById('navUpdaterInstallBtn');

    if (latestEl) latestEl.textContent = latest;
    if (statusEl) statusEl.textContent = `${updaterStateLabel(state)} · ${message}`;
    if (progressEl) progressEl.style.width = `${progress}%`;
    if (progressTextEl) progressTextEl.textContent = `${Math.round(progress)}%`;

    const checking = state === 'checking';
    const downloading = state === 'downloading';
    if (checkBtn) checkBtn.disabled = checking || downloading;
    if (downloadBtn) downloadBtn.disabled = state !== 'available';
    if (installBtn) installBtn.disabled = state !== 'downloaded';
}

async function renderUpdaterSettings(content) {
    if (!window.ToolsUpdater) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.up.unavailable'))}</div>`;
        return;
    }

    let versionInfo;
    let status;
    try {
        versionInfo = await window.ToolsUpdater.getVersion();
        status = await window.ToolsUpdater.getStatus();
    } catch (e) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(e.message || navT('nav.up.unavailable'))}</div>`;
        return;
    }
    navState.updaterVersion = versionInfo;
    navState.updaterStatus = status;

    if (!navState.updaterUnsubscribe) {
        navState.updaterUnsubscribe = window.ToolsUpdater.onStatus((nextStatus) => {
            updateUpdaterPanel(nextStatus);
        });
    }

    content.innerHTML = `
        <div class="nav-settings-help">${navEscape(navT('nav.up.help'))}</div>
        <div class="nav-update-card">
            <div class="nav-update-grid">
                <div class="nav-update-field">
                    <span>${navEscape(navT('nav.up.current'))}</span>
                    <strong>${navEscape(versionInfo.version || '-')}</strong>
                </div>
                <div class="nav-update-field">
                    <span>${navEscape(navT('nav.up.latest'))}</span>
                    <strong id="navUpdaterLatest">${navEscape(status.latestVersion || '-')}</strong>
                </div>
                <div class="nav-update-field">
                    <span>${navEscape(navT('nav.up.packaged'))}</span>
                    <strong>${navEscape(versionInfo.packaged ? navT('nav.up.packagedYes') : navT('nav.up.packagedNo'))}</strong>
                </div>
            </div>
            <div class="nav-update-status">
                <span>${navEscape(navT('nav.up.status'))}</span>
                <strong id="navUpdaterStatus">${navEscape(updaterStateLabel(status.state))} · ${navEscape(status.message || '')}</strong>
            </div>
            <div class="nav-update-progress-row">
                <span>${navEscape(navT('nav.up.progress'))}</span>
                <div class="nav-update-progress">
                    <div id="navUpdaterProgress" style="width:${Math.max(0, Math.min(100, Number(status.progress) || 0))}%"></div>
                </div>
                <b id="navUpdaterProgressText">${Math.round(Number(status.progress) || 0)}%</b>
            </div>
            <div class="nav-backup-toolbar nav-update-actions">
                <button id="navUpdaterCheckBtn" data-updater-action="check" onclick="checkToolsUpdate()">${navEscape(navT('nav.up.btnCheck'))}</button>
                <button id="navUpdaterDownloadBtn" data-updater-action="download" onclick="downloadToolsUpdate()">${navEscape(navT('nav.up.btnDownload'))}</button>
                <button id="navUpdaterInstallBtn" data-updater-action="install" onclick="installToolsUpdate()">${navEscape(navT('nav.up.btnInstall'))}</button>
            </div>
        </div>
    `;
    updateUpdaterPanel(status);
}

window.checkToolsUpdate = async function () {
    if (!window.ToolsUpdater) return;
    setUpdaterBusy(true);
    try {
        updateUpdaterPanel(await window.ToolsUpdater.check());
    } catch (e) {
        updateUpdaterPanel({ state: 'error', message: e.message, progress: 0 });
    } finally {
        setUpdaterBusy(false);
        updateUpdaterPanel(navState.updaterStatus);
    }
};

window.downloadToolsUpdate = async function () {
    if (!window.ToolsUpdater) return;
    try {
        updateUpdaterPanel(await window.ToolsUpdater.download());
    } catch (e) {
        updateUpdaterPanel({ state: 'error', message: e.message, progress: 0 });
    }
};

window.installToolsUpdate = async function () {
    if (!window.ToolsUpdater) return;
    try {
        updateUpdaterPanel(await window.ToolsUpdater.install());
    } catch (e) {
        updateUpdaterPanel({ state: 'error', message: e.message, progress: 100 });
    }
};

function formatBackupSize(bytes) {
    const size = Number(bytes) || 0;
    if (size >= 1024 * 1024 * 1024) return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`;
    if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(2)} MB`;
    if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${size} B`;
}

function formatBackupTime(value) {
    if (!value) return '-';
    try {
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return value;
        return date.toLocaleString('zh-CN', {
            hour12: false,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            timeZoneName: 'short'
        });
    } catch (e) {
        return value;
    }
}

function getLocalTimeZoneLabel() {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || '浏览器本地时区';
    } catch (e) {
        return '浏览器本地时区';
    }
}

async function fetchBackupList() {
    const res = await fetch('/api/global-backup/list', { headers: getAuthHeaderForNav() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

async function fetchRemoteBackupSettings() {
    const res = await fetch('/api/global-backup/remote-settings', { headers: getAuthHeaderForNav() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

async function fetchScheduleBackupSettings() {
    const res = await fetch('/api/global-backup/schedule-settings', { headers: getAuthHeaderForNav() });
    if (res.status === 404) {
        return {
            enabled: true,
            time: '02:00',
            retentionDays: 90,
            maxTotalSizeGB: 10,
            nextRunAt: null,
            lastSuccessAt: null,
            lastBackupName: '',
            lastError: '定时备份接口未加载，请重启后端服务。'
        };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

function renderScheduleBackupSettings(settings = {}) {
    const nextRunText = settings.enabled
        ? formatBackupTime(settings.nextRunAt)
        : navT('nav.bk.scheduleDisabled');
    const lastSuccessText = settings.lastSuccessAt
        ? formatBackupTime(settings.lastSuccessAt)
        : navT('nav.bk.scheduleNotRun');
    return `
        <div class="nav-schedule-backup-card">
            <div class="nav-remote-backup-head">
                <div>
                    <div class="nav-backup-panel-title">${navEscape(navT('nav.bk.scheduleTitle'))}</div>
                    <div class="nav-backup-panel-desc">${navEscape(navT('nav.bk.scheduleDesc'))}</div>
                </div>
                <label class="nav-remote-switch">
                    <input id="scheduleBackupEnabled" type="checkbox" ${settings.enabled !== false ? 'checked' : ''} onchange="scheduleBackupSettingsSave()">
                    ${navEscape(navT('nav.bk.scheduleEnabled'))}
                </label>
            </div>
            <div class="nav-schedule-backup-grid">
                <label>
                    <span>${navEscape(navT('nav.bk.scheduleTime'))}</span>
                    <input id="scheduleBackupTime" type="time" class="nav-settings-input" value="${navEscape(settings.time || '02:00')}" oninput="scheduleBackupSettingsSave()">
                </label>
                <label>
                    <span>${navEscape(navT('nav.bk.scheduleRetention'))}</span>
                    <div class="nav-schedule-retention-row">
                        <input id="scheduleBackupRetentionDays" type="number" min="1" max="3650" step="1" class="nav-settings-input" value="${navEscape(settings.retentionDays || 90)}" oninput="scheduleBackupSettingsSave()">
                        <em>${navEscape(navT('nav.bk.scheduleDays'))}</em>
                    </div>
                </label>
                <label>
                    <span>${navEscape(navT('nav.bk.scheduleCapacity'))}</span>
                    <div class="nav-schedule-retention-row">
                        <input id="scheduleBackupMaxTotalSizeGB" type="number" min="0.1" max="10240" step="0.1" class="nav-settings-input" value="${navEscape(settings.maxTotalSizeGB || 10)}" oninput="scheduleBackupSettingsSave()">
                        <em>${navEscape(navT('nav.bk.scheduleGB'))}</em>
                    </div>
                </label>
                <div class="nav-backup-toolbar nav-remote-backup-actions">
                    <button type="button" onclick="runScheduledBackupNow()">${navEscape(navT('nav.bk.scheduleRun'))}</button>
                </div>
            </div>
            <div class="nav-remote-backup-status">
                <span>${navEscape(navT('nav.bk.scheduleNext'))}${navEscape(nextRunText)}</span>
                <span>${navEscape(navT('nav.bk.scheduleLast'))}${navEscape(lastSuccessText)}</span>
                <span id="scheduleBackupCapacityStatus" class="${settings.capacityExceeded ? 'warning' : ''}">${navEscape(navT('nav.bk.scheduleUsage', { used: formatBackupSize(settings.currentTotalBytes || 0), limit: formatBackupSize(settings.maxTotalBytes || (Number(settings.maxTotalSizeGB || 10) * 1024 * 1024 * 1024)) }))}${settings.capacityExceeded ? ` · ${navEscape(navT('nav.bk.scheduleOver'))}` : ''}</span>
                ${settings.lastBackupName ? `<span>${navEscape(navT('nav.bk.scheduleLastFile'))}${navEscape(settings.lastBackupName)}</span>` : ''}
                ${settings.lastError ? `<span class="warning">${navEscape(navT('nav.bk.scheduleError'))}${navEscape(settings.lastError)}</span>` : ''}
            </div>
        </div>
    `;
}

function renderRemoteBackupSyncSettings(settings = {}) {
    const lastSync = settings.lastSync || {};
    const lastRemote = lastSync.remoteBackup || {};
    const lastCheck = settings.lastCheck || {};
    const checkLatest = lastCheck.latest || {};
    const lastSyncText = lastSync.restoredAt
        ? `${formatBackupTime(lastSync.restoredAt)} · ${lastRemote.name || '-'}`
        : navLocaleText('尚未恢复远端备份', 'No remote backup restored yet');
    const lastCheckText = lastCheck.checkedAt
        ? `${formatBackupTime(lastCheck.checkedAt)} · ${navLocaleText('最新：', 'Latest: ')}${checkLatest.name || '-'}`
        : navLocaleText('尚未检查远端', 'Remote not checked yet');
    return `
        <div class="nav-remote-backup-card">
            <div class="nav-remote-backup-head">
                <div>
                    <div class="nav-backup-panel-title">${navEscape(navT('nav.bk.remoteTitle'))}</div>
                    <div class="nav-backup-panel-desc">${navEscape(navT('nav.bk.remoteDesc'))}</div>
                </div>
                <label class="nav-remote-switch">
                    <input id="remoteBackupEnabled" type="checkbox" ${settings.enabled ? 'checked' : ''} onchange="scheduleRemoteBackupSettingsSave()">
                    ${navEscape(navT('nav.bk.enable'))}
                </label>
            </div>
            <div class="nav-remote-backup-grid">
                <label>
                    <span>${navEscape(navT('nav.bk.remoteDomain'))}</span>
                    <input id="remoteBackupBaseUrl" class="nav-settings-input" value="${navEscape(settings.baseUrl || '')}" placeholder="例如：https://cs.fanxiaolong.uk" oninput="scheduleRemoteBackupSettingsSave()">
                </label>
                <label>
                    <span>${navEscape(navT('nav.bk.remoteUser'))}</span>
                    <input id="remoteBackupUsername" class="nav-settings-input" value="${navEscape(settings.username || '')}" autocomplete="username" oninput="scheduleRemoteBackupSettingsSave()">
                </label>
                <label>
                    <span>${navEscape(navT('nav.bk.remotePwd'))}</span>
                    <input id="remoteBackupPassword" type="password" class="nav-settings-input" autocomplete="new-password" data-lpignore="true" data-1p-ignore="true" placeholder="${settings.hasPassword ? `留空保持当前：${navEscape(settings.maskedPassword || '已保存')}` : navEscape(navT('nav.bk.plhPwd'))}" onfocus="this.dataset.userTouched='1'" oninput="scheduleRemoteBackupSettingsSave({ passwordTouched: this.dataset.userTouched === '1' })">
                </label>
                <div class="nav-remote-checks">
                    <label><input id="remoteBackupCompare" type="checkbox" ${settings.compareBeforeRestore !== false ? 'checked' : ''} onchange="scheduleRemoteBackupSettingsSave()"> ${navEscape(navT('nav.bk.optCompare'))}</label>
                    <label><input id="remoteBackupCreateBeforePull" type="checkbox" ${settings.createRemoteBackupBeforePull !== false ? 'checked' : ''} onchange="scheduleRemoteBackupSettingsSave()"> ${navEscape(navT('nav.bk.optPull'))}</label>
                    <label title="${settings.startupAutoRestoreSupported === false ? navEscape(navT('nav.bk.optAutoDefaultOnly')) : ''}"><input id="remoteBackupAutoRestore" type="checkbox" ${settings.autoRestore ? 'checked' : ''} ${settings.startupAutoRestoreSupported === false ? 'disabled' : ''} onchange="scheduleRemoteBackupSettingsSave()"> ${navEscape(navT('nav.bk.optAuto'))}</label>
                </div>
                ${settings.startupAutoRestoreSupported === false ? `<div class="nav-backup-panel-desc">${navEscape(navT('nav.bk.optAutoDefaultOnly'))}</div>` : ''}
            </div>
            <div class="nav-remote-backup-status">
                <span>${navEscape(navT('nav.bk.stLocal', { tz: getLocalTimeZoneLabel() }))}</span>
                <span>${navEscape(navT('nav.bk.stCheck'))}${navEscape(lastCheckText)}</span>
                <span>${navEscape(navT('nav.bk.stSync'))}${navEscape(lastSyncText)}</span>
                ${settings.lastError ? `<span class="warning">${navEscape(navT('nav.bk.stError'))}${navEscape(settings.lastError)}</span>` : ''}
            </div>
            <div class="nav-backup-toolbar nav-remote-backup-actions">
                <button type="button" onclick="checkRemoteBackupNow()">${navEscape(navT('nav.bk.btnCheck'))}</button>
                <button type="button" onclick="pullRemoteBackupNow(false)">${navEscape(navT('nav.bk.btnPull'))}</button>
                <button type="button" class="danger" onclick="pullRemoteBackupNow(true)">${navEscape(navT('nav.bk.btnForce'))}</button>
                <button type="button" onclick="clearRemoteBackupPassword()">${navEscape(navT('nav.bk.btnClearPwd'))}</button>
            </div>
        </div>
    `;
}

async function renderBackupSettings(content) {
    content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.bk.empty'))}</div>`;
    try {
        const [data, remoteSettings, scheduleSettings] = await Promise.all([
            fetchBackupList(),
            fetchRemoteBackupSettings(),
            fetchScheduleBackupSettings()
        ]);
        if (data.tenantId && data.tenantId !== (navState.activeTenantId || 'default')) {
            throw new Error(navLocaleText(
                `页面数据空间已发生变化（页面：${navState.activeTenantId || 'default'}，服务端：${data.tenantId}），请刷新页面后再操作备份。`,
                `The data scope changed (page: ${navState.activeTenantId || 'default'}, server: ${data.tenantId}). Refresh before using backup actions.`
            ));
        }
        navState.remoteBackupSettings = remoteSettings;
        navState.scheduleBackupSettings = scheduleSettings;
        const targetText = (data.targets || []).map(item => item.relPath || item.path).join('、') || 'backend/data、data';
        const rows = (data.backups || []).map(item => `
            <tr>
                <td>
                    <div class="nav-backup-name" title="${navEscape(item.name)}">
                        ${navEscape(item.name)}
                        ${item.triggerType === 'remote-sync-request' ? `<span class="nav-backup-badge remote">${navEscape(navT('nav.bk.badgeSync'))}</span>` : ''}
                        ${item.triggerType === 'pre-restore' ? `<span class="nav-backup-badge safety">${navEscape(navT('nav.bk.badgeSafe'))}</span>` : ''}
                        ${item.triggerType === 'scheduled-auto' ? `<span class="nav-backup-badge automatic">${navEscape(navT('nav.bk.badgeAuto'))}</span>` : ''}
                    </div>
                    <div class="nav-backup-meta">${formatBackupTime(item.modifiedAt)} · ${formatBackupSize(item.size)}</div>
                    ${item.reason ? `<div class="nav-backup-meta">Reason: ${navEscape(item.reason)}</div>` : ''}
                </td>
                <td class="nav-backup-action-cell">
                    <div class="nav-backup-actions">
                        <button onclick="downloadGlobalBackup('${navEscape(item.name)}')" title="${navEscape(navT('nav.bk.dlTitle'))}">⬇️</button>
                        <button class="danger" onclick="restoreGlobalBackupFromServer('${navEscape(item.name)}')" title="${navEscape(navT('nav.bk.rsTitle'))}">⏪</button>
                        <button class="danger delete" onclick="deleteGlobalBackup('${navEscape(item.name)}')" title="${navEscape(navT('nav.bk.delTitle'))}">🗑️</button>
                    </div>
                </td>
            </tr>
        `).join('');

        content.innerHTML = `
            <div class="nav-settings-help">${navEscape(navT('nav.bk.help', { tenant: activeTenantName(), tenantId: navState.activeTenantId || 'default', target: targetText }))}</div>
            ${renderScheduleBackupSettings(scheduleSettings)}
            ${renderRemoteBackupSyncSettings(remoteSettings)}
            <div class="nav-backup-panel">
                <div>
                    <div class="nav-backup-panel-title">${navEscape(navT('nav.bk.svrTitle'))}</div>
                    <div class="nav-backup-panel-desc">${navEscape(navT('nav.bk.svrDesc'))}</div>
                </div>
                <div class="nav-backup-toolbar">
                    <button onclick="createGlobalBackup(false)">${navEscape(navT('nav.bk.btnCreate'))}</button>
                    <button onclick="createGlobalBackup(true)">${navEscape(navT('nav.bk.btnCreateDL'))}</button>
                </div>
            </div>
            <div class="nav-backup-upload">
                <div>
                    <div class="nav-backup-panel-title">${navEscape(navT('nav.bk.upTitle'))}</div>
                    <div class="nav-backup-panel-desc">${navEscape(navT('nav.bk.upDesc'))}</div>
                </div>
                <input id="globalBackupUploadInput" type="file" accept=".zip,application/zip">
                <button class="danger" onclick="restoreGlobalBackupFromUpload()">${navEscape(navT('nav.bk.btnUp'))}</button>
            </div>
            <div class="nav-account-table-wrap">
                <table class="nav-account-table nav-backup-table">
                    <thead><tr><th>${navEscape(navT('nav.bk.thFile'))}</th><th>${navEscape(navT('nav.bk.thAction'))}</th></tr></thead>
                    <tbody>${rows || `<tr><td colspan="2">${navEscape(navT('nav.bk.noData'))}</td></tr>`}</tbody>
                </table>
            </div>
        `;
    } catch (e) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.bk.fail'))}${navEscape(e.message)}</div>`;
    }
}

async function renderSnapshotPublishSettings(content) {
    const paintSnapshot = (settings, jobs) => {
        if (navState.settingsTab !== 'snapshotPublish') return;
        const configKey = getSnapshotConfigKey(settings);
        const cached = getSnapshotPrereqCache(configKey);
        const prereqClass = cached ? (cached.result.gitFound && cached.result.branchReady ? 'ready' : 'attention') : '';
        const prereqContent = cached ? formatSnapshotPrereqHtml(cached.result) : navEscape(snapshotText('正在检测 Git 与 CodeHub 连接…', 'Checking Git and CodeHub access…'));
        content.innerHTML = `
            <div class="snapshot-settings">
                <div id="snapshotPrerequisites" class="snapshot-prerequisites ${prereqClass}" role="status">${prereqContent}</div>
                <div class="snapshot-hero"><span class="snapshot-hero-icon">↗</span><div><strong>${navEscape(snapshotText('平台工具 · 静态页面发布（Git Pages）', 'Platform Tools · Static Page Publishing (Git Pages)'))}</strong><p>${navEscape(snapshotText('推送与平台一致的主页和只读工具，统一使用本地账号登录。账号密码按推送时同步，修改后请再次推送；站点需使用 HTTPS。', 'Publish the platform homepage and read-only tools with one sign-in using local accounts. Account changes take effect after publishing again. HTTPS is required.'))}</p></div></div>
                <div class="snapshot-fields">
                    <label>${navEscape(snapshotText('推送格式', 'Publishing format'))}<select id="snapshotPublishMode" class="nav-settings-input" onchange="updateSnapshotPublishPathPreview(); restartSnapshotEstimates();"><option value="single" ${settings.publishMode !== 'pages' ? 'selected' : ''}>${navEscape(snapshotText('单文件 HTML（数据内嵌）', 'Single HTML (embedded data)'))}</option><option value="pages" ${settings.publishMode === 'pages' ? 'selected' : ''}>${navEscape(snapshotText('Pages 分离版（HTML + JSON + 附件）', 'Split Pages (HTML + JSON + evidence)'))}</option></select><small>${navEscape(snapshotText('下载按钮始终导出可离线查看的单 HTML。Pages 分离版按工具目录存储文件，仅提交有变化的文件。', 'The download button always exports a standalone offline HTML. Split Pages stores assets under the tool directory and commits only changed files.'))}</small></label>
                    <label>${navEscape(snapshotText('远端仓库地址（推荐）', 'Remote Git URL (recommended)'))}<input id="snapshotRemoteUrl" class="nav-settings-input" value="${navEscape(settings.remoteUrl || '')}" placeholder="https://codehub.example.com/team/project.git" autocomplete="off"><small>${navEscape(snapshotText('HTTPS 或 SSH；不要在地址中包含密码或 Token。服务器需已配置 Git 认证。填写后优先使用此地址。', 'HTTPS or SSH; never put a password or token in the URL. Git authentication must be configured on the server. This takes priority when set.'))}</small></label>
                    <label>${navEscape(snapshotText('本地 Git 镜像仓库（可选）', 'Local Git mirror (optional)'))}<input id="snapshotRepoDir" class="nav-settings-input" value="${navEscape(settings.repoDir || '')}" placeholder="D:\\03-工具开发\\privacy-policy-main\\CNBG\\_CS\\_Tools\\_Platform" autocomplete="off"><small>${navEscape(snapshotText('远端地址留空时读取此目录的 origin；不覆盖镜像工作区。', 'When the remote URL is empty, its origin is used. The mirror checkout remains untouched.'))}</small></label>
                    <label>${navEscape(snapshotText('目标分支', 'Target branch'))}<input id="snapshotBranch" class="nav-settings-input" value="${navEscape(settings.branch || 'master')}" autocomplete="off"></label>
                    <label>${navEscape(snapshotText('仓库内 HTML 路径模板', 'HTML path template in repository'))}<input id="snapshotFile" class="nav-settings-input" value="${navEscape(settings.file || '{toolSlug}/index.html')}" placeholder="{toolSlug}/index.html" autocomplete="off" oninput="updateSnapshotPublishPathPreview()"><small>${navEscape(snapshotText('{toolSlug} 使用平台页面或工具的稳定标识。仓库根目录 index.html 将作为工具菜单；更改路径不会自动删除旧路径。', '{toolSlug} uses the stable platform page or tool identifier. Root index.html is reserved for the tool menu; changing paths does not delete old files.'))}</small><small id="snapshotPathPreview" class="snapshot-path-preview">${navEscape(snapshotText('实际页面：', 'Resolved page: '))}${navEscape(settings.resolvedFile || '{toolSlug}/index.html')}${settings.publishMode === 'pages' ? ` · ${navEscape(snapshotText('数据目录：', 'Data directory: '))}${navEscape((settings.resolvedFile || '{toolSlug}/index.html').replace(/[^/]+$/, 'data/'))}` : ''}</small></label>
                </div>
                <div class="snapshot-security">
                    <div class="snapshot-security-head">
                        <div>
                            <strong>${navEscape(snapshotText('已接入静态发布的工具', 'Tools with Snapshot Publishing'))}</strong>
                            <p>${navEscape(snapshotText('勾选参与全量与定时推送的平台页面和工具。默认统一登录；勾选免密码可直接访问。数据抓取可展示脚本，浏览器插件安装包不发布。', 'Choose platform pages and tools for full and scheduled publishing. One sign-in covers private pages; public pages open directly. Capture scripts are included; browser extension packages are excluded.'))}</p>
                        </div>
                        <input type="search" id="snapshotToolsFilter" class="nav-settings-input" style="max-width: 170px; padding: 5px 10px; font-size: 12px; margin-left: auto;" placeholder="${navEscape(snapshotText('搜索工具…', 'Filter tools…'))}" oninput="filterSnapshotTools(this.value)">
                    </div>
                    <div class="snapshot-tools-toolbar">
                        <button type="button" onclick="toggleAllSnapshotTools(true)">${navEscape(snapshotText('全选可推送工具', 'Select eligible tools'))}</button>
                        <button type="button" onclick="toggleAllSnapshotTools(false)">${navEscape(snapshotText('取消全选', 'Clear selection'))}</button>
                        <small>${navEscape(snapshotText('达到 10 MiB 或 100 个文件的工具自动跳过；仅可从该工具顶部强制推送。', 'Tools at 10 MiB or 100 files are skipped; use Force publish from that tool’s top menu.'))}</small>
                    </div>
                    <div class="snapshot-tools-list">
                        ${(settings.tools || [
                            { toolSlug: 'department-reward-penalty', name: '负向事件管理', encryptionEnabled: settings.encryptionEnabled, hasPassword: settings.hasPassword, enabled: true },
                            { toolSlug: 'reward-program', name: '奖励申报与评优', encryptionEnabled: false, hasPassword: false, enabled: true }
                        ]).filter(t => !['f12-to-extension', 'python-updater'].includes(t.toolSlug)).map(t => `
                            <div class="snapshot-tool-item" data-tool-slug="${navEscape(t.toolSlug)}">
                                <div class="snapshot-tool-row">
                                    <label class="snapshot-tool-enable">
                                        <input type="checkbox" id="snapshotToolEnabled_${navEscape(t.toolSlug)}" ${t.enabled !== false ? 'checked' : ''}>
                                        <strong>${navEscape(t.name || t.toolSlug)}</strong>
                                        <small class="snapshot-tool-slug">${navEscape(t.toolSlug)}</small>
                                    </label>
                                    <div class="snapshot-tool-meta-right">
                                        ${t.platformPage ? `<label><input type="checkbox" id="snapshotToolPublic_${navEscape(t.toolSlug)}" ${t.publicAccess ? 'checked' : ''}> ${navEscape(snapshotText('免密码访问', 'Access without sign-in'))}</label><button type="button" onclick="startSnapshotPublish({ toolSlug: '${navEscape(t.toolSlug)}', force: true })">${navEscape(snapshotText('单独强制推送', 'Force publish this page'))}</button>` : ''}
                                        <button type="button" class="snapshot-tool-size-badge pending" id="snapshotToolSize_${navEscape(t.toolSlug)}" title="${navEscape(snapshotText('点击重新预估此工具大小', 'Click to re-estimate data volume'))}" onclick="estimateSingleSnapshotTool('${navEscape(t.toolSlug)}')">
                                            <span class="snapshot-size-loading-dot"></span>
                                            <span class="snapshot-size-text">${navEscape(snapshotText('待预估', 'Pending'))}</span>
                                        </button>
                                    </div>
                                </div>
                                <div class="snapshot-tool-warning-row" id="snapshotToolWarning_${navEscape(t.toolSlug)}" style="display:none"></div>
                            </div>
                        `).join('')}
                    </div>
                </div>
                <div class="snapshot-schedule"><div><strong>${navEscape(snapshotText('自动同步', 'Automatic sync'))}</strong><p>${navEscape(snapshotText('后台按周期生成最新只读快照；不需要打开工具页面。仅在服务端或绿色版程序运行时执行。', 'The backend periodically generates a fresh read-only snapshot without opening the tool page. It runs only while the server or portable app is running.'))}</p></div><label class="snapshot-schedule-toggle"><input id="snapshotScheduleEnabled" type="checkbox" ${settings.scheduleEnabled ? 'checked' : ''}> ${navEscape(snapshotText('启用定时推送', 'Enable scheduled publishing'))}</label><label class="snapshot-interval">${navEscape(snapshotText('每隔', 'Every'))} <input id="snapshotIntervalMinutes" class="nav-settings-input" type="number" min="5" max="1440" step="1" value="${Number(settings.intervalMinutes) || 60}"> ${navEscape(snapshotText('分钟', 'minutes'))}</label><div class="snapshot-schedule-status">${settings.scheduleEnabled ? `${navEscape(snapshotText('下次计划执行：', 'Next scheduled run: '))}${navEscape(settings.nextRunAt ? new Date(settings.nextRunAt).toLocaleString() : '-')}` : navEscape(snapshotText('自动推送未启用', 'Scheduled publishing is off'))}${settings.lastAutoError ? `<br>${navEscape(snapshotText('最近调度错误：', 'Last scheduling error: '))}${navEscape(settings.lastAutoError)}` : ''}</div></div>
                <div class="snapshot-actions"><button type="button" onclick="saveSnapshotPublishSettings()">${navEscape(snapshotText('保存推送配置', 'Save destination'))}</button><button type="button" onclick="startSnapshotPublish({ force: true })" title="${navEscape(snapshotText('即使文件未变更，也强制向远端提交并推送，以触发 Pages 重新部署', 'Force a Git commit & push even if no file changes, triggering Pages redeploy'))}">${navEscape(snapshotText('强制推送', 'Force publish'))}</button><button type="button" class="snapshot-primary" onclick="startSnapshotPublish()">${navEscape(snapshotText('生成并推送快照', 'Generate & publish'))}</button></div>
                <div class="snapshot-history-head"><strong>${navEscape(snapshotText('推送历史', 'Publishing history'))}</strong><button type="button" onclick="renderSnapshotPublishSettings(document.getElementById('navSettingsContent'))">↻ ${navEscape(snapshotText('刷新', 'Refresh'))}</button></div>
                <div class="snapshot-history">${jobs.length ? jobs.map(job => `<button type="button" class="snapshot-history-item" data-job-id="${navEscape(job.id)}"><span class="snapshot-dot ${navEscape(job.status)}"></span><span><strong>${job.trigger === 'scheduled' ? navEscape(snapshotText('定时', 'Scheduled')) + ' · ' : ''}${navEscape(job.stage)}</strong><small>${navEscape(new Date(job.createdAt).toLocaleString())} · ${navEscape(job.path)}</small></span><span class="snapshot-percent">${Number(job.progress)}%</span></button>`).join('') : `<div class="snapshot-history-empty">${navEscape(snapshotText('还没有推送记录', 'No publishing runs yet'))}</div>`}</div>
            </div>`;
        content.querySelectorAll('[data-job-id]').forEach(button => button.addEventListener('click', () => openSnapshotPublishProgress(button.dataset.jobId)));
        startSnapshotToolsEstimateQueue();
        if (!cached) {
            checkSnapshotPrerequisites({ settings });
        }
    };

    const cachedSnapshot = navState._snapshotPublishCache;
    if (cachedSnapshot) {
        paintSnapshot(cachedSnapshot.settings, cachedSnapshot.jobs);
    } else {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(snapshotText('正在读取推送配置与历史…', 'Loading publishing settings and history…'))}</div>`;
    }
    try {
        const [settings, jobs] = await Promise.all([snapshotApi('/settings'), snapshotApi('/jobs')]);
        const prevSerialized = cachedSnapshot ? JSON.stringify(cachedSnapshot) : '';
        navState._snapshotPublishCache = { settings, jobs };
        if (navState.settingsTab !== 'snapshotPublish') return;
        if (!cachedSnapshot || (prevSerialized !== JSON.stringify(navState._snapshotPublishCache) && !content.contains(document.activeElement))) {
            paintSnapshot(settings, jobs);
        }
    } catch (error) {
        if (!cachedSnapshot && navState.settingsTab === 'snapshotPublish') {
            content.innerHTML = `<div class="nav-settings-empty">${navEscape(snapshotText('读取失败：', 'Failed to load: '))}${navEscape(error.message)}</div>`;
        }
    }
}

window.restartSnapshotEstimates = function () {
    if (snapshotEstimateAbortController) {
        snapshotEstimateAbortController.abort();
        snapshotEstimateAbortController = null;
    }
    startSnapshotToolsEstimateQueue();
};

window.estimateSingleSnapshotTool = async function (toolSlug) {
    const badge = document.getElementById('snapshotToolSize_' + toolSlug);
    const item = document.querySelector(`.snapshot-tool-item[data-tool-slug="${toolSlug}"]`);
    const warnRow = document.getElementById('snapshotToolWarning_' + toolSlug);
    const mode = document.getElementById('snapshotPublishMode')?.value || 'pages';
    if (!badge || !item) return;
    markSnapshotEstimatePending(item);
    const requestId = item.dataset.estimateRequest = String(Date.now()) + Math.random();
    badge.className = 'snapshot-tool-size-badge loading';
    badge.innerHTML = `<span class="snapshot-size-loading-dot"></span><span class="snapshot-size-text">${navEscape(snapshotText('预估中…', 'Estimating…'))}</span>`;

    try {
        const res = await snapshotApi('/estimate/' + encodeURIComponent(toolSlug) + '?mode=' + encodeURIComponent(mode) + '&refresh=1');
        if (item.dataset.estimateRequest !== requestId) return;
        applyToolEstimateResult(toolSlug, res, badge, item, warnRow);
    } catch (err) {
        if (item.dataset.estimateRequest === requestId) failSnapshotEstimate(item, badge);
    }
};

function applyToolEstimateResult(toolSlug, res, badge, item, warnRow) {
    if (!badge || !res || !item?.isConnected) return;
    const countText = snapshotText(`${res.fileCount} 个文件`, `${res.fileCount} files`);
    const sizeText = res.totalSizeFormatted || '0 B';
    const reduced = res.demoLevel === 'latest' || res.demoLevel === 'empty';
    const blocked = (res.isHeavy && !reduced) || res.supported === false;
    item.dataset.estimateState = blocked ? 'blocked' : 'ready';
    const checkbox = document.getElementById('snapshotToolEnabled_' + toolSlug);
    if (checkbox) {
        checkbox.disabled = blocked;
        checkbox.checked = !blocked && item.dataset.requestedEnabled === '1';
    }
    badge.className = 'snapshot-tool-size-badge badge-' + (blocked ? 'danger' : reduced ? 'warning' : res.warningLevel || 'normal');
    badge.title = snapshotText('点击重新预估此工具大小', 'Click to re-estimate data volume');
    badge.innerHTML = `${blocked ? '⚠️ ' : ''}<span class="snapshot-size-text">${navEscape(countText)} · ${navEscape(sizeText)}</span>`;
    item.classList.toggle('snapshot-tool-heavy', blocked);
    if (warnRow) {
        warnRow.style.display = blocked || reduced ? 'flex' : 'none';
        warnRow.className = 'snapshot-tool-warning-row snapshot-heavy-warning';
        warnRow.textContent = res.demoLevel === 'latest'
            ? snapshotText('完整快照超限，自动发布仅包含最新数据的演示。', 'The full snapshot exceeds the size limit. Only the latest data will be published.')
            : res.demoLevel === 'empty'
                ? snapshotText('快照数据超限，自动发布不带业务数据的演示页面。', 'Snapshot data exceeds the size limit. The demo page will be published without business data.')
                : blocked ? snapshotText('批量与定时推送自动跳过，已发布版本保留。请打开该工具，在顶部选择“强制推送”单独更新；不会截断历史数据。', 'Skipped in bulk and scheduled publishing; the published version is retained. Open this tool and use Force publish from its top menu. History is preserved.') : '';
    }
}

window.toggleAllSnapshotTools = function (checked) {
    document.querySelectorAll('.snapshot-tool-item[data-tool-slug]').forEach(item => {
        if (item.hidden) return;
        item.dataset.requestedEnabled = checked ? '1' : '0';
        const checkbox = document.getElementById('snapshotToolEnabled_' + item.dataset.toolSlug);
        if (checkbox) checkbox.checked = !checkbox.disabled && checked;
    });
};

function markSnapshotEstimatePending(item) {
    const input = document.getElementById('snapshotToolEnabled_' + item.dataset.toolSlug);
    if (input) {
        if (!input.disabled) item.dataset.requestedEnabled = input.checked ? '1' : '0';
        input.disabled = true; input.checked = false;
    }
    item.dataset.estimateState = 'pending';
}

function failSnapshotEstimate(item, badge) {
    item.dataset.estimateState = 'error';
    badge.className = 'snapshot-tool-size-badge error';
    badge.textContent = snapshotText('预估失败，点击重试', 'Estimate failed; click to retry');
}

function startSnapshotToolsEstimateQueue() {
    if (snapshotEstimateAbortController) {
        snapshotEstimateAbortController.abort();
    }
    const ac = new AbortController();
    snapshotEstimateAbortController = ac;

    const items = Array.from(document.querySelectorAll('.snapshot-tool-item[data-tool-slug]'));
    if (!items.length) return;

    const mode = document.getElementById('snapshotPublishMode')?.value || 'pages';

    // 初始将所有 badge 标记为待预估
    items.forEach(item => {
        markSnapshotEstimatePending(item);
        item.dataset.estimateRequest = '';
        const slug = item.dataset.toolSlug;
        const badge = document.getElementById('snapshotToolSize_' + slug);
        if (badge) {
            badge.className = 'snapshot-tool-size-badge pending';
            badge.innerHTML = `<span class="snapshot-size-text">${navEscape(snapshotText('排队中…', 'Queued…'))}</span>`;
        }
    });

    // 串行预估，避免同时生成多个业务快照；屏幕上看得到的工具先估，往下滚的再排后面。
    const viewport = document.getElementById('navSettingsContent')?.getBoundingClientRect();
    const onScreen = item => { const rect = item.getBoundingClientRect(); return !viewport || (rect.bottom > viewport.top && rect.top < viewport.bottom); };
    const ordered = [...items.filter(onScreen), ...items.filter(item => !onScreen(item))];
    (async () => {
        for (const item of ordered) {
            if (ac.signal.aborted) return;
            const slug = item.dataset.toolSlug;
            if (!slug) continue;
            const badge = document.getElementById('snapshotToolSize_' + slug);
            const warnRow = document.getElementById('snapshotToolWarning_' + slug);
            if (!badge || item.dataset.estimateState !== 'pending' || item.dataset.estimateRequest) continue;
            const requestId = item.dataset.estimateRequest = String(Date.now()) + Math.random();

            badge.className = 'snapshot-tool-size-badge loading';
            badge.innerHTML = `<span class="snapshot-size-loading-dot"></span><span class="snapshot-size-text">${navEscape(snapshotText('预估中…', 'Estimating…'))}</span>`;

            try {
                const res = await snapshotApi('/estimate/' + encodeURIComponent(slug) + '?mode=' + encodeURIComponent(mode), {
                    signal: ac.signal
                });
                if (ac.signal.aborted) return;
                if (item.dataset.estimateRequest !== requestId) continue;
                applyToolEstimateResult(slug, res, badge, item, warnRow);
            } catch (err) {
                if (ac.signal.aborted) return;
                if (item.dataset.estimateRequest === requestId) failSnapshotEstimate(item, badge);
            }

            // 每个工具之间让出一帧，保持页面可操作（原来固定等 60ms，几十个工具要多等好几秒）
            await new Promise(r => setTimeout(r, 16));
        }
    })().catch(() => {});
}

window.filterSnapshotTools = function (query) {
    const q = String(query || '').trim().toLowerCase();
    document.querySelectorAll('.snapshot-tool-item[data-tool-slug]').forEach(item => {
        const slug = (item.dataset.toolSlug || '').toLowerCase();
        const name = (item.querySelector('strong')?.textContent || '').toLowerCase();
        const match = !q || slug.includes(q) || name.includes(q);
        item.style.display = match ? '' : 'none';
    });
};

window.updateSnapshotPublishPathPreview = function () {
    const preview = document.getElementById('snapshotPathPreview');
    const input = document.getElementById('snapshotFile');
    if (!preview || !input) return;
    const path = input.value.trim().replace('{toolSlug}', 'department-reward-penalty');
    const valid = path !== 'index.html' && /^[\w./-]+\.html$/.test(path) && !path.startsWith('/') && !path.split('/').some(part => !part || part === '..');
    preview.textContent = valid ? snapshotText('实际页面：', 'Resolved page: ') + path + (document.getElementById('snapshotPublishMode')?.value === 'pages' ? ' · ' + snapshotText('数据目录：', 'Data directory: ') + path.replace(/[^/]+$/, 'data/') : '') : snapshotText('路径格式无效，请使用 {toolSlug}/index.html 等相对路径', 'Invalid path. Use a relative path such as {toolSlug}/index.html');
};

function renderInitializationSettings(content) {
    content.innerHTML = `
        <div class="nav-settings-help">${navEscape(navT('nav.init.help'))}</div>
        <section class="nav-init-card">
            <div>
                <div class="nav-backup-panel-title">🚀 ${navEscape(navT('nav.init.quickTitle'))}</div>
                <div class="nav-backup-panel-desc">${navEscape(navT('nav.init.quickDesc'))}</div>
            </div>
            <button type="button" onclick="enableQuickStartMode()">${navEscape(navT('nav.init.quickButton'))}</button>
        </section>
        <section class="nav-init-card danger-zone">
            <div>
                <div class="nav-init-danger-label">⚠ ${navEscape(navT('nav.init.dangerLabel'))}</div>
                <div class="nav-backup-panel-title">${navEscape(navT('nav.init.resetTitle'))}</div>
                <div class="nav-backup-panel-desc">${navEscape(navT('nav.init.resetDesc'))}</div>
                <div class="nav-init-note">${navEscape(navT('nav.init.resetArchive'))}</div>
            </div>
            <button type="button" class="danger" onclick="factoryResetProgramData()">${navEscape(navT('nav.init.resetButton'))}</button>
        </section>
        <div id="navInitializationStatus" class="nav-init-status" role="status"></div>
    `;
}

function setInitializationStatus(message, tone = '') {
    const element = document.getElementById('navInitializationStatus');
    if (!element) return;
    element.textContent = message || '';
    element.className = `nav-init-status ${tone}`.trim();
}

window.enableQuickStartMode = async function () {
    const confirmed = await showPlatformConfirm({
        title: navT('nav.init.quickConfirmTitle'),
        message: navT('nav.init.quickConfirmMessage'),
        hint: navT('nav.init.quickConfirmHint'),
        cancelText: navT('nav.set.restore.cancel'),
        confirmText: navT('nav.init.quickButton')
    });
    if (!confirmed) return;
    setInitializationStatus(navT('nav.init.quickRunning'));
    try {
        const response = await fetch('/api/onboarding/defaults/apply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ importScripts: true, importMetricRules: true })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        const result = data.state?.result;
        if (!data.success || !result) throw new Error(navT('nav.init.quickMissingResult'));
        const { scriptsAdded = 0, targetsAdded = 0, preferencesAdded = 0, groupsAdded = 0, categoriesAdded = 0 } = result;
        const rulesAdded = targetsAdded + preferencesAdded;
        if (!scriptsAdded && !rulesAdded && !groupsAdded && !categoriesAdded) {
            setInitializationStatus(navT('nav.init.quickUpToDate'), 'success');
            return;
        }
        const message = navT('nav.init.quickSuccess')
            .replace('{scripts}', scriptsAdded)
            .replace('{rules}', rulesAdded)
            .replace('{groups}', groupsAdded)
            .replace('{categories}', categoriesAdded);
        setInitializationStatus(message, 'success');
    } catch (error) {
        setInitializationStatus(navT('nav.init.failed') + error.message, 'error');
    }
};

window.factoryResetProgramData = async function () {
    const confirmed = await showPlatformTypedConfirm({
        title: navT('nav.init.resetConfirmTitle'),
        message: navT('nav.init.resetConfirmMessage'),
        hint: navT('nav.init.resetConfirmHint'),
        placeholder: navT('nav.init.resetPlaceholder'),
        requiredText: 'RESET',
        cancelText: navT('nav.set.restore.cancel'),
        confirmText: navT('nav.init.resetAction')
    });
    if (!confirmed) return;
    setInitializationStatus(navT('nav.init.resetRunning'));
    try {
        const response = await fetch('/api/onboarding/factory-reset', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ confirmation: 'RESET' })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        const successKey = data.needsRestart === false ? 'nav.init.resetSuccessNoRestart' : 'nav.init.resetSuccess';
        setInitializationStatus(navT(successKey).replace('{backup}', data.backup || '-'), 'success');
        const keepPrefs = ['tools_theme', 'tools_lang', 'tools_language'].map(key => [key, localStorage.getItem(key)]);
        localStorage.clear();
        keepPrefs.forEach(([key, value]) => { if (value !== null) localStorage.setItem(key, value); });
        sessionStorage.clear();
        if (data.needsRestart === false) setTimeout(() => { window.location.href = './login.html'; }, 900);
    } catch (error) {
        setInitializationStatus(navT('nav.init.failed') + error.message, 'error');
    }
};

function customToolDependencyBadges(tool) {
    const dependencies = tool.dependencies || {};
    const badges = [
        `<span class="nav-custom-backup-badge files">${navEscape(customToolBackupText('nav.ctbk.files', { count: tool.fileCount || 0 }))}</span>`,
        `<span class="nav-custom-backup-badge state">${navEscape(navT('nav.ctbk.serverState'))}</span>`
    ];
    const mappings = [
        ['localStorageKeys', 'nav.ctbk.localState', 'local'],
        ['platformApiPaths', 'nav.ctbk.apiDeps', 'api'],
        ['externalUrls', 'nav.ctbk.externalDeps', 'external'],
        ['indexedDbNames', 'nav.ctbk.indexedDb', 'warning']
    ];
    mappings.forEach(([field, key, tone]) => {
        const count = Array.isArray(dependencies[field]) ? dependencies[field].length : 0;
        if (count) badges.push(`<span class="nav-custom-backup-badge ${tone}">${navEscape(customToolBackupText(key, { count }))}</span>`);
    });
    return badges.join('');
}

async function renderCustomToolBackupSettings(content) {
    content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.ctbk.loading'))}</div>`;
    try {
        const res = await fetch('/api/custom-tools/backup/summary', { headers: getAuthHeaderForNav() });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        navState.customToolBackupSummary = data;
        const tools = Array.isArray(data.tools) ? data.tools : [];
        content.innerHTML = `
            <div class="nav-settings-help">${navEscape(navT('nav.ctbk.help'))}</div>
            <div class="nav-custom-backup-portability">
                <div class="nav-custom-backup-portability-icon">🧭</div>
                <div><strong>${navEscape(navT('nav.ctbk.portabilityTitle'))}</strong><p>${navEscape(navT('nav.ctbk.portability'))}</p></div>
            </div>
            <section class="nav-custom-backup-card">
                <div class="nav-custom-backup-head">
                    <div><div class="nav-backup-panel-title">${navEscape(navT('nav.ctbk.exportTitle'))}</div><div class="nav-backup-panel-desc">${navEscape(navT('nav.ctbk.exportDesc'))}</div></div>
                    <div id="customToolBackupSelectionSummary" class="nav-custom-backup-selection"></div>
                </div>
                <div class="nav-custom-backup-list">
                    ${tools.map(tool => `
                        <label class="nav-custom-backup-tool">
                            <input type="checkbox" data-custom-backup-slug="${navEscape(tool.slug)}" checked onchange="updateCustomToolBackupSelectionSummary()">
                            <span class="nav-custom-backup-tool-icon">${navEscape(tool.icon || '🧩')}</span>
                            <span class="nav-custom-backup-tool-main">
                                <strong>${navEscape(tool.name || tool.slug)}</strong>
                                <code>${navEscape(tool.slug)}</code>
                                <span class="nav-custom-backup-badges">${customToolDependencyBadges(tool)}</span>
                            </span>
                            <span class="nav-custom-backup-size">${navEscape(formatBackupSize(tool.totalBytes || 0))}</span>
                        </label>
                    `).join('') || `<div class="nav-settings-empty">${navEscape(navT('nav.ctbk.empty'))}</div>`}
                </div>
                ${tools.length ? `<div class="nav-backup-toolbar nav-custom-backup-actions">
                    <button type="button" onclick="setAllCustomToolBackupSelections(true)">${navEscape(navT('nav.ctbk.btnAll'))}</button>
                    <button type="button" onclick="setAllCustomToolBackupSelections(false)">${navEscape(navT('nav.ctbk.btnNone'))}</button>
                    <button type="button" class="primary" onclick="exportCustomToolBackup()">${navEscape(navT('nav.ctbk.btnExport'))}</button>
                </div>` : ''}
            </section>
            <section class="nav-custom-backup-card restore">
                <div><div class="nav-backup-panel-title">${navEscape(navT('nav.ctbk.restoreTitle'))}</div><div class="nav-backup-panel-desc">${navEscape(navT('nav.ctbk.restoreDesc'))}</div></div>
                <div class="nav-custom-backup-restore-row">
                    <input id="customToolBackupRestoreInput" type="file" accept=".zip,application/zip">
                    <select id="customToolBackupConflictStrategy" class="nav-settings-input">
                        <option value="replace">${navEscape(navT('nav.ctbk.strategyReplace'))}</option>
                        <option value="skip">${navEscape(navT('nav.ctbk.strategySkip'))}</option>
                    </select>
                    <button type="button" class="danger" onclick="restoreCustomToolBackup()">${navEscape(navT('nav.ctbk.btnRestore'))}</button>
                </div>
            </section>
        `;
        updateCustomToolBackupSelectionSummary();
    } catch (e) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.ctbk.fail'))}${navEscape(e.message)}</div>`;
    }
}

async function renderMediaSettings(content) {
    const hasCache = Boolean(navState.mediaOverviewCache && navState.mediaVideosCache);
    if (hasCache) {
        renderMediaSettingsHtml(content, navState.mediaOverviewCache, navState.mediaVideosCache, navState.mediaCategoriesCache || []);
    } else {
        content.innerHTML = `<div class="nav-settings-empty">${navLocaleText('正在加载媒体资源库…', 'Loading media library…')}</div>`;
    }
    try {
        const [overviewRes, videosRes] = await Promise.all([
            fetch('/api/media/admin/overview', { headers: getAuthHeaderForNav() }),
            fetch('/api/media/admin/videos', { headers: getAuthHeaderForNav() })
        ]);

        if (!overviewRes.ok || !videosRes.ok) {
            throw new Error(navLocaleText(`无法获取媒体资源数据 (HTTP ${overviewRes.status}/${videosRes.status})`, `Could not load media data (HTTP ${overviewRes.status}/${videosRes.status})`));
        }

        const overview = await overviewRes.json();
        const videosData = await videosRes.json();
        navState.mediaOverviewCache = overview;
        navState.mediaVideosCache = videosData.data || [];
        navState.mediaCategoriesCache = videosData.categories || [];
        if (navState.settingsTab !== 'media') return;

        const subtitle = document.getElementById('navSettingsSubtitle');
        if (subtitle && typeof getNavSettingsSubtitle === 'function') {
            subtitle.textContent = getNavSettingsSubtitle();
        }

        if (!hasCache || !content.contains(document.activeElement)) {
            renderMediaSettingsHtml(content, overview, navState.mediaVideosCache, navState.mediaCategoriesCache);
        }
    } catch (e) {
        if (!hasCache && navState.settingsTab === 'media') {
            content.innerHTML = `<div class="nav-settings-empty" style="color:#ef4444;">${navLocaleText('加载媒体资源管理失败：', 'Failed to load media settings: ')}${navEscape(e.message)}</div>`;
        }
    }
}

function renderMediaSettingsHtml(content, overview, videos, categories) {
    const managedCategories = categories.filter(category => category.id !== 'all');
    const categoryCount = category => videos.filter(video => {
        if (category.folder) return video.folder === category.folder || video.category === category.id;
        return video.category === category.id;
    }).length;

    const activeFilter = navState.mediaCategoryFilter || 'all';
    const query = (navState.mediaSearchQuery || '').trim().toLowerCase();
    const feiniu = overview.feiniu || {
        url: 'https://feiniu.fanxiaolong.uk/v',
        username: 'admin',
        hasPassword: true,
        enabled: true,
        serverName: '雪花肥牛',
        connected: false,
        totalVideos: 0,
        lastError: ''
    };

    let filteredVideos = videos;
    if (activeFilter !== 'all') {
        filteredVideos = filteredVideos.filter(v => (v.folder || '') === activeFilter || v.category === activeFilter);
    }
    if (query) {
        filteredVideos = filteredVideos.filter(v =>
            (v.title && v.title.toLowerCase().includes(query)) ||
            (v.fileName && v.fileName.toLowerCase().includes(query)) ||
            (v.tags && v.tags.some(t => t.toLowerCase().includes(query)))
        );
    }

    content.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:16px;">
            <!-- 媒体资源总开关控制卡片 -->
            <div class="nav-media-enable-banner" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:14px; padding:14px 18px; border-radius:12px; border:1px solid ${overview.enabled ? '#86efac' : 'var(--v2-line, #e2e8f0)'}; background:${overview.enabled ? 'linear-gradient(135deg, rgba(240, 253, 244, 0.95) 0%, rgba(220, 252, 231, 0.6) 100%)' : 'var(--v2-chip, #f8fafc)'}; transition:all 0.2s ease;">
                <div style="display:flex; align-items:center; gap:12px; min-width:240px; flex:1;">
                    <div style="width:40px; height:40px; border-radius:10px; display:flex; align-items:center; justify-content:center; font-size:22px; background:${overview.enabled ? '#dcfce7' : '#e2e8f0'}; flex-shrink:0;">
                        🎬
                    </div>
                    <div>
                        <div style="display:flex; align-items:center; gap:8px;">
                            <span style="font-size:14px; font-weight:700; color:var(--v2-ink, #0f172a);">
                                ${navLocaleText('媒体资源点播功能', 'Media Resources & Cinema Feature')}
                            </span>
                            <span id="mediaFeatureStatusBadge" style="padding:2px 8px; border-radius:999px; font-size:11px; font-weight:700; background:${overview.enabled ? '#16a34a' : '#94a3b8'}; color:#fff;">
                                ${overview.enabled ? navLocaleText('已启用', 'Enabled') : navLocaleText('未启用', 'Disabled')}
                            </span>
                        </div>
                        <div style="font-size:12px; color:var(--v2-ink3, #64748b); margin-top:2px; line-height:1.4;">
                            ${overview.enabled
                                ? navLocaleText('已启用：登录页正显示「🎬 影视作品」入口，点播大厅开放访问。', 'Enabled: Login page displays the "🎬 Cinema" entry, cinema lobby is accessible.')
                                : navLocaleText('启用后，登录页才会显示「🎬 影视作品」按钮和功能；未启用时影视作品功能不可用且不显示。', 'When enabled, the login page displays the "🎬 Cinema" button and feature; otherwise it is unavailable and hidden.')
                            }
                        </div>
                    </div>
                </div>
                <div style="display:flex; align-items:center; gap:10px;">
                    <label class="nav-media-toggle-switch" style="display:inline-flex; align-items:center; gap:8px; cursor:pointer; user-select:none; padding:6px 12px; border-radius:8px; background:rgba(255,255,255,0.7); border:1px solid ${overview.enabled ? '#bbf7d0' : '#cbd5e1'};">
                        <input type="checkbox" id="mediaFeatureEnabledSwitch" ${overview.enabled ? 'checked' : ''} onchange="toggleMediaFeatureEnabled(this.checked)" style="width:18px; height:18px; cursor:pointer; accent-color:#16a34a;">
                        <span style="font-size:13px; font-weight:700; color:var(--v2-ink, #1e293b);">
                            ${navLocaleText('启用媒体资源功能', 'Enable Media Resources')}
                        </span>
                    </label>
                </div>
            </div>

            <!-- 资产总体概况卡片 -->
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(160px, 1fr)); gap:12px;">
                <div class="nav-media-stat-card" style="border:1px solid #e2e8f0; border-radius:10px; padding:14px;">
                    <div style="font-size:12px; color:var(--v2-ink3, #64748b); margin-bottom:4px;">${navLocaleText('🎬 视频资产总数', '🎬 Videos')}</div>
                    <div style="font-size:22px; font-weight:800; color:var(--v2-ink, #0f172a);">${overview.totalVideos} <span style="font-size:12px; font-weight:500; color:var(--v2-ink3, #64748b);">${navLocaleText('部', 'videos')}</span></div>
                </div>
                <div class="nav-media-stat-card" style="border:1px solid #e2e8f0; border-radius:10px; padding:14px;">
                    <div style="font-size:12px; color:var(--v2-ink3, #64748b); margin-bottom:4px;">${navLocaleText('📁 分类文件夹', '📁 Folders')}</div>
                    <div style="font-size:22px; font-weight:800; color:var(--v2-ink, #0f172a);">${overview.totalCategories} <span style="font-size:12px; font-weight:500; color:var(--v2-ink3, #64748b);">${navLocaleText('个', 'folders')}</span></div>
                </div>
                <div class="nav-media-stat-card" style="border:1px solid #e2e8f0; border-radius:10px; padding:14px;">
                    <div style="font-size:12px; color:var(--v2-ink3, #64748b); margin-bottom:4px;">${navLocaleText('💾 媒体库占用', '💾 Library size')}</div>
                    <div style="font-size:22px; font-weight:800; color:#6366f1;">${overview.totalSizeFormatted}</div>
                </div>
                <div class="nav-media-stat-card" style="border:1px solid #e2e8f0; border-radius:10px; padding:14px;">
                    <div style="font-size:12px; color:var(--v2-ink3, #64748b); margin-bottom:4px;">${navLocaleText('💽 磁盘可用空间', '💽 Free disk space')}</div>
                    <div style="font-size:22px; font-weight:800; color:#10b981;">${overview.disk.freeGb} <span style="font-size:12px; font-weight:500; color:var(--v2-ink3, #64748b);">${navLocaleText('GB 可用', 'GB free')}</span></div>
                </div>
            </div>

            <!-- 飞牛影视远程对接配置卡片 -->
            <div class="nav-media-remote-card" style="border:1px solid #bfdbfe; border-radius:12px; padding:16px;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span style="font-size:15px; font-weight:800; color:var(--v2-ink, #0f172a);">${navLocaleText('☁️ 飞牛影视对接', '☁️ Feiniu Media connection')}</span>
                        ${feiniu.connected
                            ? `<span style="display:inline-flex; align-items:center; gap:4px; padding:3px 10px; border-radius:999px; background:#dcfce7; color:#15803d; font-size:12px; font-weight:600;">${navLocaleText(`● 已连接「${navEscape(feiniu.serverName || '飞牛影视')}」· 同步 ${Number(feiniu.totalVideos) || 0} 部视频`, `● Connected to “${navEscape(feiniu.serverName || 'Feiniu')}” · ${Number(feiniu.totalVideos) || 0} videos synced`)}</span>`
                            : (!feiniu.enabled
                                ? `<span style="display:inline-flex; align-items:center; gap:4px; padding:3px 10px; border-radius:999px; background:var(--v2-chip, #e2e8f0); color:var(--v2-ink3, #475569); font-size:12px; font-weight:600;">${navLocaleText('⏸️ 已暂停对接', '⏸️ Connection paused')}</span>`
                                : `<span style="display:inline-flex; align-items:center; gap:4px; padding:3px 10px; border-radius:999px; background:#fef3c7; color:#b45309; font-size:12px; font-weight:600;">⚠️ ${navLocaleText('未连接', 'Not connected')}${feiniu.lastError ? navLocaleText('：', ': ') + navEscape(feiniu.lastError) : ''}</span>`
                            )
                        }
                    </div>
                    <div style="display:flex; align-items:center; gap:8px;">
                        <label style="display:inline-flex; align-items:center; gap:6px; font-size:12px; font-weight:600; color:var(--v2-ink, #334155); cursor:pointer;">
                            <input type="checkbox" id="feiniuEnabledInput" ${feiniu.enabled !== false ? 'checked' : ''} style="width:15px; height:15px; accent-color:#2563eb;">
                            <span>${navLocaleText('启用飞牛片源接入', 'Enable Feiniu source')}</span>
                        </label>
                    </div>
                </div>
                <div class="nav-media-feiniu-fields">
                    <label style="display:block; font-size:12px; font-weight:600; color:var(--v2-ink, #334155);">
                        ${navLocaleText('对接链接', 'Server URL')}
                        <input type="url" id="feiniuUrlInput" class="nav-settings-input" value="${navEscape(feiniu.url || 'https://feiniu.fanxiaolong.uk/v')}" placeholder="https://feiniu.fanxiaolong.uk/v" style="display:block; width:100%; box-sizing:border-box; margin-top:4px; padding:8px 10px; border-radius:8px; font-size:13px;">
                    </label>
                    <label style="display:block; font-size:12px; font-weight:600; color:var(--v2-ink, #334155);">
                        ${navLocaleText('账号', 'Username')}
                        <input type="text" id="feiniuUsernameInput" class="nav-settings-input" value="${navEscape(feiniu.username || 'admin')}" placeholder="${navLocaleText('输入飞牛账号', 'Feiniu username')}" autocomplete="username" style="display:block; width:100%; box-sizing:border-box; margin-top:4px; padding:8px 10px; border-radius:8px; font-size:13px;">
                    </label>
                    <label style="display:block; font-size:12px; font-weight:600; color:var(--v2-ink, #334155);">
                        ${navLocaleText('密码', 'Password')}
                        <input type="password" id="feiniuPasswordInput" class="nav-settings-input" value="${feiniu.hasPassword ? '********' : ''}" placeholder="${navLocaleText('输入飞牛密码', 'Feiniu password')}" autocomplete="current-password" style="display:block; width:100%; box-sizing:border-box; margin-top:4px; padding:8px 10px; border-radius:8px; font-size:13px;">
                    </label>
                    <div style="display:flex; align-items:center; gap:8px; height:38px;">
                        <button type="button" onclick="saveFeiniuMediaConfig(this)" style="height:38px; padding:0 16px; background:linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%); color:#fff; border:1px solid #1d4ed8; border-radius:8px; font-size:13px; font-weight:600; cursor:pointer; white-space:nowrap; display:inline-flex; align-items:center; justify-content:center; gap:6px; box-shadow:0 1px 3px rgba(37,99,235,0.25); box-sizing:border-box; margin:0 !important; transition:all 0.15s ease;" onmouseover="this.style.filter='brightness(1.08)'" onmouseout="this.style.filter='none'">
                            <span>🔗</span> ${navLocaleText('保存并对接', 'Save & connect')}
                        </button>
                        <button type="button" onclick="syncFeiniuMediaCatalog(this)" style="height:38px; padding:0 14px; background:var(--v2-card, #fff); color:var(--v2-ink, #334155); border:1px solid var(--v2-line, #cbd5e1); border-radius:8px; font-size:13px; font-weight:600; cursor:pointer; white-space:nowrap; display:inline-flex; align-items:center; justify-content:center; gap:6px; box-shadow:0 1px 2px rgba(0,0,0,0.04); box-sizing:border-box; margin:0 !important; transition:all 0.15s ease;" onmouseover="this.style.borderColor='#2563eb';this.style.color='#2563eb';this.style.background='#eff6ff'" onmouseout="this.style.borderColor='var(--v2-line, #cbd5e1)';this.style.color='var(--v2-ink, #334155)';this.style.background='var(--v2-card, #fff)'" title="${navLocaleText('立即从飞牛影视同步影片列表', 'Sync the video list from Feiniu now')}">
                            <span>🔄</span> ${navLocaleText('同步片库', 'Sync library')}
                        </button>
                    </div>
                </div>
            </div>

            <!-- 操作工具条 -->
            <div class="nav-media-toolbar-card" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; padding:12px 14px; border:1px solid var(--v2-line, #e2e8f0); border-radius:10px; background:var(--v2-side, #ffffff);">
                <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                    <button type="button" onclick="openCreateMediaFolderModal()" style="height:36px; padding:0 14px; background:linear-gradient(135deg, #6366f1 0%, #4f46e5 100%); color:#fff; border:1px solid #4f46e5; border-radius:8px; font-size:13px; font-weight:600; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:6px; box-shadow:0 1px 3px rgba(99,102,241,0.25); white-space:nowrap; box-sizing:border-box; margin:0 !important; transition:all 0.15s ease;" onmouseover="this.style.filter='brightness(1.08)'" onmouseout="this.style.filter='none'">
                        <span style="font-size:15px; font-weight:700; line-height:1;">+</span> ${navLocaleText('新建分类文件夹', 'New folder')}
                    </button>
                    <button type="button" onclick="openImportLocalMediaModal()" style="height:36px; padding:0 14px; background:linear-gradient(135deg, #0ea5e9 0%, #0284c7 100%); color:#fff; border:1px solid #0284c7; border-radius:8px; font-size:13px; font-weight:600; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:6px; box-shadow:0 1px 3px rgba(14,165,233,0.25); white-space:nowrap; box-sizing:border-box; margin:0 !important; transition:all 0.15s ease;" onmouseover="this.style.filter='brightness(1.08)'" onmouseout="this.style.filter='none'">
                        <span>📥</span> ${navLocaleText('本地目录一键导入', 'Import from this device')}
                    </button>
                    <a href="${window.ToolsNavigation.toolUrl('/cinema')}" target="_blank" style="height:36px; padding:0 14px; background:var(--v2-card, #fff); color:var(--v2-ink, #334155); border:1px solid var(--v2-line, #cbd5e1); border-radius:8px; font-size:13px; font-weight:600; text-decoration:none; display:inline-flex; align-items:center; justify-content:center; gap:6px; box-shadow:0 1px 2px rgba(0,0,0,0.04); white-space:nowrap; box-sizing:border-box; margin:0 !important; transition:all 0.15s ease;" onmouseover="this.style.borderColor='#6366f1';this.style.color='#4f46e5';this.style.background='#f5f3ff'" onmouseout="this.style.borderColor='var(--v2-line, #cbd5e1)';this.style.color='var(--v2-ink, #334155)';this.style.background='var(--v2-card, #fff)'">
                        <span>🎬</span> ${navLocaleText('预览点播大厅', 'Open cinema')} ↗
                    </a>
                </div>
                <div style="display:flex; align-items:center; gap:8px;">
                    <button type="button" onclick="renderMediaSettings(document.getElementById('navSettingsContent'))" style="height:36px; padding:0 14px; background:var(--v2-card, #fff); color:var(--v2-ink2, #475569); border:1px solid var(--v2-line, #cbd5e1); border-radius:8px; font-size:13px; font-weight:600; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:6px; box-shadow:0 1px 2px rgba(0,0,0,0.04); white-space:nowrap; box-sizing:border-box; margin:0 !important; transition:all 0.15s ease;" onmouseover="this.style.borderColor='#94a3b8';this.style.color='#0f172a';this.style.background='var(--v2-chip, #f8fafc)'" onmouseout="this.style.borderColor='var(--v2-line, #cbd5e1)';this.style.color='var(--v2-ink2, #475569)';this.style.background='var(--v2-card, #fff)'" title="重新扫描磁盘视频与片库">
                        <span>🔄</span> ${navLocaleText('刷新', 'Refresh')}
                    </button>
                </div>
            </div>

            <!-- 分类切换与实时筛选 -->
            <div class="nav-media-filter-row">
                <div class="nav-media-category-tabs" aria-label="${navEscape(navT('nav.media.categoryFilter'))}">
                    <button type="button" class="tab-item" aria-pressed="${activeFilter === 'all'}" onclick="switchMediaCategoryFilter('all')" style="border-radius:20px; padding:4px 14px; font-size:12px; font-weight:600; cursor:pointer; border:1px solid ${activeFilter === 'all' ? '#6366f1' : 'var(--v2-line, #cbd5e1)'}; background:${activeFilter === 'all' ? '#6366f1' : 'var(--v2-chip, #fff)'}; color:${activeFilter === 'all' ? '#fff' : 'var(--v2-ink2, #475569)'};">
                        ${navLocaleText('全部', 'All')} (${videos.length})
                    </button>
                    ${managedCategories.map(c => {
        const filterValue = c.folder || c.id;
        const cnt = categoryCount(c);
        const isAct = activeFilter === filterValue;
        return `
                            <button type="button" class="tab-item" aria-pressed="${isAct}" onclick="switchMediaCategoryFilter('${navEscape(filterValue)}')" style="border-radius:20px; padding:4px 14px; font-size:12px; font-weight:600; cursor:pointer; border:1px solid ${isAct ? '#6366f1' : 'var(--v2-line, #cbd5e1)'}; background:${isAct ? '#6366f1' : 'var(--v2-chip, #fff)'}; color:${isAct ? '#fff' : 'var(--v2-ink2, #475569)'}; display:inline-flex; align-items:center; gap:4px;">
                                <span>${c.icon || '📁'}</span> ${navEscape(c.name || filterValue || navLocaleText('独家影院', 'Exclusive'))} (${cnt})
                            </button>
                        `;
    }).join('')}
                </div>
                <label class="nav-media-search">
                    <span aria-hidden="true">🔍</span>
                    <input type="search" id="mediaSearchInput" value="${navEscape(navState.mediaSearchQuery)}" placeholder="${navLocaleText('搜索片名、文件名或标签…', 'Search title, file name or tag…')}" oninput="handleMediaSearchInput(this.value)" aria-label="${navEscape(navT('nav.media.searchLabel'))}">
                </label>
            </div>

            <!-- 视频表格管理区 -->
            <div style="background:var(--v2-side, #fff); border:1px solid var(--v2-line, #e2e8f0); border-radius:10px; overflow:hidden;">
                <div class="nav-media-table-scroll">
                    <table class="nav-media-table">
                        <thead>
                            <tr style="background:var(--v2-chip, #f8fafc); border-bottom:1px solid var(--v2-line, #e2e8f0); color:var(--v2-ink3, #64748b); font-weight:600;">
                                <th style="padding:10px 12px; width:70px;">${navLocaleText('封面', 'Poster')}</th>
                                <th style="padding:10px 12px;">${navLocaleText('片名 & 文件名', 'Title & file')}</th>
                                <th style="padding:10px 12px; width:130px;">${navLocaleText('所属分类', 'Folder')}</th>
                                <th style="padding:10px 12px; width:100px;">${navLocaleText('大小规格', 'Size & format')}</th>
                                <th style="padding:10px 12px; width:248px; text-align:center;">${navLocaleText('操作', 'Actions')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${filteredVideos.length === 0 ? `
                                <tr>
                                    <td colspan="5" style="padding:40px; text-align:center; color:#94a3b8;">${navLocaleText('未找到匹配的视频媒体文件', 'No matching videos')}</td>
                                </tr>
                            ` : filteredVideos.map(item => `
                                <tr style="border-bottom:1px solid #f1f5f9; transition:background 0.15s;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background='transparent'">
                                    <td style="padding:8px 12px;">
                                        <div onclick="previewMediaVideo('${navEscape(item.src)}', '${navEscape(item.title)}')" style="width:64px; height:40px; border-radius:4px; overflow:hidden; position:relative; cursor:pointer; background:#000;">
                                            <img src="${item.poster || './tp-static/frontend/assets/videos/龙餐馆_poster.jpg'}" style="width:100%; height:100%; object-fit:cover;" loading="lazy">
                                            <div style="position:absolute; inset:0; display:flex; align-items:center; justify-content:center; background:rgba(0,0,0,0.3); opacity:0; transition:opacity 0.2s;" onmouseover="this.style.opacity='1'" onmouseout="this.style.opacity='0'">
                                                <span style="color:#fff; font-size:14px;">▶</span>
                                            </div>
                                        </div>
                                    </td>
                                    <td style="padding:8px 12px;">
                                        <div style="font-weight:600; color:#0f172a; margin-bottom:2px; display:flex; align-items:center; gap:6px;" title="${navEscape(item.title)}">
                                            <span>${navEscape(item.title)}</span>
                                            ${item.source === 'feiniu' ? `<span style="padding:1px 6px; border-radius:999px; background:#dbeafe; color:#1d4ed8; font-size:10px; font-weight:700;">☁️ ${navLocaleText('飞牛', 'Feiniu')}</span>` : ''}
                                        </div>
                                        <div class="nav-media-item-meta">
                                            <span class="nav-media-file-name">${navEscape(item.fileName)}</span>
                                            <label class="nav-media-priority" title="${navLocaleText('数字越小，在影视作品展播中越靠前', 'Lower numbers appear earlier in the cinema')}">
                                                <span>${navLocaleText('优先级', 'Priority')}</span>
                                                <input type="number" step="1" value="${Number.isSafeInteger(item.order) ? item.order : 1000}" onchange="setMediaPriority('${navEscape(item.id)}', this.value, this)" aria-label="${navEscape(item.title)} 展播优先级">
                                            </label>
                                        </div>
                                    </td>
                                    <td style="padding:8px 12px;">
                                        <span style="display:inline-block; padding:2px 8px; border-radius:12px; background:#eff6ff; color:#2563eb; font-size:11px; font-weight:500;">
                                            ${navEscape(item.categoryName || item.folder || navLocaleText('独家影院', 'Exclusive'))}
                                        </span>
                                    </td>
                                    <td style="padding:8px 12px;">
                                        <div style="font-weight:500; color:var(--v2-ink2, #334155);">${navEscape(item.fileSizeFormatted)}</div>
                                        <div style="font-size:11px; color:#94a3b8;">${navEscape(item.format)} · ${navEscape(item.resolution || 'HD')}</div>
                                    </td>
                                    <td style="padding:8px 12px; text-align:center;">
                                        <div class="nav-media-row-actions">
                                            <button type="button" class="nav-media-action" onclick="previewMediaVideo('${navEscape(item.src)}', '${navEscape(item.title)}')" title="在线预览播放">
                                                👁️ ${navLocaleText('预览', 'Preview')}
                                            </button>
                                            <button type="button" class="nav-media-action" onclick="openEditMediaModal('${navEscape(item.id)}')" title="${navLocaleText('修改标题、分类与简介', 'Edit title, folder and description')}">
                                                ✏️ ${navLocaleText('编辑', 'Edit')}
                                            </button>
                                            ${item.source === 'feiniu' ? `
                                                <span style="font-size:11px; color:#64748b; padding:0 6px;" title="${navLocaleText('飞牛远程流媒体', 'Streamed from Feiniu')}">☁️ ${navLocaleText('远程源', 'Remote')}</span>
                                            ` : `
                                                <button type="button" class="nav-media-action" onclick="extractMediaPoster('${navEscape(item.id)}')" title="${navLocaleText('重新截取高清封面帧', 'Grab a new poster frame')}">
                                                    🖼️ ${navLocaleText('抽帧', 'Poster')}
                                                </button>
                                                <button type="button" class="nav-media-action danger" onclick="deleteMediaVideo('${navEscape(item.id)}', '${navEscape(item.title)}')" title="${navLocaleText('彻底删除该视频', 'Delete this video')}" aria-label="删除 ${navEscape(item.title)}">
                                                    🗑️
                                                </button>
                                            `}
                                        </div>
                                    </td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            </div>

            <!-- 分类文件夹管理卡片 -->
            <div class="nav-media-folder-card" style="border:1px solid #e2e8f0; border-radius:10px; padding:14px;">
                <div style="font-size:13px; font-weight:700; color:var(--v2-ink, #0f172a); margin-bottom:10px;">${navLocaleText('📁 现有分类文件夹列表', '📁 Folders')}</div>
                <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(240px, 1fr)); gap:10px;">
                    ${managedCategories.map(cat => {
        const f = cat.folder || '';
        const isFeiniuCat = cat.source === 'feiniu' || String(cat.id || '').startsWith('feiniu-');
        const isSystem = !f || f === 'film' || isFeiniuCat;
        const cnt = categoryCount(cat);
        return `
                            <div class="nav-media-folder-item" style="border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px; display:flex; justify-content:space-between; align-items:center;">
                                <div>
                                    <div style="font-weight:600; font-size:13px; color:var(--v2-ink, #0f172a);">${cat.icon || '📁'} ${navEscape(cat.name || f || '独家影院')}</div>
                                    <div style="font-size:11px; color:var(--v2-ink3, #64748b); margin-top:2px;">${navLocaleText('目录', 'Folder')}: ${f ? navEscape(f) : navLocaleText('根目录', 'Root')} · ${cnt} ${navLocaleText('部视频', 'videos')}</div>
                                    <label class="nav-media-priority" title="${navLocaleText('数字越小，分类越靠前', 'Lower numbers come first')}" style="margin-top:6px;">
                                        <span>${navLocaleText('分类优先级', 'Folder priority')}</span>
                                        <input type="number" step="1" value="${Number.isSafeInteger(cat.order) ? cat.order : 0}" onchange="setMediaCategoryPriority('${navEscape(cat.id)}', this.value, this)" aria-label="${navEscape(cat.name || f)} 分类优先级">
                                    </label>
                                </div>
                                <div style="display:flex; gap:4px;">
                                    ${!isFeiniuCat ? `
                                        <button type="button" class="nav-settings-add" onclick="openEditMediaCategoryModal('${navEscape(cat.id)}')" style="border-radius:6px;padding:3px 9px;font-size:11px;font-weight:600;cursor:pointer;" title="${navLocaleText('设置分类访问保护', 'Set access protection')}">
                                            ${cat.protected ? '🔒 PIN' : navLocaleText('设置', 'Settings')}
                                        </button>
                                    ` : ''}
                                    ${!isSystem ? `
                                        <button type="button" class="nav-settings-add danger" onclick="deleteMediaFolder('${navEscape(f)}')" style="border-radius:6px; padding:3px 9px; font-size:11px; font-weight:600; cursor:pointer;" title="${navLocaleText('删除分类', 'Delete folder')}">
                                            删除
                                        </button>
                                    ` : `<span style="font-size:11px; color:var(--v2-ink3, #94a3b8);">${isFeiniuCat ? navLocaleText('飞牛媒体库', 'Feiniu library') : navLocaleText('系统内置', 'Built-in')}</span>`}
                                </div>
                            </div>
                        `;
    }).join('')}
                </div>
            </div>
        </div>
    `;
}

// 切换媒体资源点播功能启用/停用总开关
window.toggleMediaFeatureEnabled = async function (enabled) {
    const sw = document.getElementById('mediaFeatureEnabledSwitch');
    if (sw) sw.disabled = true;
    try {
        const res = await fetch('/api/media/admin/status', {
            method: 'POST',
            headers: {
                ...getAuthHeaderForNav(),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ enabled: Boolean(enabled) })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
            throw new Error(data.error || navLocaleText('保存媒体资源功能开关失败', 'Could not save the media switch'));
        }
        showNavToast(data.message || (enabled ? navLocaleText('媒体资源功能已启用', 'Media Resources enabled') : navLocaleText('媒体资源功能已停用', 'Media Resources disabled')));
        await renderMediaSettings(document.getElementById('navSettingsContent'));
    } catch (err) {
        showNavToast(err.message || navLocaleText('操作失败', 'Action failed'), 'error');
        if (sw) {
            sw.disabled = false;
            sw.checked = !enabled;
        }
    }
};

// 保存并对接飞牛影视配置
window.saveFeiniuMediaConfig = async function (btn) {
    const urlInput = document.getElementById('feiniuUrlInput');
    const usernameInput = document.getElementById('feiniuUsernameInput');
    const passwordInput = document.getElementById('feiniuPasswordInput');
    const enabledInput = document.getElementById('feiniuEnabledInput');

    const url = (urlInput?.value || 'https://feiniu.fanxiaolong.uk/v').trim() || 'https://feiniu.fanxiaolong.uk/v';
    const username = (usernameInput?.value || 'admin').trim() || 'admin';
    const password = passwordInput?.value || '';
    const enabled = enabledInput ? Boolean(enabledInput.checked) : true;

    const origText = btn ? btn.textContent : '';
    if (btn) {
        btn.disabled = true;
        btn.textContent = navLocaleText('⏳ 正在对接…', '⏳ Connecting…');
    }
    try {
        const res = await fetch('/api/media/admin/feiniu/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ url, username, password, enabled })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        await renderMediaSettings(document.getElementById('navSettingsContent'));
        showPlatformNotice({
            title: navLocaleText('飞牛影视对接成功', 'Connected to Feiniu'),
            message: data.message || navLocaleText('飞牛影视配置已保存并完成影片同步。', 'Feiniu settings saved and videos synced.'),
            tone: 'success'
        });
    } catch (error) {
        if (btn) {
            btn.disabled = false;
            btn.textContent = origText || navLocaleText('🔗 保存并对接', '🔗 Save & connect');
        }
        showPlatformNotice({
            title: navLocaleText('飞牛影视对接失败', 'Could not connect to Feiniu'),
            message: error.message || navLocaleText('请检查飞牛影视地址、账号与密码是否正确。', 'Check the Feiniu URL, username and password.'),
            tone: 'error'
        });
    }
};

// 手动立即同步飞牛影视片库
window.syncFeiniuMediaCatalog = async function (btn) {
    const origText = btn ? btn.textContent : '';
    if (btn) {
        btn.disabled = true;
        btn.textContent = navLocaleText('⏳ 同步中…', '⏳ Syncing…');
    }
    try {
        const res = await fetch('/api/media/admin/feiniu/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        await renderMediaSettings(document.getElementById('navSettingsContent'));
        showPlatformNotice({
            title: navLocaleText('飞牛片库已同步', 'Feiniu library synced'),
            message: data.message || navLocaleText('已同步最新飞牛影视列表。', 'The latest Feiniu list has been synced.'),
            tone: 'success'
        });
    } catch (error) {
        if (btn) {
            btn.disabled = false;
            btn.textContent = origText || navLocaleText('🔄 同步片库', '🔄 Sync library');
        }
        showPlatformNotice({
            title: navLocaleText('同步失败', 'Sync failed'),
            message: error.message || navLocaleText('无法从飞牛影视拉取最新列表。', 'Could not fetch the latest list from Feiniu.'),
            tone: 'error'
        });
    }
};

// 客户端即时筛选分类
window.switchMediaCategoryFilter = function (category) {
    navState.mediaCategoryFilter = category;
    const content = document.getElementById('navSettingsContent');
    if (content && navState.mediaOverviewCache) {
        renderMediaSettingsHtml(content, navState.mediaOverviewCache, navState.mediaVideosCache, navState.mediaCategoriesCache);
    }
};

// 客户端即时搜索
window.handleMediaSearchInput = function (val) {
    navState.mediaSearchQuery = val;
    clearTimeout(navState.mediaSearchTimer);
    navState.mediaSearchTimer = setTimeout(() => {
        const content = document.getElementById('navSettingsContent');
        if (!content || !navState.mediaOverviewCache) return;
        renderMediaSettingsHtml(content, navState.mediaOverviewCache, navState.mediaVideosCache, navState.mediaCategoriesCache);
        const input = document.getElementById('mediaSearchInput');
        if (input) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
        }
    }, 180);
};

window.setMediaPriority = async function (videoId, value, input) {
    const order = Number(value);
    if (!Number.isSafeInteger(order)) {
        showPlatformNotice({
            title: navLocaleText('输入提示', 'Check the value'),
            message: navLocaleText('优先级请输入整数；数字越小，展播顺序越靠前。', 'Priority must be a whole number; lower numbers appear earlier.'),
            tone: 'info'
        });
        return;
    }
    if (input) input.disabled = true;
    try {
        const response = await fetch(`/api/media/admin/videos/${encodeURIComponent(videoId)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ order })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        await renderMediaSettings(document.getElementById('navSettingsContent'));
    } catch (error) {
        if (input) input.disabled = false;
        showPlatformNotice({
            title: navLocaleText('保存失败', 'Save failed'),
            message: navLocaleText(`优先级保存失败：${error.message}`, `Could not save the priority: ${error.message}`),
            tone: 'error'
        });
    }
};

// 播放预览弹窗
window.previewMediaVideo = function (src, title) {
    let modal = document.getElementById('mediaPreviewModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'mediaPreviewModal';
        modal.className = 'nav-media-preview-modal';
        modal.addEventListener('click', event => {
            if (event.target === modal) closeMediaPreview();
        });
        document.body.appendChild(modal);
    }
    modal.innerHTML = `
        <div class="nav-media-preview-dialog" role="dialog" aria-modal="true" aria-label="${navLocaleText('播放预览：', 'Preview: ')}${navEscape(title)}">
            <div class="nav-media-preview-head">
                <div class="nav-media-preview-title">🎬 ${navLocaleText('播放预览：', 'Preview: ')}${navEscape(title)}</div>
                <button type="button" class="nav-media-preview-back" onclick="closeMediaPreview()">← ${navEscape(navT('nav.media.previewBack'))}</button>
            </div>
            <div class="nav-media-preview-player">
                <video id="previewVideoEl" src="${navEscape(src)}" controls autoplay playsinline></video>
            </div>
        </div>
    `;
    modal.style.display = 'flex';
    modal.querySelector('.nav-media-preview-back')?.focus();
};

// 媒体分类与设备文件导入
function openMediaForm(importing) {
    document.getElementById('mediaFormDialog')?.remove();
    const dialog = document.createElement('dialog');
    dialog.id = 'mediaFormDialog';
    if (importing) dialog.classList.add('is-importing');
    dialog.style.cssText = `position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);margin:0;width:min(${importing ? '650px' : '520px'},calc(100vw - 32px));max-height:85vh;padding:26px 28px;border:1px solid rgba(148,163,184,0.35);border-radius:18px;background:var(--v2-bg, #ffffff);color:var(--v2-ink, #172033);box-shadow:0 28px 80px rgba(15,23,42,0.28);overflow:auto;z-index:100005;`;
    dialog.innerHTML = `
        <form method="dialog" style="margin:0;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
                <h2 style="margin:0;font-size:20px;font-weight:700;color:var(--v2-ink, #0f172a);">${importing ? navLocaleText('📥 导入媒体', '📥 Import media') : navLocaleText('📁 新建分类', '📁 New folder')}</h2>
                <button type="button" id="mediaFormCloseX" title="${navLocaleText('关闭', 'Close')}" style="border:none;background:none;font-size:22px;line-height:1;color:var(--v2-ink3, #94a3b8);cursor:pointer;padding:4px 6px;border-radius:6px;transition:all .15s ease;">×</button>
            </div>
            <p style="color:var(--v2-ink3, #64748b);font-size:13px;line-height:1.6;margin:0 0 16px;">${importing ? navLocaleText('从此设备选择文件夹或多个视频，上传至指定分类。同名文件会自动重命名。', 'Choose a folder or several videos on this device and upload them to a folder. Files with the same name are renamed automatically.') : navLocaleText('为视频创建一个分类，例如：经典纪录片、少儿动画。', 'Create a folder for videos, such as Documentaries or Kids.')}</p>
            <label style="display:block;font-size:13px;font-weight:600;color:var(--v2-ink, #1e293b);margin-bottom:6px;">分类名称
                <input id="mediaFormName" class="nav-settings-input" required maxlength="80" placeholder="${navLocaleText('输入分类名称', 'Folder name')}" style="display:block;width:100%;box-sizing:border-box;margin:6px 0 16px;padding:10px 12px;border-radius:8px;font-size:14px;outline:none;">
            </label>
            ${!importing ? `
                <label style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:var(--v2-ink, #1e293b);margin:0 0 10px;">
                    <input id="mediaFormProtected" type="checkbox" style="width:16px;height:16px;accent-color:#6366f1;">
                    🔒 ${navLocaleText('设为 PIN 保护分类', 'Protect with a PIN')}
                </label>
                <label id="mediaFormPinWrap" style="display:none;font-size:13px;font-weight:600;color:var(--v2-ink, #1e293b);margin-bottom:12px;">4 位 PIN
                    <input id="mediaFormPin" class="nav-settings-input" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="${navLocaleText('输入 4 位数字', '4 digits')}" style="display:block;width:100%;box-sizing:border-box;margin:6px 0 4px;padding:10px 12px;border-radius:8px;font-size:14px;outline:none;">
                    <span style="font-size:11px;font-weight:400;color:var(--v2-ink3, #64748b);">${navLocaleText('分类名称会显示，内容需验证 PIN 后才会加载。', 'The folder name stays visible; its videos load only after the PIN is entered.')}</span>
                </label>
            ` : ''}
            ${importing ? `
                <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
                    <button type="button" class="nav-media-action" id="mediaChooseFolder" style="height:34px;padding:0 12px;font-size:12px;">${navLocaleText('📂 选择文件夹', '📂 Choose folder')}</button>
                    <button type="button" class="nav-media-action" id="mediaChooseFiles" style="height:34px;padding:0 12px;font-size:12px;">${navLocaleText('🎬 选择视频', '🎬 Choose videos')}</button>
                    <input hidden type="file" id="mediaFolderFiles" webkitdirectory multiple>
                    <input hidden type="file" id="mediaVideoFiles" accept=".mp4,.webm,.mkv,.mov,.m4v" multiple>
                </div>
                <p id="mediaFileSummary" style="font-size:12px;color:#64748b;margin-bottom:8px;">${navLocaleText('尚未选择文件 · 支持 MP4 / WebM / MKV / MOV / M4V', 'No files chosen · MP4 / WebM / MKV / MOV / M4V supported')}</p>

                <!-- 实时上传进度与详情日志看板 -->
                <div id="mediaUploadDashboard" class="nav-media-dashboard" style="display:none;">
                    <!-- 总进度卡片 -->
                    <div class="nav-media-progress-card">
                        <div class="nav-media-progress-header">
                            <span id="mediaOverallTitle">${navLocaleText('总进度：等待开始…', 'Overall: waiting to start…')}</span>
                            <span class="nav-media-progress-pct" id="mediaOverallPct">0%</span>
                        </div>
                        <div class="nav-media-progress-track">
                            <div class="nav-media-progress-bar" id="mediaOverallBar" style="width:0%;"></div>
                        </div>
                        <div class="nav-media-progress-meta">
                            <span id="mediaOverallSize">0 MB / 0 MB</span>
                            <span id="mediaOverallSpeed">-- MB/s</span>
                            <span id="mediaOverallEta">${navLocaleText('剩余时间: --', 'Time left: --')}</span>
                        </div>
                    </div>

                    <!-- 当前文件卡片 -->
                    <div class="nav-media-current-card" id="mediaCurrentCard">
                        <div class="nav-media-current-header">
                            <span class="nav-media-current-name" id="mediaCurrentName">${navLocaleText('当前文件：就绪', 'Current file: ready')}</span>
                            <span class="nav-media-current-pct" id="mediaCurrentPct">0%</span>
                        </div>
                        <div class="nav-media-current-track">
                            <div class="nav-media-current-bar" id="mediaCurrentBar" style="width:0%;"></div>
                        </div>
                    </div>

                    <!-- 文件队列清单 -->
                    <div class="nav-media-file-queue" id="mediaFileQueue"></div>

                    <!-- 实时详情日志窗口 -->
                    <div class="nav-media-log-wrap">
                        <div class="nav-media-log-header">
                            <span class="nav-media-log-title"><span class="nav-media-log-dot" id="mediaLogDot"></span> ${navLocaleText('实时详情日志', 'Live log')}</span>
                            <span class="nav-media-log-badge" id="mediaLogCount">${navLocaleText('0 条记录', '0 entries')}</span>
                        </div>
                        <div class="nav-media-log-terminal" id="mediaLogTerminal" role="log" aria-live="polite"></div>
                    </div>
                </div>
            ` : ''}
            <p id="mediaFormStatus" role="status" style="font-size:13px;line-height:1.6;white-space:pre-wrap;margin:0;"></p>
            <div style="display:flex;justify-content:flex-end;align-items:center;gap:12px;margin-top:20px;">
                <button type="button" class="nav-media-dialog-btn secondary" id="mediaFormCancel">${navLocaleText('关闭', 'Close')}</button>
                <button type="submit" class="nav-media-dialog-btn primary" id="mediaFormSubmit">${importing ? navLocaleText('开始上传', 'Start upload') : navLocaleText('创建分类', 'Create folder')}</button>
            </div>
        </form>`;
    document.body.appendChild(dialog);

    let files = [], busy = false;
    const name = dialog.querySelector('#mediaFormName');
    const status = dialog.querySelector('#mediaFormStatus');
    const submit = dialog.querySelector('#mediaFormSubmit');
    const cancel = dialog.querySelector('#mediaFormCancel');
    const closeBtn = dialog.querySelector('#mediaFormCloseX');
    const protectedInput = dialog.querySelector('#mediaFormProtected');
    const pinInput = dialog.querySelector('#mediaFormPin');
    const pinWrap = dialog.querySelector('#mediaFormPinWrap');

    if (protectedInput && pinInput && pinWrap) {
        protectedInput.onchange = () => {
            pinWrap.style.display = protectedInput.checked ? 'block' : 'none';
            pinInput.required = protectedInput.checked;
            if (protectedInput.checked) pinInput.focus();
            else pinInput.value = '';
        };
    }

    if (closeBtn) {
        closeBtn.onmouseover = () => { closeBtn.style.color = '#334155'; closeBtn.style.background = '#f1f5f9'; };
        closeBtn.onmouseout = () => { closeBtn.style.color = '#94a3b8'; closeBtn.style.background = 'none'; };
    }

    const forceClose = () => {
        busy = false;
        try { dialog.close(); } catch (_) { }
        dialog.remove();
        document.querySelectorAll('#mediaFormDialog').forEach(el => el.remove());
    };
    const close = () => {
        if (!busy) {
            forceClose();
        }
    };
    cancel.onclick = close;
    closeBtn?.addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('click', event => {
        const rect = dialog.getBoundingClientRect();
        const isInDialog = (
            rect.top <= event.clientY && event.clientY <= rect.top + rect.height &&
            rect.left <= event.clientX && event.clientX <= rect.left + rect.width
        );
        if (!isInDialog) close();
    });

    const formatMediaBytes = bytes => {
        if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
        if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
        if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
        if (bytes >= 1024) return (bytes / 1024).toFixed(0) + ' KB';
        return bytes + ' B';
    };

    const formatMediaEta = seconds => {
        if (!Number.isFinite(seconds) || seconds <= 0) return navLocaleText('即将完成', 'almost done');
        if (seconds < 60) return navLocaleText(`${Math.ceil(seconds)} 秒`, `${Math.ceil(seconds)}s`);
        const m = Math.floor(seconds / 60);
        const s = Math.ceil(seconds % 60);
        return navLocaleText(`${m} 分 ${s} 秒`, `${m}m ${s}s`);
    };

    let logCount = 0;
    const addMediaLog = (msg, type = 'info') => {
        const term = dialog.querySelector('#mediaLogTerminal');
        const badge = dialog.querySelector('#mediaLogCount');
        if (!term) return;
        const time = new Date().toTimeString().slice(0, 8);
        const line = document.createElement('div');
        line.className = `nav-media-log-line ${type}`;
        line.innerHTML = `<span class="nav-media-log-time">[${time}]</span><span class="nav-media-log-text">${navEscape(msg)}</span>`;
        term.appendChild(line);
        term.scrollTop = term.scrollHeight;
        logCount++;
        if (badge) badge.textContent = navLocaleText(`${logCount} 条记录`, `${logCount} entries`);
    };

    if (importing) {
        const dashboard = dialog.querySelector('#mediaUploadDashboard');
        const queueEl = dialog.querySelector('#mediaFileQueue');
        const summaryEl = dialog.querySelector('#mediaFileSummary');
        const overallSizeEl = dialog.querySelector('#mediaOverallSize');

        const selectFiles = event => {
            files = Array.from(event.target.files).filter(file => /\.(mp4|webm|mkv|mov|m4v)$/i.test(file.name));
            if (!files.length) {
                summaryEl.textContent = navLocaleText('未选定有效的视频文件（支持 MP4 / WebM / MKV / MOV / M4V）', 'No supported video files (MP4 / WebM / MKV / MOV / M4V)');
                if (dashboard) dashboard.style.display = 'none';
                return;
            }
            const folder = files[0]?.webkitRelativePath?.split('/')[0];
            if (!name.value && folder) name.value = folder;

            const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
            summaryEl.textContent = navLocaleText(`已选择 ${files.length} 个视频 · 共 ${formatMediaBytes(totalBytes)}`, `${files.length} videos selected · ${formatMediaBytes(totalBytes)}`);
            if (overallSizeEl) overallSizeEl.textContent = `0 B / ${formatMediaBytes(totalBytes)}`;

            if (queueEl) {
                queueEl.innerHTML = files.map((file, idx) => `
                    <div class="nav-media-queue-item" id="mediaQueueItem_${idx}">
                        <div class="nav-media-queue-name" title="${navEscape(file.name)}">
                            <span>🎬</span>
                            <span>${navEscape(file.name)}</span>
                        </div>
                        <div class="nav-media-queue-meta">
                            <span>${formatMediaBytes(file.size)}</span>
                            <span class="nav-media-queue-status waiting" id="mediaQueueStatus_${idx}">⏳ ${navLocaleText('待上传', 'Waiting')}</span>
                        </div>
                    </div>
                `).join('');
            }
            if (dashboard) dashboard.style.display = 'flex';
            addMediaLog(`已扫描并选定 ${files.length} 个媒体文件，总计 ${formatMediaBytes(totalBytes)}。准备就绪。`, 'info');
        };

        dialog.querySelector('#mediaFolderFiles').onchange = selectFiles;
        dialog.querySelector('#mediaVideoFiles').onchange = selectFiles;
        dialog.querySelector('#mediaChooseFolder').onclick = () => dialog.querySelector('#mediaFolderFiles').click();
        dialog.querySelector('#mediaChooseFiles').onclick = () => dialog.querySelector('#mediaVideoFiles').click();
    }

    dialog.querySelector('form').onsubmit = async event => {
        event.preventDefault();
        if (busy) return;
        if (importing && !files.length) {
            status.style.color = '#dc2626';
            status.textContent = navLocaleText('请先选择视频文件或文件夹。', 'Choose video files or a folder first.');
            return;
        }
        busy = true;
        dialog.querySelectorAll('button,input').forEach(el => { el.disabled = true; });
        try {
            if (!importing) {
                const folderName = name.value.trim();
                const response = await fetch('/api/media/admin/folders', {
                    method: 'POST', headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
                    body: JSON.stringify({
                        name: folderName,
                        icon: '📁',
                        protected: Boolean(protectedInput?.checked),
                        pin: pinInput?.value || ''
                    })
                });
                const data = await response.json();
                if (!response.ok || !data.success) throw new Error(data.error || navLocaleText('创建失败', 'Could not create'));

                forceClose();
                await renderMediaSettings(document.getElementById('navSettingsContent'));
                showPlatformNotice({
                    title: navLocaleText('分类创建成功', 'Folder created'),
                    message: navLocaleText(`已成功创建分类“${folderName}”。`, `Folder “${folderName}” created.`),
                    tone: 'success'
                });
                return;
            } else {
                const folderName = name.value.trim() || navLocaleText('未分类', 'Uncategorized');
                const totalFiles = files.length;
                const totalBytes = files.reduce((s, f) => s + f.size, 0);
                let completedFiles = 0;
                let failedFiles = 0;
                let completedBytesBefore = 0;

                const overallTitle = dialog.querySelector('#mediaOverallTitle');
                const overallPct = dialog.querySelector('#mediaOverallPct');
                const overallBar = dialog.querySelector('#mediaOverallBar');
                const overallSize = dialog.querySelector('#mediaOverallSize');
                const overallSpeed = dialog.querySelector('#mediaOverallSpeed');
                const overallEta = dialog.querySelector('#mediaOverallEta');
                const currentName = dialog.querySelector('#mediaCurrentName');
                const currentPct = dialog.querySelector('#mediaCurrentPct');
                const currentBar = dialog.querySelector('#mediaCurrentBar');
                const logDot = dialog.querySelector('#mediaLogDot');

                if (logDot) logDot.classList.add('busy');
                submit.textContent = navLocaleText('正在上传…', 'Uploading…');

                addMediaLog(`🚀 开始批量上传：共 ${totalFiles} 个文件，目标分类：“${folderName}”`, 'start');

                let speedWindowBytes = 0;
                let speedWindowTime = Date.now();
                let currentSpeed = 0;

                for (let i = 0; i < totalFiles; i++) {
                    const file = files[i];
                    const queueStatus = dialog.querySelector(`#mediaQueueStatus_${i}`);
                    if (queueStatus) {
                        queueStatus.className = 'nav-media-queue-status uploading';
                        queueStatus.textContent = navLocaleText('⚡ 上传中 0%', '⚡ Uploading 0%');
                    }
                    if (currentName) currentName.textContent = navLocaleText(`当前文件 [${i + 1}/${totalFiles}]：${file.name}`, `Current file [${i + 1}/${totalFiles}]: ${file.name}`);
                    if (currentPct) currentPct.textContent = '0%';
                    if (currentBar) currentBar.style.width = '0%';

                    addMediaLog(`[${i + 1}/${totalFiles}] 开始传输：${file.name} (${formatMediaBytes(file.size)})`, 'start');
                    const fileStartTime = Date.now();
                    let lastLoggedMilestone = 0;

                    try {
                        const result = await new Promise((resolve, reject) => {
                            const xhr = new XMLHttpRequest();
                            xhr.open('POST', '/api/media/admin/upload');
                            Object.entries(getAuthHeaderForNav()).forEach(([key, value]) => xhr.setRequestHeader(key, value));

                            xhr.upload.onprogress = ev => {
                                if (!ev.lengthComputable) return;
                                const fileLoaded = ev.loaded;
                                const fileTotal = ev.total;
                                const filePctVal = Math.min(100, (fileLoaded / fileTotal) * 100);

                                if (currentPct) currentPct.textContent = `${filePctVal.toFixed(0)}%`;
                                if (currentBar) currentBar.style.width = `${filePctVal}%`;
                                if (queueStatus) queueStatus.textContent = navLocaleText(`⚡ 上传中 ${filePctVal.toFixed(0)}%`, `⚡ Uploading ${filePctVal.toFixed(0)}%`);

                                const overallLoaded = completedBytesBefore + fileLoaded;
                                const overallPctVal = Math.min(100, (overallLoaded / totalBytes) * 100);
                                if (overallBar) overallBar.style.width = `${overallPctVal}%`;
                                if (overallPct) overallPct.textContent = `${overallPctVal.toFixed(1)}%`;
                                if (overallTitle) overallTitle.textContent = navLocaleText(`总进度：正在上传第 ${i + 1} / ${totalFiles} 个文件`, `Overall: uploading file ${i + 1} of ${totalFiles}`);
                                if (overallSize) overallSize.textContent = `${formatMediaBytes(overallLoaded)} / ${formatMediaBytes(totalBytes)}`;

                                const now = Date.now();
                                const deltaT = (now - speedWindowTime) / 1000;
                                if (deltaT >= 0.5) {
                                    const deltaB = overallLoaded - speedWindowBytes;
                                    currentSpeed = deltaB / deltaT;
                                    speedWindowBytes = overallLoaded;
                                    speedWindowTime = now;

                                    if (overallSpeed) overallSpeed.textContent = `${formatMediaBytes(currentSpeed)}/s`;
                                    if (overallEta) {
                                        const remainingBytes = Math.max(0, totalBytes - overallLoaded);
                                        const etaSec = currentSpeed > 0 ? remainingBytes / currentSpeed : 0;
                                        overallEta.textContent = navLocaleText(`剩余时间: ${formatMediaEta(etaSec)}`, `Time left: ${formatMediaEta(etaSec)}`);
                                    }
                                }

                                const curMilestone = Math.floor(filePctVal / 25) * 25;
                                if (curMilestone > lastLoggedMilestone && curMilestone < 100) {
                                    lastLoggedMilestone = curMilestone;
                                    addMediaLog(`📡 [${i + 1}/${totalFiles}] ${file.name} 进度 ${curMilestone}% · 当前速度 ${formatMediaBytes(currentSpeed)}/s`, 'progress');
                                }
                            };

                            xhr.onerror = () => reject(new Error(navLocaleText('网络连接中断', 'Network connection lost')));
                            xhr.onload = () => {
                                let data;
                                try { data = JSON.parse(xhr.responseText); } catch (_) { }
                                if (xhr.status >= 200 && xhr.status < 300 && data?.success) resolve(data);
                                else reject(new Error(data?.error || `HTTP ${xhr.status}`));
                            };

                            const form = new FormData();
                            form.append('folder', folderName);
                            form.append('fileName', file.name);
                            form.append('video', file);
                            xhr.send(form);
                        });

                        const elapsed = ((Date.now() - fileStartTime) / 1000).toFixed(1);
                        completedFiles++;
                        completedBytesBefore += file.size;

                        if (queueStatus) {
                            queueStatus.className = 'nav-media-queue-status success';
                            queueStatus.textContent = navLocaleText('✅ 已完成', '✅ Done');
                        }
                        if (currentBar) currentBar.style.width = '100%';
                        if (currentPct) currentPct.textContent = '100%';

                        const savedAs = result.fileName && result.fileName !== file.name ? `（服务端保存为 ${result.fileName}）` : '';
                        addMediaLog(`✅ [${i + 1}/${totalFiles}] ${file.name} 上传成功${savedAs}，耗时 ${elapsed}s`, 'success');
                    } catch (fileErr) {
                        failedFiles++;
                        completedBytesBefore += file.size;
                        if (queueStatus) {
                            queueStatus.className = 'nav-media-queue-status error';
                            queueStatus.textContent = navLocaleText('❌ 失败', '❌ Failed');
                        }
                        addMediaLog(`❌ [${i + 1}/${totalFiles}] ${file.name} 上传失败：${fileErr.message}`, 'error');
                    }
                }

                if (logDot) logDot.classList.remove('busy');
                if (overallBar) overallBar.style.width = '100%';
                if (overallPct) overallPct.textContent = '100%';
                if (overallSpeed) overallSpeed.textContent = navLocaleText('传输完成', 'Transfer complete');
                if (overallEta) overallEta.textContent = navLocaleText('全部完成', 'All done');
                if (overallTitle) overallTitle.textContent = navLocaleText(`总进度：传输完毕（成功 ${completedFiles} / 失败 ${failedFiles}）`, `Overall: finished (${completedFiles} succeeded / ${failedFiles} failed)`);

                addMediaLog(`🎉 全部上传任务处理完成！成功 ${completedFiles} 个，失败 ${failedFiles} 个，总计 ${formatMediaBytes(totalBytes)}。`, completedFiles > 0 ? 'success' : 'error');

                await renderMediaSettings(document.getElementById('navSettingsContent'));

                submit.style.display = 'none';
                if (cancel) {
                    cancel.textContent = navLocaleText('完成并关闭', 'Done');
                    cancel.className = 'nav-media-dialog-btn primary';
                    cancel.disabled = false;
                    busy = false;
                    cancel.onclick = () => forceClose();
                }
            }
        } catch (error) {
            status.style.color = '#dc2626';
            status.textContent = error.message;
            busy = false;
            dialog.querySelectorAll('button,input').forEach(el => { el.disabled = false; });
        }
    };
    dialog.showModal();
    name.focus();
}

window.openCreateMediaFolderModal = () => openMediaForm(false);

window.setMediaCategoryPriority = async function (categoryId, value, input) {
    const category = (navState.mediaCategoriesCache || []).find(item => item.id === categoryId);
    const order = Number(value);
    if (!category || !Number.isSafeInteger(order)) {
        showPlatformNotice({ title: navLocaleText('输入提示', 'Check the value'), message: navLocaleText('分类优先级请输入整数；数字越小排名越靠前。', 'Folder priority must be a whole number; lower numbers come first.'), tone: 'info' });
        return;
    }
    if (input) input.disabled = true;
    try {
        const response = await fetch(`/api/media/admin/folders/${encodeURIComponent(category.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ newName: category.name, order })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.error || navLocaleText('保存失败', 'Save failed'));
        await renderMediaSettings(document.getElementById('navSettingsContent'));
    } catch (error) {
        if (input) input.disabled = false;
        showPlatformNotice({ title: navLocaleText('保存失败', 'Save failed'), message: navLocaleText(`分类优先级保存失败：${error.message}`, `Could not save the folder priority: ${error.message}`), tone: 'error' });
    }
};

window.openEditMediaCategoryModal = async function (categoryId) {
    const category = (navState.mediaCategoriesCache || []).find(item => item.id === categoryId);
    if (!category) return;
    const values = await showPlatformFormDialog({
        title: navLocaleText(`分类设置：${category.name}`, `Folder settings: ${category.name}`),
        eyebrow: navLocaleText('媒体库访问保护', 'Library access protection'),
        icon: category.protected ? '🔒' : '📁',
        message: navLocaleText('隐藏分类的名称仍可见，点击后需输入 4 位 PIN 才能加载内容。', 'A protected folder keeps its name visible; its videos load only after a 4-digit PIN is entered.'),
        fields: [
            {
                name: 'order',
                label: navLocaleText('分类优先级（数字越小越靠前）', 'Folder priority (lower comes first)'),
                value: String(category.order ?? 0),
                type: 'number',
                required: true
            },
            {
                name: 'protected',
                label: navLocaleText('访问方式', 'Access'),
                value: String(Boolean(category.protected)),
                required: true,
                options: [
                    { value: 'false', label: navLocaleText('🌐 公开分类', '🌐 Public') },
                    { value: 'true', label: navLocaleText('🔒 4 位 PIN 保护', '🔒 4-digit PIN') }
                ]
            },
            {
                name: 'pin',
                label: category.protected ? navLocaleText('新 PIN（留空则保持原 PIN）', 'New PIN (leave blank to keep)') : navLocaleText('4 位 PIN', '4-digit PIN'),
                value: '',
                type: 'password',
                maxLength: 4,
                placeholder: category.protected ? navLocaleText('不修改可留空', 'Leave blank to keep') : navLocaleText('输入 4 位数字', '4 digits'),
                enabledWhen: { field: 'protected', value: 'true' }
            }
        ],
        confirmText: navLocaleText('保存设置', 'Save'),
        cancelText: navLocaleText('取消', 'Cancel')
    });
    if (!values) return;
    const shouldProtect = values.protected === 'true';
    const order = Number(values.order);
    const pin = String(values.pin || '').trim();
    if (!Number.isSafeInteger(order)) {
        return showPlatformNotice({ title: navLocaleText('优先级格式不正确', 'Invalid priority'), message: navLocaleText('分类优先级必须是整数。', 'Folder priority must be a whole number.'), tone: 'error' });
    }
    if (shouldProtect && !category.protected && !/^\d{4}$/.test(pin)) {
        return showPlatformNotice({ title: navLocaleText('PIN 格式不正确', 'Invalid PIN'), message: navLocaleText('请输入 4 位数字 PIN。', 'Enter a 4-digit PIN.'), tone: 'error' });
    }
    if (pin && !/^\d{4}$/.test(pin)) {
        return showPlatformNotice({ title: navLocaleText('PIN 格式不正确', 'Invalid PIN'), message: navLocaleText('PIN 必须是 4 位数字。', 'The PIN must be 4 digits.'), tone: 'error' });
    }
    try {
        const response = await fetch(`/api/media/admin/folders/${encodeURIComponent(category.id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ newName: category.name, protected: shouldProtect, pin, order })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.error || navLocaleText('保存失败', 'Save failed'));
        await renderMediaSettings(document.getElementById('navSettingsContent'));
        showPlatformNotice({
            title: navLocaleText('分类设置已更新', 'Folder settings updated'),
            message: shouldProtect ? navLocaleText(`“${category.name}”现在需要 4 位 PIN 才能查看。`, `“${category.name}” now needs a 4-digit PIN.`) : navLocaleText(`“${category.name}”已设为公开分类。`, `“${category.name}” is now public.`),
            tone: 'success'
        });
    } catch (error) {
        showPlatformNotice({ title: navLocaleText('保存失败', 'Save failed'), message: error.message, tone: 'error' });
    }
};

// 删除分类文件夹
window.deleteMediaFolder = async function (folderName) {
    const confirmed = await showPlatformConfirm({
        title: navLocaleText('删除分类文件夹', 'Delete folder'),
        eyebrow: navLocaleText('危险操作 · 分类删除', 'Danger · delete folder'),
        message: navLocaleText(`确定彻底删除分类文件夹“${folderName}”吗？`, `Delete the folder “${folderName}” permanently?`),
        hint: navLocaleText('⚠️ 警告：该文件夹下的所有视频资源将被一并清理，此操作无法撤销！', '⚠️ Every video in this folder will be deleted too. This cannot be undone.'),
        confirmText: navLocaleText('确认删除', 'Delete'),
        cancelText: navLocaleText('取消', 'Cancel'),
        tone: 'danger',
        icon: '🗑'
    });
    if (!confirmed) return;

    try {
        const response = await fetch(`/api/media/admin/folders/${encodeURIComponent(folderName)}`, {
            method: 'DELETE',
            headers: getAuthHeaderForNav()
        });
        const data = await response.json();
        if (data.success) {
            await renderMediaSettings(document.getElementById('navSettingsContent'));
            showPlatformNotice({
                title: navLocaleText('删除成功', 'Deleted'),
                message: data.message || navLocaleText(`分类“${folderName}”已成功删除。`, `Folder “${folderName}” deleted.`),
                tone: 'success'
            });
        } else {
            showPlatformNotice({
                title: navLocaleText('删除失败', 'Delete failed'),
                message: data.error || navLocaleText('未能删除该分类', 'Could not delete the folder'),
                tone: 'error'
            });
        }
    } catch (e) {
        showPlatformNotice({
            title: navLocaleText('请求失败', 'Request failed'),
            message: e.message || navLocaleText('网络连接异常，请重试', 'Network error. Try again.'),
            tone: 'error'
        });
    }
};

// 从当前设备选择文件夹或视频上传
window.openImportLocalMediaModal = () => openMediaForm(true);

// 编辑视频元数据
window.openEditMediaModal = async function (videoId) {
    const video = navState.mediaVideosCache?.find(v => v.id === videoId);
    if (!video) return;

    const categoryOptions = (navState.mediaCategoriesCache || [])
        .filter(category => category.id !== 'all')
        .map(category => ({ value: category.id, label: `${category.icon || '📁'} ${category.name || category.folder || '未命名分类'}` }));

    const values = await showPlatformFormDialog({
        title: navLocaleText('编辑视频展示信息', 'Edit video details'),
        eyebrow: navLocaleText('媒体库管理', 'Media library'),
        icon: '✎',
        fields: [
            { name: 'title', label: navLocaleText('视频展示标题', 'Title'), value: video.title || '', required: true, maxLength: 80, placeholder: navLocaleText('输入视频标题', 'Video title') },
            { name: 'category', label: navLocaleText('所属分类', 'Folder'), value: video.category || '', required: true, options: categoryOptions },
            { name: 'description', label: navLocaleText('视频简介', 'Description'), value: video.description || '', multiline: true, maxLength: 300, placeholder: navLocaleText('输入视频简介描述', 'Short description') }
        ],
        confirmText: navLocaleText('保存修改', 'Save'),
        cancelText: navLocaleText('取消', 'Cancel')
    });
    if (!values) return;

    try {
        const response = await fetch(`/api/media/admin/videos/${encodeURIComponent(videoId)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({
                title: (values.title || '').trim(),
                category: values.category,
                description: (values.description || '').trim()
            })
        });
        const data = await response.json();
        if (data.success) {
            await renderMediaSettings(document.getElementById('navSettingsContent'));
            showPlatformNotice({
                title: navLocaleText('修改成功', 'Saved'),
                message: navLocaleText('视频信息已更新。', 'Video details updated.'),
                tone: 'success'
            });
        } else {
            showPlatformNotice({
                title: navLocaleText('修改失败', 'Save failed'),
                message: data.error || navLocaleText('保存失败', 'Save failed'),
                tone: 'error'
            });
        }
    } catch (e) {
        showPlatformNotice({
            title: navLocaleText('请求失败', 'Request failed'),
            message: e.message || navLocaleText('网络连接异常，请重试', 'Network error. Try again.'),
            tone: 'error'
        });
    }
};

// 抽取封面帧
window.extractMediaPoster = async function (videoId) {
    const values = await showPlatformFormDialog({
        title: navLocaleText('重新截取封面帧', 'Grab a new poster frame'),
        message: navLocaleText('请输入抽取封面的时间点（格式如 00:00:06 或 00:01:20）：', 'Enter the time to grab the poster from (for example 00:00:06 or 00:01:20):'),
        eyebrow: navLocaleText('媒体库管理', 'Media library'),
        icon: '🎬',
        fields: [
            { name: 'timeOffset', label: navLocaleText('截取时间点', 'Time'), value: '00:00:06', required: true, placeholder: '00:00:06' }
        ],
        confirmText: navLocaleText('开始截取', 'Grab'),
        cancelText: navLocaleText('取消', 'Cancel')
    });
    if (!values || !values.timeOffset) return;

    try {
        const response = await fetch(`/api/media/admin/extract-poster/${encodeURIComponent(videoId)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ timeOffset: values.timeOffset.trim() })
        });
        const data = await response.json();
        if (data.success) {
            await renderMediaSettings(document.getElementById('navSettingsContent'));
            showPlatformNotice({
                title: navLocaleText('封面抽帧成功', 'Poster updated'),
                message: navLocaleText('视频高清封面帧已更新！', 'The poster frame has been updated.'),
                tone: 'success'
            });
        } else {
            showPlatformNotice({
                title: navLocaleText('抽帧失败', 'Could not grab the poster'),
                message: data.error || navLocaleText('截取失败', 'Grab failed'),
                tone: 'error'
            });
        }
    } catch (e) {
        showPlatformNotice({
            title: navLocaleText('请求失败', 'Request failed'),
            message: e.message || navLocaleText('网络连接异常，请重试', 'Network error. Try again.'),
            tone: 'error'
        });
    }
};

// 删除单个视频
window.deleteMediaVideo = async function (videoId, title) {
    const confirmed = await showPlatformConfirm({
        title: navLocaleText('删除视频', 'Delete video'),
        eyebrow: navLocaleText('不可逆操作', 'Cannot be undone'),
        message: navLocaleText(`确定彻底删除视频“${title}”吗？`, `Delete the video “${title}” permanently?`),
        hint: navLocaleText('⚠️ 该视频文件及关联封面资源将被永久清除，且无法恢复。', '⚠️ The video file and its poster will be removed permanently.'),
        confirmText: navLocaleText('确认删除', 'Delete'),
        cancelText: navLocaleText('取消', 'Cancel'),
        tone: 'danger',
        icon: '🗑'
    });
    if (!confirmed) return;

    try {
        const response = await fetch(`/api/media/admin/videos/${encodeURIComponent(videoId)}`, {
            method: 'DELETE',
            headers: getAuthHeaderForNav()
        });
        const data = await response.json();
        if (data.success) {
            await renderMediaSettings(document.getElementById('navSettingsContent'));
            showPlatformNotice({
                title: navLocaleText('删除成功', 'Deleted'),
                message: navLocaleText('视频已成功删除。', 'The video has been deleted.'),
                tone: 'success'
            });
        } else {
            showPlatformNotice({
                title: navLocaleText('删除失败', 'Delete failed'),
                message: data.error || navLocaleText('未能删除该视频', 'Could not delete the video'),
                tone: 'error'
            });
        }
    } catch (e) {
        showPlatformNotice({
            title: navLocaleText('请求失败', 'Request failed'),
            message: e.message || navLocaleText('网络连接异常，请重试', 'Network error. Try again.'),
            tone: 'error'
        });
    }
};

window.setAllCustomToolBackupSelections = function (checked) {
    document.querySelectorAll('[data-custom-backup-slug]').forEach(box => { box.checked = checked; });
    updateCustomToolBackupSelectionSummary();
};

function collectCustomToolBrowserState(selectedSlugs) {
    const summary = navState.customToolBackupSummary || {};
    const selected = new Set(selectedSlugs);
    const keys = new Set();
    const reservedPlatformKeys = new Set(['tools_token', 'tools_role', 'tools_user', 'tools_language']);
    (summary.tools || []).filter(tool => selected.has(tool.slug)).forEach(tool => {
        (tool.dependencies?.localStorageKeys || []).forEach(key => {
            if (!reservedPlatformKeys.has(key) && !/(?:token|password|passwd|secret|authorization|session|credential)/i.test(key)) keys.add(key);
        });
    });
    const state = {};
    keys.forEach(key => {
        try {
            const value = localStorage.getItem(key);
            if (value !== null) state[key] = value;
        } catch (_) { }
    });
    return state;
}

window.exportCustomToolBackup = async function () {
    const slugs = Array.from(document.querySelectorAll('[data-custom-backup-slug]:checked')).map(box => box.dataset.customBackupSlug);
    if (!slugs.length) return showPlatformNotice({ title: navT('nav.dialog.notice'), message: navT('nav.ctbk.noSelection'), tone: 'info' });
    await runGlobalBackupAction(navT('nav.ctbk.exporting'), async () => {
        const res = await fetch('/api/custom-tools/backup/export', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ slugs, browserState: collectCustomToolBrowserState(slugs) })
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        const blob = await res.blob();
        const disposition = res.headers.get('content-disposition') || '';
        const match = disposition.match(/filename="?([^";]+)"?/i);
        const filename = match ? match[1] : `tools-platform-custom-tools_${Date.now()}.zip`;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return { filename, size: blob.size };
    });
};

window.restoreCustomToolBackup = async function () {
    const input = document.getElementById('customToolBackupRestoreInput');
    const file = input?.files?.[0];
    if (!file) return showPlatformNotice({ title: navT('nav.dialog.notice'), message: navT('nav.ctbk.noFile'), tone: 'info' });
    const strategy = document.getElementById('customToolBackupConflictStrategy')?.value === 'skip' ? 'skip' : 'replace';
    const strategyLabel = strategy === 'skip' ? navT('nav.ctbk.strategySkip') : navT('nav.ctbk.strategyReplace');
    const message = customToolBackupText('nav.ctbk.restoreConfirm', { file: file.name, strategy: strategyLabel });
    const confirmed = await showPlatformConfirm({
        title: navLocaleText('恢复自定义工具备份', 'Restore custom-tool backup'),
        message,
        hint: navLocaleText('请确认冲突处理策略和备份文件无误后继续。', 'Verify the backup file and conflict strategy before continuing.'),
        tone: 'warning',
        confirmText: navLocaleText('开始恢复', 'Restore')
    });
    if (!confirmed) return;
    const result = await runGlobalBackupAction(navT('nav.ctbk.restoring'), async () => {
        const form = new FormData();
        form.append('backup', file);
        form.append('conflictStrategy', strategy);
        const res = await fetch('/api/custom-tools/backup/restore', {
            method: 'POST',
            headers: getAuthHeaderForNav(),
            body: form
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        Object.entries(data.browserState || {}).forEach(([key, value]) => {
            try { localStorage.setItem(key, value); } catch (_) { }
        });
        const dependencyCount = Array.isArray(data.dependencyWarnings) ? data.dependencyWarnings.length : 0;
        let done = customToolBackupText('nav.ctbk.restoreDone', {
            restored: data.restored?.length || 0,
            skipped: data.skipped?.length || 0
        });
        if (dependencyCount) done += `\n\n${customToolBackupText('nav.ctbk.dependencyWarn', { count: dependencyCount })}`;
        await showPlatformNotice({ title: navT('nav.dialog.success'), message: done, tone: 'success' });
        return data;
    });
    if (result) {
        try {
            const toolsRes = await fetch('/api/custom-tools', { headers: getAuthHeaderForNav() });
            if (toolsRes.ok) {
                navState.customTools = await toolsRes.json();
                writeNavigationBootstrapCache();
            }
        } catch (_) { }
        renderCustomToolBackupSettings(document.getElementById('navSettingsContent'));
    }
};

function collectRemoteBackupSettings(options = {}) {
    const passwordInput = document.getElementById('remoteBackupPassword');
    const payload = {
        enabled: Boolean(document.getElementById('remoteBackupEnabled')?.checked),
        baseUrl: document.getElementById('remoteBackupBaseUrl')?.value || '',
        username: document.getElementById('remoteBackupUsername')?.value || '',
        compareBeforeRestore: Boolean(document.getElementById('remoteBackupCompare')?.checked),
        createRemoteBackupBeforePull: Boolean(document.getElementById('remoteBackupCreateBeforePull')?.checked),
        autoRestore: Boolean(document.getElementById('remoteBackupAutoRestore')?.checked)
    };
    if (options.clearPassword) {
        payload.clearPassword = true;
    } else if (options.passwordTouched && passwordInput) {
        payload.password = passwordInput.value || '';
    }
    return payload;
}

function collectScheduleBackupSettings() {
    return {
        enabled: Boolean(document.getElementById('scheduleBackupEnabled')?.checked),
        time: document.getElementById('scheduleBackupTime')?.value || '02:00',
        retentionDays: parseInt(document.getElementById('scheduleBackupRetentionDays')?.value || '90', 10),
        maxTotalSizeGB: parseFloat(document.getElementById('scheduleBackupMaxTotalSizeGB')?.value || '10')
    };
}

async function saveScheduleBackupSettingsNow() {
    const res = await fetch('/api/global-backup/schedule-settings', {
        method: 'PUT',
        headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaderForNav()
        },
        body: JSON.stringify(collectScheduleBackupSettings())
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    navState.scheduleBackupSettings = data;
    const capacityStatus = document.getElementById('scheduleBackupCapacityStatus');
    if (capacityStatus) {
        capacityStatus.textContent = navT('nav.bk.scheduleUsage', {
            used: formatBackupSize(data.currentTotalBytes || 0),
            limit: formatBackupSize(data.maxTotalBytes || 0)
        }) + (data.capacityExceeded ? ` · ${navT('nav.bk.scheduleOver')}` : '');
        capacityStatus.classList.toggle('warning', Boolean(data.capacityExceeded));
    }
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = data.capacityCleanup?.removedCount
        ? `${navT('nav.bk.scheduleSaved')} · ${navLocaleText(`已清理 ${data.capacityCleanup.removedCount} 个旧备份`, `Removed ${data.capacityCleanup.removedCount} old backup(s)`)}`
        : navT('nav.bk.scheduleSaved');
    return data;
}

window.scheduleBackupSettingsSave = function () {
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = navT('nav.bk.scheduleSaving');
    clearTimeout(navState.scheduleBackupSaveTimer);
    navState.scheduleBackupSaveTimer = setTimeout(async () => {
        try {
            await saveScheduleBackupSettingsNow();
        } catch (e) {
            if (indicator) indicator.textContent = `${navT('nav.set.saveFail')}${e.message}`;
        }
    }, 650);
};

window.runScheduledBackupNow = async function () {
    clearTimeout(navState.scheduleBackupSaveTimer);
    await saveScheduleBackupSettingsNow();
    await runGlobalBackupAction('正在执行定时备份...', async () => {
        const res = await fetch('/api/global-backup/schedule-run', {
            method: 'POST',
            headers: getAuthHeaderForNav()
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    });
    renderNavSettingsContent();
};

async function saveRemoteBackupSettingsNow(options = {}) {
    const res = await fetch('/api/global-backup/remote-settings', {
        method: 'PUT',
        headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaderForNav()
        },
        body: JSON.stringify(collectRemoteBackupSettings(options))
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    navState.remoteBackupSettings = data;
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = '远端同步设置已保存';
    return data;
}

window.scheduleRemoteBackupSettingsSave = function (options = {}) {
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = '正在保存远端同步设置...';
    clearTimeout(navState.remoteBackupSaveTimer);
    navState.remoteBackupSaveTimer = setTimeout(async () => {
        try {
            await saveRemoteBackupSettingsNow(options);
        } catch (e) {
            if (indicator) indicator.textContent = `保存失败: ${e.message}`;
        }
    }, 650);
};

window.clearRemoteBackupPassword = async function () {
    await runGlobalBackupAction('正在清除远端密码...', async () => {
        await saveRemoteBackupSettingsNow({ clearPassword: true });
    });
    renderNavSettingsContent();
};

window.checkRemoteBackupNow = async function () {
    clearTimeout(navState.remoteBackupSaveTimer);
    await saveRemoteBackupSettingsNow();
    const result = await runGlobalBackupAction('正在检查远端备份...', async () => {
        const res = await fetch('/api/global-backup/remote-check', {
            method: 'POST',
            headers: getAuthHeaderForNav()
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    });
    const latest = result.latest || {};
    await showPlatformNotice({
        title: navLocaleText('远端连接成功', 'Remote connection successful'),
        message: `${result.remoteCreatedBackup?.name ? `${navLocaleText('已请求主站生成新备份', 'Requested a new remote backup')}：${result.remoteCreatedBackup.name}\n` : ''}${navLocaleText('备份数量', 'Backups')}：${result.backups?.length || 0}\n${navLocaleText('最新备份', 'Latest backup')}：${latest.name || '-'}\n${navLocaleText('时间', 'Time')}：${formatBackupTime(latest.modifiedAt || latest.createdAt)}`,
        tone: 'success'
    });
    renderNavSettingsContent();
};

window.pullRemoteBackupNow = async function (force) {
    clearTimeout(navState.remoteBackupSaveTimer);
    await saveRemoteBackupSettingsNow();
    const ok = await showPlatformConfirm({
        title: force ? navLocaleText('强制恢复远端备份', 'Force remote restore') : navLocaleText('拉取并恢复远端备份', 'Pull and restore remote backup'),
        message: force ? navLocaleText('确定要强制恢复远端最新备份吗？', 'Force restore the latest remote backup?') : navLocaleText('确定要按规则拉取并恢复远端备份吗？', 'Pull and restore a remote backup using the configured rules?'),
        hint: navLocaleText('此操作只会覆盖当前平台的本地业务数据，不影响其他数据空间。恢复成功后服务会自动重启，手动启动方式可能需要重新启动服务。', 'This only overwrites local business data for the current platform and does not affect other data spaces. The service restarts automatically when possible; manual deployments may need a restart.'),
        tone: 'danger',
        confirmText: navLocaleText('确认恢复', 'Restore')
    });
    if (!ok) return;
    await runGlobalBackupAction('正在拉取远端备份并恢复...', async () => {
        const res = await fetch('/api/global-backup/remote-pull', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...getAuthHeaderForNav()
            },
            body: JSON.stringify({ restore: true, force })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (data.restored) {
            await showPlatformNotice({
                title: navLocaleText('远端备份恢复完成', 'Remote backup restored'),
                message: `${data.latest?.name || '-'}\n\n${navLocaleText('服务将自动重启；如果是手动 npm start，请重新启动服务。', 'The service will restart automatically. If it was started manually with npm start, restart it yourself.')}`,
                tone: 'success'
            });
        } else {
            await showPlatformNotice({
                title: navT('nav.dialog.notice'),
                message: data.message || navLocaleText('远端备份未更新，未执行恢复。', 'The remote backup is unchanged; no restore was performed.'),
                tone: 'info'
            });
        }
        return data;
    });
};

async function runGlobalBackupAction(actionText, action) {
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = actionText;
    try {
        const result = await action();
        if (indicator) indicator.textContent = '操作完成';
        if (document.getElementById('backupOperationConsole')) {
            appendBackupConsoleEntry('客户端已收到服务端完成响应', 'success');
            setBackupConsoleProgress(100, 'COMPLETED');
        }
        return result;
    } catch (e) {
        if (indicator) indicator.textContent = `操作失败: ${e.message}`;
        if (document.getElementById('backupOperationConsole')) {
            appendBackupConsoleEntry(`操作失败：${e.message}`, 'error');
            setBackupConsoleProgress(100, 'FAILED');
        }
        if (e.code !== 'BACKUP_TENANT_MISMATCH') {
            await showPlatformNotice({ title: navT('nav.dialog.error'), message: e.message, tone: 'error' });
        }
        throw e;
    }
}

function createBackupApiError(data = {}, status = 500) {
    const error = new Error(data.error || `HTTP ${status}`);
    error.status = status;
    Object.assign(error, data);
    return error;
}

async function confirmCrossTenantRestore() {
    await showPlatformNotice({ title: navLocaleText('无法恢复此备份', 'Cannot restore this backup'), message: navLocaleText('备份的数据范围与当前平台不一致，请选择本平台的备份。', 'This backup belongs to a different data scope. Select a backup from this platform.'), tone: 'error' });
    return false;
}

function createBackupOperationId() {
    return `backup_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function ensureBackupOperationConsole(title = '备份任务控制台') {
    let panel = document.getElementById('backupOperationConsole');
    if (!panel) {
        panel = document.createElement('aside');
        panel.id = 'backupOperationConsole';
        panel.className = 'backup-operation-console';
        panel.innerHTML = `
            <div class="backup-console-head">
                <div>
                    <div class="backup-console-kicker">DRAGON CLAW · DATA OPS</div>
                    <strong id="backupConsoleTitle"></strong>
                </div>
                <div class="backup-console-actions">
                    <button type="button" onclick="toggleBackupOperationConsole()" title="折叠/展开">−</button>
                    <button type="button" onclick="clearBackupOperationConsole()" title="关闭">×</button>
                </div>
            </div>
            <div class="backup-console-progress"><span id="backupConsoleProgress"></span></div>
            <div class="backup-console-body" id="backupConsoleBody"></div>
            <div class="backup-console-foot"><span class="backup-console-pulse"></span><span id="backupConsoleStatus">READY</span></div>
        `;
        document.body.appendChild(panel);
    }
    panel.classList.remove('collapsed');
    document.getElementById('backupConsoleTitle').textContent = title;
    return panel;
}

function appendBackupConsoleEntry(message, level = 'info', detail = null, timestamp = null) {
    ensureBackupOperationConsole();
    const body = document.getElementById('backupConsoleBody');
    const row = document.createElement('div');
    row.className = `backup-console-entry ${level}`;
    const time = timestamp ? new Date(timestamp) : new Date();
    const timeText = Number.isNaN(time.getTime())
        ? '--:--:--'
        : time.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    row.innerHTML = `
        <span class="backup-console-time">${navEscape(timeText)}</span>
        <span class="backup-console-dot"></span>
        <span class="backup-console-message">${navEscape(message)}</span>
        ${detail ? `<code>${navEscape(typeof detail === 'string' ? detail : JSON.stringify(detail))}</code>` : ''}
    `;
    body.appendChild(row);
    body.scrollTop = body.scrollHeight;
}

function setBackupConsoleProgress(percent, status) {
    const bar = document.getElementById('backupConsoleProgress');
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, Number(percent) || 0))}%`;
    const statusEl = document.getElementById('backupConsoleStatus');
    if (statusEl && status) statusEl.textContent = status;
}

function stopBackupConsolePolling() {
    if (backupConsolePollTimer) {
        clearTimeout(backupConsolePollTimer);
        backupConsolePollTimer = null;
    }
}

async function pollBackupOperation(operationId, operationEndpoint = '/api/global-backup/operations') {
    stopBackupConsolePolling();
    try {
        const res = await fetch(`${operationEndpoint}/${encodeURIComponent(operationId)}`, {
            headers: getAuthHeaderForNav()
        });
        if (res.ok) {
            const operation = await res.json();
            const entries = Array.isArray(operation.entries) ? operation.entries : [];
            entries.slice(backupConsoleSeenEntries).forEach(entry => {
                const message = navLocaleText(entry.message, entry.messageEn || entry.message);
                appendBackupConsoleEntry(message, entry.level, entry.detail, entry.timestamp);
            });
            backupConsoleSeenEntries = entries.length;
            const reportedProgress = Number(operation.progress);
            const progress = operation.status === 'completed' || operation.status === 'failed'
                ? 100
                : Number.isFinite(reportedProgress) ? reportedProgress : 72;
            setBackupConsoleProgress(progress, operation.status.toUpperCase());
            if (operation.status === 'completed' || operation.status === 'failed') return;
        }
    } catch (e) {
        // The service may be restarting after a successful restore.
    }
    backupConsolePollTimer = setTimeout(() => pollBackupOperation(operationId, operationEndpoint), 650);
}

function startBackupOperationConsole(title, operationEndpoint = '/api/global-backup/operations', suppliedOperationId = '') {
    stopBackupConsolePolling();
    ensureBackupOperationConsole(title);
    document.getElementById('backupConsoleBody').innerHTML = '';
    backupConsoleSeenEntries = 0;
    setBackupConsoleProgress(4, 'STARTING');
    const operationId = suppliedOperationId || createBackupOperationId();
    appendBackupConsoleEntry(navLocaleText('任务已创建，正在连接服务端', 'Task created; connecting to the server'), 'info');
    pollBackupOperation(operationId, operationEndpoint);
    return operationId;
}

window.toggleBackupOperationConsole = function () {
    document.getElementById('backupOperationConsole')?.classList.toggle('collapsed');
};

window.clearBackupOperationConsole = function () {
    stopBackupConsolePolling();
    document.getElementById('backupOperationConsole')?.remove();
};

window.createGlobalBackup = async function (downloadAfterCreate) {
    const operationId = startBackupOperationConsole('生成当前平台备份');
    const result = await runGlobalBackupAction('正在生成备份...', async () => {
        const res = await fetch('/api/global-backup/create', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Backup-Operation-Id': operationId,
                ...getAuthHeaderForNav()
            },
            body: JSON.stringify({ reason: 'manual' })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    });
    if (downloadAfterCreate && result?.name) {
        await downloadGlobalBackupFile(result.name);
    }
    renderNavSettingsContent();
};

async function downloadGlobalBackupFile(name) {
    ensureBackupOperationConsole('下载备份包');
    appendBackupConsoleEntry(`开始下载：${name}`);
    const res = await fetch(`/api/global-backup/download/${encodeURIComponent(name)}`, {
        headers: getAuthHeaderForNav()
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const contentLength = res.headers.get('content-length');
    const total = contentLength ? parseInt(contentLength, 10) : 0;

    let loaded = 0;
    const reader = res.body.getReader();
    const chunks = [];
    const indicator = document.getElementById('navSettingsSaveState');

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.length;
        if (indicator) {
            if (total) {
                const percent = Math.round((loaded / total) * 100);
                indicator.textContent = `正在下载... ${percent}% (${formatBackupSize(loaded)} / ${formatBackupSize(total)})`;
                setBackupConsoleProgress(percent, `DOWNLOADING ${percent}%`);
            } else {
                indicator.textContent = `正在下载... 已接收 ${formatBackupSize(loaded)}`;
            }
        }
    }

    const blob = new Blob(chunks, { type: res.headers.get('content-type') || 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    appendBackupConsoleEntry(`下载完成：${formatBackupSize(loaded)}`, 'success');
    setBackupConsoleProgress(100, 'COMPLETED');
}

window.downloadGlobalBackup = async function (name) {
    await runGlobalBackupAction('正在下载备份...', () => downloadGlobalBackupFile(name));
};

window.deleteGlobalBackup = async function (name) {
    const ok = await showPlatformConfirm({
        title: navLocaleText('永久删除备份', 'Permanently delete backup'),
        message: name,
        hint: navLocaleText('删除后无法恢复，请确认该备份已经不再需要。', 'This cannot be undone. Make sure this backup is no longer needed.'),
        tone: 'danger',
        confirmText: navLocaleText('永久删除', 'Delete permanently')
    });
    if (!ok) return;
    await runGlobalBackupAction('正在删除备份...', async () => {
        const res = await fetch(`/api/global-backup/delete/${encodeURIComponent(name)}`, {
            method: 'DELETE',
            headers: getAuthHeaderForNav()
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    });
    renderNavSettingsContent();
};

function getGlobalRestoreCompletionMessage(data = {}) {
    const missing = Array.isArray(data.missingTargets) ? data.missingTargets : [];
    const crossTenantText = data.forcedCrossTenant
        ? `\n\n已强制跨数据空间恢复：${data.sourceTenant?.name || data.sourceTenant?.id || '-'}（${data.sourceTenant?.id || '-'}） → ${data.targetTenant?.name || data.targetTenant?.id || '-'}（${data.targetTenant?.id || '-'}）。`
        : '';
    const partialText = data.partialRestore
        ? `\n\n注意：这是旧版或不完整备份，未包含：${missing.join('、')}。对应的现有数据未被覆盖。`
        : '';
    return `恢复完成。恢复前安全备份：${data.safetyBackup?.name || '-'}${crossTenantText}${partialText}\n\n建议重启服务或刷新页面，确保 SQLite 连接重新加载。`;
}

async function performServerBackupRestore(name, forceCrossTenant = false) {
    const operationId = startBackupOperationConsole(forceCrossTenant ? '强制跨数据空间恢复服务器备份' : '恢复服务器备份');
    return runGlobalBackupAction('正在从服务器备份恢复...', async () => {
        const res = await fetch(`/api/global-backup/restore/server/${encodeURIComponent(name)}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Backup-Operation-Id': operationId,
                ...getAuthHeaderForNav()
            },
            body: JSON.stringify({ forceCrossTenant, targetTenantId: navState.activeTenantId || 'default' })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw createBackupApiError(data, res.status);
        await showPlatformNotice({ title: navT('nav.dialog.success'), message: getGlobalRestoreCompletionMessage(data), tone: 'success' });
        return data;
    });
}

window.restoreGlobalBackupFromServer = async function (name) {
    const ok = await showPlatformConfirm({
        title: navLocaleText('从服务器备份恢复', 'Restore server backup'),
        message: name,
        hint: navLocaleText('此操作只会覆盖当前平台的业务数据，不影响其他数据空间。系统会先自动生成当前平台的恢复前安全备份。', 'This only overwrites business data for the current platform and does not affect other data spaces. A safety backup for the current platform is created first.'),
        tone: 'danger',
        confirmText: navLocaleText('开始恢复', 'Restore')
    });
    if (!ok) return;
    try {
        await performServerBackupRestore(name, false);
    } catch (error) {
        if (error.code !== 'BACKUP_TENANT_MISMATCH') throw error;
        if (await confirmCrossTenantRestore(error)) await performServerBackupRestore(name, true);
    }
    renderNavSettingsContent();
};

window.restoreGlobalBackupFromUpload = async function (forceCrossTenant = false, skipInitialConfirm = false) {
    const input = document.getElementById('globalBackupUploadInput');
    const file = input && input.files && input.files[0];
    if (!file) return showPlatformNotice({ title: navT('nav.dialog.notice'), message: navLocaleText('请先选择备份 zip 包。', 'Select a backup ZIP package first.'), tone: 'info' });
    if (!skipInitialConfirm) {
        const ok = await showPlatformConfirm({
            title: navLocaleText('上传并恢复备份', 'Upload and restore backup'),
            message: file.name,
            hint: navLocaleText('系统会先校验备份数据空间 ID；如与当前平台不同，会在不修改数据的情况下暂停并要求再次确认。', 'The data scope ID is checked first. If it differs from the current platform, the restore pauses without changing data and asks for another confirmation.'),
            tone: 'danger',
            confirmText: navLocaleText('上传并校验', 'Upload and validate')
        });
        if (!ok) return;
    }
    const operationId = startBackupOperationConsole(forceCrossTenant ? '强制跨数据空间上传恢复' : '上传并恢复备份');
    appendBackupConsoleEntry(`已选择文件：${file.name}`, 'info', { size: formatBackupSize(file.size) });

    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = '准备上传备份...';

    try {
        const data = await new Promise((resolve, reject) => {
            const form = new FormData();
            form.append('backup', file);
            form.append('forceCrossTenant', forceCrossTenant ? 'true' : 'false');
            form.append('targetTenantId', navState.activeTenantId || 'default');
            let uploadCompleteLogged = false;

            const xhr = new XMLHttpRequest();
            xhr.open('POST', '/api/global-backup/restore/upload', true);

            const headers = getAuthHeaderForNav();
            Object.keys(headers).forEach(key => {
                xhr.setRequestHeader(key, headers[key]);
            });
            xhr.setRequestHeader('X-Backup-Operation-Id', operationId);

            xhr.upload.onprogress = (e) => {
                if (e.lengthComputable && indicator) {
                    const percent = Math.round((e.loaded / e.total) * 100);
                    indicator.textContent = `正在上传并解压... ${percent}% (${formatBackupSize(e.loaded)} / ${formatBackupSize(e.total)})`;
                    setBackupConsoleProgress(Math.min(45, Math.round(percent * 0.45)), `UPLOADING ${percent}%`);
                    if (percent === 100 && !uploadCompleteLogged) {
                        uploadCompleteLogged = true;
                        appendBackupConsoleEntry('上传完成，服务端开始校验和恢复', 'success');
                    }
                }
            };

            xhr.onload = () => {
                let resData = {};
                try { resData = JSON.parse(xhr.responseText); } catch (err) { }
                if (xhr.status >= 200 && xhr.status < 300) {
                    resolve(resData);
                } else {
                    reject(createBackupApiError(resData, xhr.status));
                }
            };

            xhr.onerror = () => reject(new Error('网络请求失败'));
            xhr.send(form);
        });

        if (indicator) indicator.textContent = '操作完成';
        appendBackupConsoleEntry('客户端已收到恢复完成响应', 'success');
        setBackupConsoleProgress(100, 'COMPLETED');
        await showPlatformNotice({ title: navT('nav.dialog.success'), message: getGlobalRestoreCompletionMessage(data), tone: 'success' });
    } catch (e) {
        if (indicator) indicator.textContent = `操作失败: ${e.message}`;
        appendBackupConsoleEntry(`恢复失败：${e.message}`, 'error');
        setBackupConsoleProgress(100, 'FAILED');
        if (e.code === 'BACKUP_TENANT_MISMATCH' && !forceCrossTenant) {
            if (await confirmCrossTenantRestore(e)) {
                return window.restoreGlobalBackupFromUpload(true, true);
            }
        } else {
            await showPlatformNotice({ title: navT('nav.dialog.error'), message: e.message, tone: 'error' });
        }
    }
    renderNavSettingsContent();
};

let f12ShortcutLoader;

async function renderF12PageSettings(content) {
    const text = navLocaleText;
    content.innerHTML = `<div class="nav-settings-help">${navEscape(text('正在读取插件列表…', 'Loading plugins…'))}</div>`;
    try {
        if (!window.ToolsF12QuickDownloads) {
            if (!f12ShortcutLoader) f12ShortcutLoader = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = './tp-static/frontend/js/shared/f12-quick-downloads.js';
                script.onload = resolve;
                script.onerror = () => { f12ShortcutLoader = null; script.remove(); reject(new Error(text('无法加载打包服务', 'Unable to load the packager'))); };
                document.head.append(script);
            });
            await f12ShortcutLoader;
        }
        const plugins = await window.ToolsF12QuickDownloads.catalog();
        if (navState.settingsTab !== 'page:f12-extension' || !content.isConnected) return;
        const name = plugin => text(plugin.name, plugin.nameEn || plugin.name);
        const render = () => {
            const shortcuts = navState.settings.f12QuickDownloads;
            content.innerHTML = `
                <div class="nav-settings-help">${navEscape(text('在首页知识图谱旁显示一键打包下载按钮。可添加任意数量，按钮会自动换行；除打包用途外，其余使用所选插件的默认参数。下载沿用 F12 打包的管理员权限。', 'Show one-click package downloads beside the knowledge graph on the home page. Add as many as needed; buttons wrap automatically. All other options use the selected plugin defaults. Downloads require the existing F12 administrator permissions.'))}</div>
                <div class="nav-settings-list">
                    ${shortcuts.map((item, index) => `
                        <div class="nav-settings-row" style="display:flex;flex-wrap:wrap;gap:12px;align-items:end">
                            <label style="flex:1 1 240px;min-width:0;font-size:12px">${navEscape(text('插件', 'Plugin'))}
                                <select class="nav-settings-select" style="display:block;margin-top:6px;min-width:0" data-plugin="${index}">
                                    ${plugins.some(plugin => plugin.id === item.scriptId) ? '' : `<option value="${navEscape(item.scriptId)}" selected>${navEscape(text('插件已不可用：', 'Unavailable plugin: ') + item.scriptId)}</option>`}
                                    ${plugins.map(plugin => `<option value="${navEscape(plugin.id)}" ${plugin.id === item.scriptId ? 'selected' : ''}>${navEscape(name(plugin))} · ${navEscape(plugin.id.startsWith('builtin:') ? text('内置', 'Built-in') : text('脚本库', 'Script library'))}</option>`).join('')}
                                </select>
                            </label>
                            <label style="flex:1 1 195px;min-width:0;font-size:12px">${navEscape(text('默认打包用途', 'Default package target'))}
                                <select class="nav-settings-select" style="display:block;margin-top:6px;min-width:0" data-target="${index}">
                                    <option value="store" ${item.target === 'store' ? 'selected' : ''}>${navEscape(text('Edge 插件商店', 'Edge store'))}</option>
                                    <option value="local" ${item.target === 'local' ? 'selected' : ''}>${navEscape(text('本地安装 / 企业分发', 'Local / enterprise distribution'))}</option>
                                </select>
                            </label>
                            <div class="nav-settings-actions">
                                <button type="button" data-up="${index}" ${index === 0 ? 'disabled' : ''} aria-label="${navEscape(text('上移', 'Move up'))}" title="${navEscape(text('上移', 'Move up'))}">↑</button>
                                <button type="button" data-down="${index}" ${index === shortcuts.length - 1 ? 'disabled' : ''} aria-label="${navEscape(text('下移', 'Move down'))}" title="${navEscape(text('下移', 'Move down'))}">↓</button>
                                <button type="button" data-remove="${index}">${navEscape(text('删除', 'Remove'))}</button>
                            </div>
                        </div>`).join('') || `<div class="nav-settings-empty">${navEscape(text('尚未配置快捷下载插件', 'No download shortcuts configured'))}</div>`}
                </div>
                <button type="button" class="nav-settings-add" data-add-shortcut style="margin-top:14px" ${plugins.length ? '' : 'disabled'}>＋ ${navEscape(text('添加快捷插件', 'Add plugin shortcut'))}</button>`;
            content.querySelectorAll('[data-plugin]').forEach(select => select.addEventListener('change', () => {
                navState.settings.f12QuickDownloads[Number(select.dataset.plugin)].scriptId = select.value;
                scheduleNavSettingsSave();
            }));
            content.querySelectorAll('[data-target]').forEach(select => select.addEventListener('change', () => {
                navState.settings.f12QuickDownloads[Number(select.dataset.target)].target = select.value;
                scheduleNavSettingsSave();
            }));
            content.querySelectorAll('[data-up], [data-down], [data-remove]').forEach(button => button.addEventListener('click', () => {
                const current = navState.settings.f12QuickDownloads;
                if (button.dataset.remove !== undefined) current.splice(Number(button.dataset.remove), 1);
                else navState.settings.f12QuickDownloads = moveArrayItem(current, Number(button.dataset.up ?? button.dataset.down), button.dataset.up !== undefined ? -1 : 1);
                render();
                scheduleNavSettingsSave();
            }));
            content.querySelector('[data-add-shortcut]').addEventListener('click', () => {
                const current = navState.settings.f12QuickDownloads;
                current.push({ scriptId: plugins.find(plugin => plugin.id === 'builtin:netcare-rfc-word')?.id || plugins[0].id, target: 'store' });
                render();
                content.querySelector('[data-plugin="' + (current.length - 1) + '"]')?.focus();
                scheduleNavSettingsSave();
            });
        };
        render();
    } catch (error) {
        if (navState.settingsTab !== 'page:f12-extension' || !content.isConnected) return;
        content.innerHTML = `<div class="nav-settings-help">${navEscape(text('插件列表读取失败：', 'Unable to load plugins: ') + error.message)}</div><button type="button" class="nav-settings-add" data-retry-shortcuts>${navEscape(text('重试', 'Retry'))}</button>`;
        content.querySelector('[data-retry-shortcuts]').addEventListener('click', () => renderF12PageSettings(content));
    }
}

function renderPageSettings(content, pageId) {
    if (pageId === 'sla') return renderDataImportPageSettings(content);
    if (pageId === 'f12-extension') return renderF12PageSettings(content);
    if (pageId === 'home') return renderHomePageSettings(content);
    if (pageId === 'report') return renderReportPageSettings(content);
    if (pageId === 'duty-roster') return renderDutyRosterPageSettings(content);
    const item = NAV_BUILTIN_LINKS.find(link => link.id === pageId);
    content.innerHTML = `
        <div class="nav-page-config-placeholder">
            <div class="nav-page-config-icon">${item?.icon || '🧩'}</div>
            <div>
                <div class="nav-page-config-title">${navEscape(navT('nav.page.placeholderTitle', { page: getNavLabel(item) || '页面' }))}</div>
                <div class="nav-page-config-desc">${navEscape(navT('nav.page.placeholderDesc'))}</div>
            </div>
        </div>
    `;
}

function renderDutyRosterPageSettings(content) {
    const text = navLocaleText;
    content.innerHTML = `
        <div class="nav-settings-help">
            ${navEscape(text('夜间运维值班表支持按目标月份自动计算自然周并标记埃及周末（周五/周六高亮），排班数据直接保存在服务端数据库，并已打通至“护网与网络安全月报编辑器”数据资料库。', 'The night operation duty roster calculates weekly intervals and Egyptian weekends (Fri/Sat highlighted), with persistence to server database and direct integration with the Monthly Report Designer data library.'))}
        </div>
        <div class="nav-page-config-placeholder" style="margin-top: 16px;">
            <div class="nav-page-config-icon">🌙</div>
            <div>
                <div class="nav-page-config-title">${navEscape(text('夜间运维值班表管理', 'Night Operation Duty Roster Management'))}</div>
                <div class="nav-page-config-desc">${navEscape(text('值班表采用专属独立编辑工作区，支持月份切换、一键引入上月人员、中英文切换及快捷保存。', 'The duty roster has a dedicated editing workspace supporting month switching, last-month import, bilingual toggles, and server sync.'))}</div>
                <div style="margin-top: 14px;">
                    <a href="${window.ToolsNavigation.toolUrl('/duty-roster')}" target="_blank" class="nav-settings-add" style="display:inline-flex;align-items:center;text-decoration:none;padding:6px 14px;font-size:13px;font-weight:600;border-radius:6px;background:#312e81;color:#fff;border:none;">
                        🌙 ${navEscape(text('打开夜间运维值班表编辑器 ↗', 'Open Duty Roster Editor ↗'))}
                    </a>
                </div>
            </div>
        </div>
    `;
}

async function renderDataImportPageSettings(content) {
    const text = navLocaleText;
    content.innerHTML = `<div class="nav-settings-help">${navEscape(text('正在读取导入设置…', 'Loading import settings…'))}</div>`;
    try {
        const response = await fetch('/api/upload/import-settings', { headers: getAuthHeaderForNav(), cache: 'no-store' });
        const settings = await response.json();
        if (!response.ok) throw new Error(settings.error || `HTTP ${response.status}`);
        if (navState.settingsTab !== 'page:sla' || !content.isConnected) return;
        content.innerHTML = `
            <div class="nav-settings-help">${navEscape(text('开启时，先保存所有选中文件的完整原表，包括全部月份、全部工作表，再按目标月份筛选、清洗和提取指标。没有提取规则的表格也会保存。', 'When enabled, all selected original files, months and worksheets are saved before target-month filtering, cleaning and metric extraction. Tables without extraction rules are also archived.'))}</div>
            <div class="nav-settings-row" style="flex-wrap:wrap;gap:12px">
                <label class="nav-settings-check"><input id="navUploadOriginals" type="checkbox" ${settings.uploadOriginals ? 'checked' : ''}><span>${navEscape(text('原始数据上传到服务器（默认开启）', 'Upload original data to the server (on by default)'))}</span></label>
            </div>
            <div class="nav-settings-help" style="margin-top:12px">${navEscape(text('关闭后仍正常提取指标并保存快照，只停止新增原文件及全部工作表存档。已保存的原始表不会删除。此设置作用于当前平台，自动保存。', 'When disabled, metric extraction and snapshots continue; new original files and full worksheets are not archived. Existing archives are retained. This setting is saved automatically for the current platform.'))}</div>`;
        content.querySelector('#navUploadOriginals').addEventListener('change', async event => {
            const checkbox = event.target;
            const enabled = checkbox.checked;
            const indicator = document.getElementById('navSettingsSaveState');
            checkbox.disabled = true;
            if (indicator) indicator.textContent = navT('nav.set.saving');
            try {
                const saved = await fetch('/api/upload/import-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() }, body: JSON.stringify({ uploadOriginals: enabled }) });
                const data = await saved.json();
                if (!saved.ok) throw new Error(data.error || `HTTP ${saved.status}`);
                checkbox.checked = data.uploadOriginals;
                if (indicator) indicator.textContent = navT('nav.set.saved');
            } catch (error) {
                checkbox.checked = !enabled;
                if (indicator) indicator.textContent = navT('nav.set.saveFail') + error.message;
            } finally { checkbox.disabled = false; }
        });
    } catch (error) {
        if (navState.settingsTab !== 'page:sla' || !content.isConnected) return;
        content.innerHTML = `<div class="nav-settings-help">${navEscape(text('导入设置读取失败：', 'Unable to load import settings: ') + error.message)}</div><button type="button" class="nav-settings-add" data-retry-import-settings>${navEscape(text('重试', 'Retry'))}</button>`;
        content.querySelector('[data-retry-import-settings]').addEventListener('click', () => renderDataImportPageSettings(content));
    }
}

function renderHomePageSettings(content) {
    const tools = Array.isArray(navState.customTools) ? navState.customTools : [];
    content.innerHTML = `
        <div class="nav-settings-help">${navEscape(navT('nav.page.home.help'))}</div>
        <div class="nav-settings-list">
            ${tools.map(tool => `
                <div class="nav-settings-row">
                    <div class="nav-settings-item-name">
                        ${navEscape(tool.icon || '🧩')} ${navEscape(tool.name || tool.slug)}
                        <div style="font-size:11px;color:#7b8794;font-weight:500;margin-top:4px;">/custom-tools/${navEscape(tool.slug)}/index.html</div>
                    </div>
                    ${!tool.shared && !navState.viewingTeam ? `<label class="nav-settings-check" style="margin-left:auto;">
                        <input type="checkbox" ${tool.publicAccess === true ? 'checked' : ''} onchange="setCustomToolPublicAccess('${navEscape(tool.slug)}', this.checked, this)">
                        <span>${navEscape(tool.publicAccess === true ? navT('nav.page.home.public') : navT('nav.page.home.private'))}</span>
                    </label>` : ''}
                </div>
            `).join('') || `<div class="nav-settings-empty">${navEscape(navT('nav.page.home.empty'))}</div>`}
        </div>
    `;
}

window.setCustomToolPublicAccess = async function (slug, publicAccess, checkbox) {
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = navT('nav.set.saving');
    if (checkbox) checkbox.disabled = true;
    try {
        const res = await fetch(`/api/custom-tools/${encodeURIComponent(slug)}/access`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaderForNav() },
            body: JSON.stringify({ publicAccess })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        const index = navState.customTools.findIndex(item => item.slug === slug);
        if (index >= 0) navState.customTools[index] = { ...navState.customTools[index], ...data.tool };
        writeNavigationBootstrapCache();
        if (indicator) indicator.textContent = navT('nav.set.saved');
        renderHomePageSettings(document.getElementById('navSettingsContent'));
    } catch (err) {
        if (checkbox) checkbox.checked = !publicAccess;
        if (indicator) indicator.textContent = navT('nav.set.saveFail') + err.message;
    } finally {
        if (checkbox) checkbox.disabled = false;
    }
};

function renderReportPageSettings(content) {
    content.innerHTML = `
        <div class="nav-settings-help">${navEscape(navT('nav.page.report.help'))}</div>
        <div class="nav-report-cleanup-card nav-report-transfer-card">
            <div class="nav-report-cleanup-main">
                <div class="nav-backup-panel-title">${navEscape(navT('nav.page.report.backupTitle'))}</div>
                <div class="nav-backup-panel-desc">${navEscape(navT('nav.page.report.backupDesc'))}</div>
                <label class="nav-report-cleanup-field">
                    <span>${navEscape(navT('nav.page.report.importMode'))}</span>
                    <select id="reportDataRestoreMode" onchange="updateReportDataRestoreHint()">
                        <option value="merge" selected>${navEscape(navT('nav.page.report.modeMerge'))}</option>
                        <option value="replace">${navEscape(navT('nav.page.report.modeReplace'))}</option>
                    </select>
                </label>
                <div id="reportDataRestoreHint" class="nav-backup-panel-desc">${navEscape(navT('nav.page.report.modeMergeHint'))}</div>
                <input id="reportDataBackupFile" type="file" accept=".zip,application/zip" hidden onchange="importReportDataBackup(this)">
            </div>
            <div class="nav-backup-toolbar nav-report-transfer-actions">
                <button onclick="exportReportDataBackup()">${navEscape(navT('nav.page.report.exportButton'))}</button>
                <button onclick="document.getElementById('reportDataBackupFile').click()">${navEscape(navT('nav.page.report.chooseImport'))}</button>
            </div>
        </div>
        <div id="reportDataTransferResult" class="nav-report-cleanup-result" hidden></div>
        <div class="nav-report-cleanup-card">
            <div class="nav-report-cleanup-main">
                <div class="nav-backup-panel-title">${navEscape(navT('nav.page.report.title'))}</div>
                <div class="nav-backup-panel-desc">${navEscape(navT('nav.page.report.desc'))}</div>
                <label class="nav-report-cleanup-field">
                    <span>${navEscape(navT('nav.page.report.mode'))}</span>
                    <select id="reportSnapshotCleanupMode" onchange="updateReportSnapshotCleanupFields()">
                        <option value="latest-only">${navEscape(navT('nav.page.report.modeLatest'))}</option>
                        <option value="retain-days">${navEscape(navT('nav.page.report.modeRetain'))}</option>
                    </select>
                </label>
                <label id="reportSnapshotCleanupDaysField" class="nav-report-cleanup-field" hidden>
                    <span>${navEscape(navT('nav.page.report.retainLast'))}</span>
                    <input id="reportSnapshotCleanupDays" type="number" min="1" max="3650" step="1" value="30">
                    <span>${navEscape(navT('nav.page.report.days'))}</span>
                </label>
            </div>
            <div class="nav-backup-toolbar">
                <button onclick="previewReportSnapshotCleanup()">${navEscape(navT('nav.page.report.btnPreview'))}</button>
                <button class="danger" onclick="runReportSnapshotCleanup()">${navEscape(navT('nav.page.report.btnRun'))}</button>
            </div>
        </div>
        <div id="reportSnapshotCleanupResult" class="nav-report-cleanup-result">${navEscape(navT('nav.page.report.wait'))}</div>
    `;
}

window.updateReportDataRestoreHint = function () {
    const mode = document.getElementById('reportDataRestoreMode')?.value === 'replace' ? 'replace' : 'merge';
    const hint = document.getElementById('reportDataRestoreHint');
    if (hint) hint.textContent = navT(mode === 'replace' ? 'nav.page.report.modeReplaceHint' : 'nav.page.report.modeMergeHint');
};

function reportBackupDownloadName(response) {
    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/i);
    return match?.[1] || `tools-report-data-${new Date().toISOString().slice(0, 10)}.zip`;
}

window.exportReportDataBackup = async function () {
    await runGlobalBackupAction(navLocaleText('正在生成报表独立备份...', 'Creating report data backup...'), async () => {
        const response = await fetch('/api/db/report-data-backup/export', { headers: getAuthHeaderForNav() });
        if (!response.ok) throw new Error(await describeLogoBundleFailure(response));
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = reportBackupDownloadName(response);
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return { success: true };
    });
};

function renderReportDataTransferResult(data) {
    const result = document.getElementById('reportDataTransferResult');
    if (!result) return;
    const counts = data.counts || {};
    result.hidden = false;
    result.textContent = navT('nav.page.report.importDone', {
        sla: counts.slaSnapshots || 0,
        reports: counts.reportSnapshots || 0,
        scores: counts.reportCategoryScores || 0,
        metrics: counts.reportMetricData || 0,
        attachments: counts.attachments || 0
    });
}

window.importReportDataBackup = async function (input) {
    const file = input?.files?.[0];
    if (!file) return;
    const mode = document.getElementById('reportDataRestoreMode')?.value === 'replace' ? 'replace' : 'merge';
    let confirmationText = '';
    try {
        if (mode === 'replace') {
            const confirmed = await showPlatformTypedConfirm({
                title: navT('nav.page.report.replaceConfirmTitle'),
                message: navT('nav.page.report.replaceConfirmWarning'),
                hint: navT('nav.page.report.replaceConfirmHint'),
                placeholder: navT('nav.page.report.replaceConfirmPlaceholder'),
                requiredText: '确认清空恢复',
                cancelText: navT('nav.set.restore.cancel'),
                confirmText: navT('nav.page.report.replaceConfirmAction')
            });
            if (!confirmed) return;
            confirmationText = '确认清空恢复';
        }
        await runGlobalBackupAction(navLocaleText('正在导入报表历史数据...', 'Importing report history...'), async () => {
            const form = new FormData();
            form.append('backup', file);
            form.append('mode', mode);
            if (confirmationText) form.append('confirmationText', confirmationText);
            const response = await fetch('/api/db/report-data-backup/import', {
                method: 'POST',
                headers: getAuthHeaderForNav(),
                body: form
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
            renderReportDataTransferResult(data);
            return data;
        });
    } finally {
        if (input) input.value = '';
    }
};

function getReportSnapshotCleanupDays() {
    const input = document.getElementById('reportSnapshotCleanupDays');
    return Math.max(1, Math.min(3650, parseInt(input?.value, 10) || 30));
}

function getReportSnapshotCleanupMode() {
    const select = document.getElementById('reportSnapshotCleanupMode');
    return select?.value === 'retain-days' ? 'retain-days' : 'latest-only';
}

window.updateReportSnapshotCleanupFields = function () {
    const field = document.getElementById('reportSnapshotCleanupDaysField');
    if (field) field.hidden = getReportSnapshotCleanupMode() !== 'retain-days';
};

function renderReportSnapshotCleanupResult(result) {
    const el = document.getElementById('reportSnapshotCleanupResult');
    if (!el) return;
    const removedPreview = (result.removed || []).slice(0, 8)
        .map(item => `<li>${navEscape(item.date || '-')} · ${navEscape(item.timestamp || '-')} · ${navEscape(item.id || '-')}</li>`)
        .join('');
    const titleText = result.dryRun ? navT('nav.page.report.res.preview') : navT('nav.page.report.res.done');
    const summaryKey = result.mode === 'latest-only'
        ? 'nav.page.report.res.summaryLatest'
        : 'nav.page.report.res.summaryRetain';
    const summaryText = navT(summaryKey, { days: result.days, beforeCount: result.beforeCount, afterCount: result.afterCount, removedCount: result.removedCount })
        .replace('{days}', result.days).replace('{beforeCount}', result.beforeCount).replace('{afterCount}', result.afterCount).replace('{removedCount}', result.removedCount);
    const keptText = navT('nav.page.report.res.keptLatest', { latestSnapshotId: result.latestSnapshotId || '-' }).replace('{latestSnapshotId}', result.latestSnapshotId || '-');
    const emptyText = navT('nav.page.report.res.empty');
    const moreText = result.removedCount > 8 ? navT('nav.page.report.res.more', { remaining: result.removedCount - 8 }).replace('{remaining}', result.removedCount - 8) : '';

    el.innerHTML = `
        <div><strong>${navEscape(titleText)}</strong></div>
        <div>${navEscape(summaryText)}</div>
        <div>${navEscape(keptText)}</div>
        <div>${navEscape(navT('nav.page.report.res.archiveSafe'))}</div>
        ${removedPreview ? `<ul>${removedPreview}</ul>` : `<div>${navEscape(emptyText)}</div>`}
        ${moreText ? `<div>${navEscape(moreText)}</div>` : ''}
    `;
}

async function requestReportSnapshotCleanup(dryRun, confirmationText = '') {
    const res = await fetch('/api/sla/snapshots/cleanup-redundant', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaderForNav()
        },
        body: JSON.stringify({
            days: getReportSnapshotCleanupDays(),
            mode: getReportSnapshotCleanupMode(),
            dryRun,
            confirmationText
        })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
}

window.previewReportSnapshotCleanup = async function () {
    await runGlobalBackupAction('正在预览快照清理...', async () => {
        const result = await requestReportSnapshotCleanup(true);
        renderReportSnapshotCleanupResult(result);
        return result;
    });
};

window.runReportSnapshotCleanup = async function () {
    const days = getReportSnapshotCleanupDays();
    const mode = getReportSnapshotCleanupMode();
    const preview = await requestReportSnapshotCleanup(true);
    renderReportSnapshotCleanupResult(preview);
    if (!preview.removedCount) return showPlatformNotice({ title: navT('nav.dialog.notice'), message: navT('nav.page.report.res.empty'), tone: 'info' });
    let confirmationText = '';
    let ok = false;
    if (mode === 'latest-only') {
        ok = await showPlatformTypedConfirm({
            title: navT('nav.page.report.confirmLatestTitle'),
            message: navT('nav.page.report.confirmLatestWarning', { count: preview.removedCount }).replace('{count}', preview.removedCount),
            hint: navT('nav.page.report.confirmLatestHint'),
            placeholder: navT('nav.page.report.confirmLatestPlaceholder'),
            requiredText: '确认删除',
            cancelText: navT('nav.set.restore.cancel'),
            confirmText: navT('nav.page.report.confirmLatestAction')
        });
        confirmationText = ok ? '确认删除' : '';
    } else {
        const confirmText = navT('nav.page.report.confirmRetain', { count: preview.removedCount, days })
            .replace('{count}', preview.removedCount)
            .replace('{days}', days);
        ok = await showPlatformConfirm({
            title: navLocaleText('清理报表快照', 'Clean report snapshots'),
            message: confirmText,
            hint: navLocaleText('系统将按照当前保留策略删除冗余快照。', 'Redundant snapshots will be deleted using the current retention policy.'),
            tone: 'danger',
            confirmText: navLocaleText('确认清理', 'Clean snapshots')
        });
    }
    if (!ok) return;
    await runGlobalBackupAction('正在清理冗余快照...', async () => {
        const result = await requestReportSnapshotCleanup(false, confirmationText);
        renderReportSnapshotCleanupResult(result);
        return result;
    });
};

function ensureNavbarTypedConfirmDialog() {
    let modal = document.getElementById('navbarTypedConfirmModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'navbarTypedConfirmModal';
    modal.className = 'nav-confirm-modal nav-confirm-modal-danger';
    modal.setAttribute('aria-hidden', 'true');
    modal.innerHTML = `
        <div class="nav-confirm-backdrop" onclick="resolveNavbarTypedConfirm(false)"></div>
        <section class="nav-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="navbarTypedConfirmTitle" aria-describedby="navbarTypedConfirmMessage navbarTypedConfirmHint">
            <div class="nav-confirm-danger-label">⚠ 不可撤销的删除操作</div>
            <div class="nav-confirm-copy">
                <h3 id="navbarTypedConfirmTitle"></h3>
                <p id="navbarTypedConfirmMessage"></p>
                <div class="nav-confirm-hint" id="navbarTypedConfirmHint"></div>
                <input id="navbarTypedConfirmInput" class="nav-confirm-type-input" type="text" autocomplete="off" spellcheck="false">
            </div>
            <div class="nav-confirm-actions">
                <button type="button" class="nav-confirm-cancel" onclick="resolveNavbarTypedConfirm(false)"></button>
                <button type="button" class="nav-confirm-submit" onclick="resolveNavbarTypedConfirm(true)" disabled></button>
            </div>
        </section>`;
    modal.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            window.resolveNavbarTypedConfirm(false);
        }
    });
    document.body.appendChild(modal);
    return modal;
}

function showPlatformTypedConfirm({ title, message, hint, placeholder, requiredText, cancelText, confirmText }) {
    const modal = ensureNavbarTypedConfirmDialog();
    if (navTypedConfirmResolver) {
        navTypedConfirmResolver(false);
        navTypedConfirmResolver = null;
    }
    modal.querySelector('#navbarTypedConfirmTitle').textContent = title || '';
    modal.querySelector('#navbarTypedConfirmMessage').textContent = message || '';
    modal.querySelector('#navbarTypedConfirmHint').textContent = hint || '';
    const input = modal.querySelector('#navbarTypedConfirmInput');
    const submit = modal.querySelector('.nav-confirm-submit');
    input.value = '';
    input.placeholder = placeholder || '';
    submit.textContent = confirmText || '确认删除';
    submit.disabled = true;
    input.oninput = () => { submit.disabled = input.value.trim() !== requiredText; };
    input.onkeydown = event => {
        if (event.key === 'Enter' && !submit.disabled) {
            event.preventDefault();
            window.resolveNavbarTypedConfirm(true);
        }
    };
    modal.querySelector('.nav-confirm-cancel').textContent = cancelText || '取消';
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => input.focus());
    return new Promise(resolve => { navTypedConfirmResolver = resolve; });
}

window.resolveNavbarTypedConfirm = function (confirmed) {
    const modal = document.getElementById('navbarTypedConfirmModal');
    const submit = modal?.querySelector('.nav-confirm-submit');
    if (confirmed && submit?.disabled) return;
    modal?.classList.remove('open');
    modal?.setAttribute('aria-hidden', 'true');
    const resolve = navTypedConfirmResolver;
    navTypedConfirmResolver = null;
    if (resolve) resolve(Boolean(confirmed));
};

async function fetchSecuritySettingsForNav() {
    const [settings, locks] = await Promise.all([
        API.get('/api/auth/security/settings'),
        API.get('/api/auth/security/locks')
    ]);
    navState.securitySettings = settings;
    navState.securityLocks = locks;
    return settings;
}

function renderSecurityPolicyRows(kind, rows) {
    return (rows || []).map((policy, index) => `
        <tr>
            <td data-label="${navEscape(navT('nav.sec.thEnabled'))}"><input type="checkbox" ${policy.enabled !== false ? 'checked' : ''} onchange="updateSecurityPolicy('${kind}', ${index}, 'enabled', this.checked)"></td>
            <td data-label="${navEscape(navT('nav.sec.thCount'))}"><input class="nav-settings-input nav-security-number" type="number" min="1" max="1000" step="1" value="${navEscape(policy.count)}" oninput="updateSecurityPolicy('${kind}', ${index}, 'count', this.value)"></td>
            <td data-label="${navEscape(navT('nav.sec.thWindow'))}"><input class="nav-settings-input nav-security-number" type="number" min="1" max="10080" step="1" value="${navEscape(policy.windowMinutes)}" oninput="updateSecurityPolicy('${kind}', ${index}, 'windowMinutes', this.value)"></td>
            <td data-label="${navEscape(navT('nav.sec.thLock'))}"><input class="nav-settings-input nav-security-number" type="number" min="1" max="10080" step="1" value="${navEscape(policy.lockMinutes)}" oninput="updateSecurityPolicy('${kind}', ${index}, 'lockMinutes', this.value)"></td>
            <td data-label="${navEscape(navT('nav.sec.thSeverity'))}">
                <select class="nav-settings-input nav-security-severity" onchange="updateSecurityPolicy('${kind}', ${index}, 'severity', this.value)">
                    ${['info', 'warn', 'error', 'critical'].map(level => `<option value="${level}" ${policy.severity === level ? 'selected' : ''}>${level}</option>`).join('')}
                </select>
            </td>
        </tr>
    `).join('');
}

function renderSecurityPolicyTable(title, kind, rows) {
    return `
        <div class="nav-security-section">
            <div class="nav-security-section-title">${navEscape(title)}</div>
            <div class="nav-account-table-wrap">
                <table class="nav-account-table nav-security-table">
                    <thead>
                        <tr>
                            <th>${navEscape(navT('nav.sec.thEnabled'))}</th>
                            <th>${navEscape(navT('nav.sec.thCount'))}</th>
                            <th>${navEscape(navT('nav.sec.thWindow'))}</th>
                            <th>${navEscape(navT('nav.sec.thLock'))}</th>
                            <th>${navEscape(navT('nav.sec.thSeverity'))}</th>
                        </tr>
                    </thead>
                    <tbody>${renderSecurityPolicyRows(kind, rows)}</tbody>
                </table>
            </div>
        </div>
    `;
}

function getSecurityLockTarget(lock) {
    return lock.lock_type === 'account' ? lock.username : lock.ip;
}

function renderSecurityLocksTable() {
    const locks = navState.securityLocks || [];
    const rows = locks.map(lock => `
        <tr>
            <td>${navEscape(lock.lock_type)}</td>
            <td>${navEscape(getSecurityLockTarget(lock))}</td>
            <td>${navEscape(lock.reason || '')}</td>
            <td>${navEscape(lock.fail_count || 0)}</td>
            <td>${navEscape(lock.locked_until || '')}</td>
            <td class="nav-account-actions">
                <button onclick="unlockSecurityLock('${navEscape(lock.lock_key)}')">${navEscape(navT('nav.sec.btnUnlock'))}</button>
            </td>
        </tr>
    `).join('');
    return `
        <div class="nav-security-section">
            <div class="nav-security-lock-head">
                <div class="nav-security-section-title">${navEscape(navT('nav.sec.locksTitle'))}</div>
                <button class="nav-settings-add" onclick="reloadSecurityLocks()">${navEscape(navT('nav.sec.btnRefresh'))}</button>
            </div>
            <div class="nav-account-table-wrap">
                <table class="nav-account-table">
                    <thead>
                        <tr>
                            <th>${navEscape(navT('nav.sec.thType'))}</th>
                            <th>${navEscape(navT('nav.sec.thTarget'))}</th>
                            <th>${navEscape(navT('nav.sec.thReason'))}</th>
                            <th>${navEscape(navT('nav.sec.thFailCount'))}</th>
                            <th>${navEscape(navT('nav.sec.thUntil'))}</th>
                            <th>${navEscape(navT('nav.acc.thAction'))}</th>
                        </tr>
                    </thead>
                    <tbody>${rows || `<tr><td colspan="6">${navEscape(navT('nav.sec.noLocks'))}</td></tr>`}</tbody>
                </table>
            </div>
        </div>
    `;
}

async function renderSecuritySettings(content) {
    content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.sec.empty'))}</div>`;
    try {
        const settings = await fetchSecuritySettingsForNav();
        content.innerHTML = `
            <div class="nav-settings-help">${navEscape(navT('nav.sec.help'))}</div>
            <div class="nav-security-grid">
                <label class="nav-security-toggle">
                    <input type="checkbox" id="navSecurityEnabled" ${settings.enabled !== false ? 'checked' : ''} onchange="scheduleSecuritySettingsSave()">
                    <span>${navEscape(navT('nav.sec.enabled'))}</span>
                </label>
                <label class="nav-security-toggle">
                    <input type="checkbox" id="navSecurityAlertOnLock" ${settings.alertOnLock !== false ? 'checked' : ''} onchange="scheduleSecuritySettingsSave()">
                    <span>${navEscape(navT('nav.sec.alertOnLock'))}</span>
                </label>
                <label class="nav-ai-field">
                    <span>${navEscape(navT('nav.sec.sessionHours'))}</span>
                    <input id="navSecuritySessionHours" class="nav-settings-input" type="number" min="1" max="720" step="1" value="${navEscape(settings.sessionMaxAgeHours || 168)}" oninput="scheduleSecuritySettingsSave()">
                </label>
            </div>
            ${renderSecurityPolicyTable(navT('nav.sec.accountPolicy'), 'accountLockPolicies', settings.accountLockPolicies)}
            ${renderSecurityPolicyTable(navT('nav.sec.ipPolicy'), 'ipLockPolicies', settings.ipLockPolicies)}
            ${renderSecurityPolicyTable(navT('nav.sec.multiPolicy'), 'ipMultiUserPolicies', settings.ipMultiUserPolicies)}
            ${renderSecurityLocksTable()}
        `;
    } catch (e) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.sec.failLoad'))}${navEscape(e.message)}</div>`;
    }
}

function collectSecuritySettingsPayload() {
    const current = navState.securitySettings || {};
    return {
        enabled: document.getElementById('navSecurityEnabled')?.checked !== false,
        alertOnLock: document.getElementById('navSecurityAlertOnLock')?.checked !== false,
        sessionMaxAgeHours: Number(document.getElementById('navSecuritySessionHours')?.value || current.sessionMaxAgeHours || 168),
        accountLockPolicies: current.accountLockPolicies || [],
        ipLockPolicies: current.ipLockPolicies || [],
        ipMultiUserPolicies: current.ipMultiUserPolicies || []
    };
}

window.updateSecurityPolicy = function (kind, index, field, value) {
    if (!navState.securitySettings || !Array.isArray(navState.securitySettings[kind])) return;
    const policy = navState.securitySettings[kind][index];
    if (!policy) return;
    policy[field] = field === 'enabled' ? Boolean(value) : (field === 'severity' ? value : Number(value));
    scheduleSecuritySettingsSave();
};

window.scheduleSecuritySettingsSave = function () {
    if (!navState.securitySettings) return;
    const indicator = document.getElementById('navSettingsSaveState');
    if (indicator) indicator.textContent = navT('nav.sec.saving');
    clearTimeout(navState.securitySaveTimer);
    navState.securitySaveTimer = setTimeout(async () => {
        try {
            const res = await fetch('/api/auth/security/settings', {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    ...getAuthHeaderForNav()
                },
                body: JSON.stringify(collectSecuritySettingsPayload())
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            navState.securitySettings = await res.json();
            if (indicator) indicator.textContent = navT('nav.sec.saved');
        } catch (e) {
            if (indicator) indicator.textContent = navT('nav.set.saveFail') + e.message;
        }
    }, 420);
};

window.reloadSecurityLocks = async function () {
    const content = document.getElementById('navSettingsContent');
    try {
        navState.securityLocks = await API.get('/api/auth/security/locks');
        if (content && navState.settingsTab === 'security') renderSecuritySettings(content);
    } catch (e) {
        const indicator = document.getElementById('navSettingsSaveState');
        if (indicator) indicator.textContent = navT('nav.sec.failLoad') + e.message;
    }
};

window.unlockSecurityLock = async function (lockKey) {
    const res = await fetch(`/api/auth/security/locks/${encodeURIComponent(lockKey)}`, {
        method: 'DELETE',
        headers: getAuthHeaderForNav()
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await window.reloadSecurityLocks();
};

// 账号页：所有账号都能改自己的密码；超级管理员另外管理账号（一个账号 = 一个独立团队空间）、进入团队排障、查看审计日志。
const accountText = (zh, en) => navLocaleText(zh, en);
const AUDIT_ACTION_LABELS = {
    login: ['登录成功', 'Signed in'],
    login_failed: ['登录失败', 'Sign in failed'],
    logout: ['登出', 'Signed out'],
    session_resume: ['会话恢复', 'Session resumed'],
    user_create: ['新建账号', 'Create account'],
    user_delete: ['删除账号（保留数据）', 'Delete account (data kept)'],
    user_delete_purge: ['删除账号及数据', 'Delete account and data'],
    password_reset: ['重置密码', 'Reset password'],
    password_change: ['修改本人密码', 'Change own password'],
    team_enter: ['进入团队', 'Enter team'],
    team_leave: ['返回本人空间', 'Back to own space'],
    user_team_bind: ['账号绑定团队', 'Account bound to team'],
    user_team_unbind: ['账号解绑团队', 'Account unbound from team'],
    admins_update: ['修改管理员名单', 'Admin list changed'],
    vault_reveal: ['查看密钥明文', 'Secret viewed']
};

const auditLogState = {
    page: 1,
    limit: 20,
    platform: 'all',
    total: 0,
    totalPages: 1,
    items: []
};

function renderPlatformBadge(platform) {
    const p = String(platform || 'web').toLowerCase();
    switch (p) {
        case 'ios':
            return `<span class="nav-account-role" style="background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600;white-space:nowrap;">📱 iOS App</span>`;
        case 'android':
            return `<span class="nav-account-role" style="background:#ecfdf5;color:#047857;border:1px solid #a7f3d0;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600;white-space:nowrap;">🤖 Android App</span>`;
        case 'desktop':
            return `<span class="nav-account-role" style="background:#f5f3ff;color:#6d28d9;border:1px solid #ddd6fe;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600;white-space:nowrap;">💻 ${navEscape(accountText('桌面端', 'Desktop'))}</span>`;
        case 'mobile_web':
            return `<span class="nav-account-role" style="background:#fef3c7;color:#b45309;border:1px solid #fde68a;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600;white-space:nowrap;">📱 ${navEscape(accountText('移动 Web', 'Mobile Web'))}</span>`;
        case 'web':
        default:
            return `<span class="nav-account-role" style="background:#f3f4f6;color:#374151;border:1px solid #e5e7eb;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600;white-space:nowrap;">🌐 ${navEscape(accountText('Web 端', 'Web'))}</span>`;
    }
}

function renderAuditPlatformTabs() {
    const platforms = [
        { id: 'all', zh: '全部', en: 'All' },
        { id: 'ios', zh: '📱 iOS App', en: '📱 iOS App' },
        { id: 'android', zh: '🤖 Android App', en: '🤖 Android App' },
        { id: 'desktop', zh: '💻 桌面端', en: '💻 Desktop' },
        { id: 'web', zh: '🌐 Web 端', en: '🌐 Web' },
        { id: 'mobile_web', zh: '📱 移动 Web', en: '📱 Mobile Web' }
    ];
    return platforms.map(p => {
        const active = auditLogState.platform === p.id;
        const style = active
            ? 'background:#2563eb;color:#fff;border-color:#2563eb;font-weight:600;'
            : 'background:var(--nav-surface,#fff);color:var(--nav-text-sub,#555);border-color:var(--nav-border,#d1d5db);';
        return `<button type="button" onclick="window.setAuditPlatform('${p.id}')" style="padding:4px 10px;border-radius:6px;border:1px solid;cursor:pointer;font-size:12px;transition:all .15s;${style}">${navEscape(accountText(p.zh, p.en))}</button>`;
    }).join('');
}

function renderAuditTableRows() {
    const tbody = document.getElementById('audit_log_tbody');
    if (!tbody) return;
    if (!auditLogState.items || auditLogState.items.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:24px;color:#888;">${navEscape(accountText('暂无审计记录', 'No audit records'))}</td></tr>`;
        return;
    }
    tbody.innerHTML = auditLogState.items.map(item => {
        const label = AUDIT_ACTION_LABELS[item.action];
        const actionText = label ? accountText(label[0], label[1]) : item.action;
        const platformBadge = renderPlatformBadge(item.platform);
        const deviceAndVer = [item.device, item.clientVersion].filter(Boolean).join(' · ') || '-';
        const targetDetail = [item.target, item.detail].filter(Boolean).join(' - ') || item.tenantId || '-';
        return `
            <tr>
                <td style="white-space:nowrap;font-size:12px;">${navEscape(new Date(item.at).toLocaleString())}</td>
                <td style="white-space:nowrap;"><strong>${navEscape(item.actor)}</strong></td>
                <td style="white-space:nowrap;">${navEscape(actionText)}</td>
                <td>${platformBadge}</td>
                <td title="${navEscape(deviceAndVer)}"><span style="display:inline-block;max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom;font-size:12px;">${navEscape(deviceAndVer)}</span></td>
                <td style="font-family:monospace;font-size:12px;">${navEscape(item.ip || '-')}</td>
                <td title="${navEscape(targetDetail)}"><span style="display:inline-block;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom;font-size:12px;">${navEscape(targetDetail)}</span></td>
            </tr>
        `;
    }).join('');
}

function renderAuditPagination() {
    const container = document.getElementById('audit_log_pagination');
    if (!container) return;
    const { page, totalPages, total, limit } = auditLogState;
    const prevDisabled = page <= 1 ? 'disabled style="opacity:0.5;cursor:not-allowed;"' : '';
    const nextDisabled = page >= totalPages ? 'disabled style="opacity:0.5;cursor:not-allowed;"' : '';

    container.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-top:12px;font-size:13px;color:var(--nav-text-sub,#555);">
            <div>
                ${navEscape(accountText(`共 ${total} 条记录，第 ${page} / ${totalPages} 页`, `Total ${total} records, page ${page} of ${totalPages}`))}
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
                <label style="display:flex;align-items:center;gap:4px;font-size:12px;">
                    <span>${navEscape(accountText('每页', 'Per page'))}:</span>
                    <select onchange="window.setAuditPageSize(this.value)" style="padding:3px 6px;border-radius:4px;border:1px solid var(--nav-border,#ccc);background:var(--nav-surface,#fff);color:inherit;font-size:12px;">
                        <option value="20"${limit === 20 ? ' selected' : ''}>20</option>
                        <option value="50"${limit === 50 ? ' selected' : ''}>50</option>
                        <option value="100"${limit === 100 ? ' selected' : ''}>100</option>
                    </select>
                </label>
                <button type="button" ${prevDisabled} onclick="window.changeAuditPage(${page - 1})" style="padding:3px 8px;border-radius:4px;border:1px solid var(--nav-border,#ccc);background:var(--nav-surface,#fff);color:inherit;cursor:pointer;font-size:12px;">${navEscape(accountText('上一页', 'Previous'))}</button>
                <span style="font-weight:600;padding:0 4px;font-size:12px;">${page}</span>
                <button type="button" ${nextDisabled} onclick="window.changeAuditPage(${page + 1})" style="padding:3px 8px;border-radius:4px;border:1px solid var(--nav-border,#ccc);background:var(--nav-surface,#fff);color:inherit;cursor:pointer;font-size:12px;">${navEscape(accountText('下一页', 'Next'))}</button>
                <div style="display:flex;align-items:center;gap:4px;margin-left:6px;">
                    <input id="audit_page_jump" type="number" min="1" max="${totalPages}" value="${page}" style="width:48px;padding:3px 4px;border:1px solid var(--nav-border,#ccc);border-radius:4px;text-align:center;font-size:12px;background:var(--nav-surface,#fff);color:inherit;">
                    <button type="button" onclick="window.jumpAuditPage()" style="padding:3px 8px;border-radius:4px;border:1px solid var(--nav-border,#ccc);background:var(--nav-surface,#fff);color:inherit;cursor:pointer;font-size:12px;">${navEscape(accountText('跳转', 'Go'))}</button>
                </div>
            </div>
        </div>
    `;
}

window.reloadAuditLogTable = async function() {
    const tbody = document.getElementById('audit_log_tbody');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:24px;color:#888;">${navEscape(accountText('正在加载审计日志…', 'Loading audit log…'))}</td></tr>`;
    try {
        const query = new URLSearchParams({
            page: String(auditLogState.page),
            limit: String(auditLogState.limit)
        });
        if (auditLogState.platform && auditLogState.platform !== 'all') {
            query.set('platform', auditLogState.platform);
        }
        const res = await API.get(`/api/auth/audit?${query.toString()}`);
        auditLogState.items = res.items || [];
        auditLogState.total = res.total || 0;
        auditLogState.totalPages = res.totalPages || 1;
        auditLogState.page = res.page || 1;
        renderAuditTableRows();
        renderAuditPagination();
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#ef4444;padding:24px;">${navEscape(err.message || '加载失败')}</td></tr>`;
    }
};

window.changeAuditPage = function(p) {
    if (p < 1 || p > auditLogState.totalPages || p === auditLogState.page) return;
    auditLogState.page = p;
    window.reloadAuditLogTable();
};

window.setAuditPlatform = function(platform) {
    auditLogState.platform = platform;
    auditLogState.page = 1;
    const bar = document.getElementById('audit_platform_tabs');
    if (bar) bar.innerHTML = renderAuditPlatformTabs();
    window.reloadAuditLogTable();
};

window.setAuditPageSize = function(size) {
    auditLogState.limit = Number(size) || 20;
    auditLogState.page = 1;
    window.reloadAuditLogTable();
};

window.jumpAuditPage = function() {
    const input = document.getElementById('audit_page_jump');
    if (!input) return;
    const p = parseInt(input.value, 10);
    if (p >= 1 && p <= auditLogState.totalPages) {
        window.changeAuditPage(p);
    }
};

// 审计日志区块（标题、客户端筛选、表格、分页）。账号页末尾用它；没有账号管理的部署可以单独渲染这一块，再调 reloadAuditLogTable()。
function renderAuditLogSection() {
    return `
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-top:24px;margin-bottom:10px;">
                <div style="font-weight:600;font-size:14px;color:var(--nav-text,#111);">
                    ${navEscape(accountText('平台审计日志', 'Platform Audit Log'))}
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span style="font-size:12px;color:var(--nav-text-sub,#666);">${navEscape(accountText('客户端筛选:', 'Platform:'))}</span>
                    <div id="audit_platform_tabs" style="display:inline-flex;gap:4px;flex-wrap:wrap;">
                        ${renderAuditPlatformTabs()}
                    </div>
                    <button type="button" onclick="window.reloadAuditLogTable()" title="${navEscape(accountText('刷新', 'Refresh'))}" style="padding:4px 8px;border-radius:6px;border:1px solid var(--nav-border,#ccc);background:var(--nav-surface,#fff);color:inherit;cursor:pointer;font-size:12px;">🔄</button>
                </div>
            </div>
            <div class="nav-account-table-wrap">
                <table class="nav-account-table">
                    <thead>
                        <tr>
                            <th style="min-width:130px;">${navEscape(accountText('时间', 'Time'))}</th>
                            <th>${navEscape(accountText('操作人', 'Actor'))}</th>
                            <th>${navEscape(accountText('操作', 'Action'))}</th>
                            <th>${navEscape(accountText('客户端', 'Platform'))}</th>
                            <th style="min-width:160px;">${navEscape(accountText('设备与版本', 'Device & Version'))}</th>
                            <th>IP</th>
                            <th>${navEscape(accountText('对象/详情', 'Target / Detail'))}</th>
                        </tr>
                    </thead>
                    <tbody id="audit_log_tbody">
                        <tr><td colspan="7" style="text-align:center;padding:20px;color:#888;">${navEscape(accountText('正在加载审计日志…', 'Loading audit log…'))}</td></tr>
                    </tbody>
                </table>
            </div>
            <div id="audit_log_pagination"></div>
        `;
}

function renderMyAccountCard() {
    const user = localStorage.getItem('tools_user') || '';
    return `
        <div class="nav-settings-help">${navEscape(accountText(`当前账号：${user}。每个账号拥有独立的数据空间，对话、文件、模型与工具数据互不可见。`, `Signed in as ${user}. Every account has its own isolated space for chats, files, models and tool data.`))}</div>
        <div class="nav-account-create" style="flex-wrap:wrap">
            <input id="me_pwd_current" type="password" autocomplete="current-password" placeholder="${navEscape(accountText('当前密码', 'Current password'))}">
            <input id="me_pwd_new" type="password" autocomplete="new-password" placeholder="${navEscape(accountText('新密码（至少 8 位）', 'New password (8+ characters)'))}">
            <button onclick="changeMyPassword()">${navEscape(accountText('修改我的密码', 'Change my password'))}</button>
        </div>`;
}

window.changeMyPassword = async function () {
    const currentPassword = document.getElementById('me_pwd_current')?.value || '';
    const newPassword = document.getElementById('me_pwd_new')?.value || '';
    if (!currentPassword || !newPassword) return showPlatformNotice({ title: navT('nav.dialog.notice'), message: accountText('请填写当前密码和新密码。', 'Enter your current and new password.'), tone: 'info' });
    try {
        await API.put('/api/auth/me/password', { currentPassword, newPassword });
        document.getElementById('me_pwd_current').value = '';
        document.getElementById('me_pwd_new').value = '';
        await showPlatformNotice({ title: navT('nav.acc.resetDone'), message: accountText('密码已修改，其他设备上的登录已下线。', 'Password changed. Other signed-in devices were signed out.'), tone: 'success' });
    } catch (e) {
        await showPlatformNotice({ title: navT('nav.dialog.error'), message: e.message, tone: 'error' });
    }
};

function renderAccountStatsHtml(stats, fallbackTotal = 0) {
    const s = stats && typeof stats === 'object' ? stats : {};
    const total = Number.isFinite(Number(s.totalUsers)) ? Number(s.totalUsers) : Number(fallbackTotal || 0);
    const todayActive = Number(s.todayActiveUsers || 0);
    const todayLogins = Number(s.todayLogins || 0);
    const weekActive = Number(s.weekActiveUsers || 0);
    const superAdmins = Number.isFinite(Number(s.superAdmins)) ? Number(s.superAdmins) : null;
    const totalLogins = Number.isFinite(Number(s.totalLogins)) ? Number(s.totalLogins) : null;
    const activeSessions = Number.isFinite(Number(s.activeSessions)) ? Number(s.activeSessions) : null;
    const tipParts = [];
    if (superAdmins !== null) tipParts.push(accountText(`超级管理员 ${superAdmins} 人`, `${superAdmins} super admins`));
    if (activeSessions !== null) tipParts.push(accountText(`当前有效会话 ${activeSessions} 人`, `${activeSessions} active sessions`));
    if (totalLogins !== null) tipParts.push(accountText(`累计记录登录 ${totalLogins} 次`, `${totalLogins} logged sign-ins`));
    const tipAttr = tipParts.length ? ` title="${navEscape(tipParts.join(' · '))}"` : '';
    const dot = '<span class="nav-account-stats-dot" aria-hidden="true">·</span>';
    const items = [
        `<span class="nav-account-stats-item">${navEscape(accountText('注册总数', 'Registered'))} <strong>${total}</strong></span>`,
        `<span class="nav-account-stats-item">${navEscape(accountText('今日活跃', 'Active today'))} <strong>${todayActive}</strong></span>`,
        `<span class="nav-account-stats-item">${navEscape(accountText('今日登录', 'Logins today'))} <strong>${todayLogins}</strong>${navEscape(accountText(' 次', ''))}</span>`,
        `<span class="nav-account-stats-item">${navEscape(accountText('7日活跃', '7d active'))} <strong>${weekActive}</strong></span>`,
    ];
    return `<span class="nav-account-stats-inner"${tipAttr}>${items.join(dot)}</span>`;
}

function renderAccountPaginationHtml({ page = 1, pageSize = 20, total = 0, totalAll = total } = {}) {
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const summaryText = total !== totalAll
        ? accountText(`筛选 ${total} / 共 ${totalAll} 条 · 第 ${safePage} / ${totalPages} 页`, `${total} of ${totalAll} · Page ${safePage} / ${totalPages}`)
        : accountText(`共 ${total} 条 · 第 ${safePage} / ${totalPages} 页`, `${total} accounts · Page ${safePage} / ${totalPages}`);
    const sizeOptions = [10, 20, 50, 100].map(size => (
        `<option value="${size}"${pageSize === size ? ' selected' : ''}>${navEscape(accountText(`每页 ${size} 条`, `${size} / page`))}</option>`
    )).join('');
    const jumpHtml = totalPages > 2
        ? `<input type="number" class="nav-account-page-input" data-acc-page-jump min="1" max="${totalPages}" value="${safePage}" aria-label="${navEscape(accountText('页码', 'Page'))}"><button type="button" class="nav-account-page-btn" data-acc-page-go>${navEscape(accountText('跳转', 'Go'))}</button>`
        : '';
    return `
        <div class="nav-account-pagination">
            <span class="nav-account-pagination-info">${navEscape(summaryText)}</span>
            <div class="nav-account-pagination-ctrl">
                <select class="nav-account-page-select" data-acc-page-size aria-label="${navEscape(accountText('每页条数', 'Rows per page'))}">${sizeOptions}</select>
                <button type="button" class="nav-account-page-btn" data-acc-page="${safePage - 1}"${safePage <= 1 ? ' disabled' : ''}>${navEscape(accountText('上一页', 'Prev'))}</button>
                <span class="nav-account-page-current">${safePage} / ${totalPages}</span>
                <button type="button" class="nav-account-page-btn" data-acc-page="${safePage + 1}"${safePage >= totalPages ? ' disabled' : ''}>${navEscape(accountText('下一页', 'Next'))}</button>
                ${jumpHtml}
            </div>
        </div>
    `;
}

function bindAccountPagination(container, state, onChange) {
    if (!container) return;
    const applyJump = () => {
        const input = container.querySelector('[data-acc-page-jump]');
        if (!input) return;
        const target = parseInt(input.value, 10);
        if (Number.isFinite(target) && target >= 1) {
            state.page = target;
            onChange();
        }
    };
    container.addEventListener('click', event => {
        const pageBtn = event.target.closest('[data-acc-page]');
        if (pageBtn && !pageBtn.disabled) {
            const target = parseInt(pageBtn.dataset.accPage, 10);
            if (Number.isFinite(target) && target >= 1) {
                state.page = target;
                onChange();
            }
            return;
        }
        if (event.target.closest('[data-acc-page-go]')) applyJump();
    });
    container.addEventListener('change', event => {
        const sizeSelect = event.target.closest('[data-acc-page-size]');
        if (!sizeSelect) return;
        state.pageSize = Math.max(1, parseInt(sizeSelect.value, 10) || 20);
        state.page = 1;
        onChange();
    });
    container.addEventListener('keydown', event => {
        if (event.key === 'Enter' && event.target.matches('[data-acc-page-jump]')) {
            event.preventDefault();
            applyJump();
        }
    });
}

async function renderAccountSettings(content) {
    if (!isNavSuperAdmin()) {
        content.innerHTML = renderMyAccountCard();
        return;
    }
    content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.acc.empty'))}</div>`;
    try {
        const [users, teamTools, userStats] = await Promise.all([
            API.get('/api/auth/users'),
            API.get('/api/custom-tools/team-tools').catch(() => ({ items: [] })),
            API.get('/api/auth/users/stats').catch(() => null)
        ]);
        const teamToolRows = (teamTools.items || []).map(tool => `<tr><td>${navEscape(tool.teamName || tool.tenantId)}</td><td>${navEscape(tool.icon || '🧩')} ${navEscape(tool.name || tool.slug)}</td><td>${navEscape(tool.updatedAt ? new Date(tool.updatedAt).toLocaleString() : '')}</td><td class="nav-account-actions"><a href="${navEscape(tool.href)}" target="_blank" rel="noopener">${navEscape(accountText('打开', 'Open'))}</a></td></tr>`).join('');
        const currentTenant = localStorage.getItem('tools_tenant_id') || 'default';
        const allUsers = Array.isArray(users) ? users : [];
        navState.accountUsers = allUsers;
        const listState = { query: '', role: 'all', page: 1, pageSize: 20 };
        const buildAccountRows = () => {
            const q = listState.query.trim().toLowerCase();
            const filtered = allUsers.filter(raw => {
                const isSuper = typeof raw.isSuper === 'boolean' ? raw.isSuper : raw.role === 'admin';
                if (listState.role === 'super' && !isSuper) return false;
                if (listState.role === 'user' && isSuper) return false;
                if (!q) return true;
                return String(raw.username || '').toLowerCase().includes(q)
                    || String(raw.displayName || '').toLowerCase().includes(q)
                    || String(raw.teamName || '').toLowerCase().includes(q)
                    || (Array.isArray(raw.teamMembers) && raw.teamMembers.some(m => String(m || '').toLowerCase().includes(q)));
            });
            const totalPages = Math.max(1, Math.ceil(filtered.length / listState.pageSize));
            if (listState.page > totalPages) listState.page = totalPages;
            if (listState.page < 1) listState.page = 1;
            const start = (listState.page - 1) * listState.pageSize;
            const pageItems = filtered.slice(start, start + listState.pageSize);
            const html = pageItems.map(raw => {
                // 旧后端（尚未重启）的账号列表没有 isSuper / tenantId：管理员按超级管理员显示，不出现「进入团队」
                const u = { ...raw, isSuper: typeof raw.isSuper === 'boolean' ? raw.isSuper : raw.role === 'admin' };
                const roleBadge = u.isSuper
                    ? `<span class="nav-account-role admin">${navEscape(accountText('超级管理员', 'Super admin'))}</span>`
                    : `<span class="nav-account-role readonly">${navEscape(accountText('团队管理员', 'Team admin'))}</span>`;
                const name = encodeURIComponent(u.username);
                const enter = !u.isSuper && u.tenantId && u.tenantId !== currentTenant
                    ? `<button onclick="switchNavTeam('${navEscape(u.tenantId)}')">${navEscape(accountText('进入团队', 'Enter team'))}</button>` : '';
                const bind = !u.isSuper && u.ownTenantId
                    ? `<button onclick="bindUserTeam(decodeURIComponent('${name}'))">${navEscape(u.bound ? accountText('更换 / 解绑团队', 'Change / unbind team') : accountText('绑定团队', 'Bind team'))}</button>` : '';
                const members = (u.teamMembers || []).filter(m => m !== u.username);
                const teammatesHtml = renderAccountTeammatesSummary(u.username, members);
                const teamCell = `${navEscape(u.teamName || u.username)}${u.bound ? ` <span class="nav-account-role readonly">${navEscape(accountText('已绑定', 'Bound'))}</span>` : ''}${teammatesHtml}`;
                return `
                    <tr>
                        <td>${navEscape(u.username)}</td>
                        <td>${teamCell}</td>
                        <td>${roleBadge}</td>
                        <td class="nav-account-actions">
                            ${enter}
                            ${bind}
                            <button onclick="resetPwd(decodeURIComponent('${name}'))">${navEscape(navT('nav.acc.btnReset'))}</button>
                            ${u.isSuper ? '' : `<button onclick="deleteUser(decodeURIComponent('${name}'))">${navEscape(navT('nav.acc.btnDel'))}</button>`}
                        </td>
                    </tr>`;
            }).join('') || `<tr><td colspan="4">${navEscape(navT('nav.acc.noData'))}</td></tr>`;
            const paginationHtml = renderAccountPaginationHtml({
                page: listState.page,
                pageSize: listState.pageSize,
                total: filtered.length,
                totalAll: allUsers.length
            });
            return { html, paginationHtml };
        };
        const initial = buildAccountRows();
        const statsHtml = renderAccountStatsHtml(userStats, allUsers.length);

        content.innerHTML = `
            ${renderMyAccountCard()}
            <div class="nav-settings-help">${navEscape(accountText('新建账号会同时创建它独立的团队空间（数据、对话目录、模型、技能、终端都与其他账号隔离），新账号在自己的空间里拥有全部管理权限。删除账号默认保留团队数据，可选择一并彻底删除。', 'Creating an account also creates its isolated team space (data, chat folders, models, skills and terminal are separate from other accounts); the new account has full admin rights inside its own space. Deleting an account keeps its data unless you choose to purge it.'))}</div>
            <div class="nav-account-create" style="flex-wrap:wrap">
                <input id="nu_name" autocomplete="off" placeholder="${navEscape(accountText('账号（字母、数字、- _）', 'Username (letters, digits, - _)'))}">
                <input id="nu_display" autocomplete="off" placeholder="${navEscape(accountText('团队名称（可选）', 'Team name (optional)'))}">
                <input id="nu_pwd" autocomplete="new-password" placeholder="${navEscape(accountText('初始密码（至少 8 位）', 'Initial password (8+ characters)'))}" type="password">
                <button onclick="addUser()">${navEscape(navT('nav.acc.btnAdd'))}</button>
            </div>
            <div class="nav-account-list-bar">
                <div class="nav-account-list-filters">
                    <input id="mainAccountSearch" autocomplete="off" placeholder="${navEscape(accountText('搜索账号或团队…', 'Search account or team…'))}">
                    <select id="mainAccountRoleFilter" aria-label="${navEscape(accountText('按角色筛选', 'Filter by role'))}">
                        <option value="all">${navEscape(accountText('全部角色', 'All roles'))}</option>
                        <option value="super">${navEscape(accountText('超级管理员', 'Super admin'))}</option>
                        <option value="user">${navEscape(accountText('团队管理员', 'Team admin'))}</option>
                    </select>
                </div>
                <div id="mainAccountStats" class="nav-account-stats">${statsHtml}</div>
            </div>
            <div class="nav-account-table-wrap">
                <table class="nav-account-table">
                    <thead>
                        <tr><th>${navEscape(navT('nav.acc.thUser'))}</th><th>${navEscape(accountText('团队', 'Team'))}</th><th>${navEscape(navT('nav.acc.thRole'))}</th><th>${navEscape(navT('nav.acc.thAction'))}</th></tr>
                    </thead>
                    <tbody id="mainAccountRows">${initial.html}</tbody>
                </table>
            </div>
            <div id="mainAccountPagination">${initial.paginationHtml}</div>
            <div class="nav-settings-help" style="margin-top:18px">${navEscape(accountText('各团队自己上传的 HTML 工具（不含平台内置工具）。在沙箱中打开，工具里的脚本拿不到你的登录状态，所以依赖平台接口的功能可能无法使用。', 'HTML tools uploaded by each team (built-in tools excluded). They open in a sandbox without your sign-in, so features that call platform APIs may not work.'))}</div>
            <div class="nav-account-table-wrap">
                <table class="nav-account-table">
                    <thead><tr><th>${navEscape(accountText('团队', 'Team'))}</th><th>${navEscape(accountText('工具', 'Tool'))}</th><th>${navEscape(accountText('更新时间', 'Updated'))}</th><th>${navEscape(navT('nav.acc.thAction'))}</th></tr></thead>
                    <tbody>${teamToolRows || `<tr><td colspan="4">${navEscape(accountText('还没有团队上传工具', 'No team uploads yet'))}</td></tr>`}</tbody>
                </table>
            </div>
            ${renderAuditLogSection()}
        `;
        const rowsHost = content.querySelector('#mainAccountRows');
        const paginationHost = content.querySelector('#mainAccountPagination');
        const refreshMainList = () => {
            const next = buildAccountRows();
            if (rowsHost) rowsHost.innerHTML = next.html;
            if (paginationHost) paginationHost.innerHTML = next.paginationHtml;
        };
        content.querySelector('#mainAccountSearch')?.addEventListener('input', event => {
            listState.query = event.target.value || '';
            listState.page = 1;
            refreshMainList();
        });
        content.querySelector('#mainAccountRoleFilter')?.addEventListener('change', event => {
            listState.role = event.target.value || 'all';
            listState.page = 1;
            refreshMainList();
        });
        bindAccountPagination(paginationHost, listState, refreshMainList);
        window.reloadAuditLogTable();
    } catch (e) {
        content.innerHTML = `<div class="nav-settings-empty">${navEscape(navT('nav.acc.fail'))}${navEscape(e.message)}</div>`;
    }
}

// 旧入口：统一打开设置里的账号页
window.openUserModal = async function () {
    if (localStorage.getItem('tools_role') !== 'admin') return;
    navState.settingsTab = 'accounts';
    return openNavSettingsModal();
};

window.addUser = async function () {
    const username = document.getElementById('nu_name').value.trim();
    const password = document.getElementById('nu_pwd').value;
    const displayName = document.getElementById('nu_display')?.value.trim() || '';
    if (!username || !password) return showPlatformNotice({ title: navT('nav.dialog.notice'), message: navT('nav.acc.required'), tone: 'info' });
    try {
        await API.post('/api/auth/users', { username, password, displayName });
        await showPlatformNotice({
            title: navT('nav.acc.added'),
            message: navT('nav.acc.addedDesc').replace('{user}', username),
            tone: 'success'
        });
        renderNavSettingsContent();
    } catch (e) {
        await showPlatformNotice({ title: navT('nav.dialog.error'), message: e.message, tone: 'error' });
    }
};

window.deleteUser = async function (u) {
    const confirmed = await showPlatformConfirm({
        title: navT('nav.acc.deleteTitle'),
        message: navT('nav.acc.deleteDesc').replace('{user}', u),
        hint: accountText('该账号的团队数据会归档保留，下一步可选择是否彻底删除。', 'The account’s team data is archived; next you can choose to purge it.'),
        tone: 'danger',
        confirmText: navT('nav.acc.btnDel')
    });
    if (!confirmed) return;
    const purge = await showPlatformConfirm({
        title: accountText('同时彻底删除团队数据？', 'Also purge the team data?'),
        message: accountText(`选择「彻底删除」会永久删除账号“${u}”的全部对话、文件、模型与工具数据，无法恢复；选择「保留」则只删除账号、数据归档保留。`, `Purging permanently deletes all chats, files, models and tool data of “${u}” and cannot be undone. Keep archives the data and only removes the account.`),
        tone: 'danger',
        confirmText: accountText('彻底删除', 'Purge'),
        cancelText: accountText('保留数据', 'Keep data')
    });
    try {
        await API.delete('/api/auth/users/' + encodeURIComponent(u) + (purge ? '?purge=1' : ''));
        renderNavSettingsContent();
    } catch (e) {
        await showPlatformNotice({ title: navT('nav.dialog.error'), message: e.message, tone: 'error' });
    }
};

function renderAccountTeammatesSummary(username, members) {
    if (!Array.isArray(members) || !members.length) return '';
    const fullList = members.join('、');
    if (members.length <= 2) {
        return `<br><small class="nav-account-teammates" title="${navEscape(fullList)}">${navEscape(accountText('同队：', 'Shared with: '))}${navEscape(fullList)}</small>`;
    }
    const preview = members.slice(0, 2).join('、');
    const encodedUser = encodeURIComponent(username);
    return `<br><small class="nav-account-teammates" title="${navEscape(fullList)}">${navEscape(accountText('同队：', 'Shared with: '))}${navEscape(preview)} <button type="button" class="nav-account-teammates-more" onclick="showTeamMembersNotice(decodeURIComponent('${encodedUser}'))">${navEscape(accountText(`等 ${members.length} 名同队成员`, `+${members.length - 2} (${members.length})` ))}</button></small>`;
}

window.showTeamMembersNotice = async function (u) {
    const users = Array.isArray(navState.accountUsers) ? navState.accountUsers : [];
    const me = users.find(x => x.username === u);
    if (!me) return;
    const allMembers = (me.teamMembers || []).length ? me.teamMembers : [u];
    await showPlatformNotice({
        title: accountText(`团队「${me.teamName || u}」成员（共 ${allMembers.length} 人）`, `Team "${me.teamName || u}" members (${allMembers.length})`),
        message: allMembers.join('、'),
        tone: 'info'
    });
};

// 账号绑定团队：绑到另一个账号的团队后，共用那个团队的抓取脚本、数据导入、报表看板、月报等工具页面数据；
// 若账号原团队仅有本人 1 名成员，绑定或换绑后原团队数据将丢失并自动清理；该账号会被要求重新登录
window.bindUserTeam = async function (u) {
    const users = Array.isArray(navState.accountUsers) ? navState.accountUsers : [];
    const me = users.find(x => x.username === u);
    if (!me) return;
    const teams = [];
    const seenTeams = new Set();
    for (const x of users) {
        if (x.isSuper) continue;
        const candidates = [
            x.tenantId && x.tenantId !== 'default' && x.tenantId !== me.ownTenantId
                ? { id: x.tenantId, name: x.teamName || x.displayName || x.username, members: (x.teamMembers || []) }
                : null,
            x.ownTenantId && x.ownTenantId !== me.ownTenantId && x.ownTenantActive !== false
                ? { id: x.ownTenantId, name: x.displayName || x.username, members: users.filter(y => y.tenantId === x.ownTenantId).map(y => y.username) }
                : null
        ].filter(Boolean);
        for (const item of candidates) {
            if (seenTeams.has(item.id)) continue;
            seenTeams.add(item.id);
            const sample = item.members.slice(0, 2).join('、');
            const memberHint = item.members.length > 2
                ? accountText(`${sample} 等 ${item.members.length} 人`, `${sample} +${item.members.length - 2}`)
                : (sample || item.id);
            teams.push({ value: item.id, label: `${item.name}（${memberHint}）` });
        }
    }
    const currentTeamMembers = users.filter(x => x.tenantId === me.tenantId);
    const isSoloCurrentTeam = currentTeamMembers.length <= 1 && Boolean(me.tenantId) && me.tenantId !== 'default';
    const options = [{ value: '', label: accountText('不绑定：使用自己的团队', 'None: use own team') }, ...teams];
    const baseMsg = accountText(
        '绑定后该账号进入所选团队，和团队成员共用抓取脚本、数据导入、报表看板、月报等所有工具页面数据和模型配置；AI 对话仍各自私有。该账号会被要求重新登录。',
        'The account joins the selected team and shares all tool data (scraping scripts, data imports, reports, monthly reports) and models with it; AI chats stay private. The account must sign in again.'
    );
    const soloHint = isSoloCurrentTeam
        ? accountText(
            `\n注意：账号“${u}”当前所在的团队「${me.teamName || me.tenantId}」仅有其本人 1 人，绑定或换绑后该原团队无人使用，原团队数据会丢失并被自动清理。`,
            `\nWarning: "${u}" is the only member in "${me.teamName || me.tenantId}". Rebinding leaves that team empty so its data will be lost and cleaned up.`
        )
        : '';
    const values = await showPlatformFormDialog({
        title: accountText(`账号“${u}”绑定团队`, `Bind “${u}” to a team`),
        message: `${baseMsg}${soloHint}`,
        fields: [{ name: 'tenantId', label: accountText('团队', 'Team'), options, value: me.bound ? me.tenantId : '' }],
        icon: '⇄',
        confirmText: accountText('确定', 'Confirm')
    });
    if (!values) return;
    const requestedTenantId = values.tenantId || '';
    const nextEffectiveTenant = requestedTenantId || me.ownTenantId;
    if (nextEffectiveTenant === me.tenantId) return;
    if (isSoloCurrentTeam) {
        const currentTeamName = me.teamName || me.tenantId;
        const confirmed = await showPlatformConfirm({
            title: accountText('原团队数据将丢失并清理', 'Original team data will be lost'),
            message: accountText(
                `账号“${u}”当前所在的团队「${currentTeamName}」只有其本人 1 位成员。绑定 / 换绑后将清理该无人使用的团队，自己原来的团队数据会永久丢失！\n\n确定继续吗？`,
                `Account "${u}" is the sole member of team "${currentTeamName}". Rebinding will permanently delete that unused team and all of its original team data will be lost!\n\nContinue?`
            ),
            tone: 'danger',
            confirmText: accountText('确认并清理原团队', 'Confirm & clean up')
        });
        if (!confirmed) return;
    }
    try {
        await API.put('/api/auth/users/' + encodeURIComponent(u) + '/team', { tenantId: requestedTenantId });
        renderNavSettingsContent();
    } catch (e) {
        await showPlatformNotice({ title: navT('nav.dialog.error'), message: e.message, tone: 'error' });
    }
};

window.resetPwd = async function (u) {
    const values = await showPlatformFormDialog({
        title: navT('nav.acc.resetTitle'),
        message: navT('nav.acc.resetDesc').replace('{user}', u),
        fields: [{
            name: 'password',
            label: navT('nav.acc.newPassword'),
            placeholder: navT('nav.acc.plhPwd'),
            type: 'password',
            autocomplete: 'new-password',
            required: true,
            maxLength: 200
        }],
        icon: '●',
        confirmText: navT('nav.acc.btnReset')
    });
    if (!values?.password) return;
    try {
        await API.put('/api/auth/users/' + encodeURIComponent(u) + '/password', { password: values.password });
        await showPlatformNotice({
            title: navT('nav.acc.resetDone'),
            message: navT('nav.acc.resetDoneDesc').replace('{user}', u),
            tone: 'success'
        });
    } catch (e) {
        await showPlatformNotice({ title: navT('nav.dialog.error'), message: e.message, tone: 'error' });
    }
};

async function renderDesktopAgentSettings(content) {
    if (!window.ToolsDesktopAgentSettings) {
        try {
            // 带内容版本号加载：无版本号的地址会被浏览器/CDN 缓存数小时，更新后仍显示旧卡片
            window.desktopAgentSettingsScript ||= loadNavLazyScript('./tp-static/frontend/js/shared/desktop-agent-settings.js','Desktop agent settings failed to load').catch(error=>{window.desktopAgentSettingsScript=null;throw error;});
            await window.desktopAgentSettingsScript;
        } catch(error) { if(content.isConnected)content.textContent=error.message;return; }
    }
    if(navState.settingsTab==='desktopAgents')return window.ToolsDesktopAgentSettings.render(content);
}

window.__navSettingsPackLoaded = true;
