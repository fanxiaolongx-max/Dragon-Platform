const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'telegram-channel-')));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');
process.env.OPENCLAW_STATE_DIR = path.join(sandbox, 'openclaw');

const aiCalls = [];
const aiRoutePath = require.resolve('../backend/routes/ai');
require.cache[aiRoutePath] = {
    id: aiRoutePath, filename: aiRoutePath, loaded: true,
    exports: {
        handleChatRequest: async (req, res) => {
            aiCalls.push({ user: req.user, body: req.body, channelTurn: req.channelTurn });
            res.write(`${JSON.stringify({ type: 'done', reply: '**你好** `a<b`' })}\n`);
            res.end();
        }
    }
};

const TOKENS = { alpha_bot: '10001:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', beta_bot: '10002:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB' };
const OWNER = 555000111;
const fake = { queues: {}, sent: [], offsets: [], names: [], conflict: false, rejectHtml: false };
const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', async () => {
        const [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(req.url);
        const body = raw ? JSON.parse(raw) : {};
        const username = Object.keys(TOKENS).find(name => TOKENS[name] === token);
        const reply = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
        if (!username) return reply(401, { ok: false, error_code: 401, description: 'Unauthorized' });
        if (method === 'getMe') return reply(200, { ok: true, result: { id: Number(token.split(':')[0]), username, first_name: `名字-${username}` } });
        if (method === 'getUpdates') {
            if (fake.conflict) return reply(409, { ok: false, error_code: 409, description: 'Conflict: terminated by other getUpdates request' });
            fake.offsets.push([username, body.offset || 0]);
            const queue = fake.queues[username] || [];
            if (!queue.length) await new Promise(resolve => setTimeout(resolve, 25));
            return reply(200, { ok: true, result: queue.splice(0) });
        }
        if (method === 'sendMessage') {
            if (fake.rejectHtml && body.parse_mode) return reply(400, { ok: false, error_code: 400, description: "Bad Request: can't parse entities" });
            fake.sent.push({ username, ...body });
        }
        if (method === 'setMyName') fake.names.push([username, body.name]);
        return reply(200, { ok: true, result: true });
    });
});

const { runWithTenant } = require('../backend/models/tenant-context');
const appDb = require('../backend/models/app-db');
const welinkNetwork = require('../backend/models/channels/welink-network');
const client = require('../backend/models/channels/telegram-client');
const configRepo = require('../backend/models/channels/telegram-config-repository');
const targetsRepo = require('../backend/models/channels/channel-targets-repository');
const service = require('../backend/models/channels/telegram-bridge-service');
const bridge = require('../backend/models/channels/dragon-claw-channel-bridge');
const channels = require('../backend/models/channels');

const inTenant = fn => runWithTenant('default', fn);
async function waitFor(check, timeout = 5000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
    throw new Error('waitFor timeout');
}
let updateId = 100;
function deliver(username, message) {
    updateId += 1;
    (fake.queues[username] ||= []).push({ update_id: updateId, message: { message_id: updateId, from: { id: OWNER, first_name: '测试', last_name: '用户' }, chat: { id: OWNER, type: 'private' }, ...message } });
}

test.before(async () => {
    welinkNetwork.setOverridesForTest({ isTelegramDisabled: async () => ({ disabled: false, intranet: false }) });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.TELEGRAM_API_BASE = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
    welinkNetwork.setOverridesForTest({});
    await service.stopAll();
    server.closeAllConnections();
    server.close();
    await appDb.closeDatabase();
    fs.rmSync(sandbox, { recursive: true, force: true });
});

