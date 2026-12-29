// 频道对话的跟进任务能力：给 WeLink 等频道里的 Dragon Claw 一组只作用于「当前群/单聊」的工具，
// 用户说「记一下 / 后边跟进 / 提醒某人」时由模型调用 followup_create，回复进度或「完成」时调用 update / close。
// 工具只能读写本会话的跟进任务，不开放平台其他写能力；模型不支持函数调用时退回普通回复。
const repo = require('./channel-followups-repository');
const { followupsDirectOnly, LABELS } = require('./channel-config');
const schedule = require('./followup-schedule');
const agentLoop = require('../agent-loop');

// 频道对话的工具步数上限（到上限时引擎会不带工具总结进展）
const MAX_STEPS = 12;
const URGENCY_LABEL = { low: '低', normal: '普通', high: '高', urgent: '紧急' };
const STATUS_LABEL = { open: '跟进中', paused: '已暂停', done: '已完成', cancelled: '已取消' };
const TASK_TYPE_LABEL = { one_off: '单次跟进', collector: '周期收集', digest: '定时汇报' };
const WEEKDAY_CN = ['日', '一', '二', '三', '四', '五', '六'];

const ASSIGNEE_SCHEMA = {
    type: 'array',
    description: '任务相关人；从消息中提取姓名与工号/账号（如「刘一然 00964704」→ name=刘一然, account=00964704）。没有明确指定时留空。提醒只发原会话；微信中仅作备注，不会向其他人发送',
    items: { type: 'object', properties: { name: { type: 'string' }, account: { type: 'string' } } }
};
const SCHEDULE_SPEC_SCHEMA = {
    type: 'object',
    description: '固定时刻/按星期几日程（用于“每天/每个工作日 18:00”“每周二 18:05”等精确触发时刻，不会漂移到上午）。weekly_at 时务必填 weekdays（0=周日,1=周一,2=周二...6=周六）；中国作息周一至周五可填 timezone="Asia/Shanghai" 或 weekdays=[1,2,3,4,5]',
    properties: {
        kind: { type: 'string', enum: ['daily_at', 'weekly_at'] },
        time: { type: 'string', description: 'HH:mm 格式，例如 "18:00"、"18:05"' },
        workdaysOnly: { type: 'boolean', description: 'daily_at 时是否仅工作日发送，默认 true' },
        weekdays: { type: 'array', items: { type: 'integer' }, description: '星期几（0=周日，1=周一，2=周二，3=周三，4=周四，5=周五，6=周六）' },
        timezone: { type: 'string', description: '可选时区（如 Asia/Shanghai、Africa/Cairo）' }
    }
};
const DELIVER_TO_SCHEMA = {
    type: 'object',
    description: '可选定向投递目标（如群里收集后仅私聊汇报给发起人，填 { kind:"user", id:"工号", name:"姓名" }）；省略则默认发回当前会话',
    properties: {
        kind: { type: 'string', enum: ['group', 'user'] },
        id: { type: 'string' },
        name: { type: 'string' }
    }
};
const SCHEDULE_PROPS = {
    urgency: { type: 'string', description: '紧急度 low | normal | high | urgent。用户没说时根据内容判断：影响生产/客户、领导关注、当天必须完成 → urgent；本周内 → high；一般遗留事项 → normal；不着急 → low' },
    scheduleMode: { type: 'string', description: 'auto（默认，按紧急度：紧急每 2 小时、高每天、普通每 2 个工作日、低每周）| interval（固定间隔，需 intervalMinutes）| random（随机间隔，用 randomMinMinutes / randomMaxMinutes）' },
    scheduleSpec: SCHEDULE_SPEC_SCHEMA,
    intervalMinutes: { type: 'integer', description: 'interval 模式的间隔分钟数，例如每天 = 1440、每 3 小时 = 180' },
    randomMinMinutes: { type: 'integer', description: 'random 模式的最短间隔分钟' },
    randomMaxMinutes: { type: 'integer', description: 'random 模式的最长间隔分钟' },
    allowOffHours: { type: 'boolean', description: '是否允许在非工作日跟进；紧急任务默认允许' },
    inMinutes: { type: 'integer', description: '相对当前时间多少分钟后首次提醒（例如用户说“2分钟后”填 2，“半小时后”填 30）。有明确相对时长时优先填此项，避免时区与夏令时换算偏差' },
    nextRemindAt: { type: 'string', description: '用户指定了具体绝对时刻（如「明天下午 3 点提醒」）时填 ISO 8601 时间（需带当前时区偏移）' },
    nextRemindNote: { type: 'string', description: '下次提醒时要跟进/追问的具体内容，一句话' }
};

