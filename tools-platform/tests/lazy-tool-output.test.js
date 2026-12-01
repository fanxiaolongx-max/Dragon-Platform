// 历史消息里的大段工具输出只带大小，展开时按需取；JSON 大响应按 gzip 压缩。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');

const sandbox = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'dragon-claw-lazy-output-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');
const express = require('../backend/node_modules/express');
const auth = require('../backend/middleware/auth');
const jsonGzip = require('../backend/middleware/json-gzip');
const { tenantMiddleware } = require('../backend/models/tenant-context');
const authSessions = require('../backend/models/auth-sessions-repository');
const chat = require('../backend/models/ai-chat-repository');
const pool = require('../backend/models/tenant-sqlite-pool');
const appDb = require('../backend/models/app-db');
const platformDb = require('../backend/models/platform-db');

test('history lists carry output sizes and the full output is fetched on demand, gzipped when large', async t => {
    const app = express();
    app.use(express.json());
    app.use('/api', jsonGzip());
    app.use('/api', auth.checkAuth, tenantMiddleware);
    const serverSource = fs.readFileSync(path.join(__dirname, '../backend/server.js'), 'utf8');
    const begin = serverSource.indexOf("app.use('/api', (req, res, next) => {");
    const end = serverSource.indexOf('\n});', begin) + 4;
    vm.runInNewContext(serverSource.slice(begin, end), { app, requireAdmin: auth.requireAdmin });
    app.use('/api/ai', require('../backend/routes/ai'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(async () => {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await pool.closeAll();
        await appDb.closeDatabase();
        await platformDb.closeDatabase();
        try { fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* 临时目录由系统清理 */ }
    });
    for (const user of ['alice', 'bob']) await authSessions.saveSession(`tok-${user}`, user, 'viewer', Date.now() + 60000, 'default');
    const big = 'line of command output\n'.repeat(400);
    const sessionId = await chat.addMessage({ owner: 'alice', pagePath: '/', role: 'user', content: '跑一下命令' });
    await chat.addMessage({
        sessionId, owner: 'alice', pagePath: '/', role: 'model', content: '跑完了',
        events: [
            { type: 'tool_start', callId: 'c1', tool: 'run_command', args: { command: 'ls' } },
            { type: 'tool_result', callId: 'c1', tool: 'run_command', ok: true, summary: '400 行', output: big },
            { type: 'tool_start', callId: 'c2', tool: 'run_command', args: { command: 'pwd' } },
            { type: 'tool_result', callId: 'c2', tool: 'run_command', ok: true, summary: '1 行', output: '/tmp' }
        ]
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const get = (url, user = 'alice') => fetch(`${base}${url}`, { headers: { Authorization: `Bearer tok-${user}` } });

    const page = await (await get(`/api/ai/sessions/${sessionId}/messages?limit=30`)).json();
    const results = page.items[1].events.filter(event => event.type === 'tool_result');
    assert.equal(results[0].output, undefined, 'large output is not inlined');
    assert.equal(results[0].outputSize, big.length);
    assert.match(results[0].outputUrl, /\/tool-output\/c1$/);
    assert.equal(results[1].output, '/tmp', 'short output stays inline');

    const full = await get(results[0].outputUrl);
    assert.equal(full.status, 200);
    assert.equal((await full.json()).output, big);
    assert.equal((await get(results[0].outputUrl, 'bob')).status, 403, 'other accounts cannot read it');
    assert.equal((await get(`/api/ai/sessions/${sessionId}/messages/nope/tool-output/c1`)).status, 404);

    // 显式要 gzip 时，大响应带 Content-Encoding；解压后内容一致
    const raw = await new Promise((resolve, reject) => {
        require('node:http').get(`${base}${results[0].outputUrl}`, { headers: { Authorization: 'Bearer tok-alice', 'Accept-Encoding': 'gzip' } }, res => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve({ encoding: res.headers['content-encoding'], body: Buffer.concat(chunks) }));
        }).on('error', reject);
    });
    assert.equal(raw.encoding, 'gzip');
    assert.equal(JSON.parse(zlib.gunzipSync(raw.body).toString('utf8')).output, big);
});
