// 单轮工具循环的步数预算：按进展而不是固定步数决定什么时候停。
// 一「步」是一次模型往返，一步里可以同时调用多个工具，所以「工具调用次数」通常比步数多。
// 做法参考成熟 Agent（OpenHands 的卡死检测、Claude Code / Codex 的收尾总结）：
// - 基础预算（默认 60 步）用到快完时检查最近的进展：还在产出新结果就自动延长，直到硬上限；
// - 同一工具、相同参数、相同结果反复出现，或工具连续失败：先提醒模型换思路，仍不改就提前停下；
// - 不再延长时提前几步提醒模型收尾，停下后由引擎不带工具让模型总结已完成和剩余的事项。
const crypto = require('crypto');

const DEFAULT_SOFT_STEPS = 60;
const DEFAULT_HARD_STEPS = 200;
const EXTEND_STEPS = 20;
const PROGRESS_WINDOW = 15; // 判断进展时看最近这么多步
const REPEAT_NUDGE = 3; // 相同调用 + 相同结果出现到第 3 次时提醒
const REPEAT_STOP = 5; // 提醒后仍到第 5 次时停下
const FAILURE_NUDGE = 5; // 连续失败到 5 次时提醒
const FAILURE_STOP = 10; // 连续失败到 10 次时停下

const positiveInt = value => {
    const number = Math.floor(Number(value));
    return Number.isFinite(number) && number > 0 ? number : 0;
};

/** 管理员可用环境变量调整：TOOLS_AGENT_MAX_STEPS（基础预算）、TOOLS_AGENT_MAX_STEPS_HARD（硬上限）、TOOLS_AGENT_TURN_TOKEN_BUDGET（单轮输入 token 预算，超过后不再延长；0 = 不限） */
function config(env = process.env) {
    const soft = positiveInt(env.TOOLS_AGENT_MAX_STEPS) || DEFAULT_SOFT_STEPS;
    const hard = Math.max(soft, positiveInt(env.TOOLS_AGENT_MAX_STEPS_HARD) || Math.max(DEFAULT_HARD_STEPS, soft));
    return { soft, hard, tokenBudget: positiveInt(env.TOOLS_AGENT_TURN_TOKEN_BUDGET) };
}

function stableJson(value) {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
    return JSON.stringify(value === undefined ? null : value);
}

const digest = text => crypto.createHash('sha1').update(String(text)).digest('hex').slice(0, 16);

/**
 * @param {object} options
 * @param {number} options.soft 基础预算（步）
 * @param {number} [options.hard] 硬上限（步），默认等于 soft，即不延长
 * @param {number} [options.tokenBudget] 单轮输入 token 超过它就不再延长，0 = 不限
 */
