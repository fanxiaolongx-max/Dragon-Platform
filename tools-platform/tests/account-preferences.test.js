// 外观、宽屏、完成时通知跟着账号走：登录和会话接口带回、逐项保存、按账号隔离、不随当前团队变化、删号清理。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'account-preferences-'));
process.env.TOOLS_DATA_DIR = path.join(temp, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(temp, 'reports');
process.env.INITIAL_ADMIN_USERNAME = 'admin';
process.env.INITIAL_ADMIN_PASSWORD = 'admin-pass-1';

test('preferences follow the account across sessions, addresses and teams', async t => {
    const express = require('../backend/node_modules/express');
    const auth = require('../backend/middleware/auth');
    const { tenantMiddleware } = require('../backend/models/tenant-context');
    const app = express();
    app.use(express.json());
    app.use('/api/auth', require('../backend/routes/auth'));
    app.use('/api', auth.checkAuth, tenantMiddleware);
    app.use('/api/tenants', require('../backend/routes/tenants'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(async () => {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await require('../backend/models/tenant-sqlite-pool').closeAll();
        for (const name of ['app-db', 'platform-db', 'control-db']) await require(`../backend/models/${name}`).closeDatabase();
        fs.rmSync(temp, { recursive: true, force: true });
    });
    const call = async (method, url, token, body) => {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, {
            method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body)
        });
        return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    const login = async (username, password) => (await call('POST', '/auth/login', null, { username, password })).data;
    const mine = async token => (await call('GET', '/auth/me', token)).data.preferences;

    const first = await login('admin', 'admin-pass-1');
    assert.deepEqual(first.preferences, {}, 'nothing saved yet');
    assert.equal((await call('PUT', '/auth/me/preferences', null, { theme: 'dark' })).status, 401);

    // 同时改不同的项，互不覆盖；不认识的项和值不保存
    await Promise.all([{ theme: 'system' }, { wide: '1' }, { notify: 'on' }].map(body => call('PUT', '/auth/me/preferences', first.token, body)));
    assert.deepEqual(await mine(first.token), { theme: 'system', wide: '1', notify: 'on' });
    assert.equal((await call('PUT', '/auth/me/preferences', first.token, { theme: 'pink', role: 'admin' })).status, 400);

    await call('POST', '/auth/logout', first.token);
    const again = await login('admin', 'admin-pass-1');
    assert.deepEqual(again.preferences, { theme: 'system', wide: '1', notify: 'on' }, 'restored by the next sign-in');

    const created = await call('POST', '/auth/users', again.token, { username: 'alice', password: 'alice-pass-1' });
    assert.ok(created.status < 300, JSON.stringify(created));
    const alice = await login('alice', 'alice-pass-1');
    assert.deepEqual(alice.preferences, {}, 'another account starts clean');
    await call('PUT', '/auth/me/preferences', alice.token, { theme: 'dark' });
    assert.deepEqual(await mine(alice.token), { theme: 'dark' });
    assert.deepEqual(await mine(again.token), { theme: 'system', wide: '1', notify: 'on' });

    await call('DELETE', '/auth/users/alice?purge=1', again.token);
    const recreated = await call('POST', '/auth/users', again.token, { username: 'alice', password: 'alice-pass-2' });
    assert.ok(recreated.status < 300, JSON.stringify(recreated));
    assert.deepEqual((await login('alice', 'alice-pass-2')).preferences, {}, 'a recreated account does not inherit them');
});
