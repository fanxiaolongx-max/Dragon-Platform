// 全局设置 › 硬件设备：本人的语音设备（设备钥匙），丢了可以停用，找回来再恢复。
// 有设备后还有声纹管理：名单里的人（/api/voice-people）和最近录音里的说话人（/api/device-recordings），可以试听、改名。
// 朗读音色：收藏 Fish Audio 上公开的声音（/api/device-keys/voices）。
// 有 AI Passport 时还有书架和音乐（shared/device-library.js）、电视频道（shared/device-tv.js）、广播实时字幕（shared/device-captions.js）、主界面（shared/device-desk.js）、固件版本（shared/device-firmware.js）。
// 切换到该页签时按需加载；数据来自 /api/device-keys（backend/routes/device.js），只返回当前账号自己的设备，不含钥匙明文。
(function () {
    'use strict';
    if (window.ToolsDeviceSettings) return;

    const L = (zh, en) => (window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
    const view = { content: null, devices: [], notice: null, error: '', busy: false, seq: 0, pairing: null, timer: 0, people: [], recordings: [], engine: true, voiceError: '', voice: null, tones: null, tone: null };
    const PAIR_PAGE = 'http://192.168.4.1/#pair='; // 设备配网热点里的网页，见 docs/device-voice.md

    async function api(method, path = '', body) {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        const res = await fetch(`/api/device-keys${path}`, {
            method, cache: 'no-store', body: body ? JSON.stringify(body) : undefined,
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }

    function ensureStyle() {
        if (document.getElementById('tools-device-settings-style')) return;
        const style = document.createElement('style');
        style.id = 'tools-device-settings-style';
        style.textContent = `
.nds{display:flex;flex-direction:column;gap:14px;color:var(--nsw-ink,#0f172a);font-size:13px}
.nds-card{border:1px solid var(--nsw-line,#e2e8f0);border-radius:12px;background:var(--nsw-side,#fff);padding:14px 16px}
.nds-desc,.nds-meta{color:var(--nsw-ink3,#64748b);font-size:12px;line-height:1.7;margin:0}
.nds-row{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:12px 0;border-top:1px solid var(--nsw-line,#f1f5f9)}
.nds-row:first-child{border-top:0}
.nds-name{font-weight:800;overflow-wrap:anywhere}
.nds-off{color:#dc2626}
.nds-btn{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;height:32px;padding:0 12px;border:1px solid var(--nsw-line,#cbd5e1);border-radius:8px;background:var(--nsw-bg,#fff);color:var(--nsw-ink,#0f172a);font-size:12px;font-weight:700;line-height:1;text-decoration:none;white-space:nowrap;cursor:pointer}
.nds-btn.is-danger{color:#dc2626}.nds-btn:disabled{opacity:.55;cursor:not-allowed}
.nds-btn.is-main{background:#0f766e;border-color:#0f766e;color:#fff}
.nds-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.nds-input{height:32px;padding:0 10px;border:1px solid var(--nsw-line,#cbd5e1);border-radius:8px;background:var(--nsw-bg,#fff);color:inherit;font-size:13px;min-width:0;width:180px;box-sizing:border-box}
.nds-pair{display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start}
.nds-qr{background:#fff;border-radius:10px;padding:6px;line-height:0;border:1px solid var(--nsw-line,#e2e8f0)}.nds-qr svg{width:190px;height:190px}
.nds-steps{flex:1 1 240px;min-width:0}.nds-steps ol{margin:6px 0 10px;padding-left:20px;line-height:1.9}
.nds-code{display:block;overflow-wrap:anywhere;font-family:ui-monospace,Menlo,monospace;font-size:11.5px;padding:8px 10px;margin-bottom:8px;border-radius:8px;background:var(--nsw-bg,#f1f5f9);user-select:all}
.nds-title{margin:0 0 4px;font-size:14px;font-weight:800}
.nds-heard{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:6px 18px;align-items:center;padding:10px 0;border-top:1px solid var(--nsw-line,#f1f5f9)}
.nds-heard .nds-meta{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nds-speakers{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.nds-speaker{display:inline-flex;align-items:center;max-width:100%;border:1px solid var(--nsw-line,#cbd5e1);border-radius:999px;background:var(--nsw-bg,#fff);overflow:hidden}
.nds-speaker button{height:30px;border:0;background:none;color:inherit;font:inherit;font-size:12px;cursor:pointer}
.nds-speaker button:hover{background:rgba(100,116,139,.14)}.nds-speaker button:focus-visible{outline:2px solid #0f766e;outline-offset:-2px;border-radius:999px}
.nds-speaker button:disabled{opacity:.55;cursor:not-allowed}
.nds-speaker [data-voice="play"]{width:32px;padding:0 0 0 4px;font-size:10px;flex:none}
.nds-speaker [data-voice="name"]{padding:0 12px 0 4px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nds-speaker.is-unknown{border-style:dashed}.nds-speaker em{margin-left:6px;font-style:normal;font-weight:700;color:#0d9488}
.nds-more{border-top:1px solid var(--nsw-line,#f1f5f9)}.nds-more summary{padding:10px 0 2px;cursor:pointer;font-size:12px;color:var(--nsw-ink3,#64748b)}
@media (max-width:640px){.nds-heard{grid-template-columns:minmax(0,1fr)}.nds-speakers{justify-content:flex-start}.nds-speaker button{height:36px}.nds-speaker [data-voice="play"]{width:38px}}
.nds-reports{flex:1 1 100%;min-width:0;font-size:12px}.nds-reports summary{cursor:pointer;padding:4px 0}
.nds-reports pre{margin:0 0 8px;padding:8px 10px;max-height:240px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:8px;background:var(--nsw-bg,#f1f5f9);font-size:11px}
.nds-notice{padding:8px 12px;border-radius:8px;font-size:12px;background:#ecfdf5;color:#047857}
.nds-notice.is-error{background:#fef2f2;color:#b91c1c}`;
        document.head.appendChild(style);
    }

    const when = at => at ? new Date(at).toLocaleString(L('zh-CN', 'en-US'), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : L('从未使用', 'never');

    const minutesLeft = () => Math.max(1, Math.ceil((view.pairing.expiresAt - Date.now()) / 60000));
    const leftText = () => L(`还有 ${minutesLeft()} 分钟有效，只能用一次。别发给别人：谁先用，谁就能连上你的账号。`, `Valid for ${minutesLeft()} more min, one use only. Do not share it: whoever uses it first gets access to your account.`);

    function pairingCard() {
        if (!view.pairing) {
            return `<form class="nds-actions" data-form="pair"><input class="nds-input" name="name" maxlength="40" autocomplete="off" placeholder="${L('设备名字，例如：卧室', 'Device name, e.g. Bedroom')}" aria-label="${L('设备名字', 'Device name')}">
                <button type="submit" class="nds-btn is-main" value="passport" ${view.busy ? 'disabled' : ''}>${L('添加 AI Passport', 'Add AI Passport')}</button>
                <button type="submit" class="nds-btn is-main" value="glasses" ${view.busy ? 'disabled' : ''}>${L('添加智能眼镜', 'Add smart glasses')}</button></form>`;
        }
        const glasses = view.pairing.kind === 'glasses';
        const steps = glasses ? [
            L('在手机的雷鸟 App 里打开眼镜应用「Dragon Claw」，进入「配置」。', 'In the RayNeo app on your phone, open the Dragon Claw glasses app and go to 配置 (Settings).'),
            L('点「扫码添加」，扫这里的二维码。手机自带相机扫了没用。', 'Tap 扫码添加 (Scan to add) and scan this code. The phone\'s own camera app will not work.'),
            L('不方便扫码就复制配对码，粘贴到「配对码或设备钥匙」里，点「保存并连接」。', 'Cannot scan? Copy the pairing code, paste it into 配对码或设备钥匙 and tap 保存并连接 (Save and connect).')
        ] : [
            L('新设备开机会显示二维码，用手机扫它，连上设备的热点。用过的设备：长按上键 → 设置 → 更多 → 配网和配对。', 'A new device shows a QR code. Scan it with your phone to join its hotspot. On a device already in use: hold Up → Settings → More → Wi-Fi and pairing.'),
            L('用手机相机再扫这里的二维码，打开填好的配网页。打不开就复制配对码，粘贴到手机弹出的网页里。', 'Scan this code with the phone camera to open the prefilled setup page. If it does not open, copy the pairing code and paste it there.'),
            L('选 Wi-Fi、填密码，保存。', 'Choose the Wi-Fi, enter its password and save.')
        ];
        let qr = '';
        // 眼镜应用自己扫码，二维码里就是配对码；AI Passport 用手机相机扫，要带上配网页地址
        try { qr = window.ToolsQrCode.toSvg((glasses ? '' : PAIR_PAGE) + view.pairing.code, { scale: 4, border: 2 }); } catch (_) { /* 没有二维码时还能复制 */ }
        return `<div class="nds-card nds-pair">${qr ? `<div class="nds-qr">${qr}</div>` : ''}<div class="nds-steps">
            <div class="nds-name">${glasses ? L('等待眼镜应用连接…', 'Waiting for the glasses app…') : L('等待设备连接…', 'Waiting for the device…')}</div>
            <ol>${steps.map(step => `<li>${esc(step)}</li>`).join('')}</ol>
            <code class="nds-code">${esc(view.pairing.code)}</code>
            <div class="nds-actions"><button type="button" class="nds-btn" data-device="copy">${L('复制配对码', 'Copy code')}</button><button type="button" class="nds-btn" data-device="cancel-pair">${L('取消', 'Cancel')}</button></div>
            <p class="nds-meta" data-pair-left>${esc(leftText())}</p></div></div>`;
    }

    function stopPairing(notice) {
        clearTimeout(view.timer);
        view.pairing = null;
        if (notice) view.notice = notice;
    }

    // 等设备来换钥匙；离开设置页就不再查询。
    function watchPairing() {
        clearTimeout(view.timer);
        view.timer = setTimeout(async () => {
            const pairing = view.pairing;
            if (!pairing) return;
            if (!view.content?.isConnected) return stopPairing();
            const state = await api('GET', '/pairing').catch(() => null);
            if (view.pairing !== pairing) return;
            if (state?.state === 'done') {
                stopPairing({ ok: true, text: L(`「${state.device.name}」已配对。`, `"${state.device.name}" is paired.`) });
                await load();
                return render();
            }
            if (state && state.state !== 'waiting') {
                stopPairing({ ok: false, text: L('配对码已失效，请重新添加。', 'The pairing code is no longer valid. Add the device again.') });
                return render();
            }
            const left = view.content.querySelector('[data-pair-left]');
            if (left) left.textContent = leftText();
            watchPairing();
        }, 2000);
    }

    async function startPairing(name, kind) {
        view.busy = true; view.notice = null; render();
        try {
            if (!window.ToolsQrCode && typeof loadNavLazyScript === 'function') await loadNavLazyScript('./tp-static/frontend/js/shared/qr-code.js', '').catch(() => {});
            const named = name || (kind === 'glasses' ? L('智能眼镜', 'Smart glasses') : '');
            view.pairing = { ...await api('POST', '/pairing', { name: named, kind }), kind };
            watchPairing();
        } catch (error) { view.notice = { ok: false, text: error.message }; }
        view.busy = false; render();
    }

    async function copyCode(button) {
        const code = view.pairing?.code;
        if (!code) return;
        let ok = true;
        try { await navigator.clipboard.writeText(code); } catch (_) {
            // 局域网 http 页面没有剪贴板接口：选中文字用旧办法复制
            const range = document.createRange();
            range.selectNodeContents(view.content.querySelector('.nds-code'));
            const selection = window.getSelection();
            selection.removeAllRanges(); selection.addRange(range);
            ok = document.execCommand('copy');
        }
        button.textContent = ok ? L('已复制', 'Copied') : L('请手动复制上面的文字', 'Copy the text above by hand');
    }

    // 设备异常重启后传上来的记录，只有本人能看
    function reportList() {
        return `<div class="nds-reports">${view.reports.items.map((item, i) => `<details ${i ? '' : 'open'}><summary>${esc(when(item.at))} · ${esc(item.kind)} · v${esc(item.version)}${item.uptimeS ? ` · ${L(`运行了 ${Math.max(1, Math.round(item.uptimeS / 60))} 分钟`, `after ${Math.max(1, Math.round(item.uptimeS / 60))} min`)}` : ''}</summary>
            <pre>${esc([item.reason, item.trace && `${item.build} ${item.trace}`, item.log].filter(Boolean).join('\n'))}</pre></details>`).join('')}</div>`;
    }

    // 用 AI Passport 收音：状态条和计时在 shared/device-recorder.js
    function recordButton(item, off) {
        const recorder = window.ToolsDeviceRecorder;
        if (!recorder || item.disabled || item.kind === 'glasses') return '';
        const on = recorder.active(recorder.devices().find(device => device.id === item.id));
        return `<button type="button" class="nds-btn ${on ? 'is-danger' : 'is-main'}" data-device="${on ? 'record-stop' : 'record'}" ${off}>${on ? L('结束录音', 'Stop recording') : L('开始录音', 'Record')}</button>`;
    }
    // 只换这一个按钮，不重画整页（可能正在改名字）
    function syncRecorders() {
        if (!view.content?.isConnected) return;
        view.content.querySelectorAll('[data-device="record"],[data-device="record-stop"]').forEach(button => {
            const item = view.devices.find(device => device.id === button.closest('[data-id]')?.dataset.id);
            const html = item && recordButton(item, view.busy ? 'disabled' : '');
            if (html && !html.includes(`data-device="${button.dataset.device}"`)) button.outerHTML = html;
        });
    }

    function render() {
        if (!view.content?.isConnected) return;
        const active = view.devices.filter(item => !item.revoked);
        const off = view.busy ? 'disabled' : '';
        const rows = active.map(item => `<div class="nds-row" data-id="${esc(item.id)}"><div>
                <div class="nds-name">${item.kind === 'glasses' ? '👓' : '📟'} ${esc(item.name)}${item.disabled ? ` <span class="nds-off">${L('已停用', 'Disabled')}</span>` : ''}</div>
                <p class="nds-meta">${L('最近使用', 'Last used')}：${esc(when(item.lastUsedAt))}</p></div>
                <div class="nds-actions">${view.deleting === item.id ? `<span class="nds-meta">${L('删除后不能恢复，要再用得重新配对', 'This cannot be undone; pair again to reuse')}</span>
                <button type="button" class="nds-btn" data-device="keep" ${off}>${L('取消', 'Cancel')}</button><button type="button" class="nds-btn is-danger" data-device="delete" ${off}>${L('确定删除', 'Delete')}</button>`
                : `${item.kind === 'glasses' || item.disabled ? '' : `<a class="nds-btn" href="/card/?id=${encodeURIComponent(item.id)}" target="_blank" rel="noopener">${L('网页版', 'Open on web')}</a>`}${recordButton(item, off)}${item.disabled ? '' : `<button type="button" class="nds-btn" data-device="test" ${off}>${L('测试提醒', 'Test alert')}</button>`}
                ${item.reports ? `<button type="button" class="nds-btn" data-device="reports" aria-expanded="${view.reports?.id === item.id}" ${off}>${L('出错记录', 'Crash reports')} ${item.reports}</button>` : ''}
                <button type="button" class="nds-btn" data-device="toggle" ${off}>${item.disabled ? L('恢复使用', 'Enable') : L('停用', 'Disable')}</button>
                <button type="button" class="nds-btn is-danger" data-device="delete" ${off}>${L('删除', 'Delete')}</button>`}</div>${view.reports?.id === item.id ? reportList() : ''}</div>`).join('');
        view.content.innerHTML = `<div class="nds">
            ${view.notice ? `<div class="nds-notice ${view.notice.ok ? '' : 'is-error'}" role="status">${esc(view.notice.text)}</div>` : ''}
            <div class="nds-card">${view.error ? `<p class="nds-desc">${esc(view.error)}</p>` : rows || `<p class="nds-desc">${L('还没有设备。', 'No devices yet.')}</p>`}</div>
            ${pairingCard()}
            ${active.some(item => item.kind !== 'glasses') ? '<div class="nds" data-device-library></div><div class="nds" data-device-tv></div><div class="nds" data-device-captions></div><div class="nds" data-device-desk></div><div class="nds" data-device-firmware></div>' : ''}
            ${toneCard()}
            ${voiceCard()}
            <p class="nds-desc">${L('设备丢了就先停用：它会立刻连不上你的账号，找回来再恢复，不用重新配置。不再用的可以删除。', 'Lost a device? Disable it: it loses access to your account at once. Enable it again when it turns up; no setup needed. Delete the ones you no longer use.')}</p>
        </div>`;
        mountLibrary();
    }

    // 书架和音乐、电视频道各自成一块，这一页重画时把它们放回去
    async function mountLibrary() {
        const refresh = view.libraryStale;
        view.libraryStale = false;
        const mount = async (selector, global, script, problem) => {
            const slot = view.content.querySelector(selector);
            if (!slot) return;
            try {
                if (!window[global]) await loadNavLazyScript(script, problem);
                if (slot.isConnected) await window[global].render(slot, { refresh });
            } catch (error) { slot.innerHTML = `<p class="nds-desc nds-off">${esc(error.message)}</p>`; }
        };
        await Promise.all([
            mount('[data-device-library]', 'ToolsDeviceLibrary', './tp-static/frontend/js/shared/device-library.js', L('书架加载失败', 'Could not load books and music')),
            mount('[data-device-tv]', 'ToolsDeviceTv', './tp-static/frontend/js/shared/device-tv.js', L('电视频道加载失败', 'Could not load TV channels')),
            mount('[data-device-captions]', 'ToolsDeviceCaptions', './tp-static/frontend/js/shared/device-captions.js', L('字幕设置加载失败', 'Could not load caption settings')),
            mount('[data-device-desk]', 'ToolsDeviceDesk', './tp-static/frontend/js/shared/device-desk.js', L('卡片主界面加载失败', 'Could not load the home screen')),
            mount('[data-device-firmware]', 'ToolsDeviceFirmware', './tp-static/frontend/js/shared/device-firmware.js', L('固件版本加载失败', 'Could not load firmware versions')),
        ]);
    }

    // —— 朗读音色：网页与手机默认 Fish Audio 音色 + 收藏 Fish Audio 公开声音 ——
    const toneBtn = (action, text, extra = '') => `<button type="button" class="nds-btn ${extra}" data-tone="${action}" ${view.busy ? 'disabled' : ''}>${text}</button>`;
    function toneCard() {
        const readAloud = view.readAloud;
        const hasDevice = view.devices.some(item => !item.revoked);
        if (!view.tones && !readAloud?.enabled) return '';
        const voices = view.tones?.voices || [];
        const own = view.tones?.own || [];
        const max = view.tones?.max ?? 4;
        const row = (item, actions, note) => `<div class="nds-row" data-tone-id="${esc(item.id)}"><div><div class="nds-name">🔊 ${esc(item.title || item.name)}</div><p class="nds-meta">${note}</p></div><div class="nds-actions">${actions}</div></div>`;
        const by = item => item.author ? L(`作者：${esc(item.author)}`, `By ${esc(item.author)}`) : L('公开分享的声音', 'Shared publicly');
        const listen = item => item.sample ? toneBtn('play', L('▶ 试听', '▶ Listen')) : '';
        const found = view.tone?.found;
        const full = voices.length + own.length >= max;
        const defaultSelector = readAloud?.enabled && Array.isArray(readAloud.voices) && readAloud.voices.length
            ? `<div class="nds-row" style="margin-bottom:8px"><div><div class="nds-name">🎙️ ${L('全端统一默认朗读音色', 'Unified reading voice (All devices)')}</div><p class="nds-meta">${L('保存在服务器，网页、手机、智能眼镜与 AI Passport 四端自动同步，优先使用 Fish Audio 自然语音。', 'Stored on server and synced across Web, Mobile, glasses & AI Passport using Fish Audio.')}</p></div><div class="nds-actions"><select class="nds-input" data-read-aloud-select aria-label="${L('默认朗读音色', 'Default reading voice')}" style="min-width:170px">${readAloud.voices.map(v => {
                const tag = v.source === 'own' ? L(' [自建]', ' [Mine]') : v.source === 'favorite' ? L(' [收藏]', ' [Saved]') : '';
                const label = `${L(v.name, v.nameEn || v.name)}${tag}`;
                return `<option value="${esc(v.id)}" ${v.id === readAloud.selectedVoiceId ? 'selected' : ''}>${esc(label)}</option>`;
            }).join('')}</select></div></div>`
            : '';
        const extraBody = view.tones
            ? `<p class="nds-desc">${L(`喜欢 Fish Audio 上别人公开的声音，把它的链接粘贴进来，网页、手机、AI Passport 和眼镜的「音色」里就能选。自己做的和收藏的一共最多 ${max} 个，还能加 ${Math.max(0, max - voices.length - own.length)} 个。`, `Like a public voice on Fish Audio? Paste its link and it appears across Web, Mobile, AI Passport and glasses. Up to ${max} own and saved voices in total; ${Math.max(0, max - voices.length - own.length)} left.`)}</p>
            ${own.map(item => row(item, '', L('自己做的声音，在 Fish Audio 上管理', 'Your own voice, managed on Fish Audio'))).join('')}
            ${voices.map(item => row(item, view.tone?.remove === item.id ? `<span class="nds-meta">${L('正在用它的设备会换回默认音色', 'Devices using it go back to the default voice')}</span>${toneBtn('cancel', L('取消', 'Cancel'))}${toneBtn('remove', L('确定删除', 'Remove'), 'is-danger')}` : `${listen(item)}${toneBtn('remove', L('删除', 'Remove'), 'is-danger')}`, by(item))).join('')}
            ${found ? row(found, `${listen(found)}${toneBtn('cancel', L('取消', 'Cancel'))}${toneBtn('add', L('加入列表', 'Add'), 'is-main')}`, `${by(found)} · ${L('还没加入', 'not added yet')}`)
            : full ? '' : `<form class="nds-actions" data-form="tone" style="margin-top:10px"><input class="nds-input" name="link" style="flex:1 1 240px" maxlength="600" autocomplete="off" placeholder="${L('粘贴 Fish Audio 音色页的链接', 'Paste a Fish Audio voice link')}" aria-label="${L('音色链接', 'Voice link')}"><button type="submit" class="nds-btn is-main" ${view.busy ? 'disabled' : ''}>${L('查找', 'Find')}</button></form>`}`
            : (hasDevice ? '' : '');
        return `<div class="nds-card"><h3 class="nds-title">${L('朗读音色（Fish Audio）', 'Reading voices (Fish Audio)')}</h3>${defaultSelector}${extraBody}</div>`;
    }

    function authHeaders(contentType) {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        return {
            ...(contentType ? { 'Content-Type': contentType } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        };
    }

    async function loadTones() {
        try { view.tones = await api('GET', '/voices'); } catch (_) { view.tones = null; }
        try {
            const r = await fetch('/api/ai/speech/read-aloud', { credentials: 'same-origin', cache: 'no-store', headers: authHeaders() });
            view.readAloud = r.ok ? await r.json().catch(() => null) : null;
        } catch (_) { view.readAloud = null; }
    }

    async function saveDefaultReadAloudVoice(voiceId) {
        view.busy = true; view.notice = null; render();
        try {
            const r = await fetch('/api/ai/speech/read-aloud/voice', {
                method: 'PUT',
                credentials: 'same-origin',
                headers: authHeaders('application/json'),
                body: JSON.stringify({ voiceId })
            });
            const data = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
            view.readAloud = data;
            try { localStorage.setItem('dragon_claw_tts_voice_v1', data.selectedVoiceId || voiceId || ''); } catch (_) {}
            window.dispatchEvent(new CustomEvent('tools:read-aloud-voices-changed'));
            view.notice = { ok: true, text: L('已保存默认朗读音色，网页、手机、智能眼镜与 AI Passport 将全部同步使用。', 'Default voice saved and synced across Web, Mobile, glasses & AI Passport.') };
        } catch (error) {
            view.notice = { ok: false, text: error.message };
        }
        view.busy = false; render();
    }

    async function onTone(button) {
        const action = button.dataset.tone;
        const id = button.closest('[data-tone-id]')?.dataset.toneId;
        const found = view.tone?.found;
        if (action === 'cancel') { view.tone = null; return render(); }
        if (action === 'play') return window.ToolsVoiceNames?.play((found?.id === id ? found : view.tones.voices.find(item => item.id === id)).sample, button);
        if (action === 'add') {
            view.tone = null;
            return act(() => api('POST', '/voices', { link: found.id }), L(`已加入「${found.name}」，在设备的「音色」里选它。`, `Added "${found.name}". Choose it under Voice on the device.`));
        }
        if (view.tone?.remove !== id) { view.tone = { remove: id }; return render(); }
        view.tone = null;
        return act(() => api('DELETE', `/voices/${id}`), L('已删除。', 'Removed.'));
    }

    async function findTone(link) {
        view.busy = true; view.notice = null; render();
        try { view.tone = { found: await api('GET', `/voices/find?link=${encodeURIComponent(link)}`) }; } catch (error) { view.notice = { ok: false, text: error.message }; }
        view.busy = false; render();
    }

    // —— 声纹管理 ——
    const btn = (action, text, extra = '') => `<button type="button" class="nds-btn ${extra}" data-voice="${action}" ${view.busy ? 'disabled' : ''}>${text}</button>`;

    /** 有样音就放样音；没有时放最近一段认出是这个人的录音。 */
    function sampleOf(person) {
        const print = person.prints.find(item => item.sample);
        if (print) return { src: `/api/voice-people/${encodeURIComponent(person.id)}/sample/${print.source}` };
        for (const row of view.recordings) {
            const heard = row.speakers.find(item => item.name === person.name);
            if (heard) return { src: `/api/device-recordings/${row.id}`, at: heard.at, end: heard.end };
        }
        return null;
    }

    function personRow(person) {
        const doing = view.voice?.id === person.id ? view.voice.action : '';
        const made = person.prints.map(item => item.source === 'glasses' ? L('眼镜', 'glasses') : 'AI Passport').join(L('、', ', '));
        const actions = doing === 'rename'
            ? `<form class="nds-actions" data-form="voice-name"><input class="nds-input" name="name" maxlength="12" autocomplete="off" value="${person.named === false ? '' : esc(person.name)}" placeholder="${L('名字', 'Name')}" aria-label="${L('名字', 'Name')}"><button type="submit" class="nds-btn is-main" ${view.busy ? 'disabled' : ''}>${L('保存', 'Save')}</button>${btn('cancel', L('取消', 'Cancel'))}</form>`
            : doing === 'remove' ? `<span class="nds-meta">${L('声纹会一起删掉，不能恢复', 'The voiceprint is deleted too and cannot be restored')}</span>${btn('cancel', L('取消', 'Cancel'))}${btn('remove', L('确定删除', 'Delete'), 'is-danger')}`
            : doing === 'ask' ? `<span class="nds-meta">${L('打开后，这个人对眼镜说话就能让 Dragon Claw 操作你的电脑。声纹可能认错。', 'This person will be able to control your computer through the glasses. Voices can be mistaken.')}</span>${btn('cancel', L('取消', 'Cancel'))}${btn('ask', L('确定允许', 'Allow'), 'is-danger')}`
            : `${sampleOf(person) ? btn('play', L('▶ 听声音', '▶ Listen')) : ''}${btn('rename', person.named === false ? L('起名字', 'Name') : L('改名', 'Rename'))}${person.named === false ? '' : btn('ask', person.canAsk ? L('不让提问', 'Stop questions') : L('允许提问', 'Allow questions'))}${btn('remove', L('删除', 'Delete'), 'is-danger')}`;
        return `<div class="nds-row" data-person="${esc(person.id)}"><div><div class="nds-name">${esc(person.name)}</div>
            <p class="nds-meta">${made ? L(`声纹来自：${made}`, `Voiceprint from: ${made}`) : L('还没录声纹', 'No voiceprint yet')} · ${person.named === false ? L('还没起名，起名后所有录音一起改', 'not named yet; naming updates every recording') : person.canAsk ? L('可以提问', 'can ask questions') : L('只认名字，不能提问', 'recognized only, cannot ask')}</p></div>
            <div class="nds-actions">${actions}</div></div>`;
    }

    function voiceCard() {
        if (!view.devices.some(item => !item.revoked) && !view.people.length && !view.recordings.length) return '';
        return `<div class="nds-card"><h3 class="nds-title">${L('声纹管理', 'Voices')}</h3>
            <p class="nds-desc">${L('录音里认得出名单上的人。不认识但说得够多的人会自动记成“陌生人”，下次还能对上。声音特征和一小段样音只存在这台电脑上，不想留的可以删除。', 'People on this list are recognized in recordings. Unknown people who speak long enough are remembered as numbered strangers. Voice features and a short sample stay on this computer; delete any you do not want.')}${view.engine ? '' : ` <span class="nds-off">${L('这台电脑还没装声纹组件，暂时认不出人。', 'The voiceprint engine is not installed, so nobody can be recognized yet.')}</span>`}</p>
            ${view.voiceError ? `<p class="nds-desc nds-off">${esc(view.voiceError)}</p>` : [...view.people].sort((a, b) => (a.named === false) - (b.named === false)).map(personRow).join('') || `<p class="nds-desc">${L('名单还是空的。可以在眼镜的手机页面里录，也可以给下面录音里的人起名字。', 'The list is empty. Record a voice from the glasses app, or name someone in a recording below.')}</p>`}
            </div>${heardCard()}`;
    }

    // —— 录音里的人：只把值得起名的放在外面，已经认出的、说得太短的收起来 ——
    const NAMEABLE_SECONDS = 3;
    const nameable = item => item.unknown && item.seconds >= NAMEABLE_SECONDS;
    function heardRow(row) {
        const off = view.busy ? 'disabled' : '';
        const people = row.speakers.map((item, i) => {
            const name = esc(item.name);
            const lines = L(`${item.count} 段`, `${item.count} lines`);
            return `<span class="nds-speaker ${item.unknown ? 'is-unknown' : ''}" data-speaker="${i}"><button type="button" data-voice="play" data-icon ${off} aria-label="${L(`试听${name}`, `Listen to ${name}`)}" title="${L('听一段', 'Listen')}">▶</button><button type="button" data-voice="name" ${off} title="${lines}，${item.unknown ? L('点击起名字', 'click to name') : L('点击改名', 'click to rename')}"><b>${name}</b>${item.unknown ? `<em>${L('起名', 'Name')}</em>` : ''}</button></span>`;
        }).join('');
        return `<div class="nds-heard" data-recording="${esc(row.id)}"><div style="min-width:0"><div class="nds-name">${row.origin === 'glasses' ? '👓' : '📟'} ${esc(row.title.replace(/^录音\s*/, ''))}</div>
            ${row.summary ? `<p class="nds-meta" title="${esc(row.summary)}">${esc(row.summary)}</p>` : ''}</div><div class="nds-speakers">${people}</div></div>`;
    }
    function heardCard() {
        if (!view.recordings.length) return '';
        const first = view.recordings.filter(row => row.speakers.some(nameable)).slice(0, 3);
        const rest = view.recordings.filter(row => !first.includes(row));
        return `<div class="nds-card"><h3 class="nds-title">${L('录音里的人', 'People in recordings')}</h3>
            <p class="nds-desc" style="padding-bottom:8px">${first.length ? L('点 ▶ 听声音，点名字起名，文字稿和总结会一起改。', 'Press ▶ to listen, or a name to change it. The transcript and summary are updated too.') : L('没有需要起名的人。', 'Nobody needs a name right now.')}</p>
            ${first.map(heardRow).join('')}
            ${rest.length ? `<details class="nds-more" ${view.moreHeard ? 'open' : ''}><summary>${first.length ? L(`其他 ${rest.length} 段录音`, `${rest.length} more recordings`) : L(`查看 ${rest.length} 段录音`, `Show ${rest.length} recordings`)}</summary>${rest.map(heardRow).join('')}</details>` : ''}</div>`;
    }

    async function loadVoices() {
        try {
            if (!window.ToolsVoiceNames) await loadNavLazyScript('./tp-static/frontend/js/shared/voice-names.js', L('声纹管理加载失败', 'Could not load voices'));
            const get = path => window.ToolsVoiceNames.api('GET', path);
            const [book, heard] = await Promise.all([get('/api/voice-people'), get('/api/device-recordings')]);
            Object.assign(view, { people: book.people, engine: book.available, recordings: heard.recordings, voiceError: '' });
        } catch (error) { view.voiceError = error.message; }
    }

    async function onVoice(button) {
        const action = button.dataset.voice;
        const person = view.people.find(item => item.id === button.closest('[data-person]')?.dataset.person);
        const row = view.recordings.find(item => item.id === button.closest('[data-recording]')?.dataset.recording);
        if (action === 'cancel') { view.voice = null; return render(); }
        if (row) {
            const speaker = row.speakers[Number(button.closest('[data-speaker]').dataset.speaker)];
            if (action === 'play') return window.ToolsVoiceNames.play(`/api/device-recordings/${row.id}`, button, speaker.at, speaker.end);
            const done = await window.ToolsVoiceNames.rename({ recording: row.id, name: speaker.name, count: speaker.count, at: speaker.at, end: speaker.end });
            if (!done) return;
            view.notice = { ok: true, text: L('名字改好了。', 'Renamed. ') + (done.message ? `${done.message}${L('。', '.')}` : '') };
            await loadVoices();
            return render();
        }
        if (!person) return;
        if (action === 'play') {
            const sample = sampleOf(person);
            return sample && window.ToolsVoiceNames.play(sample.src, button, sample.at, sample.end);
        }
        const path = `/api/voice-people/${encodeURIComponent(person.id)}`;
        const confirmed = view.voice?.id === person.id && view.voice.action === action;
        if (action === 'ask' && (person.canAsk || confirmed)) {
            view.voice = null;
            return act(() => window.ToolsVoiceNames.api('POST', path, { canAsk: !person.canAsk }), person.canAsk ? L(`“${person.name}”不能提问了。`, `"${person.name}" can no longer ask.`) : L(`“${person.name}”可以提问了。`, `"${person.name}" can now ask.`));
        }
        if (action === 'remove' && confirmed) {
            view.voice = null;
            return act(() => window.ToolsVoiceNames.api('DELETE', path), L('已删除。', 'Deleted.'));
        }
        view.voice = { id: person.id, action };
        render();
        if (action === 'rename') view.content.querySelector('[data-form="voice-name"] input')?.select();
    }

    async function load() {
        await Promise.all([loadDevices(), loadVoices(), loadTones()]);
    }

    async function loadDevices() {
        try { view.devices = (await api('GET')).devices || []; view.error = ''; } catch (error) { view.error = error.message; }
    }

    async function act(work, done) {
        view.busy = true; render();
        try { await work(); view.notice = { ok: true, text: done }; } catch (error) { view.notice = { ok: false, text: error.message }; }
        await load();
        view.busy = false; render();
    }

    async function onClick(event) {
        const voice = event.target.closest?.('[data-voice]');
        if (voice) return view.busy ? undefined : onVoice(voice);
        const tone = event.target.closest?.('[data-tone]');
        if (tone) return view.busy ? undefined : onTone(tone);
        const action = event.target.closest?.('[data-device]')?.dataset.device;
        if (!action || view.busy) return;
        if (action === 'copy') return copyCode(event.target);
        if (action === 'cancel-pair') {
            stopPairing();
            render();
            await api('DELETE', '/pairing').catch(() => {});
            return;
        }
        const item = view.devices.find(device => device.id === event.target.closest('[data-id]')?.dataset.id);
        if (!item) return;
        if (action === 'keep') { view.deleting = ''; return render(); }
        if (action === 'reports') {
            if (view.reports?.id === item.id) { view.reports = null; return render(); }
            try { view.reports = { id: item.id, items: (await api('GET', `/${encodeURIComponent(item.id)}/reports`)).reports }; } catch (error) { view.notice = { ok: false, text: error.message }; }
            return render();
        }
        if (action === 'record' || action === 'record-stop') {
            event.target.disabled = true;
            try { await window.ToolsDeviceRecorder[action === 'record' ? 'start' : 'stop'](item.id); } catch (error) { view.notice = { ok: false, text: error.message }; render(); }
            return;
        }
        if (action === 'test') return act(() => api('POST', `/${encodeURIComponent(item.id)}/test-alert`), L(`已发给「${item.name}」，开着并联网的话一分钟内会响。`, `Sent to "${item.name}". It will chime within a minute if it is on and online.`));
        if (action === 'delete') {
            if (view.deleting !== item.id) { view.deleting = item.id; return render(); }
            view.deleting = '';
            return act(() => api('DELETE', `/${encodeURIComponent(item.id)}`), L('已删除。', 'Deleted.'));
        }
        await act(() => api('POST', `/${encodeURIComponent(item.id)}/disabled`, { disabled: !item.disabled }), item.disabled ? L('已恢复。', 'Enabled.') : L('已停用，设备现在连不上你的账号了。', 'Disabled. The device can no longer reach your account.'));
    }

    function onSubmit(event) {
        if (event.target.dataset?.form === 'voice-name') {
            event.preventDefault();
            const { id } = view.voice || {};
            const name = event.target.elements.name.value.trim();
            if (view.busy || !id || !name) return;
            view.voice = null;
            return act(() => window.ToolsVoiceNames.api('POST', `/api/voice-people/${encodeURIComponent(id)}`, { name }), L('名字改好了，之后的录音用新名字。', 'Renamed. New recordings use the new name.'));
        }
        if (event.target.dataset?.form === 'tone') {
            event.preventDefault();
            const link = event.target.elements.link.value.trim();
            return !view.busy && link ? findTone(link) : undefined;
        }
        if (event.target.dataset?.form !== 'pair') return;
        event.preventDefault();
        if (!view.busy) startPairing(event.target.elements.name.value.trim(), event.submitter?.value === 'glasses' ? 'glasses' : 'passport');
    }

    function onChange(event) {
        if (event.target?.matches?.('[data-read-aloud-select]') && !view.busy) {
            saveDefaultReadAloudVoice(event.target.value);
        }
    }

    async function renderInto(content) {
        ensureStyle();
        if (view.content !== content) { view.content = content; content.addEventListener('click', onClick); content.addEventListener('submit', onSubmit); content.addEventListener('change', onChange); content.addEventListener('toggle', event => { if (event.target.matches?.('.nds-more')) view.moreHeard = event.target.open; }, true); }
        view.notice = null;
        view.deleting = '';
        view.reports = null;
        view.voice = null;
        view.tone = null;
        view.libraryStale = true;
        if (view.pairing) watchPairing();
        const seq = ++view.seq;
        try {
            if (!window.ToolsDeviceRecorder && typeof loadNavLazyScript === 'function') await loadNavLazyScript('./tp-static/frontend/js/shared/device-recorder.js', '');
            view.unwatch?.();
            view.unwatch = window.ToolsDeviceRecorder?.onChange(syncRecorders);
        } catch (_) { /* 没有录音按钮，其他照常 */ }
        content.innerHTML = `<div class="nav-settings-empty">${esc(L('正在加载…', 'Loading…'))}</div>`;
        await load();
        if (seq !== view.seq || (typeof window.__isCurrentNavSettingsRender === 'function' && !window.__isCurrentNavSettingsRender('devices', content))) return;
        render();
    }

    window.ToolsDeviceSettings = { render: renderInto };
})();
