const test = require('node:test');
const assert = require('node:assert/strict');
const { userKey, sameUser } = require('../backend/models/employee-id');

test('employee IDs match with or without their letter prefix; other accounts compare as-is', () => {
    assert.equal(userKey(' Z00569258 '), '00569258');
    assert.ok(sameUser('z00569258', '00569258'));
    assert.ok(sameUser('dwx1545337', 'wx1545337'));
    assert.ok(!sameUser('z00569258', '00569259'));
    assert.equal(userKey('admin'), 'admin');
    assert.ok(sameUser('Admin', 'admin'));
    assert.ok(!sameUser('team-a', 'team-b'));
    assert.ok(!sameUser('', 'x'));
});
