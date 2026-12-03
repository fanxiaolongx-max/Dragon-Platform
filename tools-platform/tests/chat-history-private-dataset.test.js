const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-chat-private-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'report-data');
process.env.WECHAT_CHAT_SYNC_DISABLED = '1';

const repo = require('../backend/models/chat-history-repository');
const tenantPool = require('../backend/models/tenant-sqlite-pool');
const { getDataDir, runWithTenant } = require('../backend/models/tenant-context');

const TENANT = 'team-a';
const OWNER = 'boss';
const privatePath = runWithTenant(TENANT, () => repo.personalDatasetPath(TENANT, OWNER));
const inPrivate = callback => runWithTenant(TENANT, () => repo.runWithDataset(privatePath, callback));
const inTeam = callback => runWithTenant(TENANT, callback);

function wechatBatch(messages, cursors) {
    return {
        sourcePrefix: 'wechat',
        dataKind: 'wechat',
        conversations: [
            { key: 'wxid_friend', name: '老朋友', type: 'single' },
            { key: '123@chatroom', name: '家族群', type: 'group' }
        ].filter(item => messages.some(message => message.conv === item.key)),
        messages,
        cursors
    };
}

test.after(async () => {
    await tenantPool.closeAll();
    fs.rmSync(sandbox, { recursive: true, force: true });
});

test('private dataset lives outside every tenant directory', () => {
    const tenantDir = runWithTenant(TENANT, () => getDataDir());
    assert.ok(!path.resolve(privatePath).startsWith(path.resolve(tenantDir) + path.sep));
    assert.ok(privatePath.startsWith(path.join(process.env.TOOLS_DATA_DIR, 'private', 'chat-history')));
    assert.notEqual(repo.personalDatasetPath(TENANT, 'someone-else'), privatePath);
    assert.equal(repo.classifyConversation('wechat/123@chatroom'), 'group');
    assert.equal(repo.classifyConversation('wechat/wxid_friend'), 'single');
});

test('external messages append incrementally, dedupe and stay invisible to the team dataset', async () => {
    await inPrivate(async () => {
        assert.equal(repo.currentDataset(), 'wechat');
        const first = await repo.appendExternalMessages(wechatBatch([
            { conv: 'wxid_friend', key: 'message_0.db/Msg_a:1', senderId: 'wxid_friend', senderName: '老朋友', time: '2026-11-01 10:00:00', content: '晚上吃饭吗' },
            { conv: 'wxid_friend', key: 'message_0.db/Msg_a:2', senderId: 'me', senderName: '我', time: '2026-11-01 10:01:00', content: '好啊' },
            { conv: '123@chatroom', key: 'message_0.db/Msg_b:7', senderId: 'wxid_aunt', senderName: '二姨', time: '2026-11-02 08:00:00', content: '早上好' },
            { conv: '123@chatroom', key: 'message_0.db/Msg_b:8', senderId: 'me', senderName: '我', time: '2026-11-02 08:05:00', content: '早' }
        ], { 'message_0.db/Msg_a': 2, 'message_0.db/Msg_b': 8 }));
        assert.equal(first.inserted, 4);

        // 同一批重放（例如 SQLITE_BUSY 后重试）不会重复插入，游标也不会倒退
        const replay = await repo.appendExternalMessages(wechatBatch([
            { conv: 'wxid_friend', key: 'message_0.db/Msg_a:2', senderId: 'me', senderName: '我', time: '2026-11-01 10:01:00', content: '好啊' }
        ], { 'message_0.db/Msg_a': 1 }));
        assert.equal(replay.inserted, 0);
        assert.deepEqual(await repo.getSyncCursors(), { 'message_0.db/Msg_a': 2, 'message_0.db/Msg_b': 8 });

        await repo.saveUserSettings(OWNER, { mySenderId: 'me' });
        await repo.markAllConversationsRead(OWNER);
        await repo.finalizeExternalAppend();
        const list = await repo.listConversations(OWNER, {});
        assert.equal(list.total, 2);
        assert.deepEqual(list.items.map(item => [item.display_name, item.conversation_type, item.message_count, item.unread_count]),
            [['家族群', 'group', 2, 0], ['老朋友', 'single', 2, 0]]);

        await repo.appendExternalMessages(wechatBatch([
            { conv: 'wxid_friend', key: 'message_0.db/Msg_a:3', senderId: 'wxid_friend', senderName: '老朋友', time: '2026-11-03 19:00:00', content: '到了' }
        ], { 'message_0.db/Msg_a': 3 }));
        const after = await repo.listConversations(OWNER, {});
        assert.equal(after.items[0].display_name, '老朋友');
        assert.equal(after.items[0].unread_count, 1);
        assert.equal(after.items[0].message_count, 3);
        assert.equal((await repo.listConversations(OWNER, { unread: '1' })).total, 1);

        await repo.finalizeExternalAppend();
        const graph = await repo.getRelationshipGraph(OWNER);
        assert.equal(graph.configured, true);
        assert.equal(graph.stats.conversations, 2);
        assert.ok(graph.nodes.some(node => node.label === '二姨'));
    });

    await inTeam(async () => {
        assert.equal(repo.currentDataset(), 'team');
        const team = await repo.listConversations(OWNER, {});
        assert.equal(team.total, 0);
        const graph = await repo.getRelationshipGraph('someone-else');
        assert.equal(graph.nodes.length, 1);
    });
});

