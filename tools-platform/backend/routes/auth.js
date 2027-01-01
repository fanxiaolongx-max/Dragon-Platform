const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { checkAuth, clearSessionRenewalCache, syncAuthCookieIfMissing, requireSuperAdmin, hashUserPassword, isLegacyPasswordHash, verifyUserPassword } = require('../middleware/auth');
const authUsersRepo = require('../models/auth-users-repository');
const authSessionsRepo = require('../models/auth-sessions-repository');
const authSecurityMonitor = require('../models/auth-security-monitor');
const authSecuritySettingsRepo = require('../models/auth-security-settings-repository');
const tenantsRepo = require('../models/tenants-repository');
const auditLog = require('../models/platform-audit-repository');
const accountPreferences = require('../models/account-preferences');
const { sameUser } = require('../models/employee-id');
const { ensureUserSpaceDirs, runWithTenant, DEFAULT_TENANT_ID } = require('../models/tenant-context');

// 登录安全（失败计数、锁定、告警、安全策略）是全平台一份，固定存放在超级管理员空间：
// 不随调用者所在团队变化——超级管理员进入某个团队排障时看到的仍是同一份。
router.use((req, res, next) => runWithTenant(DEFAULT_TENANT_ID, next));

const USERNAME_RE = /^[a-z0-9][a-z0-9_-]{1,62}$/i;
const MIN_PASSWORD_LENGTH = 8;

function passwordProblem(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) return `密码至少 ${MIN_PASSWORD_LENGTH} 位`;
    if (password.length > 200) return '密码过长';
    return '';
}

const DEFAULT_SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const dailySeenAt = new Map();
function touchUserActivity(username) {
    const key = String(username || '').trim().toLowerCase();
    if (!key) return;
    dailySeenAt.set(key, Date.now());
    if (dailySeenAt.size > 5000) {
        const cutoff = Date.now() - 8 * 86400_000;
        for (const [k, ts] of dailySeenAt) if (ts < cutoff) dailySeenAt.delete(k);
    }
}

async function getSessionMaxAgeMs() {
    try {
        const settings = await authSecuritySettingsRepo.getSettings();
        return Math.max(1, Number(settings.sessionMaxAgeHours) || 168) * 60 * 60 * 1000;
    } catch (err) {
        console.error('[auth] failed to load security settings:', err.message);
        return DEFAULT_SESSION_MAX_AGE_MS;
    }
}

function isSecureRequest(req) {
    const forwardedProto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
    return Boolean(req.secure || forwardedProto === 'https');
}

function getAuthCookieOptions(req, extra = {}) {
    return {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecureRequest(req),
        ...extra
    };
}

// 读不到偏好不影响登录：前端收不到这个字段就沿用浏览器里的设置
const preferencesOf = username => accountPreferences.read(username).catch(error => { console.warn('[auth] 读取账号偏好失败：', error.message); });

// POST /api/auth/login
router.post('/login', async (req, res) => {
    const { username, password } = req.body || {};

    try {
        const block = await authSecurityMonitor.getLoginBlock(req, username);
        if (block) {
            res.setHeader('Retry-After', String(block.retry_after_seconds || 60));
            return res.status(429).json({
                error: '登录失败次数过多，请稍后再试',
                locked_until: block.locked_until,
                retry_after_seconds: block.retry_after_seconds,
                lock_type: block.lock_type
            });
        }

        const user = typeof username === 'string' ? await authUsersRepo.getUser(username) : null;

        if (!user || !verifyUserPassword(password, user.passwordHash)) {
            authSecurityMonitor.recordLoginAttempt(req, {
                username,
                success: false,
                reason: user ? 'bad_password' : 'unknown_user'
            });
            auditLog.record(req, {
                actor: typeof username === 'string' ? username.slice(0, 80) : 'unknown',
                action: 'login_failed',
                detail: user ? '密码错误' : '账号不存在'
            });
            return res.status(401).json({ error: '用户名或密码错误' });
        }
        // 旧 sha256 哈希登录成功后透明升级成 scrypt
        if (isLegacyPasswordHash(user.passwordHash)) {
            await authUsersRepo.setPassword(username, password).catch(error => console.warn('[auth] 密码哈希升级失败：', error.message));
        }

        const token = crypto.randomBytes(32).toString('hex');
        const sessionMaxAgeMs = await getSessionMaxAgeMs();
        const expiresAt = Date.now() + sessionMaxAgeMs;
        // 一个账号 = 一个团队：会话直接落在账号自己的团队
        const tenantId = user.tenantId || tenantsRepo.DEFAULT_TENANT_ID;
        await authSessionsRepo.saveSession(token, username, user.role, expiresAt, tenantId);
        authSecurityMonitor.recordLoginAttempt(req, {
            username,
            success: true,
            reason: 'success'
        });
        authSecurityMonitor.clearSuccessfulLoginState(req, username);
        touchUserActivity(username);
        auditLog.record(req, { actor: username, action: 'login', tenantId });

        res.cookie('tools_token', token, getAuthCookieOptions(req, { maxAge: sessionMaxAgeMs }));
        res.json({ success: true, token, role: user.role, username, tenantId, isSuper: user.isSuper, preferences: await preferencesOf(username) });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ error: '登录失败' });
    }
});