function definitions() {
    return [
        {
            name: 'followup_create',
            description: '在当前群聊/单聊中记录跟进、周期收集或定时汇报任务。例行收集与汇报务必分别设置 taskType="collector" 与 "digest" 并优先用 scheduleSpec 表达精确时刻/星期。先查看已有任务，避免重复创建。',
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: '任务标题，简短明确，如「修改“上报事故”海报」' },
                    taskType: { type: 'string', enum: ['one_off', 'collector', 'digest'], description: '任务类型：one_off（默认，单次催办）、collector（长期循环收集台账）、digest（定时汇总汇报）' },
                    detail: { type: 'string', description: '任务详情、采集字段说明或汇报要求（纯文本分段或 • 列表；严禁写 Markdown 表格与 # 标题）' },
                    assignees: ASSIGNEE_SCHEMA,
                    atAll: { type: 'boolean', description: 'WeLink 群聊提醒时是否 @所有人' },
                    deliverTo: DELIVER_TO_SCHEMA,
                    sourceFollowupId: { type: 'string', description: 'taskType="digest" 时关联的数据源 collector 任务 ID' },
                    startToday: { type: 'boolean', description: '若今日目标时刻即将到来（如不到 10-30 分钟）且用户明确要求今天也执行，设为 true；默认顺延到下一有效周期' },
                    maxReminders: { type: 'integer', description: '最大提醒次数；collector/digest 默认 0（不限次）' },
                    dueAt: { type: 'string', description: '截止时间（ISO 8601），没有则省略' },
                    ...SCHEDULE_PROPS,
                    firstRemindAt: { type: 'string', description: '第一次提醒时间（ISO 8601，需带当前时区偏移）；相对时间如“2分钟后”请直接填 inMinutes；固定时刻请优先使用 scheduleSpec' }
                },
                required: ['title']
            }
        },
        {
            name: 'followup_list',
            description: '列出当前群聊/单聊的跟进、收集与汇报任务，包含结构化收集台账 items 与最近流水。',
            parameters: {
                type: 'object',
                properties: { includeClosed: { type: 'boolean', description: '是否包含已完成/已取消的任务' } }
            }
        },
        {
            name: 'followup_record_item',
            description: '向 collector（周期收集）任务登记或更新一条结构化项目进展。群成员汇报进度时只需对 collector 任务调用本工具 1 次即可（按项目名自动去重更新、继承首次 Scope、规范风险字段），无需再单独更新 digest 汇报任务。',
            parameters: {
                type: 'object',
                properties: {
                    id: { type: 'string', description: 'collector 任务 ID' },
                    projectName: { type: 'string', description: '项目名称，如 TEST' },
                    progress: { type: 'string', description: '项目进度，如 0%、60%（联调中）' },
                    risk: { type: 'string', description: '风险说明；“无”“暂无”等会自动规范为“无风险”' },
                    scope: { type: 'string', description: 'Scope 范围（首次必填，后续更新未提及时会自动保留原值）' },
                    ownerName: { type: 'string', description: '负责人姓名（默认当前提交人）' },
                    ownerAccount: { type: 'string', description: '负责人工号（可选）' },
                    note: { type: 'string', description: '补充备注（可选）' }
                },
                required: ['id', 'projectName']
            }
        },
        {
            name: 'followup_update',
            description: '更新当前会话中某个跟进任务（修改提醒人、日程、备注、暂停/恢复，或对 one_off 任务更新文字 progress）。',
            parameters: {
                type: 'object',
                properties: {
                    id: { type: 'string', description: '任务 ID（见系统提示中的任务列表）' },
                    progress: { type: 'string', description: '本次进展说明' },
                    title: { type: 'string' },
                    detail: { type: 'string' },
                    assignees: ASSIGNEE_SCHEMA,
                    atAll: { type: 'boolean' },
                    deliverTo: DELIVER_TO_SCHEMA,
                    dueAt: { type: 'string' },
                    pause: { type: 'boolean', description: 'true 暂停提醒，false 恢复提醒' },
                    ...SCHEDULE_PROPS
                },
                required: ['id']
            }
        },
        {
            name: 'followup_close',
            description: '关闭当前会话中的跟进任务：任务已完成（status=done）或不再需要（status=cancelled）。one_off 任务可由提出人或被提醒人关闭；collector/digest 长期任务仅限发起人或管理员关闭。',
            parameters: {
                type: 'object',
                properties: {
                    id: { type: 'string', description: '任务 ID' },
                    status: { type: 'string', description: 'done 或 cancelled，默认 done' },
                    note: { type: 'string', description: '关闭说明，例如最终结果' }
                },
                required: ['id']
            }
        }
    ];
}

