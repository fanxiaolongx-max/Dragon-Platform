'use strict';
// Antigravity 辅助功能兜底发送（仅 macOS）。
// 正常走 antigravity-cdp（后台、不切窗）。只有调试连接一开始就不可用（例如客户端不是带调试端口打开的）时才用这里：
// 像人一样切到前台、点侧栏里那个会话、粘贴、回车，再把焦点还给原来的应用。
// 窗口地址里就有会话编号（/c/<id>），全程按编号核对，不靠标题；有草稿、正在运行、找不到会话时都不发。
const { execFile } = require('node:child_process');
const claude = require('./claude-desktop');
const { composerText } = require('./composer-text');
const { antigravityTranscript } = require('./catalog');

const STOP = /^(?:Stop|Stop execution|停止|停止执行)$/;
const failure = (code, message, extra) => Object.assign(new Error(message), { code }, extra);

async function run(command, argument) {
    const bin = await claude.helper();
    const output = await new Promise((resolve, reject) => execFile(bin, argument ? [command, JSON.stringify(argument)] : [command],
        { timeout: 20000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, DRAGON_AX_APP: 'antigravity' } },
        // 命令中断时可能已经按下回车：只有提交这一步算“结果不确定”
        (error, stdout, stderr) => error ? reject(failure(command === 'submit-text' ? 'DELIVERY_UNKNOWN' : 'DESKTOP_UNAVAILABLE', `Antigravity 辅助功能操作失败：${String(stderr || error.message).slice(0, 200)}`)) : resolve(stdout)));
    const result = JSON.parse(output);
    if (!result.ok) throw failure(result.code || 'DESKTOP_REJECTED', String(result.error || '桌面操作失败').replaceAll('Claude', 'Antigravity'));
    return result;
}
const driver = {
    status: () => run('status'), prepare: () => run('prepare'), snapshot: () => run('snapshot'),
    openRoute: route => run('open-route', { route }), paste: text => run('paste', { text }),
    submit: (route, text, previous) => run('submit-text', { route, text, previous }), restore: previous => run('restore', { previous }),
    sent: async (id, text) => ((await antigravityTranscript(id))?.items || []).filter(item => item.role === 'user' && composerText(item.content) === composerText(text)).length
};

function parse(snapshot) {
    const elements = snapshot?.elements || [];
    return {
        path: String(snapshot?.webPath || ''),
        composers: elements.filter(e => e.role === 'AXTextArea').map(e => composerText(e.value)),
        busy: elements.some(e => e.role === 'AXButton' && [e.title, e.desc].some(label => STOP.test(String(label || '').trim())))
    };
}

async function status({ driver: d = driver, platform = process.platform } = {}) {
    if (platform !== 'darwin') return { available: false };
    const state = await d.status().catch(() => ({}));
    return { available: Boolean(state.trusted && state.running), trusted: Boolean(state.trusted), running: Boolean(state.running) };
}

async function send(id, text, { model = '', driver: d = driver, platform = process.platform, wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw failure('DESKTOP_TARGET_UNCONFIRMED', 'Antigravity 会话标识无效');
    if (model) throw failure('DESKTOP_MODEL_UNCONFIRMED', '备用发送方式不能切换模型，未发送；请选“默认”，或重新打开 Antigravity 恢复正常连接');
    const state = await status({ driver: d, platform });
    if (!state.available) throw failure(state.running ? 'AX_PERMISSION' : 'DESKTOP_UNAVAILABLE', state.running ? '备用发送需要在 macOS「系统设置 → 隐私与安全性 → 辅助功能」中允许运行平台服务的程序' : 'Antigravity 桌面未运行');
    const route = '/c/' + id;
    let previous = '';
    try {
        const before = await d.sent(id, text);
        previous = (await d.prepare()).previous || '';
        let view = parse(await d.snapshot());
        const occupied = () => {
            const draft = view.composers.find(Boolean);
            // 上次粘好但没发出去的同一条可以接着发，别的内容不碰
            if (draft && !(view.path === route && view.composers.length === 1 && draft === composerText(text)))
                throw failure('DESKTOP_DRAFT', '桌面输入框有未发送内容，请先在桌面处理', { draft: { text: draft, movable: false, readonly: true, sessionId: view.path.replace(/^\/c\//, ''), title: '' } });
        };
        occupied();
        if (view.path !== route) {
            await d.openRoute(route);
            for (let n = 0; n < 30 && !(view.path === route && view.composers.length === 1); n++) { await wait(150); view = parse(await d.snapshot()); }
        }
        if (view.path !== route || view.composers.length !== 1) throw failure('DESKTOP_TARGET_UNCONFIRMED', 'Antigravity 没有切换到目标会话，未输入任何内容');
        occupied();
        if (view.busy) throw failure('DESKTOP_BUSY', '原会话正在运行，请等待当前回复结束');
        if (!view.composers[0]) {
            await d.paste(text);
            for (let n = 0; n < 12; n++) {
                view = parse(await d.snapshot());
                if (view.path !== route || view.composers[0] === composerText(text)) break;
                await wait(100);
            }
        }
        if (view.path !== route || view.composers.length !== 1 || view.composers[0] !== composerText(text))
            throw failure('DESKTOP_TARGET_UNCONFIRMED', '输入后的内容或会话与预期不一致，未发送；请检查桌面输入框');
        await d.submit(route, text, previous);
        previous = ''; // submit 已把焦点还回去
        for (let n = 0; n < 40; n++) {
            if (await d.sent(id, text) > before) return { accepted: true, mode: 'ax' };
            await wait(250);
        }
        throw failure('DELIVERY_UNKNOWN', '已提交到桌面但未收到确认，请核对原会话后再决定是否重发');
    } catch (error) {
        if (previous) await d.restore(previous).catch(() => {});
        throw error;
    }
}
module.exports = { send, status, parse, driver };
