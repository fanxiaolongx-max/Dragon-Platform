const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const express = require('express');
const supertest = require('supertest');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wardrobe-journal-test-'));
process.env.TOOLS_DATA_DIR = path.join(sandbox, 'data');
process.env.TOOLS_REPORT_DATA_DIR = path.join(sandbox, 'reports');
const appDb = require('../backend/models/app-db');
const platformDb = require('../backend/models/platform-db');
const tenantPool = require('../backend/models/tenant-sqlite-pool');
const { runWithTenant } = require('../backend/models/tenant-context');
const tools = require('../backend/models/custom-tools-repository');
const distribution = require('../backend/models/tool-distribution');
const aiSettings = require('../backend/models/ai-settings-repository');
const aiProvider = require('../backend/models/ai-provider-client');
const originalClient = aiProvider.createClient;
let aiReplies;
aiProvider.createClient = (...args) => aiReplies || originalClient(...args);
const router = require('../backend/routes/wardrobe-journal');
aiProvider.createClient = originalClient;

test.after(async () => {
    require('../backend/models/alert-center-repository').clearPendingAiEnqueues?.();
    await Promise.all([appDb.closeDatabase(), platformDb.closeDatabase(), tenantPool.closeAll()]);
    fs.rmSync(sandbox, { recursive: true, force: true });
});

