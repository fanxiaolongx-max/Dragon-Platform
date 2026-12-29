// 跟进任务提醒调度：每分钟检查各租户到期的任务，只向任务原会话推送提醒；WeLink 支持 @，微信直接回复。
// - 下次提醒时间持久化在库里，服务重启后按计划继续；停机期间错过的提醒只补发一次；
// - 认领时先把 next_remind_at 推进到下一次，同一任务不会被重复发送；发送失败 10 分钟后重试；
// - 频道未启用、未连接或关闭了跟进功能的租户跳过，任务保持到期状态，连上后再发。
const { runWithTenant } = require('../tenant-context');
const { IDS: CHANNEL_IDS, isChannel, configRepository, followupsDirectOnly } = require('./channel-config');
const repo = require('./channel-followups-repository');
const schedule = require('./followup-schedule');
const { URGENCY_LABEL, assigneeText, formatTime } = require('./followup-agent');

const TICK_MS = 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const BATCH = 20;
let timer = null;
let running = false;

function mentionLine(assignees, { atAll = false, isWeChat = false } = {}) {
    if (isWeChat) {
        return (assignees || []).map(item => item.name || item.account).filter(Boolean).join('、');
    }
    const tags = [];
    if (atAll) tags.push('@所有人');
    for (const item of assignees || []) {
        const label = item.name || item.account;
        if (label) tags.push(`@${label}`);
    }
    return [...new Set(tags)].join(' ');
}

