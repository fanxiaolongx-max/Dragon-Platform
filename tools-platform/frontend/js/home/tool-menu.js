// 统一工具/技能右键菜单与操作菜单（卡片右下角「···」按钮、卡片右键、内嵌工具栏「···」按钮）
// 支持自定义工具（下载、收藏、设为内置、重命名、删除、新窗口、复制链接）、技能（完善、历史回退、下载、重命名、删除/隐藏、在对话中使用）、内置工具与插件。
(function () {
    'use strict';

    const TEXT = {
        'zh-CN': {
            submitUpdate: '提交更新审核', submitSavedSkill: '提交已保存版本', updateReason: '说明本次改动，提交后由超级管理员在需求广场审核。请确认提交内容适合共享。', updateSent: '更新已提交到需求广场', personalRename: '设置我的显示名称', localUpdate: '更新我的副本', editSource: '前往维护页面', fileTooLarge: '更新文件不能超过 8 MB', hidden: '已从我的列表移除',
            kindSkill: '技能', kindTool: '工具', kindPlugin: '插件与脚本',
            mustUseBeforeSubmit: '您已更新了此{kind}，但尚未在本地实际使用或体验。请先打开并好好使用一下，确认好用后再提交审核。',
            confirmSubmitPrompt: '提交更新审核前，请确认您已在本地充分使用、测试过此{kind}，确认好用且适合全员共享。确认现在提交吗？',
            confirmSubmitBtn: '确认提交',
            moreOptions: '更多操作',
            shareAll: '全员开放', unshareAll: '关闭开放', accessSaved: '开放设置已保存',
            allowPublic: '允许免登录', disallowPublic: '关闭免登录',
            publicAccessEnabled: '已开启免登录访问',
            publicAccessEnabledNeedShare: '已开启免登录访问（同时开启「全员开放」后，未登录访客即可直接打开）',
            publicAccessDisabled: '已关闭免登录，需登录后访问',
            personalHide: '从我的列表移除', personalHideHint: '你可以在应用市场恢复此条目。',
            useSkill: '在对话中使用',
            improveSkill: '完善技能', improveCopy: '完善我的副本',
            skillHistory: '版本历史与回退',
            downloadSkill: '下载技能包',
            downloadTool: '下载工具',
            downloadApp: '下载应用',
            rename: '重命名',
            deleteTool: '删除工具',
            deleteSkill: '删除技能',
            disableSkill: '停用技能', resetSkill: '恢复内置版本',
            promote: '转为内置',
            demote: '取消内置',
            updateTool: '更新工具',
            addFavorite: '收藏工具',
            removeFavorite: '取消收藏',
            openApp: '在当前页打开',
            openNewTab: '在新标签页打开',
            copyLink: '复制链接',
            copySkillAt: '复制 @ 技能指令',
            reload: '刷新工具',
            openPlugin: '前往查看',
            favAdded: '已收藏「{name}」',
            favRemoved: '已取消收藏「{name}」',
            copied: '已复制链接到剪贴板',
            copiedSkillAt: '已复制 @{id} 到剪贴板'
        },
        'en-US': {
            submitUpdate: 'Submit update for review', submitSavedSkill: 'Submit saved version', updateReason: 'Describe the changes. A super admin will review the submission in the requests board. Make sure the content can be shared.', updateSent: 'Update submitted to the requests board', personalRename: 'Set my display name', localUpdate: 'Update my copy', editSource: 'Open maintenance page', fileTooLarge: 'Update files must be 8 MB or smaller', hidden: 'Removed from my list',
            kindSkill: 'Skill', kindTool: 'Tool', kindPlugin: 'Plugin/Script',
            mustUseBeforeSubmit: 'You have updated this {kind}, but have not used or tested it locally yet. Please try it out first and make sure it works well before submitting for review.',
            confirmSubmitPrompt: 'Before submitting for review, please make sure you have thoroughly tested and used this {kind} locally, and confirmed it is ready and suitable for sharing. Submit now?',
            confirmSubmitBtn: 'Confirm Submit',
            moreOptions: 'More options',
            shareAll: 'Share with everyone', unshareAll: 'Stop sharing', accessSaved: 'Access settings saved',
            allowPublic: 'Allow public access', disallowPublic: 'Require sign-in',
            publicAccessEnabled: 'Sign-in-free public access enabled',
            publicAccessEnabledNeedShare: 'Public access enabled (also turn on “Share with everyone” for signed-out visitors)',
            publicAccessDisabled: 'Public access disabled; sign-in required',
            personalHide: 'Remove from my list', personalHideHint: 'You can restore this item from the tool market.',
            useSkill: 'Use in chat',
            improveSkill: 'Improve Skill', improveCopy: 'Improve my copy',
            skillHistory: 'Version history',
            downloadSkill: 'Download Skill',
            downloadTool: 'Download tool',
            downloadApp: 'Download app',
            rename: 'Rename',
            deleteTool: 'Delete tool',
            deleteSkill: 'Delete Skill',
            disableSkill: 'Turn off Skill', resetSkill: 'Restore built-in version',
            promote: 'Make built-in',
            demote: 'Remove from built-ins',
            updateTool: 'Update tool',
            addFavorite: 'Add to favorites',
            removeFavorite: 'Remove from favorites',
            openApp: 'Open',
            openNewTab: 'Open in new tab',
            copyLink: 'Copy link',
            copySkillAt: 'Copy @ Skill command',
            reload: 'Reload tool',
            openPlugin: 'Open',
            favAdded: '“{name}” added to favorites',
            favRemoved: '“{name}” removed from favorites',
            copied: 'Link copied to clipboard',
            copiedSkillAt: 'Copied @{id} to clipboard'
        }
    };

    const SVG_ICONS = {
        more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
        chat: '<path d="M5 5.5A1.5 1.5 0 0 1 6.5 4h11A1.5 1.5 0 0 1 19 5.5v8a1.5 1.5 0 0 1-1.5 1.5H11l-4 3.5V15h-.5A1.5 1.5 0 0 1 5 13.5v-8Z"/>',
        sparkles: '<path d="M12 4.5 13.6 9l4.4 1.5-4.4 1.5L12 16.5 10.4 12 6 10.5 10.4 9 12 4.5ZM18.5 15l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z"/>',
        history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
        upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
        download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14"/>',
        edit: '<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 18.5l-4 1 1-4 12.5-12Z"/>',
        block: '<circle cx="12" cy="12" r="8.5"/><path d="m6.2 6.2 11.6 11.6"/>',
        trash: '<path d="M4 6h16M10 11v6M14 11v6M5 6l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
        star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
        starFilled: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" fill="currentColor"/>',
        copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
        cube: '<path d="m12 2 8 4.5v11l-8 4.5-8-4.5v-11L12 2Zm0 9v11M4 6.5l8 4.5 8-4.5"/>',
        refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4"/>',
        arrowUpRight: '<path d="M7.5 16.5 16.5 7.5M9 7.5h7.5V15"/>',
        globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/>',
        lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
        external: '<path d="M14 4.5h5.5V10M19.5 4.5 11 13M17 14v4.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1H10"/>'
    };

    let activeMenu = null;
    let activeAnchor = null;
    let activeOnClose = null;

    const lang = () => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? 'en-US' : 'zh-CN');
    function t(key, params = {}) {
        const template = TEXT[lang()][key] ?? TEXT['zh-CN'][key] ?? key;
        return Object.keys(params).reduce((text, name) => text.replaceAll(`{${name}}`, params[name]), template);
    }
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const isAdmin = () => { try { return localStorage.getItem('tools_role') === 'admin'; } catch { return false; } };
    const isSuperAdmin = () => window.isNavSuperAdmin?.() === true;
    const canPersonalize = () => !isSuperAdmin() && (localStorage.getItem('tools_tenant_id') || 'default') !== 'default';
    const canManage = () => isAdmin() && (isSuperAdmin() || canPersonalize());
    const isReadonly = () => document.body.classList.contains('builtin-promotion-readonly');

    function ico(name) {
        return `<span class="v2-ico" data-icon="${name}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG_ICONS[name] || ''}</svg></span>`;
    }

    function toast(message, type = 'success') {
        if (typeof window.showToast === 'function') window.showToast(message, type);
    }

    async function copyText(text) {
        if (navigator.clipboard?.writeText) {
            try {
                await navigator.clipboard.writeText(text);
                return;
            } catch { /* Fall back to textarea selection on non-secure origins. */ }
        }
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
        document.body.appendChild(ta);
        ta.select?.();
        try { document.execCommand?.('copy'); } finally { ta.remove(); }
    }

    function close() {
        if (!activeMenu) return;
        activeMenu.remove();
        activeMenu = null;
        if (activeAnchor) {
            activeAnchor.setAttribute('aria-expanded', 'false');
            activeAnchor.classList.remove('is-active');
            activeAnchor = null;
        }
        const onClose = activeOnClose;
        activeOnClose = null;
        if (typeof onClose === 'function') {
            try { onClose(); } catch { /* noop */ }
        }
    }

    // 统一解析工具目标信息
    function resolveTarget(options) {
        const { item, card, href, title } = options;

        // 1. 如果传了 skill-hub 里的 item
        if (item) {
            if (item.kind === 'skill') {
                const skillId = item.id || String(item.key || '').replace(/^skill:/, '');
                const skill = (window.HomeSkills?.items?.() || []).find(s => s.id === skillId) || item;
                return {
                    kind: 'skill',
                    id: skillId,
                    name: skill.name || item.title || skillId,
                    skill,
                    href: item.href || `/?skill=${encodeURIComponent(skillId)}`,
                    card
                };
            }
            if (item.kind === 'plugin') {
                return {
                    kind: 'plugin',
                    id: item.key,
                    capabilityId: item.capabilityId,
                    promoteId: item.promoteId || item.capabilityId,
                    builtInLocked: item.builtInLocked === true,
                    builtIn: item.builtIn === true,
                    badge: item.capabilityBadge,
                    capabilityKind: item.capabilityKind,
                    sharedAccess: item.sharedAccess,
                    name: item.title,
                    href: item.href,
                    card
                };
            }
            // item.kind === 'tool'
            const toolId = String(item.id || item.key || '').replace(/^tool:/, '');
            const itemHref = item.href || '';
            const slug = toolId.startsWith('custom:')
                ? toolId.slice(7)
                : (toolId.match(/^(?:\/)?(?:tools|custom-tools)\/([^/?#]+)/)?.[1]
                   || itemHref.match(/^(?:\/)?(?:tools|custom-tools)\/([^/?#]+)/)?.[1]
                   || null);
            const customTool = (slug ? (window.__homeCustomTools || []).find(t => t.slug === slug) : null)
                || (window.__homeCustomTools || []).find(t => (itemHref && t.href === itemHref))
                || null;
            const resolvedSlug = slug || customTool?.slug || null;
            const pageMeta = pageTargetMeta(itemHref || toolId, resolvedSlug, customTool);
            return {
                kind: 'tool',
                id: toolId,
                slug: resolvedSlug,
                ...pageMeta,
                isCustom: Boolean(resolvedSlug || customTool),
                name: item.title || customTool?.name || toolId,
                href: itemHref || (resolvedSlug ? `/tools/${resolvedSlug}` : ''),
                customTool,
                card
            };
        }

        // 2. 如果传了 DOM 卡片
        if (card) {
            if (card.dataset.skillCard === '1' || card.dataset.skillId) {
                const skillId = card.dataset.skillId;
                const skill = (window.HomeSkills?.items?.() || []).find(s => s.id === skillId) || { id: skillId, name: card.querySelector('.card-title')?.textContent?.trim() };
                return {
                    kind: 'skill',
                    id: skillId,
                    name: skill.name || skillId,
                    skill,
                    href: `/?skill=${encodeURIComponent(skillId)}`,
                    card
                };
            }
            const isCustomCard = card.dataset.customToolCard === '1' || card.classList.contains('custom-tool');
            const cardHref = card.getAttribute('href') || '';
            const slug = card.dataset.toolSlug
                || cardHref.match(/^(?:\/)?(?:tools|custom-tools)\/([^/?#]+)/)?.[1]
                || null;
            const customTool = (slug ? (window.__homeCustomTools || []).find(t => t.slug === slug) : null)
                || (window.__homeCustomTools || []).find(t => (cardHref && t.href === cardHref))
                || null;
            const resolvedSlug = slug || customTool?.slug || null;
            const toolId = card.dataset.originId || (resolvedSlug ? `custom:${resolvedSlug}` : cardHref.replace(/^\//, ''));
            const pageMeta = pageTargetMeta(cardHref || toolId, resolvedSlug, customTool);
            const titleEl = card.querySelector('.card-title')?.cloneNode(true) || card.querySelector('strong')?.cloneNode(true);
            titleEl?.querySelectorAll('.new-badge, .tool-kind-badge, span')?.forEach(n => n.remove());
            const name = customTool?.name || titleEl?.textContent?.trim() || resolvedSlug || toolId;
            return {
                kind: 'tool',
                id: toolId,
                slug: resolvedSlug,
                ...pageMeta,
                isCustom: Boolean(isCustomCard || resolvedSlug || customTool),
                name,
                href: cardHref || (resolvedSlug ? `/tools/${resolvedSlug}` : ''),
                customTool,
                card
            };
        }

        // 3. 如果从内嵌打开页面（tool-frame）传了 href
        if (href) {
            let pathname = href;
            try {
                const url = new URL(href, location.origin);
                pathname = url.pathname;
                const capabilityId = url.searchParams.get('capability');
                const matches = (window.HomeCapabilities?.groups?.() || []).flatMap(group => group.items).filter(entry => {
                    const source = new URL(entry.href, location.origin);
                    const canonical = pathname.replace(/^\/custom-tools\/([^/]+)\/(?:index\.html)?$/, '/tools/$1');
                    return source.pathname === canonical && [...source.searchParams].every(([key, value]) => url.searchParams.get(key) === value)
                        && (!capabilityId || entry.id === capabilityId);
                });
                if (matches.length === 1) {
                    const entry = matches[0];
                    return resolveTarget({ item: { kind: 'plugin', key: entry.id, capabilityId: entry.id, capabilityBadge: entry.badge,
                        capabilityKind: entry.kind, sharedAccess: entry.sharedAccess, title: entry.name, href: entry.href } });
                }
            } catch { /* Fall back to a tool target for malformed URLs. */ }
            const slugMatch = pathname.match(/^(?:\/)?(?:tools|custom-tools)\/([^/?#]+)/);
            const slug = slugMatch ? slugMatch[1] : null;
            const customTool = (slug ? (window.__homeCustomTools || []).find(t => t.slug === slug) : null)
                || (window.__homeCustomTools || []).find(t => (pathname && t.href === pathname))
                || null;
            const resolvedSlug = slug || customTool?.slug || null;
            const toolId = resolvedSlug ? `custom:${resolvedSlug}` : pathname.replace(/^\//, '');
            const pageMeta = pageTargetMeta(pathname || toolId, resolvedSlug, customTool);
            return {
                kind: 'tool',
                id: toolId,
                slug: resolvedSlug,
                ...pageMeta,
                isCustom: Boolean(resolvedSlug || customTool),
                name: customTool?.name || title || resolvedSlug || toolId,
                href,
                customTool
            };
        }

        return null;
    }

    function pageTargetMeta(idOrHref, resolvedSlug, customTool) {
        if (resolvedSlug || customTool) return { pageId: '', builtInLocked: false, pageSharedAccess: undefined };
        const pageId = window.normalizePlatformPageId?.(idOrHref) || '';
        const pageAccess = pageId ? window.getPlatformPageAccess?.(pageId) : null;
        return {
            pageId,
            builtInLocked: pageAccess?.locked === true,
            pageSharedAccess: pageAccess ? pageAccess.sharedAccess === true : undefined
        };
    }

    function distributionAction(target) {
        if (localStorage.getItem('tools_super') !== '1' || !window.isNavSuperAdmin?.() || (localStorage.getItem('tools_tenant_id') || 'default') !== 'default') return null;
        let endpoint, payload, entry, currentShared;
        if (target.kind === 'tool' && target.slug && target.customTool) {
            entry = target.customTool;
            endpoint = `/api/custom-tools/${encodeURIComponent(target.slug)}/distribution`;
            payload = {};
            currentShared = entry?.sharedAccess === true;
        } else if (target.kind === 'tool' && target.pageId && !target.builtInLocked) {
            endpoint = '/api/distribution';
            payload = { kind: 'page', id: target.pageId };
            currentShared = target.pageSharedAccess === true;
        } else if (target.kind === 'skill' || target.capabilityId) {
            const skill = target.kind === 'skill';
            entry = skill ? target.skill : target;
            endpoint = '/api/distribution';
            payload = { kind: skill ? 'skill' : 'cap', id: skill ? target.id : target.capabilityId };
            currentShared = entry?.sharedAccess === true;
        } else return null;
        const sharedAccess = !currentShared;
        return {
            id: 'distribution', label: t(sharedAccess ? 'shareAll' : 'unshareAll'), icon: 'external',
            run: async () => {
                try {
                    const res = await API.patch(endpoint, { ...payload, sharedAccess });
                    if (entry) entry.sharedAccess = sharedAccess;
                    if (target.pageId) {
                        window.updatePlatformPageAccessEntry?.(res?.page || { id: target.pageId, sharedAccess, locked: false });
                    }
                    if (target.card) {
                        target.card.classList.toggle('is-shared-access', sharedAccess);
                    }
                    if (target.kind === 'skill') window.dispatchEvent(new CustomEvent('skills:changed'));
                    if (target.kind === 'plugin') await window.HomeCapabilities?.reload?.();
                    if (target.kind === 'tool') {
                        if (target.pageId) {
                            window.syncPlatformPageCards?.();
                        } else if (typeof window.reloadHomeCustomTools === 'function') {
                            await window.reloadHomeCustomTools();
                        } else if (typeof window.loadCustomTools === 'function') {
                            await window.loadCustomTools();
                        }
                        await window.refreshCustomToolNavLinks?.();
                        window.dispatchEvent(new CustomEvent('home:tools-updated'));
                    }
                    toast(t('accessSaved'));
                } catch (error) { toast(error.message, 'error'); }
            }
        };
    }

    function publicAccessAction(target) {
        if (localStorage.getItem('tools_super') !== '1' || !window.isNavSuperAdmin?.() || (localStorage.getItem('tools_tenant_id') || 'default') !== 'default') return null;
        if (target.kind !== 'tool' || !target.slug || !target.customTool) return null;
        const entry = target.customTool;
        if (entry.shared || entry.hostedApp || entry.category === 'hosted-app') return null;
        const currentPublic = entry.publicAccess === true;
        const publicAccess = !currentPublic;
        return {
            id: 'publicAccess',
            label: t(publicAccess ? 'allowPublic' : 'disallowPublic'),
            icon: publicAccess ? 'globe' : 'lock',
            run: async () => {
                try {
                    const res = await API.patch(`/api/custom-tools/${encodeURIComponent(target.slug)}/access`, { publicAccess });
                    const updated = res?.tool;
                    entry.publicAccess = updated ? updated.publicAccess === true : publicAccess;
                    const homeMatch = (window.__homeCustomTools || []).find(item => item.slug === target.slug);
                    if (homeMatch) homeMatch.publicAccess = entry.publicAccess;
                    if (Array.isArray(window.navState?.customTools)) {
                        const navIdx = window.navState.customTools.findIndex(item => item.slug === target.slug);
                        if (navIdx >= 0) {
                            window.navState.customTools[navIdx] = {
                                ...window.navState.customTools[navIdx],
                                ...(updated || {}),
                                publicAccess: entry.publicAccess
                            };
                        }
                        window.writeNavigationBootstrapCache?.();
                    }
                    if (typeof window.reloadHomeCustomTools === 'function') {
                        await window.reloadHomeCustomTools();
                    } else if (typeof window.loadCustomTools === 'function') {
                        await window.loadCustomTools();
                    }
                    await window.refreshCustomToolNavLinks?.();
                    window.dispatchEvent(new CustomEvent('home:tools-updated'));
                    if (entry.publicAccess) {
                        toast(t(entry.sharedAccess === true ? 'publicAccessEnabled' : 'publicAccessEnabledNeedShare'));
                    } else {
                        toast(t('publicAccessDisabled'));
                    }
                } catch (error) { toast(error.message, 'error'); }
            }
        };
    }

    const MAX_UPDATE_BYTES = 8 * 1024 * 1024;

    function pickUpdateFile(accept, callback) {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = accept;
        input.addEventListener('change', async () => {
            const file = input.files[0];
            if (!file) return;
            if (file.size > MAX_UPDATE_BYTES) {
                toast(t('fileTooLarge'), 'error');
                return;
            }
            try {
                await callback(file);
            } catch (error) { toast(error.message, 'error'); }
        }, { once: true });
        input.click();
    }

    function encodeFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
        });
    }

    const CatalogUpdateAudit = {
        key: () => `dragon_catalog_revision:${localStorage.getItem('tools_tenant_id') || 'default'}:${localStorage.getItem('tools_user') || 'user'}`,
        getAll() {
            try { return JSON.parse(localStorage.getItem(this.key()) || '{}'); } catch { return {}; }
        },
        save(data) {
            try { localStorage.setItem(this.key(), JSON.stringify(data)); } catch {}
        },
        markUpdated(kind, id) {
            if (!kind || !id) return;
            const all = this.getAll();
            const itemKey = `${kind}:${id}`;
            all[itemKey] = {
                ...(all[itemKey] || {}),
                updatedAt: Date.now(),
                usedAfterUpdate: false
            };
            this.save(all);
        },
        markUsed(kind, id) {
            if (!kind || !id) return;
            const all = this.getAll();
            const itemKey = `${kind}:${id}`;
            all[itemKey] = {
                ...(all[itemKey] || {}),
                usedAfterUpdate: true,
                lastUsedAt: Date.now()
            };
            this.save(all);
        },
        hasUploadedUpdate(kind, id, target) {
            if (!kind || !id) return false;
            const itemKey = `${kind}:${id}`;
            const record = this.getAll()[itemKey] || this.getAll()[`${kind}:${String(id).replace(/^custom:/, '')}`];
            if (record?.updatedAt) return true;
            if (kind === 'skill') {
                const skill = target?.skill || {};
                if (skill.customized || skill.personal || skill.hasLocalUpdate) return true;
            } else if (kind === 'tool') {
                const customTool = target?.customTool || {};
                if (customTool.fork || customTool.hasLocalUpdate) return true;
            } else if (kind === 'cap') {
                if (target?.customized || target?.fork || target?.hasLocalUpdate) return true;
            }
            return false;
        },
        hasUsedAfterUpdate(kind, id, target) {
            if (!this.hasUploadedUpdate(kind, id, target)) return false;
            const itemKey = `${kind}:${id}`;
            const record = this.getAll()[itemKey] || this.getAll()[`${kind}:${String(id).replace(/^custom:/, '')}`];
            if (record?.usedAfterUpdate) return true;
            if (kind === 'tool' && window.NavFavorites?.has?.(target?.id || `custom:${target?.slug}`)) return true;
            return false;
        }
    };
    window.CatalogUpdateAudit = CatalogUpdateAudit;

    function reviewAction(kind, id, accept, target) {
        // 1. 管理员自己就是审核员，不需要提交审核，直接可以更新工具
        if (isAdmin() || isSuperAdmin()) return null;

        // 2. 首先得自己上传更新了，然后才能有提交更新审核的按钮，不然更新啥呢
        if (!CatalogUpdateAudit.hasUploadedUpdate(kind, id, target)) return null;

        const label = t(accept ? 'submitUpdate' : 'submitSavedSkill');
        const submit = async file => {
            const reason = await window.AppDialog.prompt(t('updateReason'), { title: label, maxLength: 1000, multiline: true });
            if (reason === null) return;
            try {
                const attachment = file ? { name: file.name, data: await encodeFile(file) } : undefined;
                await window.RequirementsClient.submitPayload({ kind, id, reason, file: attachment }, 'POST', '/api/requirements/catalog-updates');
                toast(t('updateSent'));
            } catch (error) { toast(error.message, 'error'); }
        };
        return {
            id: accept ? 'submitUpdate' : 'submitSavedSkill',
            label,
            icon: 'upload',
            run: async () => {
                const kindText = kind === 'skill' ? t('kindSkill') : kind === 'tool' ? t('kindTool') : t('kindPlugin');

                // 3. 而且自己得先用过才知道好不好用是不是要提交更新审核
                if (!CatalogUpdateAudit.hasUsedAfterUpdate(kind, id, target)) {
                    if (window.AppDialog?.alert) {
                        await window.AppDialog.alert(t('mustUseBeforeSubmit', { kind: kindText }), { title: label, tone: 'warning' });
                    } else if (typeof window.showPlatformNotice === 'function') {
                        await window.showPlatformNotice({ title: label, message: t('mustUseBeforeSubmit', { kind: kindText }), tone: 'warning' });
                    }
                    return;
                }

                // 4. 提交前也会提示用户自己得好好用用再提
                const confirmed = window.AppDialog?.confirm
                    ? await window.AppDialog.confirm(t('confirmSubmitPrompt', { kind: kindText }), { title: label, confirmText: t('confirmSubmitBtn') })
                    : (typeof window.showPlatformConfirm === 'function' ? await window.showPlatformConfirm({ title: label, message: t('confirmSubmitPrompt', { kind: kindText }), confirmText: t('confirmSubmitBtn') }) : false);
                if (!confirmed) return;

                if (accept) pickUpdateFile(accept, submit);
                else await submit();
            }
        };
    }

    function personalActions(kind, id, target, reload, options) {
        const change = async (action, name) => {
            try {
                await API.patch('/api/distribution/personal', { kind, id, action, name });
                if (action === 'rename') options.onRename?.(name);
                else {
                    toast(t('hidden'));
                    options.onDelete?.();
                }
                await reload();
            } catch (error) { toast(error.message, 'error'); }
        };
        return [{
            id: 'rename', label: t('personalRename'), icon: 'edit',
            run: async () => {
                const name = await window.AppDialog.prompt(t('personalRename'), { defaultValue: target.name, maxLength: 80 });
                if (name?.trim()) await change('rename', name.trim());
            }
        }, {
            id: 'hide', label: t('personalHide'), icon: 'trash',
            run: async () => {
                if (await window.AppDialog.confirm(t('personalHideHint'), { title: t('personalHide') })) await change('hide');
            }
        }];
    }

    async function reloadTools() {
        await window.reloadHomeCustomTools?.();
        await window.refreshCustomToolNavLinks?.();
        window.dispatchEvent(new CustomEvent('home:tools-updated'));
    }

    // 构建动作项列表
    function buildActions(target, options) {
        const actions = [];
        const distribution = distributionAction(target);
        if (distribution) actions.push(distribution);
        const publicAccess = publicAccessAction(target);
        if (publicAccess) actions.push(publicAccess);
        const admin = canManage();

        if (target.kind === 'skill') {
            const skill = target.skill || {};
            actions.push({
                id: 'use',
                label: t('useSkill'),
                icon: 'chat',
                run: () => {
                    CatalogUpdateAudit.markUsed('skill', target.id);
                    window.HomeMode?.set?.('chat');
                    window.DragonClaw?.startWithSkill?.(target.id);
                }
            });
            if (admin) actions.push({
                id: 'improve',
                label: t(skill.shared ? 'improveCopy' : 'improveSkill'),
                icon: 'sparkles',
                run: () => {
                    CatalogUpdateAudit.markUpdated('skill', target.id);
                    window.HomeSkills?.improve?.(skill);
                }
            });
            if (!skill.shared || skill.personal) actions.push({
                id: 'history',
                label: t('skillHistory'),
                icon: 'history',
                run: () => {
                    window.HomeSkills?.showHistory?.(skill);
                }
            });
            actions.push({
                id: 'download',
                label: t('downloadSkill'),
                icon: 'download',
                run: () => {
                    window.HomeSkills?.download?.(target.id);
                }
            });

            const skillReview = reviewAction('skill', target.id, skill.customized || skill.personal ? null : '.md,.zip', target);
            if (skillReview) actions.push(skillReview);

            actions.push({ divider: true });
            if (skill.shared && canPersonalize()) {
                actions.push(...personalActions('skill', target.id, target,
                    () => window.dispatchEvent(new CustomEvent('skills:changed')), options));
            } else if (admin && !skill.shared) {
                if (isSuperAdmin() && !isReadonly() && window.BuiltinPromotion?.toggle) {
                    actions.push({
                        id: 'promote', label: t(skill.builtIn ? 'demote' : 'promote'), icon: 'cube',
                        run: () => window.BuiltinPromotion.toggle('skill', target.id, { builtIn: skill.builtIn, name: target.name })
                    });
                }
                actions.push({
                    id: 'rename',
                    label: t('rename'),
                    icon: 'edit',
                    run: async () => {
                        await window.HomeSkills?.rename?.(skill);
                    }
                });
                actions.push({ id: 'disable', label: t('disableSkill'), icon: 'block', run: () => window.HomeSkills?.setEnabled?.(target.id, false) });
                if (!skill.builtIn || skill.customized) actions.push({
                    id: 'delete',
                    label: t(skill.builtIn ? 'resetSkill' : 'deleteSkill'),
                    icon: 'trash',
                    danger: true,
                    run: async () => {
                        await window.HomeSkills?.remove?.(skill);
                    }
                });
            }

            actions.push({ divider: true });
            actions.push({
                id: 'copySkill',
                label: t('copySkillAt'),
                icon: 'copy',
                run: () => {
                    navigator.clipboard.writeText(`@${target.id}`);
                    toast(t('copiedSkillAt', { id: target.id }));
                }
            });

            return actions;
        }

        if (target.kind === 'tool') {
            const isCustom = target.isCustom && target.slug;
            const customTool = target.customTool || (target.slug ? (window.__homeCustomTools || []).find(t => t.slug === target.slug) : null);
            const isBuiltIn = customTool?.builtIn === true;
            const isHostedApp = customTool?.hostedApp || customTool?.category === 'hosted-app';
            // 托管应用的进程由平台共享，团队账号只能修改个人显示设置或提交更新。
            const sharedHosted = Boolean(isHostedApp && customTool?.shared);
            const favId = target.id || (isCustom ? `custom:${target.slug}` : target.href.replace(/^\//, ''));

            // 1. 收藏 / 取消收藏
            if (window.NavFavorites) {
                const isFav = window.NavFavorites.has(favId);
                actions.push({
                    id: 'fav',
                    label: isFav ? t('removeFavorite') : t('addFavorite'),
                    icon: isFav ? 'starFilled' : 'star',
                    run: () => {
                        const on = window.NavFavorites.toggle(favId);
                        toast(t(on ? 'favAdded' : 'favRemoved', { name: target.name }));
                        try {
                            const Evt = typeof CustomEvent !== 'undefined' ? CustomEvent : window.CustomEvent;
                            if (Evt) window.dispatchEvent(new Evt('home:tools-updated'));
                        } catch { /* noop */ }
                    }
                });
            }

            // 2. 自定义工具下载
            if (isCustom && !customTool?.shared && window.downloadCustomTool) {
                actions.push({
                    id: 'download',
                    label: isHostedApp ? t('downloadApp') : t('downloadTool'),
                    icon: 'download',
                    run: () => {
                        window.downloadCustomTool(target.slug);
                    }
                });
            }

            const pagePath = target.href.split(/[?#]/, 1)[0];
            const isPlatformPage = /^\/(?:uivf12|sla|report|expedite|monthly|duty-roster|bigscreen|topic-analysis|frt|requirements|praudit|storage|db-explorer|netcare-explorer)$/.test(pagePath);
            if (customTool || isPlatformPage) {
                const id = customTool ? `custom:${target.slug}` : pagePath;
                const accept = isHostedApp ? '.zip' : isPlatformPage ? '.html,.htm,.zip,.patch,.diff' : '.html,.htm,.zip';
                const toolReview = reviewAction('tool', id, accept, target);
                if (toolReview) actions.push(toolReview);
            }
            if (customTool?.shared && canPersonalize()) {
                actions.push(...personalActions('tool', target.slug, target, reloadTools, options));
            }

            // 团队原件由团队管理员维护。共享工具的上传只更新该团队的副本。
            if (customTool && admin) {
                if (!customTool.shared && isSuperAdmin() && !isReadonly() && !window.BuiltinPromotion?.isLocked?.(target.slug) && window.BuiltinPromotion?.toggle) {
                    actions.push({
                        id: 'promote',
                        label: isBuiltIn ? t('demote') : t('promote'),
                        icon: 'cube',
                        run: async () => {
                            await window.BuiltinPromotion.toggle('tool', target.slug, {
                                builtIn: isBuiltIn,
                                name: customTool?.name || target.name,
                                hostedApp: isHostedApp
                            });
                        }
                    });
                }
                if (!sharedHosted && window.openCustomToolUpdateModal) actions.push({
                    id: 'update',
                    label: t(customTool.shared ? 'localUpdate' : 'updateTool'),
                    icon: 'upload',
                    run: () => {
                        const handler = window.openCustomToolUpdateModal;
                        if (handler) {
                            handler(target.slug, {
                                name: customTool?.name || target.name,
                                nameEn: customTool?.nameEn || target.nameEn || '',
                                customTool,
                                onUpdated: () => {
                                    CatalogUpdateAudit.markUpdated('tool', target.slug || target.id);
                                    if (options.onReload) options.onReload();
                                }
                            });
                        }
                    }
                });
                if (!customTool.shared && window.renameCustomTool) {
                    actions.push({
                        id: 'rename',
                        label: t('rename'),
                        icon: 'edit',
                        run: async () => {
                            const newName = await window.renameCustomTool(target.slug);
                            if (newName && options.onRename) options.onRename(newName);
                        }
                    });
                }
                if (!customTool.shared && !window.BuiltinPromotion?.isLocked?.(target.slug) && window.deleteCustomTool) {
                    actions.push({
                        id: 'delete',
                        label: t('deleteTool'),
                        icon: 'trash',
                        danger: true,
                        run: async () => {
                            const deleted = await window.deleteCustomTool(target.slug);
                            if (deleted && options.onDelete) options.onDelete();
                        }
                    });
                }
            }

            const navActions = [];
            if (options.onOpen) {
                navActions.push({
                    id: 'open',
                    label: t('openApp'),
                    icon: 'arrowUpRight',
                    run: () => {
                        CatalogUpdateAudit.markUsed('tool', target.slug || target.id);
                        options.onOpen(target);
                    }
                });
            }

            // 4. 刷新（在内嵌页面时可用）
            if (options.onReload) {
                navActions.push({
                    id: 'reload',
                    label: t('reload'),
                    icon: 'refresh',
                    run: () => {
                        CatalogUpdateAudit.markUsed('tool', target.slug || target.id);
                        options.onReload();
                    }
                });
            }

            // 5. 独立/新窗口打开与复制链接
            if (target.href) {
                navActions.push({
                    id: 'external',
                    label: t('openNewTab'),
                    icon: 'external',
                    run: () => {
                        CatalogUpdateAudit.markUsed('tool', target.slug || target.id);
                        if (window.ToolsStaticNav?.openStandalone) {
                            window.ToolsStaticNav.openStandalone(target.href);
                            return;
                        }
                        const directUrl = window.ToolsNavigation?.toolUrl?.(target.href) || target.href;
                        window.open(directUrl, '_blank', 'noopener');
                    }
                });
                navActions.push({
                    id: 'copyLink',
                    label: t('copyLink'),
                    icon: 'copy',
                    run: async () => {
                        const directUrl = window.ToolsNavigation?.toolUrl?.(target.href) || target.href;
                        const full = new URL(directUrl, location.origin).href;
                        await copyText(full);
                        toast(t('copied'));
                    }
                });
            }

            if (navActions.length) {
                if (options.prioritizeNavigation) {
                    actions.unshift(...navActions, { divider: true });
                } else {
                    actions.push({ divider: true }, ...navActions);
                }
            }

            return actions;
        }

        if (target.kind === 'plugin') {
            if (target.capabilityId) {
                const isF12Builtin = target.capabilityId.startsWith('f12:builtin:');
                const accept = target.badge === 'extension' ? '.zip' : target.capabilityKind === 'python' ? '.py,.zip' : '.js,.json,.zip';
                const capReview = reviewAction('cap', target.capabilityId, accept, target);
                if (capReview) actions.push(capReview);
                if (isSuperAdmin() && !isReadonly() && window.BuiltinPromotion?.toggle && ['f12', 'python'].includes(target.capabilityKind)) {
                    const isLocked = target.builtInLocked || (target.capabilityId && window.BuiltinPromotion.isLocked?.(target.capabilityId));
                    if (!isLocked) {
                        actions.push({
                            id: 'promote',
                            label: target.builtIn ? t('demote') : t('promote'),
                            icon: 'cube',
                            run: async () => {
                                await window.BuiltinPromotion.toggle(target.capabilityKind, target.promoteId || target.capabilityId, {
                                    builtIn: target.builtIn,
                                    name: target.name
                                });
                            }
                        });
                    }
                }
                if (canPersonalize()) {
                    actions.push(...personalActions('cap', target.capabilityId, target, () => window.HomeCapabilities?.reload?.(), options));
                }
                if (admin && canPersonalize() && isF12Builtin) {
                    actions.push({
                        id: 'update', label: t('localUpdate'), icon: 'upload',
                        run: () => pickUpdateFile(target.badge === 'extension' ? '.zip' : '.js', async file => {
                            await API.patch('/api/distribution/capability-file', { id: target.capabilityId, data: await encodeFile(file) });
                            CatalogUpdateAudit.markUpdated('cap', target.capabilityId);
                            await window.HomeCapabilities?.reload?.();
                            toast(t('accessSaved'));
                        })
                    });
                } else if (admin && !isF12Builtin && target.href && !options.onReload) {
                    actions.push({
                        id: 'update', label: t('editSource'), icon: 'edit',
                        run: () => { location.href = target.href; }
                    });
                }
            }
            if (target.href) {
                actions.push({
                    id: 'open',
                    label: t('openPlugin'),
                    icon: 'external',
                    run: () => {
                        CatalogUpdateAudit.markUsed('cap', target.capabilityId || target.id);
                        if (options.onReload) window.open(target.href, '_blank', 'noopener');
                        else location.href = target.href;
                    }
                });
                actions.push({
                    id: 'copyLink',
                    label: t('copyLink'),
                    icon: 'copy',
                    run: () => {
                        const full = new URL(target.href, location.origin).href;
                        navigator.clipboard.writeText(full);
                        toast(t('copied'));
                    }
                });
            }
            return actions;
        }

        return actions;
    }

    function open(options = {}) {
        close();
        const target = resolveTarget(options);
        if (!target) return;

        const rawActions = buildActions(target, options);
        const actions = [];
        for (const act of rawActions) {
            if (act.divider) {
                if (actions.length && !actions[actions.length - 1].divider) actions.push(act);
            } else {
                actions.push(act);
            }
        }
        while (actions.length && actions[actions.length - 1].divider) actions.pop();
        if (!actions.length) return;

        const menu = document.createElement('div');
        menu.className = 'tool-context-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', target.name ? `${target.name} · ${t('moreOptions')}` : t('moreOptions'));

        menu.innerHTML = actions.map(act => {
            if (act.divider) return '<div class="tool-menu-sep" role="separator"></div>';
            return `<button type="button" role="menuitem" data-tool-action="${esc(act.id)}" class="${act.danger ? 'is-danger' : ''}">
                ${ico(act.icon)}
                <span>${esc(act.label)}</span>
            </button>`;
        }).join('');

        menu.addEventListener('click', async event => {
            const btn = event.target.closest('[data-tool-action]');
            if (!btn) return;
            event.preventDefault();
            event.stopPropagation();
            const actId = btn.dataset.toolAction;
            const action = actions.find(a => a.id === actId);
            close();
            if (typeof options.onAction === 'function') {
                try { options.onAction(actId, target); } catch { /* noop */ }
            }
            if (action?.run) {
                try {
                    await action.run();
                } catch (err) {
                    console.error('[ToolMenu] Action error:', err);
                }
            }
        });

        // 键盘无障碍支持
        menu.addEventListener('keydown', event => {
            const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
            const index = buttons.indexOf(document.activeElement);
            if (event.key === 'Escape') {
                event.preventDefault?.();
                event.stopPropagation?.();
                close();
            } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const nextIndex = event.key === 'Home' ? 0
                    : event.key === 'End' ? buttons.length - 1
                    : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
                buttons[nextIndex]?.focus();
            } else if (event.key === 'Tab') {
                close();
            }
        });

        document.body.appendChild(menu);
        window.HomeShell?.fillIcons?.(menu);
        activeMenu = menu;
        activeOnClose = typeof options.onClose === 'function' ? options.onClose : null;

        // 定位计算
        const menuRect = menu.getBoundingClientRect();
        let left = 0;
        let top = 0;

        if (options.anchor) {
            activeAnchor = options.anchor;
            activeAnchor.setAttribute('aria-expanded', 'true');
            activeAnchor.classList.add('is-active');
            const rect = activeAnchor.getBoundingClientRect();
            left = rect.right - menuRect.width;
            top = rect.bottom + 6;
            if (left < 10) left = Math.max(10, rect.left);
            if (left + menuRect.width > window.innerWidth - 10) left = window.innerWidth - menuRect.width - 10;
            if (top + menuRect.height > window.innerHeight - 10) {
                top = Math.max(10, rect.top - menuRect.height - 6);
            }
        } else {
            const x = Number(options.x) || 0;
            const y = Number(options.y) || 0;
            left = x;
            top = y;
            if (left + menuRect.width > window.innerWidth - 10) left = Math.max(10, window.innerWidth - menuRect.width - 10);
            if (top + menuRect.height > window.innerHeight - 10) top = Math.max(10, window.innerHeight - menuRect.height - 10);
        }

        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;

        // 默认将焦点置于菜单第一个可操作按钮
        menu.querySelector('button')?.focus({ preventScroll: true });
    }

    // 全局事件监听：点击菜单外关闭、窗口调整大小/失焦（点入 iframe）关闭
    document.addEventListener('pointerdown', event => {
        if (!activeMenu) return;
        if (event.target.closest('.tool-context-menu')) return;
        if (activeAnchor && activeAnchor.contains(event.target)) return;
        close();
    }, true);

    window.addEventListener('blur', () => {
        if (document.activeElement?.matches?.('iframe')) close();
    });
    window.addEventListener('resize', close);
    window.addEventListener('scroll', event => {
        if (event.target !== activeMenu) close();
    }, true);

    window.HomeToolMenu = {
        canManage,
        open,
        close,
        isOpen: () => Boolean(activeMenu),
        resolveTarget
    };
    window.ToolsActionMenu = window.HomeToolMenu;
})();
