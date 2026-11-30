const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-agent-loop-')));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
// 引擎在后台记录工具调用次数（写临时库），稍等再删目录
test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 300));
    fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const agentLoop = require('../backend/models/agent-loop');
const opsAgent = require('../backend/models/channels/ops-agent');

const BIG = Array.from({ length: 2000 }, (_, index) => `row ${index + 1} value ${index % 7 === 0 ? 'ERROR' : 'ok'}`).join('\n');

test('without file tools, a large result is saved to the owner file and a read_file limited to those files is offered', async () => {
    const requests = [];
    const events = [];
    const replies = [
        () => ({ toolCalls: [{ id: 'q1', name: 'big_query', args: {} }] }),
        options => {
            const content = options.messages.at(-1).toolResults[0].content;
            const file = content.match(/已保存到 (\S+?)；/)[1];
            return { toolCalls: [{ id: 'r1', name: 'read_file', args: { path: file, startLine: 1000, limit: 3 } }, { id: 'r2', name: 'read_file', args: { path: '/etc/hosts' } }] };
        },
        () => ({ text: '第 1000 行是 row 1000。' })
    ];
    const result = await agentLoop.runToolLoop({
        client: { model: 'mock', generateText: async options => { requests.push(options); return replies.shift()(options); } },
        systemPrompt: 'sys', messages: [{ role: 'user', content: '查一下' }],
        tools: [{ name: 'big_query', description: 'q', parameters: { type: 'object', properties: {} } }],
        write: event => events.push(event), artifactOwner: 'default::alice', artifactSession: 'chat-1',
        executeCall: async call => ({ content: call.name === 'big_query' ? BIG : 'x', summary: 'ok' })
    });
    assert.equal(result.text, '第 1000 行是 row 1000。');
    assert.deepEqual(requests[0].tools.map(tool => tool.name), ['update_plan', 'ask_user', 'calculate', 'big_query'], 'the reader is only offered once a result file exists');
    assert.deepEqual(requests[1].tools.map(tool => tool.name), ['update_plan', 'ask_user', 'calculate', 'big_query', 'read_file']);
    const [paged, refused] = requests[2].messages.at(-1).toolResults;
    assert.match(paged.content, /1000│row 1000 value/);
    assert.equal(refused.isError, true);
    assert.match(refused.content, /只能读取/);
    const spilled = events.find(event => event.type === 'tool_result' && event.callId === 'q1');
    assert.ok(spilled.artifact.path.startsWith(path.join(sandbox, 'data', 'agent-artifacts')));
    assert.equal(fs.readFileSync(spilled.artifact.path, 'utf8'), BIG);
});

test('models without tool calling fall back to a plain reply, and a preset can answer without calling the model', async () => {
    const unsupported = () => { throw Object.assign(new Error('unsupported'), { code: 'AI_TOOLS_UNSUPPORTED' }); };
    const plain = await agentLoop.runToolLoop({
        client: { generateText: unsupported, generateChat: async options => ({ text: options.systemInstruction.includes('不支持') ? '请切换模型' : '?' }) },
        systemPrompt: 'sys', messages: [{ role: 'user', content: 'hi' }], executeCall: async () => null,
        toolsUnsupported: () => ({ note: '当前模型不支持工具调用' })
    });
    assert.equal(plain.text, '请切换模型');
    assert.equal(plain.toolsUnsupported, true);
    const fixed = await agentLoop.runToolLoop({
        client: { generateText: unsupported, generateChat: async () => assert.fail('no model call') },
        systemPrompt: 'sys', messages: [{ role: 'user', content: 'hi' }], executeCall: async () => null, toolsUnsupported: () => ({ text: '固定说明' })
    });
    assert.equal(fixed.text, '固定说明');
    await assert.rejects(agentLoop.runToolLoop({ client: { generateText: unsupported }, systemPrompt: 'sys', messages: [{ role: 'user', content: 'hi' }], executeCall: async () => null }), /unsupported/);
});

