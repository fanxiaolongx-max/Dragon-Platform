const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-platform-sliding-session-'));
process.env.TOOLS_PLATFORM_DATA_DIR = tempDir;

const authSessionsRepo = require('../backend/models/auth-sessions-repository');
const authSecuritySettingsRepo = require('../backend/models/auth-security-settings-repository');
const { checkAuth, checkHtmlAuth, clearSessionRenewalCache, syncAuthCookieIfMissing } = require('../backend/middleware/auth');
const { runWithTenant, DEFAULT_TENANT_ID } = require('../backend/models/tenant-context');

function makeRes() {
    const cookies = [];
    return {
        statusCode: 200,
        body: null,
        headersSent: false,
        cookies,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; this.headersSent = true; return this; },
        cookie(name, val, opts) { cookies.push({ name, val, opts }); return this; }
    };
}

test('sliding session renews active sessions past half-life without extending expired ones', async (t) => {
    t.after(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    await runWithTenant(DEFAULT_TENANT_ID, async () => {
        await authSecuritySettingsRepo.saveSettings({ sessionMaxAgeHours: 2 });
    });
    clearSessionRenewalCache();

    const twoHoursMs = 2 * 60 * 60 * 1000;
    const now = Date.now();

    // 1. Fresh session (>50% remaining): should NOT be unnecessarily extended
    const freshToken = 'tok_fresh_' + now;
    const freshExp = now + Math.round(twoHoursMs * 0.8);
    await authSessionsRepo.saveSession(freshToken, 'admin', 'admin', freshExp, DEFAULT_TENANT_ID);

    let nextCalled = false;
    await checkAuth({ path: '/ai/sessions', method: 'GET', headers: { authorization: `Bearer ${freshToken}` } }, makeRes(), () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    const afterFresh = await authSessionsRepo.getSession(freshToken);
    assert.equal(afterFresh.expiresAt, freshExp);

    // 2. Active session past half-life (<50% remaining) via Bearer: should slide forward to ~now + 2h
    const agingToken = 'tok_aging_' + now;
    const agingExp = now + Math.round(twoHoursMs * 0.25);
    await authSessionsRepo.saveSession(agingToken, 'admin', 'admin', agingExp, DEFAULT_TENANT_ID);

    const bearerRes = makeRes();
    nextCalled = false;
    await checkAuth({ path: '/ai/chat', method: 'POST', headers: { authorization: `Bearer ${agingToken}` } }, bearerRes, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(bearerRes.cookies.length, 0);
    const afterAging = await authSessionsRepo.getSession(agingToken);
    assert.ok(afterAging.expiresAt > agingExp + 60 * 60 * 1000, `expected renewed expiry, got ${afterAging.expiresAt}`);

    // 2b. Browser request carrying BOTH Bearer + matching Cookie past half-life: should renew BOTH DB expiry and tools_token cookie
    const dualToken = 'tok_dual_' + now;
    const dualExp = now + Math.round(twoHoursMs * 0.25);
    await authSessionsRepo.saveSession(dualToken, 'admin', 'admin', dualExp, DEFAULT_TENANT_ID);

    const dualRes = makeRes();
    nextCalled = false;
    await checkAuth({ path: '/ai/sessions', method: 'GET', headers: { authorization: `Bearer ${dualToken}`, cookie: `tools_token=${dualToken}`, 'x-forwarded-proto': 'https' } }, dualRes, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(dualRes.cookies.length, 1);
    assert.equal(dualRes.cookies[0].name, 'tools_token');
    assert.equal(dualRes.cookies[0].val, dualToken);
    assert.equal(dualRes.cookies[0].opts.maxAge, twoHoursMs);

    // 2c. syncAuthCookieIfMissing restores an expired/missing browser cookie from an active Bearer session
    const healReq = { path: '/auth/me', method: 'GET', headers: { authorization: `Bearer ${freshToken}`, 'x-forwarded-proto': 'https' } };
    const healRes = makeRes();
    nextCalled = false;
    await checkAuth(healReq, healRes, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(syncAuthCookieIfMissing(healReq, healRes), true);
    assert.equal(healRes.cookies.length, 1);
    assert.equal(healRes.cookies[0].name, 'tools_token');
    assert.equal(healRes.cookies[0].val, freshToken);
    assert.equal(healRes.cookies[0].opts.secure, true);
    assert.ok(healRes.cookies[0].opts.maxAge > 0 && healRes.cookies[0].opts.maxAge <= freshExp - now + 1000);

    // 3. Cookie session past half-life: should extend both DB expiry and tools_token cookie
    const cookieToken = 'tok_cookie_' + now;
    const cookieExp = now + Math.round(twoHoursMs * 0.2);
    await authSessionsRepo.saveSession(cookieToken, 'admin', 'admin', cookieExp, DEFAULT_TENANT_ID);

    const cookieRes = makeRes();
    nextCalled = false;
    await checkHtmlAuth({ path: '/', method: 'GET', headers: { cookie: `tools_token=${cookieToken}`, 'x-forwarded-proto': 'https' } }, cookieRes, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(cookieRes.cookies.length, 1);
    assert.equal(cookieRes.cookies[0].name, 'tools_token');
    assert.equal(cookieRes.cookies[0].opts.maxAge, twoHoursMs);
    assert.equal(cookieRes.cookies[0].opts.secure, true);
    const afterCookie = await authSessionsRepo.getSession(cookieToken);
    assert.ok(afterCookie.expiresAt > cookieExp + 60 * 60 * 1000);

    // 4. Already expired session: must still return 401 AUTH_EXPIRED and be removed
    const expiredToken = 'tok_expired_' + now;
    await authSessionsRepo.saveSession(expiredToken, 'admin', 'admin', now - 1000, DEFAULT_TENANT_ID);
    const expRes = makeRes();
    nextCalled = false;
    await checkAuth({ path: '/ai/chat', method: 'POST', headers: { authorization: `Bearer ${expiredToken}` } }, expRes, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(expRes.statusCode, 401);
    assert.equal(expRes.body?.code, 'AUTH_EXPIRED');
    assert.equal(await authSessionsRepo.getSession(expiredToken), null);
});
