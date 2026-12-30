// Claude Desktop has no public local interface for sending into a chosen session,
// so sending works like a careful user would through macOS accessibility (opt-in,
// macOS only): find the session row by its exact title, open it, confirm the
// window heading names that session, refuse drafts / busy turns / ambiguous
// composers, paste, read the composer back, then press Return. Delivery is only
// reported after service.send finds the message in the session's own transcript.
// The native helper (claude-ax.swift) is compiled on first use and only performs
// single reads or actions; every decision below is testable with a fake driver.
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const SOURCE = path.join(__dirname, 'claude-ax.swift');
const { composerText } = require('./composer-text');
const STOP = new Set(['停止', 'Stop', 'Stop response', '停止回复']);
const failure = (code, message) => Object.assign(new Error(message), { code });
const exec = (file, args, timeout) => new Promise((resolve, reject) => execFile(file, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => error ? reject(Object.assign(error, { stderr })) : resolve(stdout)));
let building;
async function helper() {
    if (process.platform !== 'darwin')
        throw failure('DESKTOP_UNSUPPORTED', '模拟操作发送仅支持 macOS');
    if (!building)
        building = (async () => {
            const source = await fs.readFile(SOURCE);
            const binary = path.join(os.tmpdir(), `dragon-claude-ax-${crypto.createHash('sha256').update(source).digest('hex').slice(0, 16)}`);
            try {
                await fs.access(binary);
                return binary;
            }
            catch { }
            const work = path.join(os.tmpdir(), `dragon-claude-ax-${process.pid}-${Date.now()}`);
            await fs.writeFile(work + '.swift', source); // Electron 包内源码先落地，swiftc 读不到 asar
            try {
                await exec('/usr/bin/xcrun', ['swiftc', '-O', '-o', work, work + '.swift'], 180000);
            }
            catch {
                throw failure('DESKTOP_UNSUPPORTED', '需要 Xcode 命令行工具才能启用 Claude 模拟操作（xcode-select --install）');
            }
            finally {
                await fs.rm(work + '.swift', { force: true });
            }
            await fs.rename(work, binary);
            return binary;
        })().catch(error => { building = null; throw error; });
    return building;
}
async function run(command, argument) {
    const output = await exec(await helper(), argument ? [command, JSON.stringify(argument)] : [command], 20000).catch(error => { throw failure('DESKTOP_UNAVAILABLE', 'Claude 桌面操作失败：' + String(error.stderr || error.message).slice(0, 200)); });
    const result = JSON.parse(output);
    if (!result.ok)
        throw failure(result.code || 'DESKTOP_REJECTED', result.error || 'Claude 桌面操作失败');
    return result;
}
const driver = { models: () => run('models'), setModel: args => run('set-model', args), status: () => run('status'), prepare: () => run('prepare'), snapshot: () => run('snapshot'), press: title => run('press', { title }), paste: text => run('paste', { text }), clear: args => run('clear', args), submit: previous => run('submit', { previous }), submitDraft: args => run('submit-draft', args), restore: previous => run('restore', { previous }), interaction: title => run('interaction', { title }), choose: args => run('choose', args) };
driver.openSession = id => exec('/usr/bin/open', ['-b', 'com.anthropic.claudefordesktop', `claude://code/continue?session=${encodeURIComponent(id)}`], 5000);
const unsubmittedPastes = new WeakMap();
const draftHash = value => crypto.createHash('sha256').update(value).digest('hex');
const DRAFT_ACTIONS = ['send', 'aside', 'clear'];

