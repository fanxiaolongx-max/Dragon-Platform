// 工作区 Agent 的工具登记表：常驻工具每步都发给模型，其余工具只在提示里列名称和一句话简介，
// 由模型调用 tool_search 加载完整说明；Skill 目录里的技能由 load_skill 按需加载正文和专用工具。
// 已加载的工具在会话内保持，并且只往列表末尾追加，前面的部分不变，供应商的提示缓存才能继续命中。
// 权限不因按需加载改变：只读账号只能搜到只读工具，执行时仍走 agent-run-manager 的审批。
const toolsService = require('./agent-tools-service');
const builtinSkills = require('./agent-skills');
const { redactText } = require('./ai-sensitive-data');

// 每步都带上的核心工具：文件与命令，加上只读数据库工具（工作区提示要求涉及平台数据时先 list_databases）；其余核心工具按分组延后加载
const ALWAYS = new Set(['list_directory', 'read_file', 'search', 'write_file', 'edit_file', 'delete_path', 'rename_path', 'run_command',
    'list_databases', 'database_schema', 'read_database_table']);
const GROUPS = {
    database: { label: '平台数据库', names: ['list_databases', 'database_schema', 'read_database_table', 'insert_database_row', 'update_database_rows', 'delete_database_rows'] },
    uiv: { label: 'UIVF12 抓取脚本仓库', names: ['list_uiv_scripts', 'list_uiv_categories', 'read_uiv_script', 'save_uiv_script', 'move_uiv_script', 'manage_uiv_category', 'delete_uiv_script'] },
    'welink-channel': { label: 'WeLink 频道消息', names: ['welink_list_targets', 'welink_send_message'] },
    'open-autoglm': { label: 'Open-AutoGLM Android 手机控制', names: ['open_autoglm_get_screenshot', 'open_autoglm_list_devices', 'open_autoglm_run_task', 'open_autoglm_action', 'open_autoglm_task_status', 'open_autoglm'] },
    'ppo-traffic': { label: '埃及车辆违章查询 (PPO)', names: ['ppo_query_violations', 'ppo_check_status', 'ppo_query_history'] },
    toolkit: { label: '常用文件工具（Office 文档、表格 SQL 查询、比较差异、批量修改、压缩解压、长期记忆）', names: ['read_document', 'query_data', 'diff_files', 'multi_edit', 'zip_files', 'inspect_zip', 'unzip_file', 'memory'] },
    office: { label: '办公文档（生成 PPT、Word、Excel，渲染预览自查，团队品牌，胶片素材库）', names: require('./office').NAMES }
};
const GROUP_OF = new Map(Object.entries(GROUPS).flatMap(([group, item]) => item.names.map(name => [name, group])));