test('格式转换：转义、代码块、表格、站内链接，长文切分时代码块保持成对', () => {
    assert.equal(client.toTelegramHtml('# 标题\n**粗** `a<b` [站内](/x) [外链](https://a.com/?a=1&b=2)'), '<b>标题</b>\n<b>粗</b> <code>a&lt;b</code> 站内 <a href="https://a.com/?a=1&amp;b=2">外链</a>');
    assert.equal(client.toTelegramHtml('| 甲 | 乙 |\n| --- | --- |\n| 1 | <2> |'), '<pre>甲 | 乙\n1 | &lt;2&gt;</pre>');
    const chunks = client.chunkMarkdown(`\`\`\`\n${'x\n'.repeat(3000)}\`\`\``);
    assert.ok(chunks.length > 1);
    chunks.forEach(chunk => assert.equal(chunk.match(/```/g).length % 2, 0));
});

test('从 OpenClaw 导入多个 Bot：默认只有机主能用，令牌不对外返回', async () => {
    fs.mkdirSync(process.env.OPENCLAW_STATE_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.OPENCLAW_STATE_DIR, 'openclaw.json'), JSON.stringify({ channels: { telegram: { botToken: TOKENS.alpha_bot, accounts: { default: { botToken: TOKENS.alpha_bot }, b: { botToken: TOKENS.beta_bot } } } } }));
    const result = await inTenant(() => service.importFromOpenClaw());
    assert.deepEqual(result.added.map(bot => bot.username), ['alpha_bot', 'beta_bot']);
    assert.equal(result.status.runtime.state, 'idle', 'the channel starts disabled');
    const pub = await inTenant(() => configRepo.getPublicConfig());
    assert.equal(pub.access.users.mode, 'whitelist');
    for (const token of Object.values(TOKENS)) assert.ok(!JSON.stringify([result, pub]).includes(token));
    await assert.rejects(inTenant(() => configRepo.saveConfig({ ownerUserId: '@someone' })), /纯数字/);
    const saved = await inTenant(() => configRepo.saveConfig({ ownerUserId: String(OWNER), enabled: true }));
    assert.deepEqual(saved.access.users.whitelist, [], 'expanded ids are not written back');
    const runtime = await inTenant(() => configRepo.getConfig());
    assert.ok(runtime.access.users.whitelist.includes(`beta_bot.${OWNER}`));
    await inTenant(() => service.applyConfig());
    await waitFor(async () => (await service.getStatus('default')).bots.every(bot => bot.state === 'ready'));
});

test('同一个人和两个 Bot 的对话互相独立，机主有完全权限', async () => {
    deliver('alpha_bot', { text: '帮我看看' });
    deliver('beta_bot', { text: '另一件事' });
    await waitFor(() => fake.sent.length === 2);
    assert.deepEqual(fake.sent.map(item => item.username).sort(), ['alpha_bot', 'beta_bot']);
    assert.equal(fake.sent[0].text, '<b>你好</b> <code>a&lt;b</code>');
    assert.equal(fake.sent[0].chat_id, OWNER);
    assert.equal(new Set(aiCalls.map(call => call.user.username)).size, 2);
    assert.ok(aiCalls.every(call => call.channelTurn.isSuperAdmin && call.channelTurn.actorName === '测试 用户'));
    const targets = await inTenant(() => targetsRepo.listTargets('telegram', { pushableOnly: true }));
    assert.deepEqual(targets.map(item => item.name).sort(), ['名字-alpha_bot · 测试 用户', '名字-beta_bot · 测试 用户']);
    await waitFor(() => fake.offsets.some(([name, offset]) => name === 'beta_bot' && offset === updateId + 1));
});

test('陌生人不回复也不调用模型；群里没有 @Bot 的消息忽略', async () => {
    fake.sent.length = 0; aiCalls.length = 0;
    deliver('alpha_bot', { text: '你好', from: { id: 999, first_name: '陌生人' }, chat: { id: 999, type: 'private' } });
    const group = { id: -100777, type: 'supergroup', title: '测试群' };
    deliver('alpha_bot', { text: '大家好', chat: group });
    deliver('alpha_bot', { text: '@alpha_bot2 你来', chat: group });
    deliver('alpha_bot', { text: '@alpha_bot 总结一下', chat: group });
    await waitFor(() => fake.sent.length === 1);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(fake.sent.length, 1);
    assert.equal(fake.sent[0].chat_id, group.id);
    assert.equal(fake.sent[0].reply_parameters.message_id, updateId);
    assert.equal(aiCalls.length, 1);
    assert.equal(aiCalls[0].body.messages[0].content, '总结一下');
    assert.equal(aiCalls[0].channelTurn.isSuperAdmin, false, 'no host access in groups');
    assert.equal(await inTenant(() => bridge.isSuperAdminUser('telegram', 'alpha_bot.999')), false);
    assert.equal(await inTenant(() => bridge.isSuperAdminUser('telegram', `alpha_bot.${OWNER}`)), true);
});

test('推送走对应的 Bot，名单外的人不能推；格式被拒时退回纯文本', async () => {
    fake.sent.length = 0;
    fake.rejectHtml = true;
    const result = await inTenant(() => channels.push({ channel: 'telegram', text: '**告警**', targets: [{ kind: 'user', id: `beta_bot.${OWNER}` }, { kind: 'group', id: 'alpha_bot.-100777' }, { kind: 'user', id: 'alpha_bot.999' }] }));
    fake.rejectHtml = false;
    assert.equal(result.sent, 2);
    assert.match(result.results[2].error, /白名单/);
    assert.deepEqual(fake.sent.map(item => [item.username, String(item.chat_id), item.text]), [['beta_bot', String(OWNER), '**告警**'], ['alpha_bot', '-100777', '**告警**']]);
});

test('改名同步到 Telegram；移除一个 Bot 不影响另一个；被占用时说明原因', async () => {
    await inTenant(() => service.renameBot('10001', '助手 1号'));
    assert.deepEqual(fake.names, [['alpha_bot', '助手 1号']]);
    const removed = await inTenant(() => service.removeBot('10002'));
    assert.deepEqual(removed.status.bots.map(bot => [bot.name, bot.state]), [['助手 1号', 'ready']]);
    await assert.rejects(inTenant(() => service.addBot('bad')), /令牌格式不对/);
    await assert.rejects(inTenant(() => service.addBot('10009:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC')), error => /令牌无效/.test(error.message) && !error.message.includes('CCCC'));
    fake.conflict = true;
    await waitFor(async () => /另一个程序/.test((await service.getStatus('default')).runtime.failureReason || ''));
});

test('华为内网环境自动禁用 Telegram：状态锁定、拒绝连接/加Bot/推送并断开现有轮询', async () => {
    fake.conflict = false;
    welinkNetwork.setOverridesForTest({
        isTelegramDisabled: async () => ({
            disabled: true,
            intranet: true,
            reason: 'INTRANET_DISABLED',
            hint: '华为内网环境无法访问 Telegram 外网服务（api.telegram.org），Telegram 助理已自动停用。'
        })
    });
    try {
        const stopped = await inTenant(() => service.applyConfig());
        assert.equal(stopped.disabledByIntranet, true);
        assert.equal(stopped.enabled, false);
        assert.equal(stopped.connected, false);
        assert.equal(stopped.runtime.state, 'idle');
        await assert.rejects(inTenant(() => service.connect()), err => err.code === 'TELEGRAM_DISABLED_ON_INTRANET');
        await assert.rejects(inTenant(() => service.addBot(TOKENS.alpha_bot)), err => err.code === 'TELEGRAM_DISABLED_ON_INTRANET');
        await assert.rejects(inTenant(() => channels.push({ channel: 'telegram', text: 'hi', targets: [{ kind: 'user', id: `beta_bot.${OWNER}` }] })), err => err.code === 'TELEGRAM_DISABLED_ON_INTRANET');
        const tested = await inTenant(() => service.testConnection());
        assert.equal(tested.ok, false);
        assert.equal(tested.steps[0].key, 'intranet');
    } finally {
        welinkNetwork.setOverridesForTest({ isTelegramDisabled: async () => ({ disabled: false, intranet: false }) });
    }
});
