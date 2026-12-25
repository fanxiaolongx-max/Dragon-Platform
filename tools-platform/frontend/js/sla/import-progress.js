/**
 * sla/import-progress.js - 导入进度与主线程让步
 *
 * 大批量导入的耗时都在主线程上：一口气算完会让页面连进度条都画不出来。
 * 这里提供两件事：按时间片把控制权还给浏览器；按真实完成量推进进度条（不按时间估算）。
 */
(function (root) {
    'use strict';
    const now = () => (typeof performance === 'object' && performance.now ? performance.now() : Date.now());

    // setTimeout 在后台标签页会被限到每秒一次，抓取完成时导入页常常就在后台，所以用 MessageChannel。
    let channel = null;
    const waiting = [];
    function pause() {
        if (typeof MessageChannel !== 'function') return new Promise(resolve => setTimeout(resolve, 0));
        if (!channel) {
            channel = new MessageChannel();
            channel.port1.onmessage = () => waiting.shift()?.();
        }
        return new Promise(resolve => { waiting.push(resolve); channel.port2.postMessage(0); });
    }

    /** 逐步执行生成器，每占用主线程满 budget 毫秒就让出一次；onStep 收到生成器 yield 的值 */
    async function drive(steps, onStep, budget = 12) {
        let started = now();
        for (;;) {
            const { value, done } = steps.next();
            if (done) return value;
            if (now() - started < budget) continue;
            onStep?.(value);
            await pause();
            started = now();
        }
    }

    const STAGES = {
        receive: { weight: 15, zh: '接收抓取数据', en: 'Receiving captured data' },
        fetch: { weight: 40, zh: '从服务器读取表格', en: 'Reading tables from the server' },
        archive: { weight: 15, zh: '保存原始表格', en: 'Archiving original tables' },
        parse: { weight: 15, zh: '读取表格', en: 'Reading tables' },
        analyze: { weight: 35, zh: '分析明细与预警', en: 'Analyzing rows and alerts' },
        metrics: { weight: 10, zh: '计算指标', en: 'Calculating metrics' },
        save: { weight: 10, zh: '保存历史快照', en: 'Saving the snapshot' }
    };
    const tr = (zh, en) => (root.ToolsI18n?.getLanguage?.() === 'en-US' ? en : zh);
    let current = null;

    function paint() {
        if (!current) return;
        const { keys, index, fraction, detail, waitingServer, card } = current;
        const total = keys.reduce((sum, key) => sum + STAGES[key].weight, 0);
        const before = keys.slice(0, index).reduce((sum, key) => sum + STAGES[key].weight, 0);
        const stage = STAGES[keys[index]];
        // 只前进不后退：同一阶段内多张表并行上报时也不会来回跳
        current.ratio = Math.max(current.ratio, (before + stage.weight * fraction) / total);
        const percent = Math.min(99, Math.floor(current.ratio * 100));
        const label = tr(stage.zh, stage.en) + (detail ? ` · ${detail}` : '');
        root.ToolsPageStartup?.progress?.('workspace', current.ratio, label);
        if (!card) return;
        card.querySelector('.sla-import-progress-label').textContent = label;
        card.querySelector('.sla-import-progress-percent').textContent = percent + '%';
        card.querySelector('.sla-import-progress-title').textContent = tr(...current.title);
        card.querySelector('.sla-import-progress-hint').textContent = tr('导入完成前请不要关闭页面或切换数据空间', 'Keep this page open and do not switch data spaces until the import finishes');
        const track = card.querySelector('.sla-import-progress-track');
        track.setAttribute('aria-valuenow', String(percent));
        track.setAttribute('aria-label', tr('导入进度', 'Import progress'));
        track.classList.toggle('is-waiting', Boolean(waitingServer));
        track.firstElementChild.style.transform = `scaleX(${current.ratio})`;
        card.querySelector('.sla-import-progress-steps').replaceChildren(...keys.map((key, position) => {
            const item = document.createElement('li');
            item.textContent = tr(STAGES[key].zh, STAGES[key].en);
            item.dataset.state = position < index ? 'done' : position === index ? 'active' : 'waiting';
            return item;
        }));
    }

    /** title 为 [中文, 英文]，不传时按“正在导入数据”显示 */
    function begin(keys, title = ['正在导入数据', 'Importing data']) {
        finish();
        const host = typeof document === 'object' ? document.getElementById('main-wrapper') : null;
        let card = null;
        if (host?.parentNode && host.before) {
            card = document.createElement('section');
            card.className = 'sla-import-progress';
            card.innerHTML = '<div class="sla-import-progress-head"><strong class="sla-import-progress-title"></strong><span class="sla-import-progress-percent"></span></div>'
                + '<div class="sla-import-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><span></span></div>'
                + '<p class="sla-import-progress-label" role="status" aria-live="polite"></p><ol class="sla-import-progress-steps"></ol><p class="sla-import-progress-hint"></p>';
            host.before(card);
            host.classList.add('sla-importing');
        }
        current = { keys, title, index: 0, fraction: 0, ratio: 0, detail: '', waitingServer: false, card };
        paint();
    }

    /** fraction 为该阶段真实完成比例；waitingServer 表示正在等服务端，进度条改为流光而不是假装前进 */
    function stage(key, fraction = 0, detail = '', waitingServer = false) {
        if (!current) return;
        const index = current.keys.indexOf(key);
        if (index < current.index) return;
        Object.assign(current, { index, fraction: Math.max(0, Math.min(1, fraction || 0)), detail, waitingServer });
        paint();
    }

    /** 表格已就绪：先让用户看到结果，剩余的保存继续显示进度 */
    function reveal() { document.getElementById('main-wrapper')?.classList?.remove('sla-importing'); }

    function finish() {
        if (!current) return;
        current.card?.remove();
        reveal();
        current = null;
    }

    root.addEventListener?.('tools:languagechange', paint);
    root.SLAImportProgress = { begin, stage, reveal, finish, drive, pause, active: () => Boolean(current) };
})(window);