// Skill 专用工具集。带 kindOf 的工具集按类别走工作区审批（运营：改配置、删除、推送都要确认），
// 不带的按各自规则执行（NetCare 只读、WeLink 办公写命令自带审批卡）。selfLoad=false 的只在用户选择该 Skill 时提供。
const TOOLSETS = {
    netcare: {
        skillId: 'netcare-data', selfLoad: true,
        build: async () => {
            const netcare = require('./digital-human/netcare-agent');
            return { definitions: netcare.definitions(), prompt: await netcare.buildPrompt().catch(() => ''), execute: call => netcare.execute(call.name, call.args) };
        }
    },
    ops: {
        skillId: 'ops-group', selfLoad: true,
        build: async () => {
            const ops = require('./channels/ops-agent');
            return { definitions: ops.definitions(), prompt: await ops.buildPrompt().catch(() => ''), kindOf: ops.kindOf, preview: (name, args) => ops.preview(name, args),
                execute: (call, { opsCtx }) => ops.execute(opsCtx, call.name, call.args) };
        }
    },
    // WeLink 办公的写命令自带审批卡
    'welink-office': {
        skillId: 'welink-office', selfLoad: true,
        build: async session => {
            const welink = require('./channels/welink-cli-agent');
            let allowWrite = false;
            try { allowWrite = Boolean(require('./channels/welink-cli-runner').readConfig().allowWrite); } catch (_error) { /* 未配置 welink-cli 时只读 */ }
            if (session.channelContext && !session.channelContext.isSuperAdminSender) allowWrite = false;
            return { definitions: welink.definitions({ write: allowWrite, permissionMode: session.permissionMode }), prompt: await welink.buildPrompt({ permissionMode: session.permissionMode, channelContext: session.channelContext || null }).catch(() => ''),
                execute: (call, { signal, write }) => welink.execute({ actor: session.username, permissionMode: session.permissionMode, channelContext: session.channelContext || null, root: session.root, signal, callId: call.id, canApprove: !session.unattended, onEvent: event => write(event) }, call.name, call.args) };
        }
    },
    'open-autoglm': {
        skillId: 'open-autoglm', selfLoad: true,
        build: async (options = {}) => {
            const autoglm = require('./open-autoglm-agent');
            return {
                definitions: autoglm.definitions(),
                prompt: autoglm.buildPrompt(),
                execute: call => autoglm.execute(call.name, call.args, options)
            };
        }
    },
    finance: {
        skillId: 'family-finance-bookkeeper', selfLoad: true,
        build: async (options = {}) => {
            const finance = require('./family-finance-agent');
            return {
                definitions: finance.definitions(),
                prompt: finance.buildPrompt(),
                execute: call => finance.execute(call.name, call.args, options)
            };
        }
    },
    'ppo-traffic': {
        skillId: 'ppo-traffic', selfLoad: true,
        build: async (options = {}) => {
            const ppo = require('./ppo-traffic-agent');
            return {
                definitions: ppo.definitions(),
                prompt: ppo.buildPrompt(),
                execute: call => ppo.execute(call.name, call.args, options)
            };
        }
    },
    voice_creator: {
        skillId: 'voice-creator', selfLoad: true,
        build: async (options = {}) => {
            const voiceCreator = require('./voice-creator-agent');
            return {
                definitions: voiceCreator.definitions(),
                prompt: voiceCreator.buildPrompt(),
                kindOf: voiceCreator.kindOf,
                preview: (name, args) => voiceCreator.preview(name, args),
                execute: call => voiceCreator.execute(call.name, call.args, options)
            };
        }
    }
};
const TOOLSET_OF_SKILL = new Map(Object.entries(TOOLSETS).map(([group, item]) => [item.skillId, group]));

const SEARCH_LIMIT = 6;
const META = [
    {
        name: 'tool_search',
        description: '加载按需工具的完整说明和参数。select 填工具名或分组名（见系统提示中的按需工具列表）；不确定用哪个时用 query 按关键词搜索。若用户只是询问“你能调用哪些工具”，直接根据系统提示中的已加载工具与按需工具列表汇总回答，无需专门搜索。加载后的工具在本会话内一直可用，下一步即可调用。',
        parameters: {
            type: 'object',
            properties: {
                select: { type: 'array', items: { type: 'string' }, description: '要加载的工具名或分组名，如 ["list_databases"] 或 ["database"]' },
                query: { type: 'string', description: '关键词，如“数据库”“脚本”' }
            }
        }
    },
    {
        name: 'load_skill',
        description: '加载技能目录中某个技能的完整流程说明；带专用工具的技能会一并加载工具。用户已选择（系统提示里已有 ### @id 段落）的技能不必再加载。技能说明里列出“技能包目录”时，带上 file 可读取其中一个文件的内容。',
        parameters: { type: 'object', properties: { id: { type: 'string', description: '技能目录中的 ID' }, file: { type: 'string', description: '可选：技能包内的文件路径（如 references/guide.md），只读取这个文件' } }, required: ['id'] }
    }
];
const META_NAMES = new Set(META.map(item => item.name));

// 技能 front-matter 的 tools 字段：分组名或 Skill 工具集名
function skillTools(id) {
    const tools = builtinSkills.builtin(id)?.meta.tools;
    return Array.isArray(tools) ? tools : [];
}

function summaryOf(description) {
    const first = String(description || '').split(/(?<=[。；;])|\n/)[0].trim();
    return first.length > 70 ? `${first.slice(0, 70)}…` : first;
}

/**
 * @param {object} input
 * @param {object} input.session     工作区会话；loadedTools / loadedSkills 记在会话上，跨轮保持
 * @param {string[]} input.skillIds  用户本轮选择的技能
 * @param {Array} [input.messages]   送给模型的历史；其中调用过的工具视为已加载，保证历史与工具列表一致
 * @param {boolean} [input.skillCatalog] 系统提示里有技能目录时才提供 load_skill
 */