// ── 桌面版内网：登录页用 WeLink 扫码直接登录本机超级管理员 ──
// 只在桌面版、请求来自本机（127.0.0.1）、公司内网、装了 welink-cli 时可用：扫码的是这台电脑的主人，等同于用默认管理员账号登录。
// 本机第一次扫码后记住此人的 WeLink 身份；之后换了别人的 WeLink 扫码会被拒绝（只能用账号密码登录）。
function ndjson(res) {
    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    return payload => { if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(payload)}\n`); };
}
const isLocalRequest = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(String(req.socket?.remoteAddress || ''));
async function welinkLoginState(req) {
    const lanShare = require('../models/lan-share');
    if (!lanShare.enabled() || !isLocalRequest(req)) return { available: false };
    const status = await lanShare.availability().catch(() => ({ available: false }));
    if (!status.available) return { available: false };
    const install = await require('../models/channels/welink-cli-runner').detect().catch(() => null);
    if (!install?.available) return { available: false };
    const { items } = await authUsersRepo.listUsers();
    const users = Object.values(items || {});
    const owner = users.find(user => user.username === 'admin' && user.role === 'admin' && user.isSuper) || users.find(user => user.role === 'admin' && user.isSuper);
    if (!owner) return { available: false };
    const saved = await lanShare.savedIdentity().catch(() => null);
    return { available: true, owner, saved, firstTime: !saved?.uid };
}
router.get('/welink/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const state = await welinkLoginState(req).catch(() => ({ available: false }));
    res.json({ available: Boolean(state.available), firstTime: Boolean(state.firstTime), name: state.saved?.name || '' });
});
router.post('/welink/login', async (req, res) => {
    const state = await welinkLoginState(req).catch(() => ({ available: false }));
    if (!state.available) return res.status(404).json({ error: 'WeLink 扫码登录仅在公司内网的桌面版本机可用' });
    const runner = require('../models/channels/welink-cli-runner');
    const lanShare = require('../models/lan-share');
    // 流式响应发出后不能再设 Cookie：先生成令牌并写进 Cookie，扫码成功后才落会话（失败时这个令牌无效）
    const token = crypto.randomBytes(32).toString('hex');
    const sessionMaxAgeMs = await getSessionMaxAgeMs();
    res.cookie('tools_token', token, getAuthCookieOptions(req, { maxAge: sessionMaxAgeMs }));
    const write = ndjson(res);
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableFinished) controller.abort(); });
    try {
        await runner.login({ signal: controller.signal, onEvent: event => write({ type: 'event', event }) });
        const auth = await runner.authStatus({ refresh: true });
        if (auth?.loggedIn !== true || !auth.uid) throw Object.assign(new Error('没有拿到 WeLink 登录身份，请重试'), { code: 'WELINK_LOGIN_NO_UID' });
        // 同一个人的工号可能带或不带首字母（z00569258 / 00569258），按规范形式比较
        if (state.saved?.uid && !sameUser(state.saved.uid, auth.uid)) {
            auditLog.record(req, { actor: String(auth.uid).slice(0, 80), action: 'login_failed', detail: 'WeLink 扫码身份与本机主人不一致' });
            throw Object.assign(new Error('这台电脑已绑定其他人的 WeLink，请用账号密码登录'), { code: 'WELINK_LOGIN_OWNER_MISMATCH' });
        }
        await lanShare.welinkIdentity({ refresh: true }).catch(() => null);
        const user = state.owner;
        const tenantId = user.tenantId || tenantsRepo.DEFAULT_TENANT_ID;
        await authSessionsRepo.saveSession(token, user.username, user.role, Date.now() + sessionMaxAgeMs, tenantId);
        authSecurityMonitor.clearSuccessfulLoginState(req, user.username);
        touchUserActivity(user.username);
        auditLog.record(req, { actor: user.username, action: 'login', tenantId, detail: `WeLink 扫码登录（${auth.uid}）` });
        write({ type: 'done', token, role: user.role, username: user.username, tenantId, isSuper: user.isSuper, preferences: await preferencesOf(user.username) });
    } catch (error) {
        if (!controller.signal.aborted) {
            // detail 给登录页「查看详情」用：命令、排队与耗时、退出码、CLI 最后几行输出
            const detail = {};
            for (const key of ['seconds', 'command', 'queuedMs', 'durationMs', 'exitCode', 'output']) if (error?.[key] !== undefined && error[key] !== null && error[key] !== '') detail[key] = error[key];
            write({ type: 'error', code: error.code || 'WELINK_LOGIN_FAILED', error: error.message || 'WeLink 扫码登录失败', detail });
        }
    }
    res.end();
});

// POST /api/auth/logout
router.post('/logout', checkAuth, async (req, res) => {
    try {
        await authSessionsRepo.deleteSession(req.authToken);
        auditLog.record(req, { actor: req.user?.username, action: 'logout', tenantId: req.user?.tenantId });
        res.clearCookie('tools_token', getAuthCookieOptions(req));
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: '注销失败' });
    }
});

// GET /api/auth/me
router.get('/me', checkAuth, async (req, res) => {
    syncAuthCookieIfMissing(req, res);
    const me = { ...req.user, preferences: await preferencesOf(req.user.username) };
    touchUserActivity(me.username);
    if (me.isSuper && me.tenantId !== me.homeTenantId) {
        const tenant = await tenantsRepo.getTenantById(me.tenantId).catch(() => null);
        me.viewingTeam = { id: me.tenantId, name: tenant?.name || me.tenantId };
    }
    res.json(me);
});

// PUT /api/auth/me/preferences：外观、宽屏、完成时通知，只传要改的项
router.put('/me/preferences', checkAuth, async (req, res) => {
    const patch = accountPreferences.clean(req.body);
    if (!Object.keys(patch).length) return res.status(400).json({ error: '没有可保存的设置' });
    try {
        res.json({ preferences: await accountPreferences.save(req.user.username, patch) });
    } catch (err) {
        console.error('[auth] save preferences failed:', err);
        res.status(500).json({ error: '保存设置失败' });
    }
});

// PUT /api/auth/me/password：本人修改密码（需要当前密码），其他设备上的会话随之失效
router.put('/me/password', checkAuth, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body || {};
        const problem = passwordProblem(newPassword);
        if (problem) return res.status(400).json({ error: problem });
        const user = await authUsersRepo.getUser(req.user.username);
        if (!user || !verifyUserPassword(currentPassword, user.passwordHash)) return res.status(400).json({ error: '当前密码不正确' });
        await authUsersRepo.setPassword(req.user.username, newPassword);
        await authSessionsRepo.deleteSessionsForUser(req.user.username, { exceptToken: req.authToken });
        auditLog.record(req, { action: 'password_change', target: req.user.username });
        res.json({ success: true });
    } catch (err) {
        console.error('[auth] change own password failed:', err);
        res.status(500).json({ error: '修改密码失败' });
    }
});

// --- Security Settings & Lock Management (Super Admin Only) ---

router.get('/security/settings', checkAuth, requireSuperAdmin, async (req, res) => {
    try {
        res.json(await authSecuritySettingsRepo.getSettings());
    } catch (err) {
        console.error('[auth] get security settings failed:', err);
        res.status(500).json({ error: '获取安全配置失败' });
    }
});

router.put('/security/settings', checkAuth, requireSuperAdmin, async (req, res) => {
    try {
        const saved = await authSecuritySettingsRepo.saveSettings(req.body || {});
        clearSessionRenewalCache();
        res.json(saved);
    } catch (err) {
        console.error('[auth] save security settings failed:', err);
        res.status(err.statusCode || 500).json({ error: err.message || '保存安全配置失败' });
    }
});

router.get('/security/locks', checkAuth, requireSuperAdmin, async (req, res) => {
    try {
        res.json(await authSecurityMonitor.listActiveLocks());
    } catch (err) {
        console.error('[auth] list security locks failed:', err);
        res.status(500).json({ error: '获取锁定状态失败' });
    }
});

router.delete('/security/locks/:lockKey', checkAuth, requireSuperAdmin, async (req, res) => {
    try {
        const lock = await authSecurityMonitor.unlockLock(req.params.lockKey, req);
        if (!lock) return res.status(404).json({ error: '锁定记录不存在' });
        res.json({ success: true, lock });
    } catch (err) {
        console.error('[auth] unlock security lock failed:', err);
        res.status(500).json({ error: '解除锁定失败' });
    }
});

// GET /api/auth/audit：审计日志（超级管理员）
router.get('/audit', checkAuth, requireSuperAdmin, async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 20));
        const result = await auditLog.list({
            page,
            limit,
            before: req.query.before,
            actor: req.query.actor,
            action: req.query.action,
            platform: req.query.platform
        });
        res.json(result);
    } catch (err) {
        console.error('[auth] 读取审计日志失败：', err);
        res.status(500).json({ error: '读取审计日志失败' });
    }
});

// --- Account Management (Super Admin Only)：一个账号 = 一个团队 ---

// GET /api/auth/users/stats：账号活跃与登录统计（超级管理员）
router.get('/users/stats', checkAuth, requireSuperAdmin, async (req, res) => {
    try {
        const [usersData, sessionsData, auditStats] = await Promise.all([
            authUsersRepo.listUsers(),
            authSessionsRepo.listSessions().catch(() => ({ items: {} })),
            auditLog.getLoginStats().catch(() => null),
        ]);
        const list = Object.values(usersData.items || {});
        const now = new Date();
        const todayStartMs = auditStats?.todayStartMs || new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const weekStartMs = auditStats?.weekStartMs || (todayStartMs - 6 * 86400_000);
        const nowMs = Date.now();
        const activeSessionUsers = new Set();
        for (const sess of Object.values(sessionsData.items || {})) {
            if (sess?.user?.username && Number(sess.expiresAt) > nowMs) {
                activeSessionUsers.add(String(sess.user.username).toLowerCase());
            }
        }
        const todayActiveSet = new Set(auditStats?.todayActiveActors || []);
        const weekActiveSet = new Set(auditStats?.weekActiveActors || []);
        for (const [uname, ts] of dailySeenAt.entries()) {
            if (ts >= todayStartMs) todayActiveSet.add(uname);
            if (ts >= weekStartMs) weekActiveSet.add(uname);
        }
        res.json({
            totalUsers: list.length,
            superAdmins: list.filter(u => u.isSuper).length,
            activeSessions: activeSessionUsers.size,
            todayLogins: auditStats?.todayLogins || 0,
            todayActiveUsers: todayActiveSet.size,
            weekActiveUsers: weekActiveSet.size,
            totalLogins: auditStats?.totalLogins || 0
        });
    } catch (err) {
        console.error('[auth] 获取账号统计失败：', err);
        res.status(500).json({ error: '获取账号统计失败' });
    }
});

// GET /api/auth/users
router.get('/users', checkAuth, requireSuperAdmin, async (req, res) => {
    try {
        const users = (await authUsersRepo.listUsers()).items || {};
        const tenants = new Map((await tenantsRepo.listManagedTenants()).map(item => [item.id, item]));
        const list = Object.values(users);
        const teamName = tenantId => (tenantId === tenantsRepo.DEFAULT_TENANT_ID ? '超级管理员空间' : (tenants.get(tenantId)?.name || list.find(u => u.ownTenantId === tenantId)?.displayName || list.find(u => u.ownTenantId === tenantId)?.username || tenantId));
        res.json(list.map(user => ({
            username: user.username,
            role: user.role,
            isSuper: user.isSuper,
            tenantId: user.tenantId,
            ownTenantId: user.ownTenantId,
            ownTenantActive: user.ownTenantId === tenantsRepo.DEFAULT_TENANT_ID || tenants.get(user.ownTenantId)?.status === 'active',
            // 绑定到别的账号的团队：和那个团队共用工具页面数据（抓取脚本、数据导入、报表、月报等）
            bound: user.tenantId !== user.ownTenantId,
            teamName: teamName(user.tenantId),
            teamMembers: list.filter(other => other.tenantId === user.tenantId).map(other => other.username),
            displayName: user.displayName,
            createdAt: user.createdAt
        })));
    } catch (err) {
        res.status(500).json({ error: '获取用户列表失败' });
    }
});

// POST /api/auth/users：新建账号，同时建好它独立的团队空间
router.post('/users', checkAuth, requireSuperAdmin, async (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = req.body?.password;
    const displayName = String(req.body?.displayName || '').trim().slice(0, 60);
    if (!USERNAME_RE.test(username)) return res.status(400).json({ error: '账号只能用字母、数字、- 和 _，2-63 位，并以字母或数字开头' });
    const problem = passwordProblem(password);
    if (problem) return res.status(400).json({ error: problem });
    const tenantId = username.toLowerCase();
    if (tenantId === tenantsRepo.DEFAULT_TENANT_ID) return res.status(400).json({ error: 'default 是保留名称' });

    try {
        if (await authUsersRepo.getUser(username)) return res.status(400).json({ error: '用户名已存在' });
        if (await tenantsRepo.getTenantById(tenantId).catch(() => null)) return res.status(409).json({ error: '同名团队空间已存在（可能是已删除账号保留的数据），请换一个账号名或先在账号列表里彻底清除' });
        await tenantsRepo.createTenant({ id: tenantId, name: displayName || username, description: `账号 ${username} 的团队空间` });
        try {
            ensureUserSpaceDirs(tenantId);
            await authUsersRepo.createUser({ username, role: 'admin', passwordHash: hashUserPassword(password), tenantId, displayName });
        } catch (error) {
            await tenantsRepo.archiveTenant(tenantId).then(() => tenantsRepo.deleteTenantPermanently(tenantId)).catch(() => {});
            throw error;
        }
        auditLog.record(req, { action: 'user_create', target: username, tenantId });
        res.json({ success: true, username, tenantId });
    } catch (err) {
        console.error('[auth] create user failed:', err);
        res.status(err.statusCode || 500).json({ error: err.message || '创建用户失败' });
    }
});

/** 某个团队空间已没有任何账号在用（无任何账号处于该团队）时彻底清理 */
async function cleanupUnusedTeam(tenantId) {
    if (!tenantId || tenantId === tenantsRepo.DEFAULT_TENANT_ID) return false;
    const inUse = Object.values((await authUsersRepo.listUsers()).items).some(other => other.tenantId === tenantId);
    if (inUse) return false;
    const tenant = await tenantsRepo.getTenantById(tenantId).catch(() => null);
    if (!tenant) return false;
    if (tenant.status === 'active') {
        await tenantsRepo.archiveTenant(tenantId).catch(error => { if (error.statusCode !== 404) throw error; });
    }
    await tenantsRepo.deleteTenantPermanently(tenantId).catch(error => { if (error.statusCode !== 404 && error.statusCode !== 409) throw error; });
    return true;
}

/** 某个团队空间已经没有任何账号在用（既不是谁自己的团队，也没人绑定在上面）就归档；数据保留 */
async function archiveTeamIfOrphaned(tenantId) {
    if (!tenantId || tenantId === tenantsRepo.DEFAULT_TENANT_ID) return false;
    const inUse = Object.values((await authUsersRepo.listUsers()).items).some(other => other.tenantId === tenantId || other.ownTenantId === tenantId);
    if (inUse) return false;
    await tenantsRepo.archiveTenant(tenantId).catch(error => { if (error.statusCode !== 404) throw error; });
    return true;
}

// PUT /api/auth/users/:username/team：把账号绑定到另一个账号的团队（共用该团队的工具页面数据），tenantId 为空则解绑回自己的团队。
// 若原团队仅剩该账号 1 人，切换/绑定后原团队将无人使用并自动清理；解绑回自己团队若原空间已被清理则新建空白团队空间。超级管理员空间不能绑定进去。
router.put('/users/:username/team', checkAuth, requireSuperAdmin, async (req, res) => {
    const username = req.params.username;
    const requested = String(req.body?.tenantId || '').trim().toLowerCase();
    try {
        const user = await authUsersRepo.getUser(username);
        if (!user) return res.status(404).json({ error: '用户不存在' });
        if (user.isSuper) return res.status(403).json({ error: '超级管理员不能绑定到其他团队' });
        const target = requested || user.ownTenantId;
        if (target === tenantsRepo.DEFAULT_TENANT_ID) return res.status(403).json({ error: '不能绑定到超级管理员空间' });
        if (target !== user.ownTenantId) {
            const tenant = await tenantsRepo.getTenantById(target).catch(() => null);
            if (!tenant || tenant.status !== 'active') return res.status(404).json({ error: '团队不存在或已归档' });
        } else {
            const ownTenant = await tenantsRepo.getTenantById(target).catch(() => null);
            if (!ownTenant) {
                await tenantsRepo.createTenant({ id: target, name: user.displayName || user.username, description: `账号 ${username} 的团队空间` });
                ensureUserSpaceDirs(target);
            } else if (ownTenant.status === 'archived') {
                ensureUserSpaceDirs(target);
                await tenantsRepo.restoreTenant(target).catch(() => {});
            }
        }
        if (target === user.tenantId) return res.json({ success: true, unchanged: true, tenantId: target });
        const previousTenantId = user.tenantId;
        await authUsersRepo.setUserTeam(username, target === user.ownTenantId ? '' : target);
        const cleaned = await cleanupUnusedTeam(previousTenantId);
        // 重新登录后按新团队加载，避免页面里还缓存着原团队的数据
        await authSessionsRepo.deleteSessionsForUser(username);
        auditLog.record(req, { action: target === user.ownTenantId ? 'user_team_unbind' : 'user_team_bind', target: username, tenantId: target, detail: { from: previousTenantId, to: target, ...(cleaned ? { cleanedTeamId: previousTenantId } : {}) } });
        res.json({ success: true, tenantId: target, bound: target !== user.ownTenantId, ...(cleaned ? { cleanedTeamId: previousTenantId } : {}) });
    } catch (err) {
        console.error('[auth] bind team failed:', err);
        res.status(err.statusCode || 500).json({ error: err.message || '绑定团队失败' });
    }
});

// DELETE /api/auth/users/:username?purge=1：删除账号；团队数据默认归档保留，purge=1 时一并彻底删除
router.delete('/users/:username', checkAuth, requireSuperAdmin, async (req, res) => {
    const username = req.params.username;
    const purge = ['1', 'true'].includes(String(req.query.purge || '').toLowerCase());
    try {
        const user = await authUsersRepo.getUser(username);
        if (!user) return res.status(404).json({ error: '用户不存在' });
        if (user.isSuper) return res.status(403).json({ error: '超级管理员不能删除' });
        await authUsersRepo.deleteUser(username);
        await authSessionsRepo.deleteSessionsForUser(username);
        await accountPreferences.remove(username).catch(error => console.error('[auth] preferences cleanup failed:', error.message));
        await require('../models/voiceprints').removeForUser(username).catch(error => console.error('[auth] voiceprint cleanup failed:', error.message));
        // 账号自己的团队空间：别人仍绑定在这个团队上时保留，不归档
        const tenantId = user.ownTenantId || user.tenantId;
        const sharedWithOthers = Object.values((await authUsersRepo.listUsers()).items).some(other => other.tenantId === tenantId);
        if (tenantId && tenantId !== tenantsRepo.DEFAULT_TENANT_ID && !sharedWithOthers) {
            await tenantsRepo.archiveTenant(tenantId).catch(error => { if (error.statusCode !== 404) throw error; });
            if (purge) await tenantsRepo.deleteTenantPermanently(tenantId);
        }
        // 被删的账号绑定在别人的团队上：如果它是那个团队最后一个使用者，那个团队也归档
        if (user.tenantId && user.tenantId !== tenantId) await archiveTeamIfOrphaned(user.tenantId);
        auditLog.record(req, { action: purge ? 'user_delete_purge' : 'user_delete', target: username, tenantId });
        res.json({ success: true, purged: purge });
    } catch (err) {
        console.error('[auth] delete user failed:', err);
        res.status(err.statusCode || 500).json({ error: err.message || '删除用户失败' });
    }
});

// PUT /api/auth/users/:username/password：超级管理员重置密码，该账号所有会话下线
router.put('/users/:username/password', checkAuth, requireSuperAdmin, async (req, res) => {
    const { password } = req.body || {};
    const username = req.params.username;
    const problem = passwordProblem(password);
    if (problem) return res.status(400).json({ error: problem });
    try {
        if (!await authUsersRepo.setPassword(username, password)) return res.status(404).json({ error: '用户不存在' });
        await authSessionsRepo.deleteSessionsForUser(username, { exceptToken: username === req.user.username ? req.authToken : '' });
        auditLog.record(req, { action: 'password_reset', target: username });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: '修改密码失败' });
    }
});

module.exports = router;
