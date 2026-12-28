'use strict';
// Codex 桌面端（ChatGPT.app）辅助功能兜底发送：
// 正常走 codex-daemon JSON-RPC（静默、后台、无切窗）。仅当该会话正被 ChatGPT.app 的私有 app-server 独占
// （daemon 报 already has an active writer）且本机为 macOS、ChatGPT.app 运行中且已授辅助功能权限时，
// 才通过 codex://threads/<id> 精准跳到该会话，确认 WebArea 标题一致、无草稿、输入框唯一，再粘贴读回并回车发送，
// 发送完成后立即把焦点切回用户原本正在使用的应用。
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const claude = require('./claude-desktop');
const { composerText } = require('./composer-text');

const STOP = new Set(['停止', '停止生成', '停止回复', 'Stop', 'Stop generating', 'Stop streaming', 'Stop response']);
const GENERIC_WINDOW_TITLES = new Set(['', 'ChatGPT', 'Codex']);
const MODEL_LABEL = /\b((?:GPT|gpt)[- ][0-9A-Za-z._-]+(?:\s+[A-Za-z0-9._-]+)?)\b/;
const failure = (code, message) => Object.assign(new Error(message), { code });
const normalize = composerText;
const draftHash = value => crypto.createHash('sha256').update(value).digest('hex');
const unsubmittedPastes = new WeakMap();

function exec(file, args, options = {}) {
    return new Promise((resolve, reject) => execFile(file, args, { timeout: 20000, maxBuffer: 16 * 1024 * 1024, ...options }, (error, stdout, stderr) => error ? reject(Object.assign(error, { stderr })) : resolve(stdout)));
}

async function run(command, argument) {
    const bin = await claude.helper();
    const output = await exec(bin, argument ? [command, JSON.stringify(argument)] : [command], {
        env: { ...process.env, DRAGON_AX_APP: 'codex' }
    }).catch(error => {
        throw failure('DESKTOP_UNAVAILABLE', 'Codex 桌面辅助功能操作失败：' + String(error.stderr || error.message).slice(0, 200));
    });
    const result = JSON.parse(output);
    if (!result.ok) {
        throw failure(result.code || 'DESKTOP_REJECTED', String(result.error || 'Codex 桌面操作失败').replaceAll('Claude', 'Codex'));
    }
    return result;
}

const driver = {
    status: () => run('status'),
    prepare: () => run('prepare'),
    snapshot: () => run('snapshot'),
    paste: text => run('paste', { text }),
    clear: args => run('clear', args),
    submit: previous => run('submit', { previous }),
    restore: previous => run('restore', { previous }),
    openThread: id => exec('/usr/bin/open', ['-g', '-b', 'com.openai.codex', `codex://threads/${id}`], { timeout: 5000 })
};

function currentModel(elements) {
    const found = (elements || [])
        .filter(e => ['AXButton', 'AXPopUpButton'].includes(e.role))
        .map(e => String(e.title || e.desc || '').trim())
        .filter(label => MODEL_LABEL.test(label));
    return found.length === 1 ? found[0] : '';
}