function sanitizePlainText(text) {
    return String(text || '')
        .replace(/^\s{0,3}#{1,6}\s+/gm, '')
        .replace(/^\s*\|(?:[\s:-]+\|)+\s*$/gm, '')
        .trim();
}

function buildCollectorReminderText(task, calendar) {
    const lines = [];
    const isWeChat = followupsDirectOnly(task.channel); // 只支持单聊的频道
    const mention = mentionLine(task.assignees, { atAll: task.atAll, isWeChat });
    lines.push(`📋 收集提醒 · ${task.title}${mention ? `\n${mention}` : ''}`);
    if (task.nextRemindNote) lines.push(`说明：${task.nextRemindNote}`);
    const items = Array.isArray(task.items) ? task.items : [];
    const today = schedule.formatDateInZone(new Date(), calendar, task.scheduleSpec?.timezone);
    if (items.length) {
        const updatedToday = items.filter(it => it.updatedDate === today);
        const pending = items.filter(it => it.updatedDate !== today);
        if (updatedToday.length) {
            lines.push(`今日已更新（${updatedToday.length}）：\n${updatedToday.map(it => `• ${it.projectName}：${it.progress || '未填'}｜风险 ${it.risk || '未填'}${it.ownerName || it.ownerAccount ? `（${it.ownerName || it.ownerAccount}）` : ''}`).join('\n')}`);
        }
        if (pending.length) {
            lines.push(`待更新项目（${pending.length}）：\n${pending.map(it => `• ${it.projectName}（${it.ownerName ? `@${it.ownerName}` : (it.ownerAccount ? `@${it.ownerAccount}` : '待认领')}｜上次 ${it.progress || '暂无'}）`).join('\n')}`);
        }
    } else {
        const detail = sanitizePlainText(task.detail);
        if (detail) lines.push(detail.length > 500 ? `${detail.slice(0, 500)}…` : detail);
    }
    lines.push(`请${isWeChat ? '直接' : ' @我 '}按模板回复最新项目进展（项目名 / 进度 / 风险[无风险请注明] / Scope[首次填写]）。\n（第 ${task.remindCount + 1} 次收集 · ${task.frequency}）`);
    return lines.join('\n\n').slice(0, 7800);
}

function deterministicDigestText(task, collector, items, events, calendar) {
    const dateLabel = formatTime(new Date().toISOString(), calendar);
    if (!items.length) {
        return `📊 ${task.title}（${dateLabel}）\n\n当前关联台账暂无成员提交项目进展，建议先在群里催收补充后再汇总。\n（${task.frequency}）`;
    }
    const riskItems = items.filter(it => it.risk && it.risk !== '无风险' && it.risk !== '未填写');
    const missingRisk = items.filter(it => !it.risk || it.risk === '未填写');
    const normalCount = items.length - riskItems.length - missingRisk.length;
    const recentProgress = (events || []).filter(e => e.type === 'progress').slice(-10);
    const lines = [];
    lines.push(`📊 ${task.title}（${dateLabel}）`);
    lines.push(`• 整体概览：共 ${items.length} 个项目｜正常 ${normalCount}｜有风险 ${riskItems.length}｜待补风险 ${missingRisk.length}`);
    lines.push(`• 项目明细：\n${items.map(it => `  - ${it.projectName}：进度 ${it.progress || '未填'}｜风险 ${it.risk || '未填写'}${it.scope ? `｜Scope ${it.scope}` : ''}｜${it.ownerName || it.ownerAccount || '未指定'}（${it.updatedDate || '—'}）`).join('\n')}`);
    if (riskItems.length) {
        lines.push(`• 重点风险：\n${riskItems.map(it => `  - ${it.projectName}：${it.risk}（${it.ownerName || it.ownerAccount || '待定'}）`).join('\n')}`);
    } else if (missingRisk.length) {
        lines.push(`• 待补充风险项：${missingRisk.map(it => it.projectName).join('、')}`);
    } else {
        lines.push('• 重点风险：暂无阻塞风险');
    }
    if (recentProgress.length) {
        lines.push(`• 最近更新记录（近 ${recentProgress.length} 条）：\n${recentProgress.slice(-5).map(e => `  - ${formatTime(e.createdAt, calendar)} ${e.note}`).join('\n')}`);
    }
    lines.push(`（数据来源：${collector?.title || '本群台账'} · 第 ${task.remindCount + 1} 次汇报 · ${task.frequency}）`);
    return lines.join('\n\n').slice(0, 7800);
}

async function resolveDigestSource(task) {
    if (task.sourceFollowupId) {
        const direct = await repo.getTask(task.sourceFollowupId);
        if (direct) return direct;
    }
    const siblingTasks = await repo.listTasks(task.channel, { kind: task.conversation.kind, id: task.conversation.id, statuses: ['open', 'paused'], limit: 30 });
    return siblingTasks.find(item => item.id !== task.id && item.taskType === 'collector') || null;
}

async function aiDigestSummarize({ task, collector, items, events, calendar, fallback }) {
    const aiSettingsRepo = require('../ai-settings-repository');
    const aiProvider = require('../ai-provider-client');
    const settings = await aiSettingsRepo.getRuntimeSettings().catch(() => null);
    if (!settings?.hasApiKey || !settings?.keyLooksValid || !settings?.model || settings.model === 'fake') return fallback;
    const client = aiProvider.createClient(settings);
    if (!client || typeof client.generateText !== 'function') return fallback;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    timer.unref?.();
    try {
        const res = await client.generateText({
            systemInstruction: '你是企业协同周报助手。根据真实台账生成极简清晰的 WeLink 进度汇报：严格忠于数据不得编造数值；严禁使用 Markdown 表格（|...|）与 # 标题，改用简洁分段与「• 」要点（整体概览 / 项目明细 / 重点风险 / 下周关注）。',
            prompt: JSON.stringify({
                title: task.title,
                detail: sanitizePlainText(task.detail).slice(0, 600),
                sourceTitle: collector?.title || '',
                items,
                recentEvents: (events || []).filter(e => e.type === 'progress').slice(-15).map(e => ({ at: formatTime(e.createdAt, calendar), actor: e.actor, note: e.note }))
            }),
            maxOutputTokens: Math.min(Number(settings.maxOutputTokens) || 1200, 1200),
            temperature: 0.2,
            signal: controller.signal
        });
        return res?.text && String(res.text).trim() ? res.text : fallback;
    } finally {
        clearTimeout(timer);
    }
}

async function buildDigestText(task, calendar, summarize) {
    const collector = await resolveDigestSource(task);
    const items = Array.isArray(collector?.items) && collector.items.length ? collector.items : (Array.isArray(task.items) ? task.items : []);
    const events = collector ? await repo.listEvents(collector.id, { limit: 60 }) : [];
    const fallback = deterministicDigestText(task, collector, items, events, calendar);
    if (!items.length || summarize === null) return fallback;
    const runner = typeof summarize === 'function' ? summarize : aiDigestSummarize;
    try {
        const custom = await runner({ task, collector, items, events, calendar, fallback });
        return custom && String(custom).trim() ? sanitizePlainText(custom).slice(0, 7800) : fallback;
    } catch {
        return fallback;
    }
}

/** 提醒文案：按 taskType 区分单次催办、周期收集与定时汇总。 */
function reminderText(task, calendar) {
    if (task.taskType === 'collector') return buildCollectorReminderText(task, calendar);
    if (task.taskType === 'digest') return deterministicDigestText(task, null, Array.isArray(task.items) ? task.items : [], [], calendar);
    const lines = [];
    const isWeChat = followupsDirectOnly(task.channel); // 只支持单聊的频道
    const mention = mentionLine(task.assignees, { atAll: task.atAll, isWeChat });
    lines.push(`⏰ **跟进提醒 · ${task.title}**${mention ? `\n${mention}` : ''}`);
    const detail = sanitizePlainText(task.detail);
    if (detail) lines.push(`**任务**：${detail.length > 400 ? `${detail.slice(0, 400)}…` : detail}`);
    lines.push(`**当前进展**：${task.progress || '暂无更新'}`);
    if (isWeChat) lines.push(`**任务编号**：${task.id}`);
    if (task.nextRemindNote) lines.push(`**本次跟进**：${task.nextRemindNote}`);
    if (task.dueAt) lines.push(`**截止**：${formatTime(task.dueAt, calendar)}`);
    lines.push(`请${isWeChat ? '直接' : ' @我 '}回复最新进度；完成后说明任务标题或编号即可关闭任务。（第 ${task.remindCount + 1} 次提醒 · 紧急度 ${URGENCY_LABEL[task.urgency] || task.urgency} · ${task.frequency}）`);
    return lines.join('\n\n').slice(0, 7800);
}

function mentionsForTask(task, targets) {
    if (task.channel !== 'welink') return undefined;
    const targetsGroup = Array.isArray(targets) && targets.some(t => t.kind === 'group');
    if (!targetsGroup) return undefined;
    const accounts = (task.assignees || []).map(item => item.account).filter(Boolean);
    const names = (task.assignees || []).map(item => item.name).filter(Boolean);
    if (!task.atAll && !accounts.length && !names.length) return undefined;
    return { atAll: Boolean(task.atAll), accounts, names };
}

async function remindTask(task, calendar, push, { summarize } = {}) {
    const next = schedule.nextReminder(task, new Date(), calendar, undefined, { minLeadMinutes: 1 });
    if (!(await repo.claimReminder(task, next.toISOString()))) return { skipped: true };
    let text = task.taskType === 'digest'
        ? await buildDigestText(task, calendar, summarize)
        : reminderText(task, calendar);
    const count = task.remindCount + 1;
    const originTarget = { kind: task.conversation.kind, id: task.conversation.id };
    const primaryTargets = task.deliverTo?.kind && task.deliverTo?.id ? [task.deliverTo] : [originTarget];
    try {
        let result = await push({
            channel: task.channel,
            text,
            targets: primaryTargets,
            mentions: mentionsForTask(task, primaryTargets),
            trigger: 'scheduled',
            source: `followup:${task.id}`
        });
        if (!result?.sent && task.deliverTo?.kind === 'user' && task.deliverTo.id !== originTarget.id) {
            const fallbackText = `（定向私聊未开通，暂代发至本群）\n${text}`;
            result = await push({
                channel: task.channel,
                text: fallbackText,
                targets: [originTarget],
                trigger: 'scheduled',
                source: `followup:${task.id}`
            });
            if (result?.sent) text = fallbackText;
        }
        if (!result?.sent) throw new Error(result?.results?.[0]?.error || '推送未成功');
        await repo.recordReminder(task.id, { text, sent: true, count, limitReached: task.maxReminders > 0 && count >= task.maxReminders });
        return { sent: true };
    } catch (error) {
        await repo.recordReminder(task.id, { sent: false, error: error.message, retryAt: new Date(Date.now() + RETRY_MS).toISOString() });
        return { sent: false, error: error.message };
    }
}

/** 处理一个租户的到期任务。push 默认走频道公共推送（测试可注入）。 */
async function runTenant(tenantId, { push, now = new Date(), summarize } = {}) {
    return runWithTenant(tenantId, async () => {
        const send = push || (options => require('./index').push(options));
        let checked = 0;
        let sent = 0;
        for (const channel of CHANNEL_IDS) {
            const config = await channelConfig(channel);
            if (!config.enabled || !config.followup.enabled) continue;
            // 在 LIMIT 前按频道过滤，已停用频道的积压不会挡住其他频道。
            const due = await repo.listDue(now.toISOString(), BATCH, channel);
            checked += due.length;
            for (const task of due) {
                const result = await remindTask(task, config.followup.calendar, send, { summarize });
                if (result.sent) sent += 1;
            }
        }
        return { checked, sent };
    });
}

async function channelConfig(channel) {
    if (!isChannel(channel)) throw Object.assign(new Error('不支持的跟进频道'), { statusCode: 400, code: 'FOLLOWUP_CHANNEL_INVALID' });
    return configRepository(channel).getConfig();
}

async function tick(listTenantIds) {
    if (running) return;
    running = true;
    try {
        const ids = new Set(['default']);
        try { (await listTenantIds()).forEach(id => id && ids.add(id)); } catch { /* 只处理默认租户 */ }
        for (const tenantId of ids) {
            try {
                await runTenant(tenantId);
            } catch (error) {
                console.warn(`[Followup] 租户 ${tenantId} 提醒处理失败：${error.message}`);
            }
        }
    } finally {
        running = false;
    }
}

function start(listTenantIds) {
    if (timer) return;
    timer = setInterval(() => { tick(listTenantIds); }, TICK_MS);
    if (typeof timer.unref === 'function') timer.unref();
    setTimeout(() => tick(listTenantIds), 15 * 1000).unref?.();
}

function stop() {
    if (timer) clearInterval(timer);
    timer = null;
}

/** 平台工作区「立即提醒」：不改变原有频率，只额外发送一次。 */
async function remindNow(id, push = options => require('./index').push(options), { summarize } = {}) {
    const task = await repo.getTask(id);
    if (!task) throw Object.assign(new Error('跟进任务不存在'), { statusCode: 404, code: 'FOLLOWUP_NOT_FOUND' });
    if (task.status !== 'open') throw Object.assign(new Error('只有跟进中的任务可以提醒'), { statusCode: 400, code: 'FOLLOWUP_NOT_OPEN' });
    const config = await channelConfig(task.channel);
    if (!config.enabled || !config.followup.enabled) throw Object.assign(new Error('当前频道已关闭跟进提醒'), { statusCode: 400, code: 'FOLLOWUP_DISABLED' });
    const text = task.taskType === 'digest'
        ? await buildDigestText(task, config.followup.calendar, summarize)
        : reminderText(task, config.followup.calendar);
    const originTarget = { kind: task.conversation.kind, id: task.conversation.id };
    const primaryTargets = task.deliverTo?.kind && task.deliverTo?.id ? [task.deliverTo] : [originTarget];
    const result = await push({
        channel: task.channel,
        text,
        targets: primaryTargets,
        mentions: mentionsForTask(task, primaryTargets),
        trigger: 'system',
        source: `followup:${task.id}`
    });
    if (!result?.sent) throw Object.assign(new Error(result?.results?.[0]?.error || '推送未成功'), { statusCode: 502, code: 'FOLLOWUP_PUSH_FAILED' });
    const { run } = require('../app-db');
    const at = new Date().toISOString();
    await run('UPDATE channel_followups SET remind_count = remind_count + 1, last_reminded_at = ?, updated_at = ? WHERE id = ?', [at, at, id]);
    await repo.recordReminder(id, { text, sent: true, count: task.remindCount + 1 });
    return repo.getTask(id);
}

module.exports = { start, stop, tick, runTenant, remindNow, reminderText, buildDigestText, deterministicDigestText, assigneeText };