function formatTime(iso, calendar) {
    if (!iso) return '—';
    return schedule.describeNow(new Date(iso), calendar).replace(/（.*）$/, '');
}

function assigneeText(list) {
    return (list || []).map(item => `${item.name || item.account}${item.account && item.name ? `(${item.account})` : ''}`).join('、') || '未指定';
}

function taskLine(task, calendar) {
    const typeTag = task.taskType && task.taskType !== 'one_off' ? `${TASK_TYPE_LABEL[task.taskType] || task.taskType}｜` : '';
    const mentionTag = task.atAll ? '@所有人 ' : '';
    const progressText = task.taskType === 'collector' && task.items?.length
        ? `台账 ${task.items.length} 项（${task.items.slice(0, 6).map(item => item.projectName).join('、')}${task.items.length > 6 ? '…' : ''}；查看明细调 followup_list）`
        : (task.progress ? `最新进展：${task.progress.slice(0, 200)}` : '');
    return `- [${task.id}] ${task.title}｜${typeTag}${STATUS_LABEL[task.status]}｜紧急度 ${URGENCY_LABEL[task.urgency] || task.urgency}｜提醒 ${mentionTag}${assigneeText(task.assignees)}｜${task.frequency}｜下次提醒 ${task.status === 'open' ? formatTime(task.nextRemindAt, calendar) : '—'}｜已提醒 ${task.remindCount} 次${progressText ? `｜${progressText}` : ''}`;
}