test('private wardrobe writes and photos are scoped to the signed-in owner and active tenant', async t => {
    const tool = path.join(tools.getCustomToolsDir(), 'wardrobe-journal');
    const source = path.join(__dirname, '../backend/builtin-tools/wardrobe-journal');
    fs.mkdirSync(tool, { recursive: true });
    for (const file of ['index.html', '.tool-manifest.json']) fs.copyFileSync(path.join(source, file), path.join(tool, file));
    await tools.reconcileToolsFromDisk();
    await distribution.setSharedAccess('wardrobe-journal', true, 'admin');

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        const tenant = req.get('x-test-tenant') || 'alpha';
        const username = req.get('x-test-user');
        if (username) req.user = { username, tenantId: tenant, homeTenantId: tenant, role: 'viewer' };
        runWithTenant(tenant, next);
    });
    app.use(router);
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
    });
    const http = supertest(server);
    const photo = fs.readFileSync(path.join(source, 'photos/knit.jpg'));
    const photoData = 'data:image/jpeg;base64,' + photo.toString('base64');
    const row = '/entries/items/same-id';
    const media = '/image/items/same-id/photo';

    await http.get('/entries').expect(403);
    await http.put(row).set('x-test-user', 'alice').send({ name: 'Alice knit', category: 'tops', photo: photoData }).expect(200);
    await http.put(row).set('x-test-user', 'alice').send({ name: 'Alice knit, edited', category: 'tops' }).expect(200);
    await http.put(row).set('x-test-user', 'bob').send({ name: 'Bob coat', category: 'outerwear' }).expect(200);

    const { body: alice } = await http.get('/entries').set('x-test-user', 'alice').expect(200);
    assert.deepEqual(alice.map(({ name, hasPhoto }) => [name, hasPhoto]), [['Alice knit, edited', 1]]);
    await http.get(media).set('x-test-user', 'alice').expect('Content-Type', /image\/jpeg/).expect('Cache-Control', 'no-store').expect(200);
    await http.get(media).set('x-test-user', 'bob').expect(404);
    await http.delete(row).set('x-test-user', 'alice').set('x-test-tenant', 'beta').expect(200);
    await http.get(media).set('x-test-user', 'alice').set('x-test-tenant', 'beta').expect(404);
    await http.get(media).set('x-test-user', 'alice').expect(200);
    await http.put(row).set('x-test-user', 'alice').send({ name: 'Invalid', photo: 'data:image/jpeg;base64,AAAA' }).expect(400);

    await http.delete('/entries/items/demo-knit').set('x-test-user', 'alice').expect(200);
    const { body: afterDemo } = await http.get('/entries').set('x-test-user', 'alice').expect(200);
    assert.ok(afterDemo.some(entry => entry.id === 'demo-knit' && entry.deleted));
    await http.delete(row).set('x-test-user', 'alice').expect(200);
    await http.get(media).set('x-test-user', 'alice').expect(404);
    const { body: bob } = await http.get('/entries').set('x-test-user', 'bob').expect(200);
    assert.deepEqual(bob.map(entry => entry.name), ['Bob coat']);

    const configured = async () => ({ hasApiKey: true, keyLooksValid: true });
    t.mock.method(aiSettings, 'getRuntimeSettings', configured);
    t.mock.method(aiSettings, 'getImageRuntimeSettings', configured);
    aiReplies = {
        async generateChat({ messages }) {
            if (messages[0].images) return { text: '{"name":"Recognized knit","category":"tops","color":"Ivory"}' };
            const wardrobe = JSON.parse(messages[0].content);
            assert.deepEqual(wardrobe.items.map(item => item.name), ['Bob coat']);
            return { text: '{"name":"Work look","notes":"Layer with a coat","itemIds":["same-id","unknown-id"]}' };
        },
        async generateImage({ images, aspectRatio }) {
            assert.equal(aspectRatio, '3:4');
            assert.equal(images.length, 3);
            const { decodeImage } = require('../backend/models/platform-logo-image');
            for (const [index, sheet] of images.slice(0, 2).entries()) {
                const { width, height } = decodeImage(Buffer.from(sheet.data, 'base64'));
                assert.deepEqual([width, height], index === 0 ? [640, 320] : [640, 640]);
            }
            return { images: [{ data: photo.toString('base64') }] };
        }
    };
    const recognized = await http.post('/classify').set('x-test-user', 'bob').send({ photo: photoData }).expect(200);
    assert.equal(recognized.body.category, 'tops');
    assert.equal(recognized.body.rotation, undefined);

    // Beta auto-orient: topEdge maps cleanly to clockwise rotation degrees, invalid falls back to 0
    let nextClassifyReply = '';
    const prevGenerateChat = aiReplies.generateChat;
    aiReplies.generateChat = async (opts) => {
        if (opts.messages[0].images && nextClassifyReply) {
            assert.match(opts.systemInstruction, /topEdge/);
            return { text: nextClassifyReply };
        }
        return prevGenerateChat(opts);
    };
    const orientCases = [
        ['{"name":"Shirt","category":"tops","topEdge":"left"}', 90],
        ['{"name":"Shirt","category":"tops","topEdge":"bottom"}', 180],
        ['{"name":"Shirt","category":"tops","topEdge":"right"}', 270],
        ['{"name":"Shirt","category":"tops","topEdge":"top"}', 0],
        ['{"name":"衬衫","category":"tops","topEdge":"左侧"}', 90],
        ['{"name":"Shirt","category":"tops","rotation":270}', 270],
        ['{"name":"Shirt","category":"tops","topEdge":"diagonal","rotation":45}', 0]
    ];
    for (const [replyText, expectedRotation] of orientCases) {
        nextClassifyReply = replyText;
        const res = await http.post('/classify').set('x-test-user', 'bob').send({ photo: photoData, autoOrient: true }).expect(200);
        assert.equal(res.body.rotation, expectedRotation);
    }
    // 模型常返回列表：取最主要的一件，其余只报名称；标签列表合并成文字
    nextClassifyReply = '```json\n[{"name":"红色上衣","category":"tops","color":["红色","酒红"],"tags":["短袖","棉质"],"topEdge":"left"},{"name":"黑色托特包","category":"accessories"}]\n```';
    const listed = await http.post('/classify').set('x-test-user', 'bob').send({ photo: photoData, autoOrient: true }).expect(200);
    assert.deepEqual(listed.body, { name: '红色上衣', notes: '', category: 'tops', color: '红色, 酒红', temperature: '', tags: '短袖, 棉质', others: ['黑色托特包'], rotation: 90 });
    nextClassifyReply = '{"name":"外套","category":"outerwear","tags":"长款","others":["靴子","外套"]}';
    assert.deepEqual((await http.post('/classify').set('x-test-user', 'bob').send({ photo: photoData, autoOrient: true }).expect(200)).body.others, ['靴子']);
    for (const empty of ['[]', 'null', '[null]', '看不清', '{"category":"tops"}']) {
        nextClassifyReply = empty;
        await http.post('/classify').set('x-test-user', 'bob').send({ photo: photoData, autoOrient: true }).expect(422);
    }
    nextClassifyReply = '';
    aiReplies.generateChat = prevGenerateChat;
    const advice = await http.post('/advice').set('x-test-user', 'bob').send({ message: 'Something warm for work' }).expect(200);
    assert.deepEqual(advice.body.itemIds, ['same-id']);
    await http.put(row).set('x-test-user', 'bob').send({ name: 'Bob coat', photo: photoData }).expect(200);
    await http.put('/entries/studio/front').set('x-test-user', 'bob').send({ name: 'Front', photo: photoData }).expect(200);
    await http.put('/entries/studio/portrait').set('x-test-user', 'bob').send({ name: 'Portrait', photo: photoData }).expect(200);
    await http.put('/entries/looks/work-look').set('x-test-user', 'bob').send({ ...advice.body, itemIds: ['same-id', 'demo-trousers'] }).expect(200);
    await http.post('/render/work-look').set('x-test-user', 'bob').send({}).expect(200);
    await http.get('/image/looks/work-look/rendered').set('x-test-user', 'bob').expect('Content-Type', /image\/jpeg/).expect(200);
    await http.get('/image/looks/work-look/rendered').set('x-test-user', 'alice').expect(404);
});

