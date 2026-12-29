'use strict';
// 硬件设备（智能眼镜、AI Passport）跟踪对话：列出最近的 Dragon Claw 对话和本机第三方 Agent（Codex、Claude Code、Antigravity、WorkBuddy）对话，
// 实时读其中一个的进度，把说的话发进去接着问。协议见 docs/device-voice.md。
// 第三方 Agent 沿用「桌面 Agent」功能的开关和限制：只有超级管理员、只有绑定的账号；读取一律用被动方式，不切换电脑上的窗口。
const crypto = require('crypto');
const { getTenantId } = require('./tenant-context');
const voice = require('./device-voice');

const NAMES = { claw: 'Dragon Claw', codex: 'Codex', claudecode: 'Claude Code', antigravity: 'Antigravity', workbuddy: 'WorkBuddy' };
const MAX_LIST = 50;
const MAX_TEXT = 6000;
const HOLD_MS = 8000;                // 没有变化时最多等这么久才回答，设备收到后马上再问
const LOOK_BUSY_MS = 1000;
const LOOK_IDLE_MS = 2500;
const START_WAIT_MS = 15 * 1000;     // 发出后等这么久还没开始，也先告诉设备已经送到
const QUEUE_WAIT_MS = 30 * 60 * 1000;

const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });
const delay = (ms, signal) => new Promise(resolve => {
    if (signal?.aborted) return resolve();
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
});
const oneLine = (text, max) => voice.plainText(text).replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '').replace(/\s+/g, ' ').trim().slice(0, max);
// 平台自己的对话时间是不带时区的 UTC
const timeOf = value => Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value || '') ? `${value.replace(' ', 'T')}Z` : value) || 0;

/** “claw:<编号>”“codex:<编号>” → { from, key } */
function parseId(id) {
    const match = /^(claw|codex|claudecode|antigravity|workbuddy):([A-Za-z0-9_-]{1,80})$/.exec(String(id || ''));
    if (!match) throw fail('没有这个对话', 404, 'DEVICE_THREAD_UNKNOWN');
    return { from: match[1], key: match[2] };
}

/** 正在进行的一轮：最近一段正文，以及正在做什么。工具名和参数不给设备看。 */
function progressOf(events) {
    let text = '';
    let part = '';
    let steps = 0;
    let doing = '';
    let problem = '';
    for (const event of events) {
        if (event.type === 'delta' && event.delta) {
            part += event.delta;
            text = part;
            doing = '';
        } else if (event.type === 'tool_start') {
            steps++;
            part = '';
            doing = `正在执行第 ${steps} 步`;
        } else if (event.type === 'status' && event.status) doing = String(event.status);
        else if (event.type === 'error') problem = String(event.error || '回答失败');
    }
    return { text, doing, problem };
}

/** 桌面 Agent 的消息：最后一个问题，和它后面最新的一段回复。 */
function latestOf(items, busy) {
    const at = items.findLastIndex(item => item.role === 'user' && String(item.content || '').trim());
    const replies = items.slice(at + 1).filter(item => item.role === 'assistant' && String(item.content || '').trim());
    const last = (!busy && replies.findLast(item => !item.channel || item.channel === 'final')) || replies.at(-1);
    return { question: at < 0 ? '' : items[at].content, text: last?.content || '' };
}

const TEXT_BYTES = 2000;             // AI Passport 内存小，一次只给这么多

/** 按 UTF-8 字节截断，不切断一个字；tail 时留结尾。 */
function clipBytes(text, max, tail = false) {
    const bytes = Buffer.from(String(text || ''));
    if (bytes.length <= max) return bytes.toString();
    let at = tail ? bytes.length - max : max;
    while ((bytes[at] & 0xC0) === 0x80) at += tail ? 1 : -1;
    return (tail ? bytes.subarray(at) : bytes.subarray(0, at)).toString();
}

function whenText(at, now = Date.now()) {
    const minutes = Math.floor((now - at) / 60000);
    if (minutes < 1) return '刚刚';
    if (minutes < 60) return `${minutes} 分钟前`;
    return minutes < 1440 ? `${Math.floor(minutes / 60)} 小时前` : `${Math.floor(minutes / 1440)} 天前`;
}

/** 给 AI Passport 的列表：每行 编号、来源、多久之前、是否正忙、标题。 */
const listLines = ({ threads }, now) => threads.map(item => [item.id, item.from, whenText(item.at, now), item.busy ? 1 : 0, clipBytes(item.title, 90)].join('\t') + '\n').join('');

