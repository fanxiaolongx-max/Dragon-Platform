/** 网页发起的后台抓取：右下角显示真实进度和客户端浏览器的预览画面，点预览才弹出客户端。 */
(function () {
    'use strict';
    const BASE = '/api/platform-promotions/desktop/uiv-runs/';
    const STORE = 'uivf12_capture_run_v1';
    const IMPORT_DELAY_SECONDS = 5;
    const tr = (zh, en) => window.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    let current = null;

    const store = value => { try { value ? localStorage.setItem(STORE, value) : localStorage.removeItem(STORE); } catch (_) { /* 无存储时只是刷新后不再续看 */ } };

    async function request(id, action = '', method = 'GET') {
        const response = await fetch(BASE + id + (action && '/' + action), { method, headers: window.getAuthHeaders?.() || {}, credentials: 'same-origin', cache: 'no-store' });
        if (response.status === 404) throw Object.assign(new Error('gone'), { gone: true });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response;
    }

    function createCard() {
        const card = document.createElement('section');
        card.className = 'uiv-monitor';
        card.setAttribute('role', 'region');
        card.innerHTML = `<header><strong></strong><button type="button" data-act="fold"></button><button type="button" data-act="hide">×</button></header>
            <button type="button" class="uiv-monitor-preview" data-act="reveal"><img alt="" hidden><span class="uiv-monitor-empty"></span><span class="uiv-monitor-hint"></span></button>
            <div class="uiv-monitor-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><span></span></div>
            <p class="uiv-monitor-status" role="status"></p><p class="uiv-monitor-detail"></p>
            <footer><button type="button" data-act="stop"></button><button type="button" data-act="import" class="primary"></button></footer>`;
        document.body.append(card);
        card.addEventListener('click', event => { const act = event.target.closest('[data-act]')?.dataset.act; if (act) actions[act](); });
        return card;
    }

    const actions = {
        fold() { current.folded = !current.folded; paint(); },
        hide() { const job = current; if (finished(job)) request(job.id, 'close', 'POST').catch(() => {}); if (finished(job) || job.gone) store(null); remove(); },
        async reveal() {
            current.countdown = null; paint();
            try { await request(current.id, 'reveal', 'POST'); }
            catch (_) { window.showToast?.(tr('客户端浏览器页面已关闭', 'The capture page in the desktop app is closed'), 'warning'); }
        },
        async stop() { const job = current; job.stopping = true; paint(); try { await request(job.id, 'stop', 'POST'); } catch (_) { job.stopping = false; if (current === job) paint(); } },
        import() { openImport(); }
    };

    const finished = job => Boolean(job?.run?.finishedAt);

    function remove() {
        if (!current) return;
        current.card.remove();
        if (current.frameUrl) URL.revokeObjectURL(current.frameUrl);
        current = null;
    }

    function openImport() {
        const path = current?.run?.importPath;
        if (!path) return;
        store(null);
        try { if (window.top !== window && window.top.HomeToolFrame?.open(path)) return; } catch (_) { /* 跨源外壳 */ }
        location.assign(window.ToolsNavigation?.toolUrl?.(path) || path);
    }

    function paint() {
        const job = current, run = job?.run;
        if (!job) return;
        const { card } = job, $ = selector => card.querySelector(selector);
        const state = job.gone ? 'closed' : run?.state || 'running';
        const done = run?.done || 0, total = run?.total || 0;
        card.dataset.state = state;
        card.classList.toggle('is-folded', Boolean(job.folded));
        card.setAttribute('aria-label', tr('后台抓取进度', 'Background capture progress'));
        $('header strong').textContent = tr('后台抓取', 'Background capture') + (total ? ` · ${done} / ${total}` : '');
        $('[data-act="fold"]').textContent = job.folded ? '▴' : '▾';
        $('[data-act="fold"]').setAttribute('aria-label', job.folded ? tr('展开', 'Expand') : tr('收起', 'Collapse'));
        $('[data-act="hide"]').setAttribute('aria-label', tr('关闭小窗（不影响抓取）', 'Close this panel (capture continues)'));
        $('.uiv-monitor-empty').textContent = tr('正在准备预览…', 'Preparing preview…');
        $('.uiv-monitor-hint').textContent = tr('点击打开客户端浏览器', 'Click to open the desktop browser');
        $('.uiv-monitor-preview').disabled = job.gone || run?.open === false;
        const percent = total ? Math.round(done / total * 100) : 0;
        $('.uiv-monitor-track span').style.transform = `scaleX(${percent / 100})`;
        $('.uiv-monitor-track').setAttribute('aria-valuenow', percent);
        const importing = state === 'completed' && run?.importPath;
        $('.uiv-monitor-status').textContent = {
            running: job.stopping ? tr('正在停止…', 'Stopping…') : run?.task ? tr(`正在抓取：${run.task}`, `Capturing: ${run.task}`) : tr('正在打开站点…', 'Opening the site…'),
            login: tr('站点需要登录：点击上方预览登录，登录后自动继续', 'Sign-in required: click the preview, sign in, and capture resumes automatically'),
            stopped: tr('已停止抓取', 'Capture stopped'),
            failed: tr('抓取中断，点击预览查看原因后重新运行', 'Capture interrupted. Click the preview to check, then run again'),
            closed: tr('抓取页面已关闭', 'The capture page was closed'),
            completed: importing ? (job.countdown != null ? tr(`抓取完成，${job.countdown} 秒后在本页导入数据`, `Done. Importing here in ${job.countdown} s`) : tr('抓取完成，可以导入数据', 'Done. Ready to import'))
                : job.settled ? tr('抓取完成，但没有可导入的数据，点击预览查看详情', 'Done, but there is nothing to import. Click the preview for details') : tr('抓取完成，正在整理数据…', 'Done. Preparing the data…')
        }[state];
        $('.uiv-monitor-detail').textContent = run?.site ? tr(`站点 ${run.siteIndex} / ${run.siteTotal} · ${run.site}`, `Site ${run.siteIndex} / ${run.siteTotal} · ${run.site}`) : '';
        const stop = $('[data-act="stop"]'), importButton = $('[data-act="import"]');
        stop.textContent = tr('停止抓取', 'Stop capture');
        stop.hidden = job.gone || !run || finished(job);
        stop.disabled = Boolean(job.stopping);
        importButton.textContent = tr('立即导入', 'Import now');
        importButton.hidden = !importing;
        $('footer').hidden = stop.hidden && importButton.hidden;
    }

    async function refreshFrame(job) {
        if (job.folded || document.hidden || job.gone || job.run?.open === false) return;
        const response = await request(job.id, 'frame').catch(() => null);
        if (!response || response.status !== 200 || current !== job) return;
        const url = URL.createObjectURL(await response.blob()), image = job.card.querySelector('img');
        if (current !== job) return URL.revokeObjectURL(url);
        image.src = url; image.hidden = false;
        job.card.querySelector('.uiv-monitor-empty').hidden = true;
        if (job.frameUrl) URL.revokeObjectURL(job.frameUrl);
        job.frameUrl = url;
    }

    async function countdown(job) {
        for (job.countdown = IMPORT_DELAY_SECONDS; job.countdown > 0; job.countdown--) {
            paint(); await wait(1000);
            if (current !== job || job.countdown == null) return; // 关掉小窗或去看客户端页面：不自动跳转
        }
        openImport();
    }

    async function follow(job, resumed) {
        let failures = 0;
        while (current === job) {
            try {
                job.run = await (await request(job.id)).json();
                failures = 0;
            } catch (error) {
                if (error.gone || ++failures > 5) { job.gone = true; store(null); if (resumed && !job.run) return remove(); paint(); return; }
            }
            if (current !== job) return;
            // 完成页约 2 秒后才交出导入地址；一直没有说明这次没抓到可导入的数据
            job.settled = finished(job) && Date.now() - job.run.finishedAt > 12000;
            paint();
            await refreshFrame(job);
            if (current !== job) return;
            if (finished(job) && (job.run.state !== 'completed' || job.run.importPath || job.settled)) {
                store(null);
                if (job.run.importPath && !resumed) return countdown(job);
                return paint();
            }
            resumed = false;
            await wait(1000);
        }
    }

    function start(id, { resumed = false } = {}) {
        if (!/^[a-f0-9]{32}$/.test(id)) return;
        remove();
        current = { id, card: createCard(), run: null };
        if (resumed) current.card.hidden = true;
        store(id);
        paint();
        const job = current;
        follow(job, resumed);
        if (resumed) request(id).then(() => { job.card.hidden = false; }).catch(() => {});
    }

    window.addEventListener('tools:languagechange', paint);
    // 刷新或离开后回来：接着看同一次抓取
    document.addEventListener('DOMContentLoaded', () => { let id = null; try { id = localStorage.getItem(STORE); } catch (_) { /* noop */ } if (id) start(id, { resumed: true }); });
    window.UIVCaptureMonitor = { start };
})();
