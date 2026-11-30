(function () {
    const L = (zh, en) => /^en/.test(window.ToolsI18n?.getLanguage?.() || localStorage.getItem('tools_lang') || '') ? en : zh;
    const names = { codex: 'Codex', claudecode: 'Claude Code', antigravity: 'Antigravity', workbuddy: 'WorkBuddy' };
    const QUOTA_BAR_STORE = 'tools_desktop_quota_bar_v2';
    const quotaBarHidden = () => { try { return JSON.parse(localStorage.getItem(QUOTA_BAR_STORE) || '{}').hidden === true; } catch { return false; } };
    const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    async function request(method, path, body) { const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token'); const r = await fetch('/api/desktop-agents' + path, { method, credentials: 'same-origin', cache: 'no-store', headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); const d = await r.json().catch(() => ({})); if (!r.ok)
        throw Error(d.error || `HTTP ${r.status}`); return d; }
    async function render(content) {
        if (!document.querySelector('link[data-desktop-agent-style]')) {
            const style = document.createElement('link');
            style.rel = 'stylesheet';
            style.href = './tp-static/frontend/css/desktop-agents.css';
            style.dataset.desktopAgentStyle = '';
            document.head.append(style);
            // 首页已带版本号引入；其他页面按需引入时补上内容版本号，避免拿到缓存的旧样式
            fetch('/api/asset-version?path=%2Fcss%2Fdesktop-agents.css', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => { if (d?.version) style.href = './tp-static/frontend/css/desktop-agents.css?v=' + encodeURIComponent(d.version); }).catch(() => { });
        }
        content.textContent = L('正在读取桌面连接设置…', 'Loading desktop connection settings…');
        let config;
        try {
            config = await request('GET', '/settings');
        }
        catch (error) {
            if (content.isConnected)
                content.textContent = error.message;
            return;
        }
        if (!content.isConnected || document.querySelector('.nav-settings-tab.active')?.dataset.tab !== 'desktopAgents')
            return;
        if (!config.owned) {
            content.textContent = config.reason;
            return;
        }
        const cfg = config.settings;
        let savedAllowSend = cfg.allowSend;
        let savedEnabled = Boolean(cfg.enabled);
        const QUOTA_PROVIDERS = ['codex', 'claudecode', 'antigravity'];
        let probeState = { done: false, providers: {}, quotas: null };
        const toggle = (name, title, hint, on) => `<label class="da-row"><span><b>${title}</b>${hint ? `<small data-hint="${name}">${hint}</small>` : ''}</span><input type="checkbox" class="da-switch" name="${name}" ${on ? 'checked' : ''}></label>`;
        const notes = { codex: L('app-server daemon · 可发送、可读取运行状态', 'App-server daemon · send and live status'), claudecode: L('读取本机历史 · 可选模拟操作发送', 'Local history · optional UI automation sending'), antigravity: L('桌面页面连接 · 打开记录会切换桌面会话', 'Desktop page connection · opening a chat switches the desktop view'), workbuddy: L('读取本机会话 · CLI 无头发送 · 深链切换桌面会话', 'Local sessions · headless CLI sending · deep link switches the desktop view') };
        content.innerHTML = `<section class="desktop-agent-settings">
            <form class="desktop-agent-setting-fields">
                <div class="da-overview">
                    <div class="da-card"><h4>${L('连接与发送', 'Connection & replies')}</h4>
                        ${toggle('enabled', L('连接本机桌面 Agent', 'Connect local desktop agents'), L('仅当前账号和数据空间可见', 'Visible only to this account and tenant'), cfg.enabled)}
                        ${toggle('allowSend', L('允许网页发送消息', 'Allow replies from the Web'), L('关闭后仍可查看会话', 'Turn off for read-only conversations'), cfg.allowSend)}
                        ${toggle('quotaBar', L('网页顶部额度栏', 'Quota bar at the top of the page'), L('显示 Codex / Claude Code / Antigravity 剩余额度；仅本浏览器', 'Shows Codex / Claude Code / Antigravity quota · this browser only'), false)}
                    </div>
                    <div class="da-card"><h4>${L('最近对话列表', 'Recent conversation list')}</h4>
                        ${toggle('autoSync', L('自动刷新列表', 'Automatically refresh the list'), '', cfg.autoSync)}
                        <div class="da-inline">
                            <label><span>${L('列表刷新间隔', 'List refresh interval')}</span><span class="da-unit"><input type="number" name="syncSeconds" min="10" max="300" value="${cfg.syncSeconds}"><em>${L('秒', 's')}</em></span></label>
                            <label><span>${L('每个 Agent 显示', 'Chats per agent')}</span><span class="da-unit"><input type="number" name="recentLimit" min="10" max="200" value="${cfg.recentLimit}"><em>${L('条', '')}</em></span></label>
                        </div>
                        <p class="da-help">${L('只控制最近列表；打开的对话正文会独立自动刷新。', 'Applies to the recent list only. An open conversation refreshes independently.')}</p>
                    </div>
                </div>
                <div class="da-connections-head"><h4>${L('桌面客户端', 'Desktop clients')}</h4><button type="button" data-desktop-inspect ${cfg.enabled ? '' : 'disabled'}>${L('检测连接', 'Check connections')}</button></div>
                <div class="da-providers">
                    ${Object.entries(names).map(([id, name]) => `<div class="da-provider" data-provider="${id}">
                        <label class="da-provider-head"><span class="da-provider-title"><img src="./tp-static/frontend/assets/desktop-agents/${id}.png" width="24" height="24" alt="" class="da-agent-icon" onerror="this.style.display='none'"><b>${name}</b></span><input type="checkbox" class="da-switch" name="${id}" ${cfg.providers[id] ? 'checked' : ''}></label>
                        <small>${notes[id]}</small><span class="da-state" data-state="${id}"></span>
                        ${id === 'codex' ? '<small data-codex-help hidden></small>' : ''}
                        ${id === 'antigravity' ? '<small data-ag-help hidden></small>' : ''}
                        ${id === 'claudecode' ? `<div class="da-provider-extra"><label class="da-sub"><span><b>${L('模拟操作发送', 'Send by UI automation')}</b><small>${L('仅 macOS，需辅助功能权限', 'macOS only · Accessibility required')}</small></span><input type="checkbox" class="da-switch" name="claudeAutomation" ${cfg.claudeAutomation ? 'checked' : ''}></label><details class="da-notes"><summary>${L('发送时会发生什么？', 'What happens when sending?')}</summary><p>${L('Claude 会切到前台，打开并核对目标会话后发送，再切回原应用。请在 macOS 系统设置中为运行平台的程序授予辅助功能权限。', 'Claude comes to the front, opens and verifies the target conversation, sends, then returns to the previous app. Grant Accessibility permission to the program running this platform in macOS settings.')}</p></details></div>` : ''}
                        ${id === 'workbuddy' ? `<div class="da-provider-extra"><details class="da-notes"><summary>${L('发送方式与首次登录', 'Sending & first sign-in')}</summary><p>${L('发送使用 WorkBuddy 自带的 CodeBuddy CLI 无头模式，继续同一会话编号，不模拟键鼠。CLI 不共用桌面端登录，首次使用需在终端登录一次：', 'Sending uses the CodeBuddy CLI bundled with WorkBuddy in headless mode on the same session ID, with no UI automation. The CLI does not share the desktop sign-in; sign in once in a terminal:')}</p><code>CODEBUDDY_CONFIG_DIR=~/.workbuddy-connector codebuddy</code><p>${L('进入后输入 /login；也可为平台服务设置 CODEBUDDY_API_KEY。桌面端正开着同一会话时，CLI 写入的新回合可能要重新打开会话才显示。', 'Then type /login, or set CODEBUDDY_API_KEY for the platform service. If the same session is open in the desktop app, turns written by the CLI may appear only after reopening it.')}</p></details></div>` : ''}
                    </div>`).join('')}
                </div>
                <div class="da-footer">
                    <details class="da-notes"><summary>${L('连接说明与排障', 'Connection details & troubleshooting')}</summary><p>${esc(L('连接的是运行平台服务这台电脑上的客户端。Codex 使用桌面 IPC；Antigravity 使用桌面页面连接，打开记录会切换桌面会话；Claude Code 读取本机历史，可选模拟操作发送；WorkBuddy 读取本机会话、用自带 CLI 无头发送，打开记录会通过深链切换桌面会话。未连接时请确认客户端已启动并登录。', 'Connects to desktop clients on the computer running this service. Codex uses desktop IPC; Antigravity uses a desktop page connection and opening a conversation switches its desktop view; Claude Code reads local history with optional UI automation; WorkBuddy reads local sessions, sends through its bundled headless CLI, and opening a conversation switches its desktop view via a deep link. If offline, check the client is running and signed in.'))}</p><p>${esc(L('刷新列表会立即重新读取最近对话，不必等待自动刷新间隔。自动刷新关闭时仍可手动刷新；正文刷新不受列表开关影响。除 WorkBuddy 本身就走 CLI 外，不会自动改用 CLI 或平台模型代答。', 'Refresh list immediately rereads recent conversations without waiting for the next interval. Manual refresh remains available when automatic list refresh is off; open conversations refresh separately. Apart from WorkBuddy, which sends through its own CLI, there is no CLI or platform-model fallback.'))}</p></details>
                    <button type="submit" class="is-primary">${L('保存设置', 'Save settings')}</button>
                </div>
                <div class="desktop-agent-setting-result" role="status" aria-live="polite"></div>
            </form>
        </section>`;
        const form = content.querySelector('form'), result = content.querySelector('[role=status]');
        // 额度栏开关只存在本浏览器（与额度栏菜单里的“隐藏”是同一项），切换后立即生效，不随“保存设置”提交
        form.elements.quotaBar.addEventListener('change', () => {
            if (form.elements.quotaBar.disabled) return;
            try { const value = JSON.parse(localStorage.getItem(QUOTA_BAR_STORE) || '{}'); value.hidden = !form.elements.quotaBar.checked; localStorage.setItem(QUOTA_BAR_STORE, JSON.stringify(value)); } catch { }
            window.ToolsDesktopQuotaBar?.setHidden?.(!form.elements.quotaBar.checked);
        });
        let saving = false, inspecting = false;
        function hasValidQuotaAgent(checkedQuotaIds) {
            return checkedQuotaIds.some(id => {
                if (probeState.quotas) return ['live', 'cached'].includes(probeState.quotas[id]?.status);
                const state = probeState.providers[id];
                return Boolean(state?.enabled && state?.connected);
            });
        }
        function applyProbe(sessionProviders, quotaData) {
            const nextProviders = {};
            for (const p of sessionProviders || []) nextProviders[p.id] = p;
            probeState = { done: true, providers: nextProviders, quotas: quotaData?.quotas || null };
        }
        function updateAvailability() {
            const masterOn = form.elements.enabled.checked;
            const checkedQuotaIds = QUOTA_PROVIDERS.filter(id => form.elements[id]?.checked);
            form.elements.syncSeconds.disabled = !masterOn || !form.elements.autoSync.checked;
            form.querySelector('[data-desktop-inspect]').disabled = !masterOn || inspecting;
            const quotaInput = form.elements.quotaBar;
            const quotaHint = form.querySelector('[data-hint="quotaBar"]');
            let quotaAllowed = false;
            let hintText = L('显示 Codex / Claude Code / Antigravity 剩余额度；仅本浏览器', 'Shows Codex / Claude Code / Antigravity quota · this browser only');
            if (!masterOn || !checkedQuotaIds.length) {
                hintText = L('需先开启「连接本机桌面 Agent」并至少启用 Codex、Claude Code 或 Antigravity 之一', 'Turn on local desktop agents and enable Codex, Claude Code, or Antigravity first');
            } else if (!savedEnabled) {
                hintText = L('请先点击「保存设置」并检测有效的三方 Agent 后再开启', 'Save settings and verify a connected third-party agent first');
            } else if (!probeState.done) {
                hintText = L('正在检测三方 Agent 连接状态…', 'Checking connected third-party agents…');
            } else if (hasValidQuotaAgent(checkedQuotaIds)) {
                quotaAllowed = true;
            } else {
                hintText = L('未检测到有效的三方 Agent 对接（需连接并登录 Codex / Claude Code / Antigravity），暂不可开启', 'No valid third-party agent connected yet (connect and sign in to Codex, Claude Code, or Antigravity)');
            }
            quotaInput.disabled = !quotaAllowed;
            quotaInput.checked = quotaAllowed && !quotaBarHidden();
            if (quotaHint) quotaHint.textContent = hintText;
        }
        form.elements.enabled.addEventListener('change', updateAvailability);
        form.elements.autoSync.addEventListener('change', updateAvailability);
        for (const id of QUOTA_PROVIDERS) form.elements[id]?.addEventListener('change', updateAvailability);
        updateAvailability();
        // 每家 Agent 卡片与右侧看板显示实际连接能力：已连接/可发送、只读或未连接
        function showStates(providers) { for (const p of providers || []) {
            const node = content.querySelector(`[data-state="${p.id}"]`);
            const level = !p.enabled ? 'off' : !p.connected ? 'down' : p.canSend ? 'ok' : 'read';
            const labelText = { off: L('已停用', 'Disabled'), down: L('未连接', 'Not connected'), ok: L('已连接 · 可发送', 'Connected · can send'), read: L('已连接 · 只读', 'Connected · read-only') }[level];
            if (node) {
                node.dataset.level = level;
                node.textContent = labelText;
                node.title = p.reason || '';
                if (p.id === 'codex') {
                    const help = content.querySelector('[data-codex-help]');
                    if (help) {
                        help.hidden = p.desktopOnDaemon !== false;
                        help.textContent = L('ChatGPT 桌面端未接入共用 app-server daemon，桌面正打开的历史会话将无法从网页发送。请在终端运行下方命令，然后完全退出并重开 ChatGPT.app（Cmd+Q）：', 'ChatGPT desktop is not sharing the app-server daemon, so open desktop threads reject web replies. Run this command in Terminal, then quit (Cmd+Q) and reopen ChatGPT.app:');
                        if (!help.hidden) {
                            const code = document.createElement('code');
                            code.textContent = p.desktopFixCommand || 'sh tools-platform/scripts/codex-daemon-login-agent.sh';
                            help.append(document.createElement('br'), code);
                        }
                    }
                }
                if (p.id === 'antigravity') {
                    const help = content.querySelector('[data-ag-help]');
                    help.hidden = level !== 'read';
                    help.textContent = !savedAllowSend
                        ? L('网页发送已关闭。', 'Sending from the web is turned off.')
                        : L('已读取历史。请保存工作并完全退出 Antigravity，再在终端运行下方命令，然后检测连接。', 'History is available. Save your work, quit Antigravity, run this command in Terminal, then check the connection again.');
                    if (savedAllowSend && !help.hidden) {
                        const code = document.createElement('code');
                        code.textContent = 'open -a Antigravity --args --remote-debugging-address=127.0.0.1 --remote-debugging-port=0';
                        help.append(document.createElement('br'), code);
                    }
                }
            }
        } }
        async function inspect() {
            if (inspecting) return;
            inspecting = true;
            updateAvailability();
            try {
            result.dataset.tone = '';
            result.textContent = L('正在检测本机客户端…', 'Checking desktop clients…');
            const [data, quotaRes] = await Promise.all([
                request('POST', '/sync'),
                request('GET', '/quota').catch(() => null)
            ]);
            if (!result.isConnected)
                return;
            showStates(data.providers);
            applyProbe(data.providers, quotaRes);
            updateAvailability();
            result.dataset.tone = 'ok';
            result.textContent = L('检测完成：', 'Checked: ') + (data.providers || []).filter(p => p.enabled).map(p => `${names[p.id]} ${p.connected ? (p.canSend ? L('可发送', 'can send') : L('只读', 'read-only')) : L('未连接', 'offline')}`).join(' · ');
            window.dispatchEvent(new Event('tools:desktop-agent-settings-changed'));
        }
        catch (error) {
            if (result.isConnected) {
                result.dataset.tone = 'error';
                result.textContent = error.message;
            }
        } finally { inspecting = false; updateAvailability(); } }
        if (cfg.enabled)
            Promise.allSettled([request('GET', '/sessions'), request('GET', '/quota')]).then(([sessRes, quotaRes]) => {
                if (!content.isConnected) return;
                const sessData = sessRes.status === 'fulfilled' ? sessRes.value : null;
                const quotaData = quotaRes.status === 'fulfilled' ? quotaRes.value : null;
                if (sessData?.providers) showStates(sessData.providers);
                applyProbe(sessData?.providers, quotaData);
                updateAvailability();
            });
        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (saving)
                return;
            saving = true;
            const button = form.querySelector('[type=submit]');
            button.disabled = true;
            try {
                const patch = { enabled: form.elements.enabled.checked, autoSync: form.elements.autoSync.checked, allowSend: form.elements.allowSend.checked, claudeAutomation: form.elements.claudeAutomation.checked, recentLimit: Number(form.elements.recentLimit.value), syncSeconds: Number(form.elements.syncSeconds.value), providers: Object.fromEntries(Object.keys(names).map(k => [k, form.elements[k].checked])) };
                await request('PUT', '/settings', patch);
                savedAllowSend = patch.allowSend;
                savedEnabled = patch.enabled;
                if (!patch.enabled) {
                    probeState = { done: false, providers: {}, quotas: null };
                    updateAvailability();
                }
                if (!result.isConnected)
                    return;
                result.dataset.tone = 'ok';
                result.textContent = L('设置已保存。', 'Settings saved.');
                form.querySelector('[data-desktop-inspect]').disabled = !patch.enabled;
                window.dispatchEvent(new Event('tools:desktop-agent-settings-changed'));
                if (patch.enabled)
                    await inspect();
            }
            catch (error) {
                if (result.isConnected) {
                    result.dataset.tone = 'error';
                    result.textContent = error.message;
                }
            }
            finally {
                saving = false;
                button.disabled = false;
            }
        });
        form.querySelector('[data-desktop-inspect]').addEventListener('click', inspect);
    }
    window.ToolsDesktopAgentSettings = { render };
})();
