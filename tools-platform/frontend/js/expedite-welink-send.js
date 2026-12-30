// 一键催办 · WeLink 一键发送（桌面版内网）
// 用本机已登录的 welink-cli（平台内置，不用自己安装）直接发提醒，效果与「复制自动化脚本 → PowerShell 粘贴执行」一致：
// 专属单聊、群聊、邮件抄送、日程邀请。按钮只在桌面版 + 内网 + 可用 welink-cli 的账号下出现；CLI 未登录时置灰并提示登录。
// 依赖页面里的 latestFailingData / expediteTemplate / getDistributionCategories / generatePersonalizedText / showToast。
(function () {
    const STATUS_URL = '/api/channels/welink-cli/expedite-status';
    const SEND_URL = '/api/channels/welink-cli/expedite-send';
    const CHANNELS = [
        { key: 'single', toggle: 'toggle-im-single', label: '专属单聊', icon: '<i class="ui-ico" data-i="chat"></i>' },
        { key: 'group', toggle: 'toggle-im-group', label: '群聊', icon: '<i class="ui-ico" data-i="users"></i>' },
        { key: 'email', toggle: 'toggle-email', label: '邮件抄送', icon: '<i class="ui-ico" data-i="mail"></i>' },
        { key: 'meet', toggle: 'toggle-meet', label: '日程邀请', icon: '<i class="ui-ico" data-i="calendar"></i>' }
    ];
    const state = { status: null, running: false, controller: null, built: null };
    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const $ = id => document.getElementById(id);
    const headers = (json = false) => {
        const base = typeof getAuthHeaders === 'function' ? { ...getAuthHeaders() } : {};
        if (json) base['Content-Type'] = 'application/json'; else delete base['Content-Type'];
        return base;
    };
    const toast = (message, type = 'info') => {
        if (typeof showToast === 'function') { showToast(message, type); return; }
        if (window.AppDialog?.alert) { window.AppDialog.alert(message, { tone: type === 'error' ? 'error' : 'info' }); return; }
        if (typeof window.showPlatformNotice === 'function') { window.showPlatformNotice({ title: '提示', message, tone: type === 'error' ? 'error' : 'info' }); return; }
        alert(message);
    };
    async function confirmStopSending() {
        const msg = '正在发送中，关闭会停止发送后面的消息（已发出的不会撤回）。确定停止吗？';
        if (window.AppDialog?.confirm) {
            return window.AppDialog.confirm(msg, { title: '停止发送', tone: 'warning', confirmText: '停止发送', cancelText: '继续发送' });
        }
        if (typeof window.showPlatformConfirm === 'function') {
            return window.showPlatformConfirm({ title: '停止发送', message: msg, tone: 'warning', confirmText: '停止发送', cancelText: '继续发送' });
        }
        return confirm(msg);
    }

    // ── 发出去的报表链接：桌面版用 127.0.0.1 / localhost 打开本页时别人打不开，
    //    换成「对话共享」同款的本机内网地址（/api/lan-share/status 的 url，如 http://10.x.x.x:3030）──
    const isLoopbackHost = host => /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/i.test(String(host || ''));
    let shareOrigin = '';
    let shareOriginPromise = null;
    function loadShareOrigin() {
        if (!isLoopbackHost(window.location.hostname)) return Promise.resolve('');
        if (!shareOriginPromise) {
            shareOriginPromise = fetch('/api/lan-share/status', { headers: headers(), credentials: 'same-origin', cache: 'no-store' })
                .then(res => (res.ok ? res.json() : null))
                .then(st => {
                    const url = st && st.available && typeof st.url === 'string' ? st.url.replace(/\/+$/, '') : '';
                    shareOrigin = /^https?:\/\/[^/\s]+$/i.test(url) ? url : '';
                    return shareOrigin;
                })
                .catch(() => '');
        }
        return shareOriginPromise;
    }
    /** 把本机回环地址的链接换成内网地址（拿不到内网地址时原样返回） */
    function toShareUrl(url) {
        const value = String(url || '');
        if (!value) return value;
        try {
            const parsed = new URL(value, window.location.origin);
            if (shareLinks[parsed.pathname]) return shareLinks[parsed.pathname];
            if (!shareOrigin || !isLoopbackHost(parsed.hostname)) return value;
            return shareOrigin + parsed.pathname + parsed.search + parsed.hash;
        } catch { return value; }
    }
    // ── 限时免登录下载：把报表文件地址换成带签名和有效期的内网链接（后端 report-share-links.js），
    //    拿不到（外网打开、旧后端）或选了「需要登录」时沿用原地址 ──
    const DAYS_KEY = 'expedite_link_days';
    let shareLinks = {};
    let autoLink = ''; // 上一次自动填进输入框的地址；用户手动改过就不再覆盖
    let linkRun = 0;
    async function refreshShareLinks() {
        const run = ++linkRun;
        const filePath = String(window._currentExcelPath || '');
        const select = $('expedite-link-days');
        const input = $('manual-excel-link');
        shareLinks = {};
        if (!select || !input || !filePath.startsWith('/api/db/images/')) { if (select) select.hidden = true; return; }
        const saved = localStorage.getItem(DAYS_KEY);
        if (saved !== null && [...select.options].some(option => option.value === saved)) select.value = saved;
        const days = Number(select.value);
        const plain = window.location.origin + filePath;
        let link = '';
        try {
            const query = new URLSearchParams({ days: String(days || 7), path: filePath });
            const res = await fetch(`/api/db/share-links?${query}`, { headers: headers(), credentials: 'same-origin', cache: 'no-store' });
            if (res.ok) link = (await res.json()).links?.[filePath] || '';
        } catch { /* 沿用需要登录的地址 */ }
        if (run !== linkRun) return;
        select.hidden = !link;
        if (link && days) shareLinks = { [filePath]: link };
        const next = shareLinks[filePath] || plain;
        if ([plain, autoLink, ''].includes(input.value.trim())) input.value = next;
        autoLink = next;
    }
    window.expediteShareUrl = toShareUrl;
    window.refreshExpediteShareLinks = refreshShareLinks;
    window.loadExpediteShareOrigin = loadShareOrigin;

    // ── 按钮状态 ──
    async function refreshStatus(refresh = false) {
        const btn = $('btn-welink-send');
        if (!btn) return;
        try {
            const res = await fetch(`${STATUS_URL}${refresh ? '?refresh=1' : ''}`, { headers: headers(), credentials: 'same-origin' });
            if (!res.ok) { btn.hidden = true; return; } // 无权限（团队账号）或旧后端：不显示
            const st = await res.json();
            state.status = st;
            btn.hidden = !st.visible;
            btn.classList.toggle('is-disabled', !st.ready);
            btn.setAttribute('aria-disabled', String(!st.ready));
            btn.title = st.ready
                ? `用本机已登录的 WeLink${st.uid ? `（${st.uid}）` : ''}直接发送单聊、群聊、邮件和日程，无需复制脚本、无需安装 welink-cli`
                : (st.hint || 'WeLink CLI 未登录：请先在首页左下角账号区「扫码登录」WeLink，登录后刷新本页');
        } catch {
            btn.hidden = true;
        }
    }

    // ── 按分发策略组装发送计划（与 generateAndCopyWLS 的规则一致）──
    function currentLinks() {
        const origin = window.location.origin;
        let imgUrl = ($('manual-img-link')?.value || '').trim();
        if (!imgUrl && $('snapshot-img')?.src) imgUrl = $('snapshot-img').src;
        let excelUrl = ($('manual-excel-link')?.value || '').trim();
        if (!excelUrl && window._currentExcelPath) {
            excelUrl = window._currentExcelPath;
            if (!excelUrl.startsWith('http')) excelUrl = origin + excelUrl;
        }
        return { imgUrl, excelUrl };
    }

    function beijingTime(date) {
        const beijing = new Date(date.getTime() + date.getTimezoneOffset() * 60000 + 8 * 3600000);
        const p = n => String(n).padStart(2, '0');
        return `${beijing.getFullYear()}-${p(beijing.getMonth() + 1)}-${p(beijing.getDate())}T${p(beijing.getHours())}:${p(beijing.getMinutes())}:${p(beijing.getSeconds())}`;
    }

    function buildPlan() {
        if (typeof latestFailingData === 'undefined' || !latestFailingData) return { error: '无快照数据' };
        const policy = window._distPolicy || { assignments: {} };
        const cats = getDistributionCategories();
        const single = [...new Set(cats.flatMap(cat => policy.assignments[cat] || []))];
        const groups = policy.assignments.GLOBAL_GROUP || [];
        const emailUsers = policy.assignments.GLOBAL_EMAIL || [];
        const meetUsers = policy.assignments.GLOBAL_MEET || [];
        if (!single.length && !groups.length && !emailUsers.length && !meetUsers.length) return { error: '您尚未分配任何接收人，请先点击"配置高级分发策略"' };
        const on = key => Boolean($(CHANNELS.find(c => c.key === key).toggle)?.checked);
        const enableMedia = Boolean($('welink-enable-media')?.checked);
        const { imgUrl, excelUrl } = currentLinks();
        const withLinks = text => {
            if (enableMedia) return text;
            let out = text;
            if (imgUrl && !imgUrl.startsWith('data:')) out += `\n\n[Report_Picture_Download]: ${toShareUrl(imgUrl)}`;
            if (excelUrl) out += `\n[Report_Excel_Download]: ${toShareUrl(excelUrl)}`;
            return out;
        };
        const globalText = withLinks($('brief-textarea')?.value || '');
        const month = String(latestFailingData.month).padStart(2, '0');
        const day = String(new Date().getDate()).padStart(2, '0');
        const subject = tpl => (tpl || '📅 【{MM}{DD}】Target Reminder').replace(/\{MM\}/g, month).replace(/\{DD\}/g, day);
        const now = new Date();
        const plan = {};
        if (on('single') && single.length) plan.single = single.map(uid => ({ to: uid, text: withLinks(generatePersonalizedText(uid, cats)) }));
        if (on('group') && groups.length) plan.groups = { ids: groups, text: globalText };
        if (on('email') && emailUsers.length) plan.email = { users: emailUsers, subject: subject(expediteTemplate.emailSubject), body: globalText };
        if (on('meet') && meetUsers.length) {
            plan.meet = {
                users: meetUsers, subject: subject(expediteTemplate.meetSubject), location: '线上会议', body: globalText,
                start: beijingTime(new Date(now.getTime() + 30 * 60000)), end: beijingTime(new Date(now.getTime() + 60 * 60000))
            };
        }
        const counts = { single: plan.single?.length || 0, group: plan.groups?.ids.length || 0, email: plan.email?.users.length || 0, meet: plan.meet?.users.length || 0 };
        const recipients = { single, group: groups, email: emailUsers, meet: meetUsers };
        return { plan, counts, recipients, enableMedia, imgUrl, excelUrl, total: counts.single + counts.group + (plan.email ? 1 : 0) + (plan.meet ? 1 : 0) };
    }

    // ── 弹窗 ──
    function ensureModal() {
        if ($('welink-send-modal')) return;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay welink-send-overlay';
        overlay.id = 'welink-send-modal';
        overlay.style.display = 'none';
        overlay.innerHTML = `
        <div class="modal-content welink-send-dialog" role="dialog" aria-modal="true" aria-labelledby="welink-send-title">
            <div class="ws-head">
                <div class="ws-title-row">
                    <h3 id="welink-send-title"><i class="ui-ico" data-i="send"></i> WeLink 一键发送</h3>
                    <span class="ws-badge" id="welink-send-who"></span>
                </div>
                <button type="button" class="close-btn" data-ws-close aria-label="关闭">&times;</button>
            </div>
            <div class="ws-body">
                <p class="ws-desc">用本机已登录的 WeLink 直接发送，效果与「复制自动化脚本」在 PowerShell 里执行一致；不用复制粘贴脚本，也不用自己安装 welink-cli。</p>
                <div class="ws-section">
                    <div class="ws-label">发送通道与接收人</div>
                    <div class="ws-channels" id="welink-send-channels"></div>
                    <label class="ws-media"><input type="checkbox" id="welink-send-media"> 附带报表图片 / Excel 附件（不勾选时以下载链接附在正文末尾）</label>
                    <label class="ws-media" id="welink-send-days-row" hidden>下载链接 <select id="welink-send-days"></select></label>
                </div>
                <div class="ws-section">
                    <div class="ws-preview-head">
                        <label class="ws-label" for="welink-send-preview">发送内容预览</label>
                        <select id="welink-send-preview-target"></select>
                    </div>
                    <textarea id="welink-send-preview" readonly></textarea>
                </div>
                <div class="ws-progress" id="welink-send-progress" hidden>
                    <div class="ws-progress-bar"><i id="welink-send-bar"></i></div>
                    <ol id="welink-send-steps"></ol>
                </div>
            </div>
            <div class="ws-footer">
                <span class="ws-note" id="welink-send-note">准备就绪</span>
                <div class="ws-actions">
                    <button type="button" class="btn-secondary" data-ws-close id="welink-send-cancel">取消</button>
                    <button type="button" class="btn-primary ws-submit" id="welink-send-submit">确认立即发送</button>
                </div>
            </div>
        </div>`;
        document.body.appendChild(overlay);
        overlay.addEventListener('click', event => {
            if (event.target === overlay || event.target.closest('[data-ws-close]')) close();
        });
        overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
        $('welink-send-channels').addEventListener('change', event => {
            const key = event.target.dataset?.wsChannel;
            const channel = CHANNELS.find(c => c.key === key);
            if (channel && $(channel.toggle)) $(channel.toggle).checked = event.target.checked; // 与页面上的通道开关保持一致
            render();
        });
        $('welink-send-media').addEventListener('change', event => {
            if ($('welink-enable-media')) $('welink-enable-media').checked = event.target.checked;
            render();
        });
        $('welink-send-days').addEventListener('change', async event => {
            $('expedite-link-days').value = event.target.value; // 与页面上的有效期保持一致
            localStorage.setItem(DAYS_KEY, event.target.value);
            await refreshShareLinks();
            render();
        });
        $('welink-send-preview-target').addEventListener('change', renderPreview);
        $('welink-send-submit').addEventListener('click', execute);
    }

    function render() {
        const built = buildPlan();
        state.built = built;
        const channels = $('welink-send-channels');
        if (built.error) {
            channels.innerHTML = `<div class="ws-empty">${esc(built.error)}</div>`;
            $('welink-send-submit').disabled = true;
            $('welink-send-note').textContent = built.error;
            $('welink-send-preview').value = '';
            $('welink-send-preview-target').innerHTML = '';
            return;
        }
        channels.innerHTML = CHANNELS.map(channel => {
            const list = built.recipients[channel.key] || [];
            const checked = Boolean($(channel.toggle)?.checked);
            const names = list.length ? `${list.slice(0, 6).join('、')}${list.length > 6 ? ` 等 ${list.length} 个` : ''}` : '未分配接收人';
            return `<label class="ws-channel${!list.length ? ' is-empty' : ''}${checked && list.length ? ' is-on' : ''}">
                <input type="checkbox" data-ws-channel="${channel.key}" ${checked ? 'checked' : ''} ${list.length ? '' : 'disabled'}>
                <span class="ws-ch-icon">${channel.icon}</span>
                <span class="ws-ch-text"><b>${esc(channel.label)} <em>${list.length}</em></b><small title="${esc(list.join('、'))}">${esc(names)}</small></span>
            </label>`;
        }).join('');
        $('welink-send-media').checked = built.enableMedia;
        const days = $('expedite-link-days');
        $('welink-send-days-row').hidden = !days || days.hidden || built.enableMedia;
        if (days) { $('welink-send-days').innerHTML = days.innerHTML; $('welink-send-days').value = days.value; }
        const options = [['__global', '群聊 / 邮件 / 日程（全量简报）'], ...(built.plan.single || []).map(item => [item.to, `单聊 · ${item.to}`])];
        const select = $('welink-send-preview-target');
        const previous = select.value;
        select.innerHTML = options.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('');
        if (options.some(([value]) => value === previous)) select.value = previous;
        renderPreview();
        $('welink-send-submit').disabled = state.running || !built.total;
        if (!state.running) {
            $('welink-send-note').textContent = built.total
                ? `将发送 ${built.total} 条：${[built.counts.single && `单聊 ${built.counts.single} 人`, built.counts.group && `群聊 ${built.counts.group} 个`, built.plan.email && `邮件 ${built.counts.email} 人`, built.plan.meet && `日程 ${built.counts.meet} 人`].filter(Boolean).join('，')}`
                : '已关闭所有通道，请至少开启一项';
        }
    }

    function renderPreview() {
        const built = state.built;
        if (!built || built.error) return;
        const target = $('welink-send-preview-target').value;
        const item = (built.plan.single || []).find(entry => entry.to === target);
        $('welink-send-preview').value = item ? item.text : (built.plan.groups?.text || built.plan.email?.body || built.plan.meet?.body || $('brief-textarea')?.value || '');
        $('welink-send-preview').scrollTop = 0; // 换接收人后从头看
    }

    async function open() {
        const st = state.status;
        if (!st?.ready) {
            toast(st?.hint || 'WeLink CLI 未登录：请先在首页左下角账号区「扫码登录」WeLink，登录后刷新本页', 'error');
            refreshStatus(true);
            return;
        }
        await Promise.all([loadShareOrigin(), refreshShareLinks()]); // 每次打开重新签发，有效期从现在算起
        ensureModal();
        $('welink-send-who').textContent = st.uid ? `本机 WeLink：${st.uid}` : '本机 WeLink 已登录';
        $('welink-send-progress').hidden = true;
        $('welink-send-steps').innerHTML = '';
        $('welink-send-cancel').textContent = '取消';
        render();
        $('welink-send-modal').style.display = 'flex';
        $('welink-send-submit').focus();
    }

    let closingConfirm = false;
    async function close() {
        if (state.running) {
            if (closingConfirm) return;
            closingConfirm = true;
            const ok = await confirmStopSending().finally(() => { closingConfirm = false; });
            if (!ok || !state.running) {
                if (!ok) return;
            }
            state.controller?.abort();
        }
        const modal = $('welink-send-modal');
        if (modal) modal.style.display = 'none';
    }

    async function toBase64(url, label, maxBytes) {
        const res = await fetch(url, { headers: url.startsWith(window.location.origin) || url.startsWith('/') ? headers() : {}, credentials: 'same-origin' });
        if (!res.ok) throw new Error(`${label}下载失败（HTTP ${res.status}）`);
        const blob = await res.blob();
        if (blob.size > maxBytes) throw new Error(`${label}超过 ${Math.round(maxBytes / 1048576)} MB，请取消勾选附件改用下载链接`);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        const name = (new URL(url, window.location.href).pathname.split('/').pop() || label).slice(0, 80);
        return { name, data: btoa(binary) };
    }

    const CHANNEL_LABEL = { single: '单聊', group: '群聊', email: '邮件', meet: '日程' };
    function addStep(event) {
        const li = document.createElement('li');
        li.className = event.ok ? (event.warning ? 'is-warn' : 'is-ok') : 'is-fail';
        li.innerHTML = `<span>${event.ok ? (event.warning ? '⚠️' : '✅') : '❌'}</span><b>${esc(CHANNEL_LABEL[event.channel] || event.channel)}</b><code title="${esc(event.target)}">${esc(String(event.target).slice(0, 80))}</code>${event.error ? `<em>${esc(event.error)}</em>` : ''}${event.warning ? `<em>${esc(event.warning)}</em>` : ''}${event.info ? `<em class="is-info">${esc(event.info)}</em>` : ''}`;
        $('welink-send-steps').appendChild(li);
        li.scrollIntoView({ block: 'nearest' });
    }

    async function execute() {
        if (state.running) return;
        const built = buildPlan();
        if (built.error) return toast(built.error, 'error');
        if (!built.total) return toast('您已关闭所有分发通道，请至少开启一项', 'error');
        const submit = $('welink-send-submit');
        const note = $('welink-send-note');
        state.running = true;
        submit.disabled = true;
        submit.textContent = '正在发送…';
        $('welink-send-channels').querySelectorAll('input').forEach(input => { input.disabled = true; });
        $('welink-send-media').disabled = true;
        $('welink-send-progress').hidden = false;
        $('welink-send-steps').innerHTML = '';
        $('welink-send-bar').style.width = '0%';
        const controller = new AbortController();
        state.controller = controller;
        let summary = null;
        let done = 0;
        try {
            const body = { ...built.plan };
            if (built.enableMedia) {
                note.textContent = '正在准备报表附件…';
                if (built.imgUrl) body.image = await toBase64(built.imgUrl, '报表图片', 10 * 1048576);
                if (built.excelUrl) body.file = await toBase64(built.excelUrl, '报表 Excel', 20 * 1048576);
            }
            note.textContent = '正在连接本机 WeLink…';
            const res = await fetch(SEND_URL, { method: 'POST', headers: headers(true), credentials: 'same-origin', body: JSON.stringify(body), signal: controller.signal });
            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                if (res.status === 409) refreshStatus(true);
                throw new Error(data.error || `HTTP ${res.status}`);
            }
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let total = built.total;
            const handle = event => {
                if (event.type === 'start') total = event.total || total;
                else if (event.type === 'step') {
                    done += 1;
                    addStep(event);
                    $('welink-send-bar').style.width = `${Math.round((done / Math.max(total, 1)) * 100)}%`;
                    note.textContent = `正在发送 ${done}/${total}…`;
                } else if (event.type === 'done') summary = event;
                else if (event.type === 'error') throw new Error(event.error);
            };
            for (;;) {
                const { value, done: finished } = await reader.read();
                if (value) buffer += decoder.decode(value, { stream: true });
                let index;
                while ((index = buffer.indexOf('\n')) >= 0) {
                    const line = buffer.slice(0, index).trim();
                    buffer = buffer.slice(index + 1);
                    if (line) handle(JSON.parse(line));
                }
                if (finished) break;
            }
            if (buffer.trim()) handle(JSON.parse(buffer.trim()));
            if (!summary) throw new Error('发送中断，请查看已完成的条目');
            $('welink-send-bar').style.width = '100%';
            note.textContent = summary.failed ? `完成：成功 ${summary.sent} 条，失败 ${summary.failed} 条` : `全部 ${summary.sent} 条已发送`;
            toast(note.textContent, summary.failed ? 'error' : 'success');
        } catch (error) {
            const message = error.name === 'AbortError' ? '已停止发送' : `发送失败：${error.message}`;
            note.textContent = message;
            toast(message, 'error');
        } finally {
            state.running = false;
            state.controller = null;
            $('welink-send-cancel').textContent = '关闭';
            if (summary || done) {
                // 已经跑完一轮：不在这里直接重发，避免成功的人收到重复消息；要补发请关闭后重新打开、只保留需要的通道
                submit.textContent = !summary ? '已停止' : summary.failed ? '已完成（有失败）' : '已发送';
                submit.disabled = true;
            } else {
                const keep = note.textContent;
                render();
                note.textContent = keep;
                submit.textContent = '重试发送';
                $('welink-send-media').disabled = false;
            }
        }
    }

    window.openWelinkSendModal = open;
    window.refreshWelinkSendStatus = refreshStatus;
    const init = () => {
        refreshStatus();
        loadShareOrigin();
        refreshShareLinks();
        $('expedite-link-days')?.addEventListener('change', event => {
            localStorage.setItem(DAYS_KEY, event.target.value);
            refreshShareLinks();
        });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
