(() => {
    'use strict';

    // 数据来源：团队共享库 / 我的微信（私有库）。所有 /api/chat-history 请求自动带上 dataset 参数。
    const DATASET_KEY = 'chat_history_dataset';
    let dataset = 'team';
    try { dataset = localStorage.getItem(DATASET_KEY) === 'wechat' ? 'wechat' : 'team'; } catch (_error) {}
    function withDataset(path) {
        if (dataset !== 'wechat' || !/^\/api\/chat-history\//.test(path) || /^\/api\/chat-history\/wechat\//.test(path)) return path;
        return `${path}${path.includes('?') ? '&' : '?'}dataset=wechat`;
    }
    ['get', 'post', 'put', 'delete'].forEach(method => {
        const original = API[method].bind(API);
        API[method] = (path, ...rest) => original(withDataset(path), ...rest);
    });

    const state = {
        user: null,
        settings: { mySenderId: '' },
        conversations: [],
        conversationTotal: 0,
        conversationOffset: 0,
        activeConversation: null,
        nextBefore: null,
        messages: [],
        chatHits: [],
        chatHitIndex: 0,
        unreadOnly: false,
        pinnedOnly: false,
        searchPage: 1,
        searchTotal: 0,
        searchRows: [],
        searchParams: null,
        conversationCache: new Map(),
        sourcePage: 1,
        sourceTotal: 0,
        sourceTotalPages: 1,
        parserRules: [],
        tableData: { directory: [], people: [], groups: [], groupMembers: [] },
        analyticsPaging: {
            directory: { offset: 0, total: 0, hasMore: true, loading: false, dataVersion: null, requestId: 0 },
            people: { offset: 0, total: 0, hasMore: true, loading: false, dataVersion: null, requestId: 0 },
            groups: { offset: 0, total: 0, hasMore: true, loading: false, dataVersion: null, requestId: 0 }
        },
        tableViews: {
            directory: { sortKey: 'message_count', sortDirection: 'desc', filters: new Map() },
            people: { sortKey: 'message_count', sortDirection: 'desc', filters: new Map() },
            groups: { sortKey: 'message_count', sortDirection: 'desc', filters: new Map() },
            groupMembers: { sortKey: 'message_count', sortDirection: 'desc', filters: new Map() }
        },
        activeTableFilter: null,
        activeView: 'chat',
        groupAnalysis: null,
        personaStyleSaving: false,
        theme: localStorage.getItem('chat_history_theme') || 'system',
        wechatSendStatus: null,
        drafts: new Map(),
        pendingMessages: new Map(),
        sendingWechat: false,
        unreadIncomingCount: 0,
        pinningIds: new Set()
    };
    const $ = id => document.getElementById(id);
    const typeLabels = { single: '单聊', group: '群组', discussion: '讨论组', other: '其他' };
    const personaStyleSeries = {
        operations: {
            label: '经典运营',
            roles: { core: '👑 核心领袖', active: '🔥 积极中坚', regular: '💬 常规参与', low: '🌱 边缘发言' }
        },
        team: {
            label: '团队协作',
            roles: { core: '🧭 团队领航者', active: '🚀 推进主力', regular: '🤝 协作伙伴', low: '👀 观察参与者' }
        },
        pets: {
            label: '萌宠乐园',
            roles: { core: '🦁 领队狮狮', active: '🐰 活力兔兔', regular: '🐿️ 协作松鼠', low: '🐣 潜力萌新' }
        },
        dessert: {
            label: '甜点派对',
            roles: { core: '🎂 镇场蛋糕', active: '🧁 活力杯糕', regular: '🍪 协作曲奇', low: '🍬 甜心萌新' }
        },
        energy: {
            label: '能量等级',
            roles: { core: '🏆 S 级核心', active: '⚡ A 级活跃', regular: '💡 B 级参与', low: '🌙 C 级低频' }
        },
        nature: {
            label: '自然生态',
            roles: { core: '🌳 参天主干', active: '🌿 繁茂枝干', regular: '🌼 活力新芽', low: '🌰 待萌种子' }
        }
    };
    const personaStyleKeys = Object.keys(personaStyleSeries);
    const ANALYTICS_PAGE_SIZE = 100;
    const COLUMN_WIDTH_STORAGE_KEY = 'chat_history_analytics_column_widths_v1';
    const ANALYTICS_COLUMN_WIDTHS = {
        directory: [170, 150, 210, 120, 110, 130, 155, 110],
        people: [190, 105, 105, 105, 120, 130, 155],
        groups: [270, 105, 115, 115, 110, 205, 120, 155, 110],
        groupMembers: [190, 210, 185, 105, 115, 115, 140, 155]
    };
    const ANALYTICS_COLUMN_MIN_WIDTHS = {
        directory: [110, 100, 110, 90, 85, 100, 120, 96],
        people: [120, 80, 80, 80, 95, 105, 120],
        groups: [130, 85, 90, 90, 90, 130, 95, 120, 96],
        groupMembers: [120, 140, 140, 85, 95, 95, 110, 120]
    };
    const CONVERSATION_PANE_WIDTH_STORAGE_KEY = 'chat_history_conv_pane_width_v1';
    const CONVERSATION_PANE_DEFAULT_WIDTH = 320;
    const CONVERSATION_PANE_MIN_WIDTH = 220;
    const CONVERSATION_PANE_MAX_WIDTH = 680;
    let applyConversationPaneWidth = null;
    let toastTimer;
    let conversationDebounce;
    let peopleDebounce;
    let sourceDebounce;
    let preloadRunning = false;
    let statsLoadPromise = null;

    function showToast(message, error = false) {
        const toast = $('toast');
        toast.textContent = message;
        toast.className = `toast show${error ? ' error' : ''}`;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { toast.className = 'toast'; }, 2800);
    }

    function setLoading(visible, text = '正在处理…', progress = null, detail = '') {
        $('loading').hidden = !visible;
        $('loadingText').textContent = text;
        const progressHost = $('loadingProgress');
        const progressBar = $('loadingProgressBar');
        const progressLabel = $('loadingProgressLabel');
        const hasProgress = visible && Number.isFinite(progress);
        if (progressHost) progressHost.hidden = !hasProgress;
        if (progressBar) progressBar.style.width = `${hasProgress ? Math.max(0, Math.min(100, progress)) : 0}%`;
        if (progressLabel) progressLabel.textContent = hasProgress ? `${Math.round(progress)}%` : '';
        const loadingLog = $('loadingLog');
        if (loadingLog) {
            loadingLog.hidden = !visible || !detail;
            loadingLog.textContent = detail;
        }
    }

    async function withServiceProgress(request, expectedType = '') {
        let stopped = false;
        let polling = false;
        const poll = async () => {
            if (stopped || polling) return;
            polling = true;
            try {
                const status = await API.get(`/api/chat-history/status?_=${Date.now()}`);
                let current = expectedType && status.operation?.type === expectedType && status.operation?.active !== false ? status.operation : null;
                if (!current && !status.ready) current = status.initialization;
                if (!current && status.maintenance?.active) current = status.maintenance;
                if (current && current.message) {
                    const sizeMb = Number(status.database?.size || 0) / 1024 / 1024;
                    const elapsed = current.startedAt ? Math.max(0, Math.round((Date.now() - new Date(current.startedAt).getTime()) / 1000)) : 0;
                    const detail = [current.message, elapsed > 0 ? `已用时 ${elapsed} 秒` : '', sizeMb > 0 ? `数据库 ${sizeMb.toFixed(1)} MB` : ''].filter(Boolean).join(' · ');
                    setLoading(true, current.message, Number.isFinite(current.progress) ? current.progress : null, detail);
                }
            } catch (_error) {
                // The primary request remains authoritative; status polling is best-effort only.
            } finally {
                polling = false;
            }
        };
        await poll();
        const timer = setInterval(poll, 700);
        try {
            return await request;
        } finally {
            stopped = true;
            clearInterval(timer);
        }
    }

    function yieldToBrowser() {
        return new Promise(resolve => requestAnimationFrame(() => resolve()));
    }

    function resetAnalyticsPaging() {
        Object.values(state.analyticsPaging).forEach(page => {
            page.offset = 0;
            page.total = 0;
            page.hasMore = true;
            page.loading = false;
            page.dataVersion = null;
            page.requestId += 1;
        });
    }

    function applyAnalyticsPage(tableName, data, append = false) {
        const page = state.analyticsPaging[tableName];
        const incomingVersion = data.analyticsCache?.dataVersion ?? null;
        const versionChanged = append && page.dataVersion !== null && incomingVersion !== null && page.dataVersion !== incomingVersion;
        const shouldAppend = append && !versionChanged;
        const incoming = Array.isArray(data.items) ? data.items : [];
        const rows = shouldAppend ? [...state.tableData[tableName], ...incoming] : incoming;
        page.offset = rows.length;
        page.total = Number(data.total ?? rows.length);
        page.hasMore = page.offset < page.total && incoming.length > 0;
        page.dataVersion = incomingVersion;
        state.tableData[tableName] = rows;
        return rows;
    }

    function setLazyTableLoading(tableName, loading) {
        const wrap = $(`${tableName}TableWrap`);
        wrap?.classList.toggle('lazy-loading', loading);
    }

    function setupAnalyticsLazyLoading() {
        const loaders = {
            directory: () => loadDirectory($('directoryQuery').value.trim(), { append: true }),
            people: () => loadPeopleOnly({ append: true }),
            groups: () => loadGroupsOnly({ append: true })
        };
        Object.entries(loaders).forEach(([tableName, loadMore]) => {
            const wrap = $(`${tableName}TableWrap`);
            if (!wrap || wrap.dataset.lazyLoadingReady === '1') return;
            wrap.dataset.lazyLoadingReady = '1';
            wrap.addEventListener('scroll', () => {
                const remaining = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight;
                if (remaining <= 160) void loadMore();
            }, { passive: true });
        });
    }

    function updateAnalyticsCacheStatus(responses) {
        const status = $('analyticsCacheStatus');
        if (!status) return;
        const entries = responses.map(item => item?.analyticsCache).filter(Boolean);
        if (!entries.length) {
            status.hidden = true;
            return;
        }
        const newest = entries.map(item => item.generatedAt).filter(Boolean).sort().at(-1);
        status.textContent = entries.every(item => item.hit)
            ? `⚡ 已读取分析缓存${newest ? ` · ${formatDateTime(newest)}` : ''}`
            : `✓ 分析已更新并缓存${newest ? ` · ${formatDateTime(newest)}` : ''}`;
        status.hidden = false;
    }

    function formatNumber(value) {
        return Number(value || 0).toLocaleString('zh-CN');
    }

    function formatDateTime(value) {
        if (!value) return '';
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? String(value).replace('T', ' ').slice(0, 19) : date.toLocaleString('zh-CN');
    }

    function formatBytes(bytes) {
        if (!bytes || bytes <= 0) return '0 B';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }

    function applyTheme(theme) {
        const pref = ['light', 'dark', 'system'].includes(theme) ? theme : 'system';
        state.theme = pref;
        try { localStorage.setItem('chat_history_theme', pref); } catch (_) {}

        const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        const isDark = pref === 'dark' || (pref === 'system' && prefersDark);

        document.documentElement.setAttribute('data-theme', pref);
        document.documentElement.classList.toggle('dark-theme', isDark);

        document.querySelectorAll('.theme-btn[data-theme]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.theme === pref);
        });
    }

    function escapeHtml(text) {
        return String(text || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function compactText(value, length = 70) {
        const text = String(value || '').replace(/\s+/g, ' ').trim();
        return text.length > length ? `${text.slice(0, length)}…` : text;
    }

    function tableCellValue(tableName, item, key) {
        if (tableName === 'people' && key === 'person_label') {
            return `${item.sender_name || '未知'} (${item.sender_id || '-'})${item.is_me ? ' （我）' : ''}`;
        }
        if (tableName === 'groups' && key === 'conversation_type') {
            return typeLabels[item.conversation_type] || item.conversation_type || '-';
        }
        if (tableName === 'groups' && key === 'top_speaker') {
            return item.top_speaker_name ? `${item.top_speaker_name}${item.top_speaker_count ? ` (${item.top_speaker_count}条)` : ''}` : '-';
        }
        if (tableName === 'groupMembers' && key === 'sender_name') {
            return `${item.sender_name || '未知'} (${item.sender_id || '-'})${item.is_me ? ' （我）' : ''}`;
        }
        if (tableName === 'groupMembers' && key === 'persona_role') {
            return personaRoleLabel(item.role_level);
        }
        const value = item[key];
        if (value === null || value === undefined || value === '') return '-';
        return String(value);
    }

    function currentPersonaStyle() {
        const style = state.groupAnalysis?.conversation?.persona_style;
        return personaStyleSeries[style] ? style : 'operations';
    }

    function personaRoleLabel(roleLevel) {
        const series = personaStyleSeries[currentPersonaStyle()] || personaStyleSeries.operations;
        return series.roles[roleLevel] || series.roles.low;
    }

    function updatePersonaStyleHeader() {
        const label = document.querySelector('[data-table-head="groupMembers"] [data-key="persona_role"] .table-head-label');
        const series = personaStyleSeries[currentPersonaStyle()];
        if (!label || !series) return;
        label.textContent = `运营角色画像 · ${series.label}`;
        label.title = state.user?.role === 'admin'
            ? '点击任一角色画像，可切换整个群组的系列风格'
            : '当前群组使用的运营角色画像系列';
    }

    function personaPendingStorageKey(conversationId) {
        const tenantId = state.user?.tenantId || 'default';
        return `chat-history-persona-style-pending:${tenantId}:${conversationId}`;
    }

    function readPendingPersonaStyle(conversationId) {
        try {
            const style = localStorage.getItem(personaPendingStorageKey(conversationId));
            return personaStyleSeries[style] ? style : '';
        } catch (_) {
            return '';
        }
    }

    function writePendingPersonaStyle(conversationId, style) {
        try {
            const key = personaPendingStorageKey(conversationId);
            if (style) localStorage.setItem(key, style);
            else localStorage.removeItem(key);
        } catch (_) { /* 本机存储不可用时仍保留当前页面选择 */ }
    }

    function setPersonaStyleStatus(message = '', kind = '') {
        const status = $('personaStyleStatus');
        if (!status) return;
        status.textContent = message;
        status.className = `persona-style-status${kind ? ` ${kind}` : ''}`;
        status.hidden = !message;
    }

    async function persistPersonaStyle(activeAnalysis, style, options = {}) {
        if (!activeAnalysis || state.personaStyleSaving) return;
        const conversationId = activeAnalysis.conversation.id;
        state.personaStyleSaving = true;
        setPersonaStyleStatus(options.retry ? '正在同步上次选择…' : '正在自动保存…', 'saving');
        try {
            const saved = await API.put(`/api/chat-history/stats/groups/${encodeURIComponent(conversationId)}/persona-style`, { personaStyle: style });
            activeAnalysis.conversation.persona_style_updated_at = saved.updatedAt || null;
            writePendingPersonaStyle(conversationId, '');
            if (state.groupAnalysis === activeAnalysis) {
                setPersonaStyleStatus(`已自动保存·${personaStyleSeries[style].label}`, 'saved');
            }
        } catch (error) {
            writePendingPersonaStyle(conversationId, style);
            if (state.groupAnalysis === activeAnalysis) {
                setPersonaStyleStatus(`已保留当前选择，待服务恢复后自动同步（${error.message || '保存失败'}）`, 'pending');
            }
        } finally {
            state.personaStyleSaving = false;
        }
    }

    async function cyclePersonaStyle() {
        if (!state.groupAnalysis || state.personaStyleSaving) return;
        const activeAnalysis = state.groupAnalysis;
        const current = currentPersonaStyle();
        const next = personaStyleKeys[(personaStyleKeys.indexOf(current) + 1) % personaStyleKeys.length];

        activeAnalysis.conversation.persona_style = next;
        state.tableViews.groupMembers.filters.delete('persona_role');
        updatePersonaStyleHeader();
        renderTable('groupMembers');
        await persistPersonaStyle(activeAnalysis, next);
    }

    function compareTableValues(left, right, type) {
        if (type === 'number') {
            const a = left === null || left === undefined ? Number.NEGATIVE_INFINITY : Number(left);
            const b = right === null || right === undefined ? Number.NEGATIVE_INFINITY : Number(right);
            return a - b;
        }
        if (type === 'date') return String(left || '').localeCompare(String(right || ''));
        return String(left || '').localeCompare(String(right || ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
    }

    function filteredAndSortedRows(tableName) {
        const view = state.tableViews[tableName];
        const head = document.querySelector(`[data-table-head="${tableName}"]`);
        const type = head?.querySelector(`[data-key="${view.sortKey}"]`)?.dataset.type || 'text';
        const rows = state.tableData[tableName].filter(item => {
            for (const [key, selected] of view.filters.entries()) {
                if (!selected.has(tableCellValue(tableName, item, key))) return false;
            }
            return true;
        });
        rows.sort((a, b) => {
            const result = compareTableValues(
                view.sortKey === 'person_label' ? tableCellValue(tableName, a, view.sortKey) : a[view.sortKey],
                view.sortKey === 'person_label' ? tableCellValue(tableName, b, view.sortKey) : b[view.sortKey],
                type
            );
            return view.sortDirection === 'asc' ? result : -result;
        });
        return rows;
    }

    function updateTableHeadState(tableName) {
        const view = state.tableViews[tableName];
        document.querySelectorAll(`[data-table-head="${tableName}"] th[data-key]`).forEach(th => {
            const sort = th.querySelector('.table-sort-btn');
            const filter = th.querySelector('.table-filter-btn');
            if (sort) {
                const active = view.sortKey === th.dataset.key;
                sort.classList.toggle('active', active);
                sort.textContent = active ? (view.sortDirection === 'asc' ? '↑' : '↓') : '↕';
                sort.title = active && view.sortDirection === 'asc' ? '当前升序，点击切换降序' : '点击排序';
            }
            filter?.classList.toggle('active', view.filters.has(th.dataset.key));
        });
    }

    function renderTable(tableName) {
        if (tableName === 'directory') renderDirectoryRows(filteredAndSortedRows(tableName));
        else if (tableName === 'groups') renderGroupRows(filteredAndSortedRows(tableName));
        else if (tableName === 'groupMembers') renderGroupMemberRows(filteredAndSortedRows(tableName));
        else renderPeopleRows(filteredAndSortedRows(tableName));
        updateTableHeadState(tableName);
    }

    function readColumnWidths() {
        try {
            const value = JSON.parse(localStorage.getItem(COLUMN_WIDTH_STORAGE_KEY) || '{}');
            return value && typeof value === 'object' ? value : {};
        } catch (_) {
            return {};
        }
    }

    function saveColumnWidth(tableName, index, width) {
        try {
            const saved = readColumnWidths();
            if (!saved[tableName]) saved[tableName] = {};
            saved[tableName][index] = Math.round(width);
            localStorage.setItem(COLUMN_WIDTH_STORAGE_KEY, JSON.stringify(saved));
        } catch (_) {}
    }

    function applyResizableTableWidth(tableName) {
        const head = document.querySelector(`[data-table-head="${tableName}"]`);
        const table = head?.closest('table');
        if (!head || !table) return;
        const widths = [...head.children].map(th => Number.parseFloat(th.style.width) || th.getBoundingClientRect().width || 100);
        table.style.width = `${Math.ceil(widths.reduce((sum, width) => sum + width, 0))}px`;
        table.style.minWidth = '100%';
        table.style.tableLayout = 'fixed';
    }

    function setupResizableTableColumns(head, tableName) {
        if (!ANALYTICS_COLUMN_WIDTHS[tableName] || head.dataset.resizableReady === '1') return;
        head.dataset.resizableReady = '1';
        head.closest('table')?.classList.add('resizable-table');
        const saved = readColumnWidths()[tableName] || {};
        [...head.children].forEach((th, index) => {
            const defaultWidth = ANALYTICS_COLUMN_WIDTHS[tableName][index] || 110;
            const minimumWidth = ANALYTICS_COLUMN_MIN_WIDTHS[tableName]?.[index] || 70;
            const initialWidth = Math.max(minimumWidth, Math.min(520, Number(saved[index]) || defaultWidth));
            th.style.width = `${initialWidth}px`;
            th.style.minWidth = `${initialWidth}px`;
            const handle = document.createElement('span');
            handle.className = 'column-resize-handle';
            handle.title = '拖动调整列宽，双击恢复默认宽度';
            handle.tabIndex = 0;
            handle.setAttribute('role', 'separator');
            handle.setAttribute('aria-orientation', 'vertical');
            handle.setAttribute('aria-label', `${th.textContent.trim() || '当前列'}：调整列宽`);
            handle.addEventListener('pointerdown', event => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.stopPropagation();
                const startX = event.clientX;
                const startWidth = th.getBoundingClientRect().width;
                document.body.classList.add('resizing-table-column');
                const move = moveEvent => {
                    const width = Math.max(minimumWidth, Math.min(520, startWidth + moveEvent.clientX - startX));
                    th.style.width = `${width}px`;
                    th.style.minWidth = `${width}px`;
                    applyResizableTableWidth(tableName);
                };
                const finish = () => {
                    document.removeEventListener('pointermove', move);
                    document.removeEventListener('pointerup', finish);
                    document.removeEventListener('pointercancel', finish);
                    document.body.classList.remove('resizing-table-column');
                    saveColumnWidth(tableName, index, Number.parseFloat(th.style.width) || defaultWidth);
                };
                document.addEventListener('pointermove', move);
                document.addEventListener('pointerup', finish, { once: true });
                document.addEventListener('pointercancel', finish, { once: true });
            });
            handle.addEventListener('dblclick', event => {
                event.preventDefault();
                event.stopPropagation();
                th.style.width = `${defaultWidth}px`;
                th.style.minWidth = `${defaultWidth}px`;
                saveColumnWidth(tableName, index, defaultWidth);
                applyResizableTableWidth(tableName);
                showToast('已恢复该列默认宽度');
            });
            handle.addEventListener('keydown', event => {
                if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                const step = event.shiftKey ? 25 : 10;
                const direction = event.key === 'ArrowRight' ? 1 : -1;
                const current = Number.parseFloat(th.style.width) || defaultWidth;
                const width = Math.max(minimumWidth, Math.min(520, current + direction * step));
                th.style.width = `${width}px`;
                th.style.minWidth = `${width}px`;
                saveColumnWidth(tableName, index, width);
                applyResizableTableWidth(tableName);
            });
            th.append(handle);
        });
        applyResizableTableWidth(tableName);
    }

    function setupConversationPaneResize() {
        const pane = document.querySelector('.conversation-pane');
        const chatView = $('view-chat');
        if (!pane || !chatView) return;

        let handle = $('conversationResizeHandle') || pane.querySelector('.conversation-resize-handle');
        if (!handle) {
            handle = document.createElement('div');
            handle.id = 'conversationResizeHandle';
            handle.className = 'conversation-resize-handle';
            handle.title = '拖动调整会话列表宽度，双击恢复默认';
            handle.tabIndex = 0;
            handle.setAttribute('role', 'separator');
            handle.setAttribute('aria-orientation', 'vertical');
            handle.setAttribute('aria-label', '调整会话列表宽度');
            pane.append(handle);
        }

        let preferred = CONVERSATION_PANE_DEFAULT_WIDTH;
        try {
            const saved = Number(localStorage.getItem(CONVERSATION_PANE_WIDTH_STORAGE_KEY));
            if (saved && !isNaN(saved)) preferred = saved;
        } catch (_) {}
        preferred = Math.max(CONVERSATION_PANE_MIN_WIDTH, Math.min(CONVERSATION_PANE_MAX_WIDTH, preferred));

        const apply = () => {
            const containerWidth = chatView.getBoundingClientRect().width || window.innerWidth;
            if (containerWidth <= 760) return;
            const detailPane = $('detailPane');
            const detailOpen = detailPane && !detailPane.hidden && containerWidth > 1100;
            const reservedRight = detailOpen ? 640 : 340;
            const max = Math.max(CONVERSATION_PANE_MIN_WIDTH, Math.min(CONVERSATION_PANE_MAX_WIDTH, containerWidth - reservedRight));
            const effective = Math.round(Math.max(CONVERSATION_PANE_MIN_WIDTH, Math.min(preferred, max)));
            document.documentElement.style.setProperty('--conv-pane-width', `${effective}px`);
            chatView.style.setProperty('--conv-pane-width', `${effective}px`);
            handle.setAttribute('aria-valuenow', String(effective));
            handle.setAttribute('aria-valuemin', String(CONVERSATION_PANE_MIN_WIDTH));
            handle.setAttribute('aria-valuemax', String(CONVERSATION_PANE_MAX_WIDTH));
        };
        applyConversationPaneWidth = apply;

        const save = width => {
            preferred = Math.max(CONVERSATION_PANE_MIN_WIDTH, Math.min(CONVERSATION_PANE_MAX_WIDTH, width));
            try {
                localStorage.setItem(CONVERSATION_PANE_WIDTH_STORAGE_KEY, String(preferred));
            } catch (_) {}
            apply();
        };

        handle.addEventListener('pointerdown', event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            const startX = event.clientX;
            const startWidth = pane.getBoundingClientRect().width;
            document.body.classList.add('is-resizing-pane');
            pane.classList.add('is-resizing');

            const move = moveEvent => {
                const width = startWidth + (moveEvent.clientX - startX);
                save(width);
            };

            const finish = () => {
                document.removeEventListener('pointermove', move);
                document.removeEventListener('pointerup', finish);
                document.removeEventListener('pointercancel', finish);
                document.body.classList.remove('is-resizing-pane');
                pane.classList.remove('is-resizing');
            };

            document.addEventListener('pointermove', move);
            document.addEventListener('pointerup', finish, { once: true });
            document.addEventListener('pointercancel', finish, { once: true });
        });

        handle.addEventListener('dblclick', event => {
            event.preventDefault();
            event.stopPropagation();
            save(CONVERSATION_PANE_DEFAULT_WIDTH);
            showToast('已恢复会话列表默认宽度');
        });

        handle.addEventListener('keydown', event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            const step = event.shiftKey ? 32 : 16;
            const current = pane.getBoundingClientRect().width || preferred;
            if (event.key === 'Home') {
                save(CONVERSATION_PANE_DEFAULT_WIDTH);
            } else if (event.key === 'End') {
                save(CONVERSATION_PANE_MAX_WIDTH);
            } else if (event.key === 'ArrowRight') {
                save(current + step);
            } else if (event.key === 'ArrowLeft') {
                save(current - step);
            }
        });

        const detailPane = $('detailPane');
        if (detailPane) {
            try {
                const mutObserver = new MutationObserver(apply);
                mutObserver.observe(detailPane, { attributes: true, attributeFilter: ['hidden'] });
            } catch (_) {}
        }

        try {
            const observer = new ResizeObserver(apply);
            observer.observe(chatView);
        } catch (_) {
            window.addEventListener('resize', apply);
        }

        apply();
    }

    function closeTableFilterPopover() {
        $('tableFilterPopover').hidden = true;
        state.activeTableFilter = null;
    }

    function renderTableFilterOptions(search = '') {
        const active = state.activeTableFilter;
        if (!active) return;
        const query = String(search || '').trim().toLocaleLowerCase();
        const host = $('tableFilterOptions');
        host.replaceChildren();
        active.values.filter(value => !query || value.toLocaleLowerCase().includes(query)).forEach(value => {
            const label = document.createElement('label');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = value;
            checkbox.checked = active.selected.has(value);
            checkbox.addEventListener('change', () => checkbox.checked ? active.selected.add(value) : active.selected.delete(value));
            const text = document.createElement('span');
            text.textContent = value;
            label.append(checkbox, text);
            host.append(label);
        });
    }

    function openTableFilterPopover(tableName, key, title, anchor) {
        const values = [...new Set(state.tableData[tableName].map(item => tableCellValue(tableName, item, key)))]
            .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' }));
        const current = state.tableViews[tableName].filters.get(key);
        const hasFilter = state.tableViews[tableName].filters.has(key);
        state.activeTableFilter = { tableName, key, values, selected: new Set(hasFilter ? current : values) };
        $('tableFilterTitle').textContent = `${title}筛选`;
        $('tableFilterSearch').value = '';
        renderTableFilterOptions();
        const popover = $('tableFilterPopover');
        popover.hidden = false;
        const rect = anchor.getBoundingClientRect();
        const left = Math.min(window.innerWidth - 292, Math.max(8, rect.left - 120));
        const top = Math.min(window.innerHeight - 390, rect.bottom + 6);
        popover.style.left = `${left}px`;
        popover.style.top = `${Math.max(8, top)}px`;
    }

    function setupInteractiveTableHeads() {
        document.querySelectorAll('[data-table-head]').forEach(head => {
            const tableName = head.dataset.tableHead;
            head.querySelectorAll('th[data-key]').forEach(th => {
                const title = th.textContent.trim();
                th.replaceChildren();
                const label = document.createElement('span');
                label.className = 'table-head-label';
                label.textContent = title;
                const actions = document.createElement('span');
                actions.className = 'table-head-actions';
                const sort = document.createElement('button');
                sort.type = 'button';
                sort.className = 'table-head-btn table-sort-btn';
                sort.textContent = '↕';
                sort.addEventListener('click', () => {
                    const view = state.tableViews[tableName];
                    if (view.sortKey === th.dataset.key) view.sortDirection = view.sortDirection === 'asc' ? 'desc' : 'asc';
                    else {
                        view.sortKey = th.dataset.key;
                        view.sortDirection = th.dataset.type === 'text' || !th.dataset.type ? 'asc' : 'desc';
                    }
                    renderTable(tableName);
                });
                const filter = document.createElement('button');
                filter.type = 'button';
                filter.className = 'table-head-btn table-filter-btn';
                filter.textContent = '⌄';
                filter.title = '单选或多选过滤';
                filter.addEventListener('click', () => openTableFilterPopover(tableName, th.dataset.key, title, filter));
                actions.append(sort, filter);
                th.append(label, actions);
            });
            setupResizableTableColumns(head, tableName);
            updateTableHeadState(tableName);
        });
    }

    function shortTime(value) {
        if (!value) return '';
        const today = new Date().toISOString().slice(0, 10);
        return value.slice(0, 10) === today ? value.slice(11, 16) : value.slice(5, 16);
    }

    function dayLabel(value) {
        const day = String(value || '').slice(0, 10);
        const today = new Date();
        const yesterday = new Date(Date.now() - 86400000);
        const local = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        if (day === local(today)) return '今天';
        if (day === local(yesterday)) return '昨天';
        return day;
    }

    // 把文本里的网址变成新页面打开的链接，其余片段交给 appendPlain（高亮 / 表情转换）
    const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"'`\u2018-\u201f\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+/gi;
    function makeLink(url) {
        const link = document.createElement('a');
        link.className = 'msg-link';
        link.href = /^https?:/i.test(url) ? url : `https://${url}`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = '在新页面打开';
        return link;
    }
    function trimUrl(raw) {
        let url = raw;
        while (/[.,;:!?\])}]$/.test(url)) {
            // 网址自带的成对括号保留，例如维基百科 /Foo_(bar)
            if (url.endsWith(')') && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) break;
            url = url.slice(0, -1);
        }
        return url;
    }
    function appendLinkified(parent, value, keyword, plain = text => text) {
        const text = String(value || '');
        let cursor = 0;
        const appendText = part => {
            if (!part) return;
            if (!keyword) return parent.append(document.createTextNode(plain(part)));
            appendMarks(parent, part, keyword);
        };
        for (const match of text.matchAll(URL_PATTERN)) {
            const url = trimUrl(match[0]);
            if (!/^(?:https?:\/\/[^/]|www\.[^.]+\.)/i.test(url)) continue;
            appendText(text.slice(cursor, match.index));
            const link = makeLink(url);
            appendMarks(link, url, keyword);
            parent.append(link);
            cursor = match.index + url.length;
        }
        appendText(text.slice(cursor));
    }

    function appendMarks(parent, value, keyword) {
        const text = String(value || '');
        if (!keyword) {
            parent.append(document.createTextNode(text));
            return;
        }
        const needle = String(keyword).toLowerCase();
        let cursor = 0;
        while (cursor < text.length) {
            const index = text.toLowerCase().indexOf(needle, cursor);
            if (index < 0) {
                parent.append(document.createTextNode(text.slice(cursor)));
                break;
            }
            if (index > cursor) parent.append(document.createTextNode(text.slice(cursor, index)));
            const mark = document.createElement('mark');
            mark.textContent = text.slice(index, index + needle.length);
            parent.append(mark);
            cursor = index + needle.length;
        }
    }

    function queryString(params) {
        const search = new URLSearchParams();
        Object.entries(params || {}).forEach(([key, value]) => {
            if (value !== undefined && value !== null && value !== '') search.set(key, value);
        });
        return search.toString();
    }

    async function apiUpload(path, formData) {
        const headers = {};
        const token = localStorage.getItem('tools_token');
        if (token) headers.Authorization = `Bearer ${token}`;
        const response = await fetch(withDataset(path), { method: 'POST', headers, body: formData });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
        return body;
    }

    function switchView(name) {
        exitCardFullscreen();
        state.activeView = name;
        document.querySelectorAll('.top-tab').forEach(button => button.classList.toggle('active', button.dataset.view === name));
        document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === `view-${name}`));
        if (name === 'chat') {
            applyConversationPaneWidth?.();
        }
        if (name === 'analytics') void loadStats();
        if (name === 'manage' && state.user && state.user.role === 'admin') {
            loadSources();
            loadParserRules();
        }
    }

    function conversationFilters() {
        return {
            q: $('conversationQuery').value.trim(),
            type: $('conversationType').value,
            unread: state.unreadOnly ? '1' : '',
            pinned: state.pinnedOnly ? '1' : '',
            limit: 40,
            offset: state.conversationOffset
        };
    }

    async function fetchConversationData(id, focusId = null) {
        const [conversation, messages] = await Promise.all([
            API.get(`/api/chat-history/conversations/${encodeURIComponent(id)}`),
            API.get(`/api/chat-history/conversations/${encodeURIComponent(id)}/messages?${focusId ? `around=${focusId}` : 'limit=80'}`)
        ]);
        const payload = {
            conversation,
            messages: messages.items || [],
            nextBefore: messages.nextBefore,
            hasMore: Boolean(messages.hasMore),
            fetchedAt: Date.now()
        };
        state.conversationCache.set(id, payload);
        return payload;
    }

    async function preloadConversations(conversations) {
        if (preloadRunning || !Array.isArray(conversations) || !conversations.length) return;
        preloadRunning = true;
        const queue = conversations.slice(0, 15);
        for (const item of queue) {
            if (!state.conversationCache.has(item.id)) {
                try {
                    await fetchConversationData(item.id);
                } catch (_err) { /* ignore preload error */ }
                await new Promise(resolve => setTimeout(resolve, 30));
            }
        }
        preloadRunning = false;
    }

    async function loadConversations(reset = true) {
        if (reset) state.conversationOffset = 0;
        const data = await API.get(`/api/chat-history/conversations?${queryString(conversationFilters())}`);
        state.settings.mySenderId = data.mySenderId || state.settings.mySenderId;
        state.conversations = reset ? data.items : state.conversations.concat(data.items);
        state.conversationTotal = data.total;
        state.conversationOffset = state.conversations.length;
        renderConversations();
    }

    function createConversationElement(item, index = -1, { animate = true } = {}) {
        const button = document.createElement('button');
        const isActive = state.activeConversation && state.activeConversation.id === item.id;
        button.className = `conversation-item${isActive ? ' active' : ''}${animate ? '' : ' is-patched'}`;
        button.dataset.id = item.id;
        button.type = 'button';
        const avatar = makeAvatar(item.display_name, wechatUsername(item.relative_path), 'conv-avatar');
        if (animate && index >= 0 && index < 24) button.style.setProperty('--i', index);
        const body = document.createElement('span');
        body.className = 'conv-body';
        const top = document.createElement('span');
        top.className = 'conv-top';
        const name = document.createElement('span');
        name.className = 'conv-name';
        name.textContent = `${item.pinned ? '📌 ' : ''}${item.display_name}`;
        const time = document.createElement('span');
        time.className = 'conv-time';
        time.textContent = shortTime(item.last_message_time);
        top.append(name, time);
        const bottom = document.createElement('span');
        bottom.className = 'conv-bottom';
        const preview = document.createElement('span');
        preview.className = 'conv-preview';
        preview.textContent = compactText(item.last_message || '暂无消息');
        const type = document.createElement('span');
        type.className = 'type-dot';
        type.textContent = typeLabels[item.conversation_type] || '其他';
        bottom.append(preview, type);
        if (!isActive && Number(item.unread_count) > 0) {
            const badge = document.createElement('span');
            badge.className = 'badge';
            badge.textContent = Number(item.unread_count) > 99 ? '99+' : item.unread_count;
            bottom.append(badge);
        }
        body.append(top, bottom);
        button.append(avatar, body);
        button.addEventListener('click', () => openConversation(item.id));
        button.addEventListener('mouseenter', () => {
            if (!state.conversationCache.has(item.id)) {
                fetchConversationData(item.id).catch(() => {});
            }
        });
        return button;
    }

    function updateConversationRowDom(button, item, prevItem = null) {
        if (!button || !item) return false;
        const isActive = Boolean(state.activeConversation && state.activeConversation.id === item.id);
        button.classList.add('is-patched');
        button.classList.toggle('active', isActive);
        const nextName = `${item.pinned ? '📌 ' : ''}${item.display_name}`;
        const nameEl = button.querySelector('.conv-name');
        if (nameEl && nameEl.textContent !== nextName) nameEl.textContent = nextName;
        const nextTime = shortTime(item.last_message_time);
        const timeEl = button.querySelector('.conv-time');
        if (timeEl && timeEl.textContent !== nextTime) timeEl.textContent = nextTime;
        const nextPreview = compactText(item.last_message || '暂无消息');
        const previewEl = button.querySelector('.conv-preview');
        if (previewEl && previewEl.textContent !== nextPreview) previewEl.textContent = nextPreview;
        const nextType = typeLabels[item.conversation_type] || '其他';
        const typeEl = button.querySelector('.type-dot');
        if (typeEl && typeEl.textContent !== nextType) typeEl.textContent = nextType;

        const bottom = button.querySelector('.conv-bottom');
        const unread = isActive ? 0 : Number(item.unread_count || 0);
        const prevUnread = prevItem ? Number(prevItem.unread_count || 0) : 0;
        let badge = bottom?.querySelector('.badge');
        if (unread > 0) {
            const label = unread > 99 ? '99+' : String(unread);
            if (!badge) {
                badge = document.createElement('span');
                badge.className = 'badge pop';
                badge.textContent = label;
                bottom?.append(badge);
            } else if (badge.textContent !== label) {
                badge.textContent = label;
                badge.classList.remove('pop');
                void badge.offsetWidth;
                badge.classList.add('pop');
            }
        } else if (badge) {
            badge.remove();
        }
        const changed = Boolean(prevItem && (
            prevItem.last_message_time !== item.last_message_time
            || prevItem.last_message !== item.last_message
            || unread > prevUnread
        ));
        if (changed) {
            button.classList.remove('conv-fresh-pulse');
            void button.offsetWidth;
            button.classList.add('conv-fresh-pulse');
            setTimeout(() => button.classList.remove('conv-fresh-pulse'), 1000);
        }
        return changed;
    }

    function patchConversationRow(id, patch) {
        const idx = state.conversations.findIndex(c => c.id === id);
        if (idx < 0) return;
        const prev = { ...state.conversations[idx] };
        const next = Object.assign(state.conversations[idx], patch);
        const host = $('conversationList');
        const el = host?.querySelector(`.conversation-item[data-id="${CSS.escape(id)}"]`);
        if (el) updateConversationRowDom(el, next, prev);
    }

    function renderConversations() {
        const host = $('conversationList');
        host.replaceChildren();
        if (!state.conversations.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-state';
            empty.innerHTML = '<span>🗂️</span><h2>暂无会话</h2><p>调整筛选条件或导入聊天记录。</p>';
            host.append(empty);
        }
        state.conversations.forEach((item, index) => {
            host.append(createConversationElement(item, index, { animate: true }));
        });
        const hasMoreConvs = state.conversations.length < state.conversationTotal;
        $('loadMoreConversations').hidden = !hasMoreConvs;
        if (hasMoreConvs) {
            $('loadMoreConversations').textContent = `加载更多会话 (${state.conversations.length} / ${state.conversationTotal})`;
        }
        preloadConversations(state.conversations);
    }

    // 定时同步时原地差量更新会话列表：保留既有 DOM 与头像不重载，仅平滑移动与高亮有新消息的会话（FLIP 位移）
    async function loadConversationsIncremental() {
        const filters = { ...conversationFilters(), offset: 0, limit: Math.max(40, Math.min(120, state.conversations.length || 40)) };
        const data = await API.get(`/api/chat-history/conversations?${queryString(filters)}`);
        state.settings.mySenderId = data.mySenderId || state.settings.mySenderId;
        const freshItems = Array.isArray(data.items) ? data.items : [];
        const prevMap = new Map(state.conversations.map(item => [item.id, item]));
        const host = $('conversationList');
        const existingEls = new Map();
        host.querySelectorAll('.conversation-item[data-id]').forEach(el => existingEls.set(el.dataset.id, el));

        if (!existingEls.size || !freshItems.length) {
            state.conversations = freshItems;
            state.conversationTotal = data.total;
            state.conversationOffset = freshItems.length;
            renderConversations();
            return freshItems;
        }

        // 记录移动前的纵向坐标用于 FLIP 丝滑重排动画
        const beforeTop = new Map();
        existingEls.forEach((el, id) => beforeTop.set(id, el.getBoundingClientRect().top));

        const keepIds = new Set(freshItems.map(item => item.id));
        if (state.conversations.length <= filters.limit) {
            existingEls.forEach((el, id) => {
                if (!keepIds.has(id)) el.remove();
            });
        }
        const emptyEl = host.querySelector(':scope > .empty-state');
        if (emptyEl) emptyEl.remove();

        const movedEls = [];
        freshItems.forEach((item, index) => {
            const prevItem = prevMap.get(item.id) || null;
            let el = existingEls.get(item.id);
            if (el) {
                updateConversationRowDom(el, item, prevItem);
            } else {
                el = createConversationElement(item, -1, { animate: false });
                el.classList.add('conv-new-in');
                setTimeout(() => el.classList.remove('conv-new-in'), 450);
            }
            const currentAtIndex = host.children[index];
            if (currentAtIndex !== el) {
                host.insertBefore(el, currentAtIndex || null);
                if (beforeTop.has(item.id)) movedEls.push({ el, prevTop: beforeTop.get(item.id) });
            }
        });

        // FLIP 过渡：让收到新消息上浮的会话行平滑滑到新位置
        if (movedEls.length && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
            movedEls.forEach(({ el, prevTop }) => {
                const deltaY = prevTop - el.getBoundingClientRect().top;
                if (Math.abs(deltaY) < 1 || Math.abs(deltaY) > 900) return;
                el.style.transition = 'none';
                el.style.transform = `translateY(${deltaY}px)`;
                void el.offsetHeight;
                el.style.transition = 'transform .32s cubic-bezier(.22,1,.36,1)';
                el.style.transform = '';
                setTimeout(() => {
                    el.style.transition = '';
                    el.style.transform = '';
                }, 360);
            });
        }

        state.conversations = freshItems;
        state.conversationTotal = data.total;
        state.conversationOffset = freshItems.length;
        const hasMoreConvs = state.conversations.length < state.conversationTotal;
        $('loadMoreConversations').hidden = !hasMoreConvs;
        if (hasMoreConvs) {
            $('loadMoreConversations').textContent = `加载更多会话 (${state.conversations.length} / ${state.conversationTotal})`;
        }
        return freshItems;
    }

    function updateJumpLatestButton() {
        const btn = $('jumpToLatest');
        const scroller = $('messageScroller');
        if (!btn || !scroller) return;
        const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
        if (distance < 80) state.unreadIncomingCount = 0;
        const hasUnread = state.unreadIncomingCount > 0 && distance >= 80;
        btn.classList.toggle('has-unread', hasUnread);
        btn.classList.toggle('show', hasUnread || distance > 700);
        btn.textContent = hasUnread ? `↓ ${state.unreadIncomingCount} 条新消息` : '↓';
    }

    function applyConversationData(data, id, focusId, fromSearch, updateScroll = true) {
        const { conversation, messages, hasMore, nextBefore } = data;
        state.activeConversation = conversation;
        state.messages = messages;
        state.nextBefore = nextBefore;
        state.unreadIncomingCount = 0;
        $('chatEmpty').hidden = true;
        $('chatWorkspace').hidden = false;
        document.body.classList.add('has-chat');
        $('chatName').textContent = conversation.display_name;
        if ($('chatAvatar').dataset.for !== conversation.id) {
            $('chatAvatar').dataset.for = conversation.id;
            $('chatAvatar').replaceChildren(makeAvatar(conversation.display_name, wechatUsername(conversation.relative_path), 'fill'));
        }
        $('chatMeta').textContent = `${typeLabels[conversation.conversation_type] || '其他'} · ${formatNumber(conversation.message_count)} 条消息 · ${formatNumber(conversation.participant_count)} 人`;
        $('pinButton').classList.toggle('active', Boolean(conversation.pinned));
        $('loadOlderMessages').hidden = !hasMore;
        reconcilePendingWechatMessages(id, messages);
        renderMessages(state.messages, fromSearch && state.lastSearch ? state.lastSearch.keyword : '', focusId);
        if (updateScroll && !focusId) playMessageEntrance();
        renderConversationDetail(conversation);
        updateWechatComposer();
        document.querySelectorAll('.conversation-item').forEach(el => {
            const isTarget = el.dataset.id === id;
            el.classList.toggle('active', isTarget);
            if (isTarget) {
                const badge = el.querySelector('.badge');
                if (badge) badge.remove();
            }
        });

        if (updateScroll) {
            const scroller = $('messageScroller');
            requestAnimationFrame(() => {
                if (focusId) {
                    const target = document.querySelector(`[data-message-id="${focusId}"]`);
                    if (target && scroller) {
                        const scrollerRect = scroller.getBoundingClientRect();
                        const targetRect = target.getBoundingClientRect();
                        const delta = (targetRect.top - scrollerRect.top) - (scrollerRect.height / 2) + (targetRect.height / 2);
                        scroller.scrollTop += delta;
                    }
                } else {
                    const saved = localStorage.getItem(`chat-history-scroll:${id}`);
                    scroller.scrollTop = saved === null ? scroller.scrollHeight : Number(saved);
                }
                updateJumpLatestButton();
            });
        }
    }

    async function openConversation(id, focusId = null, fromSearch = false) {
        if (state.activeConversation && state.activeConversation.id !== id) {
            localStorage.setItem(`chat-history-scroll:${state.activeConversation.id}`, String($('messageScroller').scrollTop));
            const composerInput = $('wechatComposerInput');
            if (composerInput) state.drafts.set(state.activeConversation.id, composerInput.value);
            closeWechatEmojiPopover();
            state.chatHits = [];
            $('chatSearch').value = '';
            if ($('clearChatInputBtn')) $('clearChatInputBtn').hidden = true;
            $('chatHitNav').hidden = true;
            $('clearChatSearch').hidden = true;
        }
        if (fromSearch && state.lastSearch) {
            $('searchReturnBanner').hidden = false;
            $('chatBackToSearch').hidden = false;
            const kw = state.lastSearch.keyword ? `“${state.lastSearch.keyword}”` : '当前搜索条件';
            $('searchReturnText').textContent = `正在查看搜索结果关联消息 · 关键词：${kw} · 第 ${state.lastSearch.page} 页 · 共 ${formatNumber(state.lastSearch.total)} 条匹配`;
        } else if (!fromSearch) {
            $('searchReturnBanner').hidden = true;
            $('chatBackToSearch').hidden = true;
        }

        const convSummary = state.conversations.find(c => c.id === id);
        if (convSummary) {
            state.activeConversation = { ...convSummary };
            if (Number(convSummary.unread_count) > 0) {
                convSummary.unread_count = 0;
            }
        }

        // Immediately remove unread badge and highlight active item in sidebar
        document.querySelectorAll('.conversation-item').forEach(el => {
            const isTarget = el.dataset.id === id;
            el.classList.toggle('active', isTarget);
            if (isTarget) {
                const badge = el.querySelector('.badge');
                if (badge) badge.remove();
            }
        });

        // Fire mark-as-read to backend API
        API.put(`/api/chat-history/conversations/${encodeURIComponent(id)}/read`, {}).catch(() => {});

        const cached = !focusId ? state.conversationCache.get(id) : null;
        if (cached) {
            applyConversationData(cached, id, focusId, fromSearch);
            if (Date.now() - cached.fetchedAt > 20000) {
                fetchConversationData(id).then(fresh => {
                    if (state.activeConversation && state.activeConversation.id === id && !focusId) {
                        applyConversationIncremental(fresh, id);
                    }
                }).catch(() => {});
            }
        } else {
            $('chatEmpty').hidden = true;
            $('chatWorkspace').hidden = false;
            document.body.classList.add('has-chat');
            if (convSummary) {
                $('chatName').textContent = convSummary.display_name;
                $('chatAvatar').dataset.for = convSummary.id;
                $('chatAvatar').replaceChildren(makeAvatar(convSummary.display_name, wechatUsername(convSummary.relative_path), 'fill'));
                $('chatMeta').textContent = `${typeLabels[convSummary.conversation_type] || '其他'} · ${formatNumber(convSummary.message_count)} 条消息`;
                updateWechatComposer();
            }
            try {
                const data = await fetchConversationData(id, focusId);
                applyConversationData(data, id, focusId, fromSearch);
            } catch (error) {
                showToast(error.message, true);
            }
        }
    }

    // ---------- 头像、表情、消息分组 ----------
    const WECHAT_EMOJI = {
        微笑: '🙂', 撇嘴: '😕', 色: '😍', 发呆: '😳', 得意: '😎', 流泪: '😭', 害羞: '😊', 闭嘴: '🤐', 睡: '😴', 大哭: '😭',
        尴尬: '😅', 发怒: '😡', 调皮: '😜', 呲牙: '😁', 惊讶: '😲', 难过: '🙁', 囧: '😓', 抓狂: '😫', 吐: '🤮', 偷笑: '🤭',
        愉快: '😊', 白眼: '🙄', 傲慢: '😤', 困: '😪', 惊恐: '😱', 憨笑: '😄', 悠闲: '😌', 咒骂: '🤬', 疑问: '❓', 嘘: '🤫',
        晕: '😵', 衰: '😩', 骷髅: '💀', 敲打: '🔨', 再见: '👋', 擦汗: '😓', 抠鼻: '🤏', 鼓掌: '👏', 坏笑: '😏', 右哼哼: '😤',
        鄙视: '😒', 委屈: '🥺', 快哭了: '🥲', 阴险: '😈', 亲亲: '😘', 可怜: '🥺', 笑脸: '😄', 生病: '😷', 脸红: '😳', 破涕为笑: '😂',
        恐惧: '😨', 失望: '😞', 无语: '😑', 嘿哈: '🤗', 捂脸: '🤦', 奸笑: '😏', 机智: '🤓', 皱眉: '😟', 耶: '✌️', 吃瓜: '🍉',
        加油: '💪', 汗: '😓', 天啊: '😱', Emm: '🤔', 社会社会: '😎', 旺柴: '🐶', 好的: '👌', 打脸: '🤕', 哇: '🤩', 翻白眼: '🙄',
        666: '👍', 让我看看: '👀', 叹气: '😮‍💨', 苦涩: '😣', 裂开: '💔', 嘴唇: '💋', 爱心: '❤️', 心碎: '💔', 拥抱: '🤗', 强: '👍',
        弱: '👎', 握手: '🤝', 胜利: '✌️', 抱拳: '🙏', 勾引: '👉', 拳头: '👊', OK: '👌', 合十: '🙏', 啤酒: '🍺', 咖啡: '☕',
        蛋糕: '🎂', 玫瑰: '🌹', 凋谢: '🥀', 菜刀: '🔪', 炸弹: '💣', 便便: '💩', 月亮: '🌙', 太阳: '☀️', 庆祝: '🎉', 礼物: '🎁',
        红包: '🧧', 發: '🀄', 福: '🧧', 烟花: '🎆', 爆竹: '🧨', 猪头: '🐷', 跳跳: '💃', 发抖: '🥶', 转圈: '💫', 好笑: '🤣', 叹: '😮‍💨'
    };
    function emojify(text) {
        return String(text || '').replace(/\[([^[\]\n]{1,4})\]/g, (match, key) => WECHAT_EMOJI[key] || match);
    }
    function hueOf(text) {
        let hash = 0;
        for (const char of String(text || '?')) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
        return hash % 360;
    }
    function wechatUsername(value) {
        const match = String(value || '').match(/^(?:wechat\/)?([A-Za-z0-9_@.-]{2,80})$/);
        return match ? match[1] : '';
    }
    function makeAvatar(name, username, extraClass = '') {
        const el = document.createElement('span');
        el.className = `ava ${extraClass}`.trim();
        el.style.setProperty('--h', hueOf(username || name));
        el.textContent = (String(name || '?').trim() || '?').slice(0, 1).toUpperCase();
        if (dataset === 'wechat' && username) {
            const img = new Image();
            img.alt = '';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.onload = () => el.classList.add('has-img');
            img.onerror = () => img.remove();
            img.src = withDataset(`/api/chat-history/media/avatar?u=${encodeURIComponent(username)}`);
            el.append(img);
        }
        return el;
    }
    function minutesOf(value) {
        const time = Date.parse(String(value || '').replace(' ', 'T'));
        return Number.isFinite(time) ? time / 60000 : NaN;
    }
    function mediaKindOf(item) {
        if (dataset !== 'wechat' || !/^wechat:message_\d+\.db\//.test(String(item.stable_key || ''))) return null;
        const content = String(item.content || '');
        if (content === '[图片]') return { kind: 'image' };
        if (content === '[视频]') return { kind: 'video' };
        let match = content.match(/^\[语音(?:，约 ([\d.]+) 秒)?\]$/);
        if (match) return { kind: 'voice', seconds: match[1] ? Number(match[1]) : null };
        match = content.match(/^\[文件\] ([\s\S]+)$/);
        if (match) return { kind: 'file', name: match[1].trim() };
        if (/^\[链接(?:\/文件)?\]/.test(content)) return { kind: 'link' };
        return null;
    }
    function isSystemMessage(item) {
        return item.sender_name === '系统消息' || /^\[系统消息\]/.test(String(item.content || ''));
    }

    function createMessageRow(item, { isGroup = false, continued = false, nextContinues = false, keyword = '', focusId = null } = {}) {
        if (isSystemMessage(item)) {
            const row = document.createElement('div');
            row.className = 'message-row system';
            row.dataset.messageId = item.id;
            const pill = document.createElement('span');
            pill.className = 'system-pill';
            appendMarks(pill, String(item.content || '').replace(/^\[系统消息\]\s*/, ''), keyword);
            row.append(pill);
            return row;
        }
        const mine = state.settings.mySenderId && String(item.sender_id) === String(state.settings.mySenderId);
        const row = document.createElement('div');
        row.className = `message-row ${mine ? 'mine' : 'other'}${continued ? ' cont' : ' first'}${nextContinues ? '' : ' tail'}`;
        row.dataset.messageId = item.id;
        const slot = document.createElement('div');
        slot.className = 'ava-slot';
        if (!continued) slot.append(makeAvatar(mine ? '我' : (item.sender_name || item.sender_id), wechatUsername(item.sender_id)));
        const column = document.createElement('div');
        column.className = 'msg-col';
        if (!continued) {
            const meta = document.createElement('div');
            meta.className = 'message-meta';
            const timeText = String(item.message_time || '').slice(11, 16);
            if (isGroup && !mine) {
                const name = document.createElement('b');
                name.textContent = item.sender_name || item.sender_id || '未知';
                meta.append(name, document.createTextNode(` ${timeText}`));
            } else {
                meta.textContent = timeText;
            }
            column.append(meta);
        }
        const wrap = document.createElement('div');
        wrap.className = 'bubble-wrap';
        wrap.title = String(item.message_time || '');
        const media = mediaKindOf(item);
        const bubble = document.createElement('div');
        bubble.className = 'bubble';
        if (media && media.kind === 'link') {
            // 分享卡片：先显示标题，取到网址后变成可点击；取不到（引用、视频号等）保持普通文字
            const card = document.createElement('span');
            card.className = 'media-card kind-link';
            card.dataset.mediaKey = item.stable_key;
            card.dataset.mediaKind = 'link';
            appendLinkified(card, item.content, keyword, emojify);
            bubble.append(card);
        } else if (media) {
            bubble.classList.add('media-bubble', `media-${media.kind}`);
            bubble.append(buildMediaCard(item, media));
        } else if (keyword) {
            appendLinkified(bubble, item.content, keyword);
        } else {
            const text = emojify(item.content);
            appendLinkified(bubble, item.content, '', emojify);
            if (/^\s*(\p{Extended_Pictographic}|‍|️|\s){1,8}$/u.test(text)) bubble.classList.add('emoji-only');
        }
        if (Number(item.id) === Number(focusId)) bubble.classList.add('focus-hit');
        bubble.addEventListener('contextmenu', async event => {
            event.preventDefault();
            try {
                await navigator.clipboard.writeText(item.content || '');
                showToast('已复制消息');
            } catch (_error) {
                showToast('复制失败', true);
            }
        });
        const favorite = document.createElement('button');
        favorite.className = `favorite-btn${item.favorite ? ' active' : ''}`;
        favorite.textContent = item.favorite ? '★' : '☆';
        favorite.title = item.favorite ? '取消收藏' : '收藏';
        favorite.addEventListener('click', async () => {
            const nextFavorite = !Boolean(item.favorite);
            try {
                await API.put(`/api/chat-history/favorites/${encodeURIComponent(item.stable_key)}`, { favorite: nextFavorite });
                item.favorite = nextFavorite ? 1 : 0;
                favorite.classList.toggle('active', nextFavorite);
                favorite.textContent = nextFavorite ? '★' : '☆';
                favorite.classList.remove('pop');
                void favorite.offsetWidth;
                favorite.classList.add('pop');
            } catch (error) { showToast(error.message, true); }
        });
        wrap.append(bubble, favorite);
        column.append(wrap);
        row.append(slot, column);
        return row;
    }

    function renderMessages(items, keyword = '', focusId = null) {
        const host = $('messageList');
        host.replaceChildren();
        const isGroup = state.activeConversation && state.activeConversation.conversation_type !== 'single';
        let lastDay = '';
        let prev = null;
        items.forEach((item, index) => {
            const day = String(item.message_time || '').slice(0, 10);
            if (day !== lastDay) {
                const separator = document.createElement('div');
                separator.className = 'date-sep';
                const label = document.createElement('span');
                label.textContent = dayLabel(item.message_time);
                separator.append(label);
                host.append(separator);
                lastDay = day;
                prev = null;
            }
            if (isSystemMessage(item)) {
                host.append(createMessageRow(item, { isGroup, keyword, focusId }));
                prev = null;
                return;
            }
            const senderKey = `${item.sender_id || ''}|${item.sender_name || ''}`;
            const continued = prev && prev.senderKey === senderKey && minutesOf(item.message_time) - prev.minutes <= 3;
            const next = items[index + 1];
            const nextContinues = next && !isSystemMessage(next) && String(next.message_time || '').slice(0, 10) === day
                && `${next.sender_id || ''}|${next.sender_name || ''}` === senderKey && minutesOf(next.message_time) - minutesOf(item.message_time) <= 3;
            host.append(createMessageRow(item, { isGroup, continued, nextContinues, keyword, focusId }));
            prev = { senderKey, minutes: minutesOf(item.message_time) };
        });
        if (!items.length && !(dataset === 'wechat' && !keyword && state.activeConversation && (state.pendingMessages.get(state.activeConversation.id) || []).length)) {
            const empty = document.createElement('div');
            empty.className = 'empty-state';
            empty.innerHTML = '<span>🔎</span><h2>没有匹配的消息</h2>';
            host.append(empty);
        }
        if (dataset === 'wechat' && !keyword && !focusId && state.activeConversation) {
            appendPendingWechatMessages(host, state.activeConversation.id);
        }
        observeMediaCards(host);
    }

    // 增量向当前会话尾部追加新消息：不动已有 DOM / 媒体 / 音频播放 / 滚动位置，仅给新增气泡播放丝滑入场动画
    function applyConversationIncremental(fresh, id) {
        if (!fresh || !state.activeConversation || state.activeConversation.id !== id) return 0;
        const { conversation, messages } = fresh;
        const incoming = Array.isArray(messages) ? messages : [];
        const existingKeys = new Set();
        state.messages.forEach(m => {
            if (m.id != null) existingKeys.add(`id:${m.id}`);
            if (m.stable_key) existingKeys.add(`k:${m.stable_key}`);
        });

        const newMessages = incoming.filter(m =>
            !(m.id != null && existingKeys.has(`id:${m.id}`))
            && !(m.stable_key && existingKeys.has(`k:${m.stable_key}`))
        );

        // 仅更新会话元信息（计数、最新消息时间），不动头像/标题/输入框
        if (conversation) {
            state.activeConversation = { ...state.activeConversation, ...conversation };
            $('chatMeta').textContent = `${typeLabels[conversation.conversation_type] || '其他'} · ${formatNumber(conversation.message_count)} 条消息 · ${formatNumber(conversation.participant_count)} 人`;
            if (!$('detailPane').hidden) renderConversationDetail(state.activeConversation);
        }
        if (!newMessages.length) {
            // 仍检查一次是否有已发出的乐观消息可平滑衔接
            const reconciled = reconcilePendingWechatMessages(id, incoming);
            if (reconciled.length) {
                reconciled.forEach(p => document.querySelector(`.message-row[data-pending-id="${CSS.escape(p.id)}"]`)?.remove());
            }
            return 0;
        }

        // 若新消息完全早于当前末尾（非尾部增量），安全回退并保持滚动位置
        const lastExisting = state.messages[state.messages.length - 1] || null;
        const host = $('messageList');
        const emptyEl = host.querySelector(':scope > .empty-state');
        if (emptyEl) emptyEl.remove();

        const scroller = $('messageScroller');
        const wasNearBottom = scroller ? (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140) : true;
        const isGroup = state.activeConversation.conversation_type !== 'single';

        let lastDay = lastExisting ? String(lastExisting.message_time || '').slice(0, 10) : '';
        let prev = lastExisting && !isSystemMessage(lastExisting)
            ? { senderKey: `${lastExisting.sender_id || ''}|${lastExisting.sender_name || ''}`, minutes: minutesOf(lastExisting.message_time), id: lastExisting.id }
            : null;

        // 先匹配哪些新消息正好对应刚通过网页发出的乐观气泡（原地无闪烁替换）
        const pendingList = state.pendingMessages.get(id) || [];
        const matchedPendingByMsg = new Map();
        const consumedPendingIds = new Set();
        newMessages.forEach(msg => {
            const isMine = !state.settings.mySenderId || String(msg.sender_id) === String(state.settings.mySenderId);
            if (!isMine) return;
            const targetText = normalizePendingText(msg.content);
            const hit = pendingList.find(p =>
                p.status === 'sent'
                && !consumedPendingIds.has(p.id)
                && normalizePendingText(p.text) === targetText
                && (msg.id == null || !p.afterMessageId || Number(msg.id) > Number(p.afterMessageId))
            );
            if (hit) {
                consumedPendingIds.add(hit.id);
                matchedPendingByMsg.set(msg, hit);
            }
        });
        if (consumedPendingIds.size) {
            const left = pendingList.filter(p => !consumedPendingIds.has(p.id));
            if (left.length) state.pendingMessages.set(id, left);
            else state.pendingMessages.delete(id);
        }

        const firstPendingEl = host.querySelector('.message-row.is-optimistic');
        const insertedRows = [];
        let animIndex = 0;

        newMessages.forEach((item, index) => {
            const day = String(item.message_time || '').slice(0, 10);
            if (day && day !== lastDay) {
                const separator = document.createElement('div');
                separator.className = 'date-sep';
                const label = document.createElement('span');
                label.textContent = dayLabel(item.message_time);
                separator.append(label);
                host.insertBefore(separator, firstPendingEl || null);
                lastDay = day;
                prev = null;
            }
            const senderKey = `${item.sender_id || ''}|${item.sender_name || ''}`;
            const continued = Boolean(prev && !isSystemMessage(item) && prev.senderKey === senderKey && minutesOf(item.message_time) - prev.minutes <= 3);
            if (continued && prev && prev.id != null) {
                const prevRowEl = host.querySelector(`.message-row[data-message-id="${CSS.escape(String(prev.id))}"]`);
                if (prevRowEl) prevRowEl.classList.remove('tail');
            }
            const next = newMessages[index + 1];
            const nextContinues = Boolean(next && !isSystemMessage(item) && !isSystemMessage(next)
                && String(next.message_time || '').slice(0, 10) === day
                && `${next.sender_id || ''}|${next.sender_name || ''}` === senderKey
                && minutesOf(next.message_time) - minutesOf(item.message_time) <= 3);

            const row = createMessageRow(item, { isGroup, continued, nextContinues });
            const matchedPending = matchedPendingByMsg.get(item);
            const existingPendingEl = matchedPending
                ? host.querySelector(`.message-row[data-pending-id="${CSS.escape(matchedPending.id)}"]`)
                : null;

            if (existingPendingEl) {
                // 乐观气泡原地无缝转正为真实消息，无二次跳动动画
                existingPendingEl.replaceWith(row);
            } else {
                row.classList.add('msg-incoming');
                row.style.setProperty('--inc-i', Math.min(animIndex, 6));
                animIndex += 1;
                const anchor = host.querySelector('.message-row.is-optimistic');
                host.insertBefore(row, anchor || null);
                setTimeout(() => { row.classList.remove('msg-incoming'); row.style.removeProperty('--inc-i'); }, 650);
            }
            insertedRows.push(row);
            prev = isSystemMessage(item) ? null : { senderKey, minutes: minutesOf(item.message_time), id: item.id };
        });

        state.messages = state.messages.concat(newMessages);
        // 仅对新增行注册媒体按需加载观察器
        insertedRows.forEach(row => observeMediaCards(row));

        // 同步缓存，避免下次切换回来读到旧快照
        const cached = state.conversationCache.get(id);
        if (cached) {
            cached.conversation = state.activeConversation;
            cached.messages = state.messages;
            cached.fetchedAt = Date.now();
        }

        if (wasNearBottom && scroller) {
            requestAnimationFrame(() => {
                scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
            });
            API.put(`/api/chat-history/conversations/${encodeURIComponent(id)}/read`, {}).catch(() => {});
        } else {
            const genuinelyNewCount = newMessages.length - consumedPendingIds.size;
            if (genuinelyNewCount > 0) {
                state.unreadIncomingCount += genuinelyNewCount;
                updateJumpLatestButton();
            }
        }
        return newMessages.length;
    }

    // 打开会话时最后一屏消息依次浮现；加载更早记录、实时刷新时不重复播放
    function playMessageEntrance() {
        const rows = [...$('messageList').querySelectorAll('.message-row')].slice(-14);
        rows.forEach((row, index) => {
            row.style.setProperty('--i', index);
            row.classList.remove('enter');
            void row.offsetWidth;
            row.classList.add('enter');
        });
    }

    // ---------- 图片 / 视频 / 语音 / 文件 ----------
    const mediaState = { info: new Map(), queue: new Set(), timer: null, observer: null };
    function mediaUrl(key, part, download = false) {
        return withDataset(`/api/chat-history/media/raw?key=${encodeURIComponent(key)}&part=${part}${download ? '&download=1' : ''}`);
    }
    function fileIcon(name) {
        const ext = (String(name || '').split('.').pop() || '').toLowerCase();
        const map = { pdf: ['PDF', '#e5484d'], doc: ['DOC', '#2f6fde'], docx: ['DOC', '#2f6fde'], xls: ['XLS', '#1f9d55'], xlsx: ['XLS', '#1f9d55'], csv: ['CSV', '#1f9d55'],
            ppt: ['PPT', '#e8730c'], pptx: ['PPT', '#e8730c'], zip: ['ZIP', '#8b5cf6'], rar: ['RAR', '#8b5cf6'], '7z': ['7Z', '#8b5cf6'],
            txt: ['TXT', '#64748b'], jpg: ['IMG', '#0ea5e9'], jpeg: ['IMG', '#0ea5e9'], png: ['IMG', '#0ea5e9'], mp4: ['MP4', '#db2777'], mp3: ['MP3', '#db2777'],
            apk: ['APK', '#16a34a'], dmg: ['DMG', '#475569'], exe: ['EXE', '#475569'] };
        return map[ext] || [ext ? ext.slice(0, 4).toUpperCase() : 'FILE', '#64748b'];
    }
    function buildMediaCard(item, media) {
        const card = document.createElement('div');
        card.className = `media-card is-loading kind-${media.kind}`;
        card.dataset.mediaKey = item.stable_key;
        card.dataset.mediaKind = media.kind;
        if (media.kind === 'image') {
            card.innerHTML = '<div class="media-skeleton"><span>🖼️</span></div>';
        } else if (media.kind === 'video') {
            card.innerHTML = '<div class="media-skeleton video"><span class="play-glyph">▶</span></div>';
        } else if (media.kind === 'voice') {
            const seconds = media.seconds || 0;
            const bars = Array.from({ length: Math.max(6, Math.min(26, Math.round(6 + seconds * 1.2))) }, (_, i) => `<i style="--b:${(Math.sin(i * 1.7) + 1.4) * 0.38}"></i>`).join('');
            card.innerHTML = `<button class="voice-play" type="button" aria-label="播放语音">▶</button><span class="voice-wave">${bars}</span><span class="voice-len">${seconds ? `${Math.round(seconds)}″` : ''}</span>`;
        } else {
            const [label, color] = fileIcon(media.name);
            card.innerHTML = `<span class="file-icon" style="--c:${color}">${label}</span><span class="file-body"><b></b><small>正在查找文件…</small></span>`;
            card.querySelector('.file-body b').textContent = media.name || '文件';
        }
        return card;
    }
    function observeMediaCards(host) {
        if (dataset !== 'wechat') return;
        if (!mediaState.observer) {
            mediaState.observer = new IntersectionObserver(entries => {
                entries.forEach(entry => {
                    if (!entry.isIntersecting) return;
                    mediaState.observer.unobserve(entry.target);
                    queueMediaResolve(entry.target.dataset.mediaKey);
                });
            }, { root: $('messageScroller'), rootMargin: '600px 0px' });
        }
        host.querySelectorAll('.media-card[data-media-key]').forEach(card => {
            const known = mediaState.info.get(card.dataset.mediaKey);
            if (known) fillMediaCard(card, known);
            else mediaState.observer.observe(card);
        });
    }
    function queueMediaResolve(key) {
        if (!key) return;
        mediaState.queue.add(key);
        clearTimeout(mediaState.timer);
        mediaState.timer = setTimeout(flushMediaQueue, 120);
    }
    async function flushMediaQueue() {
        const keys = [...mediaState.queue].slice(0, 40);
        keys.forEach(key => mediaState.queue.delete(key));
        if (!keys.length) return;
        try {
            const data = await API.post('/api/chat-history/media/resolve', { keys });
            keys.forEach(key => {
                const info = (data.items || {})[key] || { error: '暂时无法读取' };
                mediaState.info.set(key, info);
                document.querySelectorAll(`.media-card[data-media-key="${CSS.escape(key)}"]`).forEach(card => fillMediaCard(card, info));
            });
        } catch (_error) {
            keys.forEach(key => document.querySelectorAll(`.media-card[data-media-key="${CSS.escape(key)}"]`).forEach(card => fillMediaCard(card, { error: '暂时无法读取' })));
        }
        if (mediaState.queue.size) mediaState.timer = setTimeout(flushMediaQueue, 60);
    }
    function mediaNote(card, text) {
        const note = document.createElement('span');
        note.className = 'media-note';
        note.textContent = text;
        card.append(note);
    }
    function fillMediaCard(card, info) {
        if (card.dataset.filled) return;
        card.dataset.filled = '1';
        card.classList.remove('is-loading');
        const key = card.dataset.mediaKey;
        const kind = card.dataset.mediaKind;
        if (kind === 'link') {
            if (!info.url || card.querySelector('a')) return;
            const link = makeLink(info.url);
            link.title = info.url;
            link.append(...card.childNodes);
            card.append(link);
            return;
        }
        if (kind === 'image') {
            if (!info.hasView) {
                card.classList.add('is-missing');
                card.innerHTML = '<div class="media-missing"><span>🖼️</span><small></small></div>';
                card.querySelector('small').textContent = info.error || '本机没有这张图片，在微信里点开后会自动出现';
                return;
            }
            const img = new Image();
            img.alt = '图片';
            img.decoding = 'async';
            img.onload = () => card.classList.add('is-ready');
            img.onerror = () => { card.classList.add('is-missing'); card.innerHTML = '<div class="media-missing"><span>🖼️</span><small>图片解码失败</small></div>'; };
            img.src = mediaUrl(key, 'view');
            card.replaceChildren(img);
            if (info.thumbOnly) mediaNote(card, '缩略图');
            card.addEventListener('click', () => openLightbox({ type: 'image', src: img.src, note: info.thumbOnly ? '本机只有缩略图，在微信里点开原图后这里会变清晰' : '' }));
            return;
        }
        if (kind === 'video') {
            card.replaceChildren();
            if (info.hasView) {
                const img = new Image();
                img.alt = '视频封面';
                img.onload = () => card.classList.add('is-ready');
                img.src = mediaUrl(key, 'view');
                card.append(img);
            } else {
                card.classList.add('is-missing');
                card.innerHTML = '<div class="media-missing"><span>🎬</span></div>';
            }
            const play = document.createElement('span');
            play.className = 'play-glyph';
            play.textContent = '▶';
            card.append(play);
            if (info.hasFile) {
                card.addEventListener('click', () => openLightbox({ type: 'video', src: mediaUrl(key, 'file') }));
            } else {
                mediaNote(card, info.error || '视频未下载');
            }
            return;
        }
        if (kind === 'voice') {
            const button = card.querySelector('.voice-play');
            if (!info.hasVoice) {
                card.classList.add('is-missing');
                button.disabled = true;
                button.title = info.error || '本机没有这条语音';
                return;
            }
            let audio = null;
            button.addEventListener('click', () => {
                if (!audio) {
                    audio = new Audio(mediaUrl(key, 'voice'));
                    audio.addEventListener('ended', () => card.classList.remove('is-playing'));
                    audio.addEventListener('pause', () => card.classList.remove('is-playing'));
                    audio.addEventListener('play', () => card.classList.add('is-playing'));
                }
                document.querySelectorAll('.media-card.is-playing').forEach(other => { if (other !== card) other.dispatchEvent(new Event('stop-voice')); });
                if (audio.paused) audio.play().catch(() => showToast('语音播放失败', true)); else audio.pause();
            });
            card.addEventListener('stop-voice', () => audio && audio.pause());
            return;
        }
        const small = card.querySelector('small');
        if (info.name) card.querySelector('.file-body b').textContent = info.name;
        if (info.hasFile) {
            small.textContent = `${info.sizeText || ''} · 点击下载`.replace(/^ · /, '');
            card.classList.add('is-ready');
            card.addEventListener('click', () => { window.location.href = mediaUrl(key, 'file', true); });
        } else {
            card.classList.add('is-missing');
            small.textContent = `${info.sizeText ? `${info.sizeText} · ` : ''}${info.error || '未下载，在微信里点开后可下载'}`;
        }
    }

    function openLightbox({ type, src, note = '' }) {
        const box = document.createElement('div');
        box.className = 'lightbox';
        const media = type === 'video' ? document.createElement('video') : new Image();
        media.className = 'lightbox-media';
        if (type === 'video') { media.controls = true; media.autoplay = true; media.playsInline = true; }
        media.src = src;
        const close = document.createElement('button');
        close.className = 'lightbox-close';
        close.type = 'button';
        close.textContent = '×';
        box.append(media, close);
        if (note) {
            const tip = document.createElement('div');
            tip.className = 'lightbox-note';
            tip.textContent = note;
            box.append(tip);
        }
        if (type === 'image') {
            const download = document.createElement('a');
            download.className = 'lightbox-download';
            download.href = src;
            download.download = 'wechat-image';
            download.textContent = '下载';
            box.append(download);
        }
        const dismiss = () => {
            box.classList.add('closing');
            if (type === 'video') media.pause();
            setTimeout(() => box.remove(), 180);
            document.removeEventListener('keydown', onKey);
        };
        const onKey = event => { if (event.key === 'Escape') dismiss(); };
        box.addEventListener('click', event => { if (event.target === box || event.target === close) dismiss(); });
        document.addEventListener('keydown', onKey);
        document.body.append(box);
        requestAnimationFrame(() => box.classList.add('open'));
    }

    async function loadOlderMessages() {
        if (!state.activeConversation || !state.nextBefore) return;
        const scroller = $('messageScroller');
        const previousHeight = scroller.scrollHeight;
        const data = await API.get(`/api/chat-history/conversations/${encodeURIComponent(state.activeConversation.id)}/messages?before=${state.nextBefore}&limit=80`);
        state.messages = (data.items || []).concat(state.messages);
        state.nextBefore = data.nextBefore;
        $('loadOlderMessages').hidden = !data.hasMore;
        renderMessages(state.messages);
        requestAnimationFrame(() => { scroller.scrollTop = scroller.scrollHeight - previousHeight; });
    }

    function renderConversationDetail(conversation) {
        const host = $('detailContent');
        host.replaceChildren();
        const info = document.createElement('section');
        info.className = 'detail-section';
        info.innerHTML = '<h3>基本信息</h3>';
        const value = document.createElement('div');
        value.className = 'detail-value';
        value.textContent = `${typeLabels[conversation.conversation_type] || '其他'}\n${conversation.relative_path}\n${conversation.first_message_time || '-'} 至 ${conversation.last_message_time || '-'}`;
        info.append(value);
        const people = document.createElement('section');
        people.className = 'detail-section';
        people.innerHTML = '<h3>参与者</h3>';
        (conversation.participants || []).forEach(item => {
            const row = document.createElement('div');
            row.className = 'participant';
            const name = document.createElement('strong');
            name.textContent = `${item.sender_name || '未知'}${item.sender_id ? ` (${item.sender_id})` : ''}`;
            const count = document.createElement('span');
            count.textContent = `${formatNumber(item.message_count)} 条`;
            row.append(name, count);
            people.append(row);
        });
        host.append(info, people);
    }

    async function runChatSearch() {
        if (!state.activeConversation) return;
        const keyword = $('chatSearch').value.trim();
        if (!keyword) return;
        setLoading(true, '正在搜索当前会话…');
        try {
            const data = await API.get(`/api/chat-history/search?${queryString({ keyword, conversationId: state.activeConversation.id, limit: 200 })}`);
            state.chatHits = data.items || [];
            state.chatHitIndex = 0;
            $('clearChatSearch').hidden = false;
            $('chatHitNav').hidden = !state.chatHits.length;
            if (!state.chatHits.length) {
                state.messages = [];
                renderMessages([], keyword);
            } else {
                await showChatHit(0);
            }
        } catch (error) { showToast(error.message, true); }
        finally { setLoading(false); }
    }

    async function showChatHit(index) {
        if (!state.activeConversation || !state.chatHits.length) return;
        state.chatHitIndex = Math.max(0, Math.min(index, state.chatHits.length - 1));
        const hit = state.chatHits[state.chatHitIndex];
        const data = await API.get(`/api/chat-history/conversations/${encodeURIComponent(state.activeConversation.id)}/messages?around=${hit.id}`);
        state.messages = data.items || [];
        state.nextBefore = null;
        $('loadOlderMessages').hidden = true;
        $('chatHitCount').textContent = `${state.chatHitIndex + 1} / ${state.chatHits.length}`;
        $('chatHitPrev').disabled = state.chatHitIndex === 0;
        $('chatHitNext').disabled = state.chatHitIndex >= state.chatHits.length - 1;
        renderMessages(state.messages, $('chatSearch').value.trim(), hit.id);
        requestAnimationFrame(() => document.querySelector(`[data-message-id="${hit.id}"]`)?.scrollIntoView({ block: 'center' }));
    }

    function collectSearchParams(offset = 0, limit = 50) {
        return {
            keyword: $('searchKeyword').value.trim(),
            sender: $('searchSender').value.trim(),
            type: $('searchType').value,
            direction: $('searchDirection').value,
            from: $('searchFrom').value,
            to: $('searchTo').value,
            favorites: $('searchFavorites').checked ? '1' : '',
            limit,
            offset
        };
    }

    async function runGlobalSearch(page = 1) {
        const params = collectSearchParams((page - 1) * 50, 50);
        if (!params.keyword && !params.sender && !params.type && !params.direction && !params.from && !params.to && !params.favorites) {
            showToast('请至少输入一个搜索条件', true);
            return;
        }
        setLoading(true, '正在检索聊天记录…');
        try {
            const data = await API.get(`/api/chat-history/search?${queryString(params)}`);
            state.searchPage = page;
            state.searchTotal = data.total;
            state.searchRows = data.items || [];
            state.searchParams = params;
            renderSearchResults(data);
        } catch (error) { showToast(error.message, true); }
        finally { setLoading(false); }
    }

    function renderSearchResults(data) {
        const host = $('searchResults');
        host.replaceChildren();
        $('searchSummary').textContent = `找到 ${formatNumber(data.total)} 条消息`;
        $('searchEngine').textContent = data.ftsAvailable ? 'FTS5 trigram 全文索引' : 'SQLite LIKE 兼容搜索';
        $('exportSearch').disabled = data.total === 0;
        const keyword = $('searchKeyword').value.trim();
        state.searchRows.forEach(item => {
            const card = document.createElement('article');
            card.className = 'search-item';
            card.dataset.searchMessageId = item.id;
            const head = document.createElement('div');
            head.className = 'search-item-head';
            const conversation = document.createElement('strong');
            conversation.textContent = item.display_name;
            const sender = document.createElement('span');
            sender.textContent = `${item.sender_name || item.sender_id || '未知'} · ${item.message_time}`;
            const spacer = document.createElement('span');
            spacer.className = 'spacer';
            const star = document.createElement('button');
            star.className = `favorite-btn${item.favorite ? ' active' : ''}`;
            star.textContent = item.favorite ? '★' : '☆';
            star.addEventListener('click', async () => {
                const next = !Boolean(item.favorite);
                await API.put(`/api/chat-history/favorites/${encodeURIComponent(item.stable_key)}`, { favorite: next });
                item.favorite = next ? 1 : 0;
                star.classList.toggle('active', next);
                star.textContent = next ? '★' : '☆';
            });
            head.append(conversation, sender, spacer, star);
            const content = document.createElement('div');
            content.className = 'search-content';
            appendLinkified(content, item.content, keyword);
            const context = document.createElement('div');
            context.className = 'search-context';
            context.textContent = [item.previous_content && `上一条：${compactText(item.previous_content, 80)}`, item.next_content && `下一条：${compactText(item.next_content, 80)}`].filter(Boolean).join(' · ');
            const actions = document.createElement('div');
            actions.className = 'search-actions';
            const open = document.createElement('button');
            open.className = 'link-btn';
            open.textContent = '在会话中查看 →';
            open.addEventListener('click', async () => {
                state.lastSearch = {
                    keyword,
                    page: state.searchPage,
                    total: data.total,
                    targetMessageId: item.id
                };
                switchView('chat');
                await openConversation(item.conversation_id, item.id, true);
            });
            actions.append(open);
            card.append(head, content, context, actions);
            host.append(card);
        });
        const pages = Math.max(1, Math.ceil(data.total / 50));
        $('searchPage').textContent = `${state.searchPage} / ${pages}`;
        $('searchPrev').disabled = state.searchPage <= 1;
        $('searchNext').disabled = state.searchPage >= pages;
    }

    function returnToSearch() {
        switchView('search');
        $('searchReturnBanner').hidden = true;
        $('chatBackToSearch').hidden = true;
        if (state.lastSearch && state.lastSearch.targetMessageId) {
            const targetId = state.lastSearch.targetMessageId;
            requestAnimationFrame(() => {
                const card = document.querySelector(`[data-search-message-id="${targetId}"]`);
                if (card) {
                    card.classList.add('highlight-target');
                    card.scrollIntoView({ block: 'center', behavior: 'smooth' });
                    setTimeout(() => card.classList.remove('highlight-target'), 3500);
                }
            });
        }
    }

    async function exportSearch() {
        if (!state.searchParams || !state.searchTotal) return;
        setLoading(true, '正在生成 Excel…');
        try {
            const rows = [];
            const maxRows = Math.min(state.searchTotal, 50000);
            for (let offset = 0; offset < maxRows; offset += 200) {
                const data = await API.get(`/api/chat-history/search?${queryString({ ...state.searchParams, offset, limit: 200 })}`);
                rows.push(...data.items);
                if (!data.items.length) break;
            }
            const data = rows.map(item => ({
                '会话': item.display_name,
                '类型': typeLabels[item.conversation_type] || '其他',
                '发送人': item.sender_name,
                '发送人工号': item.sender_id,
                '时间': item.message_time,
                '消息内容': item.content,
                '是否收藏': item.favorite ? '是' : '否'
            }));
            const sheet = XLSX.utils.json_to_sheet(data);
            sheet['!cols'] = [{ wch: 24 }, { wch: 10 }, { wch: 18 }, { wch: 18 }, { wch: 21 }, { wch: 70 }, { wch: 10 }];
            const book = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(book, sheet, '聊天搜索结果');
            XLSX.writeFile(book, `聊天记录_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}.xlsx`);
            if (state.searchTotal > 50000) showToast('数据过多，本次导出前 50,000 条');
        } catch (error) { showToast(error.message, true); }
        finally { setLoading(false); }
    }

    async function loadStats() {
        if (statsLoadPromise) return statsLoadPromise;
        statsLoadPromise = (async () => {
            resetAnalyticsPaging();
            setLoading(true, '正在读取会话概览…', 5);
            try {
                const overview = await withServiceProgress(API.get('/api/chat-history/stats/overview'), 'overview');
                renderOverview(overview);
                setLoading(true, '正在统计参与人员…', 30);
                await yieldToBrowser();

                const people = await API.get(`/api/chat-history/stats/people?${queryString({ q: $('peopleQuery').value.trim(), limit: ANALYTICS_PAGE_SIZE, offset: 0 })}`);
                renderPeople(applyAnalyticsPage('people', people), people.total);
                setLoading(true, '正在加载工号映射库…', 55);
                await yieldToBrowser();

                const directory = await API.get(`/api/chat-history/directory?${queryString({ q: $('directoryQuery').value.trim(), limit: ANALYTICS_PAGE_SIZE, offset: 0 })}`);
                renderDirectory(applyAnalyticsPage('directory', directory), directory.total);
                setLoading(true, '正在统计群组与讨论组…', 75);
                await yieldToBrowser();

                const groups = await API.get(`/api/chat-history/stats/groups?${queryString({ q: ($('groupQuery')?.value || '').trim(), type: $('groupTypeFilter')?.value || '', limit: ANALYTICS_PAGE_SIZE, offset: 0 })}`);
                renderGroups(applyAnalyticsPage('groups', groups), groups.total);
                updateAnalyticsCacheStatus([overview, people, groups]);
                setLoading(true, '正在完成页面渲染…', 100);
                await yieldToBrowser();
            } catch (error) {
                showToast(error.message, true);
            } finally {
                setLoading(false);
                statsLoadPromise = null;
            }
        })();
        return statsLoadPromise;
    }

    async function refreshAnalytics() {
        setLoading(true, '正在刷新分析缓存…', 5);
        try {
            await API.post('/api/chat-history/stats/refresh', {});
            await loadStats();
            showToast('数据洞察已重新分析并缓存');
        } catch (error) {
            showToast(error.message, true);
        } finally {
            setLoading(false);
        }
    }

    async function loadDirectory(query = '', options = {}) {
        const append = options.append === true;
        const page = state.analyticsPaging.directory;
        if (append && (page.loading || !page.hasMore)) return;
        const requestId = append ? page.requestId : ++page.requestId;
        page.loading = true;
        setLazyTableLoading('directory', append);
        try {
            const offset = append ? page.offset : 0;
            const data = await API.get(`/api/chat-history/directory?${queryString({ q: query, limit: ANALYTICS_PAGE_SIZE, offset })}`);
            if (requestId !== page.requestId) return;
            renderDirectory(applyAnalyticsPage('directory', data, append), data.total);
        } catch (error) { showToast(error.message, true); }
        finally {
            if (requestId === page.requestId) {
                page.loading = false;
                setLazyTableLoading('directory', false);
            }
        }
    }

    async function loadPeopleOnly(options = {}) {
        const append = options.append === true;
        const page = state.analyticsPaging.people;
        if (append && (page.loading || !page.hasMore)) return;
        const requestId = append ? page.requestId : ++page.requestId;
        page.loading = true;
        setLazyTableLoading('people', append);
        try {
            const offset = append ? page.offset : 0;
            const data = await API.get(`/api/chat-history/stats/people?${queryString({ q: $('peopleQuery').value.trim(), limit: ANALYTICS_PAGE_SIZE, offset })}`);
            if (requestId !== page.requestId) return;
            renderPeople(applyAnalyticsPage('people', data, append), data.total);
        } catch (error) { showToast(error.message, true); }
        finally {
            if (requestId === page.requestId) {
                page.loading = false;
                setLazyTableLoading('people', false);
            }
        }
    }

    function renderOverview(data) {
        const summary = data.summary || {};
        const others = Number(summary.message_count || 0) - Number(summary.my_messages || 0);
        const unidentCount = Number(summary.unidentified_messages || 0);
        const metrics = [
            { label: '会话总数', value: summary.conversation_count, type: 'default' },
            { label: '消息总数', value: summary.message_count, type: 'default' },
            { label: '数据识别率', value: summary.recognition_rate || '100.0%', type: 'info' },
            { label: '工号已识别', value: summary.identified_messages || summary.message_count, type: 'default' },
            {
                label: '未识别工号',
                value: unidentCount,
                type: unidentCount > 0 ? 'warn kpi-clickable' : 'default kpi-clickable',
                actionHint: '查看明细 →',
                onClick: openUnidentifiedDialog
            },
            { label: '映射人员库', value: summary.directory_person_count || summary.participant_count, type: 'default' },
            { label: '我发送', value: summary.my_messages, type: 'default' },
            { label: '他人发送', value: others, type: 'default' }
        ];
        const kpis = $('kpiGrid');
        kpis.replaceChildren();
        metrics.forEach(item => {
            const card = document.createElement('div');
            card.className = `kpi ${item.type.includes('warn') ? 'kpi-warn' : item.type.includes('info') ? 'kpi-info' : ''} ${item.type.includes('kpi-clickable') ? 'kpi-clickable' : ''}`;
            const name = document.createElement('label');
            name.textContent = item.label;
            if (item.actionHint) {
                const hint = document.createElement('span');
                hint.className = 'kpi-action-hint';
                hint.textContent = item.actionHint;
                name.append(hint);
            }
            const number = document.createElement('strong');
            number.textContent = typeof item.value === 'number' ? formatNumber(item.value) : item.value;
            card.append(name, number);
            if (item.onClick) {
                card.addEventListener('click', item.onClick);
            }
            kpis.append(card);
        });
        const months = data.months || [];
        const maxMonth = Math.max(1, ...months.map(item => Number(item.message_count)));
        const monthChart = $('monthChart');
        monthChart.replaceChildren();
        months.forEach(item => {
            const col = document.createElement('div');
            col.className = 'bar-col';
            col.title = `${item.month}: ${formatNumber(item.message_count)}`;
            const bar = document.createElement('i');
            bar.style.height = `${Math.max(2, Number(item.message_count) / maxMonth * 92)}%`;
            const label = document.createElement('span');
            label.textContent = item.month;
            col.append(bar, label);
            monthChart.append(col);
        });
        const hourMap = new Map((data.hours || []).map(item => [Number(item.hour), Number(item.message_count)]));
        const maxHour = Math.max(1, ...hourMap.values());
        const hourChart = $('hourChart');
        hourChart.replaceChildren();
        for (let hour = 0; hour < 24; hour += 1) {
            const value = hourMap.get(hour) || 0;
            const cell = document.createElement('div');
            cell.className = 'hour-cell';
            cell.style.background = `rgba(18,163,111,${0.08 + value / maxHour * 0.78})`;
            cell.textContent = `${String(hour).padStart(2, '0')}:00`;
            cell.title = `${formatNumber(value)} 条消息`;
            hourChart.append(cell);
        }
        const types = data.types || [];
        const maxType = Math.max(1, ...types.map(item => Number(item.message_count)));
        const typeHost = $('typeStats');
        typeHost.replaceChildren();
        types.forEach(item => {
            const row = document.createElement('div');
            row.className = 'type-row';
            const top = document.createElement('div');
            const name = document.createElement('strong');
            name.textContent = typeLabels[item.type] || '其他';
            const number = document.createElement('span');
            number.textContent = `${formatNumber(item.conversation_count)} 会话 · ${formatNumber(item.message_count)} 消息`;
            top.append(name, number);
            const bar = document.createElement('i');
            bar.style.setProperty('--value', `${Number(item.message_count) / maxType * 100}%`);
            row.append(top, bar);
            typeHost.append(row);
        });
    }

    async function openUnidentifiedDialog() {
        setLoading(true, '正在加载未识别消息明细…');
        try {
            const res = await API.get('/api/chat-history/stats/unidentified?limit=100');
            const table = $('unidentifiedTable');
            table.replaceChildren();
            const items = res.items || [];
            if (!items.length) {
                const row = document.createElement('tr');
                row.innerHTML = '<td colspan="5" style="text-align:center;color:var(--green);padding:24px;font-weight:600;">🎉 暂无未识别工号或格式异常的消息！所有消息发送人工号识别率 100%。</td>';
                table.append(row);
            } else {
                items.forEach(item => {
                    const tr = document.createElement('tr');
                    const conv = document.createElement('td');
                    conv.innerHTML = `<strong>${escapeHtml(item.display_name)}</strong><small style="display:block;color:var(--muted);">${escapeHtml(item.relative_path || '')}</small>`;
                    const sender = document.createElement('td');
                    sender.textContent = item.sender_name || '（完全缺失）';
                    const issue = document.createElement('td');
                    issue.innerHTML = `<span class="badge-warn">${escapeHtml(item.issue_type)}</span>`;
                    const time = document.createElement('td');
                    time.textContent = item.message_time || '-';
                    const content = document.createElement('td');
                    content.textContent = compactText(item.content || '', 90);
                    tr.append(conv, sender, issue, time, content);
                    table.append(tr);
                });
            }
            $('unidentifiedDialog').showModal();
        } catch (err) {
            showToast(err.message, true);
        } finally {
            setLoading(false);
        }
    }

    function renderDirectory(items, total = items.length) {
        state.tableData.directory = items;
        if ($('directoryMeta')) {
            $('directoryMeta').textContent = Number(total) > items.length
                ? `（已加载 ${formatNumber(items.length)} / ${formatNumber(total)} 人，下滑继续加载）`
                : `（共 ${formatNumber(total)} 人，导入时自动学习并持久化存储）`;
        }
        renderTable('directory');
    }

    function renderDirectoryRows(items) {
        const body = $('directoryTable');
        body.replaceChildren();
        if (!items.length) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="8" style="text-align:center;color:var(--muted);padding:18px;">暂无匹配的人员映射数据（导入聊天记录时系统会自动提取并维护工号映射库）</td>';
            body.append(row);
            return;
        }
        items.forEach(item => {
            const tr = document.createElement('tr');
            const idTd = document.createElement('td');
            idTd.innerHTML = `<code>${escapeHtml(item.sender_id)}</code>`;
            idTd.title = item.sender_id || '';
            const nameTd = document.createElement('td');
            nameTd.innerHTML = `<strong>${escapeHtml(item.sender_name)}</strong>`;
            nameTd.title = item.sender_name || '';
            const aliasTd = document.createElement('td');
            aliasTd.textContent = item.alias_names || '-';
            aliasTd.title = item.alias_names || '-';
            aliasTd.style.color = 'var(--muted)';
            const convTd = document.createElement('td');
            convTd.textContent = `${formatNumber(item.conversation_count)} 个会话`;
            const msgTd = document.createElement('td');
            msgTd.textContent = `${formatNumber(item.message_count)} 条`;
            const firstTd = document.createElement('td');
            firstTd.textContent = item.first_seen_at ? item.first_seen_at.slice(0, 10) : '-';
            const lastTd = document.createElement('td');
            lastTd.textContent = item.last_seen_at ? item.last_seen_at.slice(0, 16) : '-';
            const actionTd = document.createElement('td');
            const editBtn = document.createElement('button');
            editBtn.className = 'btn btn-small';
            editBtn.textContent = '✏️ 编辑姓名';
            editBtn.addEventListener('click', () => {
                $('editSenderId').value = item.sender_id;
                $('editSenderName').value = item.sender_name;
                $('editAliasNames').value = item.alias_names || '';
                $('editSyncMessages').checked = true;
                $('editPersonDialog').showModal();
            });
            actionTd.append(editBtn);
            tr.append(idTd, nameTd, aliasTd, convTd, msgTd, firstTd, lastTd, actionTd);
            body.append(tr);
        });
    }

    async function exportDirectory() {
        setLoading(true, '正在生成人员映射表…');
        try {
            const data = await API.get('/api/chat-history/directory?limit=10000');
            const rows = (data.items || []).map(item => ({
                '工号 (Sender ID)': item.sender_id,
                '映射姓名 (Name)': item.sender_name,
                '别名 / 曾用名': item.alias_names || '',
                '关联会话数': item.conversation_count,
                '发信总量': item.message_count,
                '首次活跃时间': item.first_seen_at || '',
                '最近活跃时间': item.last_seen_at || '',
                '最后更新时间': item.updated_at || ''
            }));
            const sheet = XLSX.utils.json_to_sheet(rows);
            sheet['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 24 }, { wch: 14 }, { wch: 14 }, { wch: 22 }, { wch: 22 }, { wch: 22 }];
            const book = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(book, sheet, '工号与姓名映射库');
            XLSX.writeFile(book, `工号与姓名映射表_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}.xlsx`);
            showToast('工号姓名映射表已导出');
        } catch (error) {
            showToast(error.message, true);
        } finally {
            setLoading(false);
        }
    }

    function responseLabel(minutes) {
        if (minutes === null || minutes === undefined) return '-';
        const value = Number(minutes);
        if (value < 60) return `${Math.round(value)} 分钟`;
        return `${(value / 60).toFixed(1)} 小时`;
    }

    function renderPeople(items, total = items.length) {
        state.tableData.people = items;
        if ($('peopleStatsMeta')) {
            $('peopleStatsMeta').textContent = Number(total) > items.length
                ? `（已加载 ${formatNumber(items.length)} / ${formatNumber(total)} 人，下滑继续加载）`
                : `（共 ${formatNumber(total)} 位发言人员）`;
        }
        renderTable('people');
    }

    function renderPeopleRows(items) {
        const body = $('peopleTable');
        body.replaceChildren();
        if (!items.length) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="7" style="text-align:center;color:var(--muted);padding:18px;">暂无符合当前筛选条件的人员统计</td>';
            body.append(row);
            return;
        }
        items.forEach(item => {
            const row = document.createElement('tr');
            const person = document.createElement('td');
            const strong = document.createElement('strong');
            strong.textContent = `${item.sender_name || '未知'}${item.is_me ? ' （我）' : ''}`;
            const id = document.createElement('small');
            id.textContent = item.sender_id || '-';
            person.title = `${item.sender_name || '未知'}\n${item.sender_id || '-'}`;
            person.append(strong, id);
            [item.message_count, item.conversation_count, item.active_days, item.average_length, responseLabel(item.average_response_minutes), item.last_message_time || '-'].forEach(value => {
                const cell = document.createElement('td');
                cell.textContent = typeof value === 'number' ? formatNumber(value) : value;
                row.append(cell);
            });
            row.prepend(person);
            body.append(row);
        });
    }

    function renderGroups(items, total = items.length) {
        state.tableData.groups = items;
        state.analyticsPaging.groups.total = Number(total);
        if ($('groupStatsMeta')) {
            $('groupStatsMeta').textContent = Number(total) > items.length
                ? `（已加载 ${formatNumber(items.length)} / ${formatNumber(total)} 个，下滑继续加载）`
                : `（共 ${formatNumber(total)} 个群聊与讨论组）`;
        }
        renderTable('groups');
    }

    function renderGroupRows(items) {
        const body = $('groupsTable');
        if (!body) return;
        body.replaceChildren();
        if (!items.length) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="9" style="text-align:center;color:var(--muted);padding:18px;">暂无符合当前筛选条件的群组或讨论组</td>';
            body.append(row);
            return;
        }
        items.forEach(item => {
            const row = document.createElement('tr');

            // Name
            const nameTd = document.createElement('td');
            nameTd.className = 'group-name-cell';
            const link = document.createElement('a');
            link.className = 'group-name-link';
            link.href = 'javascript:void(0)';
            link.textContent = item.display_name || '未命名群聊';
            link.title = `${item.display_name || '未命名群聊'}\n点击查看该群运营深度分析`;
            link.addEventListener('click', e => {
                e.preventDefault();
                openGroupAnalysis(item.conversation_id);
            });
            nameTd.append(link);

            // Type
            const typeTd = document.createElement('td');
            const isGroup = item.conversation_type === 'group';
            const badgeClass = isGroup ? 'type-group' : item.conversation_type === 'discussion' ? 'type-discussion' : 'type-single';
            const badge = document.createElement('span');
            badge.className = `type-badge ${badgeClass}`;
            badge.textContent = typeLabels[item.conversation_type] || item.conversation_type || '其他';
            typeTd.append(badge);

            // Message Count
            const msgTd = document.createElement('td');
            msgTd.textContent = `${formatNumber(item.message_count)} 条`;

            // Sender Count
            const sendersTd = document.createElement('td');
            sendersTd.textContent = `${formatNumber(item.sender_count)} 人`;

            // Active Days
            const daysTd = document.createElement('td');
            daysTd.textContent = `${formatNumber(item.active_days)} 天`;

            // Top Speaker
            const topTd = document.createElement('td');
            if (item.top_speaker_name) {
                const pct = item.message_count > 0 ? Math.round((item.top_speaker_count / item.message_count) * 100) : 0;
                topTd.innerHTML = `<strong>${escapeHtml(item.top_speaker_name)}</strong> <small style="color:var(--muted)">(${formatNumber(item.top_speaker_count)}条 · ${pct}%)</small>`;
                topTd.title = `${item.top_speaker_name}\n${formatNumber(item.top_speaker_count)} 条 · ${pct}%`;
            } else {
                topTd.textContent = '-';
            }

            // Average Length
            const lenTd = document.createElement('td');
            lenTd.textContent = `${item.average_length || 0} 字`;

            // Last Message Time
            const lastTd = document.createElement('td');
            lastTd.textContent = item.last_message_time ? item.last_message_time.slice(0, 16) : '-';

            // Action
            const actTd = document.createElement('td');
            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'btn btn-small';
            openBtn.textContent = '查看聊天 ↗';
            openBtn.title = '进入会话视图查看该群完整聊天记录';
            openBtn.addEventListener('click', async () => {
                switchView('chat');
                await openConversation(item.conversation_id);
            });
            actTd.append(openBtn);

            row.append(nameTd, typeTd, msgTd, sendersTd, daysTd, topTd, lenTd, lastTd, actTd);
            body.append(row);
        });
    }

    async function openGroupAnalysis(conversationId) {
        if (!conversationId) return;
        setLoading(true, '正在加载群组深度运营分析…');
        try {
            const data = await API.get(`/api/chat-history/stats/groups/${encodeURIComponent(conversationId)}/analysis`);
            state.groupAnalysis = data;
            const pendingPersonaStyle = state.user?.role === 'admin' ? readPendingPersonaStyle(conversationId) : '';
            if (pendingPersonaStyle) data.conversation.persona_style = pendingPersonaStyle;
            state.tableViews.groupMembers.filters.clear();
            updatePersonaStyleHeader();
            setPersonaStyleStatus(pendingPersonaStyle ? '已恢复上次选择，正在同步…' : '', pendingPersonaStyle ? 'saving' : '');

            // 1. Title & Meta
            $('groupAnalysisTitle').textContent = data.conversation.display_name || '未命名会话';
            const typeSpan = $('groupAnalysisType');
            const cType = data.conversation.conversation_type;
            typeSpan.textContent = typeLabels[cType] || cType || '群组';
            typeSpan.className = `type-badge ${cType === 'group' ? 'type-group' : cType === 'discussion' ? 'type-discussion' : 'type-single'}`;
            const firstDate = data.overview.first_message_time ? data.overview.first_message_time.slice(0, 10) : '-';
            const lastDate = data.overview.last_message_time ? data.overview.last_message_time.slice(0, 10) : '-';
            $('groupAnalysisMeta').textContent = `${data.conversation.relative_path} · 活跃跨度: ${firstDate} 至 ${lastDate}`;

            // 2. Diagnostics
            $('diagStructure').textContent = data.diagnosis.structure;
            $('diagCadence').textContent = data.diagnosis.cadence;
            $('diagStyle').textContent = data.diagnosis.style;
            $('diagSummaryText').textContent = data.diagnosis.summary;

            // 3. KPIs
            $('gkpiTotalMessages').textContent = `${formatNumber(data.overview.total_messages)} 条`;
            $('gkpiSpan').textContent = `存续跨度 ${data.overview.day_span} 天 · 密度 ${data.overview.activity_density}%`;
            $('gkpiSenderCount').textContent = `${formatNumber(data.overview.sender_count)} 人`;
            $('gkpiAvgMemberMsg').textContent = `人均发信 ${data.overview.avg_member_messages} 条`;
            $('gkpiActiveDays').textContent = `${formatNumber(data.overview.active_days)} 天`;
            $('gkpiAvgDailyMsg').textContent = `日均发信 ${data.overview.avg_daily_messages} 条`;
            $('gkpiConcentration').textContent = `${data.overview.top2_concentration}%`;
            $('gkpiAvgResponse').textContent = data.overview.overall_avg_response !== null ? responseLabel(data.overview.overall_avg_response) : '-';
            $('gkpiAvgLength').textContent = `${data.overview.average_length} 字`;

            // 4. 24h Hourly Bars & Badges
            const maxHourCount = Math.max(...data.hourly_distribution.map(d => d.count), 1);
            let peakHour = data.hourly_distribution[0];
            let workHoursCount = 0;
            data.hourly_distribution.forEach(h => {
                if (h.count > peakHour.count) peakHour = h;
                if (h.hour >= 9 && h.hour < 18) workHoursCount += h.count;
            });
            const workPct = data.overview.total_messages > 0 ? Math.round((workHoursCount / data.overview.total_messages) * 100) : 0;

            const summaryHost = $('groupHourlySummary');
            if (summaryHost) {
                summaryHost.replaceChildren();
                const peakBadge = document.createElement('span');
                peakBadge.className = 'hourly-badge peak-badge';
                peakBadge.textContent = `🔥 活跃峰值: ${peakHour.hour}:00 - ${peakHour.hour + 1}:00 (${peakHour.count}条)`;
                const workBadge = document.createElement('span');
                workBadge.className = 'hourly-badge';
                workBadge.textContent = `💼 工作时段 (9:00-18:00): 占 ${workPct}%`;
                summaryHost.append(peakBadge, workBadge);
            }

            const hourlyHost = $('groupHourlyBars');
            hourlyHost.replaceChildren();
            data.hourly_distribution.forEach(h => {
                const col = document.createElement('div');
                const isPeak = h.hour === peakHour.hour && h.count > 0;
                col.className = `group-hour-col${isPeak ? ' is-peak' : ''}`;
                col.title = `${h.hour}:00 - ${h.hour}:59\n累计发信: ${h.count} 条${isPeak ? '（全天峰值）' : ''}`;

                if (h.count > 0) {
                    const countNum = document.createElement('span');
                    countNum.className = 'group-hour-count';
                    countNum.textContent = String(h.count);
                    col.append(countNum);
                }

                const bar = document.createElement('div');
                bar.className = 'group-hour-bar';
                const heightPct = Math.max(4, Math.round((h.count / maxHourCount) * 100));
                bar.style.height = `${heightPct}%`;
                if (h.count === 0) bar.style.opacity = '0.2';

                const label = document.createElement('span');
                label.className = 'group-hour-label';
                label.textContent = h.hour % 2 === 0 ? `${h.hour}h` : '';

                col.append(bar, label);
                hourlyHost.append(col);
            });

            // 5. Members table
            state.tableData.groupMembers = data.members || [];
            $('groupMembersCount').textContent = `（共 ${state.tableData.groupMembers.length} 位发言成员）`;
            if ($('groupMemberSearch')) $('groupMemberSearch').value = '';
            renderTable('groupMembers');

            // 6. Jump and Close buttons
            const dlg = $('groupAnalysisDialog');
            const closeGroupAnalysis = () => {
                if (dlg && dlg.open) dlg.close();
            };
            if ($('closeGroupAnalysisDialog')) $('closeGroupAnalysisDialog').onclick = closeGroupAnalysis;
            if ($('closeGroupAnalysisBtn')) $('closeGroupAnalysisBtn').onclick = closeGroupAnalysis;
            if (dlg) {
                dlg.onclick = event => {
                    if (event.target === dlg) closeGroupAnalysis();
                };
            }

            $('groupJumpChatBtn').onclick = async () => {
                closeGroupAnalysis();
                switchView('chat');
                await openConversation(data.conversation.id);
            };

            dlg.showModal();
            if (pendingPersonaStyle) void persistPersonaStyle(data, pendingPersonaStyle, { retry: true });
        } catch (error) {
            showToast(error.message, true);
        } finally {
            setLoading(false);
        }
    }

    function renderGroupMemberRows(items) {
        const body = $('groupMemberTable');
        if (!body) return;
        body.replaceChildren();

        const query = ($('groupMemberSearch')?.value || '').trim().toLowerCase();
        const displayItems = query
            ? items.filter(m => (m.sender_name || '').toLowerCase().includes(query) || (m.sender_id || '').toLowerCase().includes(query))
            : items;

        if (!displayItems.length) {
            const row = document.createElement('tr');
            row.innerHTML = '<td colspan="8" style="text-align:center;color:var(--muted);padding:18px;">未找到匹配的群成员</td>';
            body.append(row);
            return;
        }

        displayItems.forEach(item => {
            const row = document.createElement('tr');

            // Member name & ID
            const memberTd = document.createElement('td');
            const strong = document.createElement('strong');
            strong.textContent = `${item.sender_name || '未知'}${item.is_me ? ' （我）' : ''}`;
            const idSmall = document.createElement('small');
            idSmall.textContent = item.sender_id || '-';
            idSmall.style.display = 'block';
            idSmall.style.color = 'var(--muted)';
            idSmall.style.fontSize = '10px';
            memberTd.title = `${item.sender_name || '未知'}\n${item.sender_id || '-'}`;
            memberTd.append(strong, idSmall);

            // Role badge
            const roleTd = document.createElement('td');
            const canEditPersonaStyle = state.user?.role === 'admin';
            const badge = document.createElement(canEditPersonaStyle ? 'button' : 'span');
            if (canEditPersonaStyle) badge.type = 'button';
            badge.className = `role-badge role-badge-${item.role_level || 'low'}`;
            badge.textContent = personaRoleLabel(item.role_level);
            badge.title = canEditPersonaStyle
                ? `当前：${personaStyleSeries[currentPersonaStyle()].label}系列；点击切换下一系列并自动保存`
                : `当前：${personaStyleSeries[currentPersonaStyle()].label}系列`;
            if (canEditPersonaStyle) {
                badge.setAttribute('aria-label', `${badge.textContent}，点击切换画像风格`);
                badge.addEventListener('click', cyclePersonaStyle);
            }
            roleTd.append(badge);

            // Message count & progress bar
            const countTd = document.createElement('td');
            const pctBox = document.createElement('div');
            pctBox.className = 'msg-pct-bar';
            const pctTrack = document.createElement('span');
            pctTrack.className = 'msg-pct-track';
            const pctFill = document.createElement('i');
            pctFill.className = 'msg-pct-fill';
            pctFill.style.width = `${Math.min(100, item.message_percent || 0)}%`;
            pctTrack.append(pctFill);
            const countLabel = document.createElement('span');
            countLabel.textContent = `${formatNumber(item.message_count)} 条 (${item.message_percent}%)`;
            pctBox.append(pctTrack, countLabel);
            countTd.append(pctBox);

            // Active days
            const daysTd = document.createElement('td');
            daysTd.textContent = `${formatNumber(item.active_days)} 天`;

            // Daily frequency
            const freqTd = document.createElement('td');
            freqTd.textContent = `${item.daily_frequency || 0} 条/天`;

            // Avg length
            const lenTd = document.createElement('td');
            lenTd.textContent = `${item.average_length || 0} 字`;

            // Avg response
            const respTd = document.createElement('td');
            respTd.textContent = item.average_response_minutes !== null ? responseLabel(item.average_response_minutes) : '-';

            // Last message time
            const lastTd = document.createElement('td');
            lastTd.textContent = item.last_message_time ? item.last_message_time.slice(0, 16) : '-';

            row.append(memberTd, roleTd, countTd, daysTd, freqTd, lenTd, respTd, lastTd);
            body.append(row);
        });
    }

    function openImportDialog() {
        $('importDialog').showModal();
    }

    async function importFiles(fileList, options = {}) {
        const files = [...fileList].filter(file => /\.txt$/i.test(file.name));
        if (!files.length) {
            showToast('选定目录中没有 TXT 文件', true);
            return;
        }
        $('importDialog').close();
        switchView('manage');
        $('importPanel').hidden = false;
        $('importLog').replaceChildren();
        let processed = 0;
        let imported = 0;
        let skipped = 0;
        let failed = 0;
        const batchSize = 20;
        for (let start = 0; start < files.length; start += batchSize) {
            const batch = files.slice(start, start + batchSize);
            const form = new FormData();
            const relativePaths = batch.map(file => file.webkitRelativePath || file.relativePath || file.name);
            form.append('relativePaths', JSON.stringify(relativePaths));
            form.append('modifiedAts', JSON.stringify(batch.map(file => file.lastModified || 0)));
            if (options.dataKind === 'test') form.append('dataKind', 'test');
            batch.forEach(file => form.append('files', file, file.name));
            $('importStage').textContent = `正在导入 ${relativePaths[0]}`;
            try {
                const result = await apiUpload('/api/chat-history/import', form);
                imported += Number(result.imported || 0);
                skipped += Number(result.skipped || 0);
                failed += (result.errors || []).length;
                (result.results || []).forEach(item => appendImportLog(`${item.skipped ? '跳过未变更' : '已导入'} · ${item.relativePath} · ${formatNumber(item.messageCount)} 条`, 'ok'));
                (result.errors || []).forEach(item => appendImportLog(`失败 · ${item.relativePath} · ${item.error}`, 'error'));
            } catch (error) {
                failed += batch.length;
                appendImportLog(`批次导入失败 · ${error.message}`, 'error');
            }
            processed += batch.length;
            const percent = Math.round(processed / files.length * 100);
            $('importProgress').style.width = `${percent}%`;
            $('importCount').textContent = `${processed} / ${files.length}`;
        }
        $('importStage').textContent = `导入完成：新增/更新 ${imported}，跳过 ${skipped}，失败 ${failed}`;
        showToast(failed ? '导入完成，部分文件失败' : '聊天记录导入完成', Boolean(failed));
        state.conversationCache.clear();
        await Promise.all([loadSources(), loadConversations(true)]);
        $('directoryInput').value = '';
        $('filesInput').value = '';
    }

    async function importTestData() {
        $('importDialog').close();
        setLoading(true, '正在生成全场景测试数据…');
        try {
            if (!state.settings.mySenderId) {
                try {
                    const res = await API.put('/api/chat-history/settings', { mySenderId: 'f84300033' });
                    state.settings.mySenderId = res.mySenderId;
                    $('mySenderId').value = res.mySenderId;
                } catch (_err) { /* ignore */ }
            }
            const myId = state.settings.mySenderId || 'f84300033';
            const files = window.ChatTestData ? window.ChatTestData.createTestFiles(myId) : [];
            if (!files.length) throw new Error('测试数据生成器未就绪，请检查脚本加载');
            await importFiles(files, { dataKind: 'test' });
            showToast('全场景测试聊天数据已导入成功！');
            switchView('chat');
            if (state.conversations && state.conversations.length) {
                await openConversation(state.conversations[0].id);
            }
        } catch (error) {
            showToast(`导入测试数据失败：${error.message}`, true);
        } finally {
            setLoading(false);
        }
    }

    function appendImportLog(message, kind) {
        const line = document.createElement('div');
        line.className = kind === 'error' ? 'log-error' : 'log-ok';
        line.textContent = `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${message}`;
        $('importLog').append(line);
        $('importLog').scrollTop = $('importLog').scrollHeight;
    }

    let activeConfirmDialog = null;

    function openConfirmDialog({
        tone = 'info',
        icon = '💬',
        title = '确认操作',
        badge = '',
        lead = '',
        items = [],
        preview = null,
        note = '',
        cancelText = '取消',
        confirmText = '确定'
    } = {}) {
        const dialog = $('appConfirmDialog');
        if (!dialog) return Promise.resolve(false);
        if (activeConfirmDialog) activeConfirmDialog(false);

        const previousFocus = document.activeElement;
        dialog.dataset.tone = tone;
        $('appConfirmIcon').textContent = icon;
        $('appConfirmTitle').textContent = title;

        const badgeEl = $('appConfirmBadge');
        badgeEl.textContent = badge;
        badgeEl.hidden = !badge;

        const leadEl = $('appConfirmLead');
        leadEl.textContent = lead;
        leadEl.hidden = !lead;

        const panelEl = $('appConfirmPanel');
        const pointsEl = $('appConfirmPoints');
        pointsEl.replaceChildren();
        if (Array.isArray(items) && items.length) {
            items.forEach(item => {
                const li = document.createElement('li');
                li.className = 'app-confirm-point';
                const iconSpan = document.createElement('span');
                iconSpan.className = 'app-confirm-point-icon';
                iconSpan.setAttribute('aria-hidden', 'true');
                iconSpan.textContent = item.icon || '•';
                const textDiv = document.createElement('div');
                textDiv.className = 'app-confirm-point-text';
                if (item.label) {
                    const strong = document.createElement('strong');
                    strong.textContent = `${item.label}：`;
                    textDiv.append(strong);
                }
                const span = document.createElement('span');
                span.textContent = item.text || '';
                textDiv.append(span);
                li.append(iconSpan, textDiv);
                pointsEl.append(li);
            });
            panelEl.hidden = false;
        } else {
            panelEl.hidden = true;
        }

        const previewEl = $('appConfirmPreview');
        if (preview && (preview.title || preview.meta)) {
            const tagEl = $('appConfirmPreviewTag');
            tagEl.textContent = preview.tag || '';
            tagEl.hidden = !preview.tag;
            $('appConfirmPreviewTitle').textContent = preview.title || '';
            const metaEl = $('appConfirmPreviewMeta');
            metaEl.replaceChildren();
            if (preview.meta) {
                const code = document.createElement('code');
                code.textContent = preview.meta;
                metaEl.append(code);
                metaEl.hidden = false;
            } else {
                metaEl.hidden = true;
            }
            previewEl.hidden = false;
        } else {
            previewEl.hidden = true;
        }

        const noteEl = $('appConfirmNote');
        noteEl.textContent = note;
        noteEl.hidden = !note;

        const cancelBtn = $('cancelAppConfirmBtn');
        const okBtn = $('okAppConfirmBtn');
        const closeBtn = $('closeAppConfirmDialog');
        cancelBtn.textContent = cancelText;
        okBtn.textContent = confirmText;
        okBtn.className = `btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`;

        return new Promise(resolve => {
            let settled = false;
            let backdropPointerDown = false;
            const cleanup = () => {
                okBtn.removeEventListener('click', onOk);
                cancelBtn.removeEventListener('click', onCancel);
                closeBtn?.removeEventListener('click', onCancel);
                dialog.removeEventListener('pointerdown', onPointerDown);
                dialog.removeEventListener('click', onBackdropClick);
                dialog.removeEventListener('cancel', onDialogCancel);
                dialog.removeEventListener('close', onDialogClose);
            };
            const finish = result => {
                if (settled) return;
                settled = true;
                cleanup();
                if (activeConfirmDialog === finish) activeConfirmDialog = null;
                if (dialog.open) dialog.close();
                if (previousFocus instanceof HTMLElement && document.contains(previousFocus)) {
                    previousFocus.focus();
                }
                resolve(Boolean(result));
            };
            const onOk = () => finish(true);
            const onCancel = () => finish(false);
            const onPointerDown = event => { backdropPointerDown = event.target === dialog; };
            const onBackdropClick = event => {
                if (backdropPointerDown && event.target === dialog) finish(false);
                backdropPointerDown = false;
            };
            const onDialogCancel = event => {
                event.preventDefault();
                finish(false);
            };
            const onDialogClose = () => finish(false);

            activeConfirmDialog = finish;
            okBtn.addEventListener('click', onOk);
            cancelBtn.addEventListener('click', onCancel);
            closeBtn?.addEventListener('click', onCancel);
            dialog.addEventListener('pointerdown', onPointerDown);
            dialog.addEventListener('click', onBackdropClick);
            dialog.addEventListener('cancel', onDialogCancel);
            dialog.addEventListener('close', onDialogClose);

            if (dialog.open) dialog.close();
            dialog.showModal();
            requestAnimationFrame(() => {
                (tone === 'danger' ? cancelBtn : okBtn).focus();
            });
        });
    }

    async function clearTestData() {
        const confirmed = await openConfirmDialog({
            tone: 'danger',
            icon: '🗑️',
            title: '清空测试聊天数据',
            badge: '仅清空测试数据',
            lead: '确认要清空所有一键导入的测试聊天数据吗？',
            items: [
                { icon: '🧹', label: '清理范围', text: '删除已标记的测试数据及可识别的旧版测试会话。' },
                { icon: '🛡️', label: '保留真实记录', text: '真实导入的聊天记录将完整保留，不受任何影响。' },
                { icon: '⚡', label: '支持重新生成', text: '清空后可随时再次点击「一键导入测试数据」恢复。' }
            ],
            cancelText: '取消',
            confirmText: '确认清空'
        });
        if (!confirmed) return;
        setLoading(true, '正在清空测试数据…');
        try {
            const res = await API.post('/api/chat-history/sources/clear-test-data');
            showToast(`已成功清空 ${res.deletedCount || 0} 个测试数据源！`);
            state.conversationCache.clear();
            state.activeConversation = null;
            $('chatEmpty').hidden = false;
            $('chatWorkspace').hidden = true;
            await Promise.all([loadSources(1), loadConversations(true)]);
            if (state.activeView === 'analytics') void loadStats();
        } catch (error) {
            showToast(error.message, true);
        } finally {
            setLoading(false);
        }
    }

    async function loadSources(page = 1) {
        if (!state.user || state.user.role !== 'admin') return;
        try {
            state.sourcePage = page;
            const q = $('sourceQuery') ? $('sourceQuery').value.trim() : '';
            const type = $('sourceType') ? $('sourceType').value : '';
            const data = await API.get(`/api/chat-history/sources?${queryString({ q, type, page, limit: 20 })}`);
            const sources = Array.isArray(data) ? data : (data.items || []);
            state.sourceTotal = data.total !== undefined ? data.total : sources.length;
            state.sourceTotalPages = data.totalPages || Math.max(1, Math.ceil(state.sourceTotal / 20));

            if ($('sourceTotalMeta')) {
                $('sourceTotalMeta').textContent = `共 ${formatNumber(state.sourceTotal)} 个数据源${q ? '（搜索结果）' : ''}`;
            }
            if ($('sourcePage')) {
                $('sourcePage').textContent = `${state.sourcePage} / ${state.sourceTotalPages}`;
            }
            if ($('sourcePrev')) $('sourcePrev').disabled = state.sourcePage <= 1;
            if ($('sourceNext')) $('sourceNext').disabled = state.sourcePage >= state.sourceTotalPages;

            const host = $('sourceList');
            host.replaceChildren();
            if (!sources.length) {
                const empty = document.createElement('div');
                empty.className = 'empty-state';
                empty.innerHTML = `<span>🗂️</span><h2>${q ? '没有匹配的数据源' : '尚未导入数据'}</h2><p>${q ? '尝试更改搜索关键词或类型筛选。' : '点击右上角导入 TXT 记录或测试数据。'}</p>`;
                host.append(empty);
                return;
            }
            sources.forEach(source => {
                const row = document.createElement('div');
                row.className = 'source-item';
                
                const info = document.createElement('div');
                info.className = 'source-info';

                const headLine = document.createElement('div');
                headLine.className = 'source-headline';
                
                const typeBadge = document.createElement('span');
                typeBadge.className = `type-badge type-${source.conversation_type || 'other'}`;
                typeBadge.textContent = typeLabels[source.conversation_type] || '其他';

                const name = document.createElement('strong');
                name.className = 'source-name';
                name.textContent = source.display_name || source.relative_path;

                const countBadge = document.createElement('span');
                countBadge.className = 'source-count-badge';
                countBadge.textContent = `${formatNumber(source.message_count)} 条消息`;

                headLine.append(typeBadge, name, countBadge);

                const meta = document.createElement('small');
                meta.className = 'source-meta';
                const sizeStr = formatBytes(source.file_size);
                meta.textContent = `${source.relative_path} · 大小: ${sizeStr} · 导入时间: ${source.imported_at ? source.imported_at.replace('T', ' ').slice(0, 19) : '-'}`;

                info.append(headLine, meta);

                const remove = document.createElement('button');
                remove.className = 'danger-btn';
                remove.type = 'button';
                remove.textContent = '删除';
                remove.addEventListener('click', () => {
                    openDeleteSourceDialog(source);
                });
                row.append(info, remove);
                host.append(row);
            });
        } catch (error) { showToast(error.message, true); }
    }

    let pendingDeleteSource = null;

    function openDeleteSourceDialog(source) {
        if (!source) return;
        pendingDeleteSource = source;
        const dialog = $('deleteSourceDialog');
        if (!dialog) return;

        const typeBadge = $('deleteSourceTypeBadge');
        if (typeBadge) {
            typeBadge.className = `type-badge type-${source.conversation_type || 'other'}`;
            typeBadge.textContent = typeLabels[source.conversation_type] || '其他';
        }

        const nameEl = $('deleteSourceName');
        if (nameEl) {
            nameEl.textContent = source.display_name || source.relative_path || '未命名数据源';
        }

        const countBadge = $('deleteSourceCountBadge');
        if (countBadge) {
            countBadge.textContent = `${formatNumber(source.message_count)} 条消息`;
        }

        const metaEl = $('deleteSourceMeta');
        if (metaEl) {
            const sizeStr = formatBytes(source.file_size);
            const importTime = source.imported_at ? source.imported_at.replace('T', ' ').slice(0, 19) : '-';
            metaEl.textContent = `${source.relative_path || ''} · 大小: ${sizeStr} · 导入时间: ${importTime}`;
        }

        const confirmBtn = $('confirmDeleteSourceBtn');
        if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.textContent = '确认删除';
        }

        dialog.showModal();
    }

    function parserRuleTypeLabel(type) {
        return { contains: '包含', prefix: '开头匹配', exact: '整行相等', regex: '正则' }[type] || type;
    }

    function openParserRuleDialog(rule = null) {
        $('parserRuleDialogTitle').textContent = rule ? '编辑排除规则' : '新增排除规则';
        $('parserRuleId').value = rule ? rule.id : '';
        $('parserRuleName').value = rule ? rule.name : '';
        $('parserRuleType').value = rule ? rule.match_type : 'contains';
        $('parserRulePattern').value = rule ? rule.pattern : '';
        $('parserRuleEnabled').checked = rule ? Boolean(rule.enabled) : true;
        $('parserRuleDialog').showModal();
    }

    function renderParserRules() {
        const host = $('parserRuleList');
        host.replaceChildren();
        if (!state.parserRules.length) {
            host.innerHTML = '<div class="empty-state compact-empty"><span>🧩</span><h2>暂无排除规则</h2><p>新增规则后，匹配的脚本行将保留在上一条消息正文中。</p></div>';
            return;
        }
        state.parserRules.forEach(rule => {
            const row = document.createElement('div');
            row.className = `rule-item${rule.enabled ? '' : ' disabled'}`;
            const info = document.createElement('div');
            info.className = 'rule-info';
            const title = document.createElement('div');
            const name = document.createElement('strong');
            name.textContent = rule.name;
            const type = document.createElement('span');
            type.className = 'type-badge';
            type.textContent = parserRuleTypeLabel(rule.match_type);
            const source = document.createElement('span');
            source.className = `rule-status ${rule.enabled ? 'enabled' : ''}`;
            source.textContent = rule.enabled ? '已启用' : '已停用';
            title.append(name, type, source);
            const pattern = document.createElement('code');
            pattern.textContent = rule.pattern;
            info.append(title, pattern);
            const actions = document.createElement('div');
            actions.className = 'rule-actions';
            const toggle = document.createElement('button');
            toggle.className = 'btn btn-small';
            toggle.type = 'button';
            toggle.textContent = rule.enabled ? '停用' : '启用';
            toggle.addEventListener('click', async () => {
                try {
                    await API.put(`/api/chat-history/parser-rules/${rule.id}`, { enabled: !rule.enabled });
                    await loadParserRules();
                    showToast(`规则已${rule.enabled ? '停用' : '启用'}，重新导入后生效`);
                } catch (error) { showToast(error.message, true); }
            });
            const edit = document.createElement('button');
            edit.className = 'btn btn-small';
            edit.type = 'button';
            edit.textContent = '编辑';
            edit.addEventListener('click', () => openParserRuleDialog(rule));
            const remove = document.createElement('button');
            remove.className = 'danger-btn';
            remove.type = 'button';
            remove.textContent = '删除';
            remove.addEventListener('click', async () => {
                const confirmed = await openConfirmDialog({
                    tone: 'danger',
                    icon: '⚠️',
                    title: '确认删除排除规则',
                    badge: '规则移除',
                    lead: '确认要删除以下脚本误识别排除规则吗？',
                    preview: {
                        tag: parserRuleTypeLabel(rule.match_type),
                        title: rule.name,
                        meta: rule.pattern
                    },
                    note: '规则删除后，需要重新选择原聊天目录导入才会生效。',
                    cancelText: '取消',
                    confirmText: '确认删除'
                });
                if (!confirmed) return;
                try {
                    await API.delete(`/api/chat-history/parser-rules/${rule.id}`);
                    await loadParserRules();
                    showToast('规则已删除，重新导入后生效');
                } catch (error) { showToast(error.message, true); }
            });
            actions.append(toggle, edit, remove);
            row.append(info, actions);
            host.append(row);
        });
    }

    async function loadParserRules() {
        if (!state.user || state.user.role !== 'admin') return;
        try {
            const data = await API.get('/api/chat-history/parser-rules');
            state.parserRules = data.items || [];
            renderParserRules();
        } catch (error) { showToast(error.message, true); }
    }

    function wechatHint(username, status) {
        if (!status) return `${username} · 我的微信 · 仅自己可见`;
        const parts = [`${username} · 我的微信 · 仅自己可见`];
        if (status.running) parts.push(`同步中${status.progress && status.progress.inserted ? ` +${status.progress.inserted.toLocaleString()} 条` : '…'}`);
        else parts.push(`${Number(status.messages || 0).toLocaleString()} 条消息`);
        if (status.lastSyncAt && !status.running) parts.push(`同步于 ${new Date(status.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
        if (status.lastError && !/SQLITE_BUSY|database is locked/i.test(status.lastError)) parts.push(`⚠️ ${status.lastError}`);
        return parts.join(' · ');
    }

    function setupDatasetSwitch(status) {
        const usable = Boolean(status && (status.enabled || (status.canManage && status.available)));
        if (dataset === 'wechat' && !(status && status.enabled)) {
            dataset = 'team';
            try { localStorage.setItem(DATASET_KEY, 'team'); } catch (_error) {}
        }
        document.body.classList.toggle('dataset-wechat', dataset === 'wechat');
        if (dataset === 'wechat') {
            const hint = document.querySelector('#chatEmpty p');
            if (hint) hint.textContent = '在左侧打开聊天；本机微信的新消息会自动同步进来，只有你自己能看到。';
        }
        $('datasetSwitch').hidden = !usable;
        $('wechatSyncButton').hidden = !(dataset === 'wechat' && status && status.canManage);
        document.querySelectorAll('#datasetSwitch .dataset-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.dataset === dataset);
            btn.onclick = () => switchDataset(btn.dataset.dataset, status);
        });
    }

    let datasetSwitching = false;
    async function switchDataset(next, status) {
        if (next === dataset || datasetSwitching) return;
        if (next === 'wechat' && !(status && status.enabled)) {
            const ok = await openConfirmDialog({
                tone: 'wechat',
                icon: '🔒',
                title: '开启「我的微信」',
                badge: '私有库 · 仅本人可见',
                lead: '将本机微信聊天记录导入个人私有库，并跟随微信实时增量同步。',
                items: [
                    { icon: '💬', label: '导入范围', text: '同步本机微信文字消息（图片、语音等以占位符显示）。' },
                    { icon: '🛡️', label: '隐私隔离', text: '仅本人账号可见，团队成员不可见，且不进入全局备份。' },
                    { icon: '⏱️', label: '后台同步', text: '首次导入在后台执行，约需几分钟，期间可正常浏览。' }
                ],
                cancelText: '取消',
                confirmText: '立即开启'
            });
            if (!ok) return;
            datasetSwitching = true;
            setLoading(true, '正在开启「我的微信」…');
            try {
                await API.post('/api/chat-history/wechat/enable', {});
            } catch (error) {
                datasetSwitching = false;
                setLoading(false);
                showToast(error.message, true);
                return;
            }
        }
        try { localStorage.setItem(DATASET_KEY, next); } catch (_error) {}
        window.location.reload();
    }

    let wechatWatchTimer = null;
    function watchWechatSync() {
        clearTimeout(wechatWatchTimer);
        $('wechatSyncButton').classList.add('syncing');
        $('wechatSyncButton').textContent = '同步中…';
        wechatWatchTimer = setTimeout(async () => {
            const status = await API.get('/api/chat-history/wechat/status').catch(() => null);
            if (state.user) $('tenantHint').textContent = wechatHint(state.user.username, status);
            if (status && status.running) return watchWechatSync();
            $('wechatSyncButton').classList.remove('syncing');
            $('wechatSyncButton').textContent = '立即同步';
            const freshList = await loadConversationsIncremental().catch(() => null);
            const active = state.activeConversation;
            if (active && !state.chatHits.length && $('searchReturnBanner').hidden) {
                const updatedSummary = Array.isArray(freshList) ? freshList.find(c => c.id === active.id) : null;
                if (!updatedSummary || updatedSummary.last_message_time !== active.last_message_time || Number(updatedSummary.message_count) !== Number(active.message_count)) {
                    const fresh = await fetchConversationData(active.id).catch(() => null);
                    if (fresh) applyConversationIncremental(fresh, active.id);
                }
            }
            if (status && status.lastError && !/SQLITE_BUSY|database is locked/i.test(status.lastError)) showToast(status.lastError, true);
            lastWechatSyncAt = status && status.lastSyncAt || lastWechatSyncAt;
        }, 3000);
    }

    // ---------- 微信实时发送输入框与乐观消息 ----------
    const WECHAT_QUICK_EMOJIS = [
        '微笑', '呲牙', '破涕为笑', '偷笑', '憨笑', '得意', '害羞', '愉快',
        '旺柴', '好的', '666', '强', '鼓掌', '握手', '抱拳', '合十',
        '爱心', '玫瑰', '庆祝', '礼物', '红包', '啤酒', '咖啡', '蛋糕',
        '捂脸', '吃瓜', '机智', '加油', '耶', 'OK', 'Emm', '社会社会',
        '流泪', '委屈', '快哭了', '尴尬', '汗', '裂开', '发怒', '再见'
    ];
    const postSendRefreshTimers = new Map();

    function formatLocalTimeHHMM(iso) {
        const d = iso ? new Date(iso) : new Date();
        if (Number.isNaN(d.getTime())) return '';
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }

    function formatLocalTimestamp(iso) {
        const d = iso ? new Date(iso) : new Date();
        if (Number.isNaN(d.getTime())) return '';
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }

    function normalizePendingText(text) {
        return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    }

    function reconcilePendingWechatMessages(conversationId, syncedMessages) {
        const list = state.pendingMessages.get(conversationId);
        if (!list || !list.length || !Array.isArray(syncedMessages)) return [];
        const recent = syncedMessages.slice(-40);
        const removed = [];
        const remaining = list.filter(pending => {
            if (pending.status !== 'sent') return true;
            const targetText = normalizePendingText(pending.text);
            const matched = recent.some(msg => {
                const isMine = !state.settings.mySenderId || String(msg.sender_id) === String(state.settings.mySenderId);
                if (!isMine) return false;
                if (normalizePendingText(msg.content) !== targetText) return false;
                return msg.id == null || !pending.afterMessageId || Number(msg.id) > Number(pending.afterMessageId);
            });
            if (matched) removed.push(pending);
            return !matched;
        });
        if (remaining.length) state.pendingMessages.set(conversationId, remaining);
        else state.pendingMessages.delete(conversationId);
        return removed;
    }

    function updatePendingWechatRowDom(row, item) {
        if (!row || !item) return;
        row.className = `message-row mine first tail is-optimistic is-${item.status}`;
        const meta = row.querySelector('.message-meta');
        if (meta) meta.textContent = formatLocalTimeHHMM(item.sentAt || item.createdAt);
        const statusEl = row.querySelector('.optimistic-status');
        if (!statusEl) return;
        statusEl.className = `optimistic-status is-${item.status}`;
        statusEl.replaceChildren();
        statusEl.removeAttribute('title');
        if (item.status === 'sending') {
            statusEl.textContent = '发送中…';
        } else if (item.status === 'sent') {
            statusEl.textContent = '✓ 已发送';
        } else {
            statusEl.textContent = '发送失败';
            if (item.error) statusEl.title = item.error;
            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'optimistic-retry-btn';
            retryBtn.textContent = '重试';
            retryBtn.addEventListener('click', () => { void sendWechatMessage(item.text, item); });
            statusEl.append(retryBtn);
        }
    }

    function createPendingWechatRow(item, { animate = false } = {}) {
        const row = document.createElement('div');
        row.className = `message-row mine first tail is-optimistic is-${item.status}${animate ? ' msg-incoming' : ''}`;
        row.dataset.pendingId = item.id;
        const slot = document.createElement('div');
        slot.className = 'ava-slot';
        slot.append(makeAvatar('我', wechatUsername(state.settings.mySenderId)));
        const column = document.createElement('div');
        column.className = 'msg-col';
        const meta = document.createElement('div');
        meta.className = 'message-meta';
        meta.textContent = formatLocalTimeHHMM(item.sentAt || item.createdAt);
        column.append(meta);
        const wrap = document.createElement('div');
        wrap.className = 'bubble-wrap';
        const bubble = document.createElement('div');
        bubble.className = 'bubble';
        appendLinkified(bubble, item.text, '', emojify);
        const statusEl = document.createElement('span');
        statusEl.className = `optimistic-status is-${item.status}`;
        wrap.append(bubble, statusEl);
        column.append(wrap);
        row.append(slot, column);
        updatePendingWechatRowDom(row, item);
        if (animate) {
            row.classList.add('msg-incoming');
            setTimeout(() => row.classList.remove('msg-incoming'), 500);
        }
        return row;
    }

    function appendPendingWechatMessages(host, conversationId) {
        const list = state.pendingMessages.get(conversationId);
        if (!list || !list.length) return;
        list.forEach(item => host.append(createPendingWechatRow(item, { animate: false })));
    }

    function closeWechatEmojiPopover() {
        const pop = $('wechatEmojiPopover');
        const btn = $('wechatEmojiBtn');
        if (pop) pop.hidden = true;
        if (btn) btn.classList.remove('active');
    }

    function renderWechatEmojiPopover() {
        const pop = $('wechatEmojiPopover');
        if (!pop || pop.dataset.built === '1') return;
        pop.dataset.built = '1';
        WECHAT_QUICK_EMOJIS.forEach(key => {
            const glyph = WECHAT_EMOJI[key];
            if (!glyph) return;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'wechat-emoji-item';
            btn.textContent = glyph;
            btn.title = `[${key}]`;
            btn.addEventListener('click', () => {
                insertAtWechatCursor(`[${key}]`);
                closeWechatEmojiPopover();
            });
            pop.append(btn);
        });
    }

    function insertAtWechatCursor(snippet) {
        const input = $('wechatComposerInput');
        if (!input || input.disabled) return;
        const start = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
        const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : input.value.length;
        input.value = input.value.slice(0, start) + snippet + input.value.slice(end);
        const nextPos = start + snippet.length;
        input.focus();
        input.setSelectionRange(nextPos, nextPos);
        if (state.activeConversation) state.drafts.set(state.activeConversation.id, input.value);
        autoResizeWechatInput();
        updateWechatSendButtonState();
    }

    function autoResizeWechatInput() {
        const input = $('wechatComposerInput');
        if (!input) return;
        input.style.height = 'auto';
        input.style.height = `${Math.max(42, Math.min(132, input.scrollHeight))}px`;
    }

    function setWechatComposerFeedback(message = '', tone = '') {
        const el = $('wechatComposerFeedback');
        if (!el) return;
        el.textContent = message;
        el.className = `wechat-composer-feedback${tone ? ` is-${tone}` : ''}`;
    }

    function updateWechatSendButtonState() {
        const input = $('wechatComposerInput');
        const btn = $('wechatSendBtn');
        const countEl = $('wechatCharCount');
        if (!input || !btn) return;
        const len = input.value.length;
        const hasText = Boolean(input.value.trim());
        const canSend = Boolean(state.wechatSendStatus && state.wechatSendStatus.canSend);
        btn.disabled = state.sendingWechat || !canSend || !hasText;
        btn.classList.toggle('is-sending', state.sendingWechat);
        btn.textContent = state.sendingWechat ? '发送中…' : '发送';
        if (countEl) {
            countEl.hidden = len < 500;
            countEl.textContent = `${len} / 4000`;
            countEl.classList.toggle('is-near', len >= 3600);
        }
    }

    function updateWechatComposer() {
        const host = $('wechatComposer');
        if (!host) return;
        const st = state.wechatSendStatus;
        const conv = state.activeConversation;
        const visible = dataset === 'wechat' && Boolean(conv) && Boolean(st && !st.hidden);
        host.hidden = !visible;
        if (!visible) return;

        const badge = $('wechatSendStatusBadge');
        const statusText = $('wechatSendStatusText');
        const input = $('wechatComposerInput');
        const canSend = Boolean(st && st.canSend);

        if (badge && statusText) {
            badge.classList.toggle('is-ready', canSend);
            badge.classList.toggle('is-warn', !canSend);
            statusText.textContent = canSend ? 'Mac 微信就绪' : 'Mac 微信未就绪 · 点击重检';
            badge.title = st && st.reason ? `${st.reason}（点击重新检测）` : '点击重新检测 Mac 微信连接状态';
        }
        if (input) {
            const convId = conv.id;
            if (input.dataset.forConversation !== convId) {
                input.dataset.forConversation = convId;
                input.value = state.drafts.get(convId) || '';
                setWechatComposerFeedback(canSend ? '' : (st && st.reason ? st.reason : ''), canSend ? '' : 'error');
            }
            input.placeholder = canSend
                ? `给「${conv.display_name || '对方'}」发微信消息…`
                : (st && st.reason ? st.reason : 'Mac 微信未就绪，暂时无法发送');
            input.disabled = !canSend && !input.value;
            autoResizeWechatInput();
        }
        updateWechatSendButtonState();
    }

    async function refreshWechatSendStatus(silent = true) {
        if (dataset !== 'wechat') return null;
        try {
            const st = await API.get(`/api/chat-history/wechat/send-status?_=${Date.now()}`);
            state.wechatSendStatus = st;
            updateWechatComposer();
            if (!silent) {
                showToast(st.canSend ? 'Mac 微信已就绪，可直接发送消息' : (st.reason || 'Mac 微信暂不可用'), !st.canSend);
            }
            return st;
        } catch (error) {
            if (!silent) showToast(error.message || '检测 Mac 微信状态失败', true);
            return null;
        }
    }

    function schedulePostSendRefresh(conversationId) {
        const old = postSendRefreshTimers.get(conversationId) || [];
        old.forEach(t => clearTimeout(t));
        const timers = [2200, 4800, 8200].map(delay => setTimeout(async () => {
            if (dataset !== 'wechat') return;
            try {
                const fresh = await fetchConversationData(conversationId);
                if (state.activeConversation && state.activeConversation.id === conversationId
                    && !state.chatHits.length && $('searchReturnBanner').hidden) {
                    applyConversationIncremental(fresh, conversationId);
                }
                await loadConversationsIncremental().catch(() => {});
            } catch (_err) { /* ignore transient sync poll errors */ }
        }, delay));
        postSendRefreshTimers.set(conversationId, timers);
    }

    async function sendWechatMessage(overrideText = null, retryItem = null) {
        const conv = state.activeConversation;
        const input = $('wechatComposerInput');
        if (!conv || dataset !== 'wechat' || state.sendingWechat) return;
        const text = overrideText !== null ? String(overrideText) : (input ? input.value : '');
        if (!text.trim()) return;
        if (!state.wechatSendStatus || !state.wechatSendStatus.canSend) {
            const refreshed = await refreshWechatSendStatus(true);
            if (!refreshed || !refreshed.canSend) {
                const msg = (refreshed && refreshed.reason) || 'Mac 微信未就绪，请先打开并登录微信';
                setWechatComposerFeedback(msg, 'error');
                showToast(msg, true);
                return;
            }
        }

        const convId = conv.id;
        const list = state.pendingMessages.get(convId) || [];
        let pending = retryItem;
        const host = $('messageList');
        if (pending) {
            pending.status = 'sending';
            pending.error = '';
            const existingRow = host?.querySelector(`.message-row[data-pending-id="${CSS.escape(pending.id)}"]`);
            if (existingRow) updatePendingWechatRowDom(existingRow, pending);
        } else {
            const maxMsgId = state.messages.reduce((max, m) => Math.max(max, Number(m.id) || 0), 0);
            pending = {
                id: `pending_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                text,
                status: 'sending',
                error: '',
                createdAt: new Date().toISOString(),
                sentAt: null,
                afterMessageId: maxMsgId
            };
            list.push(pending);
            state.pendingMessages.set(convId, list);
            if (input) {
                input.value = '';
                state.drafts.delete(convId);
                autoResizeWechatInput();
            }
            if (host) {
                host.querySelector(':scope > .empty-state')?.remove();
                host.append(createPendingWechatRow(pending, { animate: true }));
            }
        }

        state.sendingWechat = true;
        closeWechatEmojiPopover();
        setWechatComposerFeedback('正在通过 Mac 微信核验并发送…');
        updateWechatSendButtonState();
        const scroller = $('messageScroller');
        if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });

        try {
            const resp = await API.post(`/api/chat-history/conversations/${encodeURIComponent(convId)}/send`, { text });
            pending.status = 'sent';
            pending.sentAt = resp.sentAt || new Date().toISOString();
            const nowText = formatLocalTimestamp(pending.sentAt);
            patchConversationRow(convId, { last_message: text, last_message_time: nowText });
            setWechatComposerFeedback('已通过 Mac 微信发送，正在同步记录…', 'ok');
            const pendingRow = host?.querySelector(`.message-row[data-pending-id="${CSS.escape(pending.id)}"]`);
            if (pendingRow) updatePendingWechatRowDom(pendingRow, pending);
            schedulePostSendRefresh(convId);
            setTimeout(() => {
                if ($('wechatComposerFeedback')?.classList.contains('is-ok')) setWechatComposerFeedback('');
            }, 3500);
        } catch (error) {
            const errMsg = error && error.message ? error.message : '发送失败，请检查 Mac 微信后重试';
            pending.status = 'failed';
            pending.error = errMsg;
            setWechatComposerFeedback(errMsg, 'error');
            showToast(errMsg, true);
            if (input && !input.value && state.activeConversation && state.activeConversation.id === convId) {
                input.value = text;
                state.drafts.set(convId, text);
                autoResizeWechatInput();
            }
            const pendingRow = host?.querySelector(`.message-row[data-pending-id="${CSS.escape(pending.id)}"]`);
            if (pendingRow) updatePendingWechatRowDom(pendingRow, pending);
            if (/未运行|权限|锁定|未登录/.test(errMsg)) {
                void refreshWechatSendStatus(true);
            }
        } finally {
            state.sendingWechat = false;
            updateWechatSendButtonState();
            if (input && !input.disabled && state.activeConversation && state.activeConversation.id === convId) {
                input.focus();
            }
        }
    }

    // 「我的微信」后台实时增量同步：只差量更新有变化的会话行与当前会话新增气泡（绝不整页重绘）
    let lastWechatSyncAt = '';
    let liveRefreshRunning = false;
    async function refreshWechatLive() {
        if (dataset !== 'wechat' || document.hidden || liveRefreshRunning || $('wechatSyncButton').classList.contains('syncing')) return;
        liveRefreshRunning = true;
        try {
            const status = await API.get('/api/chat-history/wechat/status').catch(() => null);
            if (!status) return;
            if (state.user) $('tenantHint').textContent = wechatHint(state.user.username, status);
            if (!status.lastSyncAt || status.lastSyncAt === lastWechatSyncAt) return;
            const first = !lastWechatSyncAt;
            lastWechatSyncAt = status.lastSyncAt;
            if (first) return;

            const freshList = await loadConversationsIncremental().catch(() => null);
            const active = state.activeConversation;
            if (active && !state.chatHits.length && $('searchReturnBanner').hidden) {
                const updatedSummary = Array.isArray(freshList) ? freshList.find(c => c.id === active.id) : null;
                const hasPending = Boolean((state.pendingMessages.get(active.id) || []).length);
                const activeChanged = !updatedSummary
                    || updatedSummary.last_message_time !== active.last_message_time
                    || Number(updatedSummary.message_count) !== Number(active.message_count)
                    || hasPending;
                if (activeChanged) {
                    const fresh = await fetchConversationData(active.id).catch(() => null);
                    if (fresh && state.activeConversation && state.activeConversation.id === active.id) {
                        applyConversationIncremental(fresh, active.id);
                    }
                }
            }
        } finally {
            liveRefreshRunning = false;
        }
    }
    setInterval(() => void refreshWechatLive(), 5000);

    // 往上翻得较远时出现「回到最新」按钮；停在底部时，图片等内容加载撑高后自动保持贴底
    let stickToBottom = true;
    $('messageScroller').addEventListener('scroll', () => {
        const scroller = $('messageScroller');
        const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
        stickToBottom = distance < 80;
        updateJumpLatestButton();
    }, { passive: true });
    new ResizeObserver(() => {
        const scroller = $('messageScroller');
        if (stickToBottom && !state.chatHits.length) scroller.scrollTop = scroller.scrollHeight;
    }).observe($('messageList'));
    $('jumpToLatest').addEventListener('click', () => {
        state.unreadIncomingCount = 0;
        updateJumpLatestButton();
        const scroller = $('messageScroller');
        scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
        if (state.activeConversation) {
            API.put(`/api/chat-history/conversations/${encodeURIComponent(state.activeConversation.id)}/read`, {}).catch(() => {});
        }
    });

    $('wechatSyncButton').addEventListener('click', async () => {
        try {
            await API.post('/api/chat-history/wechat/sync', {});
            watchWechatSync();
        } catch (error) {
            showToast(error.message, true);
        }
    });

    $('wechatComposerInput')?.addEventListener('input', () => {
        if (state.activeConversation) state.drafts.set(state.activeConversation.id, $('wechatComposerInput').value);
        autoResizeWechatInput();
        updateWechatSendButtonState();
    });
    $('wechatComposerInput')?.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            void sendWechatMessage();
        }
    });
    $('wechatSendBtn')?.addEventListener('click', () => { void sendWechatMessage(); });
    $('wechatSendStatusBadge')?.addEventListener('click', () => { void refreshWechatSendStatus(false); });
    $('wechatEmojiBtn')?.addEventListener('click', event => {
        event.stopPropagation();
        renderWechatEmojiPopover();
        const pop = $('wechatEmojiPopover');
        if (!pop) return;
        const willOpen = pop.hidden;
        pop.hidden = !willOpen;
        $('wechatEmojiBtn').classList.toggle('active', willOpen);
    });
    document.addEventListener('click', event => {
        const pop = $('wechatEmojiPopover');
        if (pop && !pop.hidden && !pop.contains(event.target) && event.target !== $('wechatEmojiBtn')) {
            closeWechatEmojiPopover();
        }
    });

    async function initialize() {
        if (window.location.protocol === 'file:') {
            document.body.innerHTML = '<div class="empty-state" style="height:100vh"><span>🔒</span><h2>请从 Tools Platform 内打开</h2><p>此工具依赖平台的租户数据、登录鉴权和聊天服务。</p></div>';
            return;
        }
        applyTheme(state.theme);
        setTimeout(() => document.documentElement.classList.add('cv-ready'), 400);
        if (window.matchMedia) {
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
                if (state.theme === 'system') applyTheme('system');
            });
        }
        document.querySelectorAll('.theme-btn[data-theme]').forEach(btn => {
            btn.addEventListener('click', () => applyTheme(btn.dataset.theme));
        });
        setupInteractiveTableHeads();
        setupAnalyticsLazyLoading();
        setupConversationPaneResize();
        setLoading(true, '正在连接聊天记录服务…');
        try {
            const wechat = await API.get('/api/chat-history/wechat/status').catch(() => null);
            setupDatasetSwitch(wechat);
            const [user, settings] = await Promise.all([
                API.get('/api/auth/me'),
                withServiceProgress(API.get('/api/chat-history/settings'))
            ]);
            state.user = user;
            state.settings = settings;
            document.querySelectorAll('.admin-only').forEach(element => { element.hidden = user.role !== 'admin'; });
            $('tenantHint').textContent = dataset === 'wechat'
                ? wechatHint(user.username, wechat)
                : `${user.username} · 租户共享数据 · 个人状态独立`;
            if (dataset === 'wechat' && wechat) {
                lastWechatSyncAt = wechat.lastSyncAt || '';
                void refreshWechatSendStatus(true);
            }
            if (dataset === 'wechat' && wechat && wechat.running) watchWechatSync();
            $('mySenderId').value = settings.mySenderId || '';
            await loadConversations(true);
        } catch (error) {
            showToast(error.message, true);
        } finally {
            setLoading(false);
        }
    }

    let directoryDebounce;
    document.querySelectorAll('.top-tab').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));
    $('conversationQuery').addEventListener('input', () => { clearTimeout(conversationDebounce); conversationDebounce = setTimeout(() => loadConversations(true), 250); });
    $('conversationType').addEventListener('change', () => loadConversations(true));
    $('unreadFilter').addEventListener('click', () => { state.unreadOnly = !state.unreadOnly; $('unreadFilter').classList.toggle('active', state.unreadOnly); loadConversations(true); });
    $('pinnedFilter').addEventListener('click', () => { state.pinnedOnly = !state.pinnedOnly; $('pinnedFilter').classList.toggle('active', state.pinnedOnly); loadConversations(true); });
    $('loadMoreConversations').addEventListener('click', () => loadConversations(false));
    $('loadOlderMessages').addEventListener('click', loadOlderMessages);
    $('toggleChatSearchBtn')?.addEventListener('click', () => {
        const bar = $('chatSearchbar');
        const willShow = bar.hidden;
        bar.hidden = !willShow;
        $('toggleChatSearchBtn').classList.toggle('active', willShow);
        if (willShow) {
            $('chatSearch').focus();
            $('chatSearch').select();
        }
    });
    $('chatSearch').addEventListener('input', () => {
        $('clearChatInputBtn').hidden = !$('chatSearch').value.trim();
    });
    $('clearChatInputBtn')?.addEventListener('click', () => {
        $('chatSearch').value = '';
        $('clearChatInputBtn').hidden = true;
        $('chatSearch').focus();
    });
    $('chatSearchButton').addEventListener('click', runChatSearch);
    $('chatSearch').addEventListener('keydown', event => {
        if (event.key === 'Enter') runChatSearch();
        if (event.key === 'Escape') {
            if (!$('clearChatSearch').hidden) {
                $('clearChatSearch').click();
            } else {
                $('chatSearch').value = '';
                $('clearChatInputBtn').hidden = true;
            }
        }
    });
    $('chatHitPrev').addEventListener('click', () => showChatHit(state.chatHitIndex - 1));
    $('chatHitNext').addEventListener('click', () => showChatHit(state.chatHitIndex + 1));
    $('clearChatSearch').addEventListener('click', () => {
        $('chatSearch').value = '';
        $('clearChatInputBtn').hidden = true;
        $('clearChatSearch').hidden = true;
        $('chatHitNav').hidden = true;
        state.chatHits = [];
        if (state.activeConversation) openConversation(state.activeConversation.id);
    });
    function closeConvContextMenu() {
        const menu = $('convContextMenu');
        if (menu) {
            menu.hidden = true;
            menu.replaceChildren();
        }
        document.querySelectorAll('.conversation-item.is-context-target').forEach(el => el.classList.remove('is-context-target'));
    }

    async function toggleConversationPin(conversationId, explicitNext = null) {
        if (!conversationId || state.pinningIds.has(conversationId)) return;
        const listItem = state.conversations.find(c => c.id === conversationId) || null;
        const isActive = Boolean(state.activeConversation && state.activeConversation.id === conversationId);
        const currentPinned = Boolean(
            (isActive ? state.activeConversation.pinned : undefined)
            ?? (listItem ? listItem.pinned : undefined)
        );
        const next = explicitNext === null ? !currentPinned : Boolean(explicitNext);
        const displayName = (isActive && state.activeConversation.display_name) || (listItem && listItem.display_name) || '该会话';

        state.pinningIds.add(conversationId);
        // 乐观立即更新按钮与行状态，避免等待接口时误以为没点中而连点
        const applyLocalPin = pinnedBool => {
            const val = pinnedBool ? 1 : 0;
            if (state.activeConversation && state.activeConversation.id === conversationId) {
                state.activeConversation.pinned = val;
                $('pinButton')?.classList.toggle('active', pinnedBool);
            }
            if (listItem) listItem.pinned = val;
            patchConversationRow(conversationId, { pinned: val });
            const cached = state.conversationCache.get(conversationId);
            if (cached && cached.conversation) cached.conversation.pinned = val;
        };
        applyLocalPin(next);

        try {
            await API.put(`/api/chat-history/conversations/${encodeURIComponent(conversationId)}/pin`, { pinned: next });
            showToast(next ? `📌 已置顶「${displayName}」` : `已取消置顶「${displayName}」`);
            await loadConversationsIncremental().catch(() => loadConversations(true));
        } catch (error) {
            applyLocalPin(currentPinned);
            showToast(error?.message || '置顶操作失败，请稍后重试', true);
        } finally {
            state.pinningIds.delete(conversationId);
        }
    }

    function openConvContextMenu(event, conversationId) {
        const item = state.conversations.find(c => c.id === conversationId);
        const menu = $('convContextMenu');
        if (!item || !menu) return;
        event.preventDefault();
        closeConvContextMenu();

        const rowEl = $('conversationList')?.querySelector(`.conversation-item[data-id="${CSS.escape(conversationId)}"]`);
        rowEl?.classList.add('is-context-target');

        const isPinned = Boolean(item.pinned);
        const isActive = Boolean(state.activeConversation && state.activeConversation.id === conversationId);
        const unread = Number(item.unread_count || 0);

        const addItem = (icon, label, onClick, disabled = false) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'conv-ctx-item';
            btn.setAttribute('role', 'menuitem');
            btn.disabled = disabled;
            const ic = document.createElement('span');
            ic.className = 'conv-ctx-item-icon';
            ic.setAttribute('aria-hidden', 'true');
            ic.textContent = icon;
            const tx = document.createElement('span');
            tx.textContent = label;
            btn.append(ic, tx);
            btn.addEventListener('click', () => {
                closeConvContextMenu();
                onClick();
            });
            menu.append(btn);
        };

        addItem('📌', isPinned ? '取消置顶' : '置顶会话', () => { void toggleConversationPin(conversationId, !isPinned); }, state.pinningIds.has(conversationId));
        if (unread > 0) {
            addItem('✓', '标为已读', async () => {
                try {
                    await API.put(`/api/chat-history/conversations/${encodeURIComponent(conversationId)}/read`, {});
                    patchConversationRow(conversationId, { unread_count: 0 });
                    showToast(`已标为已读：${item.display_name}`);
                } catch (error) {
                    showToast(error?.message || '标记已读失败', true);
                }
            });
        }
        if (!isActive) {
            addItem('💬', '打开会话', () => { void openConversation(conversationId); });
        }
        const sep = document.createElement('div');
        sep.className = 'conv-ctx-sep';
        menu.append(sep);
        addItem('📋', '复制会话名称', async () => {
            try {
                await navigator.clipboard.writeText(item.display_name || '');
                showToast(`已复制：${item.display_name}`);
            } catch (_err) {
                showToast('复制失败', true);
            }
        });

        menu.hidden = false;
        const rect = menu.getBoundingClientRect();
        const pad = 8;
        const left = Math.min(Math.max(pad, event.clientX), Math.max(pad, window.innerWidth - rect.width - pad));
        const top = Math.min(Math.max(pad, event.clientY), Math.max(pad, window.innerHeight - rect.height - pad));
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
    }

    $('conversationList')?.addEventListener('contextmenu', event => {
        const row = event.target.closest?.('.conversation-item[data-id]');
        if (!row) return;
        openConvContextMenu(event, row.dataset.id);
    });
    $('conversationList')?.addEventListener('scroll', closeConvContextMenu, { passive: true });
    document.addEventListener('click', event => {
        const menu = $('convContextMenu');
        if (menu && !menu.hidden && !menu.contains(event.target)) closeConvContextMenu();
    });
    window.addEventListener('blur', closeConvContextMenu);
    window.addEventListener('resize', closeConvContextMenu);

    $('pinButton').addEventListener('click', () => {
        if (!state.activeConversation) return;
        void toggleConversationPin(state.activeConversation.id);
    });
    $('detailButton').addEventListener('click', () => { $('detailPane').hidden = false; });
    $('closeDetail').addEventListener('click', () => { $('detailPane').hidden = true; });
    $('chatAvatar').addEventListener('click', () => document.body.classList.remove('has-chat'));
    $('mobileBackToConversations')?.addEventListener('click', () => document.body.classList.remove('has-chat'));
    $('returnToSearchButton')?.addEventListener('click', returnToSearch);
    $('chatBackToSearch')?.addEventListener('click', returnToSearch);
    $('dismissSearchBanner')?.addEventListener('click', () => { $('searchReturnBanner').hidden = true; });
    $('searchForm').addEventListener('submit', event => { event.preventDefault(); runGlobalSearch(1); });
    $('searchPrev').addEventListener('click', () => runGlobalSearch(state.searchPage - 1));
    $('searchNext').addEventListener('click', () => runGlobalSearch(state.searchPage + 1));
    $('exportSearch').addEventListener('click', exportSearch);
    $('refreshStats').addEventListener('click', () => void refreshAnalytics());
    $('closeTableFilter')?.addEventListener('click', closeTableFilterPopover);
    $('cancelTableFilter')?.addEventListener('click', closeTableFilterPopover);
    $('tableFilterSearch')?.addEventListener('input', event => renderTableFilterOptions(event.target.value));
    $('selectAllFilterValues')?.addEventListener('click', () => {
        if (!state.activeTableFilter) return;
        state.activeTableFilter.selected = new Set(state.activeTableFilter.values);
        renderTableFilterOptions($('tableFilterSearch').value);
    });
    $('clearFilterValues')?.addEventListener('click', () => {
        if (!state.activeTableFilter) return;
        state.activeTableFilter.selected.clear();
        renderTableFilterOptions($('tableFilterSearch').value);
    });
    $('applyTableFilter')?.addEventListener('click', () => {
        const active = state.activeTableFilter;
        if (!active) return;
        const view = state.tableViews[active.tableName];
        if (active.selected.size === active.values.length) view.filters.delete(active.key);
        else view.filters.set(active.key, new Set(active.selected));
        closeTableFilterPopover();
        renderTable(active.tableName);
    });
    $('peopleQuery').addEventListener('input', () => { clearTimeout(peopleDebounce); peopleDebounce = setTimeout(loadPeopleOnly, 250); });
    let groupDebounce;
    async function loadGroupsOnly(options = {}) {
        const append = options.append === true;
        const page = state.analyticsPaging.groups;
        if (append && (page.loading || !page.hasMore)) return;
        const requestId = append ? page.requestId : ++page.requestId;
        page.loading = true;
        setLazyTableLoading('groups', append);
        try {
            const offset = append ? page.offset : 0;
            const data = await API.get(`/api/chat-history/stats/groups?${queryString({ q: ($('groupQuery')?.value || '').trim(), type: $('groupTypeFilter')?.value || '', limit: ANALYTICS_PAGE_SIZE, offset })}`);
            if (requestId !== page.requestId) return;
            renderGroups(applyAnalyticsPage('groups', data, append), data.total);
        } catch (error) { showToast(error.message, true); }
        finally {
            if (requestId === page.requestId) {
                page.loading = false;
                setLazyTableLoading('groups', false);
            }
        }
    }
    $('groupQuery')?.addEventListener('input', () => {
        clearTimeout(groupDebounce);
        groupDebounce = setTimeout(loadGroupsOnly, 250);
    });
    $('groupTypeFilter')?.addEventListener('change', loadGroupsOnly);
    $('directoryQuery')?.addEventListener('input', () => {
        clearTimeout(directoryDebounce);
        directoryDebounce = setTimeout(() => loadDirectory($('directoryQuery').value.trim()), 250);
    });
    $('exportDirectoryBtn')?.addEventListener('click', exportDirectory);
    $('closeUnidentifiedDialog')?.addEventListener('click', () => $('unidentifiedDialog').close());
    $('closeUnidentifiedBtn')?.addEventListener('click', () => $('unidentifiedDialog').close());
    $('closeEditPersonDialog')?.addEventListener('click', () => $('editPersonDialog').close());
    $('cancelEditPersonBtn')?.addEventListener('click', () => $('editPersonDialog').close());
    $('editPersonForm')?.addEventListener('submit', async event => {
        event.preventDefault();
        const senderId = $('editSenderId').value.trim();
        const senderName = $('editSenderName').value.trim();
        const aliasNames = $('editAliasNames').value.trim();
        const syncMessages = $('editSyncMessages').checked;
        if (!senderId || !senderName) return;
        setLoading(true, '正在保存人员映射…');
        try {
            await API.put(`/api/chat-history/directory/${encodeURIComponent(senderId)}`, {
                senderName,
                aliasNames,
                syncMessages
            });
            $('editPersonDialog').close();
            showToast('人员姓名映射已更新');
            state.conversationCache.clear();
            await Promise.all([loadStats(), loadConversations(true)]);
            if (state.activeConversation) openConversation(state.activeConversation.id);
        } catch (error) {
            showToast(error.message, true);
        } finally {
            setLoading(false);
        }
    });
    $('clearTestDataBtn')?.addEventListener('click', clearTestData);
    $('addParserRuleBtn')?.addEventListener('click', () => openParserRuleDialog());
    $('closeParserRuleDialog')?.addEventListener('click', () => $('parserRuleDialog').close());
    $('cancelParserRuleBtn')?.addEventListener('click', () => $('parserRuleDialog').close());
    $('parserRuleForm')?.addEventListener('submit', async event => {
        event.preventDefault();
        const id = $('parserRuleId').value;
        const payload = {
            name: $('parserRuleName').value.trim(),
            matchType: $('parserRuleType').value,
            pattern: $('parserRulePattern').value.trim(),
            enabled: $('parserRuleEnabled').checked
        };
        try {
            if (id) await API.put(`/api/chat-history/parser-rules/${encodeURIComponent(id)}`, payload);
            else await API.post('/api/chat-history/parser-rules', payload);
            $('parserRuleDialog').close();
            await loadParserRules();
            showToast('解析排除规则已保存，重新导入原目录后生效');
        } catch (error) { showToast(error.message, true); }
    });
    $('settingsButton').addEventListener('click', () => $('settingsDialog').showModal());
    $('saveSettings').addEventListener('click', async event => {
        event.preventDefault();
        try {
            const result = await API.put('/api/chat-history/settings', { mySenderId: $('mySenderId').value.trim() });
            state.settings.mySenderId = result.mySenderId;
            $('settingsDialog').close();
            showToast('我的工号已保存');
            if (state.activeConversation) openConversation(state.activeConversation.id);
            loadConversations(true);
        } catch (error) { showToast(error.message, true); }
    });
    ['importButton', 'manageImportButton'].forEach(id => $(id)?.addEventListener('click', openImportDialog));
    $('closeImportDialog')?.addEventListener('click', () => $('importDialog').close());
    $('chooseDirectory')?.addEventListener('click', () => $('directoryInput').click());
    $('chooseFiles')?.addEventListener('click', () => $('filesInput').click());
    $('chooseTestData')?.addEventListener('click', importTestData);
    $('manageTestDataButton')?.addEventListener('click', importTestData);
    $('emptyImportTestData')?.addEventListener('click', importTestData);
    $('emptyImportDirectory')?.addEventListener('click', openImportDialog);
    $('directoryInput')?.addEventListener('change', event => importFiles(event.target.files));
    $('filesInput')?.addEventListener('change', event => importFiles(event.target.files));
    $('sourceQuery')?.addEventListener('input', () => {
        clearTimeout(sourceDebounce);
        sourceDebounce = setTimeout(() => loadSources(1), 250);
    });
    $('sourceType')?.addEventListener('change', () => loadSources(1));
    $('sourcePrev')?.addEventListener('click', () => {
        if (state.sourcePage > 1) loadSources(state.sourcePage - 1);
    });
    $('sourceNext')?.addEventListener('click', () => {
        if (state.sourcePage < state.sourceTotalPages) loadSources(state.sourcePage + 1);
    });
    $('refreshSources')?.addEventListener('click', () => loadSources(state.sourcePage));
    $('closeDeleteSourceDialog')?.addEventListener('click', () => $('deleteSourceDialog')?.close());
    $('cancelDeleteSourceBtn')?.addEventListener('click', () => $('deleteSourceDialog')?.close());
    $('confirmDeleteSourceBtn')?.addEventListener('click', async () => {
        if (!pendingDeleteSource) return;
        const source = pendingDeleteSource;
        const confirmBtn = $('confirmDeleteSourceBtn');
        if (confirmBtn) {
            confirmBtn.disabled = true;
            confirmBtn.textContent = '正在删除…';
        }
        try {
            await API.delete(`/api/chat-history/sources/${encodeURIComponent(source.id)}`);
            $('deleteSourceDialog')?.close();
            showToast('数据源已成功删除');
            state.conversationCache.delete(source.conversation_id);
            pendingDeleteSource = null;
            await Promise.all([loadSources(state.sourcePage), loadConversations(true)]);
        } catch (error) {
            showToast(error.message, true);
        } finally {
            if (confirmBtn) {
                confirmBtn.disabled = false;
                confirmBtn.textContent = '确认删除';
            }
        }
    });
    let scrollMemoryTimer;
    $('messageScroller').addEventListener('scroll', () => {
        if (!state.activeConversation || !$('chatHitNav').hidden) return;
        clearTimeout(scrollMemoryTimer);
        scrollMemoryTimer = setTimeout(() => {
            localStorage.setItem(`chat-history-scroll:${state.activeConversation.id}`, String($('messageScroller').scrollTop));
        }, 100);
    }, { passive: true });

    function toggleCardFullscreen(cardId) {
        const card = $(cardId);
        if (!card) return;
        const isCurrentlyFullscreen = card.classList.contains('card-fullscreen');

        document.querySelectorAll('.card.card-fullscreen').forEach(other => {
            other.classList.remove('card-fullscreen');
            const btn = other.querySelector('.card-fullscreen-btn');
            if (btn) {
                btn.classList.remove('active');
                btn.textContent = '⛶ 全屏';
                btn.title = '全屏查看表格';
            }
        });

        if (isCurrentlyFullscreen) {
            document.body.classList.remove('has-card-fullscreen');
        } else {
            card.classList.add('card-fullscreen');
            document.body.classList.add('has-card-fullscreen');
            const btn = card.querySelector('.card-fullscreen-btn');
            if (btn) {
                btn.classList.add('active');
                btn.textContent = '🗗 退出全屏';
                btn.title = '退出全屏模式 (Esc)';
            }
        }
    }

    function exitCardFullscreen() {
        const fullscreenCards = document.querySelectorAll('.card.card-fullscreen');
        if (!fullscreenCards.length) return;
        fullscreenCards.forEach(card => {
            card.classList.remove('card-fullscreen');
            const btn = card.querySelector('.card-fullscreen-btn');
            if (btn) {
                btn.classList.remove('active');
                btn.textContent = '⛶ 全屏';
                btn.title = '全屏查看表格';
            }
        });
        document.body.classList.remove('has-card-fullscreen');
    }

    document.querySelectorAll('.card-fullscreen-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            toggleCardFullscreen(btn.dataset.card);
        });
    });

    window.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            if ($('convContextMenu') && !$('convContextMenu').hidden) {
                closeConvContextMenu();
                return;
            }
            if ($('wechatEmojiPopover') && !$('wechatEmojiPopover').hidden) {
                closeWechatEmojiPopover();
                return;
            }
            if ($('appConfirmDialog')?.open) return;
            const dlg = $('groupAnalysisDialog');
            if (dlg && dlg.open) {
                dlg.close();
                return;
            }
            if (document.body.classList.contains('has-card-fullscreen')) {
                exitCardFullscreen();
            }
        }
    });

    $('closeGroupAnalysisDialog')?.addEventListener('click', () => $('groupAnalysisDialog')?.close());
    $('closeGroupAnalysisBtn')?.addEventListener('click', () => $('groupAnalysisDialog')?.close());
    $('groupMemberSearch')?.addEventListener('input', () => {
        renderTable('groupMembers');
    });

    window.addEventListener('tools:languagechange', () => {
        window.parent?.postMessage({ type: 'tools-custom-tool-language', lang: localStorage.getItem('tools_lang') || 'zh-CN' }, window.location.origin);
    });
    document.addEventListener('DOMContentLoaded', initialize);
})();