/** 系统提示补充：本会话已有任务 + 使用规则。 */
async function buildPrompt(ctx, calendar) {
    const tasks = await repo.listTasks(ctx.channel, { kind: ctx.conversation.kind, id: ctx.conversation.id, statuses: ['open', 'paused'], limit: 30 });
    const closed = await repo.listTasks(ctx.channel, { kind: ctx.conversation.kind, id: ctx.conversation.id, statuses: ['done', 'cancelled'], limit: 5 });
    const now = new Date();
    const cal = schedule.normalizeCalendar(calendar);
    const workdaysLabel = cal.workdays.map(d => `周${WEEKDAY_CN[d]}`).join('、');
    return `
**跟进任务（本会话的持久记忆）**
你可以使用 followup_* 工具在平台中持久保存当前${ctx.conversation.kind === 'group' ? '群聊' : '单聊'}的跟进任务，平台会按频率自动发送提醒，任务进展在平台工作区可见。
${followupsDirectOnly(ctx.channel) ? `- 当前是${LABELS[ctx.channel]}单聊：提醒只发回此联系人，不支持群聊 @，assignees 只作为任务备注；不得承诺给其他联系人发送消息。` : '- WeLink 群聊可在提醒时 @ 相关人；需要 @所有人 时设 atAll=true。'}
- 当前时间：${schedule.describeNow(now, calendar)}。当前时刻 ISO 格式参考：${schedule.formatZoneIso(now, cal.timezone)}。当前默认工作日历：${workdaysLabel} ${cal.workStart}–${cal.workEnd}（时区 ${cal.timezone}）；紧急任务也可在非工作日 ${cal.urgentStart}–${cal.urgentEnd} 跟进。
- 若用户提出固定时刻或按星期几的周期要求（如“每个工作日 18:00 收集”“每周二 18:05 汇报”），必须设置 scheduleSpec（不要只用 intervalMinutes，否则整天间隔会被对齐到上午）；如与当前日历时区或工作日不同（例如中国团队周一至周五北京时间 18:00），请在 scheduleSpec 中显式传入 weekdays（如 [1,2,3,4,5] 或 [2]）与 timezone（如 "Asia/Shanghai"）。
- 若用户需要“定期群内收集进展 + 定期汇总汇报”：创建 1 个 taskType="collector" 的采集任务与 1 个 taskType="digest" 的汇总汇报任务，并把 digest 的 sourceFollowupId 指向 collector 的 ID；若用户要求仅汇报给本人，可设置 deliverTo={ kind:"user", id:"${ctx.actor || ''}", name:"${ctx.actorName || ''}" }（如不确定对方是否单聊过助理可说明“会尝试私聊投递，未开启单聊时回落到本群”）。
- 当群内成员提交或更新某个项目的进度（如“project name: TEST progress: 0% risk: 无 scope: VDF”）时，**只需对 collector 任务调用 1 次 followup_record_item**，不要再重复调用 followup_update 去改 digest 汇报任务！回复用 2～4 行简短回执确认即可，不要刷屏贴大表。
- 用户要求在相对时长后提醒（如“N分钟后/半小时后/2小时后”）时，必须优先在 followup_create 填 inMinutes（如 inMinutes=2），避免手动计算绝对时区时间的偏差。
- 当前发言人：${ctx.actorName ? `${ctx.actorName}（${ctx.actor || ''}）` : (ctx.actor || '未知')}。
- 用户要求记录/跟进/提醒时必须调用 followup_create 真正保存，不要只在回复里写“已记录”；用户描述了频率就按描述设置，没描述就根据紧急程度判断（scheduleMode=auto）。
- 单次跟进任务（one_off）汇报进展用 followup_update 记录 progress，提出人或被提醒人表示完成可调用 followup_close；collector/digest 长期任务仅限发起人或管理员停用/关闭，成员汇报个人“已完成”只应更新对应项目进度！
- 有多个未结束的任务而用户未指明对象时，先询问任务标题，不要任意更新、关闭或取消其他任务。
- 保存成功后直接简洁回复：任务、提醒对象、时间规则；${ctx.channel === 'welink' ? '不要输出 Markdown 表格（|...|）或 # 标题，改用分段和 • 列表；非必要不要在正文中暴露内部任务 ID（如 fu_xxx），也不要反问多余问题' : '用简洁的 Markdown 回复并附任务 ID'}；不要再说“仅本次对话有效”或“无法跨会话跟进”。
${tasks.length ? `本会话进行中的任务：\n${tasks.map(task => taskLine(task, calendar)).join('\n')}` : '本会话暂无进行中的跟进任务。'}
${closed.length ? `最近关闭的任务：\n${closed.map(task => taskLine(task, calendar)).join('\n')}` : ''}`;
}

function sameConversation(task, ctx) {
    return task && task.channel === ctx.channel && task.conversation.kind === ctx.conversation.kind && task.conversation.id === ctx.conversation.id;
}

async function ownTask(ctx, id) {
    const task = await repo.getTask(id);
    if (!sameConversation(task, ctx)) throw Object.assign(new Error(`本会话中没有任务 ${id}`), { code: 'FOLLOWUP_NOT_FOUND' });
    return task;
}

function taskResult(task, calendar, extra = '') {
    return JSON.stringify({
        ok: true,
        task: {
            id: task.id,
            title: task.title,
            taskType: task.taskType || 'one_off',
            status: STATUS_LABEL[task.status],
            urgency: URGENCY_LABEL[task.urgency],
            assignees: assigneeText(task.assignees),
            atAll: Boolean(task.atAll),
            deliverTo: task.deliverTo || null,
            sourceFollowupId: task.sourceFollowupId || null,
            frequency: task.frequency,
            nextRemindAt: task.status === 'open' ? formatTime(task.nextRemindAt, calendar) : null,
            nextRemindNote: task.nextRemindNote || null,
            progress: task.progress || null,
            itemsCount: Array.isArray(task.items) ? task.items.length : 0,
            ...(Array.isArray(task.items) && task.items.length ? { items: task.items.slice(0, 30) } : {}),
            remindCount: task.remindCount
        },
        ...(extra ? { note: extra } : {})
    });
}

