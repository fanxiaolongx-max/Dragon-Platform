// 屏保的 Agent 活动：只有“几个在忙、累计完成几个”两个数字。运行在后端进程，不读取任何对话内容。
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const BUSY_MS = 40000;   // 本机 Agent 的会话文件多久没有写入算停下

const list = dir => fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
/** 最近有写入的会话文件。只看修改时间；Codex 只看今天和昨天的目录。 */
async function busyFiles(home, now) {
    const dirs = [];
    for (const entry of await list(path.join(home, '.claude/projects'))) if (entry.isDirectory()) dirs.push(path.join(home, '.claude/projects', entry.name));
    for (const back of [0, 86400000]) { const day = new Date(now - back), two = n => String(n).padStart(2, '0'); dirs.push(path.join(home, '.codex/sessions', String(day.getFullYear()), two(day.getMonth() + 1), two(day.getDate()))); }
    const found = [];
    for (const dir of dirs) await Promise.all((await list(dir)).filter(entry => entry.isFile() && entry.name.endsWith('.jsonl')).map(async entry => {
        const file = path.join(dir, entry.name), stat = await fs.promises.stat(file).catch(() => null);
        if (stat && now - stat.mtimeMs < BUSY_MS) found.push(file);
    }));
    return found;
}

/** 两次读取之间消失的任务算完成。间隔太久（屏保刚重新启动）时不补算。 */
function createTracker({ sources, gapMs = 60000 }) {
    let known = new Set(), at = 0, done = 0;
    return async (now = Date.now()) => {
        const keys = new Set((await Promise.all(sources.map(read => Promise.resolve().then(() => read(now)).catch(() => [])))).flat());
        if (now - at < gapMs) for (const key of known) if (!keys.has(key)) done++;
        known = keys; at = now;
        return { active: keys.size, done };
    };
}
const platformRuns = () => [...require('../../backend/models/chat-live-runs')._runs.values()].filter(run => !run.done).map(run => `run:${run.id}`);
// 没有连接三方 Agent 时不看本机会话目录
const localAgents = async now => await require('../../backend/models/desktop-agents/binding').current() ? busyFiles(process.env.TOOLS_DESKTOP_AGENT_HOME || os.homedir(), now) : [];
const readActivity = createTracker({ sources: [platformRuns, localAgents] });
module.exports = { readActivity: () => readActivity(), createTracker, busyFiles };
