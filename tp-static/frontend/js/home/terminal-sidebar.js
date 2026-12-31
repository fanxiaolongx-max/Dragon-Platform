// Dragon Claw 右侧终端面板：
// - 「Agent」标签：实时显示智能体 run_command 的执行过程（只读），命令开始时自动展开面板；
//   智能体没执行过命令时不显示该标签，手动打开面板直接新建默认 Shell（目录：已选工作目录，否则当前租户数据目录）；
// - 用户标签：管理员可新建多个交互式终端（macOS / Linux：zsh、bash…；Windows：PowerShell、CMD），
//   服务端用 node-pty 提供真终端，缺少时退化为逐行执行（本地回显）。刷新页面后会重新连接仍在运行的终端并回放输出。
(function () {
    'use strict';
    const L = (zh, en) => /^en/.test(window.ToolsI18n?.getLanguage?.() || localStorage.getItem('tools_lang') || '') ? en : zh;
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const isAdmin = () => localStorage.getItem('tools_role') === 'admin';
    const AUTO_KEY = 'dragon_terminal_auto_open';
    const ICONS = {
        plus: '<path d="M10 4v12M4 10h12"/>', caret: '<path d="m6 8 4 4 4-4"/>', close: '<path d="m5 5 10 10M15 5 5 15"/>',
        clear: '<path d="M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10"/>', stop: '<rect x="5" y="5" width="10" height="10" rx="1.5"/>',
        agent: '<rect x="4" y="6" width="12" height="10" rx="2"/><path d="M10 3v3M7.5 11h.01M12.5 11h.01"/>',
        shell: '<path d="m4 6 4 4-4 4M10 15h6"/>', link: '<path d="M8.5 11.5 11.5 8.5M7 9.5 5.5 11a2.5 2.5 0 0 0 3.5 3.5L10.5 13M13 10.5 14.5 9A2.5 2.5 0 0 0 11 5.5L9.5 7"/>', copy: '<rect x="7" y="7" width="9" height="9" rx="1.5"/><path d="M4 13V5.5A1.5 1.5 0 0 1 5.5 4H13"/>', pin: '<path d="M10 3v8M6 7l4 4 4-4M4 16h12"/>'
    };
    const icon = name => `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

    let panel, toggle, tabsNode, body, menuNode, statusNode, continueButton;
    let open = false, info = null, activeId = 'agent', xtermReady = null;
    const tabs = new Map(); // id → { id, kind:'agent'|'shell'|'remote', title, term, fit, node, ... }
    const banners = new Map(); // 标签 id → 终端上方的横条（共享终端的控制条等，shared-terminal.js 提供）
    let bannerNode;
    // 能否往这个标签输入：自己的终端（未退出），或共享终端里自己当前有控制权
    const writable = tab => Boolean(tab) && !tab.exited && (tab.kind === 'shell' || (tab.kind === 'remote' && tab.writable));
    const emitChange = () => window.dispatchEvent(new CustomEvent('dragon-terminal:change'));
    const agentQueue = []; // xterm 尚未加载时缓存 Agent 输出
    let agentRunning = 0;

    function headers(json) {
        const result = { ...(window.getAuthHeaderForNav?.() || {}) };
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        if (token && !result.Authorization) result.Authorization = `Bearer ${token}`;
        if (json) result['Content-Type'] = 'application/json';
        return result;
    }
    async function api(path, { method = 'GET', body: payload } = {}) {
        const res = await fetch(`/api/terminal${path}`, { method, headers: headers(payload !== undefined), body: payload === undefined ? undefined : JSON.stringify(payload) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }

    // ── xterm.js 按需加载 ─────────────────────────────
    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const node = document.createElement('script');
            node.src = src; node.onload = resolve; node.onerror = () => reject(new Error(`load ${src}`));
            document.head.append(node);
        });
    }
    function ensureXterm() {
        if (xtermReady) return xtermReady;
        if (!document.querySelector('link[data-xterm-css]')) {
            const link = document.createElement('link');
            link.rel = 'stylesheet'; link.href = './tp-static/frontend/js/vendor/xterm/xterm.css'; link.dataset.xtermCss = '1';
            document.head.append(link);
        }
        xtermReady = (window.Terminal ? Promise.resolve() : loadScript('./tp-static/frontend/js/vendor/xterm/xterm.js'))
            .then(() => Promise.all([
                window.FitAddon ? null : loadScript('./tp-static/frontend/js/vendor/xterm/addon-fit.js'),
                window.WebLinksAddon ? null : loadScript('./tp-static/frontend/js/vendor/xterm/addon-web-links.js')
            ]))
            .catch(error => { xtermReady = null; throw error; });
        return xtermReady;
    }
    function theme() {
        const dark = document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
        return dark
            ? { background: '#0d1117', foreground: '#e6edf3', cursor: '#e6edf3', selectionBackground: '#3b82f655', black: '#484f58', brightBlack: '#6e7681' }
            : { background: '#ffffff', foreground: '#1f2328', cursor: '#1f2328', selectionBackground: '#3b82f633', black: '#24292f', brightBlack: '#57606a', white: '#6e7781', brightWhite: '#8c959f', yellow: '#9a6700', brightYellow: '#7d4e00' };
    }
    const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    let fontSize = Number(localStorage.getItem('dragon_terminal_font_size')) || 12.5;
    function setFontSize(next) {
        fontSize = Math.max(9, Math.min(24, Math.round(next * 2) / 2));
        try { localStorage.setItem('dragon_terminal_font_size', String(fontSize)); } catch {}
        for (const tab of tabs.values()) if (tab.term) { tab.term.options.fontSize = fontSize; }
        fitTab(tabs.get(activeId));
        flash(L(`字号 ${fontSize}`, `Font size ${fontSize}`));
    }
    // 浏览器授权回调：CLI 登录在服务器本机 localhost:端口 等回调，用户浏览器不在服务器上时跳回去会打不开。
    // 粘贴（终端或对话框）一个带参数的 http://localhost:端口/… 地址时，交给服务器本机去请求。
    function loopbackUrl(text) {
        const value = String(text || '').replace(/\x1b\[20[01]~/g, '').trim();
        return /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d{2,5}(?:\/[^\s]*)?\?[^\s]*=[^\s]*$/i.test(value) ? value : '';
    }
    async function relayCallback(url) {
        try {
            const result = await api('/loopback', { method: 'POST', body: { url } });
            const message = result.ok
                ? L(`已把授权回调转交给服务器上的登录程序（HTTP ${result.status}）${result.message ? `：${result.message.slice(0, 80)}` : ''}`, `Callback forwarded to the login program on the server (HTTP ${result.status})`)
                : L(`登录程序返回 HTTP ${result.status}${result.message ? `：${result.message.slice(0, 80)}` : ''}`, `Login program returned HTTP ${result.status}`);
            return { ...result, text: message };
        } catch (error) {
            return { ok: false, text: error.message };
        }
    }
    async function relayFromTerminal(tab, url) {
        flash(L('正在把授权回调转交给服务器上的登录程序…', 'Forwarding the callback to the server…'));
        const result = await relayCallback(url);
        flash(result.text, !result.ok);
        tab.term?.write(`\r\n\x1b[${result.ok ? '32' : '31'}m[${result.ok ? '✓' : '✗'}] ${result.text}\x1b[0m\r\n`);
    }
    async function pasteInto(tab) {
        if (!tab || tab.kind !== 'shell' || tab.exited) return;
        try {
            const text = window.DragonWindow?.readClipboard ? await window.DragonWindow.readClipboard() : await navigator.clipboard.readText();
            if (text) tab.term.paste(text); // 走 xterm 的粘贴（含括号粘贴模式），再经 onData 发出
        } catch (_error) {
            flash(IS_MAC ? L('无法读取剪贴板，请用 ⌘V 粘贴', 'Clipboard unavailable, use ⌘V') : L('无法读取剪贴板，请用 Ctrl+V 粘贴', 'Clipboard unavailable, use Ctrl+V'), true);
        }
    }
    // 与系统终端一致的按键：返回 false 表示 xterm 不处理（交给浏览器默认行为或这里自己处理）
    //  复制：⌘C / Ctrl+C（有选中时）、Ctrl+Shift+C、Ctrl+Insert；粘贴：⌘V / Ctrl+V / Ctrl+Shift+V / Shift+Insert；
    //  全选 ⌘A / Ctrl+Shift+A；清屏 ⌘K / Ctrl+Shift+K；字号 ⌘/Ctrl + = - 0；
    //  macOS：⌘←/→ 行首行尾，⌥←/→ 按词移动，⌘⌫ 删到行首，⌥⌫ 删前一个词；其余（Ctrl+C/D/Z/R/L/U/W/A/E、Tab、Esc、方向键、F1–F12、Alt 组合）原样送进终端
    function keyHandler(tab) {
        return event => {
            if (event.type !== 'keydown') return true;
            const term = tab.term;
            const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
            const cmd = IS_MAC ? event.metaKey : event.ctrlKey;
            const send = data => { event.preventDefault(); if (writable(tab)) deliver(tab, data); return false; };
            if (key === '`' && event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); close(true); return false; }
            if ((key === 'c' && (event.metaKey || event.ctrlKey) && (term.hasSelection() || event.shiftKey)) || (key === 'Insert' && event.ctrlKey)) { event.preventDefault(); copyFrom(tab); return false; }
            if ((key === 'v' && (IS_MAC ? event.metaKey : event.ctrlKey)) || (key === 'Insert' && event.shiftKey)) {
                if (!writable(tab)) { flashReadonly(tab); return false; }
                // 桌面版（Electron）与 Shift+Insert：直接读剪贴板粘贴；网页版交给浏览器原生 paste 事件（xterm 接收，无需剪贴板权限）
                if (key === 'Insert' || window.DragonWindow) { event.preventDefault(); pasteInto(tab); }
                return false;
            }
            if (key === 'a' && (IS_MAC ? event.metaKey && !event.shiftKey : event.ctrlKey && event.shiftKey)) { event.preventDefault(); term.selectAll(); return false; }
            if (key === 'k' && (IS_MAC ? event.metaKey : event.ctrlKey && event.shiftKey)) { event.preventDefault(); term.clear(); return false; }
            if (cmd && !event.altKey && ['=', '+', '-', '_', '0'].includes(key)) {
                event.preventDefault();
                setFontSize(key === '0' ? 12.5 : fontSize + (key === '-' || key === '_' ? -1 : 1));
                return false;
            }
            if (IS_MAC && writable(tab)) {
                if (event.metaKey && !event.altKey && key === 'ArrowLeft') return send('\x01');
                if (event.metaKey && !event.altKey && key === 'ArrowRight') return send('\x05');
                if (event.metaKey && key === 'Backspace') return send('\x15');
                if (event.altKey && !event.metaKey && key === 'ArrowLeft') return send('\x1bb');
                if (event.altKey && !event.metaKey && key === 'ArrowRight') return send('\x1bf');
                if (event.altKey && !event.metaKey && key === 'Backspace') return send('\x17');
            }
            if (IS_MAC && event.metaKey) return false; // 其他 ⌘ 组合交给浏览器 / 应用（⌘W、⌘T 等）
            if (!writable(tab) && !event.ctrlKey && !event.metaKey && !event.altKey && (key.length === 1 || key === 'Enter')) { flashReadonly(tab); return false; }
            return true;
        };
    }
    function flashReadonly(tab) {
        if (tab?.kind === 'remote') { flash(tab.readonlyHint || L('你正在观看对方的终端，不能输入；申请控制并获共享者同意后才能操作', 'You are watching; request control to type'), true); return; }
        flash(L('Agent 标签只显示智能体命令输出，不能输入；需要你输入时会自动打开 ⌨ 交互标签，也可以点 + 新建终端', 'The Agent tab is read-only output. Commands that need input open a ⌨ tab automatically, or click + for a new terminal'));
    }
    // 焦点在终端里时：按键不再冒泡到页面的全局快捷键；桌面版让主进程放行 Ctrl+R / Ctrl+U / Ctrl+P 等
    function isolateKeys(node) {
        node.addEventListener('keydown', event => event.stopPropagation());
        node.addEventListener('focusin', () => window.DragonWindow?.setTerminalKeys?.(true));
        node.addEventListener('focusout', event => { if (!event.relatedTarget || !event.relatedTarget.closest?.('.dc-term-view')) window.DragonWindow?.setTerminalKeys?.(false); });
    }
    function makeTerm(options = {}) {
        const term = new window.Terminal({
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Cascadia Mono", "Microsoft YaHei Mono", monospace',
            fontSize, lineHeight: 1.25, cursorBlink: true, scrollback: 5000, allowProposedApi: false,
            rightClickSelectsWord: false, macOptionClickForcesSelection: true,
            theme: theme(), ...options
        });
        const fit = new window.FitAddon.FitAddon();
        term.loadAddon(fit);
        // 输出里的网址可点击（含自动换行折断的长链接），在新标签页打开
        if (window.WebLinksAddon) term.loadAddon(new window.WebLinksAddon.WebLinksAddon((event, uri) => {
            event.preventDefault();
            window.open(uri, '_blank', 'noopener,noreferrer');
        }));
        return { term, fit };
    }

    // ── 复制 ─────────────────────────────────────────
    async function copyText(text) {
        if (!text) return false;
        try { await navigator.clipboard.writeText(text); return true; } catch (_error) { /* 非安全上下文：退回 execCommand */ }
        const area = document.createElement('textarea');
        area.value = text; area.setAttribute('readonly', ''); area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.append(area); area.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (_error) { ok = false; }
        area.remove();
        return ok;
    }
    // 整个缓冲区的纯文本：自动换行折断的行拼回一行
    function bufferText(term) {
        const buffer = term.buffer.active;
        const lines = [];
        for (let i = 0; i < buffer.length; i++) {
            const line = buffer.getLine(i);
            if (!line) continue;
            const text = line.translateToString(true);
            if (line.isWrapped && lines.length) lines[lines.length - 1] += text; else lines.push(text);
        }
        while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
        return lines.join('\n');
    }
    async function copyFrom(tab, { all = false } = {}) {
        if (!tab?.term) return;
        const selection = tab.term.getSelection();
        const text = selection && !all ? selection : bufferText(tab.term);
        const ok = await copyText(text);
        flash(ok ? (selection && !all ? L('已复制选中内容', 'Selection copied') : L('已复制全部输出', 'All output copied')) : L('复制失败，请用快捷键重试', 'Copy failed, try the keyboard shortcut'), !ok);
    }
    function flash(message, error = false) {
        statusNode.textContent = message;
        statusNode.classList.toggle('is-error', error);
        clearTimeout(flash.timer);
        flash.timer = setTimeout(() => { statusNode.classList.remove('is-error'); renderTabs(); }, 2200);
    }

    // ── 标签栏 ───────────────────────────────────────
    function continuationDirectory() {
        const tab = tabs.get(activeId);
        if (tab?.kind === 'agent' && !agentRunning) return tab.lastCommandCwd;
        if (tab?.exited && tab.interactiveCommand) return tab.cwd;
        return '';
    }

    function renderTabs() {
        if (!tabsNode) return;
        tabsNode.innerHTML = [...tabs.values()].filter(visibleTab).map(tab => {
            const current = tab.id === activeId;
            const state = tab.kind === 'agent' ? (agentRunning ? 'running' : '') : (tab.exited ? 'exited' : tab.connecting ? 'connecting' : '');
            return `<div class="dc-term-tab${current ? ' is-active' : ''}" role="presentation" data-state="${state}">
                <button type="button" role="tab" aria-selected="${current}" data-term-tab="${esc(tab.id)}" title="${esc(tab.cwd || tab.title)}">${icon(tab.kind === 'agent' ? 'agent' : tab.kind === 'remote' || tab.shared ? 'link' : 'shell')}<span>${esc(tab.title)}</span>${state === 'running' ? '<i class="dc-term-dot" aria-hidden="true"></i>' : ''}</button>
                ${tab.kind === 'shell' || tab.kind === 'remote' ? `<button type="button" class="dc-term-tab-close" data-term-close="${esc(tab.id)}" aria-label="${esc(L('关闭终端', 'Close terminal'))}">${icon('close')}</button>` : ''}
            </div>`;
        }).join('');
        const tab = tabs.get(activeId);
        statusNode.textContent = !tab ? '' : tab.kind === 'remote' ? (tab.statusText || '') : tab.kind === 'agent'
            ? (agentRunning ? L('智能体正在执行命令…', 'Agent is running a command…') : L('智能体执行的命令会实时显示在这里', 'Commands run by the agent appear here live'))
            : tab.exited ? L(`已退出（${tab.exitCode ?? '-'}）`, `Exited (${tab.exitCode ?? '-'})`) : `${tab.shellLabel || ''}${tab.pty === false ? L(' · 简易模式', ' · basic mode') : ''} · ${tab.cwd || ''}`;
        panel.querySelector('[data-term-action="interrupt"]').hidden = !tab || tab.kind !== 'shell' || tab.exited || Boolean(tab.lockedBy);
        continueButton.hidden = !isAdmin() || !continuationDirectory();
        continueButton.textContent = L('在终端继续', 'Continue in terminal');
        continueButton.title = L('在命令的起始目录打开交互式终端', 'Open an interactive terminal in the command’s starting directory');
        window.dispatchEvent(new Event('dragon-claw:radar-refresh'));
        emitChange();
    }
    function renderBanner() {
        if (!bannerNode) return;
        const el = banners.get(activeId);
        if (el) { if (bannerNode.firstChild !== el) bannerNode.replaceChildren(el); bannerNode.hidden = false; }
        else { bannerNode.replaceChildren(); bannerNode.hidden = true; }
    }
    // Agent 标签只在智能体执行过命令后显示
    const visibleTab = tab => tab.kind !== 'agent' || tab.used;
    const fallbackTabId = () => [...tabs.values()].filter(visibleTab).at(-1)?.id || 'agent';
    function select(id) {
        if (!tabs.has(id) || !visibleTab(tabs.get(id))) id = fallbackTabId();
        activeId = id;
        for (const tab of tabs.values()) if (tab.node) tab.node.hidden = tab.id !== id;
        renderBanner();
        renderTabs();
        const tab = tabs.get(id);
        requestAnimationFrame(() => { fitTab(tab); if (open && (tab?.kind === 'shell' || tab?.kind === 'remote')) tab.term?.focus(); });
    }
    function fitTab(tab) {
        if (!tab?.term || !tab.node || tab.node.hidden || !open) return;
        if (tab.kind === 'remote') return; // 共享终端的大小跟随对方的终端（行列数一致才能原样显示全屏程序）
        try { tab.fit.fit(); } catch (_error) { return; }
        if (tab.kind === 'shell' && !tab.exited && (tab.cols !== tab.term.cols || tab.rows !== tab.term.rows)) {
            tab.cols = tab.term.cols; tab.rows = tab.term.rows;
            clearTimeout(tab.resizeTimer);
            tab.resizeTimer = setTimeout(() => api(`/sessions/${tab.id}/resize`, { method: 'POST', body: { cols: tab.cols, rows: tab.rows } }).catch(() => {}), 120);
        }
    }

    // ── Agent 标签 ───────────────────────────────────
    async function ensureAgentTab() {
        const tab = tabs.get('agent');
        if (tab.term) return tab;
        await ensureXterm();
        if (tab.term) return tab;
        const { term, fit } = makeTerm({ convertEol: true, disableStdin: true, cursorBlink: false, cursorStyle: 'bar', cursorInactiveStyle: 'none' });
        Object.assign(tab, { term, fit });
        term.open(tab.node);
        // 只读终端也要能用快捷键复制
        term.attachCustomKeyEventHandler(keyHandler(tab));
        term.writeln(`\x1b[2m${L('Dragon Claw · 智能体命令输出', 'Dragon Claw · agent command output')}\x1b[0m`);
        agentQueue.splice(0).forEach(text => term.write(text));
        return tab;
    }
    function agentWrite(text) {
        const tab = tabs.get('agent');
        if (tab.term) tab.term.write(text); else { agentQueue.push(text); if (agentQueue.length > 2000) agentQueue.splice(0, agentQueue.length - 2000); }
    }
    const folderName = cwd => String(cwd || '').split(/[\\/]/).filter(Boolean).pop() || '~';
    function onCommand(event) {
        if (!event?.type) return;
        if (event.type === 'command_start') {
            agentRunning += 1;
            Object.assign(tabs.get('agent'), { used: true, lastCommandCwd: event.cwd });
            const time = new Date(event.startedAt || Date.now()).toLocaleTimeString(undefined, { hour12: false });
            agentWrite(`\r\n\x1b[2m${time}\x1b[0m \x1b[36m${folderName(event.cwd)}\x1b[0m \x1b[1;32m❯\x1b[0m \x1b[1m${String(event.command || '').replace(/\n/g, '\r\n  ')}\x1b[0m\r\n`);
            if (!open && localStorage.getItem(AUTO_KEY) !== '0' && innerWidth > 860) show({ tab: 'agent', auto: true });
            else if (open && tabs.get(activeId)?.kind !== 'shell') select('agent');
            renderTabs();
        } else if (event.type === 'command_terminal') {
            // 交互式命令：在独立标签里以真终端运行，用户直接在里面输入；强制打开面板并聚焦
            agentWrite(`\x1b[33m↳ ${L('该命令需要你输入，已在「', 'This command needs your input — opened in the "')}${String(event.title || '').slice(0, 40)}${L('」标签打开交互终端', '" tab')}\x1b[0m\r\n`);
            addShellTab({ id: event.terminalId, title: `⌨ ${String(event.title || L('交互命令', 'Interactive')).slice(0, 40)}`, cwd: event.cwd, pty: event.pty, shellLabel: event.shellLabel, interactiveCommand: true });
            show({ tab: event.terminalId });
            flash(L('命令正在等待你的输入，请在终端里操作', 'The command is waiting for your input in the terminal'));
        } else if (event.type === 'command_output') {
            agentWrite(String(event.data || ''));
        } else if (event.type === 'command_end') {
            agentRunning = Math.max(0, agentRunning - 1);
            const seconds = event.durationMs ? ` · ${(event.durationMs / 1000).toFixed(event.durationMs < 10000 ? 1 : 0)}s` : '';
            agentWrite(event.ok ? `\x1b[32m✓ ${L('完成', 'done')}${event.exitCode != null ? ` (exit ${event.exitCode})` : ''}${seconds}\x1b[0m\r\n`
                : `\x1b[31m✗ ${String(event.summary || L('失败', 'failed')).replace(/[\x00-\x1f]/g, ' ')}${seconds}\x1b[0m\r\n`);
            renderTabs();
        }
    }

    // ── 用户终端 ─────────────────────────────────────
    function addShellTab(session) {
        if (tabs.has(session.id)) return tabs.get(session.id);
        const node = document.createElement('div');
        node.className = 'dc-term-view'; node.hidden = true;
        isolateKeys(node);
        body.append(node);
        const tab = { ...session, kind: 'shell', node, connecting: true, line: '', inputQueue: '', sending: false };
        tabs.set(session.id, tab);
        mountShell(tab).catch(error => showError(error.message));
        return tab;
    }
    async function mountShell(tab) {
        await ensureXterm();
        const { term, fit } = makeTerm();
        Object.assign(tab, { term, fit });
        term.open(tab.node);
        term.onData(data => {
            const callback = data.length > 20 && loopbackUrl(data);
            if (callback) { relayFromTerminal(tab, callback); return; }
            deliver(tab, data);
        });
        // Ctrl/Cmd+Shift+C / V：复制粘贴；Ctrl+C 交给终端（中断）
        term.attachCustomKeyEventHandler(keyHandler(tab));
        if (tab.id === activeId) { fitTab(tab); if (open) term.focus(); }
        connect(tab);
    }
    // 按键 / 粘贴送到哪里：共享终端标签交给隧道；自己的终端被别人远程控制时拒绝本机输入
    function deliver(tab, data) {
        if (tab.kind === 'remote') { if (tab.writable) tab.onInput?.(data); else flashReadonly(tab); return; }
        if (tab.kind !== 'shell' || tab.exited) return;
        if (tab.lockedBy) { flash(L(`这个终端正由 ${tab.lockedBy} 远程控制，本机暂不能输入；可在上方「收回控制」`, `${tab.lockedBy} is controlling this terminal; take control back above to type`), true); return; }
        tab.pty === false ? localEdit(tab, data) : sendInput(tab, data);
    }
    // 管道模式没有服务端回显：本地处理行编辑，回车整行发送
    function localEdit(tab, data) {
        for (const ch of data) {
            if (ch === '\r') { tab.term.write('\r\n'); sendInput(tab, `${tab.line}\r`); tab.line = ''; }
            else if (ch === '\x7f' || ch === '\b') { if (tab.line) { tab.line = tab.line.slice(0, -1); tab.term.write('\b \b'); } }
            else if (ch === '\x03') { tab.line = ''; tab.term.write('^C\r\n'); api(`/sessions/${tab.id}/interrupt`, { method: 'POST' }).catch(() => {}); }
            else if (ch >= ' ' || ch === '\t') { tab.line += ch; tab.term.write(ch); }
        }
    }
    function sendInput(tab, data) {
        if (tab.exited) return;
        tab.inputQueue += data;
        if (tab.sending) return;
        tab.sending = true;
        // 按顺序发送；同一批次内的按键合并成一次请求
        setTimeout(async function drain() {
            const chunk = tab.inputQueue; tab.inputQueue = '';
            try { await api(`/sessions/${tab.id}/input`, { method: 'POST', body: { data: chunk } }); }
            catch (error) { tab.term?.write(`\r\n\x1b[31m${error.message}\x1b[0m\r\n`); }
            if (tab.inputQueue) setTimeout(drain, 0); else tab.sending = false;
        }, 8);
    }
    async function connect(tab, attempt = 0) {
        if (!tabs.has(tab.id) || tab.exited) return;
        tab.controller?.abort();
        const controller = tab.controller = new AbortController();
        tab.connecting = true; renderTabs();
        let gotSnapshot = false;
        try {
            const res = await fetch(`/api/terminal/sessions/${encodeURIComponent(tab.id)}/stream`, { headers: headers(), signal: controller.signal });
            if (res.status === 404) { markExited(tab, null, L('终端已不存在（服务已重启或已超时关闭）', 'Terminal no longer exists (server restarted or timed out)')); return; }
            if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                let index;
                while ((index = buffer.indexOf('\n')) >= 0) {
                    const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
                    if (!line) continue;
                    let event; try { event = JSON.parse(line); } catch { continue; }
                    if (event.type === 'snapshot') {
                        gotSnapshot = true; attempt = 0;
                        tab.term.reset();
                        if (event.data) tab.term.write(event.data);
                        Object.assign(tab, { pty: event.session.pty, cwd: event.session.cwd, shellLabel: event.session.shellLabel, lockedBy: event.session.lockedBy || '', connecting: false });
                        renderTabs(); fitTab(tab);
                    } else if (event.type === 'data') tab.term.write(event.data);
                    else if (event.type === 'lock') { tab.lockedBy = event.lockedBy || ''; renderTabs(); }
                    else if (event.type === 'exit') { markExited(tab, event.exitCode); return; }
                }
            }
        } catch (error) {
            if (controller.signal.aborted) return;
        }
        if (controller.signal.aborted || !tabs.has(tab.id) || tab.exited) return;
        // 断线重连（网络抖动、代理超时）；回放会覆盖重复内容
        const delay = Math.min(10000, 500 * 2 ** Math.min(attempt, 5));
        tab.connecting = true; renderTabs();
        setTimeout(() => connect(tab, gotSnapshot ? 0 : attempt + 1), delay);
    }
    function markExited(tab, code, note) {
        tab.exited = true; tab.exitCode = code; tab.connecting = false;
        const exited = L(`[进程已退出 ${code ?? ''}]`, `[Process exited ${code ?? ''}]`);
        tab.term?.write(`\r\n\x1b[2m${note || exited}\x1b[0m\r\n`);
        renderTabs();
    }
    async function newTerminal(shell, { cwd = window.DragonClawWorkspace?.getWorkspacePayload?.()?.root || '' } = {}) {
        if (!isAdmin()) return showError(L('只有管理员可以打开终端', 'Only administrators can open a terminal'));
        try {
            const count = [...tabs.values()].filter(tab => tab.kind === 'shell').length;
            const shellInfo = info?.shells?.find(item => item.id === shell) || info?.shells?.find(item => item.default);
            const { session } = await api('/sessions', { method: 'POST', body: { shell: shellInfo?.id, cwd, cols: 100, rows: 30, title: `${shellInfo?.label || L('终端', 'Terminal')}${count ? ` ${count + 1}` : ''}` } });
            addShellTab(session);
            select(session.id);
        } catch (error) { showError(error.message); }
    }
    async function closeTab(id, { silent = false } = {}) {
        const tab = tabs.get(id);
        if (!tab || (tab.kind !== 'shell' && tab.kind !== 'remote')) return;
        tab.controller?.abort();
        tabs.delete(id);
        banners.delete(id);
        tab.term?.dispose(); tab.node.remove();
        if (tab.kind === 'remote') { if (!silent) tab.onClose?.(); }
        else api(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
        // 关掉最后一个终端且没有 Agent 输出：收起面板
        if (![...tabs.values()].some(visibleTab)) { activeId = 'agent'; renderTabs(); close(true); return; }
        if (activeId === id) select(fallbackTabId()); else renderTabs();
    }
    // ── 共享终端（别人共享给我的终端）：输出来自隧道，按键交给 onInput；大小跟随对方 ──
    async function addRemoteTab({ id, title, onInput, onClose }) {
        if (tabs.has(id)) return tabs.get(id);
        await ensureXterm();
        if (tabs.has(id)) return tabs.get(id);
        const node = document.createElement('div');
        node.className = 'dc-term-view dc-term-remote'; node.hidden = true;
        isolateKeys(node);
        body.append(node);
        const tab = { id, kind: 'remote', title, node, writable: false, onInput, onClose, statusText: '' };
        tabs.set(id, tab);
        const { term, fit } = makeTerm();
        Object.assign(tab, { term, fit });
        term.open(node);
        term.onData(data => deliver(tab, data));
        term.attachCustomKeyEventHandler(keyHandler(tab));
        renderTabs();
        return tab;
    }
    function setRemoteSize(tab, cols, rows) {
        if (!tab?.term) return;
        const c = Math.max(20, Math.min(500, Number(cols) || tab.term.cols));
        const r = Math.max(5, Math.min(200, Number(rows) || tab.term.rows));
        if (c !== tab.term.cols || r !== tab.term.rows) tab.term.resize(c, r);
    }

    let restoring = null;
    function restoreSessions() {
        if (!isAdmin()) return Promise.resolve();
        if (!info && !restoring) restoring = loadSessions().finally(() => { restoring = null; });
        return restoring || Promise.resolve();
    }
    async function loadSessions() {
        try {
            const data = await api('/sessions');
            info = { pty: data.pty, shells: data.shells, platform: data.platform };
            renderMenu();
            for (const session of data.items || []) if (!session.exited) addShellTab({ ...session, interactiveCommand: Boolean(session.command) });
            renderTabs();
        } catch (_error) { /* 旧服务端或无权限：只保留 Agent 标签 */ }
    }

    // ── 面板 ─────────────────────────────────────────
    function renderMenu() {
        const shells = info?.shells || [];
        menuNode.innerHTML = `<div class="dc-term-menu-title">${esc(L('新建终端', 'New terminal'))}</div>${shells.map(item => `<button type="button" data-term-new="${esc(item.id)}">${icon('shell')}<span>${esc(item.label)}</span>${item.default ? `<small>${esc(L('默认', 'default'))}</small>` : ''}</button>`).join('') || `<p>${esc(L('没有可用的 Shell', 'No shells available'))}</p>`}
            <hr><label class="dc-term-menu-check"><input type="checkbox" data-term-auto ${localStorage.getItem(AUTO_KEY) !== '0' ? 'checked' : ''}><span>${esc(L('智能体执行命令时自动打开', 'Open automatically when the agent runs commands'))}</span></label>
            ${info && !info.pty ? `<p class="dc-term-menu-note">${esc(L('服务端未加载 node-pty，终端以简易模式运行（逐行执行）。', 'node-pty is not available on the server; terminals run in basic line mode.'))}</p>` : ''}`;
    }
    function showError(message) {
        statusNode.textContent = message;
        statusNode.classList.add('is-error');
        setTimeout(() => { statusNode.classList.remove('is-error'); renderTabs(); }, 5000);
    }
    function visibility() {
        setTimeout(emitChange, 0);
        panel.hidden = !open;
        document.body.classList.toggle('dc-terminal-open', open);
        toggle?.setAttribute('aria-pressed', String(open));
        window.dispatchEvent(new Event('dragon-claw:sidebar-layout'));
    }
    async function show({ tab, auto = false } = {}) {
        if (!panel || (auto && window.DragonClaw?.panelDismissed?.('terminal'))) return;
        window.ChatFiles?.closePreview?.();
        window.DragonClawWorkspace?.closePanel?.();
        if (document.body.classList.contains('dc-browser-open')) window.DragonBrowserSidebar?.makeRoom?.();
        open = true; visibility();
        const restored = restoreSessions();
        try { await ensureAgentTab(); } catch (error) { showError(L('终端组件加载失败：', 'Failed to load terminal: ') + error.message); }
        // 手动打开且还没有任何可见标签：直接新建默认终端，不显示空的 Agent 标签
        if (!tab) {
            await restored;
            if (open && ![...tabs.values()].some(visibleTab) && isAdmin()) { await newTerminal(); if (!auto) tabs.get(activeId)?.term?.focus(); return; }
        }
        if (!open) return;
        select(tab || activeId);
        if (!auto) tabs.get(activeId)?.term?.focus();
    }
    function close(userDismissed = false) {
        if (!open) return;
        if (userDismissed) window.DragonClaw?.dismissPanel?.('terminal');
        open = false; menuNode.hidden = true; visibility();
    }
    function init() {
        const browserToggle = document.getElementById('dcBrowserToggle');
        const workspace = document.getElementById('dcWorkspacePanel');
        if (!browserToggle || !workspace) return;
        toggle = document.createElement('button');
        toggle.type = 'button'; toggle.className = 'dc-ghost-btn'; toggle.id = 'dcTerminalToggle';
        toggle.setAttribute('aria-pressed', 'false');
        toggle.innerHTML = `<svg class="dc-btn-ico" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.75" y="2.5" width="12.5" height="11" rx="2"/><path d="m4.5 6 2.5 2-2.5 2M9 10.5h3"/></svg><span class="dc-btn-label">${esc(L('终端', 'Terminal'))}</span>`;
        toggle.title = L('终端', 'Terminal');
        toggle.setAttribute('aria-label', L('终端', 'Terminal'));
        toggle.hidden = !isAdmin(); // 只有管理员能执行命令和打开终端
        browserToggle.after(toggle);

        panel = document.createElement('aside');
        panel.className = 'dc-terminal-panel'; panel.id = 'dcTerminalPanel'; panel.hidden = true;
        panel.innerHTML = `<header class="dc-term-head">
                <div class="dc-term-tabs" role="tablist"></div>
                <div class="dc-term-new"><button type="button" data-term-action="new" title="${esc(L('新建终端', 'New terminal'))}">${icon('plus')}</button><button type="button" data-term-action="menu" aria-haspopup="menu" title="${esc(L('选择 Shell', 'Choose shell'))}">${icon('caret')}</button></div>
                <div class="dc-term-actions"><button type="button" data-term-action="interrupt" title="${esc(L('中断（Ctrl+C）', 'Interrupt (Ctrl+C)'))}" hidden>${icon('stop')}</button><button type="button" data-term-action="copy" title="${esc(L('复制（有选中复制选中，否则复制全部输出）', 'Copy (selection, or all output)'))}">${icon('copy')}</button><button type="button" data-term-action="clear" title="${esc(L('清屏', 'Clear'))}">${icon('clear')}</button><button type="button" data-term-action="close" title="${esc(L('关闭面板', 'Close panel'))}">${icon('close')}</button></div>
            </header>
            <div class="dc-term-menu" role="menu" hidden></div>
            <div class="dc-term-banner" hidden></div>
            <div class="dc-term-body"></div>
            <footer class="dc-term-status"><span class="dc-term-status-text" role="status"></span><button type="button" data-term-action="continue" hidden></button></footer>`;
        (document.getElementById('dcBrowserPanel') || workspace).after(panel);
        tabsNode = panel.querySelector('.dc-term-tabs');
        body = panel.querySelector('.dc-term-body');
        menuNode = panel.querySelector('.dc-term-menu');
        statusNode = panel.querySelector('.dc-term-status-text');
        bannerNode = panel.querySelector('.dc-term-banner');
        continueButton = panel.querySelector('[data-term-action="continue"]');
        const agentNode = document.createElement('div');
        agentNode.className = 'dc-term-view'; isolateKeys(agentNode); body.append(agentNode);
        tabs.set('agent', { id: 'agent', kind: 'agent', title: 'Agent', node: agentNode });
        renderMenu(); renderTabs();

        window.SidebarResize?.bind({ panel, cssVar: '--terminal-panel-width', storageKey: 'dragon_terminal_sidebar_width', defaultWidth: 560 });
        toggle.addEventListener('click', () => open ? close(true) : show());
        continueButton.addEventListener('click', async () => {
            const cwd = continuationDirectory();
            if (!cwd) return;
            continueButton.disabled = true;
            try { await newTerminal(undefined, { cwd }); }
            finally { continueButton.disabled = false; }
        });
        panel.addEventListener('click', event => {
            const button = event.target.closest('button');
            if (!button) return;
            if (button.dataset.termTab) select(button.dataset.termTab);
            if (button.dataset.termClose) closeTab(button.dataset.termClose);
            if (button.dataset.termNew) { menuNode.hidden = true; newTerminal(button.dataset.termNew); }
            const action = button.dataset.termAction;
            if (action === 'new') newTerminal();
            if (action === 'menu') { restoreSessions(); menuNode.hidden = !menuNode.hidden; }
            if (action === 'close') close(true);
            if (action === 'copy') copyFrom(tabs.get(activeId));
            if (action === 'clear') { const tab = tabs.get(activeId); tab?.term?.clear(); }
            if (action === 'interrupt') { const tab = tabs.get(activeId); if (tab?.kind === 'shell') api(`/sessions/${tab.id}/interrupt`, { method: 'POST' }).catch(error => showError(error.message)); }
        });
        // 兜底：焦点不在终端输入框（只读的 Agent 标签）时，面板内 ⌘C / Ctrl+C 也复制选中内容
        panel.addEventListener('keydown', event => {
            const tab = tabs.get(activeId);
            if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'c' || !tab?.term?.hasSelection()) return;
            if (event.target.closest?.('.xterm-helper-textarea')) return; // 终端自己的快捷键处理已复制
            event.preventDefault();
            copyFrom(tab);
        });
        // 右键：有选中内容时直接复制（不弹浏览器菜单）
        // 右键：有选中内容时复制，否则粘贴（Windows Terminal 的习惯；Agent 只读标签不粘贴）
        // 网页版读剪贴板要用户授权：已授权 / 尚未询问（首次弹一次「允许」）时直接粘贴；
        // 被拒绝或浏览器不支持时不拦截，交给浏览器原生右键菜单（xterm 已把输入框移到光标下，菜单里的「粘贴」可用）
        let clipboardRead = window.DragonWindow?.readClipboard ? 'granted' : navigator.clipboard?.readText ? 'prompt' : 'unsupported';
        if (!window.DragonWindow?.readClipboard) navigator.permissions?.query({ name: 'clipboard-read' }).then(status => {
            clipboardRead = status.state;
            status.onchange = () => { clipboardRead = status.state; };
        }).catch(() => {});
        body.addEventListener('contextmenu', event => {
            const tab = tabs.get(activeId);
            if (!tab?.term) return;
            if (tab.term.hasSelection()) { event.preventDefault(); copyFrom(tab); tab.term.clearSelection(); return; }
            if (!writable(tab)) { event.preventDefault(); return; }
            if (clipboardRead === 'denied' || clipboardRead === 'unsupported') return;
            event.preventDefault();
            pasteInto(tab);
        });
        // 中键关闭标签
        tabsNode.addEventListener('auxclick', event => { const id = event.target.closest('[data-term-tab]')?.dataset.termTab; if (event.button === 1 && id && id !== 'agent') closeTab(id); });
        menuNode.addEventListener('change', event => { if (event.target.matches('[data-term-auto]')) { try { localStorage.setItem(AUTO_KEY, event.target.checked ? '1' : '0'); } catch {} } });
        document.addEventListener('pointerdown', event => { if (!menuNode.hidden && !event.target.closest('.dc-term-menu,[data-term-action="menu"]')) menuNode.hidden = true; });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !menuNode.hidden) { menuNode.hidden = true; event.preventDefault(); }
            // Ctrl+` 切换终端面板（与常见编辑器一致）
            if (event.key === '`' && event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); open ? close(true) : show(); }
        });
        new ResizeObserver(() => fitTab(tabs.get(activeId))).observe(body);
        window.addEventListener('dragon-claw:command', event => onCommand(event.detail));
        new MutationObserver(() => { for (const tab of tabs.values()) if (tab.term) tab.term.options.theme = theme(); })
            .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        window.addEventListener('tools:languagechange', () => {
            const termLabel = toggle.querySelector('.dc-btn-label');
            if (termLabel) termLabel.textContent = L('终端', 'Terminal');
            else toggle.textContent = L('终端', 'Terminal');
            toggle.title = L('终端', 'Terminal');
            toggle.setAttribute('aria-label', L('终端', 'Terminal'));
            renderMenu();
            renderTabs();
        });
        window.matchMedia('(max-width: 860px)').addEventListener('change', event => { if (event.matches) close(); });
        // 首页其他模式（工具页、频道）遮住对话时一并收起
        for (const name of ['home:hub', 'home:tool-frame']) window.addEventListener(name, event => { if (event.detail?.open) close(); });
        window.DragonTerminalSidebar = {
            // 共享终端（shared-terminal.js）用
            ext: {
                activeId: () => activeId,
                tab: id => tabs.get(id) || null,
                shellTabs: () => [...tabs.values()].filter(tab => tab.kind === 'shell').map(tab => ({ id: tab.id, title: tab.title, command: Boolean(tab.interactiveCommand), exited: Boolean(tab.exited), lockedBy: tab.lockedBy || '', shared: Boolean(tab.shared) })),
                actionsNode: () => panel.querySelector('.dc-term-actions'),
                banner(id, el) { if (el) banners.set(id, el); else banners.delete(id); if (id === activeId) renderBanner(); },
                markShared(id, value) { const tab = tabs.get(id); if (tab && Boolean(tab.shared) !== Boolean(value)) { tab.shared = Boolean(value); renderTabs(); } },
                addRemoteTab,
                updateRemote(id, patch) { const tab = tabs.get(id); if (tab?.kind === 'remote') { Object.assign(tab, patch); renderTabs(); } },
                setRemoteSize: (id, cols, rows) => setRemoteSize(tabs.get(id), cols, rows),
                removeTab: id => closeTab(id, { silent: true }),
                flash,
                select: id => show({ tab: id })
            },
            open: show, close, isOpen: () => open, newTerminal, loopbackUrl, relayCallback, getSummary: () => ({ agentRunning, activeShells: [...tabs.values()].filter(t => t.kind === 'shell' && !t.exited).length, totalTabs: [...tabs.values()].filter(visibleTab).length }) };
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