test('presets on the shared engine stream thinking and tool rows, and stop a no-progress loop with a summary', async () => {
    const events = [];
    const requests = [];
    const client = { model: 'mock', generateText: async options => {
        requests.push(options);
        if (options.toolChoice === 'none') return { text: '已查看运营概况，还差确认计划。' };
        options.onReasoning?.('先看看概况');
        return { toolCalls: [{ id: `o${requests.length}`, name: 'ops_unknown_tool', args: {} }] };
    } };
    const result = await opsAgent.runTurn({ client, systemInstruction: 'sys', messages: [{ role: 'user', content: '看看运营' }], ctx: { actor: 'admin' },
        onEvent: event => events.push(event), onDelta: () => {} });
    // 同一个调用反复失败、结果相同：第 3 次时提醒换思路，第 5 次仍不改就停下，再不带工具总结一次
    assert.equal(requests.length, 6);
    assert.ok(requests[3].messages.some(message => /第 3 次用相同参数调用 `ops_unknown_tool`/.test(String(message.content || ''))));
    assert.equal(requests[5].toolChoice, 'none');
    assert.match(result.text, /^已查看运营概况，还差确认计划。\n\n（本轮提前停下：反复用相同参数调用 `ops_unknown_tool`[\s\S]*共 5 步、调用工具 5 次/);
    assert.ok(events.some(event => event.type === 'thinking' && event.delta === '先看看概况'));
    assert.equal(events.filter(event => event.type === 'tool_start').length, 5);
    assert.equal(events.find(event => event.type === 'tool_result').ok, false);
});

// 每步调用两个不同的新工具（参数各不相同）：一直在推进
function progressingClient({ until, final = '做完了。' } = {}) {
    const requests = [];
    return { requests, client: { model: 'mock', generateText: async options => {
        requests.push({ ...options, messages: [...options.messages] });
        if (options.toolChoice === 'none') return { text: '已完成一部分，还剩一些。' };
        const step = requests.length;
        if (until && step > until) return { text: final };
        return { toolCalls: [{ id: `a${step}`, name: 'probe', args: { n: step } }, { id: `b${step}`, name: 'probe', args: { n: -step } }] };
    } } };
}
const probeTool = [{ name: 'probe', description: 'p', parameters: { type: 'object', properties: { n: { type: 'integer' } } } }];

test('the step budget extends itself while the run keeps making progress, up to the hard cap', async () => {
    const previous = { soft: process.env.TOOLS_AGENT_MAX_STEPS, hard: process.env.TOOLS_AGENT_MAX_STEPS_HARD };
    process.env.TOOLS_AGENT_MAX_STEPS = '10';
    process.env.TOOLS_AGENT_MAX_STEPS_HARD = '50';
    try {
        const finishing = progressingClient({ until: 25 });
        const events = [];
        const done = await agentLoop.runToolLoop({ client: finishing.client, systemPrompt: 'sys', messages: [{ role: 'user', content: '跑一个长任务' }], tools: probeTool,
            write: event => events.push(event), executeCall: async call => ({ content: `结果 ${call.args.n}`, summary: 'ok' }) });
        assert.equal(done.text, '做完了。', 'a progressing run is not cut off at the base budget');
        assert.equal(done.stopReason, 'done');
        assert.equal(done.steps, 26);
        assert.equal(done.toolCallCount, 50);
        assert.ok(events.some(event => event.type === 'status' && /自动延长到 30 步/.test(event.status)));

        const endless = progressingClient();
        const capped = await agentLoop.runToolLoop({ client: endless.client, systemPrompt: 'sys', messages: [{ role: 'user', content: '跑一个长任务' }], tools: probeTool,
            executeCall: async call => ({ content: `结果 ${call.args.n}`, summary: 'ok' }) });
        assert.equal(capped.stopReason, 'limit');
        assert.equal(capped.steps, 50, 'never beyond the hard cap');
        assert.equal(capped.stepLimit, 50);
        assert.match(capped.text, /^已完成一部分，还剩一些。\n\n（本轮已用完单轮步数预算：共 50 步、调用工具 100 次（一步可同时调用多个工具），期间因任务仍在推进已从 10 步自动延长到 50 步。[\s\S]*回复“继续”/);
        assert.ok(endless.requests.some(request => request.messages.some(message => /本轮步数预算还剩 2 步/.test(String(message.content || '')))), 'the model is told to wrap up before the hard cap');
    } finally {
        for (const [key, name] of [['soft', 'TOOLS_AGENT_MAX_STEPS'], ['hard', 'TOOLS_AGENT_MAX_STEPS_HARD']]) {
            if (previous[key] === undefined) delete process.env[name];
            else process.env[name] = previous[key];
        }
    }
});