function canManageRecurringTask(ctx, task) {
    if (!task || (task.taskType !== 'collector' && task.taskType !== 'digest')) return true;
    if (ctx?.isSuperAdminSender === true || !ctx?.actor || !task.creator) return true;
    return String(task.creator).trim().toLowerCase() === String(ctx.actor).trim().toLowerCase();
}

/**
 * 执行一个跟进工具。返回 { content, summary, isError, event }，event 用于随回复入库与界面展示。
 */
async function execute(ctx, name, args = {}, calendar) {
    const input = args && typeof args === 'object' ? args : {};
    try {
        if (name === 'followup_create') {
            const existing = (await repo.listTasks(ctx.channel, { kind: ctx.conversation.kind, id: ctx.conversation.id, statuses: ['open', 'paused'], limit: 50 }))
                .find(task => task.title.trim() === String(input.title || '').trim());
            if (existing) return { content: taskResult(existing, calendar, '同名任务已存在，未重复创建；如需修改请用 followup_update'), summary: `已存在：${existing.title}`, event: { type: 'followup', action: 'exists', id: existing.id, title: existing.title } };
            const task = await repo.createTask({ ...input, nextRemindAt: undefined, firstRemindAt: input.firstRemindAt || input.nextRemindAt, sourceText: ctx.userText }, ctx, calendar);
            return { content: taskResult(task, calendar), summary: `已创建：${task.title}`, event: { type: 'followup', action: 'created', id: task.id, title: task.title } };
        }
        if (name === 'followup_list') {
            const statuses = input.includeClosed ? null : ['open', 'paused'];
            const tasks = await repo.listTasks(ctx.channel, { kind: ctx.conversation.kind, id: ctx.conversation.id, statuses, limit: 30 });
            const detailed = [];
            for (const task of tasks.slice(0, 10)) {
                const events = await repo.listEvents(task.id, { limit: 5 });
                detailed.push({ ...JSON.parse(taskResult(task, calendar)).task, detail: task.detail.slice(0, 600), recent: events.map(event => `${formatTime(event.createdAt, calendar)} ${event.type} ${event.note}`.slice(0, 200)) });
            }
            return { content: JSON.stringify({ ok: true, count: tasks.length, tasks: detailed }), summary: `${tasks.length} 个任务` };
        }
        if (name === 'followup_record_item') {
            const task = await ownTask(ctx, input.id);
            const { task: savedTask, item, isNew } = await repo.recordCollectorItem(task.id, input, {
                actor: ctx.actor || '',
                actorName: ctx.actorName || '',
                calendar
            });
            return {
                content: JSON.stringify({
                    ok: true,
                    isNew,
                    item,
                    taskId: savedTask.id,
                    title: savedTask.title,
                    itemsCount: savedTask.items?.length || 0,
                    note: isNew ? `已登记新项目 ${item.projectName}` : `已更新项目 ${item.projectName}`
                }),
                summary: `${isNew ? '登记' : '更新'}项目：${item.projectName}`,
                event: { type: 'followup', action: 'progress', id: savedTask.id, title: savedTask.title }
            };
        }
        if (name === 'followup_update') {
            const task = await ownTask(ctx, input.id);
            const { id, pause, ...patch } = input;
            if ((pause === true || patch.scheduleSpec !== undefined || patch.atAll !== undefined) && !canManageRecurringTask(ctx, task)) {
                return { content: '例行采集/汇报任务仅限发起人或管理员暂停或修改规则；如要更新本人项目进度，请调用 followup_record_item。', summary: '无权修改例行任务', isError: true };
            }
            let updated = await repo.updateTask(task.id, patch, { actor: ctx.actor, calendar });
            if (pause === true) updated = await repo.setStatus(task.id, 'paused', { actor: ctx.actor, calendar });
            if (pause === false && updated.status === 'paused') updated = await repo.setStatus(task.id, 'open', { actor: ctx.actor, calendar });
            return { content: taskResult(updated, calendar), summary: `已更新：${updated.title}`, event: { type: 'followup', action: patch.progress ? 'progress' : 'updated', id: updated.id, title: updated.title } };
        }
        if (name === 'followup_close') {
            const task = await ownTask(ctx, input.id);
            if (!canManageRecurringTask(ctx, task)) {
                return { content: '例行采集/汇报任务仅限发起人或管理员停用/关闭；如果成员只是汇报某项目已完成，请调用 followup_record_item 将该项目进度记录为 100%/已完成，不要关闭整个采集任务。', summary: '无权关闭例行任务', isError: true };
            }
            const status = input.status === 'cancelled' ? 'cancelled' : 'done';
            const closed = await repo.setStatus(task.id, status, { actor: ctx.actor, note: input.note || '', calendar });
            return { content: taskResult(closed, calendar), summary: `已${status === 'done' ? '完成' : '取消'}：${closed.title}`, event: { type: 'followup', action: status, id: closed.id, title: closed.title } };
        }
        return { content: `未知工具：${name}`, summary: '未知工具', isError: true };
    } catch (error) {
        return { content: `错误（${error.code || 'ERROR'}）：${error.message}`, summary: error.message, isError: true };
    }
}

