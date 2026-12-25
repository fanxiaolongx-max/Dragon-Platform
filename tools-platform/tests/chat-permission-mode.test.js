const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-permission-mode-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');

const express = require('../backend/node_modules/express');
const auth = require('../backend/middleware/auth');
const { tenantMiddleware } = require('../backend/models/tenant-context');
const authSessions = require('../backend/models/auth-sessions-repository');
const settings = require('../backend/models/ai-settings-repository');
const provider = require('../backend/models/ai-provider-client');
const browser = require('../backend/models/agent-browser');
const manager = require('../backend/models/agent-run-manager');
const memory = require('../backend/models/agent-approval-memory');
const chat = require('../backend/models/ai-chat-repository');
const access = require('../backend/models/agent-workspace-access');
const pool = require('../backend/models/tenant-sqlite-pool');
const appDb = require('../backend/models/app-db');
const platformDb = require('../backend/models/platform-db');
const router = require('../backend/routes/ai');

const user = { username: 'admin', role: 'admin' };

test('a chat without a folder follows the chosen permission mode and keeps "do not ask again" across restarts', async t => {
    const stubs = [[settings, 'getRuntimeSettings', async () => ({ hasApiKey: true, keyLooksValid: true, model: 'mock', maxOutputTokens: 2048 })],
        [settings, 'getRedactionSecrets', async () => []], [access, 'isAgentWorkspaceAllowed', () => true],
        [browser, 'available', () => ({ kind: 'server', label: 'Chrome' })], [browser, 'preview', async (_ctx, _name, args) => ({ path: args.url })]]
        .map(([target, name, value]) => { const old = target[name]; target[name] = value; return () => { target[name] = old; }; });
    const oldExecute = browser.execute;
    const oldClient = provider.createClient;
    const opened = [];
    browser.execute = async (_ctx, _name, args) => { opened.push(args.url); return { content: 'ok', summary: 'ok' }; };
    let calls = [];
    provider.createClient = () => ({ model: 'mock', async generateText(options) {
        if (!Array.isArray(options.tools)) return { text: '标题' };
        const toolCalls = calls.splice(0).map((call, index) => ({ id: `c${Date.now()}${index}`, ...call }));
        if (!toolCalls.length) options.onDelta?.('完成');
        return { text: toolCalls.length ? '' : '完成', toolCalls };
    } });
    const app = express();
    app.use(express.json());
    app.use('/api', auth.checkAuth, tenantMiddleware);
    app.use('/api/ai', router);
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(async () => {
        stubs.forEach(restore => restore());
        browser.execute = oldExecute; provider.createClient = oldClient;
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await pool.closeAll(); await appDb.closeDatabase(); await platformDb.closeDatabase();
        fs.rmSync(sandbox, { recursive: true, force: true });
    });
    await authSessions.saveSession('admin-token', 'admin', 'admin', Date.now() + 60000, 'default');

    let sessionId = '';
    async function ask(toolCalls, permissionMode, answer) {
        calls = toolCalls;
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/ai/chat`, { method: 'POST',
            headers: { Authorization: 'Bearer admin-token', 'Content-Type': 'application/json' },
            body: JSON.stringify({ agent: 'dragon-claw-home', pageTitle: 'Dragon Claw · 首页', pagePath: '/', stream: true, ...(sessionId ? { sessionId } : {}),
                ...(permissionMode ? { permissionMode } : {}), messages: [{ role: 'user', content: '打开网页' }] }) });
        assert.equal(response.status, 200);
        const prompts = [];
        let buffer = '';
        const decoder = new TextDecoder();
        for await (const chunk of response.body) {
            buffer += decoder.decode(chunk, { stream: true });
            const lines = buffer.split('\n'); buffer = lines.pop();
            for (const line of lines.filter(Boolean)) {
                const event = JSON.parse(line);
                if (event.sessionId) sessionId = event.sessionId;
                if (event.type === 'approval') { prompts.push(event.tool); manager.resolveApproval(event.id, answer || 'deny', user, 'default'); }
            }
        }
        return prompts;
    }
    const visit = url => ({ name: 'browser_navigate', args: { url } });
    const session = () => manager.existingScratchSession({ user, tenantId: 'default', chatSessionId: sessionId });
    const restart = () => manager._internal.sessions.delete(session().id);

    assert.deepEqual(await ask([visit('https://www.baidu.com/')], 'ask', 'always'), ['browser_navigate']);
    assert.deepEqual(await ask([visit('https://www.baidu.com/s?wd=1')], 'ask'), [], 'same site, same chat');
    restart();
    assert.deepEqual(await ask([visit('https://www.baidu.com/s?wd=2')], 'ask'), [], 'remembered after a restart');
    assert.deepEqual(await ask([visit('https://example.com/')], 'ask'), ['browser_navigate'], 'another site still asks');

    assert.deepEqual(await ask([visit('https://example.com/')], 'full'), [], 'full access does not ask');
    assert.deepEqual(await ask([{ name: 'run_command', args: { command: 'pm2 restart nothing-here' } }], 'full'), ['run_command'], 'danger categories still ask');
    assert.deepEqual(await ask([visit('https://example.org/')], 'ask'), ['browser_navigate'], 'switching back asks again');

    // 设备问过一轮后在网页里继续：以网页选的模式为准
    manager.applyDeviceAccess(session(), true);
    assert.deepEqual(await ask([visit('https://example.org/')], 'full'), []);
    manager.applyDeviceAccess(session(), true);
    assert.deepEqual(await ask([visit('https://example.org/')], 'ask'), ['browser_navigate']);
    assert.equal(opened.filter(url => url.includes('example.org')).length, 1, 'denied pages never open');

    // 只属于这个对话；删除对话后不留记录
    const root = session().root;
    const remembered = async (owner, id) => { const probe = { owner, root, alwaysAllow: new Set() }; await memory.restore(probe, id); return [...probe.alwaysAllow]; };
    assert.deepEqual(await remembered('default::admin', sessionId), ['browser_navigate@www.baidu.com']);
    assert.deepEqual(await remembered('default::admin', 'another-chat'), []);
    assert.deepEqual(await remembered('default::bob', sessionId), []);
    await chat.deleteSession(sessionId, { owner: 'admin' });
    assert.deepEqual(await remembered('default::admin', sessionId), []);
});
