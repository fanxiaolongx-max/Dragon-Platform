const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-ai-db-chat-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');
const express = require('../backend/node_modules/express');
const auth = require('../backend/middleware/auth');
const tenant = require('../backend/models/tenant-context');
const sessions = require('../backend/models/auth-sessions-repository');
const appDb = require('../backend/models/app-db');
const platformDb = require('../backend/models/platform-db');
const pool = require('../backend/models/tenant-sqlite-pool');
const settings = require('../backend/models/ai-settings-repository');
const provider = require('../backend/models/ai-provider-client');
const chat = require('../backend/models/ai-chat-repository');
const agent = require('../backend/models/ai-database-agent');
const database = require('../backend/models/agent-database-service');
const router = require('../backend/routes/ai');

test('home administrator can commit and verify database edits without a workspace, with tenant and role boundaries', async t => {
    const originals = [settings.getRuntimeSettings, settings.getRedactionSecrets, provider.createClient];
    settings.getRuntimeSettings = async () => ({ hasApiKey: true, keyLooksValid: true, maxOutputTokens: 2048 });
    settings.getRedactionSecrets = async () => [];
    const app = express();
    app.use(express.json());
    app.use('/api', auth.checkAuth, tenant.tenantMiddleware);
    app.use('/api/ai', router);
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/api/ai/chat`;
    t.after(async () => {
        [settings.getRuntimeSettings, settings.getRedactionSecrets, provider.createClient] = originals;
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await pool.closeAll();
        await appDb.closeDatabase();
        await platformDb.closeDatabase();
        fs.rmSync(sandbox, { recursive: true, force: true });
    });
    for (const id of ['default', 'other']) {
        await tenant.runWithTenant(id, async () => {
            await appDb.run('CREATE TABLE assistant_items (id INTEGER PRIMARY KEY, label TEXT)');
            await appDb.run('INSERT INTO assistant_items VALUES (1, ?)', [`${id} before`]);
        });
        await sessions.saveSession(`admin-${id}`, `admin-${id}`, 'admin', Date.now() + 60000, id);
    }
    await sessions.saveSession('viewer-default', 'viewer', 'viewer', Date.now() + 60000, 'default');
    const request = (token, body) => fetch(url, { method: 'POST', headers: {
        Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'
    }, body: JSON.stringify({ agent: 'dragon-claw-home', pagePath: '/', messages: [{ role: 'user', content: '将 assistant_items 中 id 为 1 的 label 改为 changed 并核对' }], ...body }) });

    for (const id of ['default', 'other']) {
        let step = 0;
        const target = { database: 'platform:tools.db', table: 'assistant_items' };
        const isStreaming = id === 'default';
        const calls = isStreaming
            ? [
                ['list_databases', {}], ['database_schema', target], ['read_database_table', target],
                ['tool_search', { select: ['database'] }],
                ['update_database_rows', { ...target, values: '{"label":"changed"}', filters: [{ column: 'id', op: 'eq', value: 1 }] }],
                ['read_database_table', target]
            ]
            : [
                ['list_databases', {}], ['database_schema', target], ['read_database_table', target],
                ['update_database_rows', { ...target, values: '{"label":"changed"}', filters: [{ column: 'id', op: 'eq', value: 1 }] }],
                ['read_database_table', target]
            ];
        provider.createClient = () => ({ model: 'mock', generateText: async options => {
            if (isStreaming) {
                assert.ok(options.tools.some(tool => tool.name === 'list_databases'));
                assert.ok(options.tools.some(tool => tool.name === 'run_command' && tool.name !== ''));
                assert.ok(options.tools.some(tool => tool.name === 'ask_user'));
                assert.match(options.systemInstruction, /临时目录/);
                if (step >= 4) assert.ok(options.tools.some(tool => tool.name === 'update_database_rows'));
            } else {
                assert.ok(options.tools.some(tool => tool.name === 'update_database_rows'));
                assert.equal(options.tools.some(tool => tool.name === 'run_command' || tool.name === 'write_file'), false);
                assert.match(options.systemInstruction, /无需选择工作目录/);
            }
            assert.match(options.systemInstruction, /当前最新已入库的是 X 年 X 月目标数据/);
            assert.doesNotMatch(options.systemInstruction, /### @netcare-data/);
            assert.doesNotMatch(options.systemInstruction, /你没有修改业务数据的权限/);
            if (step === 1) {
                const listed = JSON.parse(options.messages.at(-1).toolResults[0].content);
                assert.equal(listed.databases.find(item => item.id === 'platform:tools.db').writable, true);
                assert.equal(listed.databases.some(item => item.source === 'local'), false);
            }
            if (step === 3) {
                const read = JSON.parse(options.messages.at(-1).toolResults[0].content);
                assert.equal(read.writable, true);
                assert.equal(read.rows[0].label, `${id} before`);
            }
            if ((!isStreaming && step === 4) || (isStreaming && step === 5)) {
                assert.equal(JSON.parse(options.messages.at(-1).toolResults[0].content).changes, 1);
            }
            if (step === calls.length) {
                assert.equal(JSON.parse(options.messages.at(-1).toolResults[0].content).rows[0].label, 'changed');
                return { text: '已修改并回读核对。', toolCalls: [] };
            }
            const [name, args] = calls[step++];
            return { toolCalls: [{ id: `call-${step}`, name, args }] };
        } });
        const response = await request(`admin-${id}`, { stream: isStreaming });
        assert.equal(response.status, 200);
        let done;
        if (isStreaming) {
            const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
            assert.equal(events.filter(event => event.type === 'tool_result' && event.ok).length, calls.length);
            done = events.find(event => event.type === 'done');
            assert.ok(done);
            assert.equal(done.agent?.scratch, true);
            await tenant.runWithTenant('other', async () => assert.equal((await appDb.get('SELECT label FROM assistant_items WHERE id=1')).label, 'other before'));
        } else done = await response.json();
        assert.match(done.reply, /已修改并回读核对/);
        await tenant.runWithTenant(id, async () => {
            assert.equal((await appDb.get('SELECT label FROM assistant_items WHERE id=1')).label, 'changed');
            const history = await chat.listMessages(done.sessionId, { owner: `admin-${id}` });
            assert.equal(history[1].events.filter(event => event.type === 'tool_result').length, calls.length);
        });
    }

    let plainCalls = 0;
    provider.createClient = () => ({ generateChat: async options => {
        plainCalls++;
        assert.match(options.systemInstruction, /你没有修改业务数据的权限/);
        return { text: '当前对话只读' };
    }, generateText: async () => assert.fail('read-only paths must not receive database write tools') });
    assert.equal((await request('viewer-default', { persist: false, readOnly: false })).status, 200);
    assert.equal((await request('admin-default', { persist: false, agent: 'page-assistant' })).status, 200);
    assert.equal(plainCalls, 2);

    await tenant.runWithTenant('default', async () => {
        require('../backend/routes/db');
        const db = pool.getConnection('report.db', 'report');
        const insert = (id, timestamp, expiringTickets) => new Promise((resolve, reject) => {
            db.run('INSERT INTO ReportSnapshots (snapshot_id, month, created_at, raw_data_json) VALUES (?, 11, ?, ?)',
                [id, timestamp, JSON.stringify({ timestamp, expiringTickets })], error => error ? reject(error) : resolve());
        });
        await insert('old-followup-snapshot', '2026-11-20T00:00:00Z', [
            { collection: 'risk', data: { risk_id: 'old-risk-id' } },
            ...['RECT-A', 'RECT-B', 'RECT-C', 'RECT-D'].map((task_id, index) => ({
                collection: 'rectification', deadline: index === 3 ? '2026-11-25' : '2026-11-21',
                data: { task_id, sr_num: 'not-the-task', task_status: 'Checking', network_name: 'East',
                    task_create_time: '2026-11-01', product_line_name: 'Access', task_title: 'Inspect site',
                    description: 'password=do-not-share', token: 'never-share', fullname: index === 2 ? 'Other Owner' : 'Owner One 00123456' }
            }))
        ]);
        await insert('latest-followup-snapshot', '2026-11-17T00:00:00Z', [
            { collection: 'special', deadline: '2026-11-18T10:30:00Z', _slaDays: 2, data: { risk_id: 'CPT-1', cur_assignee: 'Owner A' } },
            { collection: 'rectification', _slaDays: 1, data: { '问题编号': 'RECT-2', '责任人': 'Owner B' } },
            { collection: 'risk', deadline: '2026-11-16T00:00:00Z', _slaDays: -1, data: { risk_id: 'RISK-3', current_handler_name: 'Owner C' } }
        ]);
    });
    const followupService = require('../backend/models/ai-report-analysis-service');
    const followups = await tenant.runWithTenant('default', () => followupService.getLatestSnapshotFollowups({
        now: Date.parse('2026-11-17T12:00:00Z')
    }));
    assert.equal(followups.snapshot.id, 'latest-followup-snapshot');
    assert.deepEqual(followups.items.map(item => [item.id, item.owner, item.status]), [
        ['CPT-1', 'Owner A', 'upcoming'], ['RISK-3', 'Owner C', 'overdue'], ['RECT-2', 'Owner B', 'unknown']
    ]);
    assert.equal(followups.dueWithin3Days, 1);
    assert.equal(followups.overdue, 1);
    assert.equal(followups.items[2].daysAtSnapshot, 1);
    assert.equal(followups.items[2].dueDate, null);

    const followupPrompt = '看看本月未达标指标，以及最新入库快照有哪些 CPT 风险和整改工单临期。请先拟催办。';
    provider.createClient = () => ({
        generateText: async () => assert.fail('the tour example should not receive database exploration tools'),
        generateChat: async options => {
            assert.match(options.systemInstruction, /本轮是新手引导的只读演示/);
            assert.match(options.systemInstruction, /最新已入库催办快照/);
            assert.match(options.systemInstruction, /CPT-1.*Owner A.*2026-11-18T10:30:00Z/);
            assert.doesNotMatch(options.systemInstruction, /old-risk-id/);
            return { text: '已根据快照拟好草稿。' };
        }
    });
    const example = await request('admin-default', {
        persist: false, tourReportExample: true, messages: [{ role: 'user', content: followupPrompt }]
    });
    assert.equal(example.status, 200);
    assert.match((await example.json()).reply, /已根据快照/);
    assert.equal((await tenant.runWithTenant('other', () => followupService.getLatestSnapshotFollowups())).available, false);

    const question = 'Owner One的那单整改单号多少';
    const message = { role: 'user', content: '2 单一天内到期 [expedite:1:' + Date.parse('2026-11-20T12:00:00Z') + ':1]' };
    const lookup = followupService.snapshotLookup(question, [message]);
    const read = (options, id = 'default') => tenant.runWithTenant(id, () => followupService.getLatestSnapshotFollowups(options));
    assert.deepEqual((await read(lookup)).items.map(item => item.id), ['RECT-A', 'RECT-B']);
    assert.equal((await read({ ...lookup, query: 'Unknown User的那单整改单号多少' })).total, 0);
    assert.equal((await read({ ...lookup, query: 'Owner One的那单2026-11-25到期的整改单号' })).total, 0);
    assert.equal((await read(lookup, 'other')).available, false);
    assert.equal((await read({ reminder: { ...lookup.reminder, rowId: 9999 } })).available, false);
    assert.deepEqual((await read(followupService.snapshotLookup(message.content))).items.map(item => item.id), [null, null, null]);
    assert.ok(followupService.snapshotLookup('单号呢？', [message]).reminder);
    assert.equal(followupService.snapshotLookup('订单号是多少'), null);
    const history = [message, { role: 'user', content: question }, { role: 'model', content: 'RECT-A、RECT-B' }];
    const details = await read(followupService.snapshotLookup('处理到哪一步了？哪个网络？', history));
    assert.deepEqual(details.items.map(item => item.id), ['RECT-A', 'RECT-B']);
    assert.deepEqual(details.items[0].fields, { task_status: 'Checking', network_name: 'East' });
    const single = await read(followupService.snapshotLookup('RECT-B 的全部字段', history));
    assert.deepEqual(single.items.map(item => item.id), ['RECT-B']);
    assert.equal(single.items[0].fields.task_title, 'Inspect site');
    assert.equal(single.items[0].fields.task_create_time, '2026-11-01');
    assert.equal(single.items[0].fields.product_line_name, 'Access');
    assert.doesNotMatch(JSON.stringify(single), /do-not-share|never-share/);
    assert.deepEqual((await read(followupService.snapshotLookup('优先级呢？', history))).items[0].fields, {});
    for (const agent of ['page-assistant', 'dragon-claw-home']) {
        const check = async options => {
            assert.match(options.systemInstruction, /RECT-A.*Checking.*East.*RECT-B/);
            assert.doesNotMatch(options.systemInstruction, /RECT-C|RECT-D|not-the-task/);
            return { text: 'RECT-A、RECT-B', toolCalls: [] };
        };
        provider.createClient = () => ({ model: 'mock', generateChat: check, generateText: check });
        const reply = await request('admin-default', { agent, persist: false, messages: [
            message, { role: 'model', content: '整改即将到期' }, { role: 'user', content: question + '，状态和网络呢？' }
        ] });
        assert.equal(reply.status, 200);
        assert.match((await reply.json()).reply, /RECT-A/);
    }

    // 不写 @：普通对话和已选 Downloads 目录的 full 工作区都自动加载脚本流程并真正复制入库。
    await appDb.run('CREATE TABLE uiv_scripts (id TEXT PRIMARY KEY, name TEXT, category TEXT, url TEXT, payload_json TEXT, updated_at TEXT)');
    await require('../backend/models/uiv-categories-repository').addCategory('PBI');
    const sourceScript = { id: 'pbi-source', name: 'PBI示例', url: 'https://example.com/data', category: 'PBI',
        payload: '{}', code: 'return 1;', consoleCode: 'return 1;' };
    await appDb.run('INSERT INTO uiv_scripts VALUES (?, ?, ?, ?, ?, ?)', [sourceScript.id, sourceScript.name, sourceScript.category, sourceScript.url, JSON.stringify(sourceScript), 'before']);
    const workspaceRoot = fs.mkdtempSync(path.join(sandbox, 'Downloads-'));
    for (const withWorkspace of [false, true]) {
        let step = 0;
        let nudged = false;
        let newId;
        provider.createClient = () => ({ model: 'mock', generateText: async options => {
            assert.match(options.systemInstruction, /### @script-data/);
            assert.ok(options.tools.some(tool => tool.name === 'save_uiv_script'));
            if (!nudged) {
                nudged = true;
                return { text: '我已检查结构，可以直接写入。' };
            }
            if (step++ === 0) return { toolCalls: [{ id: 'read-source', name: 'read_uiv_script', args: { id: sourceScript.id } }] };
            if (step === 2) {
                const source = JSON.parse(options.messages.at(-1).toolResults[0].content);
                return { toolCalls: [{ id: 'save-clone', name: 'save_uiv_script', args: { action: 'clone', sourceId: sourceScript.id,
                    expectedRevision: source.revision, changes: JSON.stringify({ name: withWorkspace ? 'PBI目录副本' : 'PBI普通副本' }) } }] };
            }
            if (step === 3) {
                const result = JSON.parse(options.messages.at(-1).toolResults[0].content);
                assert.equal(result.committed && result.verified, true);
                newId = result.id;
                return { toolCalls: [{ id: 'read-clone', name: 'read_uiv_script', args: { id: newId } }] };
            }
            assert.equal(JSON.parse(options.messages.at(-1).toolResults[0].content).id, newId);
            return { text: '副本已保存并核对。' };
        } });
        const copied = await request('admin-default', { stream: true,
            messages: [{ role: 'user', content: '复制 PBI示例 抓取脚本为一个新副本' }],
            ...(withWorkspace ? { workspace: { root: workspaceRoot, agentSessionId: 'script-workspace-test', permissionMode: 'full' } } : {}) });
        // 普通对话（自动模式）保存抓取脚本要先确认：读流时看到审批卡就点允许；完全访问的工作区不弹卡
        const events = [];
        const reader = copied.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop();
            for (const line of lines.filter(Boolean)) {
                const event = JSON.parse(line);
                events.push(event);
                if (event.type === 'approval') require('../backend/models/agent-run-manager').resolveApproval(event.id, 'allow', { username: 'admin-default', role: 'admin' }, 'default');
            }
        }
        if (buffer.trim()) events.push(JSON.parse(buffer));
        assert.ok(events.find(event => event.type === 'start').skills.some(skill => skill.id === 'script-data'));
        assert.match(events.find(event => event.type === 'done')?.reply || JSON.stringify(events), /副本已保存并核对/);
        assert.equal(events.filter(event => event.type === 'approval').length, withWorkspace ? 0 : 1);
        assert.ok(await appDb.get('SELECT id FROM uiv_scripts WHERE id = ?', [newId]));
        if (!withWorkspace) {
            const done = events.find(event => event.type === 'done');
            let correctionStep = 0;
            provider.createClient = () => ({ model: 'mock', generateText: async options => {
                assert.match(options.systemInstruction, /### @script-data/, 'server history selects the Skill even when the client sends no context or chips');
                if (correctionStep++ === 0) return { text: '已还原地区参数，脚本现已就绪。' };
                if (correctionStep === 2) return { toolCalls: [{ id: 'verify-correction', name: 'read_uiv_script', args: { id: newId } }] };
                assert.equal(JSON.parse(options.messages.at(-1).toolResults[0].content).id, newId);
                return { text: '已核对数据库当前状态，本轮没有修改。' };
            } });
            const correction = await request('admin-default', { sessionId: done.sessionId,
                messages: [{ role: 'user', content: '地区部不用改，你再试一次' }] });
            assert.equal(correction.status, 200);
            assert.match((await correction.json()).reply, /本轮没有修改/);
            assert.equal(correctionStep, 3, 'an unsupported success claim is followed by a real read before the final answer');
        }
    }

    // 服务层也拒绝把无目录普通对话当成服务器任意文件访问入口。
    await assert.rejects(database.schema({ readOnly: false }, { database: 'local:/tmp/unselected.db' }), /先选择工作目录/);
    await assert.rejects(agent.runTurn({ ctx: { readOnly: true } }), /仅对管理员/);
    const denied = await agent.runTurn({ ctx: { readOnly: false }, systemInstruction: '', messages: [{ role: 'user', content: 'test' }], client: {
        generateText: async options => options.messages.at(-1).role === 'user'
            ? { toolCalls: [{ id: 'bad', name: 'write_file', args: { path: path.join(sandbox, 'must-not-exist'), content: 'bad' } }] }
            : (assert.equal(options.messages.at(-1).toolResults[0].isError, true), { text: '工具不可用' })
    } });
    assert.equal(denied.toolLog[0].ok, false);
    assert.equal(fs.existsSync(path.join(sandbox, 'must-not-exist')), false);
});

test('unsupported models report unavailable tools and aborts stop before provider calls', async () => {
    const result = await agent.runTurn({ ctx: { readOnly: false }, messages: [{ role: 'user', content: '修改数据' }], systemInstruction: '', client: {
        generateText: async () => { throw Object.assign(new Error('unsupported'), { code: 'AI_TOOLS_UNSUPPORTED' }); },
        generateChat: async options => {
            assert.match(options.systemInstruction, /本轮无法读取或修改数据库/);
            return { text: '请切换支持工具调用的模型' };
        }
    } });
    assert.equal(result.toolsUnsupported, true);
    assert.deepEqual(result.toolLog, []);
    await assert.rejects(agent.runTurn({ ctx: { readOnly: false }, systemInstruction: '', messages: [], signal: AbortSignal.abort(), client: {
        generateText: async () => assert.fail('aborted turn must not call provider')
    } }), { name: 'AbortError' });
});

test('database chat does not preload skill-specific tools (finance_/ppo_) before the skill is loaded', async () => {
    let names = null;
    await agent.runTurn({ ctx: { readOnly: false }, messages: [{ role: 'user', content: '查本月未达标指标并拟催办草稿' }], systemInstruction: '', client: {
        generateText: async options => { names = (options.tools || []).map(tool => tool.name); return { text: '好的', toolCalls: [] }; }
    } });
    assert.ok(names && names.includes('list_databases'), 'database tools stay available');
    assert.equal(names.filter(name => /^(finance_|ppo_|ppo-)/.test(name)).length, 0, 'skill tools only arrive via load_skill / skill selection');
});