/**
 * 带跟进工具的一轮回复：工具循环用 agent-loop（与工作区同一套引擎）。频道里没有审批卡，工具只能读写本会话的任务。
 * @returns {Promise<{text, usage, toolLog, events}>}
 */
async function runTurn({ client, systemInstruction, messages, ctx, calendar, signal, onDelta, onEvent, maxOutputTokens, temperature, model, extras = null }) {
    const events = [];
    const isWeChat = followupsDirectOnly(ctx.channel);
    const wantsFollowup = /跟进|催办|记一下|记录|进展|暂停|恢复|关闭|取消|完成|follow.?up|progress|pause|resume/i.test(ctx.userText || '');
    const result = await agentLoop.runToolLoop({
        extras, // 频道附加工具：技能目录（load_skill）、平台工具向导、受信任的 MCP 服务
        client, model, systemPrompt: systemInstruction, messages, tools: definitions(), maxSteps: MAX_STEPS,
        builtins: ['calculate'], // 频道里没有任务清单和选项卡片，只给精确计算（日期、工作日）
        // 微信一次性发送最终正文：工具未落库前不输出“已记录”等可能误导的中间文本。
        write: event => (event.type === 'delta' ? (isWeChat ? undefined : onDelta?.(event.delta)) : onEvent?.(event)),
        signal, maxOutputTokens, temperature, task: String(ctx.userText || messages.at(-1)?.content || ''), callIdPrefix: 'followup',
        executeCall: async call => {
            const outcome = await execute(ctx, call.name, call.args, calendar);
            if (outcome.event) events.push(outcome.event);
            return outcome;
        },
        // 模型/网关不支持函数调用：退回普通回复，跟进任务不可用但对话照常
        toolsUnsupported: () => (isWeChat && wantsFollowup
            ? { text: '当前模型不支持跟进工具，尚未保存或修改任务。请管理员切换到支持工具调用的模型后重试。' }
            : { note: '（当前模型不支持工具调用，跟进任务暂不可保存；如用户要求记录任务，请说明需要管理员切换支持函数调用的模型。）' })
    });
    let text = result.text || '';
    if (isWeChat && wantsFollowup && !events.length && /已(?:经)?[^。\n]{0,12}(?:记录|创建|保存|更新|暂停|恢复|关闭|取消)|(?:created|saved|updated)\s+(?:the\s+)?task/i.test(text)) {
        text = '尚未通过跟进工具保存或修改任务。请补充任务标题、要记录的进展或需要执行的操作后重试；工作区中的任务记录才是实际状态。';
    }
    if (isWeChat) onDelta?.(text);
    return { text, usage: result.usage, toolLog: result.toolLog, events, ...(result.toolsUnsupported ? { toolsUnsupported: true } : {}) };
}

module.exports = { definitions, buildPrompt, execute, runTurn, URGENCY_LABEL, STATUS_LABEL, assigneeText, formatTime };