async function create({ session, user, skillIds = [], messages = [], skillCatalog = false, sensitiveValues = [], core: withCore = true, extraToolsets = [], onWorkspaceSkillRequired = null, sharedCapabilities = null, onSkillGrantRequired = null }) {
    const readOnly = Boolean(session.readOnly);
    if (!(session.loadedTools instanceof Set)) session.loadedTools = new Set();
    if (!(session.loadedSkills instanceof Set)) session.loadedSkills = new Set();
    const actor = user ?? await require('./tool-distribution').actorForOwner(session.owner);
    const accessCheck = await require('./agent-tool-access').forActor(actor);
    const allowUivScripts = !actor || require('../middleware/auth').isSuperAdmin(actor) || await require('./page-distribution').canAccessUivScripts(actor);
    const allowed = name => accessCheck(name) && (allowUivScripts || !GROUPS.uiv.names.includes(name)) && (!session.disableRunCommand || name !== 'run_command');
    const core = withCore ? toolsService.definitions({ readOnly }).filter(tool => allowed(tool.name)) : [];
    const coreByName = new Map(core.map(item => [item.name, item]));
    // 附加工具组（浏览器、MCP 服务）：整组按需加载，执行与审批由各组自己的 kindOf / preview / execute 提供
    const extraGroups = new Map(extraToolsets.flatMap(set => {
        const definitions = set.definitions.filter(tool => allowed(tool.name));
        return definitions.length ? [[set.id, { ...set, definitions }]] : [];
    }));
    const extraByName = new Map([...extraGroups.values()].flatMap(set => set.definitions.map(def => [def.name, { def, set }])));
    const knownTool = name => coreByName.has(name) || extraByName.has(name);
    const groupNames = name => GROUPS[name]?.names || extraGroups.get(name)?.definitions.map(item => item.name) || null;
    const groupOf = name => GROUP_OF.get(name) || extraByName.get(name)?.set.id;
    const toolsets = new Map(); // group → { definitions, names, prompt, execute }
    const skillStore = require('./agent-skills-store');
    const visibleSkillIds = actor ? new Set((await skillStore.listForUser(actor)).map(item => item.id)) : null;
    const isVisibleSkill = id => !visibleSkillIds || visibleSkillIds.has(id);
    const userSkills = new Set(skillIds.filter(isVisibleSkill));
    if (visibleSkillIds) session.loadedSkills = new Set([...session.loadedSkills].filter(isVisibleSkill));

    const attachToolset = async group => {
        if (readOnly || toolsets.has(group) || !TOOLSETS[group] || !isVisibleSkill(TOOLSETS[group].skillId)) return toolsets.get(group) || null;
        if (await require('./agent-skills-store').unavailableReason(TOOLSETS[group].skillId)) return null;
        const built = await TOOLSETS[group].build(session);
        const definitions = built.definitions.filter(tool => allowed(tool.name));
        if (!definitions.length) return null;
        const set = { ...built, definitions, names: new Set(definitions.map(item => item.name)) };
        toolsets.set(group, set);
        return set;
    };
    const loadNames = names => {
        const added = [];
        for (const name of names) {
            if (!knownTool(name) || (coreByName.has(name) && ALWAYS.has(name)) || session.loadedTools.has(name)) continue;
            session.loadedTools.add(name);
            added.push(name);
        }
        return added;
    };
    const applySkillTools = async id => {
        const notes = [];
        for (const group of skillTools(id)) {
            if (GROUPS[group]) loadNames(GROUPS[group].names);
            else if (extraGroups.has(group)) loadNames(groupNames(group)); // 附加工具组（如数据导入指标规则）随技能一起加载
            else if (TOOLSETS[group]) {
                if (readOnly) continue;
                if (!userSkills.has(id) && !TOOLSETS[group].selfLoad) { notes.push(`@${id} 的专用工具需要用户在输入框选择该技能后才提供。`); continue; }
                await attachToolset(group);
            }
        }
        return notes;
    };

    // 本轮起始：用户选择的技能和本会话已自行加载过的技能，带上各自的工具
    for (const id of [...userSkills, ...session.loadedSkills]) {
        const group = TOOLSET_OF_SKILL.get(id);
        if (group && !readOnly && (userSkills.has(id) || TOOLSETS[group].selfLoad)) await attachToolset(group);
        await applySkillTools(id);
    }
    for (const message of messages) for (const call of message?.toolCalls || []) loadNames([call.name]);
    const startToolsets = [...toolsets.keys()];

    const definitions = () => {
        const seen = new Set();
        const list = [];
        const push = item => { if (item && !seen.has(item.name)) { seen.add(item.name); list.push(item); } };
        core.filter(item => ALWAYS.has(item.name)).forEach(push);
        META.filter(item => allowed(item.name) && (item.name !== 'load_skill' || skillCatalog)).forEach(push);
        startToolsets.forEach(group => toolsets.get(group).definitions.forEach(push));
        session.loadedTools.forEach(name => push(coreByName.get(name) || extraByName.get(name)?.def));
        toolsets.forEach(set => set.definitions.forEach(push));
        return list;
    };
    const deferred = () => [...core.filter(item => !ALWAYS.has(item.name)), ...[...extraByName.values()].map(item => item.def)].filter(item => !session.loadedTools.has(item.name));

    const activeSkill = id => userSkills.has(id) || session.loadedSkills.has(id);
    const canLoad = skillCatalog && allowed('load_skill');
    const canRun = coreByName.has('run_command');
    const skillGuide = id => {
        const names = [...(toolsets.get(TOOLSET_OF_SKILL.get(id))?.names || [])];
        const guide = ['技能 ID 和 @名称只用于选择技能，调用函数时必须使用实际提供的工具名。'];
        if (names.length) guide.push(`按说明使用专用工具：${names.join('、')}。`);
        else if (canRun) {
            guide.push('技能说明中的 Shell 命令通过 run_command 执行，每次调用都要包含必要的变量定义，遵守原有审批。');
            if (id === 'wechat-vault') {
                const dir = builtinSkills.builtin(id)?.dir;
                if (dir) {
                    const script = require('node:path').join(dir, 'scripts', id);
                    const command = `'${script.replaceAll("'", "'\\''")}' history '联系人' --limit 20`;
                    guide.push(`微信查询示例 run_command(${JSON.stringify({ command })})。按用户要求替换联系人和查询范围，遵守技能的环境限制。`);
                }
            }
        }
        return guide.join('');
    };
    const unavailableSkill = (id, content) => ({
        content, summary: id === 'netcare-data' ? 'NetCare 连接未启用' : `当前环境不支持 @${id}`
    });

    // 只返回纠错提示。模型重新生成的调用仍须经过工具访问控制和审批。
    const unknownTool = async name => {
        const id = String(name).replace(/^@/, '').toLowerCase();
        const known = builtinSkills.ID_RE.test(id) && isVisibleSkill(id)
            && (activeSkill(id) || visibleSkillIds?.has(id) || builtinSkills.builtin(id));
        if (known) {
            const reason = await skillStore.unavailableReason(id);
            if (reason) return { ...unavailableSkill(id, reason), isError: true };
            if (activeSkill(id)) return {
                summary: '误用了技能名，已提示模型纠正',
                content: `@${id} 已加载，本次未执行。${skillGuide(id)}请按技能说明重新选择工具，禁止重复调用技能名。`,
                isError: true, invalidToolName: true
            };
            return {
                summary: '当前技能尚未加载',
                content: canLoad ? `先调用 load_skill(${JSON.stringify({ id })})，按返回的说明选择工具。请勿直接调用技能名。` : `请用户先选择 @${id} 技能。`,
                isError: true, invalidToolName: true
            };
        }
        if (!withCore) return { content: '当前对话不提供该工具', summary: '工具不可用', isError: true };
        return {
            summary: '未知工具，已提示模型核对名称',
            content: '工具名称无效，本次未执行。请核对当前工具列表，' + (allowed('tool_search') ? '可调用 tool_search 查找可用工具。' : '仅使用已提供的工具。') + '找不到时说明限制，不要重复调用。',
            isError: true, invalidToolName: true
        };
    };

    const catalogPrompt = () => {
        const rest = deferred();
        const guide = skillCatalog || userSkills.size || session.loadedSkills.size
            ? '\n' + skillGuide(userSkills.has('wechat-vault') ? 'wechat-vault' : '') + '\n' : '';
        if (!rest.length) return guide;
        const byGroup = new Map();
        for (const item of rest) {
            const group = groupOf(item.name) || 'other';
            if (!byGroup.has(group)) byGroup.set(group, []);
            byGroup.get(group).push(`  - ${item.name}：${summaryOf(item.description)}`);
        }
        const lines = [...byGroup].map(([group, items]) => `- ${GROUPS[group]?.label || extraGroups.get(group)?.label || '其他'}（分组 ${group}）\n${items.join('\n')}`);
        return guide + `\n**按需工具**：下列是工具名（不是 Shell 命令，不要用 run_command 执行），当前没有附带参数说明。需要时先调用 tool_search（select 填工具名或分组名）加载，加载后在本会话内一直可用；也可以直接按名称调用，同组工具会一并加载。${canLoad ? '技能目录中的技能可用 load_skill 自行加载完整流程。' : ''}\n${lines.join('\n')}\n`;
    };

    const OVERVIEW_QUERY_RE = /^(?:列出|查看)?(?:所有|全部|哪些)?(?:可用的?|已加载的?)?(?:工具|能力)(?:清单|目录|列表)?$|^(?:all|list|catalog|tools|\*)$/i;
    const search = ({ select, query } = {}) => {
        const hasSelect = Array.isArray(select) ? select.length > 0 : Boolean(select);
        const trimmedQuery = String(query || '').trim();
        if (!hasSelect && (!trimmedQuery || OVERVIEW_QUERY_RE.test(trimmedQuery))) {
            const loadedNames = definitions().map(item => item.name);
            const rest = deferred();
            const parts = [
                `当前已直接挂载的工具（${loadedNames.length} 个）：${loadedNames.join('、')}`,
                rest.length ? catalogPrompt().trim() : '所有可用按需工具均已挂载。'
            ];
            return { content: parts.join('\n\n'), summary: `已列出 ${loadedNames.length + rest.length} 个工具`, isError: false, added: [] };
        }
        const wanted = [];
        for (const raw of Array.isArray(select) ? select : (select ? [select] : [])) {
            const key = String(raw || '').trim();
            if (groupNames(key)) wanted.push(...groupNames(key));
            else wanted.push(key);
        }
        const terms = trimmedQuery.toLowerCase().split(/[\s,，、]+/).filter(Boolean);
        if (terms.length) {
            const scored = [...core.filter(item => !ALWAYS.has(item.name)), ...[...extraByName.values()].map(entry => entry.def)].map(item => {
                const group = groupOf(item.name) || '';
                const text = `${item.name} ${group} ${GROUPS[group]?.label || extraGroups.get(group)?.label || ''} ${item.description}`.toLowerCase();
                return { name: item.name, score: terms.filter(term => text.includes(term)).length };
            }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
            wanted.push(...scored.slice(0, SEARCH_LIMIT).map(item => item.name));
        }
        const found = [...new Set(wanted)].filter(knownTool);
        const unknown = [...new Set(wanted)].filter(name => !knownTool(name));
        const added = loadNames(found);
        const tools = found.map(name => coreByName.get(name) || extraByName.get(name).def);
        const lines = tools.map(item => `### ${item.name}\n${item.description}\n参数：${JSON.stringify(item.parameters)}`);
        if (unknown.length) lines.push(readOnly ? `未找到或当前账号无权使用：${unknown.join('、')}` : `未找到：${unknown.join('、')}`);
        if (!tools.length && !unknown.length) lines.push('没有匹配的按需工具，已装载的核心工具及目录均可直接使用。请换具体关键词，或直接参考系统提示里的工具与技能列表。');
        const summary = tools.length ? `已加载 ${tools.length} 个工具` : (unknown.length ? '未找到指定工具' : '未匹配到按需工具');
        return { content: lines.join('\n\n'), summary, isError: unknown.length > 0, added, noMatch: !tools.length };
    };

    const promptMissingSharedSkill = cleanId => {
        const missing = (sharedCapabilities?.skills || []).find(item => item.id === cleanId);
        if (!missing || (!missing.canRequest && missing.status !== 'pending')) return null;
        onSkillGrantRequired?.(missing);
        const ownerLabel = missing.ownerName || missing.owner || '归属人';
        const content = missing.status === 'pending'
            ? `私有技能 @${cleanId} 已向归属人「${ownerLabel}」提交使用申请，正在等待审批。请如实告知用户等待审批后重试，不要编造结果。`
            : `私有技能 @${cleanId} 尚未向当前成员开放，已在界面弹出向归属人「${ownerLabel}」申请使用的确认窗口。请告知用户在弹窗确认申请并在审批通过后继续，不要编造结果。`;
        return { content, summary: missing.status === 'pending' ? '等待技能审批' : '需申请技能授权', isError: true };
    };

    const loadSkill = async ({ id, file } = {}) => {
        const cleanId = String(id || '').replace(/^@/, '').trim().toLowerCase();
        if (!builtinSkills.ID_RE.test(cleanId)) return { content: '技能 ID 无效。', summary: '技能 ID 无效', isError: true };
        if (!isVisibleSkill(cleanId)) return promptMissingSharedSkill(cleanId) || { content: '技能不存在或未开放。', summary: '技能未开放', isError: true };
        const unavailable = await skillStore.unavailableReason(cleanId);
        if (unavailable) return unavailableSkill(cleanId, unavailable);
        if (file) {
            const found = await skillStore.readPackageFile(cleanId, actor, file);
            if (!found) return promptMissingSharedSkill(cleanId) || { content: `技能目录中没有 @${cleanId}。`, summary: `没有 @${cleanId}`, isError: true };
            if (found.missing) return { content: `@${cleanId} 的技能包里没有 ${file}。${found.files.length ? `包内文件：${found.files.join('、')}` : '这个技能没有附带文件。'}`, summary: '文件不存在', isError: true };
            if (found.binary) return { content: `${found.path} 是二进制文件，不能按文本读取；它在硬盘上的位置：${found.location}`, summary: `${found.path}（二进制）` };
            return { content: redactText(`#### @${cleanId} / ${found.path}\n\`\`\`\n${found.content}\n\`\`\`${found.truncated ? '\n（内容过长，已截断；完整文件在 ' + found.location + '）' : ''}`, { secrets: sensitiveValues }), summary: `已读取 ${found.path}`, isError: false };
        }
        if (userSkills.has(cleanId)) return { content: `@${cleanId} 已在系统提示中加载，直接按其中的流程执行。`, summary: `@${cleanId} 已加载` };
        const loaded = await skillStore.loadSection(cleanId, actor);
        if (!loaded) return promptMissingSharedSkill(cleanId) || { content: `技能目录中没有 @${cleanId}。只能加载目录中列出的技能。`, summary: `没有 @${cleanId}`, isError: true };
        if (!withCore && loaded.meta?.workspace) {
            if (typeof onWorkspaceSkillRequired === 'function') {
                const choice = await onWorkspaceSkillRequired(cleanId, loaded);
                if (choice?.session) {
                    return {
                        content: choice.decision === 'scratch'
                            ? `已为当前对话分配临时工作区（${choice.ttlHours || 24}小时后自动删除），正在切换至工作区环境执行 @${cleanId}。`
                            : `已选择工作区，正在切换至工作区环境执行 @${cleanId}。`,
                        summary: choice.decision === 'scratch' ? '已分配临时工作区' : '已选择工作区',
                        isError: false
                    };
                }
                return {
                    content: choice?.decision === 'timeout'
                        ? `等待选择工作区超时，未能使用 @${cleanId}（该技能需要工作区执行命令行或读写文件）。请提示用户选择工作区后重试，不要调用 run_command，也不要编造结果。`
                        : `用户取消了选择或分配工作区，无法使用 @${cleanId}（该技能需要工作区执行命令行或读写文件）。请直接告知用户已取消，不要调用 run_command，也不要编造结果。`,
                    summary: choice?.decision === 'timeout' ? '等待工作区超时' : '已取消分配工作区',
                    isError: true
                };
            }
            return {
                content: `技能 @${cleanId} 需要在工作区目录下运行命令行或读写文件工具，当前对话未开启工作区工具，无法直接执行。请如实告知用户需要在桌面或网页端选择工作区后使用，不要调用 run_command，也不要编造结果。`,
                summary: '需要工作区',
                isError: true
            };
        }
        const alreadyLoaded = session.loadedSkills.has(cleanId);
        session.loadedSkills.add(cleanId);
        const before = new Set(toolsets.keys());
        const notes = await applySkillTools(cleanId);
        const newSets = [...toolsets.keys()].filter(group => !before.has(group)).map(group => toolsets.get(group));
        const toolNames = [...newSets.flatMap(set => [...set.names]), ...skillTools(cleanId).flatMap(group => GROUPS[group]?.names || []).filter(name => coreByName.has(name))];
        const parts = [
            alreadyLoaded ? `（@${cleanId} 本会话已加载过，以下为完整内容。）` : '',
            loaded.section,
            skillGuide(cleanId),
            ...newSets.map(set => set.prompt).filter(Boolean),
            toolNames.length ? `已加载工具：${toolNames.join('、')}` : '',
            ...notes
        ].filter(Boolean);
        return { content: redactText(parts.join('\n\n'), { secrets: sensitiveValues }), summary: `已加载 @${cleanId}`, isError: false };
    };

    return {
        definitions,
        unknownTool,
        allowed,
        deferred,
        catalogPrompt,
        // 本轮开始时挂上的 Skill 工具集说明，放进系统提示；轮中加载的说明随 load_skill 结果返回
        startPrompt: () => startToolsets.map(group => toolsets.get(group).prompt).filter(Boolean).join('\n'),
        isMeta: name => allowed(name) && META_NAMES.has(name),
        async runMeta(call) {
            if (call.name === 'tool_search') {
                const args = call.args || {};
                const select = (Array.isArray(args.select) ? args.select : args.select ? [args.select] : [])
                    .map(value => String(value || '').trim());
                const allSkills = skillCatalog ? await skillStore.listForUser(actor).catch(() => []) : [];
                const catalogSkillIds = new Set(allSkills.map(item => item.id));
                const isSkill = value => {
                    const clean = String(value || '').replace(/^@/, '').toLowerCase();
                    return isVisibleSkill(clean) && (TOOLSET_OF_SKILL.has(clean) || (skillCatalog && ( Boolean(builtinSkills.builtin(clean)) || catalogSkillIds.has(clean) )));
                };
                const query = String(args.query || '').trim();
                const skillQuery = isSkill(query);
                const ids = [...new Set([...select.filter(isSkill), ...(skillQuery ? [query] : [])])];
                const rest = select.filter(value => !isSkill(value));
                if (!ids.length) {
                    const toolResult = search(args);
                    if (toolResult.noMatch && !OVERVIEW_QUERY_RE.test(query) && skillCatalog && query && !rest.length) {
                        const qTerms = query.toLowerCase().split(/[\s,，、]+/).filter(Boolean);
                        const matchedSkills = allSkills.map(item => {
                            const hay = `${item.id} ${item.name || ''} ${item.nameEn || ''} ${item.description || ''} ${item.descriptionEn || ''}`.toLowerCase();
                            return { id: item.id, score: qTerms.filter(t => hay.includes(t)).length };
                        }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
                        if (matchedSkills.length) return loadSkill({ id: matchedSkills[0].id });
                    }
                    return toolResult;
                }
                const results = [];
                for (const raw of ids) {
                    const id = raw.replace(/^@/, '').toLowerCase();
                    const unavailable = await require('./agent-skills-store').unavailableReason(id);
                    if (unavailable) results.push(unavailableSkill(id, unavailable));
                    else if (skillCatalog) results.push(await loadSkill({ id }));
                    else results.push({ content: `@${id} 是技能名，请在输入框选择 @${id} 后使用；当前对话没有提供技能加载工具。`, summary: `请选择 @${id}` });
                }
                if (rest.length || (query && !skillQuery)) results.push(search({ select: rest, query: skillQuery ? '' : query }));
                return { content: results.map(item => item.content).join('\n\n'), summary: results.map(item => item.summary).join('；'),
                    isError: results.some(item => item.isError) };
            }
            if (call.name === 'load_skill' && skillCatalog) return loadSkill(call.args || {});
            return { content: `工具 ${call.name} 不可用。`, summary: '工具不可用', isError: true };
        },
        toolset: name => [...toolsets.values()].find(set => set.names.has(name)) || extraByName.get(name)?.set || null,
        // 模型直接调用了延后的核心工具：照常走审批执行，之后的步骤带上它所在整组的说明（同组工具往往接着要用）
        noteCall: name => loadNames(groupNames(groupOf(name)) || [name]),
        // run_command 的命令只是一个工具名（模型把工具当成 Shell 命令）：返回该工具名并加载它，调用方直接提示，不走审批
        commandNamingTool(command) {
            const name = String(command || '').trim().split(/[\s(]/)[0];
            if (!name || name === 'run_command' || !/^[a-z][a-z0-9_]+$/.test(name)) return null;
            const known = knownTool(name) || [...toolsets.values()].some(set => set.names.has(name)) || META_NAMES.has(name);
            if (!known) return null;
            loadNames(groupNames(groupOf(name)) || [name]);
            return name;
        }
    };
}

module.exports = { create, ALWAYS, GROUPS, TOOLSETS, META, META_NAMES };