/** 给 AI Passport 的对话内容；和设备手上的 rev 一样时只回第一行。排着队的也算在忙。 */
function viewText(view, rev = '') {
    if (view.rev === rev) return `V\t${view.rev}\n`;
    const busy = view.busy || Boolean(view.queued);
    const status = view.queued ? '在排队，说完自动发' : [...view.doing].slice(0, 18).join('') || (busy ? '正在回答…' : '');
    const problem = view.problem ? `${clipBytes(view.problem, 300)}\n\n` : '';
    const text = Buffer.byteLength(view.text) <= TEXT_BYTES ? view.text
        : busy ? `…${clipBytes(view.text, TEXT_BYTES, true)}` : `${clipBytes(view.text, TEXT_BYTES)}…\n（后面的请到电脑上看）`;
    return `V\t${view.rev}\nS\t${busy ? 1 : 0}\t${view.canSend ? 1 : 0}\t${status}\nQ\t${clipBytes(view.question, 240)}\nR\n${problem}${text}`;
}

function createThreads({ live = require('./chat-live-runs'), chats = require('./ai-chat-repository'), agents = require('./desktop-agents/service'), holdMs = HOLD_MS, lookMs = 0 } = {}) {
    const waiting = new Map();       // 租户:对话 → 排着队、等上一轮说完再问的那句话
    const keyOf = id => `${getTenantId() || ''}:${id}`;

    /** 最近的对话，新的在前。桌面 Agent 没连上时只列平台自己的。 */
    async function list({ user, limit = 10 }) {
        const count = Math.max(1, Math.min(MAX_LIST, Number(limit) || 10));
        const [own, desktop] = await Promise.all([
            chats.listOwnedSessions({ owner: user.username, pagePath: '/', limit: count + 1, archived: false }),
            user.isSuper ? agents.list(user.username).catch(() => null) : null
        ]);
        const running = new Map(live.runningSessions(user.username).map(run => [run.sessionId, run]));
        const can = new Set((desktop?.providers || []).filter(item => item.canSend).map(item => item.id));
        const rows = own.map(item => {
            const run = running.get(item.id);
            running.delete(item.id);
            return { id: `claw:${item.id}`, title: item.title, at: run?.startedAt || timeOf(item.updatedAt), busy: Boolean(run), canSend: true };
        });
        // 刚开始的新对话还没有存下来的消息
        for (const run of running.values()) rows.push({ id: `claw:${run.sessionId}`, title: run.question, at: run.startedAt, busy: true, canSend: true });
        for (const item of desktop?.items || []) {
            rows.push({ id: `${item.provider}:${item.id}`, title: item.title, at: Math.max(timeOf(item.updatedAt), timeOf(item.lastUserAt)), busy: Boolean(item.busy), canSend: can.has(item.provider) });
        }
        rows.sort((a, b) => b.at - a.at);
        return {
            threads: rows.slice(0, count).map(row => ({ ...row, from: NAMES[row.id.split(':')[0]], title: oneLine(row.title, 60) || '没有标题' })),
            more: rows.length > count && count < MAX_LIST
        };
    }

    async function readOwn(user, id) {
        const run = live.findBySession(id, { owner: user.username, includeDone: true });
        const queued = waiting.get(keyOf(id));
        const base = { canSend: true, queued: queued?.text || '', problem: queued?.problem || '' };
        if (run && !run.done) {
            const { text, doing } = progressOf(run.events);
            return { ...base, busy: true, question: run.question, text, doing };
        }
        const page = await chats.listMessagesPage(id, { owner: user.username, limit: 20 }).catch(error => {
            throw [403, 404].includes(error.statusCode) ? fail('这个对话已经不在了', 404, 'DEVICE_THREAD_UNKNOWN') : error;
        });
        const at = page.items.findLastIndex(item => item.role === 'user');
        const reply = page.items.slice(at + 1).findLast(item => item.role === 'model' && String(item.content || '').trim());
        return { ...base, busy: false, question: page.items[at]?.content || run?.question || '', text: reply?.content || '', doing: '', problem: base.problem || (run && !reply ? progressOf(run.events).problem : '') };
    }

    async function readDesktop(user, provider, id) {
        if (!user.isSuper) throw fail('没有这个对话', 404, 'DEVICE_THREAD_UNKNOWN');
        const data = await agents.messages(user.username, provider, id, { passive: true, limit: 60 }).catch(error => {
            throw fail(error.message || '读不到这个对话', error.status || error.statusCode || 503, 'DEVICE_THREAD_UNAVAILABLE');
        });
        const queue = data.queue || [];
        const failed = queue.find(item => item.status === 'failed');
        const base = {
            canSend: Boolean(data.canSend), busy: Boolean(data.busy),
            queued: queue.find(item => item.status !== 'failed')?.text || '',
            problem: failed ? `没有发出去：${failed.error}` : ''
        };
        if (!Array.isArray(data.items)) return { ...base, question: '', text: '', doing: '', problem: base.problem || '请在电脑上打开这个对话，才能看到内容' };
        const doing = data.interaction ? '正在等你选择，请到电脑上点' : '';
        return { ...base, ...latestOf(data.items, base.busy), doing };
    }

    /** 现在的样子。rev 变了才算有变化。 */
    async function look(user, id) {
        const { from, key } = parseId(id);
        const now = await (from === 'claw' ? readOwn(user, key) : readDesktop(user, from, key));
        const text = voice.plainText(now.text);
        const view = {
            id, busy: now.busy, canSend: now.canSend, question: oneLine(now.question, 300),
            // 还在写时看结尾，写完了从头看
            text: text.length <= MAX_TEXT ? text : now.busy ? text.slice(-MAX_TEXT) : `${text.slice(0, MAX_TEXT)}\n（太长了，后面的请到电脑上看）`,
            doing: oneLine(now.doing, 60), queued: oneLine(now.queued, 100), problem: oneLine(now.problem, 200)
        };
        return { rev: crypto.createHash('sha1').update(JSON.stringify(view)).digest('hex').slice(0, 12), ...view };
    }

    /** 读一个对话；和设备手上的 rev 一样时先等着，有变化马上返回，最多等 holdMs；hold 为 false 时不等。 */
    async function read({ user, id, rev = '', signal, hold = true }) {
        const until = Date.now() + (hold ? holdMs : 0);
        for (;;) {
            const view = await look(user, id);
            if (view.rev !== rev || signal?.aborted || Date.now() >= until) return view;
            await delay(lookMs || (view.busy || view.queued ? LOOK_BUSY_MS : LOOK_IDLE_MS), signal);
        }
    }

    /** 平台自己的对话：在后台跑完，不跟着设备的连接走。chat 是 routes/device.js 的 chatTurn。 */
    async function sendOwn({ user, id, text, speakerName, chat, origin, sound }) {
        if (!await chats.assertSessionOwner(id, user.username) && !live.isRunning(id, user.username)) throw fail('这个对话已经不在了', 404, 'DEVICE_THREAD_UNKNOWN');
        const key = keyOf(id);
        if (waiting.get(key)?.text) throw fail('上一句还在排队，等它发出去再说', 409, 'DEVICE_THREAD_QUEUED');
        waiting.delete(key);
        const start = () => {
            const state = { error: null, ended: false };
            chat({ user, text, sessionId: id, origin, inThread: true, speakerName, sound, signal: new AbortController().signal })
                .catch(error => { state.error = error; })
                .finally(() => { state.ended = true; });
            return state;
        };
        const running = () => live.isRunning(id, user.username);
        if (running()) {
            const entry = { text, problem: '' };
            waiting.set(key, entry);
            void (async () => {
                const until = Date.now() + QUEUE_WAIT_MS;
                while (running() && Date.now() < until) await delay(500);
                if (!running()) await delay(500); // 上一轮正在收尾
                const state = running() ? { error: new Error('等得太久了') } : start();
                while (!state.ended && !state.error && !running()) await delay(100);
                if (state.error) Object.assign(entry, { text: '', problem: `没有发出去：${state.error.message}` });
                else waiting.delete(key);
            })().catch(error => { waiting.delete(key); console.error('[device] queued question failed:', error.message); });
            return 'queued';
        }
        const state = start();
        const until = Date.now() + START_WAIT_MS;
        while (!state.ended && !running() && Date.now() < until) await delay(50);
        if (state.error) throw state.error;
        return 'sent';
    }

    /** 把一句话发进对话，返回 'sent' 或 'queued'（对方还在忙，说完会自动发）。 */
    async function send({ user, id, text, speakerName = '', chat, origin = 'glasses', sound = null }) {
        const { from, key } = parseId(id);
        if (from === 'claw') return sendOwn({ user, id: key, text, speakerName, chat, origin, sound });
        const now = await readDesktop(user, from, key);
        if (!now.canSend) throw fail(`${NAMES[from]} 现在只能看，不能发，请在电脑的「设置 › 桌面 Agent」里检查`, 409, 'DEVICE_THREAD_READONLY');
        const message = { text, requestId: crypto.randomUUID() };
        if (now.busy || now.queued) {
            await agents.enqueue(user.username, from, key, message);
            return 'queued';
        }
        await agents.send(user.username, from, key, message);
        return 'sent';
    }

    return { list, read, send, parseId };
}

let shared;
const threads = () => (shared ||= createThreads());
module.exports = {
    createThreads, progressOf, latestOf, parseId, listLines, viewText,
    list: options => threads().list(options), read: options => threads().read(options), send: options => threads().send(options)
};