function interactionId(row, pending) {
    return crypto.createHash('sha256').update(JSON.stringify([row.id, row.title, pending.prompt, pending.options])).digest('hex');
}
async function interaction(row, { driver: d = driver } = {}) {
    const result = await d.interaction(row.title), p = result.pending;
    if (!p) return { interaction: null, interactionAvailable: Boolean(result.available) };
    // These are session-routing choices only, never a generic remote button API.
    if (typeof p.prompt !== 'string' || p.prompt.length > 20000 || !Array.isArray(p.options) ||
        ![['在此处操作', '新建会话'], ['Work here', 'New session']].some(labels => JSON.stringify(labels) === JSON.stringify(p.options)))
        throw failure('DESKTOP_CHOICE_UNSUPPORTED', 'Claude 选择框暂不支持，请在桌面处理');
    return { interactionAvailable: true, interaction: { id: interactionId(row, p), kind: 'session-suggestion', prompt: p.prompt, options: p.options } };
}
async function choose(row, { interactionId: expected, option } = {}, { driver: d = driver } = {}) {
    if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected) || typeof option !== 'string')
        throw failure('DESKTOP_CHOICE_INVALID', '选择参数无效');
    const { interaction: pending } = await interaction(row, { driver: d });
    if (!pending || pending.id !== expected || !pending.options.includes(option))
        throw failure('DESKTOP_CHOICE_STALE', 'Claude 的问题已变化或已处理，请刷新后重新选择');
    return d.choose({ title: row.title, prompt: pending.prompt, option });
}
// Reads the parts of the window the flow relies on. The session heading is the
// only heading with a description; sidebar rows are titled buttons. Older Claude
// left title empty, newer versions populate title === desc.
function parse(snapshot) {
    const elements = snapshot.elements || [];
    return {
        frontmost: Boolean(snapshot.frontmost),
        current: elements.find(e => e.role === 'AXHeading' && Boolean(e.desc) && (!e.title || e.title === e.desc))?.desc || '',
        rows: elements.filter(e => e.role === 'AXButton' && e.title).map(e => e.title),
        composers: elements.filter(e => e.role === 'AXTextArea').map(e => e.value || ''),
        busy: elements.some(e => e.role === 'AXButton' && STOP.has(e.desc)),
        model: currentModel(elements)
    };
}
// 输入框旁的模型按钮（不打开菜单，只看它当前显示的名字）；找不到唯一一个时返回空，交给原生切换流程确认
const MODEL_EFFORT_SUFFIX = /(?:\s+(?:低|中|中等|高|超高|极高|最大|自动|low|medium|high|max|auto|需要(?:用|使)量额度|包含至\s+[\w\s-]+))+$/i;
const MODEL_LABEL = /^(?:模型[：:]\s*|Model:\s*)?((?:Claude )?(?:Opus|Sonnet|Haiku|Fable) [0-9][\w. -]*|GPT[- ][\w. -]+|gpt[- ][\w. -]+)$/;
function stripModelMeta(s) {
    return String(s || '').trim().replace(MODEL_EFFORT_SUFFIX, '').trim();
}
function currentModel(elements) {
    const found = elements.filter(e => ['AXButton', 'AXPopUpButton'].includes(e.role))
        .map(e => stripModelMeta(e.title || e.desc || '').match(MODEL_LABEL)?.[1])
        .filter(Boolean);
    return found.length === 1 ? found[0] : '';
}
// 与 Swift 读回校验同样严格：Opus 5 不等于 Opus 5.5
function sameModel(shown, wanted) {
    const key = s => stripModelMeta(s).toLowerCase().replace(/^claude /, '').replace(/[^a-z0-9.]/g, '');
    return Boolean(shown && wanted) && key(shown) === key(wanted);
}
// Sub-sessions are listed as "<title> 由 Claude 从 <parent> 发起".
function matchingRows(rows, title) {
    return rows.filter(r => r === title || r.startsWith(title + ' 由 Claude 从 ') || r.startsWith(title + ' Started by Claude from '));
}
function rowFor(rows, title) {
    const matches = matchingRows(rows, title);
    if (matches.length !== 1)
        throw failure('DESKTOP_TARGET_UNCONFIRMED', matches.length ? 'Claude 侧栏有同名会话，无法确认发送目标' : '请在 Claude 桌面左侧栏中显示这个会话（Code 模式、展开所在项目）后重试');
    return matches[0];
}
function checkDeliveryBlock(view, submitted = false) {
    const buttons = new Set(view.rows);
    const settings = buttons.has('打开系统设置') || buttons.has('Open System Settings');
    const retry = buttons.has('重试') || buttons.has('Retry');
    const pending = (buttons.has('立即发送') || buttons.has('Send now') || buttons.has('Send Now'))
        && (buttons.has('移除消息') || buttons.has('Remove message'));
    if (settings && retry) {
        const note = pending ? '桌面有待发消息，请先检查队列，避免重复发送。' : '';
        throw failure('DESKTOP_CLAUDE_PERMISSION', 'Claude 请求系统权限，请在 Mac 的 Claude 窗口点「打开系统设置」，允许 claude 访问项目文件夹后点「重试」。' + note);
    }
    if (pending) {
        throw failure(submitted ? 'DESKTOP_PENDING' : 'DESKTOP_DRAFT', 'Claude 桌面有待发消息，请先在原会话检查「立即发送」队列，避免重复发送。');
    }
}
const normalize = composerText;
async function status(cfg = {}, { driver: d = driver } = {}) {
    if (!cfg.claudeAutomation)
        return { canSend: false, reason: 'Claude 桌面历史可查看；在全局设置开启「模拟操作发送」后可从网页发送' };
    try {
        const state = await d.status();
        if (!state.trusted)
            return { canSend: false, reason: '模拟操作需要辅助功能权限：在“系统设置 → 隐私与安全性 → 辅助功能”中允许运行平台服务的程序' };
        if (!state.running)
            return { canSend: false, reason: 'Claude 桌面未运行，可查看已保存记录' };
        return { canSend: true, reason: '模拟操作发送：发送时切到前台并自动切回' };
    }
    catch (error) {
        return { canSend: false, reason: error.message };
    }
}
// 打开会话或粘贴会把 Claude 切到前台；中途停止时把前台还给原来的应用。
async function send(row, text, options = {}) {
    const d = options.driver || driver, focus = { previous: '' };
    try {
        // Electron can expose an empty web accessibility tree until its window
        // has been activated. Prepare before looking up a title, not after it.
        if (d.prepare)
            focus.previous = (await d.prepare()).previous || '';
        return await attempt(row, text, d, options.wait || (ms => new Promise(r => setTimeout(r, ms))), focus, options.model || '', options.draftAction || '');
    }
    catch (error) {
        if (focus.previous)
            await d.restore(focus.previous).catch(() => { });
        throw error;
    }
}
async function restoreAsideDraft(row, draftRaw, d, wait) {
    try {
        for (let n = 0; n < 20; n++) {
            const state = parse(await d.snapshot());
            if (state.current !== row.title || state.composers.length !== 1) return false;
            if (!normalize(state.composers[0])) break;
            if (n === 19) return false;
            await wait(100);
        }
        await d.paste(draftRaw);
        for (let n = 0; n < 8; n++) {
            const state = parse(await d.snapshot());
            if (state.current !== row.title || state.composers.length !== 1) return false;
            if (normalize(state.composers[0]) === normalize(draftRaw)) return true;
            await wait(100);
        }
        return false;
    } catch {
        return false;
    }
}
async function attempt(row, text, d, wait, focus, model, draftAction = '') {
    let view = parse(await d.snapshot());
    for (let n = 0; n < 20 && !view.current && !view.rows.length && !view.composers.length; n++) {
        await wait(100);
        view = parse(await d.snapshot());
    }
    if (!view.current && !view.rows.length && !view.composers.length)
        throw failure('DESKTOP_UI_NOT_READY', 'Claude 界面尚未提供会话控件，未输入任何内容；请等待界面加载后重试');
    if (view.current !== row.title) {
        if (!matchingRows(view.rows, row.title).length && d.openSession && /^local_[a-f0-9-]{36}$/i.test(row.id)) {
            await d.openSession(row.id);
        } else {
            const opened = await d.press(rowFor(view.rows, row.title));
            focus.previous ||= opened.previous || '';
        }
        for (let n = 0; n < 34 && view.current !== row.title; n++) {
            await wait(150);
            view = parse(await d.snapshot());
        }
        if (view.current !== row.title)
            throw failure('DESKTOP_TARGET_UNCONFIRMED', 'Claude 没有打开目标会话，已停止，未输入任何内容');
    }
    checkDeliveryBlock(view);
    if (view.composers.length !== 1)
        throw failure('DESKTOP_TARGET_UNCONFIRMED', `Claude 窗口中有 ${view.composers.length} 个输入框，无法确定发送位置`);
    if (view.busy)
        throw failure('DESKTOP_BUSY', '原会话正在运行，请等待当前回复结束或使用排队');
    let keepAside = '';
    if (normalize(view.composers[0])) {
        const rawDraft = view.composers[0];
        const previous = unsubmittedPastes.get(d);
        const hash = draftHash(rawDraft);
        const isOwnRetry = Boolean(previous && previous.id === row.id && previous.title === row.title && previous.hash === hash);
        if (!isOwnRetry && !DRAFT_ACTIONS.includes(draftAction)) {
            throw Object.assign(
                failure('DESKTOP_DRAFT', 'Claude 输入框有未发送内容，请先在桌面处理'),
                { draft: { text: rawDraft.trim(), movable: true, readonly: false, sessionId: row.id, title: row.title, provider: 'claudecode' } }
            );
        }
        if (!isOwnRetry && draftAction === 'send') {
            if (typeof d.submitDraft === 'function') {
                await d.submitDraft({ title: row.title, hash, previous: focus.previous });
            } else {
                await d.submit(focus.previous);
            }
            focus.previous = '';
            for (let n = 0; n < 15; n++) {
                const after = parse(await d.snapshot());
                if (after.current !== row.title || !normalize(after.composers[0] || '') || after.busy) break;
                await wait(100);
            }
            return normalize(rawDraft) === normalize(text) ? {} : { queue: true };
        }
        if (isOwnRetry) unsubmittedPastes.delete(d);
        else if (draftAction === 'aside') keepAside = rawDraft;
        await d.clear({ title: row.title, hash });
        view = parse(await d.snapshot());
        if (view.current !== row.title || view.busy || view.composers.length !== 1 || normalize(view.composers[0])) {
            const err = failure('DESKTOP_TARGET_UNCONFIRMED', 'Claude 输入框清理后状态已变化，请检查桌面后重试');
            if (keepAside && normalize(view.composers[0] || '') !== normalize(keepAside)) err.draftLost = keepAside.trim();
            throw err;
        }
    }
    try {
        // 当前显示的已经是所选模型就不再打开模型菜单（避免每次发送都在桌面上重新选一遍）
        if (model && !sameModel(view.model, model)) { await d.setModel({ model, windowTitle: row.title }); view = parse(await d.snapshot()); if (view.current !== row.title || view.busy || view.composers.length !== 1 || normalize(view.composers[0])) throw failure('DESKTOP_TARGET_UNCONFIRMED', '模型选择后会话状态已变化，未发送'); }
        const pasted = await d.paste(text);
        focus.previous ||= pasted.previous || '';
        view = parse(await d.snapshot());
        for (let n = 0; n < 10 && view.current === row.title && view.composers.length === 1 && normalize(view.composers[0]) !== normalize(text); n++) {
            await wait(100);
            view = parse(await d.snapshot());
        }
        if (view.current !== row.title)
            throw failure('DESKTOP_TARGET_UNCONFIRMED', '输入后 Claude 已切换会话，未发送；请检查 Claude 输入框');
        if (view.composers.length !== 1 || normalize(view.composers[0]) !== normalize(text)) {
            const partial = view.composers.length === 1 ? normalize(view.composers[0]) : '';
            if (partial && normalize(text).startsWith(partial) && d.clear)
                await d.clear({ title: row.title, hash: draftHash(view.composers[0]) }).catch(() => { });
            throw failure('DESKTOP_REJECTED', 'Claude 输入框内容与待发送文字不一致，未发送；请检查 Claude 输入框');
        }
        unsubmittedPastes.delete(d);
        try {
            if (keepAside) {
                await d.submit('');
                const restored = await restoreAsideDraft(row, keepAside, d, wait);
                if (focus.previous) {
                    await d.restore(focus.previous).catch(() => { });
                    focus.previous = '';
                }
                return restored ? {} : { draftLost: keepAside.trim() };
            }
            await d.submit(focus.previous);
            focus.previous = ''; // submit 自己切回
            return {};
        }
        catch (error) {
            // Native submit checks focus before pressing Return. Any other error
            // leaves delivery uncertain and cannot authorize draft cleanup.
            if (error.code === 'DESKTOP_FOCUS')
                unsubmittedPastes.set(d, { id: row.id, title: row.title, hash: draftHash(view.composers[0]) });
            throw error;
        }
    } catch (error) {
        if (keepAside) {
            const restored = await restoreAsideDraft(row, keepAside, d, wait);
            if (!restored) error.draftLost = keepAside.trim();
        }
        throw error;
    }
}
async function checkPending(row, d = driver) {
    const snapshot = await d.snapshot().catch(() => null);
    if (!snapshot) return;
    const state = parse(snapshot);
    if (state.current === row.title) checkDeliveryBlock(state, true);
}
const models = async () => (await driver.models()).models;
const readUsagePanel = async () => (await run('usage')).usage;
module.exports = { checkPending, models, status, send, parse, rowFor, driver, helper, interaction, choose, sameModel, readUsagePanel };