test('standalone register, admin approval, trial limits, and unlimited logged-in access', async t => {
    const repo = require('../backend/models/wardrobe-journal-repository');
    const savedLimits = { ...repo.TRIAL_LIMITS };
    t.after(() => Object.assign(repo.TRIAL_LIMITS, savedLimits));

    const tool = path.join(tools.getCustomToolsDir(), 'wardrobe-journal');
    const source = path.join(__dirname, '../backend/builtin-tools/wardrobe-journal');
    fs.mkdirSync(tool, { recursive: true });
    for (const file of ['index.html', '.tool-manifest.json']) fs.copyFileSync(path.join(source, file), path.join(tool, file));
    await tools.reconcileToolsFromDisk();
    await distribution.setSharedAccess('wardrobe-journal', true, 'admin');
    await tools.updateToolAccess('wardrobe-journal', false);

    const configured = async () => ({ hasApiKey: true, keyLooksValid: true });
    t.mock.method(aiSettings, 'getRuntimeSettings', configured);
    aiReplies = {
        async generateChat({ messages }) {
            if (messages[0].images) return { text: '{"name":"AI Sweater","category":"tops","color":"Cream"}' };
            return { text: '{"name":"AI Look","notes":"Clean","itemIds":["item-1"]}' };
        }
    };

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((req, _res, next) => {
        const tenant = req.get('x-test-tenant') || 'default';
        const username = req.get('x-test-user');
        if (username) {
            req.user = {
                username,
                tenantId: tenant,
                homeTenantId: tenant,
                role: req.get('x-test-role') || 'viewer',
                isSuper: req.get('x-test-super') === '1'
            };
        }
        runWithTenant(tenant, next);
    });
    app.use(router);
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        await tools.updateToolAccess('wardrobe-journal', false);
    });

    const http = supertest(server);
    const photo = fs.readFileSync(path.join(source, 'photos/knit.jpg'));
    const photoData = 'data:image/jpeg;base64,' + photo.toString('base64');
    const devA = 'a'.repeat(64);
    const devB = 'b'.repeat(64);
    const cookieOf = (res, name) => (res.headers['set-cookie'] || []).map(v => v.split(';')[0]).find(v => v.startsWith(name + '='));

    // 1. 免登录关闭时，未登录访问均被拦截
    await http.get('/auth/me').set('x-wardrobe-device', devA).expect(403);
    await http.get('/entries').set('x-wardrobe-device', devA).expect(403);

    // 2. 开启免登录：未注册进入试用模式
    await tools.updateToolAccess('wardrobe-journal', true);
    const meTrial = await http.get('/auth/me').set('x-wardrobe-device', devA).expect(200);
    assert.equal(meTrial.body.mode, 'trial');
    assert.equal(meTrial.body.unlimited, false);
    assert.equal(meTrial.body.limits.entries.limit, 6);
    assert.equal(meTrial.body.limits.uploadsToday.limit, 5);
    assert.equal(meTrial.body.limits.aiToday.limit, 3);
    const devACookie = cookieOf(meTrial, 'wardrobe_journal_device');
    assert.ok(devACookie);

    // 3. 试用上传频率冷却限制（默认 10s 内二次上传返回 429 TRIAL_RATE_LIMIT）
    await http.put('/entries/items/item-1').set('Cookie', devACookie).send({ name: 'T1', category: 'tops', photo: photoData }).expect(200);
    const fastUpload = await http.put('/entries/items/item-2').set('Cookie', devACookie).send({ name: 'T2', category: 'tops', photo: photoData }).expect(429);
    assert.equal(fastUpload.body.code, 'TRIAL_RATE_LIMIT');

    // 关闭冷却测试每日上传次数上限（5 次）与保存条目数量上限（6 条）
    repo.TRIAL_LIMITS.uploadCooldownMs = 0;
    for (let i = 2; i <= 5; i++) {
        await http.put(`/entries/items/item-${i}`).set('Cookie', devACookie).send({ name: `T${i}`, category: 'tops', photo: photoData }).expect(200);
    }
    const sixthUpload = await http.put('/entries/items/item-6').set('Cookie', devACookie).send({ name: 'T6', category: 'tops', photo: photoData }).expect(429);
    assert.equal(sixthUpload.body.code, 'TRIAL_UPLOAD_LIMIT');
    // 第 6 条不带照片可以保存，第 7 条触发条目数量上限 429 TRIAL_ENTRY_LIMIT
    await http.put('/entries/items/item-6').set('Cookie', devACookie).send({ name: 'T6 text', category: 'tops' }).expect(200);
    const seventhEntry = await http.put('/entries/items/item-7').set('Cookie', devACookie).send({ name: 'T7', category: 'tops' }).expect(429);
    assert.equal(seventhEntry.body.code, 'TRIAL_ENTRY_LIMIT');
    // 编辑已有条目不受新增数量限制
    await http.put('/entries/items/item-6').set('Cookie', devACookie).send({ name: 'T6 updated', category: 'tops' }).expect(200);

    // 4. 试用 AI 频率冷却 + 每日次数上限（3 次）
    await http.post('/classify').set('Cookie', devACookie).send({ photo: photoData }).expect(200);
    const fastAi = await http.post('/classify').set('Cookie', devACookie).send({ photo: photoData }).expect(429);
    assert.equal(fastAi.body.code, 'TRIAL_RATE_LIMIT');
    repo.TRIAL_LIMITS.aiCooldownMs = 0;
    await http.post('/classify').set('Cookie', devACookie).send({ photo: photoData }).expect(200);
    await http.post('/classify').set('Cookie', devACookie).send({ photo: photoData }).expect(200);
    const fourthAi = await http.post('/classify').set('Cookie', devACookie).send({ photo: photoData }).expect(429);
    assert.equal(fourthAi.body.code, 'TRIAL_AI_LIMIT');

    // 5. 单独注册 → 等待审批 → 拒绝后可重提 → 管理员同意 → 自动继承试用数据 → 登录后无限制
    const reg1 = await http.post('/auth/register').set('Cookie', devACookie).send({
        username: 'Lily', displayName: '小丽', password: 'password123', note: '手机端整理衣柜'
    }).expect(201);
    assert.equal(reg1.body.status, 'pending');
    const regId = reg1.body.account.id;

    // 审批前登录被拒
    const pendingLogin = await http.post('/auth/login').send({ username: 'lily', password: 'password123' }).expect(403);
    assert.equal(pendingLogin.body.code, 'ACCOUNT_PENDING');

    // 普通用户无权查看或审批
    const nonAdminList = await http.get('/admin/registrations').set('x-test-user', 'viewer1').expect(200);
    assert.equal(nonAdminList.body.canManage, false);
    assert.equal(nonAdminList.body.pendingCount, 0);
    await http.post(`/admin/registrations/${regId}/approve`).set('x-test-user', 'viewer1').expect(403);

    // 管理员在运维待办 / 消息中心查到待审批记录
    const adminList = await http.get('/admin/registrations').set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1').expect(200);
    assert.equal(adminList.body.canManage, true);
    assert.equal(adminList.body.pendingCount, 1);
    assert.equal(adminList.body.items[0].username, 'lily');
    assert.equal(adminList.body.items[0].note, '手机端整理衣柜');

    // 管理员先拒绝
    await http.post(`/admin/registrations/${regId}/reject`).set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1').send({ reason: '请填真实称呼' }).expect(200);
    const rejectedLogin = await http.post('/auth/login').send({ username: 'lily', password: 'password123' }).expect(403);
    assert.equal(rejectedLogin.body.code, 'ACCOUNT_REJECTED');
    assert.match(rejectedLogin.body.error, /请填真实称呼/);

    // 用户重新提交注册 → 管理员同意
    const reg2 = await http.post('/auth/register').set('Cookie', devACookie).send({
        username: 'lily', displayName: '李丽', password: 'newpassword123', note: '朋友推荐'
    }).expect(201);
    await http.post(`/admin/registrations/${reg2.body.account.id}/approve`).set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1').expect(200);

    // 审批通过后登录成功
    const loginRes = await http.post('/auth/login').send({ username: 'lily', password: 'newpassword123' }).expect(200);
    const sessionCookie = cookieOf(loginRes, 'wardrobe_journal_session');
    assert.ok(sessionCookie);
    assert.match((loginRes.headers['set-cookie'] || []).join(';'), /HttpOnly/i);

    const meAuthed = await http.get('/auth/me').set('Cookie', sessionCookie).expect(200);
    assert.equal(meAuthed.body.mode, 'account');
    assert.equal(meAuthed.body.unlimited, true);
    assert.equal(meAuthed.body.user.displayName, '李丽');

    // 试用期保存的 6 条衣物已自动迁移到正式账号，且独立账号无法触碰管理员接口
    const migrated = await http.get('/entries').set('Cookie', sessionCookie).expect(200);
    assert.equal(migrated.body.length, 6);
    await http.get('/image/items/item-1/photo').set('Cookie', sessionCookie).expect('Content-Type', /image\/jpeg/).expect(200);
    await http.post(`/admin/registrations/${reg2.body.account.id}/reject`).set('Cookie', sessionCookie).expect(403);

    // 恢复严格冷却后验证：已登录独立账号上传、数量、AI 均无任何频率/次数限制
    repo.TRIAL_LIMITS.uploadCooldownMs = 60_000;
    repo.TRIAL_LIMITS.aiCooldownMs = 60_000;
    for (let i = 7; i <= 10; i++) {
        await http.put(`/entries/items/item-${i}`).set('Cookie', sessionCookie).send({ name: `Unlimited ${i}`, category: 'tops', photo: photoData }).expect(200);
    }
    for (let i = 0; i < 4; i++) {
        await http.post('/classify').set('Cookie', sessionCookie).send({ photo: photoData }).expect(200);
    }

    // 另一台未注册设备看不到 lily 的数据
    const otherEntries = await http.get('/entries').set('x-wardrobe-device', devB).expect(200);
    assert.deepEqual(otherEntries.body, []);

    // 在同一浏览器已登录 Dragon Claw 平台账号时，独立账号会话优先，退出独立账号只清衣橱 Cookie、不影响平台登录
    const dualMe = await http.get('/auth/me').set('Cookie', sessionCookie).set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1').expect(200);
    assert.equal(dualMe.body.mode, 'account');
    assert.equal(dualMe.body.user.username, 'lily');
    assert.equal(dualMe.body.hasPlatformUser, true);
    const logoutDual = await http.post('/auth/logout').set('Cookie', sessionCookie).set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1').expect(200);
    const clearedCookies = (logoutDual.headers['set-cookie'] || []).join(';');
    assert.match(clearedCookies, /wardrobe_journal_session=;/);
    assert.doesNotMatch(clearedCookies, /tools_token=/);
    const backToPlatform = await http.get('/auth/me').set('Cookie', sessionCookie).set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1').expect(200);
    assert.equal(backToPlatform.body.mode, 'platform');
    assert.equal(backToPlatform.body.user.username, 'admin');

    // 未登录平台账号时，退出独立账号后回到试用模式
    const loginAgain = await http.post('/auth/login').send({ username: 'lily', password: 'newpassword123' }).expect(200);
    const sessionCookie2 = cookieOf(loginAgain, 'wardrobe_journal_session');
    await http.post('/auth/logout').set('Cookie', sessionCookie2).expect(200);
    const afterLogout = await http.get('/auth/me').set('Cookie', sessionCookie2).set('x-wardrobe-device', devB).expect(200);
    assert.equal(afterLogout.body.mode, 'trial');

    // 关闭免登录后，试用和独立账号均立刻不可用
    await tools.updateToolAccess('wardrobe-journal', false);
    await http.get('/entries').set('x-wardrobe-device', devB).expect(403);
    await http.post('/auth/login').send({ username: 'lily', password: 'newpassword123' }).expect(403);
});

