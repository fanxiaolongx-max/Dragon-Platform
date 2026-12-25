/**
 * 「本次会话不再询问」的持久记录：按 账号 + 对话 + 工作目录 保存放行的工具（浏览器打开网页按站点），
 * 服务重启或会话从内存清掉后仍然有效；删除对话时一并删除。
 * 危险类别的「本对话不再询问」不在这里保存，重启后会重新询问。
 */
const { readKV, writeKV, deleteKV } = require('./kv-store');

const CATEGORY = 'agent-approval-memory';
const MAX_KEYS = 200;
const recordKey = (owner, chatSessionId) => `${owner}\n${chatSessionId}`;
let writing = Promise.resolve();

async function read(owner, chatSessionId) {
    const saved = await readKV(CATEGORY, recordKey(owner, chatSessionId), {});
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

/** 把保存过的放行项并入内存会话；每个会话对象在同一目录下只读一次 */
async function restore(session, chatSessionId) {
    const root = String(session.root || '');
    if (!chatSessionId || session.approvalsRestoredFor === `${chatSessionId}\n${root}`) return;
    try {
        const keys = (await read(session.owner, chatSessionId))[root];
        if (Array.isArray(keys)) keys.forEach(key => session.alwaysAllow.add(String(key)));
        session.approvalsRestoredFor = `${chatSessionId}\n${root}`;
    } catch (error) {
        console.warn('[agent] failed to load remembered approvals:', error.message || error); // 读不到就照常询问
    }
}

/** 放行一项并保存；保存失败时本次运行内仍然有效 */
async function remember(session, chatSessionId, key) {
    session.alwaysAllow.add(key);
    if (!chatSessionId) return;
    const root = String(session.root || '');
    const task = writing.then(async () => {
        const saved = await read(session.owner, chatSessionId);
        const keys = [...new Set([...(Array.isArray(saved[root]) ? saved[root] : []), key])].slice(-MAX_KEYS);
        await writeKV(CATEGORY, recordKey(session.owner, chatSessionId), { ...saved, [root]: keys });
    });
    writing = task.catch(() => {});
    await task.catch(error => console.warn('[agent] failed to save remembered approval:', error.message || error));
}

async function forget(owner, chatSessionId) {
    await deleteKV(CATEGORY, recordKey(owner, chatSessionId));
}

module.exports = { restore, remember, forget };