function createStepBudget({ soft, hard, tokenBudget = 0 } = {}) {
    const base = Math.max(1, positiveInt(soft) || DEFAULT_SOFT_STEPS);
    const ceiling = Math.max(base, positiveInt(hard) || base);
    const warnAhead = Math.min(3, Math.floor(base / 4));
    let limit = base;
    let warned = false;
    const callCounts = new Map(); // 工具 + 参数 → 出现次数（判断是不是新的调用）
    const pairCounts = new Map(); // 工具 + 参数 + 结果 → 出现次数（判断是不是原地打转）
    const nudgedPairs = new Set();
    let consecutiveFailures = 0;
    let failureNudged = false;
    const history = []; // 每步 { novel, ok, calls }
    let planDone = 0;
    let planAdvancedAt = 0;

    /**
     * 每步工具执行完后调用。
     * @returns {{ nudge?: string, nudgeKind?: 'repeat'|'errors', stop?: { reason, tool?, count } }}
     */
    function recordStep(step, results, { planCompleted = planDone } = {}) {
        let novel = 0;
        let ok = 0;
        let nudge = '';
        let nudgeKind = '';
        let stop = null;
        const thisStep = new Set(); // 同一步里重复发出的相同调用只算一次（并行时模型偶尔会重复发）
        for (const item of results) {
            const callKey = `${item.name}\u0000${stableJson(item.args || {})}`;
            const seen = callCounts.get(callKey) || 0;
            callCounts.set(callKey, seen + 1);
            const pairKey = `${callKey}\u0000${item.isError ? 'E' : 'O'}${digest(typeof item.content === 'string' ? item.content : stableJson(item.content))}`;
            const fresh = !thisStep.has(pairKey);
            thisStep.add(pairKey);
            const repeats = (pairCounts.get(pairKey) || 0) + (fresh ? 1 : 0);
            pairCounts.set(pairKey, repeats);
            if (item.isError) consecutiveFailures += 1;
            else {
                consecutiveFailures = 0;
                failureNudged = false;
                ok += 1;
                if (!seen) novel += 1;
            }
            if (!fresh) continue;
            if (!stop && repeats >= REPEAT_STOP) stop = { reason: 'repeat', tool: item.name, count: repeats };
            else if (!nudge && repeats >= REPEAT_NUDGE && !nudgedPairs.has(pairKey)) {
                nudgedPairs.add(pairKey);
                nudgeKind = 'repeat';
                nudge = `（执行提示：你已经第 ${repeats} 次用相同参数调用 \`${item.name}\`，得到的结果完全一样，再调用也不会有新信息。请换一种思路（换参数、换工具或换个切入点），或者直接根据已有结果回答；如果确实卡住了，请如实告诉用户卡在哪里。）`;
            }
        }
        if (!stop && consecutiveFailures >= FAILURE_STOP) stop = { reason: 'errors', count: consecutiveFailures };
        else if (!nudge && consecutiveFailures >= FAILURE_NUDGE && !failureNudged) {
            failureNudged = true;
            nudgeKind = 'errors';
            nudge = `（执行提示：最近连续 ${consecutiveFailures} 次工具调用都失败了。先停下来看清报错原因，不要用同样的方法反复重试：换个做法，或者向用户说明遇到的问题和需要的信息。）`;
        }
        if (planCompleted > planDone) planAdvancedAt = step;
        planDone = Math.max(planDone, planCompleted);
        history.push({ step, novel, ok, calls: results.length });
        return { ...(nudge ? { nudge, nudgeKind } : {}), ...(stop ? { stop } : {}) };
    }

    /** 最近一段是否还在推进：有足够多的新调用成功返回，或任务清单有新完成项 */
    function progressing(step) {
        const recent = history.slice(-PROGRESS_WINDOW);
        const calls = recent.reduce((sum, item) => sum + item.calls, 0);
        const novel = recent.reduce((sum, item) => sum + item.novel, 0);
        const ok = recent.reduce((sum, item) => sum + item.ok, 0);
        if (planAdvancedAt && step - planAdvancedAt < PROGRESS_WINDOW && ok > 0) return true;
        return calls > 0 && novel >= Math.max(2, Math.ceil(calls * 0.25)) && ok >= calls * 0.5;
    }

    /**
     * 每步开始前调用：快用完时决定延长还是提醒收尾。
     * @returns {null | { extended: number, limit } | { warn: string }}
     */
    function beforeStep(step, { inputTokens = 0, contextDegraded = false, toolCallCount = 0 } = {}) {
        if (warned || step !== limit - warnAhead + 1 || step <= 1) return null; // 在只剩 warnAhead 步时检查
        const withinTokens = !tokenBudget || inputTokens < tokenBudget;
        if (limit < ceiling && withinTokens && !contextDegraded && progressing(step - 1)) {
            const previous = limit;
            limit = Math.min(ceiling, limit + EXTEND_STEPS);
            return { extended: limit - previous, limit };
        }
        if (!warnAhead) return null;
        warned = true;
        const remaining = limit - step + 1;
        return { warn: `（执行提示：本轮步数预算还剩 ${remaining} 步（已用 ${step - 1} 步、调用工具 ${toolCallCount} 次）。请开始收尾：把手头这一步做完，不要再开始新的探索；做不完的留到下一轮，在回答里说清已完成什么、还剩什么。）` };
    }

    /** 上下文被压缩或裁剪后，模型已看不到较早的结果，重新读取是正常的：重复计数清零 */
    function forgetRepeats() {
        pairCounts.clear();
        nudgedPairs.clear();
    }

    return {
        recordStep,
        beforeStep,
        forgetRepeats,
        get limit() { return limit; },
        get base() { return base; },
        get ceiling() { return ceiling; }
    };
}

/**
 * 停下时附在回答末尾的说明：同时写出步数和工具调用次数，说明停下原因和回复「继续」会做什么。
 */
function stopNotice({ reason, steps, toolCallCount, base, limit, tool }) {
    const counts = `共 ${steps} 步、调用工具 ${toolCallCount} 次（一步可同时调用多个工具）`;
    if (reason === 'repeat') return `（本轮提前停下：反复用相同参数调用 \`${tool}\`，结果没有变化，再试下去不会有新进展。${counts}。可以补充信息或换个说法；回复“继续”会在上面的进展基础上换个思路接着处理。）`;
    if (reason === 'errors') return `（本轮提前停下：工具连续失败多次。${counts}。请先看看上面的报错，处理好后回复“继续”接着处理剩下的事项。）`;
    const extended = limit > base ? `，期间因任务仍在推进已从 ${base} 步自动延长到 ${limit} 步` : '';
    return `（本轮已用完单轮步数预算：${counts}${extended}。上面是目前的进展；回复“继续”会从剩下的事项接着处理。）`;
}

/** 停下后不带工具请求总结时给模型的提示 */
function closingPrompt({ reason, steps, toolCallCount, tool }) {
    const why = reason === 'repeat' ? `你反复用相同参数调用 \`${tool}\`，结果没有变化，本轮已停止`
        : reason === 'errors' ? '工具连续失败多次，本轮已停止'
            : `本轮已用完步数预算（${steps} 步、调用工具 ${toolCallCount} 次）`;
    return `（执行提示：${why}，不能再调用工具。请根据已有结果回答用户：已经查明或完成了什么、还差哪些步骤${reason === 'limit' ? '' : '、卡在哪里'}；用户回复“继续”时你会从剩下的事项接着做。）`;
}

module.exports = { DEFAULT_SOFT_STEPS, DEFAULT_HARD_STEPS, EXTEND_STEPS, config, createStepBudget, stopNotice, closingPrompt, stableJson };