test('messages page by time even when older batches are inserted later', async () => {
    await inPrivate(async () => {
        await repo.appendExternalMessages(wechatBatch([
            { conv: 'wxid_friend', key: 'message_0.db/Msg_a:10', senderId: 'me', senderName: '我', time: '2026-11-20 09:00:00', content: '最新' }
        ], { 'message_0.db/Msg_a': 10 }));
        // 老库（message_7）后导入：id 更大但时间更早
        await repo.appendExternalMessages(wechatBatch([
            { conv: 'wxid_friend', key: 'message_7.db/Msg_a:1', senderId: 'wxid_friend', senderName: '老朋友', time: '2019-02-07 12:00:00', content: '很久以前' },
            { conv: 'wxid_friend', key: 'message_7.db/Msg_a:2', senderId: 'me', senderName: '我', time: '2019-02-07 12:01:00', content: '很久以前2' }
        ], { 'message_7.db/Msg_a': 2 }));
        const conv = (await repo.listConversations(OWNER, {})).items.find(item => item.display_name === '老朋友');
        const latest = await repo.listMessages(conv.id, OWNER, { limit: 2 });
        assert.deepEqual(latest.items.map(item => item.content), ['到了', '最新']);
        assert.equal(latest.hasMore, true);
        const older = await repo.listMessages(conv.id, OWNER, { limit: 2, before: latest.nextBefore });
        assert.deepEqual(older.items.map(item => item.content), ['晚上吃饭吗', '好啊']);
        const oldest = await repo.listMessages(conv.id, OWNER, { limit: 5, before: older.nextBefore });
        assert.deepEqual(oldest.items.map(item => item.content), ['很久以前', '很久以前2']);
        assert.equal(oldest.hasMore, false);
        const around = await repo.listMessages(conv.id, OWNER, { around: older.items[0].id });
        assert.deepEqual(around.items.map(item => item.content), ['很久以前', '很久以前2', '晚上吃饭吗', '好啊', '到了', '最新']);
    });
});

test('media lookups only accept messages that exist in the current dataset', async () => {
    const own = await inPrivate(() => repo.existingStableKeys(['wechat:message_0.db/Msg_a:1', 'wechat:message_0.db/Msg_a:999', 42]));
    assert.deepEqual([...own], ['wechat:message_0.db/Msg_a:1']);
    const team = await inTeam(() => repo.existingStableKeys(['wechat:message_0.db/Msg_a:1']));
    assert.equal(team.size, 0);
});

test('dropping the private dataset removes its files', async () => {
    await inPrivate(() => repo.dropCurrentDatasetFile());
    assert.equal(fs.existsSync(privatePath), false);
    await assert.rejects(inTeam(() => repo.dropCurrentDatasetFile()), /只能删除私有数据集/);
});
