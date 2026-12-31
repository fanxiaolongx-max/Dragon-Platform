// 侧栏里的传送门入口：自己的卡片开着传送门时才出现，关掉就收起。页面在 frontend/gate/，自己会去取口令，所以网址里没有口令。
(function () {
    'use strict';
    const L = (zh, en) => (/^en/.test(window.ToolsI18n?.getLanguage?.() || localStorage.getItem('tools_lang') || '') ? en : zh);
    const OPEN_MS = 20000, NONE_MS = 5 * 60 * 1000;
    let button, timer = 0, wait = OPEN_MS, busy = false, now = null;

    function draw() {
        if (!now) { if (button) button.hidden = true; return; }
        const nav = document.querySelector('#homeSidebar .v2-nav');
        if (!nav) return;
        if (!button) {
            button = document.createElement('button');
            button.type = 'button'; button.id = 'homeGateEntry'; button.className = 'v2-nav-item home-gate-entry';
            button.innerHTML = '<span class="v2-ico"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg></span><span></span><span class="home-gate-net"><i aria-hidden="true"></i><span></span></span>';
            button.addEventListener('click', () => { if (!window.HomeToolFrame?.open?.('/gate/')) location.href = '/gate/'; });
        }
        // 放在菜单外面，菜单重新排顺序时不会动到它
        if (button.previousElementSibling !== nav) nav.after(button);
        button.children[1].textContent = L('传送门', 'Portal');
        button.querySelector('.home-gate-net span').textContent = now.ssid;
        button.title = L(`用卡片连着的「${now.ssid}」上网`, `Browse through the card on ${now.ssid}`);
        button.hidden = false;
    }
    async function check() {
        clearTimeout(timer);
        if (busy || document.hidden) return;
        busy = true;
        try {
            const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
            const response = await fetch('/api/device-gate', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(10000), headers: token ? { Authorization: 'Bearer ' + token } : {} });
            const data = response.ok ? await response.json() : { cards: 0, gates: [] };
            now = data.gates?.[0] || null; wait = data.cards ? OPEN_MS : NONE_MS; draw();
        } catch (_error) { /* 过会儿再问 */ } finally { busy = false; }
        timer = setTimeout(check, wait);
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    window.addEventListener('tools:languagechange', draw);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check); else check();
})();
