// 首页 Dragon Claw 智能体：落地页（问候 + 输入框 + 工具推荐轮播）与对话视图。
// - 工具推荐来自首页工具卡片（js/home/workspace.js 的 HomeWorkspace.getTools），点击后本地生成介绍，不请求模型；
// - 自由对话复用全局助手（js/shared/ai-assistant.js）的流式请求、Markdown 与依据渲染，
//   以 agent=dragon-claw-home 调用 /api/ai/chat，后端据此切换为不限领域的全能智能体人设。
(function () {
    'use strict';

    const TEXT = {
        'zh-CN': {
            messageExpand: '展开全文', messageCollapse: '收起全文',
            ctxCompacted: '上下文已压缩，下次回复后更新占用',
            slashCompact: '压缩当前对话上下文，保留完整历史', compactRunning: '正在压缩上下文…', compactEmpty: '先开始一段对话，再压缩上下文', compactSmall: '上下文已较精简，无需压缩', compactDone: '上下文已压缩，完整历史和工具记录仍保留', compactFailed: '压缩失败，未清除历史记录',
            slashSchedule: '定时或延时执行一条指令（不带参数查看任务）', slashPlan: '先出步骤计划，确认后再执行', slashBtw: '顺便问一句，不打断、不写入当前对话',
            scheduleTitle: '定时任务', scheduleEmpty: '还没有定时任务', scheduleHint: '新建：/schedule 时间 指令，例如「/schedule 明天 9:00 汇总昨天的告警」「/schedule 每个工作日 9:30 看一下待办」「/schedule 30分钟后 提醒我开会」', scheduleCreated: '已预约 · {when}：{text}', scheduleCreatedRecurring: '已预约 · {rule}，下次 {when}：{text}', scheduleFailed: '预约失败', scheduleNext: '下次 {time}', scheduleLast: '上次 {time}', scheduleCancel: '取消', scheduleCancelled: '已取消定时任务', scheduleOpen: '打开对话', scheduleViewAll: '查看定时任务', scheduleOnce: '一次性', scheduleStatus_active: '等待执行', scheduleStatus_running: '执行中', scheduleStatus_done: '已完成', scheduleStatus_cancelled: '已取消', scheduleStatus_failed: '失败', scheduleRunDone: '⏰ 定时任务已执行：{text}', scheduleRunFailed: '⏰ 定时任务执行失败：{text}', scheduleRuns: '已执行 {count} 次', scheduleLoadFailed: '定时任务加载失败',
            planNeedTask: '请在 /plan 后写上要做的事', planPrompt: '请先为下面的任务制定（或根据我的意见修改上一版）执行计划，暂时不要执行：\n- 用编号列出步骤，每步写清要做什么、会动到哪些文件或数据、怎么确认做好了；\n- 需要我先决定的问题单独列出；\n- 可以只读查看必要的信息，但不要修改文件、执行命令或产生任何副作用；\n- 计划写完就停，等我确认后再执行。\n\n任务：{task}', planExecute: '执行计划', planRevise: '修改计划', planRevisePrefix: '/plan 调整：', planGo: '计划已确认，请按上面的计划逐步执行，每完成一步简要说明结果；遇到计划外的情况先停下来问我。', planGoShown: '✅ 按计划执行',
            btwTitle: '顺便问', btwBadge: '不计入当前对话', btwNeedQuestion: '请在 /btw 后写上问题', btwClose: '关闭', btwFailed: '回答失败', btwPending: '（主对话里我刚问了：{text}，回复还在生成）',
            scheduleSearch: '搜索任务指令', scheduleAll: '全部状态', scheduleNoMatch: '没有匹配的任务', schedulePrev: '上一页', scheduleNextPage: '下一页', schedulePage: '第 {page} 页', scheduleRun: '立即执行', scheduleRunOnce: '执行一次', scheduleDelete: '删除', scheduleConfirm: '永久删除', scheduleKeep: '保留', scheduleStarted: '正在执行', scheduleRetry: '重试', scheduleActionFailed: '任务操作失败',
            scheduleNew: '新建定时任务', pushTo: '推送到', pushAdd: '+ 选择 WeLink/微信 的人或群（可选）', pushAddMore: '+ 添加', pushRemove: '移除', pushTitle: '推送到', pushSearch: '搜索名称或账号，支持拼音…', pushGroup: '群', pushUser: '联系人', pushSelected: '已选 {count} 个', pushHint: '执行完成后把结果推送给所选对象', pushDone: '完成', pushEmpty: '还没有可推送的对象（联系人需先与助理单聊过，群需在群里用过助理）', pushNoMatch: '没有匹配的对象', pushNoChannel: '还没有对接 WeLink 或微信', pushLimit: '最多选择 10 个对象', scheduleCreatedPush: '，完成后推送给 {names}', schedulePushTo: '推送给 {names}', schedulePushResult: '上次推送：成功 {sent}，失败 {failed}',
            datacomTitle: '数通协议专家', datacomDescription: '协议图解 · 交互实验 · 视频讲解',
            badge: '全能智能体', newChat: '新对话', history: '历史', browser: '浏览器', terminal: '终端', moreActions: '更多操作', agentRadar: '智能体雷达', attach: '添加附件（Excel、CSV、Word、PPT、文本等，单个不超过 20MB）', attachLabel: '附件', attachUploading: '上传中…', attachFailed: '上传失败', attachRemove: '移除', attachTooMany: '一次最多 5 个附件', attachPending: '附件还在上传，请稍候', attachDrop: '松开即可添加附件', exportLog: '导出日志', exportLogEmpty: '当前对话还没有保存的记录，发送一条消息后再导出', exportLogDone: '对话日志已导出', exportLogFailed: '导出失败', exportLogBusy: '回复完成后再导出，日志才完整', exportMenu: '导出方式', exportHtml: '网页快照（HTML）', exportHtmlDesc: '最近 {days} 天、最多 {count} 条消息；与聊天界面一致，含表格、图片和文件，可直接转发', exportJson: '研发日志（JSON）', exportJsonDesc: '完整的工具过程与模型配置，便于研发定位问题', exportAgentJsonDesc: '当前 Agent 的可读取消息、附件信息与会话状态，最多 200 条', exportAgentHtmlDesc: '当前已加载的 Agent 对话快照，含图片、附件和静态预览，最多 200 条消息', exportHtmlWorking: '正在打包网页快照…', exportHtmlDone: '网页快照已导出', exportHtmlSkipped: '网页快照已导出，{count} 个大文件未打包',
            chatToday: '今天', chatYesterday: '昨天', chatWeek: '7 天内', chatMonth: '30 天内', chatOlder: '更早', chatEmpty: '还没有对话，发一条消息开始吧', chatNoMatch: '没有匹配的对话', chatLoadFailed: '历史对话加载失败', chatRetry: '重试', chatBusy: '正在回复中，请先停止当前回复再切换对话', chatBgDone: '「{title}」已回复完成', chatCount: '{count} 条', chatFolderTitle: '本地目录：{root}', chatRunning: '正在回答', chatDelete: '删除对话', chatDeleteConfirm: '删除「{title}」及其聊天记录？此操作无法撤销。', chatDeleteFailed: '删除失败，请稍后重试', chatDeleted: '对话已删除', chatLeaveShared: '退出并移除', chatLeaveSharedConfirm: '删除「{title}」将退出该共享对话并从你的列表移除，但不会影响发起者和其他成员的记录。确定退出并移除？', chatLeftShared: '已退出共享对话', chatDeleteSharedOwnerConfirm: '你是「{title}」的共享发起者。删除原对话后将同时停止共享，并从所有成员的共享列表中收回。确定删除？', chatDeletedSharedOwner: '已删除对话并停止共享',
            activityThinking: '正在思考…', activityCompacting: '上下文快满了，正在把较早内容整理成摘要…', autoCompactDone: '已自动压缩上下文：较早的 {count} 条记录整理成摘要（约 {before} → {after} tokens），完整过程仍保留在会话档案中', autoCompactFailed: '自动压缩没有成功（{error}），改为移出较早的轮次', thinkLabel: '思考过程', thinkDone: '已思考', thinkPhase_ponder: '构思', thinkPhase_plan: '规划', thinkPhase_search: '检索', thinkPhase_analyze: '分析', thinkPhase_calc: '计算', thinkPhase_verify: '核对', thinkPhase_code: '推敲代码', thinkPhase_conclude: '归纳', activityTool: '正在{tool}…', activityOrganizing: '正在整理结果…', activityResponding: '正在生成回复…', activityApproval: '等待你的批准…',
            resumeDismiss: '关闭此提示', resumeTitle: '继续上次对话', resumeMeta: '{time} · {count} 条消息', resumeAction: '继续对话', resumeBanner: '已恢复上次对话 · {time}', resumeDivider: '以上是历史记录，继续输入即可接着聊', resumeFailed: '上次对话加载失败，请稍后再试', toolOutput: '查看输出', toolArtifact: '完整结果（{lines} 行）', toolInterrupted: '未完成', toolFoldSteps: '已执行 {count} 个步骤', toolFoldStep: '第 {n} 步', toolFoldFailed: '{count} 个失败', toolOutputLoading: '正在加载输出…', toolOutputFailed: '输出加载失败，收起后再展开可重试。', sessionTitle: '历史会话', sessionSearch: '搜索会话内容…', sessionEmpty: '还没有历史会话', sessionNoMatch: '没有匹配的会话', sessionLoading: '正在加载…', sessionMeta: '{time} · {count} 条消息', sessionArchived: '已归档', sessionCurrent: '当前', sessionHint: '↑↓ 选择 · Enter 打开 · Esc 关闭', sessionLoadFailed: '历史会话加载失败，请稍后再试', sessionRetryReason: '第 {count} 次重试失败：{reason}', sessionErrorReasonLabel: '失败原因：{reason}', sessionErrorToggle: '查看原始请求与响应报错', sessionEmptyReason: '会话接口返回成功，但消息列表为空（items=0，live=false）', sessionSyncFailedPrefix: '共享对话同步失败（{sync}）', sessionNetworkError: '网络请求失败（{message}）', sessionInvalidJson: '响应不是合法 JSON（{message}）', slashSession: '查看并恢复历史会话', slashNew: '开始新对话', slashHint: '↑↓ 选择 · Enter 执行 · Tab 补全', recallTitle: '最近的问题', recallHint: '↑↓ 选择 · Enter 填入 · Esc 关闭', resumeDirMissing: '上次的目录「{name}」无法打开，对话已恢复，请重新选择目录', externalTag: '外部', commandTag: '命令', commandChangeHint: '由智能体执行的命令产生的改动，可撤销', riskTitle: '此命令可能访问工作目录之外或敏感文件，当前审批模式需要你确认', revertConflictTitle: '文件已被再次修改', revertConflictMessage: '{path} 在这次改动之后又被修改过（手动或其他程序）。撤销会把文件恢复到改动前，后续修改将一起丢失。', revertConflictConfirm: '仍然撤销', binaryChange: '二进制', binaryChangeHint: '二进制文件（如数据库、图片）内容有变化，没有可比较的文本行', externalChange: '工作区里的其他改动（手动或其他程序修改），可查看差异，不能在这里撤销', backToTools: '浏览工具', browseTools: '浏览全部工具',
            tagline: '我是 Dragon Claw，你的全能智能体。问我任何问题，或者让我带你用好平台里的工具。',
            hint: 'Enter 发送 · Shift + Enter 换行', placeholder: '有什么我可以帮你？',
            send: '发送', stop: '停止生成', you: '你',
            greetEarly: '夜深了', greetMorning: '早上好', greetNoon: '中午好', greetAfternoon: '下午好', greetEvening: '晚上好',
            spotFrequent: '你常用的', spotRandom: '随手推荐', spotAsk: '想感受一下「{name}」吗？',
            spotGo: '带我看看', spotOpen: '直接打开', spotGem: '隐藏小功能', spotGemAsk: '发现一个小功能：「{name}」', spotGemOpen: '去试试', introWhere: '在哪里找到它：', spotMore: '也可以试试', spotPrev: '上一个', spotNext: '下一个', spotDismiss: '关闭推荐，本次登录不再显示',
            tryTool: '想体验一下「{name}」', introCan: '它能帮你做什么', introGroup: '分类：{group}', introUpdated: '{time}更新',
            introOpen: '打开 {name}', introAskLogic: '讲讲它的实现逻辑', introAskHow: '怎么上手使用？',
            introFooter: '点下面的按钮就能直接使用；想了解实现细节或使用技巧，也可以继续问我。',
            askLogic: '请结合项目源码，解释「{name}」（{href}）的实现逻辑、主要处理流程和关键文件。',
            askHow: '「{name}」（{href}）应该怎么上手使用？请给出具体操作步骤和注意事项。',
            promptLogic: '解释「{name}」的代码逻辑', promptMetrics: '本月哪些指标还没达标？',
            promptMail: '帮我写一封礼貌的催办提醒邮件', promptCode: '用 Python 写一个 Excel 去重脚本',
            stopped: '已停止生成', copy: '复制', copied: '已复制', speak: '朗读', speakTitle: '朗读（右键切换音色）', speakLoading: '正在合成语音…', speakStop: '停止朗读', speakEmpty: '这条消息没有可朗读的文本', speakFailed: '语音朗读失败，请稍后重试', speakVoiceTitle: 'Fish Audio 朗读音色', speakVoiceSwitched: '朗读音色已切换为「{name}」', fork: '从此分支新对话', forking: '正在创建分支对话…', forked: '已从此处分支出新对话', forkFailed: '创建分支对话失败', voteUp: '赞同这条回答', voteDown: '踩一下这条回答', votedUp: '已赞同', votedDown: '已记录你的反馈', voteReasonPrompt: '哪方面不满意？', voteReasonSaved: '已记录原因', voteReasonReport: '附日志提交问题', voteReasonClose: '收起', reasonOffTopic: '答非所问', reasonInaccurate: '数据/事实不准', reasonToolFailed: '执行/工具失败', reasonIncomplete: '回答不完整', reasonSlowFormat: '太慢/格式乱', justNow: '刚刚', minAgo: '{n}分钟前', hourAgo: '{n}小时前', dayAgo: '{n}天前', monthAgo: '{n}个月前', yearAgo: '{n}年前', sidebarNow: '刚刚', feedback: '问题反馈', feedbackCollecting: '正在收集本对话的研发日志…', feedbackNoLog: '研发日志没有收集到（{error}），描述问题后仍可提交', feedbackUnavailable: '意见反馈组件还没加载好，请刷新页面后重试', feedbackPlaceholder: '描述你遇到的问题，例如哪里答错了、期望是什么（本对话的研发日志已自动附上）', retry: '重新发送', skillPickDir: '选择工作目录', usageText: '输入 {input} · 输出 {output} tokens', speedTitle: '生成速度（每秒 token）：最低 {min} / 平均 {avg} / 最高 {max}，共 {rounds} 轮模型调用，首字 {ttft} 秒', speedEstimated: '（部分轮次的 token 数为估算）', speedRounds: '{n} 轮', usageTitle: '本次回复消耗：输入 {input} tokens，输出 {output} tokens', historyMore: '加载更早的消息', historyLoading: '正在加载更早的消息…', historyFailed: '加载失败，点击重试', unavailable: '智能体组件尚未加载，请稍后重试或刷新页面。',
            modelLabel: '选择模型', modelMenuTitle: '模型', modelMenuHint: '切换后从下一条消息开始生效',
            modelDefault: '默认模型', modelNextMessage: '已切换到 {name}，从下一条消息开始生效',
            modelSwitched: '已切换到 {name}', modelCurrent: '当前模型：{name}',
            // 工作区（本地目录上下文）
            workspace: '工作区', panelTitle: '工作区', envTitle: '环境', contextTitle: '上下文', changesTitle: '更改',
            chooseDir: '选择本地目录', chooseDirShort: '选择本地目录作为上下文', chooseDirHint: '让 Dragon Claw 读取、搜索并修改该目录下的文件，可执行命令。',
            useLastDir: '继续使用 {name}', changeDir: '更换', clearDir: '不使用工作区',
            pickerHelp: '输入路径即可联想子目录；清空输入框查看家目录与根目录。↑↓ 选择，Tab 补全，Enter 确认。',
            typedPathPlaceholder: '例如 ~/Projects/my-app 或 /Volumes/…', pickerEmptyHint: '从家目录或根目录开始，也可以直接粘贴完整路径',
            teamPickerHelp: '可直接确认默认工作目录（~ 为你的工作区根目录），也可以输入子目录路径或清空输入框来浏览团队工作空间。',
            teamPathPlaceholder: '例如 ~/项目', teamPickerEmptyHint: '请选择团队工作空间内的目录',
            accountDirectoryLoading: '正在准备账号工作目录…', accountDirectoryFailed: '无法准备账号工作目录，请选择已有目录。',
            accountDirectoryConflict: '账号同名路径已被占用，请选择其他目录。',
            selectThisDir: '选择此目录', showHidden: '显示隐藏目录', noMatches: '没有匹配的子目录', noPermission: '没有权限读取该目录',
            dirReady: '目录存在，可以选择', notDir: '这是文件，不是目录', dirNotFound: '目录不存在，继续输入或从联想中选择',
            groupHome: '家目录', groupRoot: '根目录', recentDirs: '最近使用', workspaceReady: '已切换到工作区 {name}',
            branch: '分支', noBranch: '非 Git 仓库', permission: '权限模式',
            modeAsk: '请求批准', modeAskDesc: '写入、删除、重命名和命令都先征求你的同意', modeAuto: '自动批准', modeAutoDesc: '读写文件自动执行；删除、重命名和命令仍需确认', modeFull: '完全访问', modeFullDesc: '全部自动执行，不再询问；命令以本机账号权限运行，不限于工作目录', readOnlyMode: '只读', readOnlyDesc: '当前账号不是管理员：可以查看和搜索文件，不能修改、删除、重命名或执行命令',
            modeChanged: '权限模式已切换为「{mode}」', approvalTitle: 'Dragon Claw 请求：{tool}', allow: '允许', deny: '拒绝', alwaysAllow: '本次会话总是允许',
            approved: '已允许', approvedAlways: '已允许（本次会话不再询问）', dangerTitle: '危险操作：{labels}（完全访问下也会询问）', dangerNever: '不再询问此类', dangerScope: '不再询问的范围', scope_session: '本对话', scope_workspace: '这个工作目录', scope_global: '永久（含频道）', approvedDanger: '已允许，{scope}不再询问此类', subRunning: '调研中', subDone: '已完成', subFailed: '失败', subStopped: '已中断', subWaiting: '正在出发…', subTools: '{count} 次工具', subTokens: '{count} tokens', subMore: '…还有 {count} 次更早的调用', subTask: '任务说明', subToolsTitle: '工具调用', subResult: '结论', subGroup: '派出 {count} 个子智能体', subGroupRunning: '{count} 个正在调研', subGroupDone: '全部回来了', subDefaultName: '子智能体', tool_task: '子智能体', continueTitle: '上一轮没有做完', continueHint: '服务重启或异常退出时中断了，已完成的步骤都保存着', continueAction: '继续执行', rewindAction: '回退到这一轮之前', rewindFiles: '{count} 个文件', rewindTitle: '把这一轮及之后改过的 {count} 个以上文件恢复成这一轮开始前的样子', rewindConfirmTitle: '回退到这一轮之前？', rewindConfirm: '这一轮改过的文件会恢复成这一轮开始前的样子：', rewindConfirmLater: '这一轮以及之后 {count} 轮改过的文件，都会恢复成这一轮开始前的样子，之后的改动会一起丢掉：', rewindMoreFiles: '…等另外 {count} 个文件', rewindDone: '已回退 {count} 个文件', rewindSkipped: '{count} 个文件没有快照，未能恢复', continuePrompt: '继续完成上一轮被中断的任务：先核实那些没有结果的操作的实际状态，已经完成的写入不要重复，再接着做剩下的步骤。', denied: '已拒绝', approvalTimeout: '审批超时，未执行', approvalAborted: '任务已中止', inDir: '目录：', recursive: '递归删除',
            tool_list_directory: '列出目录', tool_save_skill: '保存技能', tool_read_skill: '读取技能', tool_publish_html_tool: '发布自定义工具', tool_send_notification: '发送通知', tool_find_platform_tools: '查找平台工具', tool_read_tool_guide: '工具说明', tool_search_my_conversations: '搜索历史对话', tool_read_my_conversation: '读取历史对话', tool_read_file: '读取文件', tool_search: '搜索', tool_list_databases: '列出数据库', tool_database_schema: '查看数据库结构', tool_read_database_table: '读取业务表', tool_insert_database_row: '新增业务数据', tool_update_database_rows: '更新业务数据', tool_delete_database_rows: '删除业务数据', tool_write_file: '写入文件', tool_edit_file: '编辑文件', tool_delete_path: '删除', tool_rename_path: '移动/重命名', tool_run_command: '执行命令', tool_welink_list_targets: '查看 WeLink 联系人', tool_welink_send_message: '发送 WeLink 消息', tool_welink_query: 'WeLink 查询', tool_welink_action: 'WeLink 操作', tool_netcare_tables: 'NetCare 找表', tool_netcare_describe: 'NetCare 表结构', tool_netcare_query: 'NetCare 查询', tool_netcare_sql: 'NetCare SQL', tool_tool_search: '加载工具', tool_ops_overview: '查看运营概况', tool_ops_list_targets: '查看可推送对象', tool_ops_save_group: '保存运营群组', tool_ops_list_presets: '查看运营模板', tool_ops_remove_group: '取消运营群组', tool_ops_save_plan: '保存运营计划', tool_ops_delete_plan: '删除运营计划', tool_ops_preview: '生成运营草稿', tool_ops_test_send: '运营测试推送', tool_ops_update_draft: '修改运营草稿', tool_ops_send_draft: '推送运营草稿', tool_ops_discard_draft: '作废运营草稿', tool_ops_list_runs: '查看推送记录', tool_ops_materials: '查看运营素材', tool_ops_save_settings: '保存运营规范', tool_load_skill: '加载技能', tool_calculate: '计算', tool_read_document: '读取文档', tool_query_data: '表格查询', tool_diff_files: '比较差异', tool_multi_edit: '批量修改', tool_zip_files: '打包', tool_inspect_zip: '查看压缩包', tool_unzip_file: '解压', tool_memory: '长期记忆', tool_view_image: '看图', tool_generate_image: '生成图片', tool_generate_video: '生成视频', tool_browser_navigate: '打开网页', tool_browser_snapshot: '读取网页', tool_browser_click: '点击网页', tool_browser_type: '网页输入', tool_browser_login: '保险箱登录', tool_browser_scroll: '滚动网页', tool_browser_wait: '等待网页', tool_browser_network: '网络请求', tool_browser_network_body: '请求内容', tool_browser_console: '网页控制台', tool_browser_screenshot: '网页截图', tool_browser_tabs: '浏览器标签页', tool_browser_evaluate: '网页脚本', todoTitle: '任务清单', questionHint: '点选一个回答，或直接在输入框里回复', approvalCommand: '查看完整命令',
            ctxUsed: '已使用 {percent}%', ctxMessages: '对话消息', ctxToolResults: '工具结果', ctxDirectory: '目录上下文', ctxSystem: '系统提示', ctxSkills: 'Skill', ctxTools: '工具定义', ctxReserve: '压缩预留', ctxFree: '剩余空间', ctxCache: '缓存命中 {percent}% · {tokens}', ctxCacheNone: '本次未命中缓存', ctxDeferredTools: '已加载 {loaded} 个工具，另有 {count} 个按需加载（约 {tokens}，未计入）', ctxWindowConfigured: '窗口来自模型配置', ctxWindowModel: '窗口按模型名自动识别，可在 AI 模型配置中填写准确值',
            ctxEmpty: '发送第一条消息后显示上下文占用', ctxNoWorkspace: '选择目录后，这里显示上下文占用明细', ctxSourceProvider: '以模型返回的实际用量为准，分项按估算比例折算', ctxSourceEstimate: '按字符数估算（约 3.5 字符 / Token）',
            filePreview: '预览', fileCode: '代码', fileExpand: '放大', fileCollapse: '还原', fileDownload: '下载', fileLoading: '正在读取文件…', fileLines: '{count} 行', fileSandboxHint: '预览在隔离沙箱中运行，无法访问平台登录信息；同目录的相对资源不会加载', fileShowHint: '查看 {path}', noChanges: '本次会话尚未修改文件', changesShowMore: '展开其余 {count} 个更改', changesShowLess: '收起多余更改', viewDiff: '查看差异', revert: '撤销', reverted: '已撤销 {path}', diffEmpty: '（无文本差异）', createPr: '创建 PR',
            prChecking: '正在检查 git 与 gh…', prNoSession: '会话已过期，请重新发送一条消息后再创建 PR', prNoGit: '未找到 git，无法创建 PR', prNotGit: '当前目录不是 Git 仓库，无法创建 PR', prNoGh: '未检测到 GitHub CLI（gh）。请先安装：https://cli.github.com，再执行 gh auth login', prGhNotAuthed: 'gh 尚未登录，请先在终端执行 gh auth login', prNoRemote: '仓库没有 origin 远程，无法推送', prNoChanges: '本次会话没有可提交的改动',
            prFormTitle: '创建 Pull Request', prTitleLabel: '标题', prTitlePlaceholder: '例如：修复 README 首行', prBodyLabel: '说明（可选）', prBodyPlaceholder: '默认列出本次会话改动的文件', prBranchLabel: '新分支', prBaseBranch: '当前分支 {branch}', prFilesHint: '将只提交本次会话改动的 {count} 个文件', prSubmit: '开始创建', prCancel: '取消',
            prStepBranch: '新建分支', prStepAdd: '暂存本会话改动', prStepCommit: '提交', prStepPush: '推送到 origin', prStepCreate: '调用 gh pr create',
            prRunning: '正在创建 PR…', prDone: 'PR 已创建', prOpen: '打开 PR', prFailedAt: '「{step}」失败，流程已停止', prDeniedAt: '「{step}」被拒绝，流程已停止', prAborted: '创建 PR 已中止', prRetry: '重试', prClose: '关闭',
            tool_list_uiv_scripts: '查找抓取脚本', tool_read_uiv_script: '读取抓取脚本', tool_save_uiv_script: '保存抓取脚本', tool_delete_uiv_script: '删除抓取脚本',
            tool_list_uiv_categories: '查看脚本分类与站点', tool_move_uiv_script: '移动脚本分类', tool_manage_uiv_category: '管理脚本分类',
            tool_workspace_choice: '工作区确认',
            workspaceChoiceTitle: '需要工作区才能使用 {skills}',
            workspaceChoiceDesc: '该技能需要访问目录或执行本地命令。请选择一个工作目录，或使用临时工作区（{hours}小时后自动删除）。',
            workspaceChoicePick: '选择工作区',
            workspaceChoiceTemp: '临时分配工作区（{hours}小时后删除）',
            workspaceChoiceCancel: '取消',
            workspaceSelected: '已选择工作区：{path}',
            workspaceTempAllocated: '已分配临时工作区（{hours}小时后自动删除）',
            workspaceChoiceCancelled: '已取消',
            categoryPinned: '置顶', categoryShared: '共享对话', categoryTasks: '任务', categorySpaces: '空间', newChatInWorkspace: '新建任务',
            archivedViewBanner: '正在查看已归档对话', archivedExit: '返回', archivedBadge: '已归档', chatArchivedEmpty: '暂无已归档对话',
            workspaceDisabled: '工作区仅在本机或管理员账号下可用'
        },
        'en-US': {
            messageExpand: 'Show more', messageCollapse: 'Show less',
            categoryPinned: 'Pinned', categoryShared: 'Shared', categoryTasks: 'Tasks', categorySpaces: 'Workspaces', newChatInWorkspace: 'New task',
            archivedViewBanner: 'Viewing archived chats', archivedExit: 'Back', archivedBadge: 'Archived', chatArchivedEmpty: 'No archived chats',
            ctxCompacted: 'Context compacted. Usage updates after the next reply.',
            slashCompact: 'Compact context while keeping the full history', compactRunning: 'Compacting context…', compactEmpty: 'Start a conversation before compacting its context', compactSmall: 'The context is already compact', compactDone: 'Context compacted. Full chat and tool history kept.', compactFailed: 'Could not compact context. History was not deleted.',
            slashSchedule: 'Run an instruction later or on a schedule (no args: list tasks)', slashPlan: 'Draft a step plan first, run it after you confirm', slashBtw: 'Quick side question that stays out of this chat',
            scheduleTitle: 'Scheduled tasks', scheduleEmpty: 'No scheduled tasks yet', scheduleHint: 'Create: /schedule <time> <instruction>, e.g. "/schedule tomorrow 9:00 summarize yesterday\'s alerts", "/schedule weekdays 9:30 check my todos", "/schedule 30m remind me of the meeting"', scheduleCreated: 'Scheduled · {when}: {text}', scheduleCreatedRecurring: 'Scheduled · {rule}, next {when}: {text}', scheduleFailed: 'Could not schedule', scheduleNext: 'Next {time}', scheduleLast: 'Last {time}', scheduleCancel: 'Cancel', scheduleCancelled: 'Scheduled task cancelled', scheduleOpen: 'Open chat', scheduleViewAll: 'View scheduled tasks', scheduleOnce: 'One-time', scheduleStatus_active: 'Waiting', scheduleStatus_running: 'Running', scheduleStatus_done: 'Done', scheduleStatus_cancelled: 'Cancelled', scheduleStatus_failed: 'Failed', scheduleRunDone: '⏰ Scheduled task ran: {text}', scheduleRunFailed: '⏰ Scheduled task failed: {text}', scheduleRuns: 'Ran {count} times', scheduleLoadFailed: 'Could not load scheduled tasks',
            planNeedTask: 'Add the task after /plan', planPrompt: 'Before doing anything, write (or revise per my feedback) a plan for the task below. Do not execute it yet:\n- Number the steps; for each, say what you will do, which files or data it touches, and how to verify it;\n- List any decisions I need to make first;\n- You may read what you need, but do not modify files, run commands, or cause side effects;\n- Stop after the plan and wait for my confirmation.\n\nTask: {task}', planExecute: 'Run plan', planRevise: 'Revise plan', planRevisePrefix: '/plan Revise: ', planGo: 'Plan confirmed. Execute it step by step, briefly reporting each step; if something falls outside the plan, stop and ask me first.', planGoShown: '✅ Run the plan',
            btwTitle: 'By the way', btwBadge: 'Not added to this chat', btwNeedQuestion: 'Add a question after /btw', btwClose: 'Close', btwFailed: 'Could not answer', btwPending: '(In the main chat I just asked: {text}; the reply is still coming)',
            scheduleSearch: 'Search instructions', scheduleAll: 'All statuses', scheduleNoMatch: 'No matching tasks', schedulePrev: 'Previous', scheduleNextPage: 'Next', schedulePage: 'Page {page}', scheduleRun: 'Run now', scheduleRunOnce: 'Run once', scheduleDelete: 'Delete', scheduleConfirm: 'Delete permanently', scheduleKeep: 'Keep', scheduleStarted: 'Running', scheduleRetry: 'Retry', scheduleActionFailed: 'Task action failed',
            scheduleNew: 'New task', pushTo: 'Push to', pushAdd: '+ Pick WeLink/WeChat people or groups (optional)', pushAddMore: '+ Add', pushRemove: 'Remove', pushTitle: 'Push to', pushSearch: 'Search name or account (pinyin works)…', pushGroup: ' group', pushUser: ' contact', pushSelected: '{count} selected', pushHint: 'The result is pushed to them after it runs', pushDone: 'Done', pushEmpty: 'Nobody can be pushed to yet (contacts must chat with the assistant first; groups must have used it)', pushNoMatch: 'No matches', pushNoChannel: 'WeLink or WeChat is not connected yet', pushLimit: 'Pick up to 10', scheduleCreatedPush: ', then push to {names}', schedulePushTo: 'Push to {names}', schedulePushResult: 'Last push: {sent} sent, {failed} failed',
            datacomTitle: 'Datacom Protocol Expert', datacomDescription: 'Visual guides · Interactive labs · Videos',
            badge: 'All-round agent', newChat: 'New chat', history: 'History', browser: 'Browser', terminal: 'Terminal', moreActions: 'More actions', agentRadar: 'Agent radar', attach: 'Attach files (Excel, CSV, Word, PowerPoint, text…, up to 20 MB each)', attachLabel: 'Attachments', attachUploading: 'Uploading…', attachFailed: 'Upload failed', attachRemove: 'Remove', attachTooMany: 'Up to 5 attachments at a time', attachPending: 'Attachments are still uploading', attachDrop: 'Drop to attach', exportLog: 'Export log', exportLogEmpty: 'Nothing saved in this chat yet. Send a message first.', exportLogDone: 'Chat log exported', exportLogFailed: 'Export failed', exportLogBusy: 'Export after the reply finishes so the log is complete', exportMenu: 'Export as', exportHtml: 'Web page (HTML)', exportHtmlDesc: 'Last {days} days, up to {count} messages. Looks like this chat, with tables, images and files', exportJson: 'Debug log (JSON)', exportJsonDesc: 'Full tool steps and model settings for troubleshooting', exportAgentJsonDesc: 'Available agent messages, attachment metadata and session status, up to 200 messages', exportAgentHtmlDesc: 'Snapshot of the loaded agent conversation, with images, files and static previews, up to 200 messages', exportHtmlWorking: 'Packing the web page…', exportHtmlDone: 'Web page exported', exportHtmlSkipped: 'Web page exported; {count} large file(s) left out',
            chatToday: 'Today', chatYesterday: 'Yesterday', chatWeek: 'Previous 7 days', chatMonth: 'Previous 30 days', chatOlder: 'Older', chatEmpty: 'No chats yet. Send a message to start.', chatNoMatch: 'No matching chats', chatLoadFailed: 'Could not load chats', chatRetry: 'Retry', chatBusy: 'A reply is still being generated. Stop it before switching chats.', chatBgDone: '“{title}” has finished replying', chatCount: '{count}', chatFolderTitle: 'Local folder: {root}', chatRunning: 'Working', chatDelete: 'Delete chat', chatDeleteConfirm: 'Delete “{title}” and its messages? This cannot be undone.', chatDeleteFailed: 'Could not delete this chat. Try again later.', chatDeleted: 'Chat deleted', chatLeaveShared: 'Leave & remove', chatLeaveSharedConfirm: 'Deleting “{title}” will leave this shared conversation and remove it from your list without affecting the owner or other members. Continue?', chatLeftShared: 'Left the shared conversation', chatDeleteSharedOwnerConfirm: 'You own the shared conversation “{title}”. Deleting it will also stop sharing and revoke it from all members’ lists. Delete anyway?', chatDeletedSharedOwner: 'Chat deleted and sharing stopped',
            activityThinking: 'Thinking…', activityCompacting: 'Context is nearly full; summarizing earlier steps…', autoCompactDone: 'Context compacted automatically: {count} earlier entries were summarized (about {before} → {after} tokens). The full record stays in the session archive.', autoCompactFailed: 'Automatic compaction failed ({error}); dropping the earliest turns instead', thinkLabel: 'Thinking', thinkDone: 'Thought for', thinkPhase_ponder: 'Pondering', thinkPhase_plan: 'Planning', thinkPhase_search: 'Searching', thinkPhase_analyze: 'Analyzing', thinkPhase_calc: 'Calculating', thinkPhase_verify: 'Verifying', thinkPhase_code: 'Coding', thinkPhase_conclude: 'Concluding', activityTool: 'Working: {tool}…', activityOrganizing: 'Putting results together…', activityResponding: 'Composing a reply…', activityApproval: 'Waiting for your approval…',
            resumeDismiss: 'Dismiss this reminder', resumeTitle: 'Continue last chat', resumeMeta: '{time} · {count} messages', resumeAction: 'Continue', resumeBanner: 'Resumed your last chat · {time}', resumeDivider: 'Earlier messages above. Keep typing to continue.', resumeFailed: 'Could not load the last chat. Try again later.', toolOutput: 'Show output', toolArtifact: 'Full result ({lines} lines)', toolInterrupted: 'Not finished', toolFoldSteps: '{count} steps', toolFoldStep: 'Step {n}', toolFoldFailed: '{count} failed', toolOutputLoading: 'Loading output…', toolOutputFailed: 'Could not load the output. Collapse and expand to retry.', sessionTitle: 'Chat history', sessionSearch: 'Search conversations…', sessionEmpty: 'No previous chats yet', sessionNoMatch: 'No matching chats', sessionLoading: 'Loading…', sessionMeta: '{time} · {count} messages', sessionArchived: 'Archived', sessionCurrent: 'Current', sessionHint: '↑↓ to move · Enter to open · Esc to close', sessionLoadFailed: 'Could not load chat history. Try again later.', sessionRetryReason: 'Retry #{count} failed: {reason}', sessionErrorReasonLabel: 'Reason: {reason}', sessionErrorToggle: 'View raw request & response error', sessionEmptyReason: 'Session endpoint succeeded, but returned no messages (items=0, live=false)', sessionSyncFailedPrefix: 'Shared conversation sync failed ({sync})', sessionNetworkError: 'Network request failed ({message})', sessionInvalidJson: 'Response is not valid JSON ({message})', slashSession: 'Browse and resume previous chats', slashNew: 'Start a new chat', slashHint: '↑↓ to choose · Enter to run · Tab to complete', recallTitle: 'Recent questions', recallHint: '↑↓ to choose · Enter to fill in · Esc to close', resumeDirMissing: 'The previous folder "{name}" could not be opened. The chat is restored; choose a folder again.', externalTag: 'External', commandTag: 'Command', commandChangeHint: 'Changed by a command the agent ran; can be undone', riskTitle: 'This command may reach outside the folder or touch sensitive files; your current approval mode requires confirmation', revertConflictTitle: 'File changed again', revertConflictMessage: '{path} was modified again after this change (by hand or another program). Undoing restores the earlier version and discards those later edits.', revertConflictConfirm: 'Undo anyway', binaryChange: 'Binary', binaryChangeHint: 'A binary file (such as a database or image) changed; there are no text lines to compare', externalChange: 'Other changes in the working tree (manual or by other programs). You can view the diff but not undo it here.', backToTools: 'Browse tools', browseTools: 'Browse all tools',
            tagline: 'I’m Dragon Claw, your all-round agent. Ask me anything, or let me show you around the tools on this platform.',
            hint: 'Enter to send · Shift + Enter for a new line', placeholder: 'How can I help you?',
            send: 'Send', stop: 'Stop generating', you: 'You',
            greetEarly: 'Working late', greetMorning: 'Good morning', greetNoon: 'Good afternoon', greetAfternoon: 'Good afternoon', greetEvening: 'Good evening',
            spotFrequent: 'Your frequent tool', spotRandom: 'Picked for you', spotAsk: 'Want to try “{name}”?',
            spotGo: 'Show me', spotOpen: 'Open it', spotGem: 'Hidden gem', spotGemAsk: 'Did you know about “{name}”?', spotGemOpen: 'Try it', introWhere: 'Where to find it:', spotMore: 'Or try', spotPrev: 'Previous', spotNext: 'Next', spotDismiss: 'Hide recommendations until you sign in again',
            tryTool: 'I’d like to try “{name}”', introCan: 'What it can do for you', introGroup: 'Category: {group}', introUpdated: 'updated {time}',
            introOpen: 'Open {name}', introAskLogic: 'Explain how it works', introAskHow: 'How do I get started?',
            introFooter: 'Use the button below to open it right away, or keep asking me about how it works.',
            askLogic: 'Using the project source code, explain how “{name}” ({href}) is implemented: its main flow and key files.',
            askHow: 'How do I get started with “{name}” ({href})? Give concrete steps and caveats.',
            promptLogic: 'Explain the code behind “{name}”', promptMetrics: 'Which metrics missed target this month?',
            promptMail: 'Draft a polite follow-up reminder email', promptCode: 'Write a Python script to dedupe an Excel file',
            stopped: 'Generation stopped', copy: 'Copy', copied: 'Copied', speak: 'Read aloud', speakTitle: 'Read aloud (right-click to switch voice)', speakLoading: 'Synthesizing voice…', speakStop: 'Stop reading', speakEmpty: 'No readable text in this message', speakFailed: 'Could not read aloud, please try again', speakVoiceTitle: 'Fish Audio voice', speakVoiceSwitched: 'Reading voice switched to "{name}"', fork: 'Branch from here', forking: 'Creating branch…', forked: 'Branched into a new conversation', forkFailed: 'Could not branch conversation', voteUp: 'Good response', voteDown: 'Bad response', votedUp: 'Marked helpful', votedDown: 'Feedback noted', voteReasonPrompt: 'What went wrong?', voteReasonSaved: 'Reason saved', voteReasonReport: 'Report with log', voteReasonClose: 'Dismiss', reasonOffTopic: 'Off-topic', reasonInaccurate: 'Inaccurate data', reasonToolFailed: 'Tool / run failed', reasonIncomplete: 'Incomplete', reasonSlowFormat: 'Slow / messy', justNow: 'just now', minAgo: '{n}m ago', hourAgo: '{n}h ago', dayAgo: '{n}d ago', monthAgo: '{n}mo ago', yearAgo: '{n}y ago', sidebarNow: 'now', feedback: 'Report a problem', feedbackCollecting: 'Collecting this chat\'s developer log…', feedbackNoLog: 'Could not collect the developer log ({error}); you can still describe the problem and submit', feedbackUnavailable: 'Feedback is still loading. Refresh the page and try again', feedbackPlaceholder: 'Describe the problem, e.g. what was wrong and what you expected (this chat\'s developer log is attached)', retry: 'Send again', skillPickDir: 'Choose a folder', usageText: 'In {input} · Out {output} tokens', speedTitle: 'Generation speed (tokens/s): min {min} / avg {avg} / max {max} over {rounds} model calls; first token {ttft}s', speedEstimated: ' (some token counts are estimated)', speedRounds: '{n} calls', usageTitle: 'This reply used {input} input tokens and {output} output tokens', historyMore: 'Load earlier messages', historyLoading: 'Loading earlier messages…', historyFailed: 'Could not load. Click to retry', unavailable: 'The agent is still loading. Please retry in a moment or refresh the page.',
            modelLabel: 'Choose model', modelMenuTitle: 'Model', modelMenuHint: 'Changes apply from your next message',
            modelDefault: 'Default model', modelNextMessage: 'Switched to {name}. Applies from your next message.',
            modelSwitched: 'Switched to {name}', modelCurrent: 'Current model: {name}',
            workspace: 'Workspace', panelTitle: 'Workspace', envTitle: 'Environment', contextTitle: 'Context', changesTitle: 'Changes',
            chooseDir: 'Choose a local directory', chooseDirShort: 'Use a local directory as context', chooseDirHint: 'Let Dragon Claw read, search and edit files in that directory and run commands.',
            useLastDir: 'Continue with {name}', changeDir: 'Change', clearDir: 'Stop using workspace',
            pickerHelp: 'Type a path to see matching subdirectories; clear the box to browse home and root. ↑↓ to move, Tab to complete, Enter to confirm.',
            typedPathPlaceholder: 'e.g. ~/Projects/my-app or /Volumes/…', pickerEmptyHint: 'Start from your home or root directory, or paste a full path',
            teamPickerHelp: 'Use the default folder, type a path, or clear the box to browse your team workspace.',
            teamPathPlaceholder: 'e.g. ~/projects', teamPickerEmptyHint: 'Choose a folder inside your team workspace',
            accountDirectoryLoading: 'Preparing your account folder…', accountDirectoryFailed: 'Could not prepare your account folder. Choose an existing folder.',
            accountDirectoryConflict: 'The account folder name is already in use. Choose another folder.',
            selectThisDir: 'Use this directory', showHidden: 'Show hidden directories', noMatches: 'No matching subdirectories', noPermission: 'No permission to read this directory',
            dirReady: 'Directory exists and can be selected', notDir: 'This is a file, not a directory', dirNotFound: 'Directory not found; keep typing or pick a suggestion',
            groupHome: 'Home', groupRoot: 'Root', recentDirs: 'Recent', workspaceReady: 'Workspace switched to {name}',
            branch: 'Branch', noBranch: 'Not a Git repository', permission: 'Permissions',
            modeAsk: 'Ask to approve', modeAskDesc: 'Writes, deletes, renames and commands always ask first', modeAuto: 'Auto approve', modeAutoDesc: 'Reads and writes run automatically; deletes, renames and commands still ask', modeFull: 'Full access', modeFullDesc: 'Everything runs without asking; commands run with this computer account\'s permissions, not limited to the folder', readOnlyMode: 'Read-only', readOnlyDesc: 'This account is not an administrator: you can view and search files, but not edit, delete, rename or run commands',
            modeChanged: 'Permission mode set to "{mode}"', approvalTitle: 'Dragon Claw wants to {tool}', allow: 'Allow', deny: 'Deny', alwaysAllow: 'Always allow this session',
            approved: 'Allowed', approvedAlways: 'Allowed (no more prompts this session)', dangerTitle: 'Dangerous action: {labels} (asked even with full access)', dangerNever: "Don't ask again", dangerScope: 'Where to stop asking', scope_session: 'This chat', scope_workspace: 'This folder', scope_global: 'Always (incl. channels)', approvedDanger: 'Allowed; no more prompts for this kind ({scope})', subRunning: 'Researching', subDone: 'Done', subFailed: 'Failed', subStopped: 'Stopped', subWaiting: 'Heading out…', subTools: '{count} tool calls', subTokens: '{count} tokens', subMore: '…{count} earlier calls', subTask: 'Brief', subToolsTitle: 'Tool calls', subResult: 'Findings', subGroup: 'Sent {count} subagents', subGroupRunning: '{count} still researching', subGroupDone: 'All back', subDefaultName: 'Subagent', tool_task: 'Subagent', continueTitle: 'The last turn did not finish', continueHint: 'It stopped when the server restarted or crashed; the finished steps are saved', continueAction: 'Continue', rewindAction: 'Rewind to before this turn', rewindFiles: '{count} files', rewindTitle: 'Restore the {count}+ files changed in this and later turns to how they were before this turn', rewindConfirmTitle: 'Rewind to before this turn?', rewindConfirm: 'Files changed in this turn go back to how they were before it:', rewindConfirmLater: 'Files changed in this turn and the {count} turns after it go back to how they were before this turn; later edits are discarded:', rewindMoreFiles: '…and {count} more files', rewindDone: 'Rewound {count} files', rewindSkipped: '{count} files had no snapshot and were not restored', continuePrompt: 'Continue the interrupted task from the last turn: first check the actual state of any step without a result, do not repeat writes that already happened, then carry on with the remaining steps.', denied: 'Denied', approvalTimeout: 'Approval timed out, not executed', approvalAborted: 'Task stopped', inDir: 'in', recursive: 'recursive',
            tool_list_directory: 'list directory', tool_save_skill: 'save skill', tool_read_skill: 'read skill', tool_publish_html_tool: 'publish custom tool', tool_send_notification: 'send notification', tool_find_platform_tools: 'find platform tools', tool_read_tool_guide: 'tool guide', tool_search_my_conversations: 'search past chats', tool_read_my_conversation: 'read past chat', tool_read_file: 'read file', tool_search: 'search', tool_list_databases: 'list databases', tool_database_schema: 'inspect database schema', tool_read_database_table: 'read business table', tool_insert_database_row: 'insert business data', tool_update_database_rows: 'update business data', tool_delete_database_rows: 'delete business data', tool_write_file: 'write file', tool_edit_file: 'edit file', tool_delete_path: 'delete', tool_rename_path: 'move/rename', tool_run_command: 'run command', tool_welink_list_targets: 'list WeLink contacts', tool_welink_send_message: 'send a WeLink message', tool_welink_query: 'WeLink query', tool_welink_action: 'WeLink action', tool_netcare_tables: 'NetCare tables', tool_netcare_describe: 'NetCare schema', tool_netcare_query: 'NetCare query', tool_netcare_sql: 'NetCare SQL', tool_tool_search: 'load tools', tool_ops_overview: 'ops overview', tool_ops_list_targets: 'list push targets', tool_ops_save_group: 'save ops group', tool_ops_list_presets: 'list ops templates', tool_ops_remove_group: 'remove ops group', tool_ops_save_plan: 'save ops plan', tool_ops_delete_plan: 'delete ops plan', tool_ops_preview: 'draft ops message', tool_ops_test_send: 'ops test push', tool_ops_update_draft: 'edit ops draft', tool_ops_send_draft: 'push ops draft', tool_ops_discard_draft: 'discard ops draft', tool_ops_list_runs: 'list push records', tool_ops_materials: 'list ops materials', tool_ops_save_settings: 'save ops style guide', tool_load_skill: 'load skill', tool_calculate: 'calculate', tool_read_document: 'read document', tool_query_data: 'query table', tool_diff_files: 'compare', tool_multi_edit: 'multi edit', tool_zip_files: 'zip', tool_inspect_zip: 'view ZIP contents', tool_unzip_file: 'unzip', tool_memory: 'memory', tool_view_image: 'view image', tool_generate_image: 'generate image', tool_generate_video: 'generate video', tool_browser_navigate: 'open page', tool_browser_snapshot: 'read page', tool_browser_click: 'click', tool_browser_type: 'type', tool_browser_login: 'vault sign-in', tool_browser_scroll: 'scroll', tool_browser_wait: 'wait', tool_browser_network: 'network requests', tool_browser_network_body: 'response body', tool_browser_console: 'page console', tool_browser_screenshot: 'screenshot', tool_browser_tabs: 'browser tabs', tool_browser_evaluate: 'page script', todoTitle: 'Tasks', questionHint: 'Pick an answer, or reply in the input box', approvalCommand: 'Show full command',
            ctxUsed: '{percent}% used', ctxMessages: 'Messages', ctxToolResults: 'Tool results', ctxDirectory: 'Directory context', ctxSystem: 'System prompt', ctxSkills: 'Skills', ctxTools: 'Tool definitions', ctxReserve: 'Compaction reserve', ctxFree: 'Free space', ctxCache: 'Cache hit {percent}% · {tokens}', ctxCacheNone: 'No cache hit this time', ctxDeferredTools: '{loaded} tools loaded, {count} more load on demand (about {tokens}, not counted)', ctxWindowConfigured: 'Window size from the model settings', ctxWindowModel: 'Window size guessed from the model name; set the exact value in AI model settings',
            ctxEmpty: 'Context usage appears after your first message', ctxNoWorkspace: 'Pick a directory to see the context breakdown here', ctxSourceProvider: 'Based on the model’s reported usage; parts scaled from estimates', ctxSourceEstimate: 'Estimated from characters (≈3.5 chars per token)',
            filePreview: 'Preview', fileCode: 'Code', fileExpand: 'Expand', fileCollapse: 'Restore', fileDownload: 'Download', fileLoading: 'Reading file…', fileLines: '{count} lines', fileSandboxHint: 'The preview runs in an isolated sandbox without access to your sign-in; relative assets next to the file are not loaded', fileShowHint: 'View {path}', noChanges: 'No files changed in this session', changesShowMore: 'Show {count} more changes', changesShowLess: 'Show fewer changes', viewDiff: 'View diff', revert: 'Revert', reverted: 'Reverted {path}', diffEmpty: '(no text difference)', createPr: 'Create PR',
            prChecking: 'Checking git and gh…', prNoSession: 'Session expired. Send a message first, then create the PR', prNoGit: 'git was not found, cannot create a PR', prNotGit: 'This directory is not a Git repository', prNoGh: 'GitHub CLI (gh) not found. Install it from https://cli.github.com and run gh auth login', prGhNotAuthed: 'gh is not signed in. Run gh auth login in a terminal first', prNoRemote: 'The repository has no origin remote to push to', prNoChanges: 'No changes from this session to commit',
            prFormTitle: 'Create Pull Request', prTitleLabel: 'Title', prTitlePlaceholder: 'e.g. Fix README headline', prBodyLabel: 'Description (optional)', prBodyPlaceholder: 'Defaults to the list of files changed in this session', prBranchLabel: 'New branch', prBaseBranch: 'from {branch}', prFilesHint: 'Only the {count} file(s) changed in this session will be committed', prSubmit: 'Create', prCancel: 'Cancel',
            prStepBranch: 'Create branch', prStepAdd: 'Stage session changes', prStepCommit: 'Commit', prStepPush: 'Push to origin', prStepCreate: 'Run gh pr create',
            prRunning: 'Creating PR…', prDone: 'PR created', prOpen: 'Open PR', prFailedAt: '"{step}" failed, flow stopped', prDeniedAt: '"{step}" was denied, flow stopped', prAborted: 'PR creation aborted', prRetry: 'Retry', prClose: 'Close',
            tool_list_uiv_scripts: 'Find capture scripts', tool_read_uiv_script: 'Read capture script', tool_save_uiv_script: 'Save capture script', tool_delete_uiv_script: 'Delete capture script',
            tool_list_uiv_categories: 'Script categories and sites', tool_move_uiv_script: 'Move script category', tool_manage_uiv_category: 'Manage script categories',
            tool_workspace_choice: 'Workspace setup',
            workspaceChoiceTitle: 'Workspace required for {skills}',
            workspaceChoiceDesc: 'This skill needs a workspace to access files or run commands. Choose a folder or use a temporary workspace (auto-deleted after {hours}h).',
            workspaceChoicePick: 'Choose workspace',
            workspaceChoiceTemp: 'Temporary workspace (delete in {hours}h)',
            workspaceChoiceCancel: 'Cancel',
            workspaceSelected: 'Workspace selected: {path}',
            workspaceTempAllocated: 'Temporary workspace allocated (auto-deleted after {hours}h)',
            workspaceChoiceCancelled: 'Cancelled',
            workspaceDisabled: 'Workspace is available on this machine or for admins only'
        }
    };
    const AVATAR = './tp-static/frontend/assets/logo.png';
    const CONTEXT_MAX_CHARS = 11000;
    const MODEL_STORAGE_KEY = 'dragon_claw_model';
    const LAST_CHAT_KEY = 'dragon_claw_last_chat'; // 本浏览器里当前用户最近一次对话的 sessionId（服务端会话不分用户，不能从列表里猜）

    // 共享对话：正在围观的别人那一轮（见「共享对话实时流多端同步」）
    let sharedLiveState = null;
    const state = {
        messages: [],
        attachments: [], // 输入框上方待发送的附件：{ id, name, size, status: uploading | ready | error, path }
        sessionId: null,
        controller: null,
        restoring: false,
        focusedTool: null,
        models: [],
        defaultModelId: '',
        modelId: '',
        toastTimer: null,
        resume: null
    };
    const el = {};
    let resumeEpoch = 0;
    const dismissedPanels = new Map();
    function panelConversationKey() {
        const session = external.active && window.HomeDesktopAgents?.activeSession?.();
        if (session?.id) return JSON.stringify([session.provider, session.id]);
        return state.sessionId || `draft:${resumeEpoch}`;
    }
    function dismissPanel(panel, key = panelConversationKey()) {
        if (!dismissedPanels.has(key)) dismissedPanels.set(key, new Set());
        dismissedPanels.get(key).add(panel);
        if (!key.startsWith('draft:')) {
            try { sessionStorage.setItem(`dc-dismissed:${key}:${panel}`, '1'); } catch {}
        }
    }
    function panelDismissed(panel) {
        const key = panelConversationKey();
        if (dismissedPanels.get(key)?.has(panel)) return true;
        if (!key.startsWith('draft:')) {
            try { return sessionStorage.getItem(`dc-dismissed:${key}:${panel}`) === '1'; } catch {}
        }
        return false;
    }
    const workspace = () => window.DragonClawWorkspace || null;

    function lang() {
        return window.ToolsI18n?.getLanguage?.() === 'en-US' ? 'en-US' : 'zh-CN';
    }

    function tx(key, params = {}) {
        const template = TEXT[lang()][key] ?? TEXT['zh-CN'][key] ?? key;
        return Object.keys(params).reduce((text, name) => text.replaceAll(`{${name}}`, params[name]), template);
    }

    // 供 workspace-panel.js 共用同一套文案与轻提示
    window.DragonClawText = { tx, toast: text => showToast(text) };

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
    }

    function assistant() {
        return window.ToolsAIAssistant?.requestStreamingChat ? window.ToolsAIAssistant : null;
    }

    // 全局助手由 platform-core.js 异步加载；对话前等待其就绪。
    function waitForAssistant(timeoutMs = 10000) {
        if (assistant()) return Promise.resolve(assistant());
        return new Promise(resolve => {
            const startedAt = Date.now();
            const timer = setInterval(() => {
                if (assistant() || Date.now() - startedAt > timeoutMs) {
                    clearInterval(timer);
                    resolve(assistant());
                }
            }, 120);
        });
    }

    function renderMarkdown(text, message) {
        const api = window.ToolsAIAssistant;
        if (api?.renderMarkdown) return api.renderMarkdown(text, { previewedFiles: message?.dcGeneratedMedia });
        return `<p>${escapeHtml(text).replace(/\n/g, '<br>')}</p>`;
    }

    function tools() {
        return window.HomeWorkspace?.getTools?.() || [];
    }

    // 藏在各工具内部的小功能（F12 插件、Python 脚本、浮窗脚本，js/home/capabilities.js），按工具的结构包装后参与推荐
    function capabilityTools() {
        return (window.HomeCapabilities?.items?.() || []).map(item => ({
            id: `cap:${item.id}`,
            title: item.displayName || item.name,
            description: item.description || '',
            href: item.href,
            icon: item.icon,
            group: item.groupLabel,
            color: item.color,
            tags: [],
            updatedText: '',
            capability: true,
            where: item.where
        }));
    }

    function prefersReducedMotion() {
        return matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    // ── 落地页文案 ─────────────────────────────
    function greeting() {
        const hour = new Date().getHours();
        const key = hour < 5 ? 'greetEarly' : hour < 11 ? 'greetMorning' : hour < 13 ? 'greetNoon' : hour < 18 ? 'greetAfternoon' : 'greetEvening';
        const user = localStorage.getItem('tools_user') || '';
        return user ? `${tx(key)}，${user}` : tx(key);
    }

    function applyTexts() {
        el.root.querySelectorAll('[data-dc-i18n]').forEach(node => { node.textContent = tx(node.dataset.dcI18n); });
        el.root.querySelectorAll('[data-dc-i18n-title]').forEach(node => { node.title = tx(node.dataset.dcI18nTitle); node.setAttribute('aria-label', tx(node.dataset.dcI18nTitle)); });
        renderAttachments();
        el.thread.querySelectorAll('[data-dc-message-toggle]').forEach(updateMessageToggle);
        el.greeting.textContent = lang() === 'en-US' ? greeting().replace('，', ', ') : greeting();
        applyPlaceholder();
        updateSendButton();
        renderPrompts();
    }

    function renderPrompts() {
        const featured = tools().find(item => item.href && item.title);
        const prompts = [
            featured ? { label: tx('promptLogic', { name: featured.title }), prompt: tx('askLogic', { name: featured.title, href: featured.href }), tool: featured.id } : null,
            { label: tx('promptMetrics') },
            { label: tx('promptMail') },
            { label: tx('promptCode') }
        ].filter(Boolean);
        el.prompts.innerHTML = prompts.map(item => `<button type="button" class="dc-prompt" data-dc-ask="${escapeHtml(item.prompt || item.label)}" data-dc-display="${escapeHtml(item.label)}"${item.tool ? ` data-dc-tool="${escapeHtml(item.tool)}"` : ''}>${escapeHtml(item.label)}</button>`).join('');
    }

    // ── 工具推荐轮播 ───────────────────────────

    // ── 模型选择（参考 ChatGPT / Claude Code：输入框旁弹出菜单，切换从下一条消息生效）──
    function readStoredModel() {
        try { return localStorage.getItem(MODEL_STORAGE_KEY) || ''; } catch { return ''; }
    }

    function storeModel(id) {
        try { localStorage.setItem(MODEL_STORAGE_KEY, id); } catch { /* 存储不可用时仅本次有效 */ }
    }

    function currentModel() {
        return state.models.find(item => item.id === state.modelId)
            || state.models.find(item => item.id === state.defaultModelId)
            || state.models[0]
            || null;
    }

    async function loadModels() {
        try {
            const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
            const res = await fetch('/api/ai/models', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            state.models = Array.isArray(data.models) ? data.models : [];
            state.defaultModelId = data.defaultId || state.models[0]?.id || '';
        } catch {
            state.models = [];
        }
        // 记住的选择失效（被管理员删除或改名）时回退到默认模型。
        const stored = readStoredModel();
        state.modelId = state.models.some(item => item.id === stored) ? stored : state.defaultModelId;
        renderModelPicker();
    }

    // Monochrome family symbols inherit the current theme, with no external image requests.
    function modelSymbol(model) {
        const name = `${model?.name || ''} ${model?.provider === 'openai-compatible' ? '' : model?.provider || ''}`.toLowerCase();
        let family = 'generic', shape = '<path d="m10 2 7 4v8l-7 4-7-4V6l7-4Z"/><path d="m3 6 7 4 7-4M10 10v8"/>';
        if (/deepseek/.test(name)) { family = 'deepseek'; shape = '<path d="M3 9c2-3 8-4 12-1l3-3v6c0 5-7 7-11 4-3-2-4-4-4-6Z"/><path d="m7 7-2-3M12 10h.1M5 14l-3 2"/>'; }
        else if (/claude|anthropic/.test(name)) { family = 'claude'; shape = '<path d="m10 2 1 5 4-4-2 5 5-1-5 3 5 2-5 1 2 4-4-3-1 4-2-5-4 3 2-5-4-1 5-2-3-4 5 2-1-5Z"/>'; }
        else if (/gemini|google/.test(name)) { family = 'gemini'; shape = '<path d="M10 1c0 5-4 9-9 9 5 0 9 4 9 9 0-5 4-9 9-9-5 0-9-4-9-9Z"/>'; }
        else if (/qwen|通义/.test(name)) { family = 'qwen'; shape = '<path d="m10 2 3 5 5 1-4 4 .5 6-4.5-3L5.5 18 6 12 2 8l5-1 3-5Z"/>'; }
        else if (/glm|chatglm/.test(name)) { family = 'glm'; shape = '<path d="M4 4h12L5 16h12M3 8h8M9 12h8"/>'; }
        else if (/kimi|moonshot/.test(name)) { family = 'kimi'; shape = '<path d="M5 3v14M15 3l-8 7 8 7"/>'; }
        else if (/minimax/.test(name)) { family = 'minimax'; shape = '<path d="M2 15V5l4 7 4-7v10M12 15V5l3 5 3-5v10"/>'; }
        else if (/gpt|openai/.test(name)) { family = 'openai'; shape = '<path d="m10 2 5 3v6l-5 3-5-3V5l5-3Z"/><path d="m5 6-3 5 3 6h6l5-3 2-6-4-4M5 11l5-3 5 3M10 8v6"/>'; }
        return `<span class="dc-model-icon" data-model-family="${family}" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">${shape}</svg></span>`;
    }

    function renderModelPicker() {
        if (window.HomeDesktopModels?.render?.()) return;
        if(el.modelMenu)delete el.modelMenu.dataset.nativeSignature;
        const model = currentModel();
        const admin = localStorage.getItem('tools_role') === 'admin';
        el.model.hidden = !model && !admin;
        el.model.dataset.modelId = model?.id || '';
        el.modelName.textContent = model?.name || (lang() === 'en-US' ? 'Configure model' : '配置模型');
        el.modelBtn.querySelector('.dc-model-icon')?.remove();
        el.modelBtn.insertAdjacentHTML('afterbegin', modelSymbol(model));
        el.modelBtn.title = model ? tx('modelCurrent', { name: model.name }) : el.modelName.textContent;
        el.modelBtn.setAttribute('aria-label', `${tx('modelLabel')} · ${el.modelName.textContent}`);
        el.modelBtn.disabled = false;
        el.modelMenu.setAttribute('aria-label', tx('modelLabel'));
        el.modelMenu.innerHTML = `
            <div class="dc-model-menu-head"><b>${escapeHtml(tx('modelMenuTitle'))}</b><span>${escapeHtml(tx('modelMenuHint'))}</span></div>
            <div class="dc-model-options" role="listbox" aria-label="${escapeHtml(tx('modelLabel'))}">${state.models.map(item => {
                const selected = item.id === model?.id;
                const description = [item.provider, item.description, item.id === state.defaultModelId ? tx('modelDefault') : ''].filter(Boolean).join(' · ');
                return `<button type="button" class="dc-model-option${selected ? ' is-selected' : ''}" role="option" aria-selected="${selected}" data-dc-model="${escapeHtml(item.id)}" title="${escapeHtml(item.name)}${description ? ` · ${escapeHtml(description)}` : ''}">
                    ${modelSymbol(item)}<span class="dc-model-option-text"><span class="dc-model-option-name"><span class="dc-model-option-name-inner">${escapeHtml(item.name)}</span></span>${description ? `<span class="dc-model-option-desc">${escapeHtml(description)}</span>` : ''}</span>
                    <svg class="dc-model-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>`;
            }).join('') || `<p class="dc-model-empty">${lang() === 'en-US' ? 'No available models' : '暂无可用模型'}</p>`}</div>
            ${admin ? `<div class="dc-model-menu-footer"><button type="button" data-dc-configure-model><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 4 4 4M4 12l9-9 4 4-9 9-5 1 1-5Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg><span>${lang() === 'en-US' ? 'Configure custom models' : '配置自定义模型'}</span></button></div>` : ''}`;
        if (modelMenuOpen()) clampModelMenuHorizontal();
    }

    function modelMenuOpen() {
        return !el.modelMenu.hidden;
    }

    function clampModelMenuHorizontal() {
        if (!el.modelMenu || el.modelMenu.hidden) return;
        el.modelMenu.style.left = '';
        el.modelMenu.style.right = '';
        el.modelMenu.style.width = '';
        el.modelMenu.style.maxWidth = '';

        const composer = el.model?.closest('.dc-composer') || document.getElementById('dcComposer');
        const compRect = composer?.getBoundingClientRect();
        const winW = window.innerWidth || document.documentElement.clientWidth || 1024;
        const minLeft = compRect ? Math.max(8, compRect.left + 8) : 8;
        const maxRight = compRect ? Math.min(winW - 8, compRect.right - 8) : (winW - 8);
        const availW = Math.max(180, maxRight - minLeft);
        const targetW = Math.min(340, availW);

        el.modelMenu.style.width = `${Math.round(targetW)}px`;
        el.modelMenu.style.maxWidth = `${Math.round(availW)}px`;

        const menuRect = el.modelMenu.getBoundingClientRect();
        if (menuRect.left < minLeft) {
            const shift = minLeft - menuRect.left;
            const currentRight = parseFloat(window.getComputedStyle(el.modelMenu).right) || 0;
            el.modelMenu.style.right = `${Math.round(currentRight - shift)}px`;
        } else if (menuRect.right > maxRight) {
            const shift = menuRect.right - maxRight;
            const currentRight = parseFloat(window.getComputedStyle(el.modelMenu).right) || 0;
            el.modelMenu.style.right = `${Math.round(currentRight + shift)}px`;
        }
    }

    function toggleModelMenu(open = !modelMenuOpen()) {
        if (open && el.modelBtn.disabled) return;
        el.modelMenu.hidden = !open;
        el.modelBtn.setAttribute('aria-expanded', String(open));
        el.model.classList.toggle('is-open', open);
        if (!open) {
            el.modelMenu.style.right = '';
            el.modelMenu.style.width = '';
            el.modelMenu.style.maxWidth = '';
            return;
        }
        // 上方空间不足时向下展开（落地页输入框靠上时）。
        const rect = el.modelBtn.getBoundingClientRect();
        el.model.classList.toggle('opens-down', rect.top < el.modelMenu.offsetHeight + 24);
        clampModelMenuHorizontal();
        (el.modelMenu.querySelector('.is-selected') || el.modelMenu.querySelector('[data-dc-model], [data-native-model]'))?.focus();
    }

    function selectModel(id) {
        const next = state.models.find(item => item.id === id);
        toggleModelMenu(false);
        el.modelBtn.focus();
        if (!next || next.id === state.modelId) return;
        state.modelId = next.id;
        storeModel(next.id);
        renderModelPicker();
        // 正在生成的回复不受影响；对话中提示从下一条消息起生效。
        const inConversation = Boolean(state.controller || state.messages.length);
        showToast(tx(inConversation ? 'modelNextMessage' : 'modelSwitched', { name: next.name }));
    }

    // 收集本对话的研发日志（与「导出日志 → 研发日志」同一份），打包成文件交给意见反馈弹窗；没有可导出的对话时返回 null
    async function collectChatLog() {
        const sessionId = state.sessionId;
        const source = external.active ? external.exportSession : sessionId ? { id: sessionId, url: `/api/ai/sessions/${encodeURIComponent(sessionId)}/export` } : null;
        if (!source) return null;
        const res = await fetch(source.url, { headers: authHeaders() });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
        const name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || `dragon-claw-log-${source.id.replace(/[^A-Za-z0-9_-]/g, '_')}.json`;
        const data = await res.json();
        return { file: new File([JSON.stringify(data, null, 2)], name, { type: 'application/json' }), sessionId: source.id };
    }

    // 回复下方的「问题反馈」：自动收集本对话研发日志 → 打开意见反馈弹窗并带上日志 → 用户描述问题后提交到需求广场
    async function reportProblem(button, extra = {}) {
        if (!window.ToolsDialogs?.feedback) { showToast(tx('feedbackUnavailable')); return; }
        if (state.controller) { showToast(tx('exportLogBusy')); return; }
        if (button.disabled) return;
        button.disabled = true;
        showToast(tx('feedbackCollecting'));
        let log = null, failure = '';
        try { log = await collectChatLog(); } catch (error) { failure = error?.message || String(error); } finally { button.disabled = false; }
        const message = button.closest('.dc-msg');
        const reply = String(message?.querySelector('.dc-msg-tools [data-dc-copy]')?.dataset.dcCopy || '').replace(/\s+/g, ' ').trim();
        const reasonCode = extra?.reasonCode || message?.dataset?.feedbackReason || '';
        const reasonLabel = extra?.reasonLabel || (reasonCode ? feedbackReasonLabel(reasonCode) : '');
        const en = typeof lang === 'function' ? lang() === 'en-US' : false;
        const lines = [en ? '— Sent from a DragonClaw chat' : '—— 来自 DragonClaw 对话的问题反馈'];
        if (reasonLabel) lines.push(`${en ? 'Issue type' : '问题类型'}：${reasonLabel}`);
        if (log?.sessionId || state.sessionId) lines.push(`${en ? 'Session' : '会话'}：${log?.sessionId || state.sessionId}`);
        if (reply) lines.push(`${en ? 'Reply' : '反馈的回复'}：${reply.slice(0, 120)}${reply.length > 120 ? '…' : ''}`);
        if (log) lines.push(en ? 'Developer log attached' : '已附本对话研发日志');
        window.ToolsDialogs.feedback({ files: log ? [log.file] : [], note: lines.join('\n'), placeholder: tx('feedbackPlaceholder') });
        if (failure) showToast(tx('feedbackNoLog', { error: failure }));
    }

    // 导出对话日志（JSON）：消息、工具过程、工作区工具调用记录与模型配置，给研发定位问题；服务端已脱敏
    async function exportChatLog() {
        const sessionId = state.sessionId, entry = external.entry;
        const source = external.active ? external.exportSession : sessionId ? { id: sessionId, url: `/api/ai/sessions/${encodeURIComponent(sessionId)}/export` } : null;
        if (!source) { showToast(tx('exportLogEmpty')); return; }
        if (state.controller) { showToast(tx('exportLogBusy')); return; }
        try {
            const res = await fetch(source.url, { headers: authHeaders() });
            if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
            const name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || `dragon-claw-log-${source.id.replace(/[^A-Za-z0-9_-]/g, '_')}.json`;
            const data = await res.json();
            if (entry !== external.entry || sessionId !== state.sessionId) return;
            const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
            const link = Object.assign(document.createElement('a'), { href: url, download: name });
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
            showToast(tx('exportLogDone'));
        } catch (error) {
            showToast(`${tx('exportLogFailed')}：${error.message}`);
        }
    }

    // 导出网页快照只取最近一段：最后一条消息往前 EXPORT_DAYS 天内、最多 EXPORT_MAX_MESSAGES 条，更早的不导出
    const EXPORT_DAYS = 30;
    const EXPORT_MAX_MESSAGES = 200;
    const messageTimes = () => [...el.thread.querySelectorAll(':scope > .dc-msg')].map(node => Number(node.dataset.dcTime || Date.now()));

    // 分页的更早记录按需加载进对话区，够数或超出时间范围就停，再交给 dragon-claw-export.js 打包成单个 HTML
    async function loadExportHistory() {
        for (let guard = 0; guard < 50 && historyPaging.hasMore && historyPaging.sentinel; guard++) {
            const times = messageTimes();
            if (times.length >= EXPORT_MAX_MESSAGES || times[0] < Math.max(...times) - EXPORT_DAYS * 86400000) break;
            if (historyPaging.loading) await new Promise(resolve => setTimeout(resolve, 120));
            else await loadOlderHistory();
            if (historyPaging.sentinel?.classList.contains('is-error')) throw new Error(tx('historyFailed'));
        }
        const times = messageTimes();
        return { since: Math.max(...times) - EXPORT_DAYS * 86400000, maxMessages: EXPORT_MAX_MESSAGES, olderHidden: historyPaging.hasMore };
    }

    async function exportChatHtml() {
        if ((!state.sessionId && !external.exportSession) || !el.thread.querySelector('.dc-msg:not(.desktop-agent-thinking)')) { showToast(tx('exportLogEmpty')); return; }
        if (state.controller) { showToast(tx('exportLogBusy')); return; }
        if (exportMenu.busy) return;
        const sessionId = state.sessionId, entry = external.entry;
        const agentExport = external.active && Boolean(external.exportSession);
        exportMenu.busy = true;
        exportMenu.button.disabled = true;
        showToast(tx('exportHtmlWorking'));
        try {
            // 导出组件只在导出时才用到，首次导出时按需加载
            if (!window.DragonClawExport) await loadLazyScript('./tp-static/frontend/js/home/dragon-claw-export.js');
            if (entry !== external.entry || sessionId !== state.sessionId) return;
            const range = agentExport ? { maxMessages: EXPORT_MAX_MESSAGES } : await loadExportHistory();
            const { html, skipped, title } = await window.DragonClawExport.buildHtml({ thread: el.thread, range: { ...range, days: EXPORT_DAYS } });
            if (entry !== external.entry || state.sessionId !== sessionId) return;
            const now = new Date();
            const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
            const safeTitle = title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
            const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
            const link = Object.assign(document.createElement('a'), { href: url, download: `DragonClaw-${safeTitle}-${stamp}.html` });
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
            showToast(skipped ? tx('exportHtmlSkipped', { count: skipped }) : tx('exportHtmlDone'));
        } catch (error) {
            showToast(`${tx('exportLogFailed')}：${error.message}`);
        } finally {
            exportMenu.busy = false;
            exportMenu.button.disabled = false;
        }
    }

    // 「导出日志」下拉：网页快照 / 研发日志
    const exportMenu = { root: null, button: null, menu: null, busy: false };

    function renderExportMenu() {
        if (!exportMenu.menu) return;
        const option = (kind, icon) => `<button type="button" class="dc-model-option" role="menuitem" data-dc-export="${kind}">
            <span class="dc-export-icon" aria-hidden="true">${icon}</span>
            <span class="dc-model-option-text"><span class="dc-model-option-name">${escapeHtml(tx(kind === 'html' ? 'exportHtml' : 'exportJson'))}</span><span class="dc-model-option-desc">${escapeHtml(tx(external.active && external.exportSession ? (kind === 'html' ? 'exportAgentHtmlDesc' : 'exportAgentJsonDesc') : (kind === 'html' ? 'exportHtmlDesc' : 'exportJsonDesc'), { days: EXPORT_DAYS, count: EXPORT_MAX_MESSAGES }))}</span></span>
        </button>`;
        exportMenu.menu.setAttribute('aria-label', tx('exportMenu'));
        exportMenu.menu.innerHTML = option('html', '🌐') + option('json', '🧾');
    }

    function toggleExportMenu(open = exportMenu.menu.hidden) {
        exportMenu.menu.hidden = !open;
        exportMenu.button.setAttribute('aria-expanded', String(open));
        exportMenu.root.classList.toggle('is-open', open);
        if (open) exportMenu.menu.querySelector('[data-dc-export]')?.focus();
    }

    function bindExportMenu() {
        exportMenu.root = document.getElementById('dcExport');
        exportMenu.button = document.getElementById('dcExportLog');
        exportMenu.menu = document.getElementById('dcExportMenu');
        if (!exportMenu.root || !exportMenu.button || !exportMenu.menu) return;
        renderExportMenu();
        exportMenu.button.addEventListener('click', () => toggleExportMenu());
        exportMenu.menu.addEventListener('click', event => {
            const kind = event.target.closest('[data-dc-export]')?.dataset.dcExport;
            if (!kind) return;
            toggleExportMenu(false);
            exportMenu.button.focus();
            if (kind === 'html') exportChatHtml(); else exportChatLog();
        });
        exportMenu.menu.addEventListener('keydown', event => {
            const options = [...exportMenu.menu.querySelectorAll('[data-dc-export]')];
            const index = options.indexOf(document.activeElement);
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                options[(index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                toggleExportMenu(false);
                exportMenu.button.focus();
            } else if (event.key === 'Tab') {
                toggleExportMenu(false);
            }
        });
        document.addEventListener('click', event => {
            if (!exportMenu.menu.hidden && !exportMenu.root.contains(event.target)) toggleExportMenu(false);
        });
    }

    // 极窄与重叠碰撞态下的更多操作下拉菜单（新对话、工作区、浏览器、终端、快照、日志、历史、工具等）
    const actionsMore = { wrap: null, button: null, menu: null, dot: null };

    function renderActionsMenu() {
        if (!actionsMore.menu) return;
        const isWsOpen = document.body.classList.contains('dc-workspace-open');
        const isBrowserOpen = document.body.classList.contains('dc-browser-open');
        const isTermOpen = document.body.classList.contains('dc-terminal-open');
        const termBtn = document.getElementById('dcTerminalToggle');
        // 只看按钮自身的 hidden（非管理员不显示终端）；「···」模式下按钮被 CSS 隐藏，不能用计算样式判断
        const hasTerm = Boolean(termBtn && !termBtn.hidden);
        const radarPill = document.querySelector('.dc-radar-pill');
        const hasRadar = Boolean(radarPill && window.getComputedStyle(radarPill).display !== 'none');
        const radarWorking = radarPill?.classList.contains('is-working');
        const radarBlocked = radarPill?.classList.contains('is-blocked');

        if (actionsMore.dot) {
            const activeSomething = isWsOpen || isBrowserOpen || isTermOpen || radarWorking || radarBlocked;
            actionsMore.dot.hidden = !activeSomething;
            actionsMore.dot.className = 'dc-actions-more-dot' + (radarBlocked ? ' is-blocked' : radarWorking ? ' is-working' : '');
        }

        const item = (action, iconSvg, label, active = false) => `
            <button type="button" class="dc-actions-item" role="menuitem" data-action="${action}">
                <span class="dc-actions-item-icon" aria-hidden="true">${iconSvg}</span>
                <span class="dc-actions-item-label">${escapeHtml(label)}</span>
                ${active ? '<span class="dc-actions-item-dot" aria-hidden="true"></span>' : ''}
            </button>
        `;
        const divider = '<div class="dc-actions-divider" role="separator"></div>';

        let html = '';
        html += item('new-chat', '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v3.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h4.5"/><path d="M9.5 2.5 13.5 6.5 7 13H3V9l6.5-6.5z"/></svg>', tx('newChat'));
        html += item('workspace', '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3.5A1.5 1.5 0 0 1 3.5 2h3l1.5 2H12.5A1.5 1.5 0 0 1 14 5.5v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12.5v-9z"/></svg>', tx('workspace'), isWsOpen);
        html += item('browser', '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.25"/><path d="M1.75 8h12.5M8 1.75a10 10 0 0 0-2.5 6.25 10 10 0 0 0 2.5 6.25 10 10 0 0 0 2.5-6.25A10 10 0 0 0 8 1.75z"/></svg>', tx('browser'), isBrowserOpen);
        if (hasTerm) {
            html += item('terminal', '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m3 4.5 4 3.5-4 3.5M8.5 11.5h4.5"/></svg>', tx('terminal'), isTermOpen);
        }
        if (hasRadar) {
            html += item('radar', '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.25"/><circle cx="8" cy="8" r="2.5"/><path d="M8 1.75v3.75"/></svg>', tx('agentRadar'), radarWorking || radarBlocked);
        }
        html += divider;
        html += item('export-html', '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v8.5M4.5 7.5 8 11l3.5-3.5M2.5 11.5v1.75A1.25 1.25 0 0 0 3.75 14.5h8.5a1.25 1.25 0 0 0 1.25-1.25V11.5"/></svg>', tx('exportHtml'));
        html += item('export-log', '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h5.5L13 6v7.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z"/><path d="M9.5 2.5V6H13"/></svg>', tx('exportJson'));
        html += divider;
        html += item('history', '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.25"/><path d="M8 4.5V8l2.5 1.5"/></svg>', tx('sessionTitle'));
        html += item('back-to-tools', '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="4.5" height="4.5" rx="1"/><rect x="9.5" y="2" width="4.5" height="4.5" rx="1"/><rect x="2" y="9.5" width="4.5" height="4.5" rx="1"/><rect x="9.5" y="9.5" width="4.5" height="4.5" rx="1"/></svg>', tx('backToTools'));

        actionsMore.menu.innerHTML = html;
        actionsMore.menu.setAttribute('aria-label', tx('moreActions'));
    }

    function toggleActionsMenu(open = actionsMore.menu?.hidden) {
        if (!actionsMore.menu || !actionsMore.button) return;
        renderActionsMenu();
        const next = typeof open === 'boolean' ? open : actionsMore.menu.hidden;
        actionsMore.menu.hidden = !next;
        actionsMore.button.setAttribute('aria-expanded', String(next));
        actionsMore.wrap?.classList.toggle('is-open', next);
        if (next) actionsMore.menu.querySelector('.dc-actions-item')?.focus();
    }

    function bindActionsMore() {
        actionsMore.wrap = document.getElementById('dcActionsMore');
        actionsMore.button = document.getElementById('dcActionsMoreBtn');
        actionsMore.menu = document.getElementById('dcActionsMenu');
        actionsMore.dot = actionsMore.button?.querySelector('.dc-actions-more-dot');
        if (!actionsMore.wrap || !actionsMore.button || !actionsMore.menu) return;
        renderActionsMenu();
        actionsMore.button.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleActionsMenu();
        });
        actionsMore.menu.addEventListener('click', (event) => {
            const item = event.target.closest('[data-action]');
            const action = item?.dataset.action;
            if (!action) return;
            toggleActionsMenu(false);
            if (action === 'new-chat') {
                el.newChat?.click();
            } else if (action === 'workspace') {
                document.getElementById('dcWorkspaceToggle')?.click();
            } else if (action === 'browser') {
                document.getElementById('dcBrowserToggle')?.click();
            } else if (action === 'terminal') {
                document.getElementById('dcTerminalToggle')?.click();
            } else if (action === 'radar') {
                document.querySelector('.dc-radar-pill')?.click();
            } else if (action === 'export-html') {
                exportChatHtml();
            } else if (action === 'export-log') {
                exportChatLog();
            } else if (action === 'history') {
                openSessionPicker();
            } else if (action === 'back-to-tools') {
                el.back?.click();
            }
        });
        document.addEventListener('click', (event) => {
            if (actionsMore.menu && !actionsMore.menu.hidden && !actionsMore.wrap?.contains(event.target)) {
                toggleActionsMenu(false);
            }
        });
        actionsMore.menu.addEventListener('keydown', (event) => {
            const items = [...actionsMore.menu.querySelectorAll('.dc-actions-item')];
            const index = items.indexOf(document.activeElement);
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                toggleActionsMenu(false);
                actionsMore.button.focus();
            } else if (event.key === 'Tab') {
                toggleActionsMenu(false);
            }
        });
    }

    function showToast(text) {
        clearTimeout(state.toastTimer);
        el.toast.textContent = text;
        el.toast.classList.add('is-visible');
        state.toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), 2600);
    }

    function bindModelPicker() {
        el.modelBtn.addEventListener('click', () => toggleModelMenu());
        window.addEventListener('resize', () => {
            if (modelMenuOpen()) clampModelMenuHorizontal();
        }, { passive: true });
        if (typeof ResizeObserver !== 'undefined') {
            const composer = document.getElementById('dcComposer');
            if (composer) {
                new ResizeObserver(() => {
                    if (modelMenuOpen()) clampModelMenuHorizontal();
                }).observe(composer);
            }
        }
        const measureMarquee = event => {
            const option = event.target.closest('.dc-model-option');
            if (!option) return;
            const nameEl = option.querySelector('.dc-model-option-name');
            const innerEl = nameEl?.querySelector('.dc-model-option-name-inner');
            if (!nameEl || !innerEl) return;
            const overflow = innerEl.scrollWidth - nameEl.clientWidth;
            if (overflow > 4) {
                nameEl.style.setProperty('--marquee-dist', `-${Math.ceil(overflow + 8)}px`);
                nameEl.classList.add('is-overflowing');
            } else {
                nameEl.classList.remove('is-overflowing');
            }
        };
        el.modelMenu.addEventListener('mouseover', measureMarquee);
        el.modelMenu.addEventListener('focusin', measureMarquee);
        el.modelMenu.addEventListener('mouseout', event => {
            const option = event.target.closest('.dc-model-option');
            const related = event.relatedTarget?.closest?.('.dc-model-option');
            if (option && option !== related) {
                option.querySelector('.dc-model-option-name')?.classList.remove('is-overflowing');
            }
        });
        el.modelMenu.addEventListener('focusout', event => {
            const option = event.target.closest('.dc-model-option');
            const related = event.relatedTarget?.closest?.('.dc-model-option');
            if (option && option !== related) {
                option.querySelector('.dc-model-option-name')?.classList.remove('is-overflowing');
            }
        });
        el.modelMenu.addEventListener('click', event => {
            const option = event.target.closest('[data-dc-model]');
            if (option) selectModel(option.dataset.dcModel);
            if (event.target.closest('[data-dc-configure-model]')) {
                toggleModelMenu(false);
                window.openChatModelSettings?.().catch(error => showToast(error.message));
            }
        });
        el.modelMenu.addEventListener('keydown', event => {
            const options = [...el.modelMenu.querySelectorAll('[data-dc-model], [data-dc-configure-model], [data-native-model]')];
            const index = options.indexOf(document.activeElement);
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const step = event.key === 'ArrowDown' ? 1 : -1;
                options[(index + step + options.length) % options.length]?.focus();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                toggleModelMenu(false);
                el.modelBtn.focus();
            } else if (event.key === 'Tab') {
                toggleModelMenu(false);
            }
        });
        document.addEventListener('pointerdown', event => {
            if (modelMenuOpen() && !el.model.contains(event.target)) toggleModelMenu(false);
        });
    }

    // ── 对话视图 ───────────────────────────────
    function setChatting(chatting) {
        if (document.body.classList.contains('dc-chatting') === chatting) return;
        document.body.classList.toggle('dc-chatting', chatting);
        window.dispatchEvent(new CustomEvent('home:chat-state', { detail: { chatting } }));
        if (chatting) window.scrollTo({ top: 0, behavior: 'auto' });
    }

    function nearBottom() {
        return el.thread.scrollHeight - el.thread.scrollTop - el.thread.clientHeight < 80;
    }

    // 输入框换行增高/删行降低时会挤压对话区：保持对话区离底部的距离不变，最新消息跟着输入框一起上移或回落
    function anchorThreadToComposer() {
        const gapOf = () => el.thread.scrollHeight - el.thread.scrollTop - el.thread.clientHeight;
        let gap = gapOf();
        let lastHeight = el.thread.clientHeight;
        let lastWidth = el.thread.clientWidth;
        el.thread.addEventListener('scroll', () => { gap = gapOf(); }, { passive: true });
        new ResizeObserver(() => {
            const width = el.thread.clientWidth;
            if (width !== lastWidth) { lastWidth = width; scheduleUserMessageFolding(); }
            const height = el.thread.clientHeight;
            if (height === lastHeight) return;
            lastHeight = height;
            // WeLink/微信记录页由 welink-threads.js 自己平滑处理底部面板
            if (height && !external.active) el.thread.scrollTop = el.thread.scrollHeight - height - gap;
        }).observe(el.thread);
    }

    function scrollThread(force = false) {
        if (force || nearBottom()) el.thread.scrollTop = el.thread.scrollHeight;
    }

    function beginHistoryLoading() {
        el.thread.setAttribute('aria-busy', 'true');
        el.thread.innerHTML = `<div class="dc-history-loading" role="status" aria-label="${escapeHtml(tx('sessionLoading'))}">
            <div class="dc-history-skeleton" aria-hidden="true">
                <div class="dc-skeleton-question"><i></i><i></i></div>
                <div class="dc-skeleton-answer"><b></b><div><i></i><i></i><i></i><i></i></div></div>
                <div class="dc-skeleton-question"><i></i></div>
                <div class="dc-skeleton-answer"><b></b><div><i></i><i></i><i></i></div></div>
            </div></div>`;
        el.thread.scrollTop = 0;
    }

    function finishHistoryLoading(reveal = true) {
        el.thread.removeAttribute('aria-busy');
        if (reveal && !prefersReducedMotion()) {
            el.thread.animate?.([{ opacity: .45 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
        }
    }

    // 历史页先在片段中组装，避免每条消息插入后读取 scrollHeight 强制布局。
    let messageBatch = null;
    let messageBodyId = 0, userFoldFrame = null;

    function updateMessageToggle(button) {
        button.textContent = tx(button.getAttribute('aria-expanded') === 'true' ? 'messageCollapse' : 'messageExpand');
    }

    // Measure after insertion (including history batches), and batch reads before writes.
    // Folding only clips the rendered body; the stored text and request payload stay intact.
    function scheduleUserMessageFolding() {
        if (userFoldFrame !== null) return;
        userFoldFrame = requestAnimationFrame(() => {
            userFoldFrame = null;
            const atBottom = nearBottom();
            const threadTop = el.thread.getBoundingClientRect().top;
            const anchor = atBottom ? null : [...el.thread.children].find(node => node.getBoundingClientRect().bottom > threadTop);
            const anchorTop = anchor?.getBoundingClientRect().top;
            const measurements = [...el.thread.querySelectorAll('.dc-msg--user')].map(message => {
                const body = message.querySelector('.dc-msg-body');
                const button = message.querySelector('[data-dc-message-toggle]');
                if (!button || !body.clientWidth) return null;
                const style = getComputedStyle(body);
                const limit = parseFloat(style.lineHeight) * 6 + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
                return { message, button, long: body.scrollHeight > limit + 1 };
            });
            measurements.filter(Boolean).forEach(({ message, button, long }) => {
                button.hidden = !long;
                message.classList.toggle('is-collapsed', long && button.getAttribute('aria-expanded') !== 'true');
            });
            if (atBottom) scrollThread(true);
            else if (anchor) el.thread.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
        });
    }

    function batchMessages(render) {
        const fragment = document.createDocumentFragment();
        const previous = messageBatch;
        messageBatch = fragment;
        try { render(); } finally { messageBatch = previous; }
        (previous || el.thread).appendChild(fragment);
    }

    // before：向上加载历史时插到该节点之前，不滚动
    function addMessage(role, text = '', { before = null } = {}) {
        const message = document.createElement('div');
        message.className = `dc-msg dc-msg--${role}`;
        message.innerHTML = role === 'ai'
            ? `<img class="dc-msg-avatar" src="${AVATAR}" alt=""><div class="dc-msg-main"><div class="dc-msg-body"></div></div>`
            : `<div class="dc-msg-main"><div class="dc-msg-body"></div></div>`;
        const body = message.querySelector('.dc-msg-body');
        if (role === 'user') {
            const { text: plain, files } = splitAttachments(text);
            body.textContent = plain;
            if (files.length && window.ChatFiles) body.insertAdjacentHTML('afterend', `<div class="dc-msg-attachments">${files.map(file => window.ChatFiles.chipHtml(file.path, file.name)).join('')}</div>`);
            body.id = `dc-user-body-${++messageBodyId}`;
            message.classList.add('is-collapsed');
            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'dc-user-message-toggle';
            toggle.dataset.dcMessageToggle = '';
            toggle.hidden = true;
            toggle.setAttribute('aria-expanded', 'false');
            toggle.setAttribute('aria-controls', body.id);
            updateMessageToggle(toggle);
            body.after(toggle);
            scheduleUserMessageFolding();
        }
        if (before) {
            el.thread.insertBefore(message, before);
        } else {
            (messageBatch || el.thread).appendChild(message);
            if (!messageBatch) scrollThread(true);
        }
        return message;
    }

    // 思考阶段：取最近一段思考文字里最后出现的关键词归类，作为思考过程旁边的状态词
    const THINK_PHASES = [
        ['plan', /首先|第一步|步骤|计划|打算|接下来|下一步|\bplan|\bfirst,|\bnext,|\bstep\b/gi],
        ['search', /查询|查找|搜索|读取|检索|查看|翻一下|look up|search|query|\bread|fetch/gi],
        ['analyze', /分析|比较|对比|原因|为什么|可能是|说明|analy|compar|because|\bwhy\b|seems/gi],
        ['calc', /计算|求和|统计|百分比|合计|平均|加起来|calculat|\bsum\b|\bcount|percent|average/gi],
        ['verify', /核对|验证|确认|检查|是否正确|再看一下|对不对|verify|double-check|confirm|make sure|check/gi],
        ['code', /代码|函数|脚本|实现|正则|SQL|code|function|implement|regex/gi],
        ['conclude', /总结|结论|综上|所以|因此|最终|回答|答案|summar|conclu|so the answer|final answer|therefore/gi]
    ];
    function thinkPhaseOf(text) {
        const tail = String(text || '').slice(-280);
        let best = 'ponder';
        let bestAt = -1;
        for (const [phase, re] of THINK_PHASES) {
            re.lastIndex = 0;
            let match;
            while ((match = re.exec(tail))) if (match.index >= bestAt) { bestAt = match.index; best = phase; }
        }
        return best;
    }

    // 状态属于本次回复的临时 UI，不进入正文、聊天历史或模型上下文。
    function showThinking(message) {
        const main = message.querySelector('.dc-msg-main');
        const row = document.createElement('div');
        row.className = 'dc-activity';
        row.setAttribute('role', 'status');
        row.setAttribute('aria-live', 'polite');
        row.setAttribute('aria-atomic', 'true');
        row.innerHTML = '<span class="dc-activity-orbit" aria-hidden="true"><i></i><i></i><i></i></span><span class="dc-activity-text"></span><span class="dc-activity-time" aria-hidden="true"></span>';
        main.appendChild(row);
        // 用时随状态一起显示，让长时间的思考或工具调用看得出仍在进行
        const startedAt = Date.now();
        const clock = setInterval(() => {
            const seconds = Math.round((Date.now() - startedAt) / 1000);
            row.querySelector('.dc-activity-time').textContent = seconds >= 3 ? `${seconds}s` : '';
        }, 1000);
        message.setAttribute('aria-busy', 'true');
        const running = new Map();
        const approvals = new Set();
        let disposed = false;
        let gapTimer = null;
        // 思考过程：收到模型的思考内容时才出现；点击标题丝滑展开 / 收起，标题旁显示呼吸点、阶段词和用时
        const think = { el: null, text: '', phase: '', phaseAt: 0, active: false, ms: 0, since: 0, timer: null, gap: false, closeTimer: null, raf: 0 };
        const thinkSeconds = () => Math.max(1, Math.round((think.ms + (think.active ? Date.now() - think.since : 0)) / 1000));
        const paintThinkHead = () => {
            if (!think.el) return;
            think.el.classList.toggle('is-active', think.active);
            think.el.querySelector('.dc-think-label').textContent = think.active ? tx('thinkLabel') : `${tx('thinkDone')} ${thinkSeconds()}s`;
            const phase = think.el.querySelector('.dc-think-phase');
            phase.hidden = !think.active;
            if (!think.active) { phase.dataset.phase = ''; }
            else if (phase.dataset.phase !== think.phase) {
                phase.dataset.phase = think.phase;
                phase.textContent = tx(`thinkPhase_${think.phase}`);
                phase.classList.remove('is-changed');
                void phase.offsetWidth;
                phase.classList.add('is-changed');
            }
            think.el.querySelector('.dc-think-time').textContent = think.active ? `${thinkSeconds()}s` : '';
        };
        const setThinkOpen = (open, { instant = false } = {}) => {
            if (!think.el) return;
            const head = think.el.querySelector('.dc-think-head');
            const panel = think.el.querySelector('.dc-think-panel');
            const body = think.el.querySelector('.dc-think-body');
            if (!head || !panel || !body) return;
            clearTimeout(think.closeTimer);
            think.closeTimer = null;
            cancelAnimationFrame(think.raf);
            think.raf = 0;
            head.setAttribute('aria-expanded', String(open));
            const reduced = instant || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
            if (open) {
                body.hidden = false;
                body.scrollTop = body.scrollHeight;
                if (reduced) {
                    think.el.classList.add('is-open');
                } else {
                    void panel.offsetHeight;
                    think.raf = requestAnimationFrame(() => {
                        think.raf = 0;
                        if (head.getAttribute('aria-expanded') === 'true') {
                            think.el.classList.add('is-open');
                            body.scrollTop = body.scrollHeight;
                        }
                    });
                }
            } else {
                think.el.classList.remove('is-open');
                if (reduced) {
                    body.hidden = true;
                } else {
                    const doneClose = event => {
                        if (event && event.target !== panel) return;
                        if (event && event.propertyName && event.propertyName !== 'grid-template-rows') return;
                        clearTimeout(think.closeTimer);
                        think.closeTimer = null;
                        panel.removeEventListener('transitionend', doneClose);
                        if (head.getAttribute('aria-expanded') !== 'true') body.hidden = true;
                    };
                    panel.addEventListener('transitionend', doneClose);
                    think.closeTimer = setTimeout(() => doneClose(), 340);
                }
            }
        };
        const ensureThinkEl = () => {
            if (think.el) return think.el;
            think.el = document.createElement('div');
            think.el.className = 'dc-think';
            think.el.innerHTML = '<button type="button" class="dc-think-head" aria-expanded="false"><span class="dc-think-chevron" aria-hidden="true"></span><span class="dc-think-dot" aria-hidden="true"></span><span class="dc-think-label"></span><span class="dc-think-phase" hidden></span><span class="dc-think-time"></span></button><div class="dc-think-panel"><div class="dc-think-panel-inner"><div class="dc-think-body" hidden></div></div></div>';
            const head = think.el.querySelector('.dc-think-head');
            head.addEventListener('click', () => {
                setThinkOpen(head.getAttribute('aria-expanded') !== 'true');
            });
            const anchor = main.querySelector('.dc-tool-log, .dc-msg-body, .dc-activity');
            main.insertBefore(think.el, anchor || main.firstChild);
            return think.el;
        };
        const stopThinking = () => {
            if (!think.active) return;
            think.ms += Date.now() - think.since;
            think.active = false;
            think.gap = true;
            clearInterval(think.timer);
            think.timer = null;
            paintThinkHead();
        };
        const addThinking = delta => {
            ensureThinkEl();
            const body = think.el.querySelector('.dc-think-body');
            const follow = body.scrollHeight - body.scrollTop - body.clientHeight < 24;
            // 多步工具调用之间的思考分段显示
            if (think.gap && think.text) body.appendChild(Object.assign(document.createElement('hr'), { className: 'dc-think-sep' }));
            think.gap = false;
            body.appendChild(document.createTextNode(delta));
            think.text = `${think.text}${delta}`.slice(-4000);
            if (follow) body.scrollTop = body.scrollHeight;
            if (!think.active) {
                think.active = true;
                think.since = Date.now();
                think.timer = setInterval(paintThinkHead, 1000);
            }
            // 阶段词至少停留 1.2 秒，避免逐字闪动
            const next = thinkPhaseOf(think.text);
            if (!think.phase || (next !== think.phase && Date.now() - think.phaseAt > 1200)) { think.phase = next; think.phaseAt = Date.now(); }
            paintThinkHead();
            row.hidden = true;
            scrollThread();
        };
        const clearGap = () => { clearTimeout(gapTimer); gapTimer = null; };
        const show = (key, values) => {
            if (disposed || !message.isConnected) return;
            clearGap();
            message.classList.remove('is-writing');
            row.hidden = false;
            row.classList.toggle('is-waiting', key === 'activityApproval');
            row.querySelector('.dc-activity-text').textContent = tx(key, values);
            scrollThread();
        };
        const refresh = () => {
            if (approvals.size) show('activityApproval');
            else if (running.size) {
                const tool = [...running.values()].at(-1);
                const label = tx(`tool_${tool}`);
                show('activityTool', { tool: label !== `tool_${tool}` ? label : (/^mcp__.+?__(.+)$/.exec(tool)?.[1] ? `MCP · ${/^mcp__.+?__(.+)$/.exec(tool)[1]}` : tool) });
            }
            else show('activityOrganizing');
        };
        show('activityThinking');
        return {
            event(event) {
                if (disposed || !event) return;
                if (event.type === 'thinking') { addThinking(String(event.delta || '')); return; }
                if (event.type === 'compaction') {
                    stopThinking();
                    if (event.phase === 'start') { show('activityCompacting'); return; }
                    const k = value => `${Math.round(Number(value || 0) / 1000)}k`;
                    const note = document.createElement('div');
                    note.className = 'dc-msg-note dc-compact-note';
                    note.textContent = event.phase === 'done'
                        ? tx('autoCompactDone', { count: event.summarized || 0, before: k(event.beforeTokens), after: k(event.afterTokens) })
                        : tx('autoCompactFailed', { error: event.error || '' });
                    main.insertBefore(note, row);
                    if (running.size || approvals.size) refresh();
                    else show('activityThinking');
                    return;
                }
                if (event.type === 'tool_start') { stopThinking(); running.set(event.callId, event.tool); refresh(); }
                else if (event.type === 'approval') { approvals.add(event.callId); refresh(); }
                else if (event.type === 'approval_result') { approvals.delete(event.callId); refresh(); }
                else if (event.type === 'tool_result') { running.delete(event.callId); approvals.delete(event.callId); refresh(); }
            },
            // 后端的文字状态（如「正在用绘图模型识别图片…」「回答超出单次输出上限…」）直接显示；其他状态回到「正在思考」
            status(status) {
                if (running.size || approvals.size) return;
                show('activityThinking');
                if (typeof status === 'string' && status.trim()) row.querySelector('.dc-activity-text').textContent = status.trim();
            },
            streaming() {
                if (disposed) return;
                stopThinking();
                clearGap();
                row.hidden = true;
                message.classList.add('is-writing');
                // 连续输出时用正文光标；输出暂歇时恢复轻量状态，避免看起来卡住。
                gapTimer = setTimeout(() => {
                    if (running.size || approvals.size) refresh();
                    else show('activityResponding');
                }, 1000);
            },
            seedThinking({ chunks = [], ms = 0, active = false, open = false } = {}) {
                if (disposed || !chunks.length) return;
                ensureThinkEl();
                const body = think.el.querySelector('.dc-think-body');
                body.textContent = '';
                let full = '';
                for (const item of chunks) {
                    if (item?.sep) {
                        if (full) body.appendChild(Object.assign(document.createElement('hr'), { className: 'dc-think-sep' }));
                    } else if (item?.text) {
                        body.appendChild(document.createTextNode(item.text));
                        full += item.text;
                    }
                }
                think.text = full.slice(-4000);
                think.ms = Math.max(0, Number(ms) || 0);
                clearInterval(think.timer);
                think.timer = null;
                think.active = Boolean(active);
                if (think.active) {
                    think.since = Date.now();
                    think.timer = setInterval(paintThinkHead, 1000);
                    think.phase = thinkPhaseOf(think.text);
                    think.phaseAt = Date.now();
                    row.hidden = true;
                } else {
                    think.gap = Boolean(full);
                }
                paintThinkHead();
                setThinkOpen(Boolean(open), { instant: true });
            },
            finish() {
                disposed = true;
                clearGap();
                clearInterval(clock);
                stopThinking();
                row.remove();
                message.removeAttribute('aria-busy');
                message.classList.remove('is-writing');
            }
        };
    }

    // 平滑的逐段渲染，流式与本地介绍共用。
    function createRenderer(message, activity) {
        const body = message.querySelector('.dc-msg-body');
        let received = '';
        let visible = '';
        let timer = null;
        let resolveIdle = null;
        message.classList.add('is-streaming');
        // 增量渲染：围栏代码块以外的空行就是 Markdown 块的边界，边界之前的内容渲染一次后固定在 DOM 里，
        // 之后每帧只重画最后一段，长回答不再每 26ms 整条重新解析、整块替换（原来越写越卡）。
        const frozen = { len: 0, nodes: 0, last: null, scan: 0, safe: 0, fence: null, depth: 0 };
        const fenceOpen = line => { const m = String(line || '').match(/^ {0,3}(`{3,}|~{3,})(.*)$/); return !m || (m[1][0] === '`' && m[2].includes('`')) ? null : { char: m[1][0], size: m[1].length, info: m[2].trim() }; };
        const fenceClose = (line, fence) => { const m = String(line || '').match(/^\s*(`{3,}|~{3,})\s*$/); return Boolean(m && m[1][0] === fence.char && m[1].length >= fence.size); };
        const resetFrozen = () => { Object.assign(frozen, { len: 0, nodes: 0, last: null, scan: 0, safe: 0, fence: null, depth: 0 }); };
        function scanBoundaries() {
            for (;;) {
                const end = visible.indexOf('\n', frozen.scan);
                if (end < 0) return;
                const line = visible.slice(frozen.scan, end);
                frozen.scan = end + 1;
                if (frozen.fence) {
                    if (fenceClose(line, frozen.fence)) { if (frozen.depth) frozen.depth -= 1; else frozen.fence = null; }
                    else { const nested = fenceOpen(line.trimStart()); if (nested && nested.char === frozen.fence.char && nested.info) frozen.depth += 1; }
                } else if (fenceOpen(line)) { frozen.fence = fenceOpen(line); frozen.depth = 0; }
                else if (!line.trim()) frozen.safe = frozen.scan;
            }
        }
        function appendHtml(html) {
            const template = document.createElement('template');
            template.innerHTML = html;
            const count = template.content.childNodes.length;
            body.appendChild(template.content);
            return count;
        }
        function draw() {
            // 别的代码动过消息体（如插入了预览），固定部分对不上了：从头重画
            if (frozen.nodes && body.childNodes[frozen.nodes - 1] !== frozen.last) { resetFrozen(); body.textContent = ''; }
            scanBoundaries();
            while (body.childNodes.length > frozen.nodes) body.lastChild.remove();
            if (frozen.safe > frozen.len) {
                frozen.nodes += appendHtml(renderMarkdown(visible.slice(frozen.len, frozen.safe), message));
                frozen.len = frozen.safe;
                frozen.last = body.lastChild;
                if (!frozen.last) frozen.nodes = 0;
            }
            appendHtml(renderMarkdown(visible.slice(frozen.len), message));
            if (!body.childNodes.length) body.innerHTML = '&nbsp;';
        }
        const paint = () => {
            timer = null;
            const pending = received.length - visible.length;
            if (pending <= 0) {
                resolveIdle?.();
                return;
            }
            // 尾段很长（一整块超长代码没有可固定的边界）时降低重画频率，每次多推进一些，总耗时不再随长度平方增长
            const tail = visible.length - frozen.len;
            const delay = tail > 20000 ? 200 : tail > 6000 ? 90 : 26;
            const step = (pending > 800 ? 120 : pending > 240 ? 42 : pending > 60 ? 14 : Math.max(1, Math.ceil(pending / 4))) * Math.round(delay / 26);
            visible = received.slice(0, visible.length + step);
            const follow = nearBottom(); // 内容变高之前判断：一次长出很多时也要跟到底
            draw();
            if (follow) scrollThread(true);
            timer = setTimeout(paint, delay);
        };
        return {
            seed(initialText) {
                if (timer) { clearTimeout(timer); timer = null; }
                received = String(initialText || '');
                visible = received;
                resetFrozen();
                body.textContent = '';
                draw();
            },
            append(delta) {
                activity?.streaming();
                received += String(delta || '');
                if (!timer) timer = setTimeout(paint, 16);
            },
            idle() {
                if (!timer && visible.length >= received.length) return Promise.resolve();
                return new Promise(resolve => { resolveIdle = resolve; });
            },
            finish(finalText) {
                activity?.finish();
                if (timer) clearTimeout(timer);
                timer = null;
                received = String(finalText ?? received);
                visible = received;
                resetFrozen();
                const follow = nearBottom();
                body.innerHTML = renderMarkdown(received, message);
                message.classList.remove('is-streaming');
                if (follow) scrollThread(true);
                resolveIdle?.();
                return received;
            },
            current: () => received
        };
    }

    // ── 消息操作：图标按钮（复制 / 重新发送）+ 模型名 + 本次 Token 消耗 ──
    const ICON_ATTRS = 'viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';
    const ICONS = {
        copy: `<svg ${ICON_ATTRS}><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
        check: `<svg ${ICON_ATTRS}><path d="M20 6 9 17l-5-5"/></svg>`,
        speak: `<svg ${ICON_ATTRS}><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
        stopSpeak: `<svg ${ICON_ATTRS}><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`,
        retry: `<svg ${ICON_ATTRS}><path d="M3 12a9 9 0 1 0 2.64-6.36L3 8"/><path d="M3 3v5h5"/></svg>`,
        fork: `<svg ${ICON_ATTRS}><path d="M12 20V5"/><path d="m8 9 4-4 4 4"/><path d="M12 16a5 5 0 0 0-5-5H5"/><path d="m8 8-3 3 3 3"/></svg>`,
        thumbUp: `<svg ${ICON_ATTRS}><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>`,
        thumbDown: `<svg ${ICON_ATTRS}><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/></svg>`,
        feedback: `<svg ${ICON_ATTRS}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v4"/><path d="M12 14h.01"/></svg>`
    };
    const retryPayloads = new WeakMap();
    const LOCAL_VOTE_KEY = 'dragon_claw_msg_votes_v1';
    const FEEDBACK_REASONS = [
        { code: 'off_topic', key: 'reasonOffTopic' },
        { code: 'inaccurate', key: 'reasonInaccurate' },
        { code: 'tool_failed', key: 'reasonToolFailed' },
        { code: 'incomplete', key: 'reasonIncomplete' },
        { code: 'slow_format', key: 'reasonSlowFormat' }
    ];
    function feedbackReasonLabel(code) {
        const hit = FEEDBACK_REASONS.find(r => r.code === code);
        return hit ? tx(hit.key) : String(code || '');
    }
    function readLocalVotes() {
        try { return JSON.parse(localStorage.getItem(LOCAL_VOTE_KEY) || '{}') || {}; } catch { return {}; }
    }
    function readLocalVoteEntry(key) {
        const raw = readLocalVotes()[key];
        if (!raw) return { rating: '', reason: '' };
        if (typeof raw === 'string') return { rating: raw, reason: '' };
        return { rating: raw.rating || '', reason: raw.reason || '' };
    }
    function writeLocalVote(key, rating, reason = '') {
        if (!key) return;
        try {
            const map = readLocalVotes();
            if (rating) map[key] = rating === 'down' && reason ? { rating, reason } : rating;
            else delete map[key];
            const keys = Object.keys(map);
            if (keys.length > 300) for (const k of keys.slice(0, keys.length - 300)) delete map[k];
            localStorage.setItem(LOCAL_VOTE_KEY, JSON.stringify(map));
        } catch { /* ignore */ }
    }
    function voteCacheKey(message, text) {
        if (message?.dataset?.msgId) return `id:${message.dataset.msgId}`;
        const t = String(text || '').slice(0, 120);
        const time = message?.dataset?.dcTime || '';
        return t ? `txt:${time}:${t.length}:${t.slice(0, 40)}` : '';
    }
    function formatFullDateTime(value) {
        const date = parseChatTime(value);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleString(lang() === 'en-US' ? 'en-US' : 'zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    }
    function formatRelativeMsgTime(value) {
        const date = parseChatTime(value);
        const ms = date.getTime();
        if (!Number.isFinite(ms)) return '';
        const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
        if (diffSec < 60) return tx('justNow');
        const mins = Math.floor(diffSec / 60);
        if (mins < 60) return tx('minAgo', { n: mins });
        const hours = Math.floor(mins / 60);
        if (hours < 24) return tx('hourAgo', { n: hours });
        const days = Math.floor(hours / 24);
        if (days < 30) return tx('dayAgo', { n: days });
        const months = Math.floor(days / 30);
        if (months < 12) return tx('monthAgo', { n: months });
        return tx('yearAgo', { n: Math.floor(days / 365) });
    }
    function formatCompactSidebarTime(value) {
        const date = parseChatTime(value);
        const ms = date.getTime();
        if (!Number.isFinite(ms)) return '';
        const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
        if (diffSec < 60) return tx('sidebarNow');
        const mins = Math.floor(diffSec / 60);
        if (mins < 60) return `${mins}m`;
        const hours = Math.floor(mins / 60);
        if (hours < 24) return `${hours}h`;
        const days = Math.floor(hours / 24);
        if (days < 30) return `${days}d`;
        const months = Math.floor(days / 30);
        if (months < 12) return `${months}mo`;
        return `${Math.floor(days / 365)}y`;
    }
    function refreshRelativeTimes() {
        if (el.thread) {
            for (const node of el.thread.querySelectorAll('[data-dc-rel-time]')) {
                const ms = Number(node.dataset.dcRelTime);
                if (!Number.isFinite(ms)) continue;
                const text = formatRelativeMsgTime(ms);
                if (node.textContent !== text) node.textContent = text;
                const full = formatFullDateTime(ms);
                if (full && node.title !== full) node.title = full;
            }
        }
        if (el.chatList) {
            for (const node of el.chatList.querySelectorAll('[data-dc-sidebar-time]')) {
                const ms = Number(node.dataset.dcSidebarTime);
                if (!Number.isFinite(ms)) continue;
                const text = formatCompactSidebarTime(ms);
                if (node.textContent !== text) node.textContent = text;
            }
        }
    }
    function resolveMessageMs(message, createdAt) {
        if (createdAt !== undefined && createdAt !== null && createdAt !== '') {
            const parsed = parseChatTime(createdAt).getTime();
            if (Number.isFinite(parsed)) {
                if (message) message.dataset.dcTime = String(parsed);
                return parsed;
            }
        }
        const existing = Number(message?.dataset?.dcTime);
        if (Number.isFinite(existing) && existing > 0) return existing;
        const now = Date.now();
        if (message) message.dataset.dcTime = String(now);
        return now;
    }

    // 1234 → 1,234；12345 → 12.3K；1234567 → 1.23M
    function formatTokenCount(value) {
        const number = Math.max(0, Math.round(Number(value) || 0));
        const trim = text => text.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
        if (number < 10000) return number.toLocaleString('en-US');
        if (number < 1000000) return `${trim((number / 1000).toFixed(number < 100000 ? 1 : 0))}K`;
        return `${trim((number / 1000000).toFixed(2))}M`;
    }

    function iconButton(icon, label, attrs) {
        return `<button type="button" class="dc-msg-tool dc-msg-icon" ${attrs} title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${ICONS[icon]}</button>`;
    }

    // 每轮模型调用的速度汇总（与 backend/models/ai-round-tracker.js 的 summarizeRounds 一致）：平均 = 总输出 token ÷ 总生成时间
    function speedSummary(rounds = []) {
        const all = (Array.isArray(rounds) ? rounds : []).filter(Boolean);
        const list = all.filter(r => !r.timingEstimated && r.timingSource === 'request-stream' && !r.estimated && Number(r.tps) > 0);
        const nativeAll = all.filter(r => r.timingSource === 'native-metadata' && r.nativeStreamMs > 0 && r.nativeStreamTokens > 0 && Number.isFinite(r.nativeStreamTps));
        const reportedNative = nativeAll.filter(r => r.nativeStreamScope !== 'visible-output-observed');
        const native = reportedNative.length ? reportedNative : nativeAll;
        const estimatedList = all.filter(r => Number(r.tps) > 0);
        const nativeOnly = !list.length && native.length > 0;
        const isEstimated = !list.length && !native.length && estimatedList.length > 0;
        const effectiveList = list.length ? list : (native.length ? native : estimatedList);
        const speeds = nativeOnly ? native.map(r => r.nativeStreamTps) : effectiveList.map(r => Number(r.tps));
        const tokens = nativeOnly ? native.reduce((n,r)=>n+r.nativeStreamTokens,0) : (isEstimated ? estimatedList.reduce((n,r)=>n+Number(r.outputTokens||0),0) : list.reduce((n,r) => n + (r.decodeTokens ?? Math.max(0, r.outputTokens - 1)), 0));
        const ms = nativeOnly ? native.reduce((n,r)=>n+r.nativeStreamMs,0) : (isEstimated ? estimatedList.reduce((n,r)=>n+Number(r.generationMs||0),0) : list.reduce((n,r) => n + (Number(r.generationMs) || 0), 0));
        const first = all.find(r => typeof r.ttftMs === 'number' && Number.isFinite(r.ttftMs) && r.ttftMs >= 0);
        const observed = all.find(r => r.firstTextSource === 'workbuddy-native-sdk-log' && Number.isFinite(r.observedFirstTextMs) && r.observedFirstTextMs >= 0);
        const turn = all.find(r => typeof r.turnTtftMs === 'number' && Number.isFinite(r.turnTtftMs) && r.turnTtftMs >= 0);
        return { rounds: all.length, rateSamples: effectiveList.length, nativeOnly, isEstimated, observedStream: nativeOnly && native.some(r=>r.nativeStreamScope==='visible-output-observed'), min: speeds.length ? Math.min(...speeds) : null, max: speeds.length ? Math.max(...speeds) : null,
            avg: ms > 0 ? tokens * 1000 / ms : null, ttft: first?.ttftMs ?? turn?.turnTtftMs ?? observed?.observedFirstTextMs ?? null,
            observedTiming: !first && !turn && Boolean(observed),
            turnTiming: !first && Boolean(turn), estimated: isEstimated || all.some(r => r.estimated) };
    }
    const fmtTps = value => (value >= 100 ? Math.round(value) : Math.round(value * 10) / 10).toString();

    let metricsId = 0;
    function bindMetrics(card, trigger) {
        card.id = 'dc-metrics-' + ++metricsId;
        card.popover = 'auto';
        trigger.popoverTargetElement = card;
        let timer, pinned = false;
        function place() {
            const rect = trigger.getBoundingClientRect();
            if (!trigger.isConnected || rect.bottom < 0 || rect.top > innerHeight) return card.hidePopover();
            card.style.left = Math.max(8, Math.min(rect.left, innerWidth - card.offsetWidth - 8)) + 'px';
            const below = rect.bottom + 6;
            card.style.top = Math.max(8, Math.min(innerHeight - card.offsetHeight - 8,
                below + card.offsetHeight <= innerHeight ? below : rect.top - card.offsetHeight - 6)) + 'px';
        }
        const cancel = () => clearTimeout(timer);
        function hover(event) {
            cancel();
            if (event.pointerType === 'touch' || card.matches(':popover-open')) return;
            timer = setTimeout(() => { if (trigger.isConnected) { card.showPopover(); place(); } }, 420);
        }
        function leave() {
            cancel();
            if (!pinned) timer = setTimeout(() => card.hidePopover(), 160);
        }
        trigger.addEventListener('pointerenter', hover);
        trigger.addEventListener('pointerleave', leave);
        card.addEventListener('pointerenter', cancel);
        card.addEventListener('pointerleave', leave);
        trigger.addEventListener('click', event => {
            cancel();
            if (!pinned && card.matches(':popover-open')) event.preventDefault();
            pinned = !pinned;
        });
        card.addEventListener('toggle', () => {
            if (card.matches(':popover-open')) {
                place();
                window.addEventListener('resize', place);
                window.addEventListener('scroll', place, true);
            } else {
                pinned = false;
                window.removeEventListener('resize', place);
                window.removeEventListener('scroll', place, true);
            }
        });
    }

    function addMessageTools(message, text, { modelName = '', usage = null, rounds = null, createdAt = null, feedback = '', feedbackReason = '', allowFork = true } = {}) {
        if (!external.active) workspace()?.performance?.(message, rounds || []);
        nameSpeakers(message);
        const bar = document.createElement('div');
        bar.className = 'dc-msg-tools';
        const records = (Array.isArray(rounds) ? rounds : []).filter(Boolean);
        const input = records.length ? records.reduce((n,r) => n + (Number(r.inputTokens) || 0),0) : Number(usage?.inputTokens || 0);
        const output = records.length ? records.reduce((n,r) => n + (Number(r.outputTokens) || 0),0) : Number(usage?.outputTokens || 0);
        const speed = speedSummary(records);
        const en = lang() === 'en-US';
        // 缓存命中：多步调用每次都会重发前文，命中缓存的部分按缓存价计费（通常为原价一到两成）
        const cacheKnown = records.filter(r => Number.isFinite(Number(r.cachedInputTokens)) && r.cachedInputTokens !== null);
        const cached = cacheKnown.reduce((n,r) => n + Number(r.cachedInputTokens),0);
        const cacheInput = cacheKnown.reduce((n,r) => n + (Number(r.inputTokens) || 0),0);
        const cacheLine = cached > 0 && cacheInput > 0
            ? (en ? `Cache hit: ${cached.toLocaleString()} of ${cacheInput.toLocaleString()} input tokens (${Math.round(cached/cacheInput*100)}%), billed at the provider's cached rate. Each tool step resends the conversation, so summed input grows quickly; cached tokens are much cheaper.`
                : `缓存命中：${cached.toLocaleString()} / ${cacheInput.toLocaleString()} 输入 tokens（${Math.round(cached/cacheInput*100)}%），按供应商缓存价计费。多步工具调用每步都会重发前文，所以累计输入涨得快，但命中缓存的部分便宜得多。`)
            : '';
        const cacheBadge = cached > 0 && cacheInput > 0 ? (en ? ` (cached ${formatTokenCount(cached)})` : `（缓存 ${formatTokenCount(cached)}）`) : '';
        const rate = value => value === null ? '—' : fmtTps(value);
        const timing = speed.ttft === null ? '—' : (speed.ttft/1000).toFixed(2)+' s';
        const unavailable = speed.ttft === null
            ? (en ? 'The source did not provide request-stream timing. Token counts alone cannot establish decode TPS or TTFT.' : '来源未提供请求流式计时，仅有 Token 数无法计算真实 TPS 或 TTFT。')
            : (en ? 'TPS unavailable: the source did not provide per-request decode timing. TTFT is reported separately.' : 'TPS 未提供：来源没有逐请求解码计时。TTFT 按已上报数据单独展示。');
        const details = [
            tx('usageTitle', {input:input.toLocaleString(),output:output.toLocaleString()}),
            `${en?'Total tokens':'总 Token'}: ${(input+output).toLocaleString()}`,
            ...(cacheLine ? [cacheLine] : []),
            `TPS${speed.nativeOnly ? (speed.observedStream ? (en?' (observed text)':'（文字观测）') : (en?' (native stream)':'（原生流）')) : speed.isEstimated ? (en ? ' (estimated)' : '（估算）') : ''} ${en?'min / avg / max':'最低 / 平均 / 最高'}: ${rate(speed.min)} / ${rate(speed.avg)} / ${rate(speed.max)}`,
            `${speed.observedTiming ? (en?'First text (observed)':'首文字（观测）') : 'TTFT'}${speed.turnTiming ? (en?' (turn)':'（轮次级）') : speed.isEstimated ? (en ? ' (estimated)' : '（估算）') : ''}: ${timing}`,
            speed.rounds ? `${speed.rounds} ${en?'model calls':'次模型调用'} · ${en?'rate samples':'流速样本'} ${speed.rateSamples}` : (en?'Per-call records unavailable':'未提供逐次调用记录'),
            speed.avg === null ? (speed.observedTiming ? (en?'First text is measured from the recorded user turn to native SDK text arrival. It is not per-model-request TTFT; decode TPS remains unavailable.':'首文字为用户本轮消息到原生 SDK 收到文字的观测延迟，包含工具等等待，不是单次模型请求 TTFT；解码 TPS 仍未提供。') : unavailable) : speed.nativeOnly ? (speed.observedStream ? (en?'Observed text rate: visible output tokens (reasoning excluded) divided by native message start-to-end time. Only final text-only model calls are counted; chunk buffering may affect this rate.':'文字观测速率：扣除推理后的输出 Token ÷ 原生消息起止时长；仅统计最终纯文字调用，分块缓冲可能影响数值。') : (en?'Native reported output ÷ native streaming duration; includes reasoning tokens. Chunk buffering may affect this rate; it is not pure visible-text decode.':'原生输出 Token ÷ 原生 streamingDuration，包含推理 Token；分块缓冲可能影响数值，不等同于纯可见文字解码速度。')) : speed.isEstimated ? (en ? 'Rough estimation based on event timestamps and provider output tokens.' : '根据事件时间戳和供应商输出 Token 进行粗略估算。') : (en?'Decode only; duration-weighted average, excluding the first token.':'仅统计解码；平均按解码时长加权，排除首个 Token。'),
            ...(speed.estimated ? [tx('speedEstimated')] : []),
            ...(records.length > 3 ? [en ? 'Latest 3 calls:' : '最近 3 次调用：'] : []),
            ...records.slice(-3).map((r,i) => `#${Math.max(0,records.length-3)+i+1} ${r.model || ''}: ${en?'in':'输入'} ${r.inputTokens ?? '—'} / ${en?'out':'输出'} ${r.outputTokens ?? '—'}; ${en?'cache read':'缓存读取'} ${r.cachedInputTokens ?? '—'}; TPS ${r.timingSource === 'native-metadata' && r.nativeStreamTps > 0 ? fmtTps(r.nativeStreamTps)+' ('+(en?'native':'原生流')+')' : (!r.timingEstimated && r.timingSource === 'request-stream' && r.tps > 0) || (r.timingEstimated && r.tps > 0) ? fmtTps(r.tps)+(r.timingEstimated ? (en?' (est.)':'（估）') : '') : '—'}; TTFT ${typeof r.ttftMs === 'number' ? (r.ttftMs/1000).toFixed(2)+' s'+(r.timingEstimated ? (en?' (est.)':'（估）') : '') : '—'}`)
        ];
        if (Array.isArray(rounds) && rounds.length) message.dcRounds = rounds;
        const msgMs = resolveMessageMs(message, createdAt);
        const relTime = formatRelativeMsgTime(msgMs);
        const fullTime = formatFullDateTime(msgMs);
        const localVote = readLocalVoteEntry(voteCacheKey(message, text));
        const savedVote = feedback || localVote.rating || '';
        const savedReason = savedVote === 'down' ? (feedbackReason || localVote.reason || '') : '';
        if (savedReason) message.dataset.feedbackReason = savedReason;
        else delete message.dataset.feedbackReason;
        const upActive = savedVote === 'up' ? ' is-active' : '';
        const downActive = savedVote === 'down' ? ' is-active' : '';
        bar.innerHTML = `${iconButton('copy', tx('copy'), 'data-dc-copy')}${iconButton('speak', tx('speakTitle'), 'data-dc-speak')}${allowFork ? iconButton('fork', tx('fork'), 'data-dc-fork') : ''}<button type="button" class="dc-msg-tool dc-msg-icon${upActive}" data-dc-vote="up" aria-pressed="${savedVote === 'up'}" title="${escapeHtml(tx('voteUp'))}" aria-label="${escapeHtml(tx('voteUp'))}">${ICONS.thumbUp}</button><button type="button" class="dc-msg-tool dc-msg-icon${downActive}" data-dc-vote="down" aria-pressed="${savedVote === 'down'}" title="${escapeHtml(tx('voteDown'))}" aria-label="${escapeHtml(tx('voteDown'))}">${ICONS.thumbDown}</button>${relTime ? `<span class="dc-msg-time" data-dc-rel-time="${msgMs}" title="${escapeHtml(fullTime)}">${escapeHtml(relTime)}</span>` : ''}${iconButton('feedback', tx('feedback'), 'data-dc-feedback')}
            ${modelName ? `<span class="dc-msg-model" title="${escapeHtml(tx('modelCurrent', { name: modelName }))}">${escapeHtml(modelName)}</span>` : ''}`;
        if (records.length || modelName || input || output) {
            const disclosure = document.createElement('div');
            disclosure.className = 'dc-msg-metrics';
            disclosure.innerHTML = `<button type="button">
            ${records.length || input || output ? `<span class="dc-msg-usage">${escapeHtml(tx('usageText', { input: formatTokenCount(input) + cacheBadge, output: formatTokenCount(output) }))}${speed.estimated ? ' ≈' : ''}</span>` : ''}
            <span class="dc-msg-speed">${escapeHtml(`TPS${speed.nativeOnly ? (speed.observedStream ? (en?' (observed text)':'（文字观测）') : (en?' (native)':'（原生流）')) : speed.isEstimated ? (en ? ' (est.)' : '（估）') : ''} ${rate(speed.min)}/${rate(speed.avg)}/${rate(speed.max)} · ${speed.observedTiming ? (en?'First text (observed)':'首文字（观测）') : 'TTFT'}${speed.turnTiming ? (en ? ' (turn)' : '（轮次）') : speed.isEstimated ? (en ? ' (est.)' : '（估）') : ''} ${timing}${speed.rounds ? ' · '+tx('speedRounds', {n:speed.rounds}) : ''}`)}</span>
            </button><div class="dc-metric-details"></div>`;
            const card = disclosure.lastElementChild;
            const heading = document.createElement('strong');
            heading.textContent = en ? 'Reply metrics' : '回复用量';
            card.append(heading);
            for (const line of details) {
                const row = document.createElement('p');
                if (line.startsWith('#')) row.className = 'dc-metric-call';
                const metric = /^(总 Token|Total tokens|TPS[^:]*|TTFT[^:]*|首文字（观测）|First text \(observed\)):\s*(.*)$/.exec(line);
                if (metric) {
                    row.className = 'dc-metric-value';
                    const value = document.createElement('b');
                    value.textContent = metric[2];
                    row.append(metric[1], value);
                } else row.textContent = line;
                card.append(row);
            }
            bindMetrics(card, disclosure.firstElementChild);
            bar.appendChild(disclosure);
        }
        bar.querySelector('[data-dc-copy]').dataset.dcCopy = text;
        message.querySelector('.dc-msg-main').appendChild(bar);
    }

    // 用户消息：时间 + 复制 + 朗读 + 重新发送（右对齐常显，与 AI 底栏视觉统一）
    function addUserTools(message, content, displayText = content, { createdAt = null, allowRetry = true } = {}) {
        const bar = document.createElement('div');
        bar.className = 'dc-msg-tools';
        const msgMs = resolveMessageMs(message, createdAt);
        const relTime = formatRelativeMsgTime(msgMs);
        const fullTime = formatFullDateTime(msgMs);
        bar.innerHTML = `${relTime ? `<span class="dc-msg-time" data-dc-rel-time="${msgMs}" title="${escapeHtml(fullTime)}">${escapeHtml(relTime)}</span>` : ''}${iconButton('copy', tx('copy'), 'data-dc-copy')}${iconButton('speak', tx('speakTitle'), 'data-dc-speak')}${allowRetry ? iconButton('retry', tx('retry'), 'data-dc-retry') : ''}`;
        bar.querySelector('[data-dc-copy]').dataset.dcCopy = displayText;
        if (allowRetry) retryPayloads.set(message, { content, displayText });
        message.querySelector('.dc-msg-main').appendChild(bar);
    }

    // ── Fish Audio 快速朗读（任意消息一键朗读 + 右键切音色 + 长文分句预取 + LRU 缓存）──
    const READ_ALOUD_VOICE_KEY = 'dragon_claw_tts_voice_v1';
    const READ_ALOUD_CACHE_MAX = 24;
    const readAloud = {
        enabled: false,
        voices: [],
        defaultVoiceId: '',
        selectedVoiceId: '',
        identity: '',
        statusSeq: 0,
        seq: 0,
        activeButton: null,
        controller: null,
        audio: null,
        cancelPlay: null,
        menu: null,
        menuButton: null,
        cache: new Map()
    };

    function selectedReadAloudVoiceId() {
        const serverSaved = readAloud.selectedVoiceId;
        if (serverSaved && (!readAloud.voices.length || readAloud.voices.some(v => v.id === serverSaved))) return serverSaved;
        let saved = '';
        try { saved = localStorage.getItem(READ_ALOUD_VOICE_KEY) || ''; } catch { /* ignore */ }
        if (saved && (!readAloud.voices.length || readAloud.voices.some(v => v.id === saved))) return saved;
        return readAloud.defaultVoiceId || readAloud.voices[0]?.id || '';
    }

    function saveReadAloudVoiceId(voiceId, { syncServer = true } = {}) {
        readAloud.selectedVoiceId = String(voiceId || '');
        try {
            if (voiceId) localStorage.setItem(READ_ALOUD_VOICE_KEY, voiceId);
            else localStorage.removeItem(READ_ALOUD_VOICE_KEY);
        } catch { /* ignore */ }
        if (syncServer && authHeaders().Authorization) {
            fetch('/api/ai/speech/read-aloud/voice', {
                method: 'PUT',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', ...authHeaders() },
                body: JSON.stringify({ voiceId: voiceId || '' })
            }).catch(() => {});
        }
    }

    function applyReadAloudVisibility(enabled) {
        readAloud.enabled = Boolean(enabled);
        el.root?.classList.toggle('dc-has-read-aloud', readAloud.enabled);
        if (!readAloud.enabled) {
            closeSpeakVoiceMenu();
            stopReadAloud();
        }
    }

    async function refreshReadAloudCapability(force = false) {
        const identity = chatIdentity();
        if (!authHeaders().Authorization) {
            readAloud.identity = identity;
            readAloud.voices = [];
            readAloud.defaultVoiceId = '';
            applyReadAloudVisibility(false);
            return false;
        }
        if (!force && readAloud.identity === identity && readAloud.statusSeq > 0) return readAloud.enabled;
        readAloud.identity = identity;
        const seq = ++readAloud.statusSeq;
        try {
            const res = await fetch('/api/ai/speech/read-aloud', {
                credentials: 'same-origin',
                headers: authHeaders(),
                cache: 'no-store'
            });
            if (seq !== readAloud.statusSeq) return readAloud.enabled;
            const data = res.ok ? await res.json().catch(() => null) : null;
            if (seq !== readAloud.statusSeq) return readAloud.enabled;
            if (data?.enabled) {
                readAloud.voices = Array.isArray(data.voices) ? data.voices : [];
                readAloud.defaultVoiceId = String(data.defaultVoiceId || readAloud.voices[0]?.id || '');
                const serverSelected = String(data.selectedVoiceId || '');
                if (serverSelected && readAloud.voices.some(v => v.id === serverSelected)) {
                    saveReadAloudVoiceId(serverSelected, { syncServer: false });
                }
                applyReadAloudVisibility(true);
                return true;
            }
        } catch { /* 保持隐藏 */ }
        if (seq === readAloud.statusSeq) {
            readAloud.voices = [];
            readAloud.defaultVoiceId = '';
            applyReadAloudVisibility(false);
        }
        return false;
    }

    function cleanSpeakPlainText(raw) {
        return String(raw || '')
            .replace(/\s*（\s*本轮调用工具\s*\d+\s*次[^）]*）\s*$/u, '')
            .replace(/```[\s\S]*?```/g, ' ')
            .replace(/`([^`]+)`/g, '$1')
            .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
            .replace(/https?:\/\/\S+/g, ' ')
            .replace(/^#{1,6}\s+/gm, '')
            .replace(/^>\s?/gm, '')
            .replace(/[*_~]+/g, '')
            .replace(/\|/g, ' ')
            .replace(/\r\n?/g, '\n')
            .replace(/[ \t]+/g, ' ')
            .replace(/\n{2,}/g, '\n')
            .trim();
    }

    function splitLongSentence(sentence, limit) {
        const out = [];
        let rest = String(sentence || '').trim();
        while (rest.length > limit) {
            const head = rest.slice(0, limit);
            let cut = -1;
            for (const sep of ['，', '、', ',', '：', ':', '؛', '،', ' ']) {
                const idx = head.lastIndexOf(sep);
                if (idx >= Math.floor(limit * 0.45)) { cut = Math.max(cut, idx + 1); }
            }
            if (cut <= 0) cut = limit;
            const piece = rest.slice(0, cut).trim();
            if (piece) out.push(piece);
            rest = rest.slice(cut).trim();
        }
        if (rest) out.push(rest);
        return out;
    }

    function splitReadAloudChunks(raw) {
        const cleaned = cleanSpeakPlainText(raw);
        if (!cleaned) return [];
        const flat = cleaned.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
        if (flat.length <= 180) return [flat];
        const sentences = [];
        for (const line of cleaned.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            const parts = trimmed.match(/[^。！？!?；;…؟؛.]+(?:[。！？!?；;…؟؛]+|\.(?=\s|$))?|\S+/gu) || [trimmed];
            for (const part of parts) {
                const p = part.trim();
                if (p) sentences.push(p);
            }
        }
        const chunks = [];
        let current = '';
        const pushCurrent = () => {
            if (current.trim()) chunks.push(current.trim());
            current = '';
        };
        for (const sentence of sentences) {
            const limit = chunks.length === 0 ? 110 : 260;
            if (sentence.length > limit) {
                pushCurrent();
                for (const piece of splitLongSentence(sentence, limit)) {
                    if (chunks.length < 16) chunks.push(piece);
                }
                continue;
            }
            const candidate = current ? `${current} ${sentence}` : sentence;
            if (candidate.length > limit && current) {
                pushCurrent();
                current = sentence;
            } else {
                current = candidate;
            }
            if (chunks.length >= 16) break;
        }
        if (chunks.length < 16) pushCurrent();
        return chunks.slice(0, 16);
    }

    function setSpeakButtonState(button, mode) {
        if (!button) return;
        button.classList.toggle('is-loading', mode === 'loading');
        button.classList.toggle('is-speaking', mode === 'speaking');
        if (mode === 'loading') {
            button.innerHTML = ICONS.speak;
            button.setAttribute('aria-busy', 'true');
            button.setAttribute('aria-pressed', 'true');
            button.title = tx('speakLoading');
            button.setAttribute('aria-label', tx('speakLoading'));
        } else if (mode === 'speaking') {
            button.innerHTML = ICONS.stopSpeak;
            button.removeAttribute('aria-busy');
            button.setAttribute('aria-pressed', 'true');
            button.title = tx('speakStop');
            button.setAttribute('aria-label', tx('speakStop'));
        } else {
            button.innerHTML = ICONS.speak;
            button.removeAttribute('aria-busy');
            button.setAttribute('aria-pressed', 'false');
            button.title = tx('speakTitle');
            button.setAttribute('aria-label', tx('speakTitle'));
        }
    }

    function closeSpeakVoiceMenu() {
        if (readAloud.menu) {
            readAloud.menu.remove();
            readAloud.menu = null;
            readAloud.menuButton = null;
        }
    }

    function stopReadAloud() {
        readAloud.seq += 1;
        if (readAloud.controller) {
            try { readAloud.controller.abort(); } catch { /* ignore */ }
            readAloud.controller = null;
        }
        if (readAloud.cancelPlay) {
            try { readAloud.cancelPlay(); } catch { /* ignore */ }
            readAloud.cancelPlay = null;
        }
        if (readAloud.audio) {
            try {
                readAloud.audio.pause();
                readAloud.audio.removeAttribute('src');
                readAloud.audio.load();
            } catch { /* ignore */ }
            readAloud.audio = null;
        }
        if (readAloud.activeButton) {
            setSpeakButtonState(readAloud.activeButton, 'idle');
            readAloud.activeButton = null;
        }
    }

    function cacheReadAloudUrl(key, url) {
        if (readAloud.cache.has(key)) {
            const old = readAloud.cache.get(key);
            readAloud.cache.delete(key);
            if (old && old !== url) try { URL.revokeObjectURL(old); } catch { /* ignore */ }
        }
        readAloud.cache.set(key, url);
        while (readAloud.cache.size > READ_ALOUD_CACHE_MAX) {
            const oldestKey = readAloud.cache.keys().next().value;
            const oldestUrl = readAloud.cache.get(oldestKey);
            readAloud.cache.delete(oldestKey);
            if (oldestUrl) try { URL.revokeObjectURL(oldestUrl); } catch { /* ignore */ }
        }
    }

    async function fetchReadAloudChunkUrl(chunkText, voiceId, turnId, signal) {
        const cacheKey = `${voiceId || 'default'}::${chunkText}`;
        if (readAloud.cache.has(cacheKey)) {
            const cached = readAloud.cache.get(cacheKey);
            readAloud.cache.delete(cacheKey);
            readAloud.cache.set(cacheKey, cached);
            return cached;
        }
        const res = await fetch('/api/ai/speech/read-aloud', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify({ text: chunkText, voice: voiceId || undefined, turnId }),
            signal
        });
        if (!res.ok) {
            const payload = await res.json().catch(() => ({}));
            const err = new Error(payload?.error || tx('speakFailed'));
            err.status = res.status;
            err.code = payload?.code || '';
            throw err;
        }
        const blob = await res.blob();
        if (!blob || blob.size === 0) throw new Error(tx('speakFailed'));
        const url = URL.createObjectURL(blob);
        cacheReadAloudUrl(cacheKey, url);
        return url;
    }

    function playAudioUrl(audio, url, seq) {
        return new Promise((resolve, reject) => {
            if (readAloud.seq !== seq) return resolve();
            let settled = false;
            const finish = err => {
                if (settled) return;
                settled = true;
                audio.onended = null;
                audio.onerror = null;
                if (readAloud.cancelPlay === cancel) readAloud.cancelPlay = null;
                if (err) reject(err);
                else resolve();
            };
            const cancel = () => finish();
            readAloud.cancelPlay = cancel;
            audio.onended = () => finish();
            audio.onerror = () => finish(new Error(tx('speakFailed')));
            audio.src = url;
            const playPromise = audio.play();
            if (playPromise && typeof playPromise.then === 'function') {
                playPromise.catch(err => {
                    if (readAloud.seq !== seq || err?.name === 'AbortError') finish();
                    else finish(err);
                });
            }
        });
    }

    function readMessageSpeakText(button) {
        const bar = button?.closest?.('.dc-msg-tools');
        const raw = bar?.querySelector('[data-dc-copy]')?.dataset.dcCopy;
        if (raw && String(raw).trim()) return raw;
        return button?.closest?.('.dc-msg')?.querySelector('.dc-msg-body')?.textContent || '';
    }

    async function toggleSpeakMessage(button) {
        if (!button) return;
        closeSpeakVoiceMenu();
        if (readAloud.activeButton === button) {
            stopReadAloud();
            return;
        }
        stopReadAloud();
        if (!readAloud.enabled) return;
        const chunks = splitReadAloudChunks(readMessageSpeakText(button));
        if (!chunks.length) {
            showToast(tx('speakEmpty'));
            return;
        }
        const seq = ++readAloud.seq;
        const controller = new AbortController();
        const turnId = `ra-${Date.now()}-${seq}`;
        const voiceId = selectedReadAloudVoiceId();
        const audio = new Audio();
        audio.preload = 'auto';
        readAloud.activeButton = button;
        readAloud.controller = controller;
        readAloud.audio = audio;
        setSpeakButtonState(button, 'loading');
        try {
            let nextPromise = fetchReadAloudChunkUrl(chunks[0], voiceId, turnId, controller.signal);
            nextPromise.catch(() => {});
            for (let i = 0; i < chunks.length; i += 1) {
                const url = await nextPromise;
                if (readAloud.seq !== seq || controller.signal.aborted) return;
                if (i + 1 < chunks.length) {
                    nextPromise = fetchReadAloudChunkUrl(chunks[i + 1], voiceId, turnId, controller.signal);
                    nextPromise.catch(() => {});
                }
                setSpeakButtonState(button, 'speaking');
                await playAudioUrl(audio, url, seq);
                if (readAloud.seq !== seq || controller.signal.aborted) return;
            }
            if (readAloud.seq === seq) stopReadAloud();
        } catch (err) {
            if (readAloud.seq !== seq || controller.signal.aborted || err?.name === 'AbortError') return;
            if (err?.status === 403 || err?.code === 'VOICE_CREATOR_FORBIDDEN') {
                readAloud.voices = [];
                readAloud.defaultVoiceId = '';
                applyReadAloudVisibility(false);
            } else {
                stopReadAloud();
            }
            showToast(err?.message || tx('speakFailed'));
        }
    }

    function openSpeakVoiceMenu(button) {
        if (!button || !readAloud.enabled || !readAloud.voices.length) return;
        closeSpeakVoiceMenu();
        const currentId = selectedReadAloudVoiceId();
        const en = lang() === 'en-US';
        const menu = document.createElement('div');
        menu.className = 'dc-voice-menu';
        menu.setAttribute('role', 'menu');
        const head = document.createElement('div');
        head.className = 'dc-voice-menu-head';
        head.textContent = tx('speakVoiceTitle');
        const list = document.createElement('div');
        list.className = 'dc-voice-menu-list';
        for (const v of readAloud.voices) {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = `dc-voice-menu-item${v.id === currentId ? ' is-active' : ''}`;
            item.setAttribute('role', 'menuitemradio');
            item.setAttribute('aria-checked', String(v.id === currentId));
            item.dataset.dcVoiceId = v.id;
            const displayName = en ? (v.nameEn || v.name) : v.name;
            const sourceTag = v.source === 'own' ? (en ? 'My voice' : '自建') : v.source === 'favorite' ? (en ? 'Saved' : '收藏') : '';
            const meta = [sourceTag, v.gender, v.accent].filter(Boolean).join(' · ');
            item.innerHTML = `<span class="dc-voice-name">${escapeHtml(displayName)}</span>${meta ? `<span class="dc-voice-meta">${escapeHtml(meta)}</span>` : ''}${v.id === currentId ? '<span class="dc-voice-check" aria-hidden="true">✓</span>' : ''}`;
            item.addEventListener('click', () => {
                saveReadAloudVoiceId(v.id);
                const restartBtn = readAloud.activeButton === button ? button : null;
                closeSpeakVoiceMenu();
                showToast(tx('speakVoiceSwitched', { name: displayName }));
                if (restartBtn) {
                    stopReadAloud();
                    toggleSpeakMessage(restartBtn);
                }
            });
            list.appendChild(item);
        }
        menu.append(head, list);
        document.body.appendChild(menu);
        const rect = button.getBoundingClientRect();
        const menuW = menu.offsetWidth || 228;
        const menuH = menu.offsetHeight || 260;
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
        const top = rect.bottom + 6 + menuH <= window.innerHeight
            ? rect.bottom + 6
            : Math.max(8, rect.top - menuH - 6);
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
        readAloud.menu = menu;
        readAloud.menuButton = button;
    }

    async function forkFromMessage(button) {
        const message = button?.closest?.('.dc-msg');
        if (!message || button.classList.contains('is-busy')) return;
        if (state.controller || state.restoring) {
            showToast(tx('chatBusy'));
            return;
        }
        button.classList.add('is-busy');
        button.disabled = true;
        try {
            const suffix = lang() === 'en-US' ? 'Branch' : '分支';
            let res;
            if (!external.active && state.sessionId) {
                const upToMessageId = message.dataset.msgId || '';
                res = await fetch(`/api/ai/sessions/${encodeURIComponent(state.sessionId)}/fork`, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json', ...authHeaders() },
                    body: JSON.stringify({ upToMessageId, titleSuffix: suffix })
                });
            } else {
                const rows = [...el.thread.querySelectorAll(':scope > .dc-msg')];
                const idx = rows.indexOf(message);
                const slice = (idx >= 0 ? rows.slice(0, idx + 1) : rows).map(node => ({
                    role: node.classList.contains('dc-msg--ai') ? 'model' : 'user',
                    content: node.querySelector('.dc-msg-tools [data-dc-copy]')?.dataset.dcCopy || node.querySelector('.dc-msg-body')?.textContent?.trim() || '',
                    modelName: node.querySelector('.dc-msg-model')?.textContent?.trim() || ''
                })).filter(item => item.content);
                const bannerTitle = el.thread.querySelector('.desktop-agent-banner b')?.textContent?.trim() || '';
                res = await fetch('/api/ai/sessions/fork-messages', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json', ...authHeaders() },
                    body: JSON.stringify({ title: bannerTitle, messages: slice, titleSuffix: suffix })
                });
            }
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.sessionId) throw new Error(data.error || `HTTP ${res.status}`);
            showToast(tx('forked'));
            if (external.active) exitExternal();
            await loadChatList();
            await openSession({ id: data.sessionId, title: data.title || '' });
        } catch (error) {
            showToast(error?.message ? `${tx('forkFailed')}：${error.message}` : tx('forkFailed'));
        } finally {
            button.classList.remove('is-busy');
            button.disabled = false;
        }
    }

    function removeFeedbackGuide(message) {
        message?.querySelector('.dc-fb-guide')?.remove();
    }

    function renderFeedbackGuide(message, selectedReason = '') {
        const main = message?.querySelector('.dc-msg-main');
        const bar = message?.querySelector('.dc-msg-tools');
        if (!main || !bar) return;
        let guide = main.querySelector('.dc-fb-guide');
        if (!guide) {
            guide = document.createElement('div');
            guide.className = 'dc-fb-guide';
            guide.setAttribute('role', 'region');
            guide.setAttribute('aria-label', tx('voteReasonPrompt'));
            bar.insertAdjacentElement('afterend', guide);
        }
        const chips = FEEDBACK_REASONS.map(item => {
            const active = selectedReason === item.code ? ' is-selected' : '';
            return `<button type="button" class="dc-fb-chip${active}" data-dc-fb-reason="${item.code}" aria-pressed="${selectedReason === item.code}">${escapeHtml(tx(item.key))}</button>`;
        }).join('');
        guide.innerHTML = `
            <span class="dc-fb-label">${escapeHtml(selectedReason ? tx('voteReasonSaved') : tx('voteReasonPrompt'))}</span>
            <div class="dc-fb-chips">${chips}</div>
            <button type="button" class="dc-fb-report" data-dc-fb-report>${ICONS.feedback}<span>${escapeHtml(tx('voteReasonReport'))}</span></button>
            <button type="button" class="dc-fb-close" data-dc-fb-close title="${escapeHtml(tx('voteReasonClose'))}" aria-label="${escapeHtml(tx('voteReasonClose'))}">×</button>
        `;
    }

    function persistMessageFeedback(message, bar, rating, reason = '') {
        const copyTextValue = bar?.querySelector('[data-dc-copy]')?.dataset.dcCopy || '';
        const cleanReason = rating === 'down' ? String(reason || '') : '';
        if (cleanReason) message.dataset.feedbackReason = cleanReason;
        else delete message.dataset.feedbackReason;
        writeLocalVote(voteCacheKey(message, copyTextValue), rating, cleanReason);
        if (!external.active && state.sessionId && message.dataset.msgId) {
            fetch(`/api/ai/sessions/${encodeURIComponent(state.sessionId)}/messages/${encodeURIComponent(message.dataset.msgId)}/feedback`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', ...authHeaders() },
                body: JSON.stringify({ rating, reason: cleanReason })
            }).catch(() => {});
        }
    }

    async function toggleMessageVote(button) {
        const message = button?.closest?.('.dc-msg');
        const bar = button?.closest?.('.dc-msg-tools');
        if (!message || !bar) return;
        const kind = button.dataset.dcVote === 'down' ? 'down' : 'up';
        const next = button.classList.contains('is-active') ? '' : kind;
        for (const btn of bar.querySelectorAll('[data-dc-vote]')) {
            const active = btn.dataset.dcVote === next;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-pressed', String(active));
        }
        const keepReason = next === 'down' ? (message.dataset.feedbackReason || '') : '';
        persistMessageFeedback(message, bar, next, keepReason);
        if (next === 'down') {
            renderFeedbackGuide(message, keepReason);
        } else {
            removeFeedbackGuide(message);
        }
        if (next) showToast(tx(next === 'up' ? 'votedUp' : 'votedDown'));
    }

    function selectFeedbackReason(button) {
        const message = button?.closest?.('.dc-msg');
        const bar = message?.querySelector('.dc-msg-tools');
        if (!message || !bar) return;
        const code = String(button.dataset.dcFbReason || '').trim();
        const nextReason = message.dataset.feedbackReason === code ? '' : code;
        persistMessageFeedback(message, bar, 'down', nextReason);
        renderFeedbackGuide(message, nextReason);
        if (nextReason) showToast(`${tx('voteReasonSaved')}：${feedbackReasonLabel(nextReason)}`);
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            // 非安全上下文（http 局域网访问）没有 Clipboard API：退回 execCommand
            const area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.cssText = 'position:fixed;top:-1000px;opacity:0';
            document.body.appendChild(area);
            area.select();
            let ok = false;
            try { ok = document.execCommand('copy'); } catch { ok = false; }
            area.remove();
            return ok;
        }
    }

    function toolIntro(tool) {
        const lines = [`**${tool.icon ? `${tool.icon} ` : ''}${tool.title}** — ${tool.description}`];
        if (tool.where) lines.push('', `**${tx('introWhere')}** ${tool.where}`);
        if (tool.tags?.length) {
            lines.push('', `**${tx('introCan')}**`, ...tool.tags.slice(0, 5).map(tag => `- ${tag}`));
        }
        const meta = [tx('introGroup', { group: tool.group }), tool.updatedText ? tx('introUpdated', { time: tool.updatedText }) : ''].filter(Boolean).join(' · ');
        lines.push('', `> ${meta}`, '', tx('introFooter'));
        return lines.join('\n');
    }

    async function introduceTool(toolId) {
        const tool = tools().find(item => item.id === toolId)
            || capabilityTools().find(item => item.id === toolId);
        if (!tool || state.controller) return;
        state.focusedTool = tool;
        setChatting(true);
        const question = tx('tryTool', { name: tool.title });
        addMessage('user', question);
        const reply = addMessage('ai');
        const activity = showThinking(reply);
        await new Promise(resolve => setTimeout(resolve, prefersReducedMotion() ? 0 : 420));
        const intro = toolIntro(tool);
        const renderer = createRenderer(reply, activity);
        renderer.append(intro);
        await renderer.idle();
        renderer.finish(intro);
        state.messages.push({ role: 'user', content: question }, { role: 'model', content: intro });
        const actions = `
            <a class="dc-action dc-action--primary" href="${escapeHtml(tool.href)}">${escapeHtml(tx('introOpen', { name: tool.title }))} <span aria-hidden="true">↗</span></a>
            <button type="button" class="dc-action" data-dc-ask="${escapeHtml(tx('askLogic', { name: tool.title, href: tool.href }))}" data-dc-display="${escapeHtml(tx('introAskLogic'))}">${escapeHtml(tx('introAskLogic'))}</button>
            <button type="button" class="dc-action" data-dc-ask="${escapeHtml(tx('askHow', { name: tool.title, href: tool.href }))}" data-dc-display="${escapeHtml(tx('introAskHow'))}">${escapeHtml(tx('introAskHow'))}</button>`;
        const actionRow = document.createElement('div');
        actionRow.className = 'dc-actions';
        actionRow.innerHTML = actions;
        reply.querySelector('.dc-msg-main').appendChild(actionRow);
        scrollThread(true);
        el.input.focus();
    }

    // 提供给模型的上下文：平台工具目录 + 当前聚焦工具，便于推荐时给出真实链接。
    function buildContext() {
        const catalog = tools().map(tool => `- ${tool.title}｜${tool.href}｜${tool.group}｜${tool.description.slice(0, 90)}`);
        const focus = state.focusedTool
            ? `当前对话聚焦的工具：${state.focusedTool.title}（${state.focusedTool.href}）— ${state.focusedTool.description}\n\n`
            : '';
        let context = `${focus}平台工具目录（名称｜路径｜分类｜简介）：\n`;
        for (const line of catalog) {
            if (context.length + line.length > CONTEXT_MAX_CHARS) break;
            context += `${line}\n`;
        }
        // 藏在工具内部的插件与脚本：便于回答「平台有哪些插件 / 某个脚本在哪」
        const caps = capabilityTools().map(item => `- ${item.title}｜${item.href}｜${item.group}｜${item.where}｜${item.description.slice(0, 80)}`);
        if (caps.length && context.length < CONTEXT_MAX_CHARS - 200) {
            context += `\n平台插件与脚本（名称｜入口｜类别｜位置｜简介）：\n`;
            for (const line of caps) {
                if (context.length + line.length > CONTEXT_MAX_CHARS) break;
                context += `${line}\n`;
            }
        }
        return context;
    }

    // ── 工具数据：浏览器本地部分 ─────────────────────
    // 服务端快照/状态/数据库由后端直接读取；只存在用户浏览器 localStorage 的工具数据由这里随问题附带，
    // 后端（ai-tool-data-service.js）再统一匹配工具并压缩成摘要。键名来自 /api/ai/tool-local-keys。
    const DATA_INTENT_RE = /多少|几[个次人笔条天]|统计|数据|人次|人数|次数|总[数计共额]|一共|合计|汇总|平均|趋势|对比|分布|排名|最[多少高低]|上个?月|本月|这个月|最近|最新|\d{1,2}\s*月|明细|名单|记录|快照|情况|分析|how many|count|total|trend|data|records?/i;
    const LOCAL_VALUE_MAX_CHARS = 60000;
    let localKeysPromise = null;

    function loadLocalKeys() {
        if (!localKeysPromise) {
            localKeysPromise = (window.API?.get ? window.API.get('/api/ai/tool-local-keys') : Promise.resolve({ keys: {} }))
                .then(data => data?.keys || {})
                .catch(() => {
                    localKeysPromise = null;
                    return {};
                });
        }
        return localKeysPromise;
    }

    function textGrams(value) {
        const text = String(value || '').toLowerCase().replace(/[^a-z0-9㐀-鿿]+/g, '');
        const grams = new Set();
        for (let index = 0; index < text.length - 1; index += 1) grams.add(text.slice(index, index + 2));
        return grams;
    }

    // 粗筛可能相关的工具（宽松；精确匹配由后端完成）。
    function likelyTools(question) {
        const questionGrams = textGrams(question);
        return tools()
            .filter(tool => tool.id.startsWith('custom:'))
            .map(tool => {
                const grams = textGrams(tool.title);
                let shared = 0;
                grams.forEach(gram => { if (questionGrams.has(gram)) shared += 1; });
                const focused = state.focusedTool?.id === tool.id;
                return { tool, score: focused ? 99 : shared };
            })
            .filter(item => item.score >= 2)
            .sort((a, b) => b.score - a.score)
            .slice(0, 3)
            .map(item => item.tool);
    }

    async function collectClientToolData(question) {
        if (!DATA_INTENT_RE.test(question)) return [];
        const candidates = likelyTools(question);
        if (!candidates.length) return [];
        const keysBySlug = await loadLocalKeys();
        const entries = [];
        for (const tool of candidates) {
            const slug = tool.id.slice('custom:'.length);
            for (const key of keysBySlug[slug] || []) {
                // 以 _ : . - 结尾的是键名前缀（如 salary_calc_2026），取最多 5 个实际键。
                const actualKeys = /[_:.-]$/.test(key)
                    ? Object.keys(localStorage).filter(name => name.startsWith(key)).slice(0, 5)
                    : [key];
                actualKeys.forEach(name => {
                    const value = localStorage.getItem(name);
                    if (value && value.length > 2) entries.push({ slug, key: name, value: value.slice(0, LOCAL_VALUE_MAX_CHARS) });
                });
            }
        }
        return entries.slice(0, 12);
    }

    function updateSendButton() {
        // 生成中输入了 /btw、/schedule：按钮恢复为发送（这类命令不打断当前回复）
        const generating = Boolean(state.controller) && !isSideCommand(el.input.value);
        el.form.classList.toggle('is-generating', generating);
        markRunningChats();
        el.send.setAttribute('aria-label', generating ? tx('stop') : tx('send'));
        el.send.title = generating ? tx('stop') : tx('send');
        const readyAttachments = canAttach() && state.attachments.some(item => item.status === 'ready');
        el.send.disabled = (state.restoring && !isSideCommand(el.input.value)) || (!generating && !el.input.value.trim() && !readyAttachments)
            || (external.active && (!external.composer?.canSend || external.sending))
            || (!generating && Boolean(sharedLiveState?.busy) && !isSideCommand(el.input.value));
        window.dispatchEvent(new CustomEvent('dragon-claw:status-change', { detail: { generating: Boolean(state.controller), sessionId: state.sessionId, external: external.active } }));
    }

    function applyPlaceholder() {
        if (sharedLiveState?.busy && !external.active) {
            const author = sharedLiveState.authorName || sharedLiveState.author || '';
            const text = `${author ? `${author} ` : ''}正在提问，AI 正在回答中，请稍候...`;
            el.input.placeholder = text;
            el.input.setAttribute('aria-label', text);
            return;
        }
        const text = (external.active && external.composer?.placeholder) || tx('placeholder');
        el.input.placeholder = text;
        el.input.setAttribute('aria-label', text);
    }

    // 斜杠命令：/session [关键词] 打开历史会话，/new 新对话；其他以 / 开头的内容照常发送
    // needsArg：没写参数时只补全命令名等用户继续输入；side：生成回复期间也能用（不占用主对话）
    const SLASH_COMMANDS = [
        { name: '/session', aliases: ['/sessions', '/history'], text: 'slashSession' },
        { name: '/new', aliases: [], text: 'slashNew' },
        { name: '/compact', aliases: ['/compress'], text: 'slashCompact' },
        { name: '/schedule', aliases: ['/schedules', '/remind'], text: 'slashSchedule', side: true },
        { name: '/plan', aliases: [], text: 'slashPlan', needsArg: true },
        { name: '/btw', aliases: [], text: 'slashBtw', needsArg: true, side: true }
    ];

    function findSlashCommand(content) {
        const match = String(content || '').trim().match(/^(\/[a-z]+)(?:\s+([\s\S]*))?$/i);
        if (!match) return null;
        const name = match[1].toLowerCase();
        const command = SLASH_COMMANDS.find(item => item.name === name || item.aliases.includes(name));
        return command ? { command, arg: (match[2] || '').trim() } : null;
    }

    // 生成回复期间仍可执行的命令（/btw、/schedule）
    function isSideCommand(content) {
        return Boolean(findSlashCommand(content)?.command.side);
    }

    function runSlashCommand(content) {
        const found = findSlashCommand(content);
        if (!found) return false;
        const { command, arg } = found;
        if (command.needsArg && !arg) {
            el.input.value = `${command.name} `;
            autoResize();
            hideSlashHints();
            el.input.focus();
            return true;
        }
        if (state.controller && !command.side) return true;
        el.input.value = '';
        autoResize();
        hideSlashHints();
        updateSendButton();
        if (command.name === '/session') openSessionPicker(arg);
        else if (command.name === '/new') newChat();
        else if (command.name === '/compact') compactContext();
        else if (command.name === '/schedule') { if (arg) createSchedule(arg); else openSchedulePanel(); }
        else if (command.name === '/plan') startPlan(arg);
        else if (command.name === '/btw') askBtw(arg);
        return true;
    }

    async function compactContext() {
        if (state.controller || state.restoring) return;
        if (!state.sessionId) return showToast(tx('compactEmpty'));
        const id = state.sessionId;
        const controller = new AbortController();
        state.controller = controller;
        el.input.disabled = true;
        updateSendButton();
        const notice = document.createElement('div');
        notice.className = 'dc-msg-note';
        notice.setAttribute('role', 'status');
        notice.textContent = tx('compactRunning');
        el.thread.appendChild(notice);
        scrollThread(true);
        try {
            const model = currentModel();
            const response = await fetch('/api/ai/compact', { method: 'POST',
                headers: { ...authHeaders(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId: id, ...(model ? { modelId: model.id } : {}) }), signal: controller.signal });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || tx('compactFailed'));
            if (controller.signal.aborted || !notice.isConnected || state.sessionId !== id || state.controller !== controller) return;
            notice.textContent = tx(data.performed ? 'compactDone' : 'compactSmall');
            if (data.performed) {
                state.messages = state.messages.slice(-2);
                workspace()?.applyCompaction?.(data);
            }
        } catch (error) {
            if (!notice.isConnected || state.sessionId !== id) return;
            if (error.name === 'AbortError') notice.remove();
            else notice.textContent = `⚠️ ${tx('compactFailed')}: ${error.message}`;
        } finally {
            if (state.controller === controller) {
                state.controller = null;
                el.input.disabled = false;
                updateSendButton();
                el.input.focus({ preventScroll: true });
            }
        }
    }

    // ── /schedule 定时指令 ───────────────────────
    // 到点后由服务端以当前账号执行，结果写回发起定时的对话；页面开着时轮询，执行完给出提醒。
    const SCHEDULE_POLL_MS = 60 * 1000;
    const scheduleWatch = { since: '', timer: null, panel: null, items: [] };
    const tacWatch = new Map();
    let tacTimer = null;
    function watchTac(id) {
        if (!id || tacWatch.has(id)) return;
        tacWatch.set(id, state.sessionId);
        if (tacTimer) return;
        const poll = async () => {
            try {
                const res = await fetch('/api/dragon-tac/jobs', { headers: authHeaders() });
                if (!res.ok) return;
                const data = await res.json();
                for (const job of data.items || []) {
                    if (!tacWatch.has(job.id) || !['done', 'failed', 'cancelled', 'expired'].includes(job.status)) continue;
                    if (state.sessionId === job.sessionId && state.controller) continue;
                    tacWatch.delete(job.id);
                    if (job.status === 'done' || job.status === 'failed') {
                        const text = job.result || `DragonTAC ${job.id}: ${job.error}`;
                        if (state.sessionId === job.sessionId && !state.controller && !external.active) {
                            const message = addMessage('ai', text); message.querySelector('.dc-msg-body').innerHTML = renderMarkdown(text); addMessageTools(message, text); state.messages.push({ role: 'model', content: text }); scrollThread(false);
                        } else showToast(`DragonTAC · ${job.id} · ${job.status}`);
                    }
                }
            } catch { /* 下轮重试，不伪造完成。 */ }
            finally { if (!tacWatch.size) { clearInterval(tacTimer); tacTimer = null; } }
        };
        tacTimer = setInterval(poll, 4000);
    }

    function browserTimezone() {
        try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
    }

    function formatScheduleTime(value, timezone) {
        const date = new Date(value);
        if (!value || Number.isNaN(date.getTime())) return '';
        const locale = lang() === 'en-US' ? 'en-US' : 'zh-CN';
        const sameYear = date.getFullYear() === new Date().getFullYear();
        const options = { ...(sameYear ? {} : { year: 'numeric' }), month: 'short', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false };
        try {
            return date.toLocaleString(locale, { ...options, ...(timezone ? { timeZone: timezone } : {}) }) + (timezone ? ` (${timezone})` : '');
        } catch { return date.toLocaleString(locale, options); }
    }

    function clipText(text, max = 60) {
        const value = String(text || '').replace(/\s+/g, ' ').trim();
        return value.length > max ? `${value.slice(0, max)}…` : value;
    }

    // 对话中显示一条临时提示（不进入聊天记录）；不在对话视图时改用轻提示
    function showThreadNote(text, actions = []) {
        if (!document.body.classList.contains('dc-chatting')) return showToast(text);
        const note = document.createElement('div');
        note.className = 'dc-msg-note dc-cmd-note';
        note.setAttribute('role', 'status');
        note.innerHTML = `<span>${escapeHtml(text)}</span>${actions.map(item => `<button type="button" class="dc-cmd-link" ${item.attr}>${escapeHtml(item.label)}</button>`).join('')}`;
        el.thread.appendChild(note);
        scrollThread(true);
        return note;
    }

    async function createSchedule(text) {
        try {
            const model = currentModel();
            const res = await fetch('/api/ai/schedules', { method: 'POST',
                headers: { ...authHeaders(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ text, sessionId: state.sessionId || '', timezone: browserTimezone(), targets: schedulePush.selected.map(({ channel, kind, id }) => ({ channel, kind, id })), ...(model ? { modelId: model.id } : {}) }) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            const item = data.item;
            const when = formatScheduleTime(item.nextRunAt, item.timezone);
            const pushNote = item.targets?.length ? tx('scheduleCreatedPush', { names: item.targets.map(target => target.name).join('、') }) : '';
            const message = (item.kind === 'recurring'
                ? tx('scheduleCreatedRecurring', { rule: item.description, when, text: clipText(item.instruction) })
                : tx('scheduleCreated', { when, text: clipText(item.instruction) })) + pushNote;
            schedulePush.selected = [];
            renderPushBar();
            showThreadNote(`⏰ ${message}`, [{ label: tx('scheduleViewAll'), attr: 'data-dc-schedules' }]);
            watchSchedules(true);
        } catch (error) {
            // 解析失败时把原文放回输入框，改一下时间即可重试
            el.input.value = `/schedule ${text}`;
            autoResize();
            renderPushBar();
            showThreadNote(`⚠️ ${tx('scheduleFailed')}：${error.message}`);
        }
    }

    async function fetchSchedules(since = '') {
        const res = await fetch(`/api/ai/schedules${since ? `?since=${encodeURIComponent(since)}` : ''}`, { headers: authHeaders() });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    }

    async function loadSchedulePage(panel = scheduleWatch.panel) {
        if (!panel || panel !== scheduleWatch.panel) return;
        const view = panel.scheduleView;
        clearTimeout(view.refresh);
        const request = ++view.request;
        const params = new URLSearchParams({ page: view.page, q: panel.querySelector('[data-schedule-search]').value.trim(), status: panel.querySelector('[data-schedule-status]').value });
        try {
            const res = await fetch(`/api/ai/schedules?${params}`, { headers: authHeaders() });
            if (!res.ok) throw new Error();
            const data = await res.json();
            if (scheduleWatch.panel !== panel || request !== view.request) return;
            if (!data.items.length && view.page > 1) {
                view.page--;
                return loadSchedulePage(panel);
            }
            scheduleWatch.items = data.items;
            view.more = data.hasMore;
            renderSchedulePanel();
            if (data.items.some(item => item.status === 'running') && !view.confirm) view.refresh = setTimeout(() => loadSchedulePage(panel), 3000);
        } catch {
            if (scheduleWatch.panel !== panel || request !== view.request) return;
            panel.querySelector('.dc-session-list').innerHTML = `<div class="dc-session-empty">${escapeHtml(tx('scheduleLoadFailed'))} <button class="dc-cmd-link" data-schedule-retry>${escapeHtml(tx('scheduleRetry'))}</button></div>`;
        }
    }

    function renderSchedulePanel() {
        const list = scheduleWatch.panel?.querySelector('.dc-session-list');
        if (!list) return;
        const panel = scheduleWatch.panel;
        const view = panel.scheduleView;
        const hint = panel.querySelector('.dc-push-foot > span');
        hint.hidden = Boolean(scheduleWatch.items.length || panel.querySelector('[data-schedule-search]').value || panel.querySelector('[data-schedule-status]').value);
        const nav = panel.querySelector('.dc-schedule-pages');
        nav.hidden = view.page === 1 && !view.more;
        nav.querySelector('span').textContent = tx('schedulePage', { page: view.page });
        nav.querySelector('[data-step="-1"]').disabled = view.page === 1;
        nav.querySelector('[data-step="1"]').disabled = !view.more;
        if (!scheduleWatch.items.length) {
            const filtered = panel.querySelector('[data-schedule-search]').value.trim() || panel.querySelector('[data-schedule-status]').value;
            list.innerHTML = `<div class="dc-session-empty">${escapeHtml(tx(filtered ? 'scheduleNoMatch' : 'scheduleEmpty'))}</div>`;
            return;
        }
        list.innerHTML = scheduleWatch.items.map(item => {
            const rule = item.kind === 'recurring' ? item.description : tx('scheduleOnce');
            const times = [item.status === 'active' && item.nextRunAt ? tx('scheduleNext', { time: formatScheduleTime(item.nextRunAt, item.timezone) }) : '',
                item.lastRunAt ? tx('scheduleLast', { time: formatScheduleTime(item.lastRunAt, item.timezone) }) : '',
                item.kind === 'recurring' && item.runCount ? tx('scheduleRuns', { count: item.runCount }) : ''].filter(Boolean).join(' · ');
            const detail = item.lastError ? `⚠️ ${item.lastError}` : (item.lastReply ? clipText(item.lastReply, 120) : '');
            const pushFailures = (item.lastPush?.results || []).filter(entry => !entry.ok).map(entry => `${entry.name}：${entry.error}`).join('；');
            const pushLine = item.targets?.length ? [tx('schedulePushTo', { names: item.targets.map(target => target.name).join('、') }),
                item.lastPush ? tx('schedulePushResult', { sent: item.lastPush.sent, failed: item.lastPush.failed }) : ''].filter(Boolean).join(' · ') + (pushFailures ? `（${pushFailures}）` : '') : '';
            return `<div class="dc-session-item dc-schedule-item is-${escapeHtml(item.status)}">
                <span class="dc-session-title">${escapeHtml(item.instruction)}<em class="dc-session-tag${item.status === 'active' ? ' is-current' : ''}">${escapeHtml(tx(`scheduleStatus_${item.status}`))}</em></span>
                <span class="dc-session-meta">${escapeHtml(rule)}${times ? ` · ${escapeHtml(times)}` : ''}</span>
                ${detail ? `<span class="dc-session-last">${escapeHtml(detail)}</span>` : ''}
                ${pushLine ? `<span class="dc-session-meta dc-schedule-push${item.lastPush?.failed ? ' is-failed' : ''}">📤 ${escapeHtml(pushLine)}</span>` : ''}
                <span class="dc-schedule-actions">
                    ${item.sessionId && item.lastRunAt ? `<button type="button" class="dc-cmd-link" data-dc-schedule-open="${escapeHtml(item.id)}">${escapeHtml(tx('scheduleOpen'))}</button>` : ''}
                    ${item.status !== 'running' ? `<button type="button" class="dc-cmd-link" data-dc-schedule-run="${escapeHtml(item.id)}">${escapeHtml(tx(item.status === 'active' ? 'scheduleRun' : 'scheduleRunOnce'))}</button>` : ''}
                    ${item.status === 'active' ? `<button type="button" class="dc-cmd-link is-danger" data-dc-schedule-cancel="${escapeHtml(item.id)}">${escapeHtml(tx('scheduleCancel'))}</button>` : ''}
                    ${item.status !== 'running' ? `<button type="button" class="dc-cmd-link is-danger" data-dc-schedule-delete="${escapeHtml(item.id)}">${escapeHtml(tx(view.confirm === item.id ? 'scheduleConfirm' : 'scheduleDelete'))}</button>` : ''}
                    ${view.confirm === item.id ? `<button type="button" class="dc-cmd-link" data-schedule-keep>${escapeHtml(tx('scheduleKeep'))}</button>` : ''}
                </span>
            </div>`;
        }).join('');
    }

    function closeSchedulePanel() {
        clearTimeout(scheduleWatch.panel?.scheduleView.refresh);
        clearTimeout(scheduleWatch.panel?.scheduleView.debounce);
        scheduleWatch.panel?.remove();
        scheduleWatch.panel = null;
        el.input.focus({ preventScroll: true });
    }

    async function openSchedulePanel() {
        closeSchedulePanel();
        const overlay = document.createElement('div');
        overlay.className = 'dc-session-picker';
        overlay.innerHTML = `
            <div class="dc-session-backdrop" data-dc-schedule-close></div>
            <div class="dc-session-card dc-schedule-card" role="dialog" aria-modal="true" aria-label="${escapeHtml(tx('scheduleTitle'))}" tabindex="-1">
                <div class="dc-session-head"><b>⏰ ${escapeHtml(tx('scheduleTitle'))}</b><button type="button" class="dc-session-close" data-dc-schedule-close aria-label="${escapeHtml(tx('btwClose'))}">×</button></div>
                <div class="dc-schedule-filters">
                    <input type="search" class="dc-session-search" data-schedule-search aria-label="${escapeHtml(tx('scheduleSearch'))}" placeholder="${escapeHtml(tx('scheduleSearch'))}">
                    <select class="dc-session-search" data-schedule-status aria-label="${escapeHtml(tx('scheduleAll'))}"><option value="">${escapeHtml(tx('scheduleAll'))}</option>${['active','running','done','failed','cancelled'].map(status => `<option value="${status}">${escapeHtml(tx('scheduleStatus_' + status))}</option>`).join('')}</select>
                </div>
                <div class="dc-session-list"><div class="dc-session-empty">${escapeHtml(tx('sessionLoading'))}</div></div>
                <div class="dc-schedule-pages" hidden><button class="dc-cmd-link" data-step="-1">${escapeHtml(tx('schedulePrev'))}</button><span aria-live="polite"></span><button class="dc-cmd-link" data-step="1">${escapeHtml(tx('scheduleNextPage'))}</button></div>
                <div class="dc-session-foot dc-push-foot"><span>${escapeHtml(tx('scheduleHint'))}</span><button type="button" class="dc-action dc-action--primary" data-dc-schedule-new>${escapeHtml(tx('scheduleNew'))}</button></div>
            </div>`;
        document.body.appendChild(overlay);
        scheduleWatch.panel = overlay;
        const view = overlay.scheduleView = { page: 1, request: 0, confirm: '', busy: false };
        function filterChanged(delay) {
            view.request++;
            view.page = 1;
            view.confirm = '';
            clearTimeout(view.refresh);
            clearTimeout(view.debounce);
            view.debounce = setTimeout(() => loadSchedulePage(overlay), delay);
        }
        overlay.querySelector('[data-schedule-search]').addEventListener('input', () => filterChanged(160));
        overlay.querySelector('[data-schedule-status]').addEventListener('change', () => filterChanged(0));
        overlay.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); closeSchedulePanel(); } });
        overlay.addEventListener('click', async event => {
            if (event.target.closest('[data-dc-schedule-close]')) return closeSchedulePanel();
            if (event.target.closest('[data-dc-schedule-new]')) {
                closeSchedulePanel();
                el.input.value = '/schedule ';
                el.input.dispatchEvent(new Event('input'));
                return el.input.focus();
            }
            const open = event.target.closest('[data-dc-schedule-open]');
            if (open) {
                const item = scheduleWatch.items.find(entry => entry.id === open.dataset.dcScheduleOpen);
                if (!item || !leaveReply()) return;
                closeSchedulePanel();
                return openSession({ id: item.sessionId });
            }
            if (view.busy) return;
            const step = event.target.closest('[data-step]');
            if (step) {
                view.page = Math.max(1, view.page + Number(step.dataset.step));
                view.confirm = '';
                step.disabled = true;
                overlay.querySelector('.dc-session-list').scrollTop = 0;
                return loadSchedulePage(overlay);
            }
            if (event.target.closest('[data-schedule-retry]')) return loadSchedulePage(overlay);
            if (event.target.closest('[data-schedule-keep]')) {
                view.confirm = '';
                return loadSchedulePage(overlay);
            }
            const button = event.target.closest('[data-dc-schedule-cancel], [data-dc-schedule-run], [data-dc-schedule-delete]');
            if (!button) return;
            const { dcScheduleCancel, dcScheduleRun, dcScheduleDelete } = button.dataset;
            const id = dcScheduleCancel || dcScheduleRun || dcScheduleDelete;
            if (dcScheduleDelete && view.confirm !== id) {
                view.confirm = id;
                clearTimeout(view.refresh);
                renderSchedulePanel();
                overlay.querySelector('[data-schedule-keep]').focus();
                return;
            }
            view.busy = true;
            button.disabled = true;
            button.setAttribute('aria-busy', 'true');
            try {
                const path = dcScheduleRun ? '/run' : dcScheduleDelete ? '/record' : '';
                const options = { method: dcScheduleRun ? 'POST' : 'DELETE', headers: authHeaders() };
                if (dcScheduleRun) {
                    options.headers = { ...options.headers, 'Content-Type': 'application/json' };
                    const { runCount, status } = scheduleWatch.items.find(item => item.id === id);
                    options.body = JSON.stringify({ runCount, status });
                }
                const res = await fetch(`/api/ai/schedules/${encodeURIComponent(id)}${path}`, options);
                if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
                if (dcScheduleRun) watchSchedules(true);
                if (!dcScheduleDelete) showToast(tx(dcScheduleRun ? 'scheduleStarted' : 'scheduleCancelled'));
            } catch (error) {
                showToast(`${tx('scheduleActionFailed')}：${error.message}`);
            } finally {
                view.confirm = '';
                await loadSchedulePage(overlay);
                view.busy = false;
            }
        });
        overlay.querySelector('[data-schedule-search]').focus();
        await loadSchedulePage(overlay);
    }

    // 有进行中的任务时每分钟查一次「上次检查之后执行过的」，给出提醒；正看着那段对话就刷新它
    async function pollSchedules() {
        try {
            if (!scheduleWatch.since) {
                const data = await fetchSchedules();
                scheduleWatch.since = data.serverTime;
                return Number(data.active) > 0;
            }
            const since = scheduleWatch.since;
            const data = await fetchSchedules(since);
            scheduleWatch.since = data.serverTime || since;
            for (const item of (data.items || []).filter(entry => entry.lastRunAt && entry.lastRunAt > since).reverse()) {
                const failed = item.lastStatus === 'failed';
                showToast(tx(failed ? 'scheduleRunFailed' : 'scheduleRunDone', { text: clipText(item.instruction, 40) }));
                scheduleChatListRefresh();
                if (item.sessionId && item.sessionId === state.sessionId && !state.controller && !state.restoring && !external.active) openSession({ id: item.sessionId });
            }
            if (scheduleWatch.panel && data.items?.length) {
                await loadSchedulePage();
            }
            return Number(data.active) > 0;
        } catch {
            return true; // 网络抖动：继续轮询
        }
    }

    async function watchSchedules(force = false) {
        if (!authHeaders().Authorization) return;
        if (scheduleWatch.timer && !force) return;
        clearTimeout(scheduleWatch.timer);
        scheduleWatch.timer = null;
        const keep = await pollSchedules();
        if (keep || force) scheduleWatch.timer = setTimeout(function loop() {
            pollSchedules().then(more => { scheduleWatch.timer = more ? setTimeout(loop, SCHEDULE_POLL_MS) : null; });
        }, SCHEDULE_POLL_MS);
    }

    // ── /schedule 推送到 WeLink/微信 ──────────────
    // 输入 /schedule 时输入框上方出现「推送到」，可直接从频道里出现过、可主动推送的人/群中选择（支持拼音搜索）。
    const schedulePush = { selected: [], channels: null, targets: {}, picker: null, tab: '', query: '' };
    const SCHEDULE_COMMAND_RE = /^\/(schedule|schedules|remind)(\s|$)/i;
    const PUSH_CHANNEL_LABELS = { welink: 'WeLink', weixin: '微信', telegram: 'Telegram', whatsapp: 'WhatsApp' };

    async function loadLazyScript(src) {
        let url = src;
        try {
            const res = await fetch(`/api/asset-version?path=${encodeURIComponent(src)}`, { cache: 'no-store' });
            const data = res.ok ? await res.json() : null;
            if (data?.version) url = `${src}?v=${encodeURIComponent(data.version)}`;
        } catch { /* 拿不到版本号时按原地址加载 */ }
        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = url;
            script.onload = resolve;
            script.onerror = () => reject(new Error(`${src} could not load`));
            document.head.appendChild(script);
        });
    }

    let pinyinLoading = null;
    function ensurePinyin() {
        if (window.ToolsPinyinSearch) return Promise.resolve();
        pinyinLoading ||= loadLazyScript('./tp-static/frontend/js/shared/pinyin-search.js').catch(() => { pinyinLoading = null; });
        return pinyinLoading;
    }

    // 已对接的频道（只请求一次）；未对接任何频道时不显示「推送到」
    async function pushChannels() {
        if (schedulePush.channels) return schedulePush.channels;
        try {
            const res = await fetch('/api/channels/available', { headers: authHeaders() });
            const data = res.ok ? await res.json() : { items: [] };
            schedulePush.channels = (data.items || []).filter(item => PUSH_CHANNEL_LABELS[item.id]);
        } catch {
            return [];
        }
        return schedulePush.channels;
    }

    function targetKey(item) {
        return `${item.channel}:${item.kind}:${item.id}`;
    }

    function targetLabel(item) {
        return `${PUSH_CHANNEL_LABELS[item.channel]}${tx(item.kind === 'group' ? 'pushGroup' : 'pushUser')} · ${item.name}`;
    }

    async function renderPushBar() {
        if (!el.pushBar) return;
        const active = SCHEDULE_COMMAND_RE.test(el.input.value) && !external.active;
        if (!active) {
            el.pushBar.hidden = true;
            return;
        }
        const channels = await pushChannels();
        if (!channels.length || !SCHEDULE_COMMAND_RE.test(el.input.value)) {
            el.pushBar.hidden = true;
            return;
        }
        el.pushBar.innerHTML = `<span class="dc-push-label">📤 ${escapeHtml(tx('pushTo'))}</span>
            ${schedulePush.selected.map(item => `<span class="dc-push-chip" title="${escapeHtml(item.id)}">${escapeHtml(targetLabel(item))}<button type="button" data-dc-push-remove="${escapeHtml(targetKey(item))}" aria-label="${escapeHtml(tx('pushRemove'))}">×</button></span>`).join('')}
            <button type="button" class="dc-push-add" data-dc-push-pick>${escapeHtml(tx(schedulePush.selected.length ? 'pushAddMore' : 'pushAdd'))}</button>`;
        el.pushBar.hidden = false;
    }

    async function loadPushTargets(channel) {
        if (schedulePush.targets[channel]) return schedulePush.targets[channel];
        const res = await fetch(`/api/channels/${channel}/targets?pushable=1&limit=500`, { headers: authHeaders() });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        // 微信助理暂不支持群推送
        schedulePush.targets[channel] = (data.items || []).filter(item => item.canPush !== false && !(channel === 'weixin' && item.kind === 'group'))
            .map(item => ({ channel, kind: item.kind, id: String(item.id), name: item.name || item.id, displayName: item.displayName || '' }));
        return schedulePush.targets[channel];
    }

    function matchTarget(item, query) {
        const q = query.trim().toLowerCase();
        if (!q) return true;
        const text = `${item.name}|${item.displayName}|${item.id}`;
        if (text.toLowerCase().includes(q)) return true;
        const pinyin = window.ToolsPinyinSearch;
        return Boolean(pinyin?.isPinyinQuery(q) && [item.name, item.displayName].some(value => value && pinyin.pinyinMatches(value, q)));
    }

    async function renderPushPicker() {
        const picker = schedulePush.picker;
        if (!picker) return;
        const list = picker.querySelector('.dc-session-list');
        picker.querySelectorAll('[data-dc-push-tab]').forEach(tab => tab.classList.toggle('is-active', tab.dataset.dcPushTab === schedulePush.tab));
        picker.querySelector('.dc-push-count').textContent = tx('pushSelected', { count: schedulePush.selected.length });
        let items;
        try {
            items = await loadPushTargets(schedulePush.tab);
        } catch (error) {
            if (schedulePush.picker === picker) list.innerHTML = `<div class="dc-session-empty">${escapeHtml(error.message)}</div>`;
            return;
        }
        if (schedulePush.picker !== picker) return;
        const shown = items.filter(item => matchTarget(item, schedulePush.query));
        const chosen = new Set(schedulePush.selected.map(targetKey));
        list.innerHTML = shown.length ? shown.map((item, index) => `<button type="button" class="dc-session-item dc-push-item${chosen.has(targetKey(item)) ? ' is-active' : ''}" role="option" aria-selected="${chosen.has(targetKey(item))}" data-dc-push-index="${index}">
                <span class="dc-session-title"><span class="dc-push-check" aria-hidden="true">${chosen.has(targetKey(item)) ? '✓' : ''}</span>${escapeHtml(item.name)}<em class="dc-session-tag">${escapeHtml(tx(item.kind === 'group' ? 'pushGroup' : 'pushUser'))}</em></span>
                <span class="dc-session-meta">${escapeHtml(item.displayName && item.displayName !== item.name ? `${item.displayName} · ${item.id}` : item.id)}</span>
            </button>`).join('') : `<div class="dc-session-empty">${escapeHtml(tx(items.length ? 'pushNoMatch' : 'pushEmpty'))}</div>`;
        list._items = shown;
    }

    function closePushPicker() {
        schedulePush.picker?.remove();
        schedulePush.picker = null;
        renderPushBar();
        el.input.focus({ preventScroll: true });
    }

    async function openPushPicker() {
        const channels = await pushChannels();
        if (!channels.length) return showToast(tx('pushNoChannel'));
        closePushPicker();
        if (!channels.some(item => item.id === schedulePush.tab)) schedulePush.tab = channels[0].id;
        schedulePush.query = '';
        const overlay = document.createElement('div');
        overlay.className = 'dc-session-picker';
        overlay.innerHTML = `
            <div class="dc-session-backdrop" data-dc-push-close></div>
            <div class="dc-session-card dc-push-card" role="dialog" aria-modal="true" aria-label="${escapeHtml(tx('pushTitle'))}">
                <div class="dc-session-head"><b>📤 ${escapeHtml(tx('pushTitle'))}</b><button type="button" class="dc-session-close" data-dc-push-close aria-label="${escapeHtml(tx('btwClose'))}">×</button></div>
                <div class="dc-push-tabs">${channels.map(item => `<button type="button" class="dc-push-tab" data-dc-push-tab="${escapeHtml(item.id)}">${escapeHtml(PUSH_CHANNEL_LABELS[item.id])}</button>`).join('')}
                    <input type="search" class="dc-session-search" placeholder="${escapeHtml(tx('pushSearch'))}" autocomplete="off" spellcheck="false"></div>
                <div class="dc-session-list" role="listbox" aria-multiselectable="true"><div class="dc-session-empty">${escapeHtml(tx('sessionLoading'))}</div></div>
                <div class="dc-session-foot dc-push-foot"><span class="dc-push-count"></span><span>${escapeHtml(tx('pushHint'))}</span><button type="button" class="dc-action dc-action--primary" data-dc-push-close>${escapeHtml(tx('pushDone'))}</button></div>
            </div>`;
        document.body.appendChild(overlay);
        schedulePush.picker = overlay;
        const search = overlay.querySelector('.dc-session-search');
        overlay.addEventListener('click', event => {
            if (event.target.closest('[data-dc-push-close]')) return closePushPicker();
            const tab = event.target.closest('[data-dc-push-tab]');
            if (tab) {
                schedulePush.tab = tab.dataset.dcPushTab;
                renderPushPicker();
                return search.focus();
            }
            const option = event.target.closest('[data-dc-push-index]');
            if (option) {
                const item = overlay.querySelector('.dc-session-list')._items?.[Number(option.dataset.dcPushIndex)];
                if (!item) return;
                const key = targetKey(item);
                if (schedulePush.selected.some(entry => targetKey(entry) === key)) schedulePush.selected = schedulePush.selected.filter(entry => targetKey(entry) !== key);
                else if (schedulePush.selected.length >= 10) return showToast(tx('pushLimit'));
                else schedulePush.selected = [...schedulePush.selected, item];
                renderPushPicker();
            }
        });
        overlay.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); closePushPicker(); } });
        search.addEventListener('input', () => {
            schedulePush.query = search.value;
            ensurePinyin().then(renderPushPicker);
        });
        search.focus();
        renderPushPicker();
        ensurePinyin();
    }

    // ── /plan 先计划后执行 ───────────────────────
    function startPlan(task) {
        if (!task) return showToast(tx('planNeedTask'));
        send(tx('planPrompt', { task }), `/plan ${task}`, { workspaceMode: 'ask', onDone: addPlanActions });
    }

    function addPlanActions(reply, finalText) {
        if (!String(finalText || '').trim() || !reply.isConnected) return;
        const bar = document.createElement('div');
        bar.className = 'dc-actions dc-plan-actions';
        bar.innerHTML = `<button type="button" class="dc-action dc-action--primary" data-dc-plan-go>▶ ${escapeHtml(tx('planExecute'))}</button><button type="button" class="dc-action" data-dc-plan-revise>✎ ${escapeHtml(tx('planRevise'))}</button>`;
        reply.querySelector('.dc-msg-main').appendChild(bar);
        scrollThread();
    }

    // ── /btw 旁路提问 ────────────────────────────
    // 带上当前对话最近的内容作背景，但不保存（persist:false、无 sessionId）、不进 state.messages，也不影响正在生成的回复。
    const btw = { el: null, controller: null };

    function closeBtw() {
        btw.controller?.abort();
        btw.controller = null;
        btw.el?.remove();
        btw.el = null;
    }

    async function askBtw(question) {
        if (!question) return showToast(tx('btwNeedQuestion'));
        closeBtw();
        const card = document.createElement('div');
        card.className = 'dc-btw';
        card.setAttribute('role', 'region');
        card.setAttribute('aria-label', tx('btwTitle'));
        card.innerHTML = `<div class="dc-btw-head"><b>💬 ${escapeHtml(tx('btwTitle'))}</b><span class="dc-btw-badge">${escapeHtml(tx('btwBadge'))}</span><span class="dc-btw-tools"></span><button type="button" class="dc-session-close" data-dc-btw-close aria-label="${escapeHtml(tx('btwClose'))}" title="${escapeHtml(tx('btwClose'))}">×</button></div>
            <div class="dc-btw-q"></div>
            <div class="dc-btw-a dc-msg-body" aria-live="polite"><span class="dc-activity-orbit" aria-hidden="true"><i></i><i></i><i></i></span></div>`;
        card.querySelector('.dc-btw-q').textContent = question;
        card.querySelector('[data-dc-btw-close]').addEventListener('click', closeBtw);
        el.form.appendChild(card);
        btw.el = card;
        const controller = new AbortController();
        btw.controller = controller;
        const answer = card.querySelector('.dc-btw-a');
        // 主对话最后一条若是还在等回复的提问，并入本次问题，保证消息一问一答交替
        const history = state.messages.slice(-10);
        const pending = history.at(-1)?.role === 'user' ? history.pop() : null;
        const content = pending ? `${tx('btwPending', { text: clipText(pending.content, 300) })}\n\n${question}` : question;
        let text = '';
        try {
            const api = await waitForAssistant();
            if (!api) throw new Error(tx('unavailable'));
            const model = currentModel();
            const data = await api.requestStreamingChat({
                messages: [...history, { role: 'user', content }],
                context: buildContext(),
                pageTitle: 'Dragon Claw · 首页',
                pagePath: '/',
                uiLanguage: lang() === 'en-US' ? 'en' : 'zh',
                agent: 'dragon-claw-home',
                persist: false,
                ...(model ? { modelId: model.id } : {})
            }, {
                signal: controller.signal,
                onDelta: delta => {
                    if (!delta || controller.signal.aborted) return;
                    text += delta;
                    answer.innerHTML = renderMarkdown(text);
                }
            });
            if (controller.signal.aborted) return;
            text = String(data.reply || text);
            answer.innerHTML = renderMarkdown(text);
            const tools = card.querySelector('.dc-btw-tools');
            tools.innerHTML = iconButton('copy', tx('copy'), 'data-dc-copy');
            tools.querySelector('[data-dc-copy]').dataset.dcCopy = text;
        } catch (error) {
            if (error?.name === 'AbortError' || controller.signal.aborted) return;
            answer.innerHTML = renderMarkdown(`${text ? `${text}\n\n` : ''}> ⚠️ ${tx('btwFailed')}：${error?.message || error}`);
        } finally {
            if (btw.controller === controller) btw.controller = null;
        }
    }

    async function sendDesktopDiscussion(content,resumeJob=null) {
        const plugin=window.HomeAgentDiscussion;
        try{if(!resumeJob)plugin.validate(content);}catch(error){showToast(error.message);return;}
        plugin.lock?.();
        const epoch=resumeEpoch,controller=new AbortController();state.controller=controller;
        setChatting(true);if(!resumeJob){addMessage('user',content);state.messages.push({role:'user',content});}
        const reply=addMessage('ai'),activity=showThinking(reply);let started=false;
        if(!resumeJob){el.input.value='';el.input.dispatchEvent(new Event('input'));}updateSendButton();
        try{
            const result=await plugin.run({text:content,sessionId:state.sessionId,resumeJob,signal:controller.signal,
                onStarted:job=>{if(epoch!==resumeEpoch)return;started=true;state.sessionId=job.sessionId;rememberLastChat(job.sessionId);},
                onUpdate:job=>{if(epoch===resumeEpoch&&reply.isConnected){plugin.renderReports(reply,job,renderMarkdown);scrollThread();}}});
            if(epoch!==resumeEpoch)return;
            const text=plugin.format(result);state.messages.push({role:'model',content:text});addMessageTools(reply,text);
        }catch(error){
            if(epoch!==resumeEpoch)return;
            const text=error.name==='AbortError'?tx('stopped')+' · '+(lang()==='en-US'?'Further dispatch stopped. Submitted desktop work may still run.':'已停止后续派发；已提交的桌面任务可能仍在运行。'):error.message;
            reply.querySelector('.dc-msg-body').textContent=text;
            if(!started&&!resumeJob){state.messages.pop();if(!el.input.value)el.input.value=content;el.input.dispatchEvent(new Event('input'));}
        }finally{
            activity.finish();if(state.controller===controller){state.controller=null;updateSendButton();}scheduleChatListRefresh();
        }
    }

    // options.workspaceMode：本轮临时改用的工作区审批模式（/plan 出计划时用 ask，任何写入都要用户批准）
    // options.onDone(reply, finalText)：回复完成后调用（/plan 在计划下方加确认按钮）
    // 智能体提问卡片上点选的回答，作为下一条消息发送
    window.addEventListener('dragon-claw:answer', event => { if (event.detail?.text) send(String(event.detail.text)); });

    // ── 对话附件 ───────────────────────────────────────
    // 选中即上传到本人附件目录；发送时把文件链接附在消息末尾（模型用文件工具按路径读取，历史里显示成文件卡片）
    const ATTACH_MARK = '📎 附件：';
    const ATTACH_BLOCK_RE = new RegExp(`\\n*${ATTACH_MARK}\\n((?:- \\[[^\\]\\n]*\\]\\(<[^>\\n]+>\\)\\n?)+)\\s*$`);
    // 发给第三方 Agent 的写法：每行一个本机路径。不用 Markdown，桌面端显示的文字才和发出的一致，能核对回执
    const ATTACH_PATHS_RE = new RegExp(`\\n*${ATTACH_MARK}\\s*\\n((?:[ \\t]*(?:/|[A-Za-z]:[\\\\/])[^\\n]+(?:\\n+|$))+)\\s*$`);
    function splitAttachments(text) {
        const value = String(text || '');
        const match = value.match(ATTACH_BLOCK_RE);
        if (!match) {
            const plain = value.match(ATTACH_PATHS_RE);
            return plain ? { text: value.slice(0, plain.index).trim(), files: plain[1].trim().split('\n').map(line => line.trim()).map(file => ({ name: file.split(/[\\/]/).pop(), path: file })) }
                : { text: value, files: [] };
        }
        const files = [...match[1].matchAll(/- \[([^\]\n]*)\]\(<([^>\n]+)>\)/g)].map(item => ({ name: item[1], path: item[2] }));
        return { text: value.slice(0, match.index).trim(), files };
    }
    function attachmentBlock() {
        const ready = state.attachments.filter(item => item.status === 'ready');
        return ready.length ? `\n\n${ATTACH_MARK}\n${ready.map(item => `- [${item.name.replace(/[\[\]]/g, '')}](<${item.workspacePath || item.path}>)`).join('\n')}` : '';
    }
    // 第三方会话里没有平台的输入框（只读记录、微信）时不收附件
    const canAttach = () => !external.active || Boolean(external.composer?.canSend) && !external.sending;
    // 从 Excel、Word 复制的文字会顺带一张图片：这种按文字粘贴
    function pastedFiles(data) {
        const files = [...(data?.files || [])];
        const textCopy = data?.types?.includes('text/html') && data.getData('text/plain').trim();
        return textCopy && files.every(file => file.type.startsWith('image/')) ? [] : files;
    }
    function formatBytes(bytes) {
        return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    function renderAttachments() {
        if (!el.attachments) return;
        el.attachments.hidden = !state.attachments.length;
        el.attachments.innerHTML = state.attachments.map(item => {
            const metaText = item.status === 'uploading'
                ? (item.uploadLabel || tx('attachUploading'))
                : item.status === 'error'
                    ? tx('attachFailed')
                    : (item.workspacePath ? `${formatBytes(item.size)} · ${item.sharedOwner ? `${item.sharedOwner} 工作区` : '共享工作区'}` : formatBytes(item.size));
            const trajBadge = item.status === 'ready' && item.trajectory
                ? `<span class="dc-attachment-traj-badge" title="${escapeHtml(`${item.trajectory.mode} · ${item.trajectory.totalPoints || 0} pts · CRC32 ${item.trajectory.crc32 || ''}`)}">${lang() === 'en-US' ? 'Traj✓' : '轨迹✓'}</span>`
                : '';
            const titleText = item.error || (item.workspacePath ? `${item.name} -> ${item.workspacePath}` : item.name);
            return `<span class="dc-attachment is-${item.status}" title="${escapeHtml(titleText)}">
            <span class="dc-attachment-name">${escapeHtml(item.name)}</span>
            ${trajBadge}
            <span class="dc-attachment-meta">${escapeHtml(metaText)}</span>
            <button type="button" class="dc-attachment-remove" data-attachment-remove="${item.id}" aria-label="${escapeHtml(tx('attachRemove'))}" title="${escapeHtml(tx('attachRemove'))}">×</button></span>`;
        }).join('');
        updateSendButton();
    }
    async function addAttachments(fileList, options = {}) {
        const files = Array.from(fileList || []);
        if (!files.length) return;
        const room = 5 - state.attachments.length;
        if (files.length > room) showToast(tx('attachTooMany'));
        const useTrajectory = options.mode === 'trajectory' && Boolean(window.DragonTrajectoryUpload?.uploadFile);
        const items = files.slice(0, Math.max(0, room)).map(file => ({
            id: `a${++attachmentSeq}`,
            name: file.name,
            size: file.size,
            status: 'uploading',
            uploadLabel: useTrajectory ? (lang() === 'en-US' ? 'Trajectory 0%' : '轨迹 0%') : '',
            file
        }));
        if (!items.length) return;
        state.attachments.push(...items);
        renderAttachments();

        const runOne = async (item, index) => {
            const sourceFile = item.file;
            if (!sourceFile) return;
            try {
                let data;
                if (useTrajectory) {
                    data = await window.DragonTrajectoryUpload.uploadFile(sourceFile, {
                        uploadFields: uploadFields(),
                        authHeaders: authHeaders(),
                        queueIndex: index + 1,
                        queueTotal: items.length,
                        onProgress: pct => {
                            item.uploadLabel = lang() === 'en-US' ? `Trajectory ${pct}%` : `轨迹 ${pct}%`;
                            renderAttachments();
                        },
                        onRetry: () => {
                            if (!state.attachments.includes(item)) return;
                            item.status = 'uploading';
                            item.error = '';
                            item.file = sourceFile;
                            item.uploadLabel = lang() === 'en-US' ? 'Trajectory 0%' : '轨迹 0%';
                            renderAttachments();
                            runOne(item, index);
                        }
                    });
                } else {
                    const onChunkProgress = pct => {
                        item.uploadLabel = lang() === 'en-US' ? `Uploading ${pct}%` : `分片上传 ${pct}%`;
                        renderAttachments();
                    };
                    // 优先尝试正常单次 multipart 上传；仅当遇到无业务错误码的 403/413 等网关拦截或网络失败时，自动降级为小分片上传（60KB → 24KB → 12KB）
                    data = await uploadSingle(sourceFile).catch(error => {
                        if (error?.fatal) throw error; // 文件类型/额度等明确错误不必再试分块
                        return uploadChunked(sourceFile, onChunkProgress);
                    });
                }
                if (!data.files?.[0]) throw new Error(data.error || '上传失败');
                Object.assign(item, {
                    status: 'ready',
                    uploadLabel: '',
                    path: data.files[0].path,
                    workspacePath: data.files[0].workspacePath || '',
                    sharedOwner: data.files[0].sharedOwner || '',
                    name: data.files[0].name,
                    size: data.files[0].size,
                    trajectory: data.trajectory || null
                });
                delete item.file;
            } catch (error) {
                if (error?.cancelled) {
                    state.attachments = state.attachments.filter(entry => entry.id !== item.id);
                    delete item.file;
                } else {
                    Object.assign(item, { status: 'error', uploadLabel: '', error: error.message });
                    if (!useTrajectory) delete item.file;
                    showToast(`${tx('attachFailed')}：${item.name} · ${error.message}`);
                }
            } finally {
                renderAttachments();
            }
        };

        await Promise.all(items.map((item, index) => runOne(item, index)));
    }
    const CHUNK_CHAR_TIERS = [60 * 1024, 24 * 1024, 12 * 1024]; // 均为 4 的倍数（严格对齐 base64 3字节边界）
    function uploadFields() {
        const fields = {};
        if (!external.active && state.sessionId) fields.sessionId = state.sessionId;
        if (!external.active && window.DragonClawWorkspace?.isSharedLocked?.()) fields.expectSharedWorkspace = '1';
        return fields;
    }
    async function uploadSingle(file) {
        const form = new FormData();
        for (const [key, value] of Object.entries(uploadFields())) form.append(key, value);
        form.append('files', file, file.name);
        const res = await fetch('/api/ai/uploads', { method: 'POST', headers: authHeaders(), body: form });
        const data = await res.json().catch(() => ({}));
        // 只有平台自己明确拒绝（带 code，如类型不支持、共享失效）才不再试；网关限制的 403/413 没有 code，改走小分片
        if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, fatal: Boolean(data.code) && [400, 403].includes(res.status) });
        return data;
    }
    async function toGzipBase64(file) {
        const raw = new Uint8Array(await file.arrayBuffer());
        let bytes = raw, gzip = false;
        if (typeof CompressionStream === 'function' && raw.length >= 1024) {
            try {
                const stream = new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip')));
                const compressed = new Uint8Array(await stream.arrayBuffer());
                if (compressed.length < raw.length) {
                    bytes = compressed;
                    gzip = true;
                }
            } catch (_) { bytes = raw; gzip = false; }
        }
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        const base64 = btoa(binary);
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        const sha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
        return { base64, gzip, sha256 };
    }
    async function postChunk(payload, attempt = 0, maxRetries = 3) {
        try {
            const res = await fetch('/api/ai/uploads/chunk', {
                method: 'POST',
                headers: { ...authHeaders(), 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, bodyLimit: !data.code && [403, 413].includes(res.status), fatal: Boolean(data.code) && [400, 403, 404, 413].includes(res.status) });
            return data;
        } catch (error) {
            if (error.fatal || error.bodyLimit || attempt >= maxRetries) throw error;
            await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
            return postChunk(payload, attempt + 1, maxRetries);
        }
    }
    async function uploadChunked(file, onProgress) {
        const { base64, gzip, sha256 } = await toGzipBase64(file);
        const fields = uploadFields();
        let lastError = null;
        for (let tier = 0; tier < CHUNK_CHAR_TIERS.length; tier++) {
            const chunkChars = CHUNK_CHAR_TIERS[tier];
            const total = Math.max(1, Math.ceil(base64.length / chunkChars));
            if (total > 2400) continue;
            const uploadId = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
            let result = null;
            try {
                for (let index = 0; index < total; index++) {
                    const data = base64.slice(index * chunkChars, (index + 1) * chunkChars);
                    const payload = index === 0
                        ? { uploadId, index, total, data, name: file.name, gzip, sha256, ...fields }
                        : { uploadId, index, data, ...fields };
                    result = await postChunk(payload);
                    if (total > 1 && typeof onProgress === 'function') {
                        onProgress(Math.min(99, Math.round(((index + 1) / total) * 100)));
                    }
                }
                return result || {};
            } catch (error) {
                lastError = error;
                // 若因无 code 的 403/413 被上游网关按请求体大小拦截，且下一档分片确实更小，则自动降档重试
                if (error?.bodyLimit && tier < CHUNK_CHAR_TIERS.length - 1 && base64.length > CHUNK_CHAR_TIERS[tier + 1]) continue;
                throw error;
            }
        }
        throw lastError || new Error('上传失败');
    }
    let attachmentSeq = 0;

    async function send(text, displayText = text, options = {}) {
        let content = String(text || '').trim();
        const withAttachments = Boolean(options.fromComposer) && state.attachments.some(item => item.status === 'ready');
        if (options.fromComposer && state.attachments.some(item => item.status === 'uploading')) { showToast(tx('attachPending')); return; }
        if (!content && withAttachments) content = displayText = lang() === 'en-US' ? 'Please look at the attached files.' : '请看一下附件。';
        if (!content) return;
        // 浏览器授权后跳回的 http://localhost:端口/?token=… 地址：不发给模型（含凭据），由服务器转交给本机等待回调的登录程序
        const callbackUrl = !external.active && window.DragonTerminalSidebar?.loopbackUrl?.(content);
        if (callbackUrl) {
            if (state.controller || state.restoring) { showToast(lang() === 'en-US' ? 'Forwarding the callback…' : '正在转交授权回调…'); }
            const relayed = await window.DragonTerminalSidebar.relayCallback(callbackUrl);
            showToast(relayed.text);
            if (!relayed.ok || state.controller || state.restoring) return;
            content = displayText = lang() === 'en-US'
                ? 'I finished authorizing in the browser; the localhost callback was forwarded to the login program on the server. Please check the login status and continue.'
                : '我已在浏览器完成授权，跳回的本机回调地址已转交给服务器上的登录程序。请检查登录状态并继续。';
        }
        el.thread.querySelectorAll('.dc-continue').forEach(node => node.remove()); // 发了新消息，「继续执行」不再适用
        if (external.active) return sendExternal(content, { withAttachments });
        if (isSideCommand(content)) return runSlashCommand(content);
        if (state.controller || state.restoring) return;
        if (runSlashCommand(content)) return;
        if (window.HomeAgentDiscussion?.handles(content)) return sendDesktopDiscussion(content);
        if (state.sessionId && window.HomeSharedConversations?.isShared?.(state.sessionId)) {
            const keptSkills = window.DragonClawSkills?.selectedIds?.() || [];
            if (await window.HomeSharedConversations?.checkSkillBeforeSend?.(state.sessionId, content, { keptSkills }) === false) return;
        }
        try { window.HomeDesktopModels?.validate?.(); } catch(error) { showToast(error.message);return; }
        const connector = window.HomeAgentDiscussion;
        const activeConn = connector?.getSelectedConnector?.();
        try { connector?.validateSelection?.(); } catch(error) { showToast(error.message);return; }
        if (activeConn?.startsWith('desktop:')) {
            const provider = activeConn.slice(8), attached = state.attachments; // 进入新会话会清掉附件，先留着
            if (!window.HomeDesktopAgents?.newChat?.({provider,force:true})) { showToast(lang()==='en-US'?'The agent is unavailable. Check its connection.':'智能体尚未就绪，请检查连接');return; }
            state.attachments = attached;
            renderAttachments();
            return sendExternal(content, { withAttachments });
        }
        if (activeConn === 'weixin' || activeConn === 'welink') {
            return window.HomeWelinkThreads?.composeNew?.(activeConn, content);
        }
        const homeConnector = connector?.homeConnector?.() || '';
        connector?.lock?.();
        el.thread.querySelectorAll('.dc-plan-actions').forEach(node => node.remove()); // 计划确认按钮只对最新一条计划有效
        el.thread.querySelectorAll('.dc-question:not(.is-history)').forEach(card => { card.classList.add('is-history'); card.querySelectorAll('[data-answer]').forEach(node => { node.disabled = true; }); }); // 用户自己回复后，旧问题的选项失效
        setChatting(true);
        // 输入框里的附件随这条消息发出（点选提问选项、快捷提问等其他入口不带）
        if (withAttachments) {
            const block = attachmentBlock();
            displayText = String(displayText || content).trim() + block;
            content += block;
            state.attachments = [];
            renderAttachments();
        }
        const shownText = String(displayText || content).trim();
        const userMessage = addMessage('user', shownText);
        addUserTools(userMessage, content, shownText, { createdAt: Date.now() });
        window.DragonClawSkills?.decorateUser?.(userMessage);
        el.input.value = '';
        el.input.dispatchEvent(new Event('input')); // 同步输入框相关提示（Skill 未识别提示、斜杠菜单）
        state.messages.push({ role: 'user', content });
        const reply = addMessage('ai');
        const activity = showThinking(reply);
        const controller = new AbortController();
        controller.questionAt = Date.now();
        state.controller = controller;
        updateSendButton();

        const api = await waitForAssistant();
        if (!api) {
            activity.finish();
            reply.querySelector('.dc-msg-body').innerHTML = renderMarkdown(`⚠️ ${tx('unavailable')}`);
            state.messages.pop();
            state.controller = null;
            updateSendButton();
            return;
        }
        // 发送时锁定模型：生成过程中切换只影响下一条消息。
        const model = currentModel();
        const basePayload = workspace()?.getWorkspacePayload?.() || null;
        const workspacePayload = basePayload && options.workspaceMode ? { ...basePayload, permissionMode: options.workspaceMode } : basePayload;
        const chatMode = workspacePayload ? '' : options.workspaceMode || workspace()?.getPermissionMode?.() || '';
        const keptSkills = window.DragonClawSkills?.activeIds?.() || [];
        const isNormalChat = !external.active && !homeConnector;
        if (isNormalChat && window.DragonHtmlSwarm?.isHtmlGenerationPrompt?.(content)) {
            window.DragonHtmlSwarm.startSession({ prompt: content });
        }
        // 回复在服务器后台跑：切到别的对话只断开观看，不中止；点停止才中止（models/chat-live-runs.js）
        const runId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
        controller.background = true;
        controller.runId = runId;
        await streamReply({ reply, activity, controller, api, content, model, workspacePayload, isNormalChat, keptSkills, options, request: async handlers => {
            const clientToolData = await collectClientToolData(`${state.messages.slice(-3, -1).map(item => item.role === 'user' ? item.content : '').join('\n')}\n${content}`);
            return api.requestStreamingChat({
                toolSlug: state.focusedTool?.id || '',
                clientToolData,
                messages: state.messages.slice(-12),
                context: buildContext(),
                pageTitle: 'Dragon Claw · 首页',
                pagePath: '/',
                uiLanguage: lang() === 'en-US' ? 'en' : 'zh',
                sessionId: state.sessionId,
                agent: 'dragon-claw-home',
                ...(homeConnector ? { homeConnector } : {}),
                // 会话内保持的 Skill（输入框上方标签）；本条消息里的 @id 由后端直接解析
                ...(keptSkills.length ? { skills: keptSkills } : {}),
                ...(model ? { modelId: model.id } : {}),
                // 工作区（本地目录）模式：后端走工具调用循环，事件由面板渲染
                ...(workspacePayload ? { workspace: workspacePayload } : {}),
                ...(chatMode ? { permissionMode: chatMode } : {}),
                background: true,
                clientRunId: runId
            }, handlers);
        } });
    }

    // 渲染一条流式回复：新发送和切回后台进行中的对话（live）共用
    async function streamReply({ reply, activity, controller, api, content, model, workspacePayload, isNormalChat, keptSkills = [], options = {}, request }) {
        const renderer = createRenderer(reply, activity);
        window.ChatNotify?.replyStarted();
        const swarmHtmlTools = new Map();
        let swarmToolPlayed = false;
        let started = false;
        try {
            const data = await request({
                signal: controller.signal,
                onMeta: meta => { if (meta.runId) controller.runId = meta.runId; },
                onDelta: delta => {
                    if (!delta || controller.signal.aborted || !reply.isConnected) return;
                    started = true;
                    renderer.append(delta);
                    if (isNormalChat) window.DragonHtmlSwarm?.onStreamDelta?.(renderer.current(), { prompt: content });
                },
                onStatus: status => activity.status(status),
                onEvent: event => {
                    // 模型精简好的对话名称：刷新侧栏（切走了也照样更新）
                    if (event.type === 'title') { scheduleChatListRefresh(100); return; }
                    if (controller.signal.aborted || !reply.isConnected) return;
                    if (event.type === 'start' && event.sessionId) {
                        const draftKey = panelConversationKey();
                        if (!state.sessionId && dismissedPanels.has(draftKey)) {
                            for (const panel of dismissedPanels.get(draftKey)) dismissPanel(panel, event.sessionId);
                            dismissedPanels.delete(draftKey);
                        }
                        state.sessionId = event.sessionId;
                        rememberLastChat(event.sessionId, workspacePayload ? { agentSessionId: workspacePayload.agentSessionId, root: workspacePayload.root } : null);
                    }
                    if (event.type === 'skills_changed') { window.dispatchEvent(new CustomEvent('skills:changed', { detail: { ids: event.ids } })); return; }
                    if (event.type === 'skill_grant_prompt' && event.skill) { window.HomeSharedConversations?.promptSkillRequest?.(event.skill.id, event.skill); return; }
                    if (event.type === 'model_round' && event.round) {
                        (reply.dcLiveRounds ||= []).push(event.round);
                        workspace()?.performance?.(reply, reply.dcLiveRounds, { running: true });
                    }
                    if (event.type === 'tac' && event.status === 'queued') watchTac(event.id);
                    // 命令实时输出：交给右侧终端面板（terminal-sidebar.js），不进消息区
                    if (/^command_(start|output|end|terminal)$/.test(event.type)) { window.dispatchEvent(new CustomEvent('dragon-claw:command', { detail: event })); return; }
                    if (isNormalChat && event.type === 'tool_start' && ['write_file', 'edit_file', 'multi_edit'].includes(event.tool) && /\.html?$/i.test(String(event.args?.path || ''))) {
                        const filePath = String(event.args.path);
                        const inlineHtml = typeof event.args?.content === 'string' ? event.args.content : '';
                        swarmHtmlTools.set(event.callId, { path: filePath, content: inlineHtml });
                        if (inlineHtml.trim().length > 40) {
                            swarmToolPlayed = true;
                            window.DragonHtmlSwarm?.playFullHtml?.(inlineHtml, { title: filePath.split(/[\\/]/).pop() || filePath });
                        } else {
                            window.DragonHtmlSwarm?.startSession?.({ prompt: content, title: filePath.split(/[\\/]/).pop() || filePath });
                        }
                    } else if (isNormalChat && event.type === 'tool_result' && event.ok && swarmHtmlTools.has(event.callId)) {
                        swarmToolPlayed = true;
                        const info = swarmHtmlTools.get(event.callId);
                        const root = workspacePayload?.root || (window.HomeWorkspace?.getRoot?.() || '');
                        const agentSessionId = workspacePayload?.agentSessionId || (window.HomeWorkspace?.getWorkspacePayload?.()?.agentSessionId || '');
                        if (!info.content && root && agentSessionId) {
                            fetch(`/api/agent-workspace/file/${encodeURIComponent(agentSessionId)}?root=${encodeURIComponent(root)}&path=${encodeURIComponent(info.path)}`, { headers: authHeaders() })
                                .then(r => r.ok ? r.json() : null)
                                .then(fileData => {
                                    if (fileData?.content) {
                                        window.DragonHtmlSwarm?.playFullHtml?.(fileData.content, { title: info.path.split(/[\\/]/).pop() || info.path });
                                    }
                                })
                                .catch(() => {});
                        }
                    }
                    window.DragonClawSkills?.handleEvent(reply, event);
                    workspace()?.handleEvent(reply, event, workspacePayload);
                    activity.event(event);
                }
            });
            if (data === null) { reply.remove(); return 'gone'; } // 接上时回复已结束（live 返回 204）
            if (controller.signal.aborted || !reply.isConnected) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
            if (data.sessionId) {
                state.sessionId = data.sessionId;
                rememberLastChat(data.sessionId, workspacePayload ? { agentSessionId: data.agentSessionId || workspacePayload.agentSessionId, root: data.agent?.root || workspacePayload.root } : (data.agent?.root ? { agentSessionId: data.agentSessionId, root: data.agent.root } : null));
            }
            if (data.runId) reply.dataset.runId = data.runId; // 按轮回退用
            if (workspacePayload || data.agent?.root) workspace()?.applyDone(data);
            const finalText = renderer.finish(data.reply || renderer.current());
            if (isNormalChat) {
                if (!swarmToolPlayed && !swarmHtmlTools.size) {
                    window.DragonHtmlSwarm?.onStreamFinish?.(finalText, { prompt: content });
                }
                window.DragonHtmlSwarm?.decorateMessageHtmlBlocks?.(reply, finalText);
            }
            state.messages.push({ role: 'model', content: finalText });
            scheduleHistoryTrim();
            const grounding = api.renderGrounding ? api.renderGrounding(data.grounding) : '';
            if (grounding) reply.querySelector('.dc-msg-main').insertAdjacentHTML('beforeend', grounding);
            addMessageTools(reply, finalText, { modelName: data.model?.name || model?.name || '', usage: data.usage, rounds: data.rounds || reply.dcLiveRounds, createdAt: Date.now() });
            const skillCardScrollTop = nearBottom() ? el.thread.scrollTop : null;
            await window.DragonClawSkills?.offerSave?.(reply, finalText); // 等待保存/恢复卡片挂载，再结束生成
            if (skillCardScrollTop !== null && Math.abs(el.thread.scrollTop - skillCardScrollTop) < 2) scrollThread(true);
            options.onDone?.(reply, finalText);
            if (keptSkills.includes('ops-group')) window.ToolsOpsInbox?.refresh();
        } catch (error) {
            if (controller.detached) return; // 切到了别的对话：回复仍在后台继续，这里不收尾
            const partial = renderer.finish();
            if (isNormalChat && window.DragonHtmlSwarm?.isActive?.() && !swarmToolPlayed) {
                window.DragonHtmlSwarm?.onStreamFinish?.(partial, { prompt: content });
            }
            if (!reply.isConnected) return;
            if (error?.name === 'AbortError') {
                if (partial || reply.querySelector('.dc-tool-log')?.childElementCount) {
                    state.messages.push({ role: 'model', content: partial || tx('stopped') });
                    reply.querySelector('.dc-msg-main').insertAdjacentHTML('beforeend', `<div class="dc-msg-note">${escapeHtml(tx('stopped'))}</div>`);
                } else {
                    reply.remove();
                    state.messages.pop();
                }
            } else {
                if (!started) state.messages.pop();
                reply.querySelector('.dc-msg-body').innerHTML = renderMarkdown(`${partial ? `${partial}\n\n` : ''}> ⚠️ ${error?.message || error}`, reply);
                // 选用的 Skill 需要工作目录：直接给出选择入口，选好后可用用户消息的「重新发送」
                if (error?.code === 'SKILL_WORKSPACE_REQUIRED' && workspace()?.openPicker) {
                    reply.querySelector('.dc-msg-main').insertAdjacentHTML('beforeend', `<div class="dc-actions"><button type="button" class="dc-action dc-action--primary" data-dc-pick-dir>📂 ${escapeHtml(tx('skillPickDir'))}</button></div>`);
                }
            }
        } finally {
            window.ChatNotify?.replyEnded();
            activity.finish();
            workspace()?.performance?.(reply, reply.dcRounds || reply.dcLiveRounds || []);
            workspace()?.finishMessage?.(reply);
            if (state.controller === controller) state.controller = null;
            updateSendButton();
            scrollThread();
        }
    }

    // ── 接着上次对话 ─────────────────────────────
    function authHeaders() {
        const token = localStorage.getItem('tools_token') || sessionStorage.getItem('tools_token');
        return token ? { Authorization: `Bearer ${token}` } : {};
    }

    function currentUser() {
        try { return localStorage.getItem('tools_user') || ''; } catch { return ''; }
    }

    function readLastChat() {
        try {
            const saved = JSON.parse(localStorage.getItem(LAST_CHAT_KEY) || 'null');
            return saved && saved.sessionId && saved.user === currentUser() ? saved : null;
        } catch {
            return null;
        }
    }

    function isScratchDirectory(dir) {
        if (!dir || typeof dir !== 'string') return false;
        const trimmed = dir.trim();
        if (!trimmed) return false;
        if (trimmed.includes('dragon-claw-scratch')) return true;
        if (/[\\/]scratch[\\/][a-f0-9]+$/i.test(trimmed)) return true;
        return false;
    }

    function getChatDirectory(item) {
        if (item?.scratch || item?.agent?.scratch || item?._raw?.agent?.scratch || item?._raw?.scratch) return '';
        const root = item?.agent?.root || item?._raw?.agent?.root || item?.cwd || item?._raw?.cwd || '';
        const trimmed = typeof root === 'string' ? root.trim() : '';
        if (isScratchDirectory(trimmed)) return '';
        return trimmed;
    }

    // agent：这次对话用过的工作区智能体会话 { agentSessionId, root }，续接时一并接回，模型才记得做过的工具操作
    function rememberLastChat(sessionId, agent = null) {
        if (!sessionId) return;
        const previous = readLastChat();
        const validAgent = agent && !isScratchDirectory(agent.root) ? agent : null;
        const keptAgent = validAgent?.agentSessionId && validAgent?.root ? validAgent : (previous?.sessionId === sessionId && !isScratchDirectory(previous?.agent?.root) ? previous.agent : null);
        try {
            localStorage.setItem(LAST_CHAT_KEY, JSON.stringify({ sessionId, user: currentUser(), updatedAt: Date.now(), ...(keptAgent ? { agent: keptAgent } : {}) }));
        } catch { /* 存储不可用时不提供续接 */ }
        markActiveChat();
        scheduleChatListRefresh();
    }

    function forgetLastChat() {
        scheduleChatListRefresh();
        try { localStorage.removeItem(LAST_CHAT_KEY); } catch { /* ignore */ }
    }

    // 数据库时间是 UTC 的 "YYYY-MM-DD HH:MM:SS"，其他来源可能是 ISO 8601 或时间戳
    function parseChatTime(value) {
        if (!value) return new Date(NaN);
        if (value instanceof Date) return value;
        if (typeof value === 'number') return new Date(value);
        const s = String(value).trim();
        if (/^\d+$/.test(s)) return new Date(Number(s));
        return new Date(/Z$|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
    }

    function formatChatTime(value) {
        const date = parseChatTime(value);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleString(lang() === 'en-US' ? 'en-US' : 'zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
    }

    function hideResumeCard() {
        if (el.resume) el.resume.hidden = true;
    }

    // 历史消息分页：恢复对话只取最近一页，向上滚动再按 before 游标取更早的（大会话不一次性渲染）
    const HISTORY_PAGE_SIZE = 30;

    /**
     * Execute a fetch call while capturing raw HTTP status, headers, latency, and response body for diagnostics.
     */
    async function runDiagnosticFetch(url, run, method = 'GET') {
        const startedAt = Date.now();
        let res;
        try {
            res = await run();
        } catch (err) {
            const diagnostics = {
                method,
                url,
                status: 0,
                statusText: '',
                durationMs: Date.now() - startedAt,
                requestId: '',
                contentType: '',
                code: 'NETWORK_ERROR',
                message: err?.message || String(err || 'Network error'),
                parseError: '',
                rawBody: '',
                timestamp: new Date().toISOString()
            };
            throw Object.assign(new Error(diagnostics.message), { status: 0, code: 'NETWORK_ERROR', diagnostics });
        }
        const rawText = await res.text().catch(() => '');
        let data = {};
        let parseError = '';
        if (rawText) {
            try {
                data = JSON.parse(rawText);
            } catch (err) {
                parseError = err?.message || 'Invalid JSON';
            }
        }
        const diagnostics = {
            method,
            url: res.url || url,
            status: res.status,
            statusText: res.statusText || '',
            durationMs: Date.now() - startedAt,
            requestId: res.headers?.get?.('x-request-id') || '',
            contentType: res.headers?.get?.('content-type') || '',
            code: data?.code || (parseError ? 'INVALID_JSON' : ''),
            message: data?.error || data?.message || parseError || `HTTP ${res.status}`,
            parseError,
            rawBody: rawText.slice(0, 4000),
            timestamp: new Date().toISOString()
        };
        if (!res.ok) throw Object.assign(new Error(diagnostics.message), { status: res.status, code: diagnostics.code, diagnostics });
        if (rawText && parseError) throw Object.assign(new Error(`Invalid JSON (${parseError})`), { status: res.status, code: 'INVALID_JSON', diagnostics });
        return { data, diagnostics };
    }

    function summarizeDiagnosticReason(diag, fallbackMsg = '') {
        if (!diag) return fallbackMsg || 'Unknown error';
        if (diag.status === 0 || diag.code === 'NETWORK_ERROR') {
            return tx('sessionNetworkError', { message: diag.message || fallbackMsg || 'Network error' });
        }
        if (diag.parseError) {
            const statusPart = `HTTP ${diag.status}${diag.statusText ? ` ${diag.statusText}` : ''}`;
            return `${statusPart} · ${tx('sessionInvalidJson', { message: diag.parseError })}`;
        }
        const statusPart = `HTTP ${diag.status}${diag.statusText ? ` ${diag.statusText}` : ''}`;
        const codePart = diag.code ? ` [${diag.code}]` : '';
        const msg = String(diag.message || fallbackMsg || '').trim();
        const detail = msg && msg !== `HTTP ${diag.status}` ? `：${msg}` : '';
        return `${statusPart}${codePart}${detail}`;
    }

    function summarizeSessionError(error) {
        if (!error) return 'Unknown error';
        const syncErr = error.syncError;
        if (error.code === 'SHARED_SYNC_AND_EMPTY' && syncErr) {
            const syncSummary = syncErr.diagnostics ? summarizeDiagnosticReason(syncErr.diagnostics, syncErr.message) : (syncErr.message || 'Sync error');
            return `${tx('sessionSyncFailedPrefix', { sync: syncSummary })}；${tx('sessionEmptyReason')}`;
        }
        if (error.code === 'EMPTY_SESSION') return tx('sessionEmptyReason');
        const mainReason = error.diagnostics ? summarizeDiagnosticReason(error.diagnostics, error.message) : (error.message || String(error));
        if (syncErr) {
            const syncSummary = syncErr.diagnostics ? summarizeDiagnosticReason(syncErr.diagnostics, syncErr.message) : (syncErr.message || 'Sync error');
            return `${tx('sessionSyncFailedPrefix', { sync: syncSummary })}；${mainReason}`;
        }
        return mainReason;
    }

    function formatRawBodyText(rawBody) {
        if (!rawBody) return '(empty)';
        try {
            return JSON.stringify(JSON.parse(rawBody), null, 2);
        } catch {
            return rawBody;
        }
    }

    function formatDiagnosticSection(label, diag) {
        if (!diag) return [];
        const lines = [
            `[${label}]`,
            `Request: ${diag.method || 'GET'} ${diag.url || '-'}`,
            `Status: ${diag.status || 0}${diag.statusText ? ` ${diag.statusText}` : ''} (${diag.durationMs ?? '-'} ms)`,
            `X-Request-Id: ${diag.requestId || '-'}`,
            `Content-Type: ${diag.contentType || '-'}`
        ];
        if (diag.code) lines.push(`Code: ${diag.code}`);
        if (diag.message) lines.push(`Message: ${diag.message}`);
        if (diag.parseError) lines.push(`JSON Parse Error: ${diag.parseError}`);
        lines.push(`Timestamp: ${diag.timestamp || '-'}`);
        lines.push('Response Body:');
        lines.push(formatRawBodyText(diag.rawBody));
        return lines;
    }

    function formatSessionDiagnostics(error, ctx = {}) {
        const lines = [
            '[Overview]',
            `Time: ${new Date().toISOString()}`,
            `Session ID: ${ctx.sessionId || '-'}`,
            `Shared: ${ctx.shared ? 'yes' : 'no'}`,
            `Title: ${ctx.title || '-'}`,
            `Retry Attempt: ${ctx.retryCount || 0}`,
            `Summary: ${summarizeSessionError(error)}`
        ];
        const syncDiag = error?.syncError?.diagnostics;
        if (error?.syncError) {
            if (syncDiag) {
                lines.push('', ...formatDiagnosticSection('Step 1 · Shared Sync (/sync)', syncDiag));
            } else {
                lines.push('', '[Step 1 · Shared Sync (/sync)]', `Message: ${error.syncError.message || 'Sync failed'}`);
            }
        }
        if (error?.diagnostics) {
            lines.push('', ...formatDiagnosticSection('Step 2 · Request / Response', error.diagnostics));
        }
        if (error) {
            lines.push('', '[Client Error]', `Name: ${error.name || 'Error'}`, `Message: ${error.message || '-'}`);
            if (error.code) lines.push(`Code: ${error.code}`);
            if (error.stack) lines.push(`Stack:\n${String(error.stack).split('\n').slice(0, 8).join('\n')}`);
        }
        return lines.join('\n');
    }

    function renderSessionLoadFailure(container, { titleKey = 'sessionLoadFailed', error, item = null, retryCount = 0, onRetry = null } = {}) {
        if (!container) return '';
        const reason = summarizeSessionError(error);
        const sessionId = item?.id || '';
        const shared = Boolean(item?.shared || window.HomeSharedConversations?.isShared?.(sessionId));
        let rawReport = formatSessionDiagnostics(error, {
            retryCount,
            sessionId,
            shared,
            title: item?.title || item?.firstQuestion || ''
        });
        const retryBanner = retryCount > 0 ? `<p class="dc-session-err-reason">${escapeHtml(tx('sessionRetryReason', { count: retryCount, reason }))}</p>` : '';
        const retryBtn = onRetry ? `<button type="button" class="dc-ghost-btn" data-dc-session-retry>${escapeHtml(tx('chatRetry'))}</button>` : '';
        container.innerHTML = `<div class="dc-session-empty"><div class="dc-session-err-card"><div class="dc-session-err-head"><span>${escapeHtml(tx(titleKey))}</span>${retryBtn}</div>${retryBanner}<details class="dc-session-err-details"><summary>${escapeHtml(tx('sessionErrorToggle'))}</summary><div class="dc-session-err-raw-bar"><button type="button" class="dc-ghost-btn dc-session-err-copy" data-dc-session-copy>${escapeHtml(tx('copy'))}</button></div><pre class="dc-session-err-pre">${escapeHtml(rawReport)}</pre></details></div></div>`;
        if (onRetry) {
            container.querySelector('[data-dc-session-retry]')?.addEventListener('click', () => onRetry(retryCount + 1));
        }
        const copyBtn = container.querySelector('[data-dc-session-copy]');
        copyBtn?.addEventListener('click', async () => {
            const ok = await copyText(rawReport);
            if (!ok) return;
            copyBtn.textContent = tx('copied');
            setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = tx('copy'); }, 1600);
        });
        // 内网直连共享：上面的请求都打到本机后台，真正的数据来自共享者电脑——再探测一次那一段，把卡住的环节写出来
        if (shared && sessionId) {
            const card = container.querySelector('.dc-session-err-card');
            fetch(`/api/lan-share/session/${encodeURIComponent(sessionId)}/diagnose`, { headers: authHeaders(), cache: 'no-store' })
                .then(res => res.ok ? res.json() : null)
                .then(diag => {
                    if (!diag?.lan || !card?.isConnected) return;
                    if (diag.reason) {
                        const line = document.createElement('p');
                        line.className = 'dc-session-err-reason dc-session-err-lan';
                        line.textContent = tx('sessionErrorReasonLabel', { reason: diag.reason });
                        ([...card.querySelectorAll('.dc-session-err-reason')].at(-1) || card.querySelector('.dc-session-err-head'))?.after(line);
                    }
                    rawReport += `\n\n${formatLanDiagnosis(diag)}`;
                    const pre = card.querySelector('.dc-session-err-pre');
                    if (pre) pre.textContent = rawReport;
                })
                .catch(() => {});
        }
        return reason;
    }

    function formatLanDiagnosis(diag) {
        const node = diag.node || {};
        const probe = diag.probe;
        const lines = [
            '[Step 3 · LAN Direct Share（本机后台 ↔ 共享者电脑）]',
            `Note: 上面的请求都发给本机后台（127.0.0.1）；对话内容由本机后台向共享者电脑 ${diag.host?.url || '-'} 拉取`,
            `Share ID: ${diag.shareId || '-'}  Status: ${diag.status || '-'}  Role: ${diag.role || '-'}  Member: ${diag.memberStatus || '-'}`,
            `This computer: ${diag.self?.url || '-'} (${diag.self?.peerId || '-'})`,
            `Host: ${diag.host?.url || '-'} (${diag.host?.peerId || '-'})${diag.host?.isSelf ? ' = this computer' : ''}`,
            `Probe: ${probe ? (probe.ok ? `OK ${probe.ms} ms · host status ${probe.hostStatus || '-'} · pending ${probe.pending ?? '-'}${probe.logError ? ` · log error ${probe.logError.status || ''} ${probe.logError.code || ''} ${probe.logError.message || ''}` : ''}` : `FAILED ${probe.ms} ms · ${probe.status || ''} ${probe.code || ''} ${probe.cause || ''} ${probe.message || ''}`) : '-'}`,
            `Relay on this computer: ${diag.relay?.messages ?? 0} messages (${diag.relay?.fromOthers ?? 0} from others), last seq ${diag.relay?.lastSeq ?? 0}, pulled from host up to ${diag.relay?.pulledHostSeq ?? 0}`,
            `Written into your chat up to seq: ${diag.local?.pulledSeq ?? 0}`,
            `Sync task: ${node.running ? 'running' : 'not running'} · failures ${node.failures ?? 0} · last heartbeat OK ${node.lastHeartbeatOk || '-'} · last pull ${node.lastPull ? `${node.lastPull.at} (+${node.lastPull.rows})` : '-'}`,
            `Last sync error: ${node.lastError ? `${node.lastError.at} ${node.lastError.status || ''} ${node.lastError.code || ''} ${node.lastError.message || ''}` : '-'}`,
            `Reason: ${diag.reason || '-'}`
        ];
        return lines.join('\n');
    }

    // 设备对话同步：已经显示过的轮次、当前对话最近一次与服务器对齐的时间和最后一条消息
    const deviceLive = { seen: new Set(), sessionId: '', lastId: '', syncedAt: 0, inflight: false };

    async function fetchHistoryPage(sessionId, before = '') {
        const query = `limit=${HISTORY_PAGE_SIZE}${before ? `&before=${encodeURIComponent(before)}` : ''}`;
        const url = `/api/ai/sessions/${encodeURIComponent(sessionId)}/messages?${query}`;
        const { data, diagnostics } = await runDiagnosticFetch(url, () => fetch(`/api/ai/sessions/${encodeURIComponent(sessionId)}/messages?${query}`, { headers: authHeaders() }));
        const raw = Array.isArray(data.items) ? data.items : [];
        if (!before) {
            if (data.endedRunId) deviceLive.seen.add(data.endedRunId);
            Object.assign(deviceLive, { sessionId, lastId: String(raw.at(-1)?.id || ''), syncedAt: Date.now() });
        }
        return {
            items: raw.filter(item => item && (item.role === 'user' || item.role === 'model') && item.content),
            cursor: raw[0]?.id || '', // 游标取原始第一条，空内容行也不会被重复读取
            hasMore: Boolean(data.hasMore),
            total: Number(data.total) || raw.length,
            live: data.live === true, // 这个对话正有回复在后台进行
            diagnostics
        };
    }

    const RESUME_RELOAD_LIMIT = 3;
    const resumeCounted = new Set(); // 同一页面内切换语言、重新渲染不累计刷新次数
    let resumeCardEpoch = 0;
    const resumeCandidate = saved => JSON.stringify([saved.sessionId, saved.updatedAt || 0]);
    const resumeInitialCandidate = resumeCandidate(readLastChat() || {});
    function resumePreferenceKey() {
        return 'dragon_claw_resume_hint:' + JSON.stringify([currentUser(), localStorage.getItem('tools_tenant_id') || 'default']);
    }
    function resumePreference(saved, countReload = false) {
        try {
            const key = resumePreferenceKey(), candidate = resumeCandidate(saved);
            const previous = JSON.parse(localStorage.getItem(key) || 'null');
            const pref = previous?.candidate === candidate ? previous : { candidate, reloads: 0, dismissed: false };
            const countedKey = key + candidate;
            if (countReload && !resumeCounted.has(countedKey)) {
                resumeCounted.add(countedKey);
                const reload = candidate === resumeInitialCandidate && performance.getEntriesByType('navigation')[0]?.type === 'reload';
                pref.reloads = reload ? (Number(pref.reloads) || 0) + 1 : 0;
                if (pref.reloads >= RESUME_RELOAD_LIMIT) pref.dismissed = true;
                localStorage.setItem(key, JSON.stringify(pref));
            }
            return pref;
        } catch { return { dismissed: false }; }
    }
    function dismissResumeCard() {
        const saved = readLastChat();
        if (saved && state.resume?.candidate === resumeCandidate(saved)) {
            try {
                const pref = resumePreference(saved);
                localStorage.setItem(resumePreferenceKey(), JSON.stringify({ ...pref, candidate: resumeCandidate(saved), dismissed: true }));
            } catch { /* 隐私模式下仍关闭当前页面的提示 */ }
        }
        resumeCardEpoch++;
        state.resume = null;
        hideResumeCard();
    }

    async function refreshResumeCard() {
        const epoch = ++resumeCardEpoch;
        hideResumeCard();
        state.resume = null;
        const saved = readLastChat();
        if (!saved || !el.resume || saved.sessionId === state.sessionId) return;
        if (resumePreference(saved, true).dismissed) return;
        try {
            const page = await fetchHistoryPage(saved.sessionId);
            const items = page.items;
            if (!items.length) {
                forgetLastChat();
                return;
            }
            if (epoch !== resumeCardEpoch || state.messages.length || saved.sessionId === state.sessionId) return; // 期间已开始聊天
            if (resumeCandidate(readLastChat() || {}) !== resumeCandidate(saved) || resumePreference(saved).dismissed) return;
            const lastQuestion = [...items].reverse().find(item => item.role === 'user')?.content || '';
            const time = formatChatTime(items[items.length - 1].created_at);
            state.resume = { candidate: resumeCandidate(saved), sessionId: saved.sessionId, items, cursor: page.cursor, hasMore: page.hasMore, total: page.total, time, agent: saved.agent || null };
            el.resume.innerHTML = `
                <button type="button" class="dc-resume-dismiss" data-dc-resume-dismiss title="${escapeHtml(tx('resumeDismiss'))}" aria-label="${escapeHtml(tx('resumeDismiss'))}">×</button>
                <span class="dc-resume-icon" aria-hidden="true">↺</span>
                <span class="dc-resume-text">
                    <b>${escapeHtml(tx('resumeTitle'))}</b>
                    <span class="dc-resume-question" title="${escapeHtml(lastQuestion)}">${escapeHtml(lastQuestion)}</span>
                    <small>${escapeHtml(tx('resumeMeta', { time, count: page.total }))}</small>
                </span>
                <button type="button" class="dc-action dc-action--primary" data-dc-resume>${escapeHtml(tx('resumeAction'))}</button>`;
            el.resume.hidden = false;
        } catch {
            forgetLastChat();
            hideResumeCard();
        }
    }

    // 智能眼镜等设备按声纹认出的说话人，显示在提问气泡上方
    function addSpeaker(message, name) {
        if (!name || message.querySelector('.dc-msg-speaker')) return;
        const node = document.createElement('div');
        node.className = 'dc-msg-speaker';
        node.textContent = name;
        message.querySelector('.dc-msg-main')?.prepend(node);
    }

    // 设备的长录音，或在设备上说的一句话的原声（voice）：在用户气泡里直接播放。录音只有本人能取，取不到（共享成员、录音已清理）就不显示播放器
    function addRecording(message, id, voice = false) {
        if (!/^[0-9a-f]{16}$/.test(String(id || '')) || message.dataset.recording) return;
        message.dataset.recording = id;
        if (voice) message.dataset.voice = '1';
        const player = document.createElement('audio');
        player.className = 'dc-msg-recording';
        player.controls = true;
        player.preload = 'metadata';
        player.addEventListener('error', () => player.remove(), { once: true });
        player.src = `/api/device-recordings/${id}`;
        message.querySelector('.dc-msg-body')?.before(player);
        const reply = message.nextElementSibling;
        if (reply?.classList.contains('dc-msg--ai')) nameSpeakers(reply); // 往上翻页时回答先上屏
    }

    // 录音整理出的文字稿（“00:12 说话人 1”开头的段落）：人名可以点开改
    function nameSpeakers(reply) {
        const recording = reply.previousElementSibling?.dataset?.recording;
        const body = reply.querySelector('.dc-msg-body');
        if (!recording || reply.previousElementSibling.dataset.voice || !body || body.querySelector('.dc-speaker-name')) return;
        const seconds = text => text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
        const lines = [...body.querySelectorAll('p > strong:first-child')].flatMap(node => {
            const match = /^((?:\d+:)?\d\d:\d\d)(?: (.+))?$/.exec(node.textContent);
            return match ? [{ node, time: match[1], at: seconds(match[1]), name: match[2] || '' }] : [];
        });
        lines.forEach((line, index) => {
            if (!line.name) return;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'dc-speaker-name';
            button.textContent = line.name;
            button.title = lang() === 'en-US' ? 'Change who this is' : '点一下改成别人';
            button.onclick = () => renameSpeaker({
                recording, name: line.name, index, at: line.at, end: lines[index + 1]?.at,
                count: lines.filter(item => item.name === line.name).length
            }, button);
            line.node.replaceChildren(`${line.time} `, button);
        });
    }

    async function renameSpeaker(options, button) {
        const sessionId = state.sessionId;
        try {
            if (!window.ToolsVoiceNames) await loadNavLazyScript('./tp-static/frontend/js/shared/voice-names.js', '');
            const done = await window.ToolsVoiceNames.rename(options);
            if (!done) return button.focus();
            if (done.message) showToast(done.message);
            if (state.sessionId !== sessionId || state.controller || state.restoring) return;
            const top = el.thread.scrollTop;
            await openSession({ id: sessionId });
            const back = () => { if (state.sessionId === sessionId) el.thread.scrollTop = top; };
            requestAnimationFrame(() => { back(); setTimeout(back, 120); });
        } catch (error) { showToast(error.message); }
    }

    function addHistoryMessage(role, text, events = [], item = {}, before = null) {
        const message = addMessage(role === 'model' ? 'ai' : 'user', text, { before });
        message.classList.add('dc-msg--history');
        const runId = /^agent_(.+)_model$/.exec(String(item.id || ''))?.[1];
        if (runId) message.dataset.runId = runId; // 按轮回退用
        const time = item.created_at ? parseChatTime(item.created_at).getTime() : NaN;
        if (Number.isFinite(time)) message.dataset.dcTime = String(time); // 网页快照按时间截取最近的记录
        if (item.id) message.dataset.msgId = String(item.id);
        if (role === 'model') {
            const provider=(Array.isArray(events)?events:[]).find(event=>event.type==='desktop-discussion')?.provider||({'Codex Desktop':'codex','Claude Code Desktop':'claudecode','Antigravity Desktop':'antigravity','WorkBuddy Desktop':'workbuddy'})[item.model_name];
            window.HomeAgentDiscussion?.decorateMessage?.(message,provider);
            // 工具调用、审批、命令输出：按入库记录重放
            if (Array.isArray(events) && events.length) workspace()?.replayEvents?.(message, events);
            message.querySelector('.dc-msg-body').innerHTML = renderMarkdown(text, message);
            const skillIds = (Array.isArray(events) ? events : []).find(event => event?.type === 'skills')?.skills;
            if (skillIds?.length) window.DragonClawSkills?.badge?.(message, skillIds);
            const rounds = (Array.isArray(events) ? events : []).filter(event => event?.type === 'model_round' && event.round).map(event => event.round);
            addMessageTools(message, text, { modelName: item.model_name || '', usage: { inputTokens: item.input_tokens, outputTokens: item.output_tokens }, rounds, createdAt: item.created_at, feedback: item.feedback || '', feedbackReason: item.feedback_reason || '' });
            if (!provider && !external.active) window.DragonHtmlSwarm?.decorateMessageHtmlBlocks?.(message, text);
            window.DragonClawSkills?.offerSave?.(message, text);
        } else {
            addUserTools(message, text, text, { createdAt: item.created_at });
            const list = Array.isArray(events) ? events : [];
            addSpeaker(message, list.find(event => event?.type === 'speaker')?.name);
            if (!list.some(event => event?.type === 'shared_author')) {
                const recording = list.find(event => event?.type === 'recording');
                addRecording(message, recording?.id, recording?.voice === true);
            }
            window.DragonClawSkills?.decorateUser?.(message);
        }
        // 共享对话：别人发的消息标注发送账号（shared-conversations.js）
        window.HomeSharedConversations?.decorateMessage?.(message, events);
        return message;
    }

    // 共享对话里其他成员的新消息：拉取入库后直接接在当前对话末尾（正在回复或恢复中时稍后再接）
    // 串行执行：一轮结束时 stream_finish / turn_ended / 轮询可能同时触发，并发拉取会把同一批消息插两遍
    let sharedAppendChain = Promise.resolve(false);
    function appendSharedMessages(sessionId) {
        const run = sharedAppendChain.then(() => appendSharedMessagesNow(sessionId), () => appendSharedMessagesNow(sessionId));
        sharedAppendChain = run.catch(() => false);
        run.then(appended => { if (appended) scheduleHistoryTrim(); }, () => {});
        return run;
    }

    async function appendSharedMessagesNow(sessionId) {
        if (external.active || state.sessionId !== sessionId || state.controller || state.restoring) return false;
        // 别人这一轮还在实时生成：先不插落库消息（会插到实时气泡后面、顺序错乱），等这一轮结束统一替换
        if (sharedLiveState?.busy && sharedLiveState.sessionId === sessionId) return false;
        let page;
        try { page = await fetchHistoryPage(sessionId); } catch { return false; }
        if (external.active || state.sessionId !== sessionId || state.controller || state.restoring) return false;
        if (sharedLiveState?.busy && sharedLiveState.sessionId === sessionId) return false;
        const rendered = new Set([...el.thread.querySelectorAll('[data-msg-id]')].map(node => node.dataset.msgId));
        const fresh = page.items.filter(item => !rendered.has(String(item.id)) && !historyPaging.trimmedIds.has(String(item.id)) && (item.events || []).some(event => event?.type === 'shared_author'));
        if (!fresh.length) return true;
        // 围观时插入的实时提问 / 回答气泡由落库消息整体替换
        el.thread.querySelectorAll('[data-shc-live]').forEach(node => node.remove());
        const nearBottom = el.thread.scrollHeight - el.thread.scrollTop - el.thread.clientHeight < 160;
        batchMessages(() => fresh.forEach(item => {
            addHistoryMessage(item.role, String(item.content), item.events, item);
            state.messages.push({ role: item.role === 'model' ? 'model' : 'user', content: String(item.content) });
        }));
        if (nearBottom) scrollThread(true);
        return true;
    }

    // ── 共享对话实时流多端同步（被共享者围观他人提问与流式回答） ──
    // 围观时插入的提问/回答气泡都带 data-shc-live，这一轮结束后由 appendSharedMessages 用落库消息整体替换，避免重复上屏
    // （sharedLiveState 声明在文件顶部，初始化期间 updateSendButton 就会读它）

    function isSameUser(a, b) {
        const clean = u => {
            const s = String(u || '').trim().toLowerCase();
            const m = /^[a-z]?(wx\d{4,}|\d{4,})$/.exec(s);
            return m ? m[1] : s;
        };
        return clean(a) === clean(b);
    }

    function updateSharedTurnNotice(turnInfo) {
        let bar = el.form.querySelector('.dc-shared-busy-bar');
        if (turnInfo?.busy) {
            const name = turnInfo.name || turnInfo.by || '其他成员';
            if (!bar) {
                bar = document.createElement('div');
                bar.className = 'dc-shared-busy-bar';
                el.form.prepend(bar);
            }
            bar.innerHTML = `<span class="shc-live" aria-hidden="true"></span><span><b>${escapeHtml(name)}</b> 正在提问，AI 正在回答，多端实时同步中...</span>`;
            if (sharedLiveState) Object.assign(sharedLiveState, { busy: true, author: turnInfo.by, authorName: name });
            else sharedLiveState = { sessionId: state.sessionId, busy: true, author: turnInfo.by, authorName: name, at: Date.now() };
        } else {
            bar?.remove();
        }
        applyPlaceholder();
        updateSendButton();
    }

    function resetSharedLive() {
        if (sharedLiveState?.renderer) sharedLiveState.renderer.finish();
        sharedLiveState = null;
        updateSharedTurnNotice({ busy: false });
    }

    // 提问者的问题还没上屏（不是最后一条消息）就补一条带署名的提问
    function ensureLiveQuestion(question, author, authorName) {
        const text = String(question || '').trim();
        if (!text || el.thread.querySelector('[data-shc-live="user"]')) return;
        const last = [...el.thread.querySelectorAll('.dc-msg')].filter(node => !node.matches('[data-shc-live="ai"]')).at(-1);
        if (last?.classList.contains('dc-msg--user') && last.querySelector('.dc-msg-body')?.textContent?.trim() === text) return;
        const liveAi = el.thread.querySelector('[data-shc-live="ai"]');
        const msg = addMessage('user', text, liveAi ? { before: liveAi } : {});
        msg.dataset.shcLive = 'user';
        window.HomeSharedConversations?.decorateMessage?.(msg, [{ type: 'shared_author', author, name: authorName }]);
    }

    // 围观端只展示过程（思考、工具、状态）；审批按钮等只给提问者本人
    const LIVE_ACTIVITY_TYPES = new Set(['thinking', 'tool_start', 'tool_result', 'compaction']);
    function feedLiveActivity(activity, event) {
        if (!activity || !event) return;
        if (event.type === 'status') activity.status(event.status);
        else if (LIVE_ACTIVITY_TYPES.has(event.type)) activity.event(event);
    }

    function startLiveAnswer({ author, authorName, text = '', events = [] }) {
        // 追流（重连 / 中途加入）总是从头重建回答气泡，免得已生成的文字被追加两遍
        el.thread.querySelector('[data-shc-live="ai"]')?.remove();
        const liveMsg = addMessage('ai', '');
        liveMsg.dataset.shcLive = 'ai';
        window.HomeSharedConversations?.decorateMessage?.(liveMsg, [{ type: 'shared_author', author, name: authorName }]);
        const activity = showThinking(liveMsg);
        const renderer = createRenderer(liveMsg, activity);
        sharedLiveState = { sessionId: state.sessionId, author, authorName, busy: true, liveMsg, activity, renderer, at: Date.now() };
        for (const ev of events || []) feedLiveActivity(activity, ev);
        if (text) renderer.append(text);
    }

    async function finishLiveAnswer(sessionId, { text, error } = {}) {
        const s = sharedLiveState;
        sharedLiveState = null;
        updateSharedTurnNotice({ busy: false });
        if (s?.renderer) s.renderer.finish(text ?? s.renderer.current?.());
        else s?.activity?.finish();
        s?.liveMsg?.classList.remove('is-streaming');
        const replaced = await appendSharedMessages(sessionId);
        if (error) {
            const target = (!replaced && s?.liveMsg?.isConnected) ? s.liveMsg : [...el.thread.querySelectorAll('.dc-msg--ai')].at(-1);
            target?.querySelector('.dc-msg-body')?.insertAdjacentHTML('beforeend', `<p class="dc-shared-live-error">⚠️ ${escapeHtml(error)}</p>`);
        }
    }

    function handleSharedLiveEvent(event) {
        if (!event || state.controller) return;
        // 正在渲染这段对话的历史：先不画实时气泡（历史渲染完会强制重连拿追流内容）
        if (state.restoring && !['turn_ended', 'turn_idle', 'idle', 'stream_finish'].includes(event.type)) return;
        const sessionId = state.sessionId;
        if (!sessionId || !window.HomeSharedConversations?.isShared?.(sessionId)) return;
        if (sharedLiveState && sharedLiveState.sessionId !== sessionId) resetSharedLive();
        if (event.by && isSameUser(event.by, currentUser())) return;
        // 主线允许多人同时提问：实时气泡只跟一位提问者，其他人的增量 / 过程事件忽略（结束后统一拉取落库消息）
        const otherAsker = event.by && sharedLiveState?.author && !isSameUser(event.by, sharedLiveState.author);
        if (otherAsker && !['stream_start', 'catchup', 'turn_busy'].includes(event.type)) return;
        if (otherAsker && sharedLiveState?.renderer) return;

        switch (event.type) {
            case 'stream_start':
            case 'catchup': {
                const author = event.by;
                const authorName = event.name || author;
                updateSharedTurnNotice({ by: author, name: authorName, busy: true });
                const fresh = event.type === 'stream_start' || !sharedLiveState?.renderer || event.text || event.events?.length;
                if (fresh) startLiveAnswer({ author, authorName, text: event.text, events: event.events });
                ensureLiveQuestion(event.question, author, authorName);
                scrollThread(true);
                return;
            }
            case 'turn_busy':
                // /sync 轮询发现有人在提问（/live 没连上时的兜底）：只锁输入框、补上提问
                updateSharedTurnNotice({ by: event.by, name: event.name || event.by, busy: true });
                ensureLiveQuestion(event.question, event.by, event.name || event.by);
                return;
            case 'delta':
                sharedLiveState?.renderer?.append(event.delta);
                return;
            case 'error':
                if (sharedLiveState) sharedLiveState.error = event.error || '回答中断';
                return;
            case 'stream_finish':
                if (sharedLiveState) finishLiveAnswer(sessionId, { text: event.text, error: event.error || sharedLiveState.error });
                return;
            case 'turn_idle':
                // 轮询结果早于这一轮开始（请求发出后才收到 stream_start）：过时信息，忽略
                if (event.since && sharedLiveState && sharedLiveState.at > event.since) return;
                if (sharedLiveState) finishLiveAnswer(sessionId, { error: sharedLiveState.error });
                return;
            case 'turn_ended':
            case 'idle':
                // 没收到 stream_finish（断线、提问者失联、服务重启）：同样收尾并用落库消息对齐
                if (sharedLiveState) finishLiveAnswer(sessionId, { error: sharedLiveState.error });
                return;
            default:
                feedLiveActivity(sharedLiveState?.activity, event);
        }
    }

    // 上一轮因服务重启或崩溃中断（没有结束记录）：在最后一条回答下面提供「继续执行」，接着保存的步骤往下做
    function offerContinue(message) {
        if (!message || message.querySelector('.dc-continue') || state.livePending || state.controller) return;
        const bar = document.createElement('div');
        bar.className = 'dc-continue';
        bar.innerHTML = `<span class="dc-continue-icon" aria-hidden="true">⚡</span><span class="dc-continue-text"><b>${escapeHtml(tx('continueTitle'))}</b><span>${escapeHtml(tx('continueHint'))}</span></span><button type="button" class="dc-action dc-action--primary">${escapeHtml(tx('continueAction'))}</button>`;
        bar.querySelector('button').addEventListener('click', () => {
            bar.remove();
            send(tx('continuePrompt'), tx('continueAction'));
        });
        (message.querySelector('.dc-msg-main') || message).appendChild(bar);
    }

    // 顶部哨兵：滚到附近自动加载更早一页，也可点击；插入后保持当前阅读位置不跳动
    const historyPaging = { sessionId: '', cursor: '', hasMore: false, loading: false, observer: null, sentinel: null, trimmedIds: new Set() };
    const HISTORY_TRIM_AT = 160;
    const HISTORY_KEEP = 100;
    let historyTrimTimer = 0;

    function resetHistoryPaging() {
        historyPaging.observer?.disconnect();
        historyPaging.sentinel?.remove();
        clearTimeout(historyTrimTimer);
        Object.assign(historyPaging, { sessionId: '', cursor: '', hasMore: false, loading: false, observer: null, sentinel: null, trimmedIds: new Set() });
    }

    function mountHistorySentinel(anchor) {
        const sentinel = document.createElement('button');
        sentinel.type = 'button';
        sentinel.className = 'dc-history-more';
        sentinel.dataset.dcHistoryMore = '';
        sentinel.textContent = tx('historyMore');
        el.thread.insertBefore(sentinel, anchor);
        historyPaging.sentinel = sentinel;
        if ('IntersectionObserver' in window) {
            historyPaging.observer = new IntersectionObserver(entries => {
                if (entries.some(entry => entry.isIntersecting)) loadOlderHistory();
            }, { root: el.thread, rootMargin: '240px 0px 0px 0px' });
            historyPaging.observer.observe(sentinel);
        }
    }

    async function loadOlderHistory() {
        if (historyPaging.loading || !historyPaging.hasMore || !historyPaging.sentinel) return;
        const sessionId = historyPaging.sessionId;
        historyPaging.loading = true;
        historyPaging.sentinel.textContent = tx('historyLoading');
        historyPaging.sentinel.classList.remove('is-error');
        try {
            const page = await fetchHistoryPage(sessionId, historyPaging.cursor);
            if (historyPaging.sessionId !== sessionId || state.sessionId !== sessionId || !historyPaging.sentinel) return; // 期间换了对话
            const anchor = historyPaging.sentinel.nextSibling;
            const previousHeight = el.thread.scrollHeight;
            const previousTop = el.thread.scrollTop;
            page.items.forEach(item => addHistoryMessage(item.role, String(item.content), item.events, item, anchor));
            window.HomeAgentDiscussion?.groupMessages?.(el.thread);
            el.thread.scrollTop = previousTop + (el.thread.scrollHeight - previousHeight);
            // 之前为省资源卸载过的消息还在 state.messages 里，重新加载回来时不重复记
            const fresh = page.items.filter(item => !historyPaging.trimmedIds.has(String(item.id || '')));
            state.messages = [...fresh.map(item => ({ role: item.role === 'model' ? 'model' : 'user', content: String(item.content) })), ...state.messages];
            historyPaging.cursor = page.cursor;
            historyPaging.hasMore = page.hasMore && Boolean(page.cursor);
            if (historyPaging.hasMore) {
                historyPaging.sentinel.textContent = tx('historyMore');
            } else {
                historyPaging.observer?.disconnect();
                historyPaging.sentinel.remove();
                historyPaging.observer = null;
                historyPaging.sentinel = null;
            }
        } catch {
            if (historyPaging.sentinel) {
                historyPaging.sentinel.textContent = tx('historyFailed');
                historyPaging.sentinel.classList.add('is-error');
            }
        } finally {
            historyPaging.loading = false;
        }
        // 哨兵仍在视口内（一页太短）时继续加载
        if (historyPaging.sentinel && !historyPaging.loading && historyPaging.sentinel.getBoundingClientRect().bottom > el.thread.getBoundingClientRect().top - 240
            && !historyPaging.sentinel.classList.contains('is-error')) {
            requestAnimationFrame(() => loadOlderHistory());
        }
    }

    // 长对话省资源：对话区超过 HISTORY_TRIM_AT 条消息、且用户停在底部时，卸载最早的消息，只留最近 HISTORY_KEEP 条；
    // 顶部换成「加载更早消息」，往上滚到顶再按原来的分页接口取回。只删对话区里直接挂着的消息和分隔线，
    // 共享条、历史提示条等不动；智能体讨论把消息分组包起来时不处理。
    function scheduleHistoryTrim() {
        clearTimeout(historyTrimTimer);
        historyTrimTimer = setTimeout(trimDistantHistory, 1500);
    }
    function trimDistantHistory() {
        const thread = el.thread;
        if (!thread || external.active || state.controller || state.restoring || !state.sessionId || historyPaging.loading) return false;
        if (!nearBottom() || thread.hasAttribute('aria-busy')) return false;
        const messages = [...thread.querySelectorAll(':scope > .dc-msg')];
        if (messages.length <= HISTORY_TRIM_AT || thread.querySelector(':scope > :not(.dc-msg) .dc-msg')) return false;
        const keep = messages.slice(messages.length - HISTORY_KEEP).find(node => node.dataset.msgId);
        if (!keep || keep.classList.contains('is-streaming')) return false;
        const removable = [];
        for (const node of [...thread.children]) {
            if (node === keep) break;
            if (node.matches('.dc-msg, .dc-history-divider')) removable.push(node);
        }
        if (!removable.length) return false;
        const gap = thread.scrollHeight - thread.scrollTop;
        for (const node of removable) {
            for (const item of [node, ...node.querySelectorAll('[data-msg-id]')]) if (item.dataset?.msgId) historyPaging.trimmedIds.add(item.dataset.msgId);
            node.remove();
        }
        historyPaging.sessionId = state.sessionId;
        historyPaging.cursor = keep.dataset.msgId;
        historyPaging.hasMore = true;
        if (historyPaging.sentinel?.isConnected) {
            historyPaging.sentinel.textContent = tx('historyMore');
            historyPaging.sentinel.classList.remove('is-error');
        } else {
            historyPaging.observer?.disconnect();
            historyPaging.observer = null;
            mountHistorySentinel(thread.querySelector(':scope > .dc-msg, :scope > .dc-history-divider'));
        }
        thread.scrollTop = thread.scrollHeight - gap;
        return true;
    }

    async function resumeChat(resume = state.resume, pendingEpoch = null) {
        if (!resume || state.controller || (state.restoring && pendingEpoch === null)) return;
        const epoch = pendingEpoch ?? ++resumeEpoch;
        state.restoring = true;
        el.input.disabled = true;
        updateSendButton();
        exitExternal();
        hideResumeCard();
        setChatting(true);
        if (!el.thread.hasAttribute('aria-busy')) beginHistoryLoading();
        try {
            await workspace()?.resumeWorkspace?.(resume.agent || {});
            if (epoch !== resumeEpoch) return;
            state.messages = resume.items.map(item => ({ role: item.role === 'model' ? 'model' : 'user', content: String(item.content) }));
            state.sessionId = resume.sessionId;
            const knownGroup=resume.discussionMode==='group'||chatList.items.some(item=>item.id===resume.sessionId&&item.discussionMode==='group')||resume.items.some(item=>item.events?.some(event=>event.type==='desktop-discussion'));
            const boundConnector = resume.items.flatMap(item => item.events || []).filter(event => event.type === 'connector').at(-1)?.id || '';
            await window.HomeAgentDiscussion?.activateSession?.(resume.sessionId,{group:knownGroup,connector:boundConnector});
            if(epoch!==resumeEpoch)return;
            state.focusedTool = null;
            resetHistoryPaging();
            window.DragonClawSkills?.reset?.();
            el.thread.innerHTML = `<div class="dc-history-banner"><span aria-hidden="true">↺</span>${escapeHtml(tx('resumeBanner', { time: resume.time }))}</div>`;
            batchMessages(() => resume.items.forEach(item => addHistoryMessage(item.role, String(item.content), item.events, item)));
            if (resume.items.at(-1)?.interrupted) offerContinue([...el.thread.querySelectorAll('.dc-msg--ai')].at(-1));
            workspace()?.decorateCheckpoints?.();
            // 恢复对话时一并恢复本对话里用过的 Skill（如 @welink-office），后续消息继续生效
            window.DragonClawSkills?.restore?.(resume.items.flatMap(item => (Array.isArray(item.events) ? item.events : []).filter(event => event?.type === 'skills').flatMap(event => event.skills || [])));
            window.HomeAgentDiscussion?.groupMessages?.(el.thread);
            Object.assign(historyPaging, { sessionId: resume.sessionId, cursor: resume.cursor || '', hasMore: Boolean(resume.hasMore && resume.cursor) });
            if (historyPaging.hasMore) mountHistorySentinel(el.thread.querySelector('.dc-history-banner').nextSibling);
            rememberLastChat(resume.sessionId, resume.agent);
            el.thread.insertAdjacentHTML('beforeend', `<div class="dc-history-divider"><span>${escapeHtml(tx('resumeDivider'))}</span></div>`);
            hideResumeCard();
            setChatting(true);
            scrollThread(true);
        } catch (error) {
            if (epoch === resumeEpoch) {
                const reason = renderSessionLoadFailure(el.thread, { titleKey: 'resumeFailed', error, item: { id: resume?.sessionId } });
                showToast(reason || tx('resumeFailed'));
            }
        } finally {
            if (epoch === resumeEpoch) {
                finishHistoryLoading();
                state.restoring = false;
                el.input.disabled = false;
                updateSendButton();
                el.input.focus({ preventScroll: true });
            }
        }
    }

    // ── 斜杠命令提示 ─────────────────────────────
    // 当前菜单项与高亮下标：↑↓ 移动，Enter 执行、Tab 补全的都是高亮项
    const slashMenu = { items: [], active: 0 };

    function hideSlashHints() {
        if (el.slash) el.slash.hidden = true;
        slashMenu.items = [];
        el.input?.removeAttribute('aria-activedescendant');
        el.input?.setAttribute('aria-expanded', 'false');
    }

    function slashMenuOpen() {
        return Boolean(el.slash && !el.slash.hidden && slashMenu.items.length);
    }

    function renderSlashHints() {
        const value = el.input.value;
        // 命令名后一旦出现空格就算输入完成（Tab 补全也会补上空格），收起提示；外部会话里 / 原样发给对方
        if (external.active || !value.startsWith('/') || /\s/.test(value)) return hideSlashHints();
        const typed = value.toLowerCase();
        const list = SLASH_COMMANDS.filter(item => [item.name, ...item.aliases].some(name => name.startsWith(typed)));
        if (!list.length) return hideSlashHints();
        // 继续输入时尽量保持原来高亮的命令
        const previous = slashMenu.items[slashMenu.active]?.name;
        slashMenu.items = list;
        slashMenu.active = Math.max(0, list.findIndex(item => item.name === previous));
        el.slash.innerHTML = `${list.map((item, index) => `<button type="button" class="dc-slash-item" role="option" id="dcSlashOpt${index}" data-dc-slash="${item.name}" data-dc-slash-index="${index}" tabindex="-1"><b>${item.name}</b><span>${escapeHtml(tx(item.text))}</span></button>`).join('')}<div class="dc-slash-hint">${escapeHtml(tx('slashHint'))}</div>`;
        el.slash.hidden = false;
        el.input.setAttribute('aria-expanded', 'true');
        setSlashActive(slashMenu.active);
    }

    function setSlashActive(index) {
        const count = slashMenu.items.length;
        if (!count) return;
        slashMenu.active = (index + count) % count;
        el.slash.querySelectorAll('[data-dc-slash-index]').forEach(node => {
            const active = Number(node.dataset.dcSlashIndex) === slashMenu.active;
            node.classList.toggle('is-active', active);
            node.setAttribute('aria-selected', String(active));
            if (active) node.scrollIntoView({ block: 'nearest' });
        });
        el.input.setAttribute('aria-activedescendant', `dcSlashOpt${slashMenu.active}`);
    }

    // ── 输入框为空时按 ↑ / ↓：最近的问题快速填入 ────────────────────────
    // 对话中：本对话最近最多 5 个用户问题；新建对话：最近一次普通对话（不带连接器、不是多智能体讨论）的最近 5 个问题。
    const recall = { items: [], active: 0, open: false, newChatCache: null, seq: 0 };
    const RECALL_MAX = 5;
    const usedConnector = item => (Array.isArray(item.events) ? item.events : []).some(event => event?.type === 'connector' || event?.type === 'desktop-discussion');
    function latestQuestions(messages) {
        const out = [];
        for (let i = messages.length - 1; i >= 0 && out.length < RECALL_MAX; i -= 1) {
            const text = String(messages[i].content || '').trim();
            if (messages[i].role === 'user' && text && !out.includes(text)) out.push(text);
        }
        return out;
    }
    async function newChatQuestions() {
        let sessions = chatList.items;
        // 侧栏列表还没加载（或不在首页）时直接取最近的会话
        if (!sessions.length) {
            try {
                const res = await fetch('/api/ai/sessions?mine=1&pagePath=%2F&limit=10', { headers: authHeaders() });
                if (res.ok) sessions = (await res.json()).items || [];
            } catch { sessions = []; }
        }
        const candidates = sessions.filter(item => item?.id && item.discussionMode !== 'group').slice(0, 6);
        // 侧栏列表变了（新对话、对话有新消息）就重新取
        const key = candidates.map(item => `${item.id}:${item.updatedAt || item.updated_at || ''}:${item.messageCount ?? ''}`).join('|');
        if (recall.newChatCache && recall.cacheKey === key) return recall.newChatCache;
        recall.cacheKey = key;
        recall.newChatCache = null;
        for (const item of candidates) {
            try {
                const res = await fetch(`/api/ai/sessions/${encodeURIComponent(item.id)}/messages?limit=40`, { headers: authHeaders() });
                if (!res.ok) continue;
                const items = (await res.json()).items || [];
                if (!items.length || items.some(usedConnector)) continue;
                recall.newChatCache = latestQuestions(items);
                if (recall.newChatCache.length) return recall.newChatCache;
            } catch { /* 读不到就看下一个 */ }
        }
        recall.newChatCache = [];
        return recall.newChatCache;
    }
    function closeRecall() {
        if (!recall.open) return;
        recall.open = false;
        recall.items = [];
        hideSlashHints();
    }
    function setRecallActive(index) {
        const count = recall.items.length;
        if (!count) return;
        recall.active = (index + count) % count;
        el.slash.querySelectorAll('[data-dc-recall]').forEach(node => {
            const active = Number(node.dataset.dcRecall) === recall.active;
            node.classList.toggle('is-active', active);
            node.setAttribute('aria-selected', String(active));
            if (active) node.scrollIntoView({ block: 'nearest' });
        });
        el.input.setAttribute('aria-activedescendant', `dcRecallOpt${recall.active}`);
    }
    async function openRecall(direction) {
        const seq = ++recall.seq;
        const inConversation = Boolean(state.sessionId || state.messages.length);
        const items = inConversation ? latestQuestions(state.messages) : await newChatQuestions();
        // 等待期间用户可能已经开始输入或切换了对话
        if (seq !== recall.seq || el.input.value.trim() || !items.length) return;
        recall.items = items;
        recall.open = true;
        el.slash.innerHTML = `<div class="dc-slash-hint dc-recall-title">${escapeHtml(tx('recallTitle'))}</div>${items.map((text, index) => `<button type="button" class="dc-slash-item dc-recall-item" role="option" id="dcRecallOpt${index}" data-dc-recall="${index}" tabindex="-1" title="${escapeHtml(text)}"><span>${escapeHtml(text.replace(/\s+/g, ' '))}</span></button>`).join('')}<div class="dc-slash-hint">${escapeHtml(tx('recallHint'))}</div>`;
        el.slash.hidden = false;
        el.input.setAttribute('aria-expanded', 'true');
        // ↑ 从最近一条开始；↓ 从最早一条开始
        setRecallActive(direction === 'up' ? 0 : items.length - 1);
    }
    function fillRecall(index) {
        const text = recall.items[index];
        closeRecall();
        if (text === undefined) return;
        el.input.value = text;
        el.input.dispatchEvent(new Event('input'));
        el.input.focus({ preventScroll: true });
        el.input.setSelectionRange(text.length, text.length);
    }

    // ── /session 历史会话 ────────────────────────
    const sessionPicker = { el: null, items: [], active: 0, timer: null, seq: 0 };

    function closeSessionPicker() {
        if (!sessionPicker.el) return;
        sessionPicker.el.remove();
        sessionPicker.el = null;
        el.input.focus({ preventScroll: true });
    }

    function renderSessionList() {
        const list = sessionPicker.el?.querySelector('.dc-session-list');
        if (!list) return;
        if (!sessionPicker.items.length) {
            const empty = sessionPicker.el.querySelector('.dc-session-search').value.trim() ? tx('sessionNoMatch') : tx('sessionEmpty');
            list.innerHTML = `<div class="dc-session-empty">${escapeHtml(empty)}</div>`;
            return;
        }
        list.innerHTML = sessionPicker.items.map((item, index) => {
            const title = item.title || item.firstQuestion || item.lastQuestion || item.id;
            const dir = getChatDirectory(item);
            const folder = dir ? dir.split(/[\\/]/).filter(Boolean).pop() : '';
            return `<button type="button" class="dc-session-item${index === sessionPicker.active ? ' is-active' : ''}" role="option" aria-selected="${index === sessionPicker.active}" data-dc-session="${index}">
                <span class="dc-session-title">${escapeHtml(title)}${item.id === state.sessionId ? `<em class="dc-session-tag is-current">${escapeHtml(tx('sessionCurrent'))}</em>` : ''}${item.archived ? `<em class="dc-session-tag">${escapeHtml(tx('sessionArchived'))}</em>` : ''}</span>
                ${item.lastQuestion && item.lastQuestion !== item.firstQuestion ? `<span class="dc-session-last">${escapeHtml(item.lastQuestion)}</span>` : ''}
                <span class="dc-session-meta">${escapeHtml(tx('sessionMeta', { time: formatChatTime(item.updatedAt), count: item.messageCount }))}${folder ? ` · 📁 ${escapeHtml(folder)}` : ''}</span>
            </button>`;
        }).join('');
        list.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
    }

    async function loadSessionList(query = '', retryCount = 0) {
        const seq = ++sessionPicker.seq;
        const list = sessionPicker.el?.querySelector('.dc-session-list');
        if (list && (!sessionPicker.items.length || retryCount > 0)) list.innerHTML = `<div class="dc-session-empty">${escapeHtml(tx('sessionLoading'))}</div>`;
        try {
            const url = `/api/ai/sessions?mine=1&pagePath=%2F&limit=50&query=${encodeURIComponent(query)}`;
            const { data } = await runDiagnosticFetch(url, () => fetch(`/api/ai/sessions?mine=1&pagePath=%2F&limit=50&query=${encodeURIComponent(query)}`, { headers: authHeaders() }));
            if (seq !== sessionPicker.seq || !sessionPicker.el) return;
            sessionPicker.items = Array.isArray(data.items) ? data.items : [];
            sessionPicker.active = 0;
            renderSessionList();
        } catch (error) {
            if (list && seq === sessionPicker.seq) {
                renderSessionLoadFailure(list, {
                    titleKey: 'sessionLoadFailed',
                    error,
                    retryCount,
                    onRetry: nextRetry => loadSessionList(query, nextRetry)
                });
            }
        }
    }

    async function openSession(item, options = {}) {
        if (!item || !leaveReply()) return;
        const epoch = ++resumeEpoch;
        resetSharedLive();
        window.DragonHtmlSwarm?.deactivate?.();
        stopReadAloud();
        closeSpeakVoiceMenu();
        const retryCount = Math.max(0, Number(options?.retryCount || 0));
        if (typeof item === 'string') {
            const found = chatList.items?.find(row => row.id === item) || chatList.cached?.find(row => row.id === item);
            item = found || { id: item };
        }
        window.HomeAgentDiscussion?.activateSession?.(item.id,{group:item.discussionMode==='group'});
        closeSessionPicker();
        exitExternal();
        workspace()?.resetSession?.();
        resetHistoryPaging();
        window.DragonClawSkills?.reset?.();
        state.messages = [];
        state.sessionId = null;
        state.focusedTool = null;
        state.restoring = true;
        el.input.disabled = true;
        updateSendButton();
        hideResumeCard();
        setChatting(true);
        beginHistoryLoading();
        markActiveChat();
        let syncState = null;
        try {
            const sharedApi = window.HomeSharedConversations;
            const isSharedSession = Boolean(sharedApi?.isShared?.(item.id));
            // 共享对话优先直接读取本机已入库历史秒开，再在后台静默 /sync 拉取增量，消除打开前 200ms+ 的串行阻塞
            if (isSharedSession) sharedApi.disconnectLive?.();
            let page = await fetchHistoryPage(item.id);
            if (epoch !== resumeEpoch) return;
            if (isSharedSession && !page.items.length && !page.live) {
                syncState = await sharedApi.beforeOpen?.(item.id);
                if (epoch !== resumeEpoch) return;
                page = await fetchHistoryPage(item.id);
                if (epoch !== resumeEpoch) return;
            }
            const items = page.items;
            // 刚开始就切走的新对话：还没有已保存的消息，但回复正在后台进行
            if (!items.length && !page.live) {
                const syncErr = syncState?.ok === false ? syncState.syncError : null;
                throw Object.assign(new Error('Empty session'), {
                    code: syncErr ? 'SHARED_SYNC_AND_EMPTY' : 'EMPTY_SESSION',
                    diagnostics: page.diagnostics,
                    syncError: syncErr
                });
            }
            const local = readLastChat();
            const agent = item.agent || (local?.sessionId === item.id ? local.agent : null);
            state.livePending = Boolean(page.live);
            try {
                await resumeChat({ sessionId: item.id, discussionMode:item.discussionMode, items, cursor: page.cursor, hasMore: page.hasMore, total: page.total, time: formatChatTime(items.length ? items[items.length - 1].created_at : (item.updatedAt || new Date().toISOString())), agent }, epoch);
            } finally {
                state.livePending = false;
            }
            if (page.live && epoch === resumeEpoch && state.sessionId === item.id) attachLive(item.id);
            // 历史渲染完再接共享对话的实时流与后台静默同步：追流与增量内容接在当前对话末尾
            if (epoch === resumeEpoch && state.sessionId === item.id) {
                sharedApi?.connectLive?.(item.id, true);
                if (isSharedSession && !syncState) sharedApi?.syncAfterOpen?.(item.id);
            }
        } catch (error) {
            if (epoch !== resumeEpoch) return;
            finishHistoryLoading(false);
            if (error?.revoked || error?.code === 'SHARE_REVOKED') {
                state.restoring = false;
                newChat();
                return;
            }
            if (syncState?.ok === false && error && typeof error === 'object' && !error.syncError) {
                error.syncError = syncState.syncError;
            }
            const reason = renderSessionLoadFailure(el.thread, {
                titleKey: 'sessionLoadFailed',
                error,
                item,
                retryCount,
                onRetry: nextRetry => openSession(item, { retryCount: nextRetry })
            });
            state.restoring = false;
            el.input.disabled = false;
            updateSendButton();
            showToast(retryCount > 0 ? tx('sessionRetryReason', { count: retryCount, reason }) : tx('sessionLoadFailed'));
        }
    }

    // 接上后台仍在回复的对话：补出提问，回放已生成的内容并继续接收；期间可以再切走，点停止才中止
    async function attachLive(sessionId) {
        if (state.controller || state.restoring || state.sessionId !== sessionId) return;
        el.thread.querySelectorAll('.dc-continue').forEach(node => node.remove()); // 任务仍在后台正常执行，不显示异常中断提示
        const api = await waitForAssistant();
        if (!api?.requestLiveStream || state.controller || state.restoring || state.sessionId !== sessionId) return;
        const controller = new AbortController();
        controller.background = true;
        state.controller = controller;
        const reply = addMessage('ai');
        const activity = showThinking(reply);
        updateSendButton();
        let question = '';
        const result = await streamReply({ reply, activity, controller, api, content: '', model: currentModel(), workspacePayload: workspace()?.getWorkspacePayload?.() || null, isNormalChat: false,
            request: handlers => api.requestLiveStream(sessionId, { ...handlers, onMeta: meta => {
                handlers.onMeta(meta);
                if (meta.type === 'live' && meta.runId) deviceLive.seen.add(meta.runId);
                if (meta.type !== 'live' || question || !reply.isConnected) return;
                question = String(meta.question || '');
                if (!question) return;
                // 录音的提问在开始整理前就已入库，历史里有了就不再补一条
                if (meta.recording && [...el.thread.querySelectorAll('[data-recording]')].some(node => node.dataset.recording === meta.recording)) return;
                const userMessage = addMessage('user', question);
                reply.before(userMessage);
                addUserTools(userMessage, question, question);
                addSpeaker(userMessage, meta.speaker);
                addRecording(userMessage, meta.recording, meta.voice === true);
                window.DragonClawSkills?.decorateUser?.(userMessage);
                state.messages.push({ role: 'user', content: question });
                scrollThread(true);
            } }) });
        // 刚好在打开的间隙里回复完了：重新读一次历史（这时已经入库）
        if (result === 'gone' && state.sessionId === sessionId && !state.controller) openSession({ id: sessionId });
    }

    // 打开着硬件设备（📟、👓）的对话时，设备上每问一轮，这里自动补出问题并接上流式回答。
    // 返回设备正在回答的会话号，供侧栏更新转圈与新对话。
    async function pollDeviceLive() {
        const sessionId = state.sessionId;
        // 正在这个对话里收回复：内容就是最新的，不算「很久没核对」
        if (state.controller && deviceLive.sessionId === sessionId) deviceLive.syncedAt = Date.now();
        if (!sessionId || deviceLive.inflight || external.active || state.controller || state.restoring || document.visibilityState !== 'visible') return [];
        if (!['device', 'glasses'].includes(chatList.items.find(row => row.id === sessionId)?.origin)) return [];
        deviceLive.inflight = true;
        const current = () => state.sessionId === sessionId && !state.controller && !state.restoring && !external.active;
        try {
            const res = await fetch('/api/ai/device-runs', { cache: 'no-store', credentials: 'same-origin', headers: authHeaders() });
            if (!res.ok) return [];
            const runs = (await res.json()).items || [];
            if (!current()) return [];
            const fresh = runs.filter(run => run.sessionId === sessionId && !deviceLive.seen.has(run.runId));
            // 服务器只保留结束后一分钟内的轮次：页面隐藏或断网更久、或一次漏了几轮时，重新核对历史
            const stale = deviceLive.sessionId !== sessionId || Date.now() - deviceLive.syncedAt > 50000;
            if (stale || fresh.length > 1) {
                const shownId = deviceLive.sessionId === sessionId ? deviceLive.lastId : '';
                await fetchHistoryPage(sessionId);
                if (current() && deviceLive.lastId !== shownId) openSession({ id: sessionId });
                else if (current() && fresh.some(run => !run.done)) attachLive(sessionId);
            } else {
                deviceLive.syncedAt = Date.now();
                if (fresh.length) attachLive(sessionId);
            }
            return runs.map(run => ({ sessionId: run.sessionId, done: Boolean(run.done) })).filter(run => run.sessionId);
        } catch { return []; /* 下次再试 */ }
        finally { deviceLive.inflight = false; }
    }

    function openSessionPicker(query = '') {
        if (sessionPicker.el) closeSessionPicker();
        const overlay = document.createElement('div');
        overlay.className = 'dc-session-picker';
        overlay.innerHTML = `
            <div class="dc-session-backdrop" data-dc-session-close></div>
            <div class="dc-session-card" role="dialog" aria-modal="true" aria-label="${escapeHtml(tx('sessionTitle'))}">
                <div class="dc-session-head"><b>${escapeHtml(tx('sessionTitle'))}</b><button type="button" class="dc-session-close" data-dc-session-close aria-label="×">×</button></div>
                <input type="search" class="dc-session-search" placeholder="${escapeHtml(tx('sessionSearch'))}" value="${escapeHtml(query)}" autocomplete="off" spellcheck="false">
                <div class="dc-session-list" role="listbox"></div>
                <div class="dc-session-foot">${escapeHtml(tx('sessionHint'))}</div>
            </div>`;
        document.body.appendChild(overlay);
        sessionPicker.el = overlay;
        sessionPicker.items = [];
        const search = overlay.querySelector('.dc-session-search');
        overlay.addEventListener('click', event => {
            if (event.target.closest('[data-dc-session-close]')) return closeSessionPicker();
            const button = event.target.closest('[data-dc-session]');
            if (button) openSession(sessionPicker.items[Number(button.dataset.dcSession)]);
        });
        search.addEventListener('input', () => {
            clearTimeout(sessionPicker.timer);
            sessionPicker.timer = setTimeout(() => loadSessionList(search.value), 220);
        });
        search.addEventListener('keydown', event => {
            const count = sessionPicker.items.length;
            if (event.key === 'Escape') { event.preventDefault(); closeSessionPicker(); }
            else if (event.key === 'ArrowDown' && count) { event.preventDefault(); sessionPicker.active = (sessionPicker.active + 1) % count; renderSessionList(); }
            else if (event.key === 'ArrowUp' && count) { event.preventDefault(); sessionPicker.active = (sessionPicker.active - 1 + count) % count; renderSessionList(); }
            else if (event.key === 'Enter' && !event.isComposing && count) { event.preventDefault(); openSession(sessionPicker.items[sessionPicker.active]); }
        });
        search.focus();
        loadSessionList(query);
    }

    // ── 侧栏历史对话（对话模式左侧面板） ────────────
    // 对话列表按页加载：每页 CHAT_PAGE 条，滚到底部附近再加载下一页；serverCount 是已从服务端取到的条数（翻页偏移）
    const CHAT_PAGE = 80;
    const chatIdentity = () => ['tools_user', 'tools_tenant_id', 'tools_token'].map(key => {
        try { return localStorage.getItem(key) || sessionStorage.getItem(key) || ''; } catch { return ''; }
    }).join('|');
    const chatList = { items: [], loaded: false, loading: false, failed: false, seq: 0, latestSeq: 0, timer: null, searchTimer: null, deleting: new Set(), cached: [], cacheIdentity: '', identity: '', serverCount: 0, hasMore: false, loadingMore: false, archivedView: false, abortController: null };

    function chatGroupKey(date) {
        const startOfDay = value => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
        const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86400000);
        if (days <= 0) return 'chatToday';
        if (days === 1) return 'chatYesterday';
        if (days < 7) return 'chatWeek';
        if (days < 30) return 'chatMonth';
        return 'chatOlder';
    }

    function chatItemTime(date, _group) {
        return formatCompactSidebarTime(date);
    }

    const WX_ICON_SVG = '<svg viewBox="0 0 24 24"><path d="M9.5 4C5.36 4 2 6.91 2 10.5c0 1.93.9 3.68 2.34 4.88-.13.62-.51 2.05-.62 2.45-.16.58.26.47.53.33.45-.24 2.1-1.39 2.53-1.68.73.22 1.48.32 2.22.32h.5c-.13-.42-.2-.86-.2-1.3 0-3.31 3.13-6 7-6 .17 0 .33 0 .5.02C16.14 6.27 13.06 4 9.5 4zm-2.25 4a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zm5 0a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zm3.75 3.5c-3.31 0-6 2.24-6 5s2.69 5 6 5c.61 0 1.22-.08 1.8-.25.35.24 1.7 1.17 2.07 1.36.22.11.56.2.43-.27-.09-.33-.4-1.48-.5-1.98 1.18-.97 1.9-2.39 1.9-3.86 0-2.76-2.69-5-6-5zm-1.75 3a1 1 0 1 1 0 2 1 1 0 0 1 0-2zm3.75 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/></svg>';
    const WL_ICON_SVG = '<svg viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 14.93V19h-2v-2.07c-2.83-.48-5-2.94-5-5.93 0-3.31 2.69-6 6-6s6 2.69 6 6c0 2.99-2.17 5.45-5 5.93zM12 8c-2.21 0-4 1.79-4 4 0 1.86 1.28 3.41 3 3.86V8.14C11.67 8.05 11.83 8 12 8zm1 7.86c1.72-.45 3-2 3-3.86 0-2.21-1.79-4-4-4-.17 0-.33.05-.5.09v7.72c.17.03.33.05.5.05z"/></svg>';
    const TG_ICON_SVG = '<svg viewBox="0 0 24 24"><path d="M21.6 3.3 2.9 10.6c-1.2.5-1.2 1.2-.2 1.5l4.8 1.5 1.8 5.7c.2.6.1.9.8.9.5 0 .7-.2 1-.5l2.3-2.3 4.8 3.6c.9.5 1.5.2 1.7-.8l3.2-14.9c.3-1.3-.5-1.9-1.5-1.5Zm-3 3.4-8.5 7.7-.3 3.5-1.6-5.2 9.8-6.2c.5-.3.9-.1.6.2Z"/></svg>';
    const WA_ICON_SVG = '<svg viewBox="0 0 24 24"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91S17.5 2 12.04 2zm5.79 14.07c-.24.68-1.41 1.3-1.95 1.38-.5.08-1.14.11-1.84-.11-.42-.14-.97-.32-1.67-.62-2.94-1.27-4.86-4.24-5.01-4.44-.15-.2-1.2-1.6-1.2-3.05 0-1.45.76-2.16 1.03-2.46.27-.29.59-.37.79-.37.2 0 .39 0 .56.01.18.01.42-.07.66.5.24.59.83 2.04.9 2.19.07.15.12.32.02.52-.1.2-.15.32-.29.49-.15.17-.31.38-.44.51-.15.15-.3.31-.13.61.17.29.76 1.26 1.64 2.04 1.13 1.01 2.08 1.32 2.38 1.47.29.15.46.12.64-.07.17-.2.74-.86.93-1.16.2-.29.39-.24.66-.15.27.1 1.72.81 2.01.96.29.15.49.22.56.34.07.12.07.71-.17 1.39z"/></svg>';
    const TAC_ICON_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="3" r="2"/><circle cx="3" cy="12" r="2"/><circle cx="13" cy="12" r="2"/><path d="M7 5 4 10m5-5 3 5M5 12h6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';

    function isUnifiedMode() {
        return true;

    }

    function buildUnifiedChatItems() {
        const unified = [];
        // 1. 本地 Dragon Claw 对话
        for (const item of chatList.items) {
            unified.push({
                id: item.id,
                _id: item.id,
                _sourceType: 'mine',
                _raw: item,
                title: String(item.title || item.firstQuestion || item.lastQuestion || item.id).replace(/\s+/g, ' ').trim(),
                updatedAt: item.updatedAt,
                discussionMode: item.discussionMode,
                agent: item.agent
            });
        }
        // 1b. 共享对话：不在已加载的列表页里也要出现在「共享对话」分类
        const loadedIds = new Set(chatList.items.map(item => item.id));
        for (const share of window.HomeSharedConversations?.items?.() || []) {
            if (loadedIds.has(share.sessionId)) continue;
            unified.push({ id: share.sessionId, _id: share.sessionId, _sourceType: 'mine', _raw: { id: share.sessionId, title: share.title, updatedAt: share.updatedAt }, title: share.title, updatedAt: share.updatedAt });
        }
        if (!isUnifiedMode()) return unified;
        // 2. 桌面 Agent 会话 (Codex, Claude Code, Antigravity)
        const desktopItems = window.HomeDesktopAgents?.getItems?.() || [];
        for (const item of desktopItems) {
            const uid = 'desktop:' + item.provider + ':' + item.id;
            unified.push({
                id: uid,
                _id: uid,
                _sourceType: item.provider, // 'codex', 'claudecode', 'antigravity'
                _raw: item,
                title: item.title || item.id,
                updatedAt: item.updatedAt,
                provider: item.provider,
                cwd: item.cwd
            });
        }
        // 3. 频道会话 (微信、WeLink)：默认不混进「任务」，点侧栏「频道会话」进入专门视图查看；
        //    只有在筛选里明确选了某个频道时才并进来
        const sourceFilter = window.HomeConversationList?.getFilter?.().source || 'all';
        const channelThreads = ['weixin', 'welink', 'telegram'].includes(sourceFilter) ? (window.HomeWelinkThreads?.getAllThreads?.() || []) : [];
        for (const thread of channelThreads) {
            const ch = thread.channel || 'welink';
            const uid = ch + ':' + thread.kind + ':' + thread.id;
            unified.push({
                id: uid,
                _id: uid,
                _sourceType: ch, // 'weixin', 'welink'
                _raw: thread,
                title: thread.name || thread.id,
                updatedAt: thread.lastActiveAt || thread.updatedAt,
                channel: ch
            });
        }
        return unified;
    }

    function isItemActive(entry) {
        if (!entry) return false;
        if (!entry._sourceType || entry._sourceType === 'mine') {
            const id = entry._raw?.id || entry.id || entry._id;
            return !external.active && id === state.sessionId;
        }
        if (['codex', 'claudecode', 'antigravity', 'workbuddy'].includes(entry._sourceType)) {
            const activeSession = window.HomeDesktopAgents?.activeSession?.();
            return Boolean(activeSession && activeSession.provider === entry.provider && activeSession.id === (entry._raw?.id || entry.id));
        }
        if (['weixin', 'welink', 'telegram'].includes(entry._sourceType)) {
            const activeThread = window.HomeWelinkThreads?.active?.();
            return Boolean(activeThread && activeThread.channel === entry.channel && activeThread.id === (entry._raw?.id || entry.id));
        }
        return false;
    }

    // 侧栏「正在回答」转圈：本页正在生成的 Dragon Claw 对话，以及仍在这一轮里的桌面 Agent 会话
    function isItemRunning(entry) {
        if (!entry) return false;
        if (!entry._sourceType || entry._sourceType === 'mine') {
            const id = entry._raw?.id || entry.id;
            return Boolean(entry._raw?.busy || entry.busy) || (Boolean(state.controller) && !external.active && Boolean(state.sessionId) && id === state.sessionId);
        }
        if (['codex', 'claudecode', 'antigravity', 'workbuddy'].includes(entry._sourceType)) return Boolean(entry._raw?.busy);
        if (['weixin', 'welink', 'telegram'].includes(entry._sourceType)) return Boolean(entry._raw?.busy || entry.busy);
        return false;
    }

    function sidebarChatDate(item) {
        const localQuestionAt = (!item._sourceType || item._sourceType === 'mine') && !external.active && item.id === state.sessionId
            ? state.controller?.questionAt : null;
        return window.HomeConversationList?.activityDate(item, isItemRunning(item), localQuestionAt)
            ?? (item.updatedAt || item.updated_at || item.lastActiveAt || item.created_at);
    }

    function markRunningChats() {
        if (!el.chatList) return;
        for (const button of el.chatList.querySelectorAll('[data-chat-index]')) {
            const running = isItemRunning(chatList.renderedItems?.[Number(button.dataset.chatIndex)]);
            const row = button.closest('.home-chat-item') || button;
            if (row.classList.contains('is-running') === running) continue;
            if (isUnifiedMode()) {
                renderChatList();
                return;
            }
            row.classList.toggle('is-running', running);
        }
    }

    async function handleUnifiedDelete(entry) {
        if (!entry) return;
        if (entry._sourceType === 'mine') {
            await deleteChatFromList(entry._raw);
        } else {
            // 第三方 Agent / 频道对话：确认后持久隐藏；打开中的视图由 home:conversation-hidden 退出
            await window.HomeConversationList?.hide?.(ownedListConfig(), entry);
        }
    }

    // 被移除的对话正打开在中间区域（统一「任务」列表、桌面 Agent 列表、频道列表）时回到新对话
    function isHiddenConversationActive({ source = '', id = '', item = null } = {}) {
        if (item?._sourceType) return isItemActive(item);
        if (source.startsWith('desktop:')) {
            const active = window.HomeDesktopAgents?.activeSession?.();
            return Boolean(active && active.provider === source.slice(8) && active.id === id);
        }
        if (['weixin', 'welink', 'telegram', 'whatsapp'].includes(source)) {
            const active = window.HomeWelinkThreads?.active?.();
            return Boolean(active && (active.channel || source) === source && `${active.kind}:${active.id}` === id);
        }
        return false;
    }

    function ownedListConfig(items = (isUnifiedMode() ? buildUnifiedChatItems() : chatList.items)) {
        return {
            source: 'mine',
            items: items,
            query: el.chatSearch?.value.trim() || '',
            id: item => item.id || item._id,
            date: sidebarChatDate,
            title: item => {
                const pref = window.HomeConversationList?.get?.('mine', item.id || item._id);
                if (pref?.title) return pref.title;
                if (item.title) return item.title;
                return String(item.firstQuestion || item.lastQuestion || item.id || '').replace(/\s+/g, ' ').trim().slice(0, 100);
            },
            selector: '[data-chat-index]',
            index: 'chatIndex',
            // 右键「共享」：只有 Dragon Claw 自己的对话（第三方 Agent、频道对话不共享）
            canShare: item => (!item._sourceType || item._sourceType === 'mine') && Boolean(window.HomeSharedConversations?.available?.()),
            onShare: item => {
                const id = item.id || item._id;
                const pref = window.HomeConversationList?.get?.('mine', id);
                window.HomeSharedConversations?.openDialog?.({ sessionId: id, title: pref?.title || item.title || item._raw?.title || '' });
            },
            onDelete: isUnifiedMode() ? handleUnifiedDelete : deleteChatFromList
        };
    }

    const collapsedProjects = new Set();
    // 侧栏顶级分类「任务」「空间」各自折叠，记在本机
    const SECTION_KEY = 'dc_sidebar_sections_collapsed';
    const collapsedSections = new Set((() => { try { return JSON.parse(localStorage.getItem(SECTION_KEY) || '[]'); } catch { return []; } })());
    function toggleSection(id) {
        if (collapsedSections.has(id)) collapsedSections.delete(id);
        else collapsedSections.add(id);
        // 两个方向都回到初始深度，避免收起期间的异步刷新保留旧展开状态。
        window.HomeConversationList?.resetScopes?.(el.chatList, key => key === id || (id === 'spaces' && key.startsWith('project:')));
        if (id === 'spaces') collapsedProjects.clear();
        try { localStorage.setItem(SECTION_KEY, JSON.stringify([...collapsedSections])); } catch { /* 无痕模式 */ }
        renderChatList();
    }
    function sectionHead(id, label, count, archived = false) {
        const collapsed = collapsedSections.has(id);
        return `<button type="button" class="home-chat-category" data-chat-section="${id}" aria-expanded="${!collapsed}"><span class="home-chat-category-chevron" aria-hidden="true"></span><span class="home-chat-category-title">${escapeHtml(label)}</span><span class="home-chat-category-count">(${count})</span>${archived ? `<span class="home-chat-category-badge">${escapeHtml(tx('archivedBadge'))}</span>` : ''}</button>`;
    }

    function getDirectoryBaseName(fullPath) {
        if (!fullPath) return '';
        const parts = String(fullPath).replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
        return parts[parts.length - 1] || fullPath;
    }

    function renderChatList() {
        if (window.HomeConversationList?.deferRender?.(el.chatList, renderChatList)) return;
        if (!el.chatList) return;
        if (!chatList.loaded) {
            el.chatList.innerHTML = '<div class="home-chat-skeleton" aria-hidden="true"><span></span><span></span><span></span><span></span></div>';
            return;
        }
        if (chatList.failed) {
            el.chatList.innerHTML = `<div class="home-chat-empty">${escapeHtml(tx('chatLoadFailed'))}<button type="button" class="home-chat-retry" data-chat-retry>${escapeHtml(tx('chatRetry'))}</button></div>`;
            return;
        }
        const allItems = isUnifiedMode() ? buildUnifiedChatItems() : chatList.items;
        if (!allItems.length) {
            el.chatList.innerHTML = `<div class="home-chat-empty">${escapeHtml(tx(el.chatSearch?.value.trim() ? 'chatNoMatch' : 'chatEmpty'))}</div>`;
            window.HomeConversationList?.enhance(el.chatList, ownedListConfig(allItems));
            return;
        }
        const config = ownedListConfig(allItems), html = [];

        function renderItemHtml(item, index, isIndented = false) {
            chatList.renderedItems[index] = item;
            const active = isItemActive(item);
            const date = parseChatTime(config.date(item)), valid = !Number.isNaN(date.getTime()), group = valid ? chatGroupKey(date) : 'chatOlder';
            const pref = window.HomeConversationList?.get?.('mine', item.id || item._id);
            const title = pref?.title || item.title || (config.title ? config.title(item) : String(item.firstQuestion || item.lastQuestion || item.id || '').replace(/\s+/g, ' ').trim().slice(0, 100));

            // 黑白版本的对应 Agent/渠道 Logo
            let logoHtml = '';
            if (item._sourceType === 'codex') {
                logoHtml = `<img src="./tp-static/frontend/assets/desktop-agents/codex.png" class="home-chat-agent-ico" alt="Codex" title="Codex">`;
            } else if (item._sourceType === 'claudecode') {
                logoHtml = `<img src="./tp-static/frontend/assets/desktop-agents/claudecode.png" class="home-chat-agent-ico" alt="Claude Code" title="Claude Code">`;
            } else if (item._sourceType === 'antigravity') {
                logoHtml = `<img src="./tp-static/frontend/assets/desktop-agents/antigravity.png" class="home-chat-agent-ico" alt="Antigravity" title="Antigravity">`;
            } else if (item._sourceType === 'workbuddy') {
                logoHtml = `<img src="./tp-static/frontend/assets/desktop-agents/workbuddy.png" class="home-chat-agent-ico" alt="WorkBuddy" title="WorkBuddy">`;
            } else if (item._sourceType === 'weixin') {
                logoHtml = `<span class="home-chat-agent-ico home-chat-agent-svg" title="微信">${WX_ICON_SVG}</span>`;
            } else if (item._sourceType === 'welink') {
                logoHtml = `<span class="home-chat-agent-ico home-chat-agent-svg" title="WeLink">${WL_ICON_SVG}</span>`;
            } else if (item._sourceType === 'telegram') {
                logoHtml = `<span class="home-chat-agent-ico home-chat-agent-svg" title="Telegram">${TG_ICON_SVG}</span>`;
            } else if (item._sourceType === 'whatsapp') {
                logoHtml = `<span class="home-chat-agent-ico home-chat-agent-svg" title="WhatsApp">${WA_ICON_SVG}</span>`;
            } else if ((!item._sourceType || item._sourceType === 'mine') && window.HomeSharedConversations?.isShared?.(item.id || item._id)) {
                logoHtml = window.HomeSharedConversations.rowIcon();
            } else if (item.discussionMode === 'group') {
                logoHtml = `<span class="home-chat-tac" role="img" aria-label="连接器" title="连接器">${TAC_ICON_SVG}</span>`;
            }

            const sharedUnread = !active && (window.HomeSharedConversations?.info?.(item.id || item._id)?.unread || 0) > 0;
            return `<div class="home-chat-item home-chat-owned${active ? ' is-active' : ''}${isIndented ? ' is-indented' : ''}${isItemRunning(item) ? ' is-running' : ''}${sharedUnread ? ' has-shared-unread' : ''}" role="listitem">
                <button type="button" class="home-chat-open" data-chat-index="${index}" data-question="${escapeHtml(item._sourceType === 'mine' ? item._raw?.firstQuestion || item._raw?.lastQuestion || '' : '')}" title="${escapeHtml(item._raw?.fullTitle || title)}"${active ? ' aria-current="true"' : ''}>${logoHtml}<span class="home-chat-title">${escapeHtml(title)}</span></button>
                <span class="home-chat-actions"><span class="home-chat-meta"${valid ? ` title="${escapeHtml(formatFullDateTime(date))}"` : ''}>${valid ? `<span data-dc-sidebar-time="${date.getTime()}">${escapeHtml(chatItemTime(date, group))}</span>` : '<span></span>'}</span><span class="home-chat-spinner" role="img" aria-label="${escapeHtml(tx('chatRunning'))}" title="${escapeHtml(tx('chatRunning'))}"></span>
                </span>
            </div>`;
        }

        chatList.renderedItems = [];

        if (isUnifiedMode()) {
            const query = el.chatSearch?.value.trim().toLowerCase() || '';
            const isArchived = window.HomeConversationList?.isArchived?.('mine');
            const activeFilter = window.HomeConversationList?.getFilter?.() || { status: 'all', time: 'all' };

            function passesFilter(item) {
                if (window.HomeConversationList?.matchesSource?.(item, config) === false) return false;
                const pref = window.HomeConversationList?.get?.('mine', item.id || item._id) || {};
                if (pref.hidden) return false;
                if (Boolean(pref.archived) !== isArchived) return false;
                if (query && !String(item.title || '').toLowerCase().includes(query)) return false;

                // 筛选状态：置顶、讨论组、带工作区
                if (activeFilter.status === 'pinned' && !pref.pinned) return false;
                if (activeFilter.status === 'group') {
                    const isGroup = Boolean(item.discussionMode === 'group' || item.kind === 'group' || item.type === 'group' || item.isGroup || item._raw?.discussionMode === 'group' || item._raw?.kind === 'group');
                    if (!isGroup) return false;
                }
                if (activeFilter.status === 'workspace') {
                    const hasWs = Boolean(getChatDirectory(item));
                    if (!hasWs) return false;
                }

                // 筛选时间：今天、最近 7 天、最近 30 天
                if (activeFilter.time && activeFilter.time !== 'all') {
                    const dateRaw = config.date(item);
                    const time = parseChatTime(dateRaw).getTime();
                    if (Number.isNaN(time)) return false;
                    const startOfToday = new Date();
                    startOfToday.setHours(0, 0, 0, 0);
                    if (activeFilter.time === 'today') {
                        if (time < startOfToday.getTime()) return false;
                    } else {
                        const days = Number(activeFilter.time);
                        if (Number.isFinite(days) && time < startOfToday.getTime() - (days - 1) * 86400000) return false;
                    }
                }

                return true;
            }

            function sortEntries(a, b) {
                const prefA = window.HomeConversationList?.get?.('mine', a.item.id || a.item._id) || {};
                const prefB = window.HomeConversationList?.get?.('mine', b.item.id || b.item._id) || {};
                const pinA = Number(Boolean(prefA.pinned));
                const pinB = Number(Boolean(prefB.pinned));
                if (pinB !== pinA) return pinB - pinA;
                return b.time - a.time || String(a.item.id).localeCompare(String(b.item.id));
            }

            const pinnedEntries = [];
            const sharedEntries = [];
            const taskEntries = [];
            const projectMap = new Map();

            for (let i = 0; i < allItems.length; i++) {
                const item = allItems[i];
                if (!passesFilter(item)) continue;
                const pref = window.HomeConversationList?.get?.('mine', item.id || item._id) || {};
                const entry = { item, index: i, time: parseChatTime(config.date(item)).getTime() || 0 };
                if (item._sourceType === 'mine' && window.HomeSharedConversations?.isShared?.(item.id)) {
                    sharedEntries.push(entry);
                } else if (pref.pinned) {
                    pinnedEntries.push(entry);
                } else {
                    const root = getChatDirectory(item);
                    if (root) {
                        if (!projectMap.has(root)) projectMap.set(root, []);
                        projectMap.get(root).push(entry);
                    } else {
                        taskEntries.push(entry);
                    }
                }
            }

            pinnedEntries.sort((a,b) => window.HomeConversationList.comparePins(
                window.HomeConversationList.get('mine', a.item.id || a.item._id),
                window.HomeConversationList.get('mine', b.item.id || b.item._id)) || sortEntries(a,b));
            taskEntries.sort(sortEntries);
            sharedEntries.sort(sortEntries);
            for (const entries of projectMap.values()) {
                entries.sort(sortEntries);
            }

            const sortedProjects = [...projectMap.entries()].sort((a, b) => {
                const timeA = Math.max(...a[1].map(e => e.time));
                const timeB = Math.max(...b[1].map(e => e.time));
                return timeB - timeA;
            });

            const archivedBanner = isArchived
                ? `<div class="home-chat-archive-banner" role="status"><span class="home-chat-archive-banner-label"><span class="home-chat-archive-dot" aria-hidden="true"></span>${escapeHtml(tx('archivedViewBanner'))}</span><button type="button" class="home-chat-archive-exit" data-chat-exit-archived>${escapeHtml(tx('archivedExit'))}</button></div>`
                : '';

            if (pinnedEntries.length === 0 && sharedEntries.length === 0 && taskEntries.length === 0 && sortedProjects.length === 0) {
                el.chatList.innerHTML = `${archivedBanner}<div class="home-chat-empty">${escapeHtml(tx(query ? 'chatNoMatch' : (isArchived ? 'chatArchivedEmpty' : 'chatEmpty')))}</div>`;
                window.HomeConversationList?.enhance(el.chatList, config);
                return;
            }

            // 保持一个隐藏的 .home-chat-group 占位，供自动化测试与样式选择器向下兼容
            html.push('<div class="home-chat-group" hidden style="display:none;" aria-hidden="true"></div>');
            if (archivedBanner) html.push(archivedBanner);

            const searching = Boolean(query);

            // 共享对话：在置顶之上，可折叠；别人共享给我的和我共享出去的都在这里
            if (sharedEntries.length > 0) {
                const open = searching || !collapsedSections.has('shared');
                html.push(`<section class="home-chat-section" data-section="shared">${sectionHead('shared', tx('categoryShared'), sharedEntries.length, isArchived)}
                    <div class="home-chat-section-body" data-batch-scope="shared"${open ? '' : ' hidden'}>
                        ${sharedEntries.map(({ item, index }) => renderItemHtml(item, index, false)).join('')}
                    </div></section>`);
            }

            // 0. 置顶 (全部类型的置顶会话：第三方 Agent、空间对话、普通任务)：顶级独立分类；没有置顶项时不显示
            if (pinnedEntries.length > 0) {
                const open = searching || !collapsedSections.has('pinned');
                html.push(`<section class="home-chat-section" data-section="pinned">${sectionHead('pinned', tx('categoryPinned'), pinnedEntries.length, isArchived)}
                    <div class="home-chat-section-body" data-batch-scope="pinned"${open ? '' : ' hidden'}>
                        ${pinnedEntries.map(({ item, index }) => renderItemHtml(item, index, false)).join('')}
                    </div></section>`);
            }

            // 1. 任务 (未选目录)：顶级分类，可折叠，「展开更多」只作用于本分类（conversation-list.js 按 data-batch-scope 分别计数）
            if (taskEntries.length > 0 || (sortedProjects.length === 0 && pinnedEntries.length === 0 && sharedEntries.length === 0)) {
                const open = searching || !collapsedSections.has('tasks');
                html.push(`<section class="home-chat-section" data-section="tasks">${sectionHead('tasks', tx('categoryTasks'), taskEntries.length, isArchived)}
                    <div class="home-chat-section-body" data-batch-scope="tasks" data-batch-remote${open ? '' : ' hidden'}>
                        ${taskEntries.map(({ item, index }) => renderItemHtml(item, index, false)).join('')}
                    </div></section>`);
            }

            // 2. 空间 (已选目录)：每个项目文件夹下是该目录的对话，文件夹数量与每个文件夹里的对话各自「展开更多」
            if (sortedProjects.length > 0) {
                const open = searching || !collapsedSections.has('spaces');
                html.push(`<section class="home-chat-section" data-section="spaces">${sectionHead('spaces', tx('categorySpaces'), sortedProjects.length, isArchived)}
                    <div class="home-chat-section-body" data-batch-scope="spaces" data-batch-unit="project" data-batch-step="5"${open ? '' : ' hidden'}>`);
                for (const [root, entries] of sortedProjects) {
                    const projectName = getDirectoryBaseName(root);
                    const isCollapsed = collapsedProjects.has(root);
                    const hasActive = entries.some(e => isItemActive(e.item));
                    html.push(`
                        <div class="home-chat-project${isCollapsed ? ' is-collapsed' : ''}${hasActive ? ' is-active-project' : ''}" data-project-root="${escapeHtml(root)}">
                            <div class="home-chat-project-head" role="button" tabindex="0" aria-expanded="${!isCollapsed}" title="${escapeHtml(root)}" data-project-toggle>
                                <span class="home-chat-project-chevron" aria-hidden="true">${isCollapsed ? '›' : '⌄'}</span>
                                <span class="home-chat-project-icon" aria-hidden="true">
                                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6V5a1.5 1.5 0 0 1 1.5-1.5h4l2 2h6A1.5 1.5 0 0 1 17.5 7v8a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 15V6Z"/></svg>
                                </span>
                                <span class="home-chat-project-name">${escapeHtml(projectName)}</span>
                                <div class="home-chat-project-actions">
                                    <button type="button" class="home-chat-project-add" data-project-add="${escapeHtml(root)}" title="${escapeHtml(tx('newChatInWorkspace'))}" aria-label="${escapeHtml(tx('newChatInWorkspace'))}">
                                        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                                            <path d="M3.5 10c0-3.3 2.9-6 6.5-6s6.5 2.7 6.5 6-2.9 6-6.5 6c-1.1 0-2.1-.25-3-.7L3.5 16l.9-2.7c-.6-.9-.9-2.1-.9-3.3Z"/>
                                            <path d="M10 7.5v5M7.5 10h5"/>
                                        </svg>
                                    </button>
                                </div>
                            </div>
                            <div class="home-chat-project-items" data-batch-scope="project:${escapeHtml(root)}"${isCollapsed ? ' hidden' : ''}>
                                ${entries.map(({ item, index }) => renderItemHtml(item, index, true)).join('')}
                            </div>
                        </div>
                    `);
                }
                html.push('</div></section>');
            }
        } else {
            // 非 v2 模式（如独立列表单元测试），保持原有的日期分组结构
            const sections = window.HomeConversationList?.sections(allItems, config) || [
                { label: tx('chatToday'), entries: allItems.map((item, index) => ({ item, index, title: config.title(item) })) }
            ];
            for (const section of sections) {
                if (section.label) html.push(`<div class="home-chat-group">${escapeHtml(section.label)}</div>`);
                for (const { item, index, title } of section.entries) {
                    html.push(renderItemHtml(item, index, false));
                }
            }
        }

        el.chatList.innerHTML = html.join('') || `<div class="home-chat-empty">${escapeHtml(tx('chatEmpty'))}</div>`;
        window.HomeConversationList?.enhance(el.chatList, config);
        window.HomeConversationList?.pager(el.chatList, { hasMore: chatList.hasMore, loading: chatList.loadingMore, onMore: loadMoreChats });
    }

    function markActiveChat() {
        el.chatList?.querySelectorAll('[data-chat-index]').forEach(button => {
            const item = chatList.renderedItems?.[Number(button.dataset.chatIndex)];
            const active = isItemActive(item);
            (button.closest('.home-chat-item') || button).classList.toggle('is-active', active);
            if (active) button.setAttribute('aria-current', 'true');
            else button.removeAttribute('aria-current');
        });
        markRunningChats();
    }

    function resetChatListForIdentity({ forceReload = false } = {}) {
        const nextIdentity = chatIdentity();
        const identityChanged = nextIdentity !== chatList.identity;
        if (!identityChanged && !forceReload) return;
        chatList.abortController?.abort();
        chatList.abortController = null;
        clearTimeout(chatList.timer);
        if (identityChanged) {
            chatList.items = [];
            chatList.cached = [];
            chatList.cacheIdentity = '';
            chatList.serverCount = 0;
            chatList.hasMore = false;
            chatList.loadingMore = false;
            if (state.sessionId && !state.controller && !external.active) newChat();
        }
        chatList.identity = nextIdentity;
        chatList.loaded = false;
        chatList.loading = false;
        chatList.failed = false;
        renderChatList();
        loadChatList();
    }

    async function loadChatList(retry = 0) {
        if (!el.chatList) return;
        const seq = ++chatList.seq;
        const query = el.chatSearch?.value.trim() || '';
        const account = chatIdentity();
        chatList.abortController?.abort();
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        chatList.abortController = controller;
        chatList.loading = true;
        const timeoutId = controller ? setTimeout(() => controller.abort(), 15000) : 0;
        const isArchived = typeof window !== 'undefined' && Boolean(window.HomeConversationList?.isArchived?.('mine'));
        const sameView = isArchived === Boolean(chatList.archivedView) && query === chatList.query;
        chatList.archivedView = isArchived;
        // 刷新时取回已经加载过的条数（最多 100 条），列表不会一刷新就缩回第一页
        const limit = Math.min(100, Math.max(CHAT_PAGE, sameView ? chatList.serverCount : 0));
        try {
            const res = await fetch(`/api/ai/sessions?mine=1&pagePath=%2F&archived=${isArchived ? '1' : '0'}&limit=${limit}&query=${encodeURIComponent(query)}`, {
                cache: 'no-store',
                credentials: 'same-origin',
                headers: authHeaders(),
                ...(controller ? { signal: controller.signal } : {})
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            if (seq !== chatList.seq) return;
            // 请求发出后当前工号 / 会话变了（同一浏览器切换工号或页面身份同步晚到）：
            // 清空旧列表并按新身份重新加载，避免一直停在骨架屏或显示旧账号数据
            if (account !== chatIdentity()) {
                if (retry < 3) {
                    chatList.items = [];
                    chatList.cached = [];
                    chatList.cacheIdentity = '';
                    chatList.serverCount = 0;
                    chatList.hasMore = false;
                    chatList.loaded = false;
                    chatList.failed = false;
                    renderChatList();
                    return loadChatList(retry + 1);
                }
                chatList.failed = !chatList.items.length;
                chatList.loaded = true;
                renderChatList();
                return;
            }
            if (chatList.cacheIdentity !== account) { chatList.cached = []; chatList.cacheIdentity = account; chatList.serverCount = 0; }
            chatList.identity = account;
            let fetched = Array.isArray(data.items) ? data.items : [];
            // 之前已经往下加载了超过 100 条：刷新只替换前面这部分，后面的保留
            if (sameView && fetched.length === limit && chatList.serverCount > limit) { const seen = new Set(fetched.map(item => item.id)); fetched = [...fetched, ...chatList.items.slice(limit).filter(item => !seen.has(item.id))]; }
            chatList.hasMore = fetched.length >= limit && (!sameView || chatList.serverCount <= limit || chatList.hasMore);
            chatList.serverCount = fetched.length;
            chatList.query = query;
            if (!query && !isArchived) chatList.cached = fetched;
            const aliases = query && !isArchived ? chatList.cached.filter(item => window.HomeConversationList?.get('mine', item.id).title?.toLowerCase().includes(query.toLowerCase())) : [];
            chatList.items = [...fetched, ...aliases.filter(item => !fetched.some(row => row.id === item.id))];
            chatList.failed = false;
        } catch {
            if (seq !== chatList.seq) return;
            if (account !== chatIdentity() && retry < 3) {
                chatList.items = [];
                chatList.cached = [];
                chatList.cacheIdentity = '';
                chatList.serverCount = 0;
                chatList.hasMore = false;
                chatList.loaded = false;
                chatList.failed = false;
                renderChatList();
                return loadChatList(retry + 1);
            }
            chatList.failed = !chatList.items.length; // 已有列表时刷新失败就保留旧列表
        } finally {
            clearTimeout(timeoutId);
            if (seq === chatList.seq) {
                if (chatList.abortController === controller) chatList.abortController = null;
                chatList.loading = false;
            }
        }
        if (seq !== chatList.seq) return;
        chatList.loaded = true;
        renderChatList();
    }

    // 滚到列表底部附近：按偏移量取下一页，接在后面（同一个对话不会重复出现）
    async function loadMoreChats() {
        if (chatList.loadingMore || !chatList.hasMore) return;
        const seq = chatList.seq;
        const query = chatList.query || '';
        const isArchived = Boolean(chatList.archivedView);
        chatList.loadingMore = true;
        renderChatList();
        try {
            const res = await fetch(`/api/ai/sessions?mine=1&pagePath=%2F&archived=${isArchived ? '1' : '0'}&limit=${CHAT_PAGE}&offset=${chatList.serverCount}&query=${encodeURIComponent(query)}`, { headers: authHeaders() });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            // 期间列表被刷新或换了搜索词：这一页作废
            if (seq !== chatList.seq || query !== (chatList.query || '')) return;
            const page = Array.isArray(data.items) ? data.items : [];
            const seen = new Set(chatList.items.map(item => item.id));
            chatList.items.push(...page.filter(item => !seen.has(item.id)));
            chatList.serverCount += page.length;
            chatList.hasMore = page.length >= CHAT_PAGE;
            if (!query) chatList.cached = chatList.items.slice();
        } catch {
            // 加载失败：保留「加载更多」，滚动或点击可以再试
        } finally {
            chatList.loadingMore = false;
            renderChatList();
        }
    }

    function scheduleChatListRefresh(delay = 600) {
        if (!el.chatList) return;
        clearTimeout(chatList.timer);
        chatList.timer = setTimeout(loadChatList, delay);
    }

    function openChatFromList(item) {
        if (!item) return;
        if (typeof item === 'string') {
            const found = chatList.items?.find(row => row.id === item) || chatList.cached?.find(row => row.id === item);
            item = found || { id: item };
        }
        chatList.latestSeq++;
        if (!external.active && item.id === state.sessionId && state.messages.length) {
            setChatting(true);
            el.input.focus({ preventScroll: true });
            return;
        }
        if (!leaveReply()) return showToast(tx('chatBusy'));
        openSession(item);
    }

    async function openLatestChat({isCurrent=()=>true}={}) {
        const version=++chatList.latestSeq;
        const account=currentUser()+':'+(localStorage.getItem('tools_tenant_id')||'');
        await loadChatList();
        if(version!==chatList.latestSeq||account!==currentUser()+':'+(localStorage.getItem('tools_tenant_id')||'')||!isCurrent()||chatList.failed)return;
        const config=ownedListConfig();
        const item=window.HomeConversationList?.latest(chatList.items,config)||chatList.items.find(row=>!window.HomeConversationList?.get('mine',row.id).hidden&&!window.HomeConversationList?.get('mine',row.id).archived);
        if(item)openChatFromList(item);else if(!state.controller)newChat();
    }

    function dropSessionFromList(sessionId) {
        if (!sessionId) return;
        ++chatList.seq; // Do not let an older list response put the deleted/revoked row back.
        chatList.items = chatList.items.filter(row => row.id !== sessionId);
        chatList.cached = chatList.cached.filter(row => row.id !== sessionId);
        if (readLastChat()?.sessionId === sessionId) forgetLastChat();
        if (state.sessionId === sessionId) newChat();
        else if (state.resume?.sessionId === sessionId) { hideResumeCard(); state.resume = null; }
        renderChatList();
    }

    async function deleteChatFromList(item) {
        if (!item || chatList.deleting.has(item.id)) return;
        if (item.id === state.sessionId && (state.controller || state.restoring)) return showToast(tx('chatBusy'));
        const identity = () => ['tools_user','tools_tenant_id','tools_token'].map(key => localStorage.getItem(key) || sessionStorage.getItem(key) || '').join('|');
        const account = identity(), title = String(item.firstQuestion || item.lastQuestion || item.id).replace(/\s+/g, ' ').trim().slice(0, 100);
        const shareInfo = window.HomeSharedConversations?.info?.(item.id) || null;
        const isSharedMember = Boolean(shareInfo && !shareInfo.isOwner);
        const isSharedOwner = Boolean(shareInfo && shareInfo.isOwner);
        chatList.deleting.add(item.id);
        try {
            const message = isSharedMember
                ? tx('chatLeaveSharedConfirm', { title })
                : (isSharedOwner ? tx('chatDeleteSharedOwnerConfirm', { title }) : tx('chatDeleteConfirm', { title }));
            const confirmLabel = isSharedMember ? tx('chatLeaveShared') : tx('chatDelete');
            const ok = window.AppDialog?.confirm ? await window.AppDialog.confirm(message, { title: confirmLabel, confirmText: confirmLabel, tone: 'danger' }) : false;
            if (!ok || account !== identity()) return;
            const response = await fetch(`/api/ai/sessions/${encodeURIComponent(item.id)}`, { method: 'DELETE', headers: authHeaders() });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || tx('chatDeleteFailed'));
            if (account !== identity()) return;
            window.HomeSharedConversations?.onSessionDeleted?.(item.id);
            dropSessionFromList(item.id);
            showToast(isSharedMember ? tx('chatLeftShared') : (isSharedOwner ? tx('chatDeletedSharedOwner') : tx('chatDeleted')));
        } catch (error) {
            if (account === identity()) showToast(error.message || tx('chatDeleteFailed'));
        } finally { chatList.deleting.delete(item.id); }
    }

    function bindChatList() {
        if (!el.chatList) return;
        el.chatList.addEventListener('click', event => {
            if (event.target.closest('[data-chat-exit-archived]')) {
                event.preventDefault();
                if (window.HomeConversationList?.isArchived?.('mine')) window.HomeConversationList.toggleArchived('mine');
                return;
            }
            if (event.target.closest('[data-chat-retry]')) {
                chatList.loaded = false;
                renderChatList();
                return loadChatList();
            }
            const addBtn = event.target.closest('[data-project-add]');
            if (addBtn) {
                event.preventDefault();
                event.stopPropagation();
                const root = addBtn.dataset.projectAdd;
                window.HomeMode?.set?.('chat');
                newChat({ clearWorkspace: false, root });
                return;
            }
            const sectionBtn = event.target.closest('[data-chat-section]');
            if (sectionBtn) {
                event.preventDefault();
                toggleSection(sectionBtn.dataset.chatSection);
                return;
            }
            const toggleBtn = event.target.closest('[data-project-toggle]');
            if (toggleBtn) {
                event.preventDefault();
                event.stopPropagation();
                const projectEl = toggleBtn.closest('.home-chat-project');
                const root = projectEl?.dataset?.projectRoot;
                if (root) {
                    if (collapsedProjects.has(root)) collapsedProjects.delete(root);
                    else collapsedProjects.add(root);
                    renderChatList();
                }
                return;
            }
            const button = event.target.closest('[data-chat-index]');
            if (button) {
                const item = chatList.renderedItems?.[Number(button.dataset.chatIndex)];
                if (!item) return;
                if (['codex', 'claudecode', 'antigravity', 'workbuddy'].includes(item._sourceType)) {
                    window.HomeDesktopAgents?.open?.(item._raw);
                } else if (['weixin', 'welink', 'telegram', 'whatsapp'].includes(item._sourceType)) {
                    window.HomeWelinkThreads?.open?.(item._raw);
                } else {
                    openChatFromList(item._raw || item);
                }
            }
        });
        window.addEventListener('home:desktop-agents-updated', () => renderChatList());
        // 核对硬件设备、其他标签页、定时任务、后台并行对话的新增与状态变化：
        // 有对话在转圈时每 3 秒查一次，空闲时每 10 秒查一次；切回标签页/窗口聚焦时节流后立即同步。
        // 无论新对话还在生成还是已快速答完（如 1 秒内完成的语音设备提问），都直接合入左侧列表并保持分页内容。
        let busyPollAt = Date.now();
        let busyPollInflight = false;
        const IDLE_SYNC_MS = 10000;
        const FOCUS_SYNC_GAP_MS = 3000;
        function chatListRowsDiffer(prev, next) {
            if (prev.length !== next.length) return true;
            for (let i = 0; i < prev.length; i++) {
                const a = prev[i], b = next[i];
                if (!a || !b || a.id !== b.id) return true;
                if (Boolean(a.busy) !== Boolean(b.busy)) return true;
                if ((a.title || '') !== (b.title || '') || (a.firstQuestion || '') !== (b.firstQuestion || '') || (a.lastQuestion || '') !== (b.lastQuestion || '')) return true;
                if ((a.origin || '') !== (b.origin || '')) return true;
                if (a.lastUserAt !== b.lastUserAt || a.lastReplyAt !== b.lastReplyAt || a.updatedAt !== b.updatedAt) return true;
                if (sidebarChatDate(a) !== sidebarChatDate(b)) return true;
            }
            return false;
        }
        async function syncChatList({ force = false } = {}) {
            if (document.visibilityState !== 'visible' || busyPollInflight) return;
            if (chatList.identity && chatList.identity !== chatIdentity()) return resetChatListForIdentity();
            if (!chatList.loaded) {
                if (!chatList.loading) loadChatList();
                return;
            }
            if (chatList.query || chatList.deleting.size) return;
            const anyBusy = chatList.items.some(item => item.busy);
            if (!force && !anyBusy && window.HomeToolFrame?.isOpen?.()) return;
            if (!force && !anyBusy && Date.now() - busyPollAt < IDLE_SYNC_MS) return;
            busyPollAt = Date.now();
            busyPollInflight = true;
            const seq = chatList.seq;
            const isArchived = Boolean(chatList.archivedView);
            const limit = Math.min(100, Math.max(CHAT_PAGE, chatList.serverCount));
            try {
                const res = await fetch(`/api/ai/sessions?mine=1&pagePath=%2F&archived=${isArchived ? '1' : '0'}&limit=${limit}`, { cache: 'no-store', credentials: 'same-origin', headers: authHeaders() });
                if (!res.ok || seq !== chatList.seq || isArchived !== Boolean(chatList.archivedView)) return;
                const data = await res.json();
                if (seq !== chatList.seq || isArchived !== Boolean(chatList.archivedView) || chatList.deleting.size) return;
                const fetched = (Array.isArray(data.items) ? data.items : []).filter(item => !chatList.deleting.has(item.id));
                const latest = new Map(fetched.map(item => [item.id, item]));
                for (const item of chatList.items) {
                    const next = latest.get(item.id);
                    if (item.busy && next && !next.busy && item.id !== state.sessionId) {
                        showToast(tx('chatBgDone', { title: String(next.title || item.title || next.firstQuestion || item.firstQuestion || '').replace(/\s+/g, ' ').trim().slice(0, 40) || '…' }));
                    }
                }
                const seen = new Set(fetched.map(item => item.id));
                const merged = fetched.length === limit && chatList.serverCount > limit
                    ? [...fetched, ...chatList.items.slice(limit).filter(item => !seen.has(item.id) && !chatList.deleting.has(item.id))]
                    : fetched;
                if (chatListRowsDiffer(chatList.items, merged)) {
                    chatList.items = merged;
                    chatList.serverCount = merged.length;
                    chatList.hasMore = fetched.length >= limit && (chatList.serverCount <= limit || chatList.hasMore);
                    if (!isArchived && !chatList.query) chatList.cached = merged;
                    renderChatList();
                }
            } catch { /* 下次再试 */ }
            finally { busyPollInflight = false; }
        }
        setInterval(() => { syncChatList(); }, 3000);
        setInterval(async () => {
            const recentRuns = await pollDeviceLive();
            if (recentRuns.some(run => {
                const row = chatList.items.find(item => item.id === run.sessionId);
                return !row || (!run.done && !row.busy);
            })) {
                busyPollAt = 0; // 设备产生新对话（含已快速答完的）或新运行中轮次：立刻同步左侧列表
                syncChatList({ force: true });
            }
        }, 2000);
        const syncOnReturn = () => {
            if (document.visibilityState !== 'visible') return;
            if (window.HomeToolFrame?.isOpen?.()) return;
            if (Date.now() - busyPollAt < FOCUS_SYNC_GAP_MS) return;
            syncChatList({ force: true });
        };
        document.addEventListener('visibilitychange', syncOnReturn);
        window.addEventListener('focus', syncOnReturn);
        window.addEventListener('home:channel-threads-updated', () => renderChatList());
        // ↑↓ 在列表中移动焦点
        el.chatList.addEventListener('keydown', event => {
            if ((event.key === 'Enter' || event.key === ' ') && document.activeElement?.hasAttribute('data-project-toggle')) {
                event.preventDefault();
                const projectEl = document.activeElement.closest('.home-chat-project');
                const root = projectEl?.dataset?.projectRoot;
                if (root) {
                    if (collapsedProjects.has(root)) collapsedProjects.delete(root);
                    else collapsedProjects.add(root);
                    renderChatList();
                }
                return;
            }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            const buttons = [...el.chatList.querySelectorAll('[data-chat-index], [data-project-toggle]')].filter(button=>!button.closest('.conversation-list-row[hidden]'));
            const index = buttons.indexOf(document.activeElement);
            if (index < 0) return;
            event.preventDefault();
            buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
        });
        el.chatSearch?.addEventListener('input', () => {
            clearTimeout(chatList.searchTimer);
            chatList.searchTimer = setTimeout(loadChatList, 220);
        });
        el.chatSearch?.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                el.chatSearch.value = '';
                loadChatList();
                el.chatSearch.blur();
            } else if (event.key === 'ArrowDown') {
                const first = el.chatList.querySelector('[data-chat-index], [data-project-toggle]');
                if (first) {
                    event.preventDefault();
                    first.focus();
                }
            }
        });
        window.addEventListener('tools:authchange', () => {
            refreshReadAloudCapability(true);
            if (chatIdentity() !== chatList.identity || chatList.failed || !chatList.loaded) {
                resetChatListForIdentity({ forceReload: chatList.failed });
            }
        });
        window.addEventListener('storage', event => {
            if (!event.key || ['tools_user', 'tools_tenant_id', 'tools_token'].includes(event.key)) {
                refreshReadAloudCapability(true);
                resetChatListForIdentity();
            }
        });
        renderChatList();
        loadChatList();
    }

    // 多对话并行：切走时只断开观看（回复在服务器后台继续，侧栏转圈），返回 false 表示当前操作不能切走（如正在压缩上下文）
    function leaveReply() {
        const controller = state.controller;
        if (!controller) return true;
        if (!controller.background) return false;
        const item = chatList.items.find(row => row.id === state.sessionId);
        if (item) {
            item.busy = true;
            if (controller.questionAt && controller.questionAt > (parseChatTime(item.lastUserAt).getTime() || 0)) {
                item.lastUserAt = new Date(controller.questionAt).toISOString();
            }
        }
        controller.detached = true;
        controller.abort();
        if (state.controller === controller) state.controller = null;
        updateSendButton();
        scheduleChatListRefresh(300);
        return true;
    }

    // 点停止：通知服务器中止后台回复（已生成的部分照常保存），再断开本页
    function stopReply() {
        const controller = state.controller;
        if (!controller) return;
        if (controller.background) {
            const sessionId = state.sessionId;
            const stop = () => fetch(controller.runId ? `/api/ai/runs/${encodeURIComponent(controller.runId)}/stop` : `/api/ai/sessions/${encodeURIComponent(sessionId)}/stop`, { method: 'POST', headers: authHeaders(), keepalive: true })
                .then(res => res.ok ? res.json() : null).catch(() => null);
            // 请求刚发出、服务器还没登记就点了停止：稍后再停一次
            if (controller.runId || sessionId) stop().then(result => { if (result && !result.stopped) setTimeout(stop, 600); });
        }
        controller.abort();
    }

    function newChat({ clearWorkspace = true, root = null } = {}) {
        chatList.latestSeq++;
        resetSharedLive();
        stopReadAloud();
        closeSpeakVoiceMenu();
        state.attachments = [];
        renderAttachments();
        window.HomeDesktopModels?.resetDraft?.();
        window.DragonHtmlSwarm?.deactivate?.();
        window.HomeAgentDiscussion?.activateSession?.(null);
        exitExternal();
        window.HomeWelinkThreads?.setSource?.('mine', {remember:false});
        resumeEpoch += 1;
        finishHistoryLoading(false);
        state.restoring = false;
        el.input.disabled = false;
        if (!leaveReply()) state.controller?.abort();
        if (root) {
            // 先重置会话再选目录：resetSession 会让进行中的选择失效，顺序反过来目录就选不上
            workspace()?.resetSession?.({ clearWorkspace: false });
            window.DragonClawWorkspace?.selectDirectory?.(root, { openPanel: false }).catch(error => { if (error?.name !== 'AbortError') showToast(error.message); });
        } else {
            workspace()?.resetSession?.({ clearWorkspace });
        }
        state.messages = [];
        state.sessionId = null;
        state.focusedTool = null;
        resetHistoryPaging();
        window.DragonClawSkills?.reset?.(); // 保持的 Skill 只属于当前对话
        el.thread.innerHTML = '';
        updateSendButton();
        setChatting(false);
        markActiveChat();
        refreshResumeCard(); // 刚离开的对话可以再接回去
        window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        el.input.focus();
    }

    // ── 频道对话：WeLink / 微信的消息时间线与会话内运营操作 ──
    // 进入时离开当前对话、禁用输入框；新对话 / 打开个人历史时自动退出并回调 onExit。
    // composer：外部会话借用本输入框（桌面 Agent），{ placeholder, canSend, draft, onInput(value), send(text) → false 表示保留输入 }。
    // owner：同一来源内切换会话时 onExit 收到 switching: true，换到另一来源时按完全退出清理。
    const external = { active: false, onExit: null, owner: '', composer: null, sending: false, draft: '', entry: 0, exportSession: null };

    function enterExternal({ onExit, owner = 'channel', composer = null, exportSession = null } = {}) {
        if (!leaveReply()) {
            showToast(tx('chatBusy'));
            return null;
        }
        stopReadAloud();
        closeSpeakVoiceMenu();
        window.DragonHtmlSwarm?.deactivate?.();
        window.HomeAgentDiscussion?.activateSession?.(null);
        el.form.querySelector('[data-external-send-status]')?.remove();
        const previous = external.active ? external.onExit : null;
        const sameOwner = external.active && external.owner === owner;
        if (!external.active) external.draft = el.input.value; // 我的对话里没发出的草稿，返回时还原
        el.input.value = ''; // 外部会话之间不带草稿和附件，避免发错对象
        state.attachments = [];
        renderAttachments();
        autoResize();
        external.onExit = null;
        previous?.({ switching: sameOwner });
        resumeEpoch += 1;
        finishHistoryLoading(false);
        state.restoring = false;
        workspace()?.resetSession?.();
        state.messages = [];
        state.sessionId = null;
        state.focusedTool = null;
        resetHistoryPaging();
        window.DragonClawSkills?.reset?.();
        el.thread.innerHTML = '';
        external.active = true;
        external.onExit = onExit || null;
        external.owner = owner;
        external.exportSession = exportSession;
        renderExportMenu();
        external.entry += 1;
        external.composer = null;
        external.sending = false;
        document.body.classList.add('dc-external-view');
        el.input.disabled = true;
        el.input.value = composer?.draft || '';
        setExternalComposer(composer);
        autoResize();
        hideResumeCard();
        hideSlashHints();
        setChatting(true);
        markActiveChat();
        return {
            thread: el.thread,
            beginLoading: beginHistoryLoading,
            finishLoading: finishHistoryLoading,
            batchMessages,
            appendToBatch: node => (messageBatch || el.thread).appendChild(node),
            renderMarkdown,
            avatar: AVATAR,
            addMessage: (role, text, options) => addMessage(role, text, options),
            splitAttachments,
            createThinkingActivity: message => showThinking(message),
            createStreamRenderer: (message, activity) => createRenderer(message, activity),
            addCopy: (message, text, options) => addMessageTools(message, text, options),
            addUserCopy: (message, text, options) => addUserTools(message, text, text, { allowRetry: false, ...(options || {}) }),
            scrollToBottom: () => scrollThread(true),
            isNearBottom: () => el.thread.scrollHeight - el.thread.scrollTop - el.thread.clientHeight < 90,
            setComposer: patch => { if (external.composer) setExternalComposer({ ...external.composer, ...patch }); },
            toast: showToast,
            formatTime: formatChatTime
        };
    }

    function setExternalComposer(composer) {
        external.composer = composer;
        document.body.classList.toggle('dc-external-compose', Boolean(composer));
        if (!window.HomeDesktopModels?.render?.() && el.model) el.model.hidden = Boolean(composer) || (!currentModel() && localStorage.getItem('tools_role') !== 'admin');
        el.input.disabled = !composer?.canSend || external.sending;
        applyPlaceholder();
        updateSendButton();
    }

    async function sendExternal(content, { withAttachments = false, draftAction = '' } = {}) {
        const composer = external.composer, entry = external.entry;
        if (!composer?.canSend || external.sending) return;
        const typed = content;
        const attached = withAttachments ? state.attachments.filter(item => item.status === 'ready') : [];
        if (withAttachments && state.attachments.some(item => item.status === 'uploading')) { showToast(tx('attachPending')); return; }
        if (attached.length) content = `${content.trim() || (lang() === 'en-US' ? 'Please look at the attached files.' : '请看一下附件。')}\n\n${ATTACH_MARK}\n${attached.map(item => item.path).join('\n')}`;
        window.HomeAgentDiscussion?.lock?.();
        external.sending = true;
        el.input.disabled = true;
        updateSendButton();
        if(!content.trim()){external.sending=false;setExternalComposer(external.composer);return;}
        let status=el.form.querySelector('[data-external-send-status]');if(!status){status=document.createElement('div');status.dataset.externalSendStatus='';status.className='dc-external-send-status';status.setAttribute('role','status');el.form.append(status);}
        status.classList.remove('is-error','is-draft');status.textContent=lang()==='en-US'?'Sending to the desktop session…':'正在发送到桌面会话…';
        let keep = true;
        try { keep = (await composer.send(content, { typed, draftAction })) === false;if(external.entry===entry)status.textContent=keep?(lang()==='en-US'?'Not sent. Your draft is preserved.':'尚未发送，已保留输入内容。'):(lang()==='en-US'?'Submitted. Waiting for the desktop agent.':'已提交，等待桌面 Agent 回复。'); } catch(error) { keep = true;if(external.entry===entry){status.textContent=error?.message||String(error);status.classList.add('is-error');if(error?.draft)offerDraftChoices(status,error,withAttachments);} }
        if (!external.active || external.entry !== entry) return; // 已切到别的会话：不动新会话的输入框
        external.sending = false;
        if (!keep) {
            el.input.value = '';
            state.attachments = state.attachments.filter(item => !attached.includes(item));
            renderAttachments();
            autoResize();
        }
        setExternalComposer(external.composer);
        if (!el.input.disabled) el.input.focus({ preventScroll: true });
    }

    // 桌面输入框里有没发出的话：告诉用户在哪个对话、写了什么，由用户决定先发它、放一边还是清空
    function offerDraftChoices(status, error, withAttachments) {
        const en = lang() === 'en-US', draft = error.draft;
        const appName = draft.provider === 'claudecode' ? 'Claude' : draft.provider === 'codex' ? 'Codex' : 'Antigravity';
        const here = Boolean(draft.sessionId) && (
            external.exportSession?.id === `antigravity-${draft.sessionId}` ||
            external.exportSession?.id === `claudecode-${draft.sessionId}` ||
            external.exportSession?.id === draft.sessionId ||
            String(external.exportSession?.id || '').endsWith(`-${draft.sessionId}`)
        );
        const line = (className, text) => { const node = document.createElement('div'); node.className = className; node.textContent = text; return node; };
        const place = here ? (en ? 'this conversation' : '当前这个对话') : draft.title ? (en ? `“${draft.title}”` : `「${draft.title}」对话`) : draft.sessionId ? (en ? 'another conversation' : '另一个对话') : (en ? 'the new conversation page' : '新对话页面');
        status.classList.remove('is-error');
        status.classList.add('is-draft');
        status.replaceChildren(line('dc-external-draft-place', en ? `Not sent yet. ${appName} still holds unsent text in ${place}:` : `你这条还没发送。${appName} 的${place}里有一段没发出的内容：`), line('dc-external-draft', draft.text));
        const actions = line('dc-external-draft-actions', '');
        const add = (action, label, ask) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.draftAction = action;
            button.textContent = label;
            button.onclick = async () => {
                if (ask && !await window.AppDialog?.confirm?.(ask, { title: label, tone: 'danger' })) return;
                sendExternal(el.input.value.trim(), { withAttachments, draftAction: action });
            };
            actions.append(button);
        };
        if (!draft.readonly) add('send', here ? (en ? 'Send it first, queue mine' : '先发送它，我这条排队') : (en ? 'Send it first, then mine' : '先发送它，再发我这条'));
        if (draft.movable) {
            add('aside', en ? 'Send mine, keep it there' : '先发我这条，它放回去');
            add('clear', en ? 'Clear it, send mine' : '清空它，发我这条', en ? `This text will be deleted from the desktop input and cannot be restored:\n\n${draft.text}` : `这段内容会从桌面输入框删除，不能恢复：\n\n${draft.text}`);
        }
        if (actions.childElementCount) status.append(actions);
        else status.append(line('', en ? 'Please handle it on the desktop first.' : '请先在桌面上处理它。'));
    }

    function exitExternal() {
        if (!external.active) return;
        external.active = false;
        state.attachments = [];
        renderAttachments();
        el.form.querySelector('[data-external-send-status]')?.remove();
        const callback = external.onExit;
        external.onExit = null;
        external.owner = '';
        external.exportSession = null;
        renderExportMenu();
        external.entry += 1;
        external.composer = null;
        external.sending = false;
        document.body.classList.remove('dc-external-view', 'dc-external-compose');
        el.input.disabled = false;
        el.input.value = external.draft;
        external.draft = '';
        renderModelPicker();
        autoResize();
        applyPlaceholder();
        callback?.({ switching: false });
    }

    // 「全部工具 → 技能」卡片：切到对话、新建对话并在输入框填入 @技能（js/home/skills-tools.js）
    function startWithSkill(id) {
        const skillId = String(id || '').toLowerCase();
        if (!/^[a-z][a-z0-9-]{0,40}$/.test(skillId)) return;
        window.HomeMode?.set?.('chat');
        if (!leaveReply()) return showToast(tx('chatBusy'));
        if (state.messages.length || state.sessionId) newChat();
        el.input.value = `@${skillId} `;
        autoResize();
        el.input.dispatchEvent(new Event('input', { bubbles: true }));
        el.input.focus({ preventScroll: true });
        el.input.setSelectionRange(el.input.value.length, el.input.value.length);
    }

    function autoResize() {
        if (!document.body.classList.contains('dc-chatting')) {
            // The welcome composer has a fixed editing area; long drafts scroll inside it.
            el.input.style.removeProperty('height');
            if (!el.input.value) el.input.scrollTop = 0;
            updateSendButton();
            return;
        }
        el.input.style.height = 'auto';
        el.input.style.height = `${Math.min(el.input.scrollHeight, 220)}px`;
        updateSendButton();
    }

    // 新手引导演示：在真实输入框里逐字输入，再用真实的消息组件流式显示预写回答。
    // 不写入 state.messages、不建会话、不请求接口；restore() 把原来的对话、草稿和视图原样放回。
    function startTourDemo() {
        const saved = { chatting: document.body.classList.contains('dc-chatting'), draft: el.input.value, readOnly: el.input.readOnly, scroll: el.thread.scrollTop, nodes: document.createDocumentFragment() };
        saved.nodes.append(...el.thread.childNodes);
        let epoch = 0;
        const wait = ms => new Promise(resolve => setTimeout(resolve, prefersReducedMotion() ? 0 : ms));
        const setInput = value => {
            el.input.value = value;
            autoResize();
            el.input.scrollTop = el.input.scrollHeight;
        };
        const ask = question => {
            setInput('');
            el.thread.innerHTML = '';
            setChatting(true);
            addMessage('user', question);
            const reply = addMessage('ai');
            return { reply, activity: showThinking(reply) };
        };
        setChatting(false);
        el.input.readOnly = true;
        setInput('');
        return {
            async type(text) {
                const id = ++epoch;
                const chars = Array.from(text);
                const duration = prefersReducedMotion() ? 0 : 2400;
                const started = performance.now();
                while (id === epoch) {
                    const count = duration ? Math.min(chars.length, Math.ceil(chars.length * (performance.now() - started) / duration)) : chars.length;
                    setInput(chars.slice(0, count).join(''));
                    if (count >= chars.length) return true;
                    await new Promise(resolve => requestAnimationFrame(resolve));
                }
                return false;
            },
            fill(text) {
                ++epoch;
                setInput(text);
                el.input.scrollTop = 0;
            },
            async reply(question, answer) {
                const id = ++epoch;
                const { reply, activity } = ask(question);
                await wait(1100);
                if (id !== epoch) return false;
                const renderer = createRenderer(reply, activity);
                for (let index = 0; index < answer.length && id === epoch; index += 36) {
                    renderer.append(answer.slice(index, index + 36));
                    await wait(70);
                }
                if (id !== epoch) return false;
                await renderer.idle();
                renderer.finish(answer);
                return true;
            },
            show(question, answer) {
                ++epoch;
                const { reply, activity } = ask(question);
                createRenderer(reply, activity).finish(answer);
                scrollThread(true);
            },
            restore() {
                if (saved.restored) return;
                saved.restored = true;
                ++epoch;
                el.thread.innerHTML = '';
                el.thread.append(saved.nodes);
                el.input.readOnly = saved.readOnly;
                setInput(saved.draft);
                el.input.scrollTop = 0;
                setChatting(saved.chatting);
                el.thread.scrollTop = saved.scroll;
            }
        };
    }

    function showTourLanding() {
        if (!document.body.classList.contains('dc-chatting')) return null;
        const scrollTop = el.thread.scrollTop;
        setChatting(false);
        return () => {
            setChatting(true);
            el.thread.scrollTop = scrollTop;
        };
    }

    function openKnowledgeGraphFrom(trigger) {
        const api = window.ToolsAIAssistant;
        if (!api?.openKnowledgeGraph) return;
        if (trigger.dataset.graphOptions) {
            try {
                api.openKnowledgeGraph(JSON.parse(trigger.dataset.graphOptions));
                return;
            } catch {
                // 退回知识来源视图
            }
        }
        let sources = [];
        try { sources = JSON.parse(trigger.dataset.knowledgeSources || '[]'); } catch { sources = []; }
        api.openKnowledgeGraph({ mode: 'knowledge', sources });
    }

    function bindEvents() {
        el.form.addEventListener('submit', event => {
            event.preventDefault();
            if(external.active){sendExternal(el.input.value.trim(),{withAttachments:true});return;}
            if (state.controller && !isSideCommand(el.input.value)) stopReply();
            else send(el.input.value, undefined, { fromComposer: true });
        });
        // 附件：按钮选择、拖到输入框、粘贴文件
        el.attach?.addEventListener('click', () => {
            if (window.HomeComposer) window.HomeComposer.toggle();
            else el.attachInput.click();
        });
        el.attachInput?.addEventListener('change', () => { addAttachments(el.attachInput.files); el.attachInput.value = ''; });
        el.trajectoryAttachInput?.addEventListener('change', () => { addAttachments(el.trajectoryAttachInput.files, { mode: 'trajectory' }); el.trajectoryAttachInput.value = ''; });
        el.attachments?.addEventListener('click', event => {
            const id = event.target.closest('[data-attachment-remove]')?.dataset.attachmentRemove;
            if (!id) return;
            state.attachments = state.attachments.filter(item => item.id !== id);
            renderAttachments();
        });
        el.form.addEventListener('dragover', event => {
            if (!canAttach() || !event.dataTransfer?.types?.includes('Files')) return;
            event.preventDefault();
            el.form.classList.add('is-dropping');
        });
        el.form.addEventListener('dragleave', event => { if (!el.form.contains(event.relatedTarget)) el.form.classList.remove('is-dropping'); });
        el.form.addEventListener('drop', event => {
            el.form.classList.remove('is-dropping');
            if (!canAttach() || !event.dataTransfer?.files?.length) return;
            event.preventDefault();
            const useTrajectory = Boolean(event.shiftKey && window.DragonTrajectoryUpload?.isEnabled?.());
            addAttachments(event.dataTransfer.files, useTrajectory ? { mode: 'trajectory' } : {});
        });
        // 光标不在输入框里也能粘贴文件；正在别的输入框、弹窗里粘贴时不管
        document.addEventListener('paste', event => {
            if (event.defaultPrevented || !canAttach() || !el.form.offsetParent) return;
            if (event.target !== el.input && (event.target.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),dialog,[role="dialog"]') || document.querySelector('dialog[open]'))) return;
            const files = pastedFiles(event.clipboardData);
            if (!files.length) return;
            event.preventDefault();
            addAttachments(files);
        });
        el.input.addEventListener('input', () => {
            if (external.active) external.composer?.onInput?.(el.input.value); // 外部会话各自保存草稿
            autoResize();
            renderSlashHints();
            renderPushBar();
        });
        el.input.addEventListener('keydown', event => {
            if(external.active&&event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();sendExternal(el.input.value.trim(),{withAttachments:true});return;}
            if (recall.open && el.slash.hidden) { recall.open = false; recall.items = []; }
            if (recall.open && !event.isComposing) {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    setRecallActive(recall.active + (event.key === 'ArrowDown' ? 1 : -1));
                    return;
                }
                if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') { event.preventDefault(); fillRecall(recall.active); return; }
                if (event.key === 'Escape') { event.preventDefault(); closeRecall(); return; }
                closeRecall();
            } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.isComposing && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey
                && !external.active && !slashMenuOpen() && !el.input.value.trim()) {
                event.preventDefault();
                openRecall(event.key === 'ArrowUp' ? 'up' : 'down');
                return;
            }
            if (slashMenuOpen() && !event.isComposing) {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    setSlashActive(slashMenu.active + (event.key === 'ArrowDown' ? 1 : -1));
                    return;
                }
                const item = slashMenu.items[slashMenu.active];
                if (event.key === 'Tab') {
                    event.preventDefault();
                    el.input.value = `${item.name} `;
                    renderSlashHints();
                    return;
                }
                if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    runSlashCommand(item.name);
                    return;
                }
            }
            if (event.key === 'Escape' && !el.slash.hidden) {
                hideSlashHints();
                return;
            }
            if (event.key === 'Escape' && btw.el) {
                closeBtw();
                return;
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                if (!el.input.readOnly && (!state.controller || isSideCommand(el.input.value))) {
                    send(el.input.value, undefined, { fromComposer: true });
                }
            }
        });

        el.root.addEventListener('click', async event => {
            const target = event.target;
            const messageToggle = target.closest('[data-dc-message-toggle]');
            if (messageToggle) {
                const message = messageToggle.closest('.dc-msg--user');
                const expanded = messageToggle.getAttribute('aria-expanded') !== 'true';
                messageToggle.setAttribute('aria-expanded', String(expanded));
                message.classList.toggle('is-collapsed', !expanded);
                updateMessageToggle(messageToggle);
                if (!expanded) {
                    const offset = message.getBoundingClientRect().top - el.thread.getBoundingClientRect().top;
                    if (offset < 0) el.thread.scrollTop += offset;
                }
                return;
            }
            if (target.closest('[data-dc-resume-dismiss]')) return dismissResumeCard();
            if (target.closest('[data-dc-resume]')) return resumeChat();
            const slash = target.closest('[data-dc-slash]');
            if (slash) return runSlashCommand(slash.dataset.dcSlash);
            const recalled = target.closest('[data-dc-recall]');
            if (recalled) return fillRecall(Number(recalled.dataset.dcRecall));
            if (target.closest('[data-dc-schedules]')) return openSchedulePanel();
            if (target.closest('[data-dc-push-pick]')) return openPushPicker();
            const pushRemove = target.closest('[data-dc-push-remove]');
            if (pushRemove) {
                schedulePush.selected = schedulePush.selected.filter(item => targetKey(item) !== pushRemove.dataset.dcPushRemove);
                renderPushBar();
                return el.input.focus();
            }
            if (target.closest('[data-dc-plan-go]')) {
                if (!state.controller && !state.restoring) send(tx('planGo'), tx('planGoShown'));
                return;
            }
            if (target.closest('[data-dc-plan-revise]')) {
                el.input.value = tx('planRevisePrefix');
                autoResize();
                el.input.focus();
                el.input.setSelectionRange(el.input.value.length, el.input.value.length);
                return;
            }
            const ask = target.closest('[data-dc-ask]');
            if (ask) {
                if (ask.dataset.dcTool) state.focusedTool = tools().find(tool => tool.id === ask.dataset.dcTool) || state.focusedTool;
                return send(ask.dataset.dcAsk, ask.dataset.dcDisplay || ask.dataset.dcAsk);
            }
            const feedbackButton = target.closest('[data-dc-feedback]');
            if (feedbackButton) return reportProblem(feedbackButton);
            const fbReasonBtn = target.closest('[data-dc-fb-reason]');
            if (fbReasonBtn) return selectFeedbackReason(fbReasonBtn);
            const fbReportBtn = target.closest('[data-dc-fb-report]');
            if (fbReportBtn) {
                const msg = fbReportBtn.closest('.dc-msg');
                const code = msg?.dataset?.feedbackReason || '';
                return reportProblem(fbReportBtn, { reasonCode: code, reasonLabel: code ? feedbackReasonLabel(code) : '' });
            }
            const fbCloseBtn = target.closest('[data-dc-fb-close]');
            if (fbCloseBtn) return removeFeedbackGuide(fbCloseBtn.closest('.dc-msg'));
            const forkButton = target.closest('[data-dc-fork]');
            if (forkButton) return forkFromMessage(forkButton);
            const voteButton = target.closest('[data-dc-vote]');
            if (voteButton) return toggleMessageVote(voteButton);
            const speakButton = target.closest('[data-dc-speak]');
            if (speakButton) return toggleSpeakMessage(speakButton);
            const copy = target.closest('[data-dc-copy]');
            if (copy) {
                if (!(await copyText(copy.dataset.dcCopy || ''))) return;
                copy.innerHTML = ICONS.check;
                copy.classList.add('is-done');
                copy.title = tx('copied');
                copy.setAttribute('aria-label', tx('copied'));
                clearTimeout(copy._dcTimer);
                copy._dcTimer = setTimeout(() => {
                    copy.innerHTML = ICONS.copy;
                    copy.classList.remove('is-done');
                    copy.title = tx('copy');
                    copy.setAttribute('aria-label', tx('copy'));
                }, 1400);
                return;
            }
            const retry = target.closest('[data-dc-retry]');
            if (retry) {
                const payload = retryPayloads.get(retry.closest('.dc-msg'));
                if (payload && !state.controller && !state.restoring) send(payload.content, payload.displayText);
                return;
            }
            if (target.closest('[data-dc-history-more]')) return loadOlderHistory();
            if (target.closest('[data-dc-pick-dir]')) return workspace()?.openPicker?.();
            const graph = target.closest('.dc-thread [data-open-knowledge-graph]');
            if (graph) {
                event.stopPropagation();
                openKnowledgeGraphFrom(graph);
            }
        });

        el.root.addEventListener('contextmenu', event => {
            const speakButton = event.target.closest?.('[data-dc-speak]');
            if (!speakButton || !readAloud.enabled || !readAloud.voices.length) return;
            event.preventDefault();
            openSpeakVoiceMenu(speakButton);
        });
        document.addEventListener('pointerdown', event => {
            if (!readAloud.menu) return;
            if (readAloud.menu.contains(event.target) || readAloud.menuButton?.contains?.(event.target)) return;
            closeSpeakVoiceMenu();
        });
        window.addEventListener('keydown', event => {
            if (event.key === 'Escape' && readAloud.menu) closeSpeakVoiceMenu();
        });

        el.newChat.addEventListener('click', newChat);
        bindExportMenu();
        bindActionsMore();
        // 对话与工具是两种互斥模式（js/home/home-mode.js）：离开对话不清空当前对话，切回来原样继续
        el.back.addEventListener('click', () => window.HomeMode?.set?.('tools', { focus: true }));
        el.history?.addEventListener('click', () => openSessionPicker());
        document.getElementById('homeHistoryBtn')?.addEventListener('click', () => openSessionPicker());
        window.addEventListener('home:mode', event => {
            if (event.detail?.mode !== 'chat') return;
            if (state.messages.length) setChatting(true);
            scheduleChatListRefresh(0);
        });
        window.addEventListener('tools:languagechange', () => {
            applyTexts();
            closeSpeakVoiceMenu();
            el.thread?.querySelectorAll('[data-dc-speak]').forEach(btn => {
                if (btn === readAloud.activeButton) {
                    setSpeakButtonState(btn, btn.classList.contains('is-loading') ? 'loading' : 'speaking');
                } else {
                    setSpeakButtonState(btn, 'idle');
                }
            });
            const loading = el.thread.querySelector('.dc-history-loading');
            if (loading) loading.setAttribute('aria-label', tx('sessionLoading'));
            if (!state.messages.length && !state.restoring && !external.active) refreshResumeCard();
            renderModelPicker();
            renderExportMenu();
            renderActionsMenu();
            renderChatList();
            refreshRelativeTimes();
        });
        setInterval(() => { if (document.visibilityState === 'visible') refreshRelativeTimes(); }, 60000);
    }

    function init() {
        el.root = document.getElementById('dragonClaw');
        if (!el.root) return;
        el.chatHead = el.root.querySelector('.dc-chat-head');
        el.chatActions = el.root.querySelector('.dc-chat-actions');
        const HEADER_ULTRA_MAX = 460, HEADER_TITLE_MIN = 140, HEADER_ULTRA_HYSTERESIS = 24;
        const headerFit = { othersNeed: 0 };
        function checkHeaderSqueeze() {
            if (!el.chatHead) return;
            const isSidebarOpen = document.body.matches('.dc-workspace-open, .dc-browser-open, .dc-terminal-open, .ai-preview-open');
            const width = el.chatHead.clientWidth;
            const actions = el.chatActions;
            const actionsOverflow = Boolean(actions && actions.scrollWidth > actions.clientWidth + 2);
            const squeezed = width > 0 && (width <= 840 || (isSidebarOpen && width <= 980) || actionsOverflow);
            el.chatHead.classList.toggle('is-squeezed', squeezed);
            actions?.classList.toggle('is-squeezed', squeezed);

            // 极窄 / 放不下时收成「···」下拉菜单：按「标题保底宽度 + 顶栏其余部分（仅图标按钮等）实际占用的宽度」判断。
            // 标题是 flex:1 会撑满剩余空间，不能拿标题当前宽度判断（否则收起后永远恢复不了）。
            // 其余部分只在未收起时测量（收起后按钮都被隐藏）；恢复时多留一点余量，避免在临界宽度来回跳。
            const isCurrentlyUltra = el.chatHead.classList.contains('is-ultra-squeezed');
            const title = el.chatHead.querySelector('.dc-chat-title');
            if (!isCurrentlyUltra && title && width > 0) {
                headerFit.othersNeed = Math.max(0, el.chatHead.scrollWidth - title.getBoundingClientRect().width);
            }
            const need = HEADER_TITLE_MIN + (headerFit.othersNeed || 320);
            const ultraSqueezed = width > 0 && (width <= HEADER_ULTRA_MAX
                || (isCurrentlyUltra ? width < need + HEADER_ULTRA_HYSTERESIS : width < need));
            el.chatHead.classList.toggle('is-ultra-squeezed', ultraSqueezed);
            actions?.classList.toggle('is-ultra-squeezed', ultraSqueezed);
            const moreWrap = document.getElementById('dcActionsMore');
            if (moreWrap) moreWrap.hidden = !ultraSqueezed;
            if (!ultraSqueezed && actionsMore.menu && !actionsMore.menu.hidden) toggleActionsMenu(false);
            // 菜单打开时不重建（尺寸变化很频繁，重建会丢掉键盘焦点）
            if (ultraSqueezed && actionsMore.menu?.hidden !== false) renderActionsMenu();
        }
        if (typeof ResizeObserver === 'function' && el.chatHead) {
            new ResizeObserver(checkHeaderSqueeze).observe(el.chatHead);
        }
        window.addEventListener('resize', checkHeaderSqueeze);
        new MutationObserver(checkHeaderSqueeze).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        checkHeaderSqueeze();
        el.thread = document.getElementById('dcThread');
        el.form = document.getElementById('dcComposer');
        el.input = document.getElementById('dcInput');
        el.send = document.getElementById('dcSend');
        el.attachments = document.getElementById('dcAttachments');
        el.attach = document.getElementById('dcAttach');
        el.attachInput = document.getElementById('dcAttachInput');
        el.trajectoryAttachInput = document.getElementById('dcTrajectoryAttachInput');
        el.prompts = document.getElementById('dcPrompts');
        el.greeting = document.getElementById('dcGreeting');
        el.newChat = document.getElementById('dcNewChat');
        el.back = document.getElementById('dcBackToTools');
        el.history = document.getElementById('dcHistoryBtn');
        el.chatList = document.getElementById('homeChatList');
        el.chatSearch = document.getElementById('homeChatSearch');
        el.model = document.getElementById('dcModel');
        el.modelBtn = document.getElementById('dcModelBtn');
        el.modelName = document.getElementById('dcModelName');
        el.modelMenu = document.getElementById('dcModelMenu');
        el.toast = document.getElementById('dcToast');
        el.pushBar = document.createElement('div');
        el.pushBar.className = 'dc-push-bar';
        el.pushBar.hidden = true;
        el.pushBar.addEventListener('mousedown', event => event.preventDefault()); // 点选时输入框不失焦
        el.input.insertAdjacentElement('beforebegin', el.pushBar);
        el.slash = document.createElement('div');
        el.slash.className = 'dc-slash';
        el.slash.hidden = true;
        el.slash.setAttribute('role', 'listbox');
        el.slash.id = 'dcSlashMenu';
        el.input.setAttribute('aria-controls', 'dcSlashMenu');
        el.input.setAttribute('aria-autocomplete', 'list');
        // 鼠标移过时同步高亮，键盘与鼠标不会出现两个高亮项
        el.slash.addEventListener('pointermove', event => {
            const option = event.target.closest('[data-dc-slash-index]');
            if (option && Number(option.dataset.dcSlashIndex) !== slashMenu.active) setSlashActive(Number(option.dataset.dcSlashIndex));
            const recallOption = event.target.closest('[data-dc-recall]');
            if (recallOption && Number(recallOption.dataset.dcRecall) !== recall.active) setRecallActive(Number(recallOption.dataset.dcRecall));
        });
        el.slash.addEventListener('mousedown', event => event.preventDefault()); // 点选时输入框不失焦
        el.form.appendChild(el.slash);
        el.resume = document.createElement('div');
        el.resume.className = 'dc-resume';
        el.resume.id = 'dcResume';
        el.resume.hidden = true;
        el.form.insertAdjacentElement('afterend', el.resume);
        anchorThreadToComposer();
        bindEvents();
        bindChatList();
        window.addEventListener('home:conversation-list-changed', () => {
            const nextArchived = Boolean(window.HomeConversationList?.isArchived?.('mine'));
            if (nextArchived !== Boolean(chatList.archivedView)) {
                chatList.serverCount = 0;
                chatList.hasMore = false;
                renderChatList();
                loadChatList();
                return;
            }
            renderChatList();
        });
        window.addEventListener('home:session-revoked', event => dropSessionFromList(event.detail?.sessionId));
        window.addEventListener('home:conversation-hidden', event => {
            if (isHiddenConversationActive(event.detail || {})) newChat();
            renderChatList();
        });
        window.addEventListener('home:agent-discussion-changed',event=>{
            for(const item of [...chatList.items,...chatList.cached])if(item.id===event.detail?.sessionId)item.discussionMode='group';
            renderChatList();scheduleChatListRefresh();
        });
        window.addEventListener('home:resume-agent-discussion',event=>{if(!state.controller&&!state.restoring&&event.detail?.sessionId===state.sessionId)sendDesktopDiscussion('',event.detail);});
        watchSchedules();
        function composePrompt(text, { send = false, append = true } = {}) {
            const snippet = String(text || '').trim();
            if (!snippet) return false;
            window.HomeMode?.set?.('chat');
            if (el.input.disabled) return false;
            const prev = el.input.value;
            el.input.value = append && prev.trim() ? `${prev.trimEnd()}\n\n${snippet}` : snippet;
            el.input.dispatchEvent(new Event('input', { bubbles: true }));
            autoResize();
            updateSendButton();
            el.input.focus({ preventScroll: true });
            if (send && !el.send.disabled) {
                if (typeof el.form.requestSubmit === 'function') el.form.requestSubmit();
                else el.send.click();
            }
            return true;
        }
        async function attachPickedElement(payload) {
            if (!payload || typeof payload !== 'object') return false;
            const en = lang() === 'en-US';
            const size = payload.rect ? `${Math.round(payload.rect.width)}×${Math.round(payload.rect.height)}px` : '';
            const stylePairs = payload.styles ? Object.entries(payload.styles).filter(([, v]) => v && v !== 'none' && v !== '0px' && v !== 'normal').slice(0, 8).map(([k, v]) => `${k}: ${v}`).join('; ') : '';
            const lines = [
                en ? '[Picked Page Element]' : '[拾取的页面元素]',
                payload.pageUrl ? `${en ? 'Page' : '页面'}: ${payload.pageUrl}` : '',
                payload.selector ? `${en ? 'Selector' : '选择器'}: \`${payload.selector}\`${size ? ` (${size})` : ''}` : '',
                payload.text ? `${en ? 'Text' : '文本'}: ${String(payload.text).slice(0, 160)}` : '',
                stylePairs ? `${en ? 'Computed Styles' : '计算样式'}: ${stylePairs}` : '',
                payload.html ? `\`\`\`html\n${String(payload.html).slice(0, 800)}\n\`\`\`` : ''
            ].filter(Boolean).join('\n');
            if (payload.screenshotDataUrl && !external.active && typeof File === 'function') {
                try {
                    const res = await fetch(payload.screenshotDataUrl);
                    const blob = await res.blob();
                    const file = new File([blob], `picked-element-${Date.now()}.png`, { type: 'image/png' });
                    await addAttachments([file]);
                } catch { /* 截图附加失败仍保留结构化 DOM/CSS 文本 */ }
            }
            return composePrompt(lines, { send: false, append: true });
        }
        window.DragonClaw = { dismissPanel, panelDismissed, refreshModelPicker: renderModelPicker, startWithSkill, showTourLanding, startTourDemo, enterExternal, exitExternal, newChat, openSchedules: openSchedulePanel, openChat: openChatFromList, appendSharedMessages, handleSharedLiveEvent, openLatest:openLatestChat, currentSessionId:()=>state.sessionId, lang, isExternal: () => external.active, composePrompt, attachPickedElement, addTrajectoryAttachments: files => addAttachments(files, { mode: 'trajectory' }), getRunStatus: () => ({ generating: Boolean(state.controller), sessionId: state.sessionId, external: external.active }), markActiveChat, readAloud: { refresh: () => refreshReadAloudCapability(true), stop: stopReadAloud, splitChunks: splitReadAloudChunks, getState: () => ({ enabled: readAloud.enabled, speaking: Boolean(readAloud.activeButton), voiceId: selectedReadAloudVoiceId(), voices: readAloud.voices }) } };
        // 其他页面或新标签打开的 /?skill=<id>：直接进入该技能的新对话
        const linkedSkill = new URLSearchParams(location.search).get('skill');
        if (linkedSkill) {
            const url = new URL(location.href);
            url.searchParams.delete('skill');
            history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
            setTimeout(() => startWithSkill(linkedSkill));
        }
        bindModelPicker();
        window.addEventListener('tools:ai-models-changed', loadModels);
        loadModels();
        window.addEventListener('tools:read-aloud-voices-changed', () => {
            refreshReadAloudCapability(true);
        });
        refreshReadAloudCapability(true);
        applyTexts();
        refreshResumeCard();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();
