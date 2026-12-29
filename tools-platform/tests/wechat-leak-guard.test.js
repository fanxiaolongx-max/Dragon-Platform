const test = require('node:test');
const assert = require('node:assert/strict');
const { findWechatIds, leakedFiles } = require('../backend/models/wechat-leak-guard');
const { scan } = require('../scripts/check-wechat-leak');
// 拼出来，免得这个测试文件自己被拦
const ID = 'wxid_' + 'q7w8e9r0t1y2u3', ROOM = '48213' + '907566@chatroom';

test('real WeChat ids are found, code patterns and placeholders are not', () => {
    assert.deepEqual(findWechatIds(`a ${ID} b ${ROOM}`), [ID, ROOM]);
    assert.deepEqual(findWechatIds("endsWith('@chatroom') wxid_friend wxid_abc123 10000000001@chatroom 111@chatroom"), []);
    assert.deepEqual(leakedFiles({ html: '<p>ok</p>', files: new Map([['data/a.json', Buffer.from(`{"u":"${ID}"}`)], ['b.js', 'x']]) }), ['data/a.json']);
});
test('push check reports ids, private databases and contact names, only in added lines', () => {
    const patch = (file, ...rows) => [`+++ b/${file}`, '@@ -1,1 +5,3 @@', ...rows].join('\n');
    const names = new Set(['虚构联系人']);
    assert.deepEqual(scan(patch('src/a.js', ' same', `+const u = '${ID}'`), names), ['src/a.js:6（微信号或群 ID）']);
    assert.deepEqual(scan(patch('src/a.js', `-const u = '${ID}'`), names), []);
    assert.deepEqual(scan(patch('tests/wechat-x.test.js', "+name: '虚构联系人'"), names), ['tests/wechat-x.test.js:5（通讯录里的名字）']);
    assert.deepEqual(scan(patch('src/roster.js', "+name: '虚构联系人'"), names), [], 'names are only checked in WeChat files');
    assert.equal(scan(patch('tools-platform/backend/data/private/chat-history/x.json', '+{}')).length, 1);
});