test('per-user token usage tracking, 5h/weekly rolling quotas, and platform admin unified quota settings', async t => {
    const repo = require('../backend/models/wardrobe-journal-repository');
    const tool = path.join(tools.getCustomToolsDir(), 'wardrobe-journal');
    const source = path.join(__dirname, '../backend/builtin-tools/wardrobe-journal');
    fs.mkdirSync(tool, { recursive: true });
    for (const file of ['index.html', '.tool-manifest.json']) fs.copyFileSync(path.join(source, file), path.join(tool, file));
    await tools.reconcileToolsFromDisk();
    await distribution.setSharedAccess('wardrobe-journal', true, 'admin');
    await tools.updateToolAccess('wardrobe-journal', true);

    const configured = async () => ({ hasApiKey: true, keyLooksValid: true });
    t.mock.method(aiSettings, 'getRuntimeSettings', configured);
    aiReplies = {
        async generateChat({ messages }) {
            if (messages[0].images) {
                return {
                    text: '{"name":"Token Sweater","category":"tops","color":"Beige"}',
                    usage: { promptTokens: 2000, outputTokens: 1000, totalTokens: 3000 }
                };
            }
            return {
                text: '{"name":"Token Look","notes":"Simple","itemIds":["t1"]}',
                usage: { promptTokens: 1500, outputTokens: 500, totalTokens: 2000 }
            };
        }
    };

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((req, _res, next) => {
        const tenant = req.get('x-test-tenant') || 'default';
        const username = req.get('x-test-user');
        if (username) {
            req.user = {
                username,
                tenantId: tenant,
                homeTenantId: tenant,
                role: req.get('x-test-role') || 'viewer',
                isSuper: req.get('x-test-super') === '1'
            };
        }
        runWithTenant(tenant, next);
    });
    app.use(router);
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        await tools.updateToolAccess('wardrobe-journal', false);
    });

    const http = supertest(server);
    const photo = fs.readFileSync(path.join(source, 'photos/knit.jpg'));
    const photoData = 'data:image/jpeg;base64,' + photo.toString('base64');
    const cookieOf = (res, name) => (res.headers['set-cookie'] || []).map(v => v.split(';')[0]).find(v => v.startsWith(name + '='));

    // Register & approve standalone user "ming"
    const reg = await http.post('/auth/register').set('x-wardrobe-device', 'c'.repeat(64)).send({
        username: 'ming', displayName: '小明', password: 'password123'
    }).expect(201);
    await http.post(`/admin/registrations/${reg.body.account.id}/approve`)
        .set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1').expect(200);
    const loginRes = await http.post('/auth/login').send({ username: 'ming', password: 'password123' }).expect(200);
    const mingCookie = cookieOf(loginRes, 'wardrobe_journal_session');

    // 1. Standalone user & non-admin platform user cannot change unified quota
    await http.put('/quota-config').set('Cookie', mingCookie).send({ fiveHourTokens: 10000, weeklyTokens: 50000 }).expect(403);
    await http.put('/quota-config').set('x-test-user', 'viewer1').send({ fiveHourTokens: 10000, weeklyTokens: 50000 }).expect(403);

    // 2. Platform admin sees canManageQuota=true and bounds; invalid ranges rejected
    const adminMe = await http.get('/auth/me').set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1').expect(200);
    assert.equal(adminMe.body.canManageQuota, true);
    assert.equal(adminMe.body.tokenUsage.exempt, true);
    assert.equal(adminMe.body.quotaBounds.fiveHourMin, 5000);

    await http.put('/quota-config').set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1')
        .send({ fiveHourTokens: 1000, weeklyTokens: 50000 }).expect(400);
    await http.put('/quota-config').set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1')
        .send({ fiveHourTokens: 50000, weeklyTokens: 30000 }).expect(400);

    // 3. Admin sets unified quota: 5h = 5,000, weekly = 20,000
    const savedCfg = await http.put('/quota-config').set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1')
        .send({ fiveHourTokens: 5000, weeklyTokens: 20000 }).expect(200);
    assert.equal(savedCfg.body.config.fiveHourTokens, 5000);
    assert.equal(savedCfg.body.config.weeklyTokens, 20000);

    // 4. Standalone user calls /classify twice (3000 + 3000 = 6000 >= 5000) -> 3rd call hits 5h limit!
    await http.post('/classify').set('Cookie', mingCookie).send({ photo: photoData }).expect(200);
    await http.post('/classify').set('Cookie', mingCookie).send({ photo: photoData }).expect(200);
    const blocked5h = await http.post('/classify').set('Cookie', mingCookie).send({ photo: photoData }).expect(429);
    assert.equal(blocked5h.body.code, 'TOKEN_QUOTA_5H_EXCEEDED');

    // Personal center (/auth/me) reports exact token usage for ming
    const mingMe = await http.get('/auth/me').set('Cookie', mingCookie).expect(200);
    assert.equal(mingMe.body.canManageQuota, false);
    assert.equal(mingMe.body.tokenUsage.fiveHour.used, 6000);
    // 滚动窗口：最早一笔过期时开始恢复，最后一笔过期时全部恢复
    const base = Date.now();
    await repo.recordTokenUsage('acct:window', 'advice', { totalTokens: 100, now: base - 3_600_000 });
    await repo.recordTokenUsage('acct:window', 'advice', { totalTokens: 200, now: base - 60_000 });
    const rolling = await repo.getTokenUsageSummary('acct:window', { now: base });
    assert.deepEqual([rolling.fiveHour.resetAt, rolling.fiveHour.fullAt], [base - 3_600_000 + repo.FIVE_HOUR_MS, base - 60_000 + repo.FIVE_HOUR_MS]);
    assert.deepEqual([rolling.weekly.resetAt, rolling.weekly.fullAt], [base - 3_600_000 + repo.WEEKLY_MS, base - 60_000 + repo.WEEKLY_MS]);
    assert.equal(mingMe.body.tokenUsage.fiveHour.limit, 5000);
    assert.equal(mingMe.body.tokenUsage.weekly.used, 6000);
    assert.equal(mingMe.body.tokenUsage.total.tokens, 6000);
    assert.equal(mingMe.body.tokenUsage.total.promptTokens, 4000);
    assert.equal(mingMe.body.tokenUsage.total.outputTokens, 2000);
    assert.equal(mingMe.body.tokenUsage.total.breakdown.classify, 2);

    // 5. Admin raises 5h limit to 20,000 -> ming immediately unblocked!
    await http.put('/quota-config').set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1')
        .send({ fiveHourTokens: 20000, weeklyTokens: 20000 }).expect(200);
    await http.post('/classify').set('Cookie', mingCookie).send({ photo: photoData }).expect(200);

    // 6. Seed older usage (10 hours ago, outside 5h window but inside 7d window) -> triggers weekly quota!
    await runWithTenant('default', () => repo.recordTokenUsage(repo.accountOwner('ming'), 'render', {
        promptTokens: 0,
        outputTokens: 12000,
        totalTokens: 12000,
        estimated: true,
        now: Date.now() - 10 * 60 * 60 * 1000
    }));
    const blockedWeek = await http.post('/classify').set('Cookie', mingCookie).send({ photo: photoData }).expect(429);
    assert.equal(blockedWeek.body.code, 'TOKEN_QUOTA_WEEKLY_EXCEEDED');

    // 7. Platform admin is exempt from blocking and still records own usage
    await http.post('/classify').set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1')
        .send({ photo: photoData }).expect(200);
    const adminAfter = await http.get('/auth/me').set('x-test-user', 'admin').set('x-test-role', 'admin').set('x-test-super', '1').expect(200);
    assert.equal(adminAfter.body.tokenUsage.total.tokens, 3000);
});
