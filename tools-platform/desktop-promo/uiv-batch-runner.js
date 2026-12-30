// Execute the workbench's generated batch commands in the existing Dragon browser.
// No Node evaluation of script content; all JavaScript runs in the sandboxed page.
'use strict';

const { randomBytes } = require('crypto');
const { forwardRunDownloads } = require('./uiv-download-import');

const SUPPORTED = new Set(['echo', 'store', 'open', 'pause', 'executeScript', 'gotoIf_v2', 'gotoLabel', 'label', 'while_v2', 'endWhile']);

function prepareMacro(macro) {
    if (!macro || !Array.isArray(macro.Commands) || !macro.Commands.length) throw new Error('批脚本为空 / Empty batch');
    const labels = new Map(), loops = new Map(), stack = [];
    macro.Commands.forEach((command, index) => {
        if (!SUPPORTED.has(command.Command)) throw new Error(`桌面批处理不支持第 ${index + 1} 条命令，请导出后使用 UI.Vision / Unsupported command; export to UI.Vision`);
        if (command.Command === 'open' && !/^https?:\/\//i.test(command.Target)) throw new Error('只允许 HTTP(S) 站点 / HTTP(S) sites only');
        if (command.Command === 'label') {
            if (labels.has(command.Target)) throw new Error('重复标签 / Duplicate label');
            labels.set(command.Target, index);
        }
        if (command.Command === 'while_v2') stack.push(index);
        if (command.Command === 'endWhile') {
            const start = stack.pop();
            if (start === undefined) throw new Error('循环不匹配 / Unmatched loop');
            loops.set(start, index); loops.set(index, start);
        }
    });
    if (stack.length) throw new Error('循环不匹配 / Unmatched loop');
    for (const command of macro.Commands) {
        const label = command.Command === 'gotoLabel' ? command.Target : command.Command === 'gotoIf_v2' ? command.Value : null;
        if (label !== null && !labels.has(label)) throw new Error('跳转标签不存在 / Missing label');
    }
    return { labels, loops };
}

// Generated commands use both bare ${variable} and quoted '${variable}'. Replace
// only known macro variables; leave JavaScript's own template literals intact.
function substitute(source, variables, javascript = false) {
    return String(source || '').replace(/(['"])\$\{([^{}]+)\}\1|\$\{([^{}]+)\}/g, (match, quote, quoted, bare) => {
        const name = quoted || bare;
        if (!Object.hasOwn(variables, name)) return match;
        const value = variables[name] ?? '';
        return javascript ? JSON.stringify(value) : String(value);
    });
}

async function runMacro(macro, page, { wait = ms => new Promise(resolve => setTimeout(resolve, ms)), onCommand = () => {}, beforeCommand = null } = {}) {
    const { labels, loops } = prepareMacro(macro);
    const variables = Object.create(null);
    const wc = page.webContents;
    async function execute(source) {
        if (wc.isDestroyed()) throw new Error('运行标签已关闭 / Run tab closed');
        return new Promise((resolve, reject) => {
            const finish = (error, result) => {
                clearTimeout(timer); wc.removeListener('destroyed', closed);
                error ? reject(error) : resolve(result);
            };
            const closed = () => finish(new Error('运行标签已关闭 / Run tab closed'));
            const timer = setTimeout(() => finish(new Error('命令执行超时 / Command timed out')), Math.max(1, Number(variables['!TIMEOUT_WAIT']) || 900) * 1000);
            wc.once('destroyed', closed);
            wc.executeJavaScript(`(async function(){\n${source}\n}).call(window)`, true).then(result => finish(null, result), finish);
        });
    }
    for (let index = 0; index < macro.Commands.length; index++) {
        if (wc.isDestroyed()) return;
        const command = macro.Commands[index];
        onCommand(command, index);
        if (beforeCommand) await beforeCommand(command);
        const target = substitute(command.Target, variables, command.Command === 'executeScript' || command.Command === 'gotoIf_v2' || command.Command === 'while_v2');
        switch (command.Command) {
        case 'store': variables[command.Value] = target; break;
        case 'open': {
            // Enterprise SPAs can keep network requests alive indefinitely. Wait
            // for DOM readiness, with the macro's bounded page-load timeout.
            await new Promise((resolve, reject) => {
                const finish = error => {
                    clearTimeout(timer); wc.removeListener('dom-ready', ready); wc.removeListener('destroyed', closed);
                    error ? reject(error) : resolve();
                };
                const ready = () => finish();
                const closed = () => finish(new Error('运行标签已关闭 / Run tab closed'));
                const timer = setTimeout(() => finish(), Math.max(1, Number(variables['!TIMEOUT_PAGELOAD']) || 25) * 1000);
                wc.once('dom-ready', ready); wc.once('destroyed', closed);
                wc.loadURL(target).catch(error => {
                    if (error.code !== 'ERR_ABORTED') finish(variables['!ERRORIGNORE'] === 'true' ? null : error);
                });
            });
            break;
        }
        case 'pause': {
            let remaining = Math.max(0, Math.min(Number(target) || 0, 86400000));
            while (remaining > 0 && !wc.isDestroyed()) { const step = Math.min(remaining, 250); await wait(step); remaining -= step; }
            break;
        }
        case 'executeScript': {
            const result = await execute(target);
            if (command.Value) variables[command.Value] = result ?? '';
            break;
        }
        case 'gotoIf_v2': if (await execute(`return Boolean(${target});`)) index = labels.get(command.Value); break;
        case 'gotoLabel': index = labels.get(command.Target); break;
        case 'while_v2': if (!(await execute(`return Boolean(${target});`))) index = loops.get(index); break;
        case 'endWhile': index = loops.get(index) - 1; break;
        // Progress is rendered by the generated executeScript commands. Avoid
        // echoing results here: site responses can contain credentials.
        case 'echo': case 'label': break;
        }
    }
}

// 从生成的批脚本里读出进度：只取任务名、站点和序号，不碰页面返回内容（可能含凭据）
function createProgress(macro) {
    const { labels, loops } = prepareMacro(macro);
    const siteOf = target => { try { return new URL(target).host; } catch { return ''; } };
    const count = test => macro.Commands.filter(test).length;
    const progress = {
        state: 'running', done: 0, total: count(command => /^uivResult_\d+$/.test(command.Value || '')), task: '',
        site: '', siteIndex: 0, siteTotal: count(command => command.Command === 'open')
    };
    const loginLoops = macro.Commands.flatMap((command, index) => command.Command === 'while_v2' && /uivLoginStatus_site_/.test(command.Target) ? [[index, loops.get(index)]] : []);
    const stopped = labels.get('UIVF12_BATCH_STOPPED') ?? Infinity, end = labels.get('UIVF12_BATCH_END') ?? -1;
    progress.onCommand = (command, index) => {
        const inLogin = loginLoops.some(([start, finish]) => index > start && index <= finish);
        if (inLogin) progress.state = 'login';
        else if (index > stopped && index < end) progress.state = 'stopped';
        else if (progress.state === 'login' && command.Command !== 'while_v2') progress.state = 'running';
        if (command.Command === 'open') { progress.site = siteOf(command.Target); progress.siteIndex++; progress.task = ''; }
        const run = /^uivResult_(\d+)$/.exec(command.Value || ''), audited = /^uivDownloadAudit_(\d+)$/.exec(command.Value || '');
        if (run) progress.task = String(command.Description || '').replace(/^[^:]*:\s*/, '').slice(0, 120);
        if (audited) progress.done = Number(audited[1]);
    };
    return progress;
}

const FRAME_CACHE_MS = 900, FRAME_WAIT_MS = 2500, FRAME_STALE_MS = 10000;
const FINISHED_KEEP_MS = 10 * 60 * 1000;
// 浏览器会把后台网页的定时器降到每分钟一次；超过这个时间没来查询才算网页已关闭
const WATCHER_MS = 90 * 1000;
const STOP_SCRIPT = `(() => {
    let bag = {};
    try { bag = JSON.parse(window.name) || {}; } catch (_) {}
    bag.uivf12BatchControl = { ...bag.uivf12BatchControl, stopRequested: true, stoppedAt: Date.now() };
    window.name = JSON.stringify(bag);
})()`;

// 站点常会拦下页面自己发往平台的请求（Failed to fetch），文件其实已由桌面端补传成功。
// 完成页弹出前把平台真正收下的文件名告诉它，弹出后再替它查询导入进度。
const COMPLETION_COMMAND = 'Show UIVF12 completion summary dialog.';
const SETTLE_MS = 20000, STATUS_MS = 2500, STATUS_LIMIT_MS = 30 * 60 * 1000;
const confirmScript = names => `(() => {
    let bag = {};
    try { bag = JSON.parse(window.name) || {}; } catch (_) {}
    bag.uivf12ImportConfirmed = ${JSON.stringify(names)};
    window.name = JSON.stringify(bag);
})()`;
const statusScript = status => `(() => {
    if (!document.getElementById('uivf12-completion-dialog')) return false;
    window.dispatchEvent(new CustomEvent('uivf12-import-status', { detail: ${JSON.stringify(status)} }));
    return true;
})()`;

async function confirmImports(webContents, forwarding) {
    if (!forwarding?.settled || !forwarding.received) return;
    let timer;
    await Promise.race([forwarding.settled(), new Promise(resolve => { timer = setTimeout(resolve, SETTLE_MS); })]);
    clearTimeout(timer);
    if (!webContents.isDestroyed() && forwarding.received.size) await webContents.executeJavaScript(confirmScript([...forwarding.received])).catch(() => {});
}
async function relayImportStatus(webContents, { autoImport, baseUrl, get = url => fetch(url, { cache: 'no-store' }), wait = ms => new Promise(resolve => { setTimeout(resolve, ms).unref?.(); }) }) {
    if (!autoImport || !baseUrl) return;
    const url = new URL(`/api/uiv-auto-import/${autoImport.sessionId}/status`, baseUrl);
    url.searchParams.set('token', autoImport.token);
    for (const until = Date.now() + STATUS_LIMIT_MS; Date.now() < until && !webContents.isDestroyed(); await wait(STATUS_MS)) {
        const status = await get(url).then(response => response.ok ? response.json() : null).then(body => body?.status, () => null);
        if (!status || webContents.isDestroyed()) continue;
        const open = await webContents.executeJavaScript(statusScript(status)).catch(() => false);
        if (!open || status === 'completed') return;
    }
}

function createUivBatchRunner({ openPage, onError, getAppBaseUrl = null, forwardDownloads = forwardRunDownloads }) {
    let active = null, latest = null;
    const alive = job => job.page && !job.page.webContents.isDestroyed();
    function closeFinished(job) {
        if (job && job.background && !job.revealed && job.finishedAt && alive(job)) job.page.close?.();
    }
    async function frame(job) {
        if (!alive(job)) return null;
        if (job.frame && Date.now() - job.frameAt < FRAME_CACHE_MS) return job.frame;
        // 页面移交期间截图可能迟迟不返回：同时只留一个请求，过久则放弃重来
        if (!job.capture || Date.now() - job.captureAt > FRAME_STALE_MS) {
            job.captureAt = Date.now();
            const capture = job.capture = job.page.webContents.capturePage(undefined, { stayHidden: true }).then(image => {
                if (!image || image.isEmpty()) return;
                job.frame = (image.getSize().width > 640 ? image.resize({ width: 640, quality: 'good' }) : image).toJPEG(72);
                job.frameAt = Date.now();
            }).catch(() => {}).finally(() => { if (job.capture === capture) job.capture = null; });
        }
        let timer;
        await Promise.race([job.capture, new Promise(resolve => { timer = setTimeout(resolve, FRAME_WAIT_MS); })]);
        clearTimeout(timer);
        return job.frame || null;
    }
    return {
        /** 网页端查询 / 操作自己发起的那次后台抓取；编号对不上返回 null */
        async control(id, action = 'status') {
            const job = latest && latest.id === id ? latest : null;
            if (!job) return null;
            job.seenAt = Date.now();
            if (action === 'frame') return frame(job);
            if (action === 'reveal') { if (!alive(job) || !job.page.reveal?.()) return null; job.revealed = true; }
            if (action === 'stop' && !job.finishedAt && alive(job)) await job.page.webContents.executeJavaScript(STOP_SCRIPT);
            if (action === 'close') closeFinished(job);
            const { onCommand, ...progress } = job.progress;
            return { id: job.id, ...progress, open: alive(job), startedAt: job.startedAt, finishedAt: job.finishedAt || null, importPath: job.importPath || null };
        },
        /** 完成页要打开导入页时：网页还在看着就交给网页，否则返回 false 沿用客户端打开 */
        offerImport(tabId, href) {
            const job = latest;
            if (!job || !job.background || job.page?.id !== tabId || Date.now() - job.seenAt > WATCHER_MS) return false;
            job.importPath = href;
            return true;
        },
        async start(macro, { autoImport = null, background = false } = {}) {
            const progress = createProgress(macro);
            if (active) throw new Error('已有批脚本正在运行，请先停止或关闭运行标签 / A batch is already running');
            const job = { id: randomBytes(16).toString('hex'), background, progress, startedAt: Date.now(), seenAt: Date.now() };
            closeFinished(latest);
            active = latest = job;
            try {
                const page = await openPage({ name: macro.Name || 'UIVF12', url: 'about:blank', background });
                job.page = page;
                const baseUrl = autoImport && getAppBaseUrl ? getAppBaseUrl() : '';
                const stopForwarding = forwardDownloads({
                    webContents: page.webContents, autoImport, baseUrl,
                    onError: () => console.warn('[UIVF12] 下载文件补传自动导入失败')
                });
                page.webContents.once('destroyed', () => { stopForwarding(); if (active === job) active = null; });
                job.done = runMacro(macro, page, {
                    onCommand: progress.onCommand,
                    beforeCommand: command => command.Description === COMPLETION_COMMAND ? confirmImports(page.webContents, stopForwarding) : null
                }).then(() => {
                    if (page.webContents.isDestroyed()) progress.state = 'closed';
                    else if (progress.state !== 'stopped') { progress.state = 'completed'; relayImportStatus(page.webContents, { autoImport, baseUrl }).catch(() => {}); }
                }, () => {
                    progress.state = page.webContents.isDestroyed() ? 'closed' : 'failed';
                    // Do not surface raw page errors: they may contain tokens.
                    // 后台抓取由网页显示失败状态，不在桌面弹窗
                    if (!background && !page.webContents.isDestroyed()) onError(page);
                }).finally(() => {
                    job.finishedAt = Date.now();
                    if (active === job) active = null;
                    if (background) setTimeout(closeFinished, FINISHED_KEEP_MS, job).unref?.();
                    // 最后一个文件可能还在写盘；之后用户在这个标签里手动下载的不再算进本次导入
                    setTimeout(stopForwarding, 60000).unref?.();
                });
                return { mode: 'desktop-native', success: true, runId: job.id };
            } catch (error) { if (active === job) active = null; throw error; }
        }
    };
}

module.exports = { prepareMacro, substitute, runMacro, createUivBatchRunner, relayImportStatus };