test('an explicit maxSteps stays fixed, and a run that only repeats itself is not extended', async () => {
    const fixed = progressingClient();
    const result = await agentLoop.runToolLoop({ client: fixed.client, systemPrompt: 'sys', messages: [{ role: 'user', content: 'x' }], tools: probeTool, maxSteps: 8,
        executeCall: async call => ({ content: `结果 ${call.args.n}`, summary: 'ok' }) });
    assert.equal(result.steps, 8);
    assert.equal(result.stopReason, 'limit');

    // 新参数但没有成功结果（全部失败）：不算进展；连续失败先提醒，到 10 次停下
    const failing = progressingClient();
    const failed = await agentLoop.runToolLoop({ client: failing.client, systemPrompt: 'sys', messages: [{ role: 'user', content: 'x' }], tools: probeTool,
        executeCall: async call => ({ content: `错误：第 ${call.args.n} 次失败`, summary: '失败', isError: true }) });
    assert.equal(failed.stopReason, 'errors');
    assert.equal(failed.steps, 5);
    assert.ok(failing.requests.some(request => /最近连续 \d+ 次工具调用都失败了/.test(String(request.messages.at(-1).content || ''))));
    assert.match(failed.text, /本轮提前停下：工具连续失败多次。共 5 步、调用工具 10 次/);
});

