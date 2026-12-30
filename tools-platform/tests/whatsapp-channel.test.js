const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-channel-')));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');

const aiCalls = [];
const aiRoutePath = require.resolve('../backend/routes/ai');
require.cache[aiRoutePath] = {
    id: aiRoutePath,
    filename: aiRoutePath,
    loaded: true,
    exports: {
        handleChatRequest: async (req, res) => {
            aiCalls.push({ user: req.user, body: req.body, channelTurn: req.channelTurn });
            res.write(`${JSON.stringify({ type: 'done', reply: '**收到** `ok`' })}\n`);
            res.end();
        }
    }
};

const { runWithTenant } = require('../backend/models/tenant-context');
const appDb = require('../backend/models/app-db');
const welinkNetwork = require('../backend/models/channels/welink-network');
const waClient = require('../backend/models/channels/whatsapp-client');
const configRepo = require('../backend/models/channels/whatsapp-config-repository');
const targetsRepo = require('../backend/models/channels/channel-targets-repository');
const service = require('../backend/models/channels/whatsapp-bridge-service');
const bridge = require('../backend/models/channels/dragon-claw-channel-bridge');
const channels = require('../backend/models/channels');

const OWNER_PHONE = '8613800138000';
const OWNER_JID = `${OWNER_PHONE}@s.whatsapp.net`;
const OWNER_LID = '998877665544@lid';
const FRIEND_PHONE = '8613900139000';
const FRIEND_JID = `${FRIEND_PHONE}@s.whatsapp.net`;
const STRANGER_PHONE = '8613700137000';
const STRANGER_JID = `${STRANGER_PHONE}@s.whatsapp.net`;
const GROUP_JID = '120363012345678901@g.us';

const inTenant = fn => runWithTenant('default', fn);

async function waitFor(check, timeout = 5000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
        if (await check()) return;
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('waitFor timeout');
}

function createFakeSocketHarness() {
    const sent = [];
    const presences = [];
    const sockets = [];
    let msgSeq = 0;

    const factory = async ({ authDir, onConnectionUpdate, onMessagesUpsert }) => {
        fs.mkdirSync(authDir, { recursive: true });
        const sock = {
            user: { id: `${OWNER_PHONE}:12@s.whatsapp.net`, lid: `${OWNER_LID.split('@')[0]}:12@lid`, name: '机主测试' },
            async sendMessage(jid, content, options) {
                msgSeq += 1;
                const id = `BOT_MSG_${msgSeq}`;
                sent.push({ jid, text: content?.text || '', quotedId: options?.quoted?.key?.id || '' });
                return { key: { id, remoteJid: jid, fromMe: true } };
            },
            async sendPresenceUpdate(state, jid) {
                presences.push({ state, jid });
            },
            async groupMetadata(jid) {
                return { id: jid, subject: '测试工作群' };
            },
            async requestPairingCode(phone) {
                return `ABCD${String(phone).slice(-4)}`;
            },
            async logout() {}
        };
        const record = {
            sock,
            authDir,
            closed: false,
            emitConnection(update) {
                return onConnectionUpdate?.(update, { loggedOut: 401, restartRequired: 515, connectionReplaced: 440 });
            },
            emitMessages(messages, type = 'notify') {
                return onMessagesUpsert?.({ messages, type });
            },
            saveCreds() {
                fs.writeFileSync(path.join(authDir, 'creds.json'), JSON.stringify({ registered: true, me: sock.user }));
            },
            close() { this.closed = true; }
        };
        sockets.push(record);
        return record;
    };

    return { sent, presences, sockets, factory };
}

test.before(() => {
    welinkNetwork.setOverridesForTest({
        isWeixinDisabled: async () => ({ disabled: false, intranet: false }),
        isTelegramDisabled: async () => ({ disabled: false, intranet: false }),
        isWhatsappDisabled: async () => ({ disabled: false, intranet: false })
    });
});

test.after(async () => {
    welinkNetwork.setOverridesForTest({});
    waClient.setSocketFactoryForTest(null);
    await service.stopAll();
    service.resetForTests();
    await appDb.closeDatabase();
    fs.rmSync(sandbox, { recursive: true, force: true });
});