function sameModel(shown, wanted) {
    const clean = s => String(s || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    const a = clean(shown), b = clean(wanted);
    return Boolean(a && b) && (a === b || a.startsWith(b));
}

function parse(snapshot) {
    const elements = snapshot?.elements || [];
    const webTitle = String(snapshot?.webTitle || '').trim();
    const windowTitle = String(snapshot?.windowTitle || '').trim();
    const current = webTitle || (GENERIC_WINDOW_TITLES.has(windowTitle) ? '' : windowTitle);
    return {
        frontmost: Boolean(snapshot?.frontmost),
        current,
        composers: elements.filter(e => e.role === 'AXTextArea').map(e => e.value || ''),
        busy: elements.some(e => e.role === 'AXButton' && (STOP.has(String(e.title || '').trim()) || STOP.has(String(e.desc || '').trim()))),
        model: currentModel(elements)
    };
}

function cleanTitle(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
}

function titleMatches(actual, expected) {
    const a = cleanTitle(actual), b = cleanTitle(expected);
    if (!a || !b) return false;
    if (a === b) return true;
    // catalog.safe() 上限 240 字符，超长标题允许前缀匹配
    if (b.length >= 40 && a.startsWith(b)) return true;
    if (a.length >= 40 && b.startsWith(a)) return true;
    return false;
}

async function status({ driver: d = driver, platform = process.platform } = {}) {
    if (platform !== 'darwin') return { available: false, trusted: false, running: false };
    try {
        const state = await d.status();
        return { available: Boolean(state.trusted && state.running), trusted: Boolean(state.trusted), running: Boolean(state.running) };
    } catch {
        return { available: false, trusted: false, running: false };
    }
}

async function send(row, text, options = {}) {
    const d = options.driver || driver;
    const wait = options.wait || (ms => new Promise(r => setTimeout(r, ms)));
    const mode = options.mode || 'send';
    const model = options.model || '';
    const platform = options.platform || process.platform;
    if (platform !== 'darwin') throw failure('DESKTOP_UNSUPPORTED', 'Codex 辅助功能模拟发送仅支持 macOS');
    if (!row?.id || !/^[a-f0-9-]{36}$/i.test(String(row.id))) {
        throw failure('DESKTOP_TARGET_UNCONFIRMED', '无法识别 Codex 会话编号，未发送');
    }
    const state = await d.status();
    if (!state.trusted) throw failure('AX_PERMISSION', 'Codex 辅助功能自动回退需要在 macOS「系统设置 → 隐私与安全性 → 辅助功能」中允许运行平台服务的程序');
    if (!state.running) throw failure('DESKTOP_UNAVAILABLE', 'ChatGPT 桌面端未运行');

    const focus = { previous: '' };
    try {
        if (d.prepare) focus.previous = (await d.prepare()).previous || '';
        // 无论桌面当前停在哪个会话，始终通过精确 UUID 深链打开目标会话，避免同名会话误发
        if (d.openThread) await d.openThread(row.id);
        let view = parse(await d.snapshot());
        const expectedTitle = cleanTitle(row.title);
        const readyForTarget = v => v.composers.length === 1 && (!expectedTitle || titleMatches(v.current, expectedTitle));
        for (let n = 0; n < 36 && !readyForTarget(view); n++) {
            await wait(150);
            view = parse(await d.snapshot());
        }
        if (view.composers.length !== 1) {
            throw failure('DESKTOP_TARGET_UNCONFIRMED', `ChatGPT 桌面窗口中有 ${view.composers.length} 个输入框，无法确认发送位置`);
        }
        if (expectedTitle && !titleMatches(view.current, expectedTitle)) {
            throw failure('DESKTOP_TARGET_UNCONFIRMED', 'ChatGPT 桌面未能切换到目标 Codex 会话，已停止，未输入任何内容');
        }
        if (mode === 'send' && view.busy) {
            throw failure('DESKTOP_BUSY', '原会话正在运行，请等待当前回复结束或使用排队');
        }
        if (mode === 'steer' && !view.busy) {
            throw failure('DESKTOP_IDLE', '这一轮已经结束，请直接发送');
        }
        if (model && !sameModel(view.model, model)) {
            throw failure('DESKTOP_MODEL_UNCONFIRMED', '当前会话被桌面端独占，辅助功能回退暂不支持切换模型；请切回原模型或退出 ChatGPT.app 后重试');
        }
        if (normalize(view.composers[0])) {
            const previous = unsubmittedPastes.get(d);
            const hash = draftHash(view.composers[0]);
            if (!previous || previous.id !== row.id || previous.hash !== hash) {
                throw failure('DESKTOP_DRAFT', 'ChatGPT 桌面输入框已有未发送草稿，请先在桌面处理，不会覆盖');
            }
            unsubmittedPastes.delete(d);
            await d.clear({ title: view.current || row.title, hash });
            view = parse(await d.snapshot());
            if (view.composers.length !== 1 || normalize(view.composers[0]) || (expectedTitle && !titleMatches(view.current, expectedTitle))) {
                throw failure('DESKTOP_TARGET_UNCONFIRMED', 'ChatGPT 输入框清理后状态已变化，请检查桌面后重试');
            }
        }

        const pasted = await d.paste(text);
        focus.previous ||= pasted.previous || '';
        view = parse(await d.snapshot());
        for (let n = 0; n < 12 && (!expectedTitle || titleMatches(view.current, expectedTitle)) && view.composers.length === 1 && normalize(view.composers[0]) !== normalize(text); n++) {
            await wait(100);
            view = parse(await d.snapshot());
        }
        if (expectedTitle && !titleMatches(view.current, expectedTitle)) {
            throw failure('DESKTOP_TARGET_UNCONFIRMED', '输入后 ChatGPT 桌面已切换会话，未发送；请检查桌面输入框');
        }
        if (view.composers.length !== 1 || normalize(view.composers[0]) !== normalize(text)) {
            const partial = view.composers.length === 1 ? normalize(view.composers[0]) : '';
            if (partial && normalize(text).startsWith(partial) && d.clear) {
                await d.clear({ title: view.current || row.title, hash: draftHash(view.composers[0]) }).catch(() => {});
            }
            throw failure('DESKTOP_REJECTED', 'ChatGPT 桌面输入框内容与待发送文字不一致，未发送；请检查桌面输入框');
        }

        unsubmittedPastes.delete(d);
        try {
            await d.submit(focus.previous);
            focus.previous = ''; // submit 自己切回原前台应用
        } catch (error) {
            if (error.code === 'DESKTOP_FOCUS') {
                unsubmittedPastes.set(d, { id: row.id, hash: draftHash(view.composers[0]) });
            }
            throw error;
        }
        return { mode: 'ax' };
    } catch (error) {
        if (focus.previous) await d.restore(focus.previous).catch(() => {});
        throw error;
    }
}

module.exports = { send, status, parse, titleMatches, sameModel, driver };
