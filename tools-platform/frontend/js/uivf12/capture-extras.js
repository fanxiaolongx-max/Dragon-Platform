/**
 * uivf12/capture-extras.js
 * 批脚本「附加抓取」：脚本仓库里的内置任务（如「专题分析」分类）在批量执行时，
 * 于目标站点上生成结构化内容（专题全量 JSON 快照），交给下载拦截器上传到自动导入会话。
 * 数据导入页处理会话时，服务端按 kind 把它们分流到各自数据库（见 backend/models/uiv-capture-extras.js）。
 *
 * 新增一种附加内容：在 KINDS 里登记 buildTask(script)，返回在目标站点 async 函数体内执行的代码；
 * 代码需调用 window.__uivf12AutoImportExtra(kind, fileName, payload) 上传，并 return 一行结果文本。
 */
(function () {
    'use strict';

    const TOPIC_PLATFORMS = {
        netcare: { label: 'NetCare', filePrefix: 'NetCare专题全量数据_', runtime: () => window.UIVNetCareAnalysis },
        datafab: { label: 'DataFab', filePrefix: 'DataFab专题全量数据_', runtime: () => window.UIVDataFabAnalysis }
    };

    // 运行时只认浮窗的 DOM 骨架；批量执行时给它一个隐藏的骨架，不打扰页面
    const HIDDEN_ROOT_HTML = '<div class="head-actions"></div><div class="body"><div class="notice"></div><div class="status"></div><div class="actions"></div><div class="results"></div></div>';

    function buildTopicSnapshotTask(script) {
        const platformKey = script && script.captureExtra && script.captureExtra.platform;
        const platform = TOPIC_PLATFORMS[platformKey];
        const api = platform && platform.runtime();
        if (!api || typeof api.getRuntimeSource !== 'function') return '';
        return `
        const installTopicRuntime = ${api.getRuntimeSource()};
        const topicHost = document.createElement('div');
        topicHost.setAttribute('data-uivf12-topic-capture', ${JSON.stringify(platformKey)});
        topicHost.style.cssText = 'display:none!important';
        topicHost.innerHTML = ${JSON.stringify(HIDDEN_ROOT_HTML)};
        document.body.appendChild(topicHost);
        let topicController = null;
        try {
            topicController = installTopicRuntime(topicHost, {});
            if (!topicController || typeof topicController.captureSnapshot !== 'function') {
                return 'topic-skipped:${platform.label} 专题只能在对应站点抓取（当前 ' + location.hostname + '）';
            }
            const topicSnapshot = await topicController.captureSnapshot();
            const stamp = String(topicSnapshot.exportedAt || new Date().toISOString()).slice(0, 19).replace(/[-:T]/g, '');
            const fileName = ${JSON.stringify(platform.filePrefix)} + stamp + '.json';
            const topicText = JSON.stringify(topicSnapshot);
            let imported = false;
            if (typeof window.__uivf12AutoImportExtra === 'function') {
                imported = await window.__uivf12AutoImportExtra('topic-snapshot', fileName, topicText);
            }
            try {
                const link = document.createElement('a');
                link.href = URL.createObjectURL(new Blob([topicText], { type: 'application/json;charset=utf-8' }));
                link.download = fileName;
                document.body.appendChild(link); link.click(); link.remove();
                setTimeout(function () { URL.revokeObjectURL(link.href); }, 10000);
            } catch (downloadError) {}
            return 'topic-captured:' + fileName + (imported ? ' · 已进入自动导入' : ' · 仅本地下载');
        } catch (error) {
            return 'topic-failed:${platform.label} ' + (error && error.message ? error.message : String(error));
        } finally {
            try { if (topicController && typeof topicController.destroy === 'function') topicController.destroy(); } catch (e) {}
            topicHost.remove();
        }`;
    }

    const KINDS = {
        'topic-snapshot': { buildTask: buildTopicSnapshotTask }
    };

    function isCaptureScript(script) {
        return Boolean(script && script.captureExtra && KINDS[script.captureExtra.kind]);
    }

    function buildTaskCode(script) {
        if (!isCaptureScript(script)) return '';
        return KINDS[script.captureExtra.kind].buildTask(script) || '';
    }

    /** 单独运行用的完整代码：和批量执行是同一份任务体，只是没有自动导入会话，抓完直接下载 JSON */
    function buildStandaloneCode(script) {
        const body = buildTaskCode(script);
        if (!body) return null;
        return {
            code: `return (async function() {${body}\n})();`,
            consoleCode: `(async function() {${body}\n})().then(function (result) { console.log('[UIVF12] ' + result); });`
        };
    }

    window.UIVCaptureExtras = { isCaptureScript, buildTaskCode, buildStandaloneCode };
})();