test('Markdown 转 WhatsApp 格式与代码块平衡切分', () => {
    assert.equal(
        waClient.toWhatsAppText('# 标题\n**粗体** ~~删除~~ `code` [站内](/monthly) [外链](https://example.com) ![图](/x.png)'),
        '*标题*\n*粗体* ~删除~ `code` 站内 外链（https://example.com）'
    );
    assert.equal(
        waClient.toWhatsAppText('| 列A | 列B |\n| --- | --- |\n| 1 | 2 |'),
        '```\n列A | 列B\n1 | 2\n```'
    );
    const chunks = waClient.chunkText(`\`\`\`\n${'a\n'.repeat(2500)}\`\`\``);
    assert.ok(chunks.length > 1);
    chunks.forEach(chunk => assert.equal((chunk.match(/```/g) || []).length % 2, 0));
});

test('扫码登录支持 515 重连恢复并自动保存机主信息，默认人员与群组均为仅白名单', async () => {
    const harness = createFakeSocketHarness();
    waClient.setSocketFactoryForTest(harness.factory);
    const snapshots = [];

    const qrPromise = service.runQrAuth('default', snap => snapshots.push(snap));
    await waitFor(() => harness.sockets.length === 1);

    // 1. 下发二维码
    harness.sockets[0].emitConnection({ qr: '2@TEST_QR_PAYLOAD_1' });
    assert.equal(snapshots[0].type, 'qrcode_generated');
    assert.equal(snapshots[0].qrcode, '2@TEST_QR_PAYLOAD_1');

    // 2. 扫码后 WhatsApp 触发 515 restartRequired，服务应自动新建第二个连接完成绑定
    harness.sockets[0].saveCreds();
    harness.sockets[0].emitConnection({ connection: 'close', lastDisconnect: { error: { output: { statusCode: 515 } } } });
    await waitFor(() => harness.sockets.length === 2);
    assert.ok(snapshots.some(s => s.type === 'scanned'));

    // 3. 第二个连接 open 完成登录
    harness.sockets[1].saveCreds();
    await harness.sockets[1].emitConnection({ connection: 'open' });
    const result = await qrPromise;
    assert.equal(result.saved, true);
    assert.equal(snapshots.at(-1).type, 'confirmed');

    const pub = await inTenant(() => configRepo.getPublicConfig());
    assert.equal(pub.linked, true);
    assert.equal(pub.ownerPhone, OWNER_PHONE);
    assert.equal(pub.ownerJid, OWNER_JID);
    assert.equal(pub.ownerLid, OWNER_LID);
    assert.equal(pub.source, 'qrcode');
    assert.equal(pub.access.users.mode, 'whitelist');
    assert.equal(pub.access.groups.mode, 'whitelist');
    assert.deepEqual(pub.access.users.whitelist, [], 'runtime owner expansion must not pollute saved raw whitelist');

    const runtimeCfg = await inTenant(() => configRepo.getConfig());
    assert.ok(runtimeCfg.access.users.whitelist.includes(OWNER_PHONE));
    assert.ok(runtimeCfg.access.users.whitelist.includes(OWNER_LID));
});

test('收发消息：支持「发给自己」、阻止自回复死循环、忽略发给别人的手动消息、陌生人静默、群聊需 @ 触发', async () => {
    const harness = createFakeSocketHarness();
    waClient.setSocketFactoryForTest(harness.factory);

    await inTenant(() => configRepo.saveConfig({
        enabled: true,
        access: {
            users: { mode: 'whitelist', whitelist: [FRIEND_PHONE], blacklist: [] },
            groups: { mode: 'whitelist', whitelist: [GROUP_JID], blacklist: [] }
        }
    }));
    await inTenant(() => service.connect());
    const activeSock = harness.sockets.at(-1);
    await activeSock.emitConnection({ connection: 'open' });
    await waitFor(async () => (await service.getStatus('default')).connected === true);

    // 1. 机主「发给自己」（fromMe=true, remoteJid=OWNER_JID）：正常处理并拥有超级管理员权限
    activeSock.emitMessages([{
        key: { id: 'USER_SELF_1', remoteJid: OWNER_JID, fromMe: true },
        pushName: '机主测试',
        message: { conversation: '帮我查一下状态' }
    }]);
    await waitFor(() => harness.sent.length === 1);
    assert.equal(harness.sent[0].jid, OWNER_JID);
    assert.equal(harness.sent[0].text, '*收到* `ok`');
    assert.equal(aiCalls.at(-1).channelTurn.isSuperAdmin, true);

    // 2. 机器人自己刚发出的消息回流（key.id = BOT_MSG_1）：必须被去重拦截，绝不死循环
    activeSock.emitMessages([{
        key: { id: 'BOT_MSG_1', remoteJid: OWNER_JID, fromMe: true },
        message: { conversation: '*收到* `ok`' }
    }]);

    // 3. 机主手动发给朋友的消息（fromMe=true, remoteJid=FRIEND_JID）：忽略
    activeSock.emitMessages([{
        key: { id: 'MANUAL_OUT_1', remoteJid: FRIEND_JID, fromMe: true },
        message: { conversation: '晚上一起吃饭吗' }
    }]);

    // 4. 陌生人私聊：不在白名单，不调用模型也不回复
    activeSock.emitMessages([{
        key: { id: 'STRANGER_1', remoteJid: STRANGER_JID, fromMe: false },
        pushName: '陌生人',
        message: { conversation: '你好' }
    }]);

    // 5. 白名单群内未 @ 提及的消息：忽略
    activeSock.emitMessages([{
        key: { id: 'GRP_NO_MENTION', remoteJid: GROUP_JID, participant: FRIEND_JID, fromMe: false },
        pushName: '同事甲',
        message: { conversation: '群里普通聊天' }
    }]);

    // 6. 白名单群内 @ 提及机主的消息：触发回复且无宿主机超管权限
    activeSock.emitMessages([{
        key: { id: 'GRP_MENTION_1', remoteJid: GROUP_JID, participant: FRIEND_JID, fromMe: false },
        pushName: '同事甲',
        message: {
            extendedTextMessage: {
                text: `@${OWNER_PHONE} 总结一下今日进展`,
                contextInfo: { mentionedJid: [OWNER_JID] }
            }
        }
    }]);

    await waitFor(() => harness.sent.length === 2);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(harness.sent.length, 2);
    assert.equal(harness.sent[1].jid, GROUP_JID);
    assert.equal(harness.sent[1].quotedId, 'GRP_MENTION_1');
    assert.equal(aiCalls.at(-1).body.messages[0].content, '总结一下今日进展');
    assert.equal(aiCalls.at(-1).channelTurn.isSuperAdmin, false);

    // 超级管理员判断
    assert.equal(await inTenant(() => bridge.isSuperAdminUser('whatsapp', OWNER_PHONE)), true);
    assert.equal(await inTenant(() => bridge.isSuperAdminUser('whatsapp', FRIEND_PHONE)), false);

    // 主动推送：允许白名单用户与群，拒绝陌生人
    harness.sent.length = 0;
    const pushed = await inTenant(() => channels.push({
        channel: 'whatsapp',
        text: '**每日简报**',
        targets: [
            { kind: 'user', id: OWNER_PHONE },
            { kind: 'group', id: GROUP_JID },
            { kind: 'user', id: STRANGER_PHONE }
        ]
    }));
    assert.equal(pushed.sent, 2);
    assert.equal(pushed.failed, 1);
    assert.match(pushed.results[2].error, /白名单/);
    assert.deepEqual(harness.sent.map(item => [item.jid, item.text]), [
        [OWNER_JID, '*每日简报*'],
        [GROUP_JID, '*每日简报*']
    ]);

    const targets = await inTenant(() => targetsRepo.listTargets('whatsapp', { pushableOnly: true }));
    assert.ok(targets.some(t => t.kind === 'group' && t.id === GROUP_JID && t.name === '测试工作群'));
});

test('华为内网环境禁用 Telegram 与 WhatsApp：后端服务 + Express 路由 + 前端页签标签全链路生效', async t => {
    const prevEnv = process.env.HUAWEI_INTRANET;
    welinkNetwork.setOverridesForTest({});
    process.env.HUAWEI_INTRANET = '1';
    t.after(() => {
        if (prevEnv === undefined) delete process.env.HUAWEI_INTRANET;
        else process.env.HUAWEI_INTRANET = prevEnv;
        welinkNetwork.setOverridesForTest({
            isWeixinDisabled: async () => ({ disabled: false, intranet: false }),
            isTelegramDisabled: async () => ({ disabled: false, intranet: false }),
            isWhatsappDisabled: async () => ({ disabled: false, intranet: false })
        });
    });

    // 1. welinkNetwork 三个外网频道全部判定内网禁用
    const [wx, tg, wa] = await Promise.all([
        welinkNetwork.isWeixinDisabled(),
        welinkNetwork.isTelegramDisabled(),
        welinkNetwork.isWhatsappDisabled()
    ]);
    assert.equal(wx.disabled, true);
    assert.equal(tg.disabled, true);
    assert.equal(wa.disabled, true);
    assert.match(tg.hint, /api\.telegram\.org/);
    assert.match(wa.hint, /web\.whatsapp\.com/);

    // 2. WhatsApp 服务内网拦截：applyConfig 断开现有连接，connect / qr / pairing / push 均被拒绝
    const st = await inTenant(() => service.applyConfig());
    assert.equal(st.disabledByIntranet, true);
    assert.equal(st.enabled, false);
    assert.equal(st.connected, false);
    await assert.rejects(inTenant(() => service.connect()), err => err.code === 'WHATSAPP_DISABLED_ON_INTRANET');
    await assert.rejects(inTenant(() => service.runQrAuth('default')), err => err.code === 'WHATSAPP_DISABLED_ON_INTRANET');
    await assert.rejects(inTenant(() => service.requestPairingCode('default', OWNER_PHONE)), err => err.code === 'WHATSAPP_DISABLED_ON_INTRANET');
    await assert.rejects(inTenant(() => channels.push({ channel: 'whatsapp', text: 'hi', targets: [{ kind: 'user', id: OWNER_PHONE }] })), err => err.code === 'WHATSAPP_DISABLED_ON_INTRANET');
    const waTest = await inTenant(() => service.testConnection());
    assert.equal(waTest.ok, false);
    assert.equal(waTest.steps[0].key, 'intranet');

    // 3. Express 路由校验：/available 标记三频道内网禁用，PUT config 强行置 enabled=false，操作接口返回 400
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        req.user = { username: 'admin', role: 'admin', isSuper: true, tenantId: 'default' };
        runWithTenant('default', next);
    });
    app.use('/api/channels', require('../backend/routes/channels'));
    const srv = app.listen(0, '127.0.0.1');
    await new Promise(resolve => srv.once('listening', resolve));
    t.after(() => new Promise(resolve => srv.close(resolve)));
    const base = `http://127.0.0.1:${srv.address().port}/api/channels`;

    const avail = await (await fetch(`${base}/available`)).json();
    assert.equal(avail.network.weixinDisabled, true);
    assert.equal(avail.network.telegramDisabled, true);
    assert.equal(avail.network.whatsappDisabled, true);
    assert.equal(avail.summary.weixin.disabledByIntranet, true);
    assert.equal(avail.summary.telegram.disabledByIntranet, true);
    assert.equal(avail.summary.whatsapp.disabledByIntranet, true);
    assert.equal(avail.items.some(i => ['weixin', 'telegram', 'whatsapp'].includes(i.id)), false);

    for (const chId of ['telegram', 'whatsapp']) {
        const putRes = await fetch(`${base}/${chId}/config`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: true })
        });
        assert.equal(putRes.status, 200);
        const putData = await putRes.json();
        assert.equal(putData.config.enabled, false, `${chId} enabled must be forced false on intranet`);
        assert.equal(putData.status.disabledByIntranet, true);
    }

    const tgAddRes = await fetch(`${base}/telegram/bots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: '10001:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' })
    });
    assert.equal(tgAddRes.status, 400);
    assert.equal((await tgAddRes.json()).code, 'TELEGRAM_DISABLED_ON_INTRANET');

    const waPairRes = await fetch(`${base}/whatsapp/pairing-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: OWNER_PHONE })
    });
    assert.equal(waPairRes.status, 400);
    assert.equal((await waPairRes.json()).code, 'WHATSAPP_DISABLED_ON_INTRANET');
});