test('step budget helpers: repeats in one parallel step count once, and compaction resets repeat tracking', () => {
    const stepBudget = require('../backend/models/agent-step-budget');
    const budget = stepBudget.createStepBudget({ soft: 60, hard: 60 });
    const same = { name: 'read_file', args: { path: 'a.txt' }, content: 'same' };
    assert.deepEqual(budget.recordStep(1, [same, same, same, same]), {}, 'duplicates inside one step are not a loop');
    assert.deepEqual(budget.recordStep(2, [same]), {});
    assert.equal(budget.recordStep(3, [same]).nudgeKind, 'repeat');
    budget.forgetRepeats(); // 压缩后模型看不到较早结果，重新读取是正常的
    assert.deepEqual(budget.recordStep(4, [same]), {});
    assert.deepEqual(budget.recordStep(5, [{ ...same, content: 'changed' }]), {}, 'the same call with a new result is progress, e.g. polling');
    assert.equal(stepBudget.stableJson({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
    assert.deepEqual(stepBudget.config({ TOOLS_AGENT_MAX_STEPS: '30', TOOLS_AGENT_MAX_STEPS_HARD: '10' }), { soft: 30, hard: 30, tokenBudget: 0 });
    assert.deepEqual(stepBudget.config({}), { soft: 60, hard: 200, tokenBudget: 0 });
    // 输入 token 超过单轮预算、或上下文在丢失时不延长
    const tight = stepBudget.createStepBudget({ soft: 8, hard: 40, tokenBudget: 1000 });
    for (let step = 1; step <= 5; step += 1) tight.recordStep(step, [{ name: 'probe', args: { n: step }, content: String(step) }]);
    assert.ok(tight.beforeStep(7, { inputTokens: 5000 }).warn);
    assert.equal(tight.limit, 8);
    const degraded = stepBudget.createStepBudget({ soft: 8, hard: 40 });
    for (let step = 1; step <= 5; step += 1) degraded.recordStep(step, [{ name: 'probe', args: { n: step }, content: String(step) }]);
    assert.ok(degraded.beforeStep(7, { contextDegraded: true }).warn);
    const healthy = stepBudget.createStepBudget({ soft: 8, hard: 40 });
    for (let step = 1; step <= 5; step += 1) healthy.recordStep(step, [{ name: 'probe', args: { n: step }, content: String(step) }]);
    assert.deepEqual(healthy.beforeStep(7, {}), { extended: 20, limit: 28 });
});

test('a large single-line JSON result is saved as multi-line JSON and the note states how many items each array has', async () => {
    const artifacts = require('../backend/models/agent-artifacts');
    const content = JSON.stringify({ database: 'platform:report.db', tables: Array.from({ length: 451 }, (_, index) => `table_${index}_with_a_long_name`) });
    const spilled = await artifacts.spill({ owner: 'default::alice', sessionId: 'chat-2', callId: 's1', toolName: 'database_schema', content });
    assert.match(spilled.content, /JSON 结构：tables：451 项。/);
    assert.match(spilled.content, /不能根据开头和结尾推测/);
    assert.equal(spilled.artifact.lines, 456); // { + database + "tables": [ + 451 项 + ] + }
});

test('incomplete plan items are finalized to completed on clean completion, but not after a tool failure', async () => {
    const okEvents = [];
    const okReplies = [
        () => ({ toolCalls: [{ id: 'p1', name: 'update_plan', args: { items: [{ content: '第一步', status: 'in_progress' }, { content: '第二步', status: 'pending' }] } }] }),
        () => ({ toolCalls: [{ id: 'c1', name: 'calculate', args: { expression: '1+1' } }] }),
        () => ({ text: '已完成全部计算。' })
    ];
    const okResult = await agentLoop.runToolLoop({
        client: { model: 'mock', generateText: async () => okReplies.shift()() },
        systemPrompt: 'sys', messages: [{ role: 'user', content: '算一下' }],
        write: event => okEvents.push(event),
        executeCall: async () => null
    });
    assert.deepEqual(okResult.plan, [
        { content: '第一步', status: 'completed' },
        { content: '第二步', status: 'completed' }
    ]);
    const planEvents = okEvents.filter(event => event.type === 'plan');
    assert.equal(planEvents.length, 2);
    assert.deepEqual(planEvents[1].items, okResult.plan);

    const failEvents = [];
    const failReplies = [
        () => ({ toolCalls: [{ id: 'p1', name: 'update_plan', args: { items: [{ content: '第一步', status: 'in_progress' }, { content: '发布工具', status: 'pending' }] } }] }),
        () => ({ toolCalls: [{ id: 'f1', name: 'fail_tool', args: {} }] }),
        () => ({ text: '发布未执行。' })
    ];
    const failResult = await agentLoop.runToolLoop({
        client: { model: 'mock', generateText: async () => failReplies.shift()() },
        systemPrompt: 'sys', messages: [{ role: 'user', content: '发布' }],
        tools: [{ name: 'fail_tool', description: 'f', parameters: { type: 'object', properties: {} } }],
        write: event => failEvents.push(event),
        executeCall: async () => ({ content: '用户拒绝了该操作', summary: '用户拒绝了该操作', isError: true })
    });
    assert.deepEqual(failResult.plan, [
        { content: '第一步', status: 'in_progress' },
        { content: '发布工具', status: 'pending' }
    ]);
    assert.equal(failEvents.filter(event => event.type === 'plan').length, 1);
});

test('incomplete plan items are NOT marked completed if model text mentions unfinished work or asks a question', async () => {
    const unfinishedEvents = [];
    const unfinishedReplies = [
        () => ({ toolCalls: [{ id: 'p1', name: 'update_plan', args: { items: [{ content: '步骤1', status: 'completed' }, { content: '步骤2', status: 'pending' }] } }] }),
        () => ({ toolCalls: [{ id: 'c1', name: 'calculate', args: { expression: '2+2' } }] }),
        () => ({ text: '步骤2由于依赖服务未启动，未能完成。' })
    ];
    const unfinishedResult = await agentLoop.runToolLoop({
        client: { model: 'mock', generateText: async () => unfinishedReplies.shift()() },
        systemPrompt: 'sys', messages: [{ role: 'user', content: '继续' }],
        write: event => unfinishedEvents.push(event),
        executeCall: async () => ({ content: '4', summary: '4' })
    });
    assert.deepEqual(unfinishedResult.plan, [
        { content: '步骤1', status: 'completed' },
        { content: '步骤2', status: 'pending' }
    ]);
    // 只有初始 update_plan 产生的 1 个 plan 事件，不会被自动篡改成 completed
    assert.equal(unfinishedEvents.filter(event => event.type === 'plan').length, 1);
});

test('update_plan blocks setting completed if immediately preceding tool call failed, and fixes contradiction if text reports failure', async () => {
    const events = [];
    const replies = [
        () => ({ toolCalls: [{ id: 'p1', name: 'update_plan', args: { items: [{ content: '算 125*8', status: 'in_progress' }, { content: '删临时表', status: 'pending' }] } }] }),
        () => ({ toolCalls: [{ id: 'c1', name: 'calculate', args: { expression: '125*8' } }] }),
        () => ({ toolCalls: [{ id: 'p2', name: 'update_plan', args: { items: [{ content: '算 125*8', status: 'completed' }, { content: '删临时表', status: 'in_progress' }] } }] }),
        () => ({ toolCalls: [{ id: 'd1', name: 'delete_mock', args: {} }] }),
        () => ({ toolCalls: [{ id: 'p3', name: 'update_plan', args: { items: [{ content: '算 125*8', status: 'completed' }, { content: '删临时表', status: 'completed' }] } }] }),
        () => ({ text: '删除临时表失败，操作无法执行。请问您需要我尝试其他操作吗？' })
    ];
    const result = await agentLoop.runToolLoop({
        client: { model: 'mock', generateText: async () => replies.shift()() },
        systemPrompt: 'sys', messages: [{ role: 'user', content: '执行' }],
        tools: [{ name: 'delete_mock', description: 'd', parameters: { type: 'object', properties: {} } }],
        write: event => events.push(event),
        executeCall: async call => {
            if (call.name === 'delete_mock') return { content: '表不存在', summary: '该表不可供 AI 读取', ok: false, isError: true };
            return null;
        }
    });
    // 第二步绝不能被虚标为 completed，必须保持 pending
    assert.deepEqual(result.plan, [
        { content: '算 125*8', status: 'completed' },
        { content: '删临时表', status: 'pending' }
    ]);
    const lastPlan = events.filter(e => e.type === 'plan').at(-1);
    assert.equal(lastPlan.items[1].status, 'pending');
});

test('tool arguments cut off by the output limit are not run; the model is told to write a file and use a path, with a larger output budget', async () => {
    const budgets = [];
    let call = 0;
    const executed = [];
    const result = await agentLoop.runToolLoop({
        client: { generateText: async options => {
            budgets.push(options.maxOutputTokens);
            call += 1;
            if (call === 1) return { text: '', finishReason: 'length', toolCalls: [{ id: 't1', name: 'save_skill', args: '{"markdown":"---\\nid: demo\\n很长的正文' }] };
            const last = options.messages.at(-1);
            assert.match(last.toolResults[0].content, /AGENT_TOOL_ARGS_TRUNCATED/);
            assert.match(last.toolResults[0].content, /"path"/);
            return { text: '改用文件提交', finishReason: 'stop' };
        } },
        systemPrompt: 'sys', messages: [{ role: 'user', content: 'save' }], maxOutputTokens: 2048,
        executeCall: async c => { executed.push(c.name); return { content: 'ok' }; }
    });
    assert.equal(result.text, '改用文件提交');
    assert.deepEqual(executed, []);
    assert.equal(budgets[0], 2048);
    assert.ok(budgets[1] >= 8192);
});

test('stripPseudoToolCalls and createToolCallSanitizer drop leaked XML tags outside Markdown code', () => {
    const { stripPseudoToolCalls, createToolCallSanitizer } = agentLoop;

    const leaked = '前缀文本\n<tool_call>update_plan\n<arg_key>explanation</arg_key>\n<arg_value>step1</arg_value>\n</tool_call>\n后缀文本';
    assert.equal(stripPseudoToolCalls(leaked), '前缀文本\n\n后缀文本');

    // Truncated unclosed pseudo tool call should also be removed
    const truncated = '进度说明\n<tool_call>run_command\n<arg_key>command</arg_key><arg_value>echo 1';
    assert.equal(stripPseudoToolCalls(truncated), '进度说明\n');

    // Code spans and fenced code blocks mentioning <tool_call> must stay intact
    const docs = '请不要在输出中出现 `<tool_call>` 标签。\n```xml\n<tool_call>demo\n<arg_key>k</arg_key>\n</tool_call>\n```\n正文 <tool_call>run_command<arg_key>command</arg_key></tool_call> 结束';
    assert.equal(
        stripPseudoToolCalls(docs),
        '请不要在输出中出现 `<tool_call>` 标签。\n```xml\n<tool_call>demo\n<arg_key>k</arg_key>\n</tool_call>\n```\n正文  结束'
    );

    // Chunked streaming across tag boundaries must never emit partial XML tags
    const streamed = [];
    const sanitizer = createToolCallSanitizer(chunk => streamed.push(chunk));
    for (const part of ['第一段', '<to', 'ol_call>update_plan\n<arg_key>k</arg_key></tool_', 'call>第二段']) {
        sanitizer.push(part);
    }
    sanitizer.flush();
    assert.equal(streamed.join(''), '第一段第二段');
});

test('runToolLoop sanitizes leaked <tool_call> XML during streaming and step-limit closing summary', async () => {
    const events = [];
    let call = 0;
    const result = await agentLoop.runToolLoop({
        client: {
            generateText: async options => {
                call += 1;
                if (call <= 2) {
                    return {
                        text: '',
                        toolCalls: [{ id: `t${call}`, name: 'list_directory', args: { path: call === 1 ? 'a' : 'b' } }]
                    };
                }
                // Closing summary turn after soft step limit: model ignores toolChoice='none' and leaks <tool_call>
                const leak = '<tool_call>update_plan\n<arg_key>explanation</arg_key>\n</tool_call>';
                options.onDelta?.('总结：');
                options.onDelta?.(leak.slice(0, 6));
                options.onDelta?.(leak.slice(6));
                options.onDelta?.('已完成前两步。');
                return { text: `总结：${leak}已完成前两步。`, finishReason: 'stop' };
            }
        },
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'run' }],
        maxSteps: 2,
        executeCall: async () => ({ content: 'ok', summary: 'ok' }),
        write: event => events.push(event)
    });

    assert.equal(result.stopReason, 'limit');
    assert.doesNotMatch(result.text, /<tool_call>/i);
    assert.match(result.text, /总结：已完成前两步。/);
    const streamedDeltas = events.filter(e => e.type === 'delta').map(e => e.delta).join('');
    assert.doesNotMatch(streamedDeltas, /<tool_call>/i);
    assert.match(streamedDeltas, /总结：已完成前两步。/);
});
