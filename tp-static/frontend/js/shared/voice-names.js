// 录音里的说话人：试听某个人的一段话、给“说话人 1”起名字并按需记住声音。
// 录音对话（home/dragon-claw.js）和 全局设置 › 硬件设备 的声纹管理（shared/device-settings.js）共用，按需加载。
(function () {
    'use strict';
    if (window.ToolsVoiceNames) return;

    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const UNKNOWN = /^(?:说话人|陌生人) \d+$/;

    async function api(method, path, body) {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        const res = await fetch(path, {
            method, cache: 'no-store', credentials: 'same-origin', body: body ? JSON.stringify(body) : undefined,
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }

    // —— 试听：同时只放一段；再点一次停止 ——
    let playing = null;
    function stop() {
        if (!playing) return;
        const { audio, button, label } = playing;
        playing = null;
        audio.pause();
        audio.removeAttribute('src');
        button.textContent = label;
    }
    /** at、end 是秒；不给就从头放到尾。最多放 15 秒。 */
    function play(src, button, at = 0, end = Infinity) {
        const again = playing?.button === button;
        stop();
        if (again) return;
        const audio = new Audio();
        const mine = playing = { audio, button, label: button.textContent };
        const until = Math.min(end, at + 15);
        const failed = () => {
            if (playing !== mine) return;
            stop();
            // 只有图标的按钮放不下字，原因写在提示里
            button.textContent = 'icon' in button.dataset ? '!' : L('放不出来', 'Cannot play');
            button.title = L('放不出来', 'Cannot play');
        };
        button.textContent = 'icon' in button.dataset ? '■' : L('■ 停止', '■ Stop');
        audio.addEventListener('loadedmetadata', () => { if (at) audio.currentTime = at; }, { once: true });
        audio.addEventListener('timeupdate', () => { if (playing === mine && (audio.currentTime >= until || !button.isConnected)) stop(); });
        audio.addEventListener('ended', () => { if (playing === mine) stop(); });
        audio.addEventListener('error', failed);
        audio.src = src;
        audio.play().catch(failed);
    }

    function ensureStyle() {
        if (document.getElementById('tools-voice-names-style')) return;
        const style = document.createElement('style');
        style.id = 'tools-voice-names-style';
        // 配色跟平台统一弹窗（shared/app-dialog.js）一致；全站样式会清掉弹窗默认的居中边距，这里要写明
        style.textContent = `
.tvn{--c-line:#2b3d5a;--c-bg:linear-gradient(180deg,#111e31,#0c1727);--c-ink:#e2e8f0;--c-title:#f1f5f9;--c-muted:#a9bad0;--c-field:#091321;--c-field-line:#3a4a64;--c-btn:#17243a;--c-soft:rgba(148,163,184,.08);--c-accent:#38bdf8;--c-bad:#fca5a5;color-scheme:dark;
position:fixed;inset:0;margin:auto;width:min(440px,calc(100vw - 32px));height:fit-content;max-height:calc(100dvh - 32px);overflow:auto;box-sizing:border-box;padding:22px;border:1px solid var(--c-line);border-radius:16px;background:var(--c-bg);color:var(--c-ink);font-size:14px;line-height:1.6;box-shadow:0 24px 64px rgba(0,0,0,.45)}
html[data-theme="light"] .tvn,body.theme-light .tvn{--c-line:#e2e8f0;--c-bg:linear-gradient(180deg,#fff,#f8fafc);--c-ink:#334155;--c-title:#0f172a;--c-muted:#475569;--c-field:#f8fafc;--c-field-line:#cbd5e1;--c-btn:#fff;--c-soft:rgba(15,23,42,.04);--c-accent:#2563eb;--c-bad:#b91c1c;color-scheme:light;box-shadow:0 24px 64px rgba(15,23,42,.18)}
.tvn::backdrop{background:rgba(2,6,23,.72);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
html[data-theme="light"] .tvn::backdrop,body.theme-light .tvn::backdrop{background:rgba(15,23,42,.38)}
.tvn [hidden]{display:none!important}
.tvn-head{display:flex;gap:12px;align-items:center;justify-content:space-between;margin-bottom:16px}
.tvn h3{margin:0;font-size:17px;font-weight:750;line-height:1.4;color:var(--c-title);overflow-wrap:anywhere}
.tvn input[type=text]{width:100%;height:42px;box-sizing:border-box;padding:0 12px;border:1px solid var(--c-field-line);border-radius:10px;background:var(--c-field);color:var(--c-title);font:inherit;font-size:16px}
.tvn input[type=text]:focus{outline:none;border-color:var(--c-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--c-accent) 20%,transparent)}
.tvn-chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.tvn-box{margin-top:16px;padding:4px 14px;border-radius:12px;background:var(--c-soft)}
.tvn label{display:flex;gap:10px;align-items:flex-start;padding:8px 0;cursor:pointer}
.tvn label{justify-content:space-between}
.tvn input[type=checkbox]{appearance:none;-webkit-appearance:none;flex:none;order:1;position:relative;width:38px;height:22px;margin:0;border:0;border-radius:999px;background:var(--c-field-line);cursor:inherit;transition:background .15s}
.tvn input[type=checkbox]::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .15s}
.tvn input[type=checkbox]:checked{background:#2563eb}.tvn input[type=checkbox]:checked::after{transform:translateX(16px)}
.tvn-scope{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:16px;padding:4px;border:1px solid var(--c-line);border-radius:12px;background:var(--c-field)}
.tvn .tvn-scope label{position:relative;justify-content:center;align-items:center;gap:6px;padding:9px 8px;border-radius:8px;color:var(--c-muted);font-weight:650;text-align:center}
.tvn-scope input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.tvn .tvn-scope label:has(input:checked){background:#2563eb;color:#fff}
.tvn-scope label:has(input:checked)::before{content:"✓"}
.tvn-scope label:has(input:focus-visible){outline:2px solid var(--c-accent);outline-offset:2px}
.tvn label.is-off{color:var(--c-muted);cursor:default}
.tvn-actions{display:flex;gap:10px;justify-content:flex-end;margin-top:20px}
.tvn button{min-height:36px;padding:0 14px;border:1px solid var(--c-field-line);border-radius:9px;background:var(--c-btn);color:var(--c-ink);font:inherit;font-size:13px;font-weight:700;cursor:pointer}
.tvn button:hover{border-color:var(--c-accent);color:var(--c-title)}
.tvn button:focus-visible,.tvn label input:focus-visible{outline:2px solid var(--c-accent);outline-offset:2px}
.tvn .tvn-listen{flex:none}.tvn .tvn-chips button{min-height:32px;border-radius:999px;font-weight:600}
.tvn button.is-main{min-width:84px;background:#2563eb;border-color:transparent;color:#fff}.tvn button:disabled{opacity:.55;cursor:default}
.tvn-actions button{min-width:76px}
.tvn p{margin:12px 0 0;color:var(--c-muted);font-size:13px}.tvn p:empty{display:none}.tvn p.is-error{color:var(--c-bad)}`;
        document.head.appendChild(style);
    }

    /**
     * 改名对话框。recording 录音编号，name 现在的名字，count 这个人一共几段，
     * index 点的是文字稿第几段（没有就不给“只改这一段”），at / end 试听的位置。改好后返回 { message }，取消返回 null。
     */
    async function rename({ recording, name, count = 1, index = null, at = 0, end = Infinity }) {
        ensureStyle();
        const known = await api('GET', '/api/voice-people').catch(() => ({ available: false, people: [] }));
        const names = known.people.filter(person => person.named !== false).map(person => person.name).filter(item => item !== name);
        const dialog = document.createElement('dialog');
        dialog.className = 'tvn';
        const node = (tag, props = {}, ...children) => { const item = Object.assign(document.createElement(tag), props); item.append(...children); return item; };
        const input = node('input', { type: 'text', maxLength: 12, autocomplete: 'off', placeholder: L('名字', 'Name') });
        input.setAttribute('aria-label', L('名字', 'Name'));
        const listen = node('button', { type: 'button', className: 'tvn-listen', textContent: L('▶ 听一段', '▶ Listen') });
        listen.onclick = () => play(`/api/device-recordings/${recording}`, listen, at, end);
        const chips = names.map(item => {
            const chip = node('button', { type: 'button', textContent: item });
            chip.onclick = () => { input.value = item; input.focus(); };
            return chip;
        });
        const all = node('input', { type: 'radio', name: 'tvn-scope', checked: true });
        const one = node('input', { type: 'radio', name: 'tvn-scope' });
        // 声音太短、混了别人时不能记住：先问服务器，够了才让选
        const learn = node('input', { type: 'checkbox', disabled: true });
        const learnText = node('span', { textContent: L('记住这个声音（正在检查够不够清楚…）', 'Remember this voice (checking…)') });
        const learnRow = node('label', { className: 'is-off' }, learn, learnText);
        const ask = node('input', { type: 'checkbox' });
        const askRow = node('label', { hidden: true }, ask, L('允许这个人提问：能用说话操作你的电脑，声纹也可能认错', 'Allow questions: this person can control your computer by voice, and voices can be mistaken'));
        const scope = index === null || count < 2 ? [] : [
            node('label', {}, all, L(`全部 ${count} 段`, `All ${count} lines`)),
            node('label', {}, one, L('只改这一段', 'Only this line'))
        ];
        const refresh = () => {
            learnRow.hidden = !known.available || one.checked;
            learnRow.parentElement.hidden = learnRow.hidden;
            askRow.hidden = learnRow.hidden || !learn.checked;
            if (askRow.hidden) ask.checked = false;
        };
        all.onchange = one.onchange = learn.onchange = refresh;
        if (known.available) api('GET', `/api/device-recordings/${recording}/speaker?name=${encodeURIComponent(name)}`).catch(error => ({ can: false, message: error.message })).then(({ can, message }) => {
            learn.checked = can;
            learn.disabled = !can;
            learnRow.classList.toggle('is-off', !can);
            learnText.textContent = can ? L('记住或强化这个声音，以后的录音认得更准', 'Remember or refine this voice for better accuracy')
                : L(`不能记住这个声音：${message}`, `This voice cannot be remembered: ${message}`);
            refresh();
        });
        const learnBox = node('div', { className: 'tvn-box' }, learnRow, askRow);
        refresh();
        const note = node('p');
        note.setAttribute('role', 'status');
        const cancel = node('button', { type: 'button', textContent: L('取消', 'Cancel') });
        const save = node('button', { type: 'submit', className: 'is-main', textContent: L('保存', 'Save') });
        const form = node('form', {},
            node('div', { className: 'tvn-head' }, node('h3', { textContent: UNKNOWN.test(name) ? L(`“${name}”是谁？`, `Who is "${name}"?`) : L(`把“${name}”改成谁？`, `Who should "${name}" be?`) }), listen),
            input, ...(chips.length ? [node('div', { className: 'tvn-chips' }, ...chips)] : []),
            ...(scope.length ? [node('div', { className: 'tvn-scope' }, ...scope)] : []),
            learnBox, note,
            node('div', { className: 'tvn-actions' }, cancel, save));
        dialog.append(form);
        document.body.append(dialog);
        return new Promise(resolve => {
            let result = null;
            let busy = false;
            cancel.onclick = () => dialog.close();
            dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
            dialog.addEventListener('close', () => { stop(); dialog.remove(); resolve(result); });
            form.onsubmit = async event => {
                event.preventDefault();
                const to = input.value.trim();
                if (busy) return;
                if (!to) return input.focus();
                busy = save.disabled = cancel.disabled = true;
                note.className = '';
                note.textContent = L('正在改名并重写总结，要几秒钟…', 'Renaming and rewriting the summary…');
                try {
                    const only = scope.length > 0 && one.checked;
                    result = await api('POST', `/api/device-recordings/${recording}/speaker`, { from: name, to, ...(only ? { index } : { learn: learn.checked, canAsk: ask.checked }) });
                    dialog.close();
                } catch (error) {
                    note.className = 'is-error';
                    note.textContent = error.message;
                    busy = save.disabled = cancel.disabled = false;
                }
            };
            dialog.showModal();
            input.focus();
        });
    }

    window.ToolsVoiceNames = { api, play, stop, rename };
})();
