const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'license-ci-'));
process.env.DESKTOP_LICENSE_SIGNING_KEY_FILE = path.join(dir, 'signing-key.json');
process.env.DESKTOP_LICENSE_REGISTRY_FILE = path.join(dir, 'registry.json');

const authority = require('../backend/models/desktop-license-authority');
const registry = require('../backend/models/desktop-license-registry');
const { encodeMachineCode } = require('../backend/models/desktop-machine-code');
const { createCiLicenseIssuer, readSecret, sameSecret, CI_LABEL_PREFIX, CI_TTL_MS } = require('../backend/models/desktop-license-ci');

const machineId = 'a'.repeat(32);
const machineCode = encodeMachineCode({ machineId, host: 'runner', platform: 'win32', arch: 'x64', source: 'win32', signals: ['machine-guid'] });

function decode(token) {
    const payloadPart = String(token).split('.')[1];
    return JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
}

test('CI 授权：绑定构建机机器码、2 小时过期、登记可见', () => {
    let now = Date.now();
    const issuer = createCiLicenseIssuer({ authority, registry, getSecret: () => 's3cret', now: () => now });
    const result = issuer.issue({ secret: 's3cret', machineCode, run: 'owner/repo 123 abcdef12 <script>' });
    assert.equal(result.status, 200);
    const payload = decode(result.body.token);
    assert.equal(payload.machineId, machineId, '仍然绑定设备');
    assert.equal(payload.expiresAt, now + CI_TTL_MS);
    assert.equal(result.body.licenseId, payload.licenseId);
    const record = registry.getRecord(payload.licenseId);
    assert.ok(record.label.startsWith(`${CI_LABEL_PREFIX} owner/repo 123 abcdef12`));
    assert.doesNotMatch(record.label, /[<>]/);
    // 过期后下一次签发时自动归档
    now += CI_TTL_MS + 1000;
    assert.equal(issuer.issue({ secret: 's3cret', machineCode, run: 'next' }).status, 200);
    assert.equal(registry.getRecord(payload.licenseId).status, 'archived');
});

test('CI 授权：未配置密钥时接口不存在，密钥错误、缺机器码、机器码无效、超频都拒绝', () => {
    assert.equal(createCiLicenseIssuer({ authority, registry, getSecret: () => '' }).issue({ secret: 'x', machineCode }).status, 404);
    const issuer = createCiLicenseIssuer({ authority, registry, getSecret: () => 'right', hourlyLimit: 2 });
    assert.equal(issuer.issue({ secret: 'wrong', machineCode }).status, 401);
    assert.equal(issuer.issue({ secret: '', machineCode }).status, 401);
    assert.equal(issuer.issue({ secret: 'right' }).status, 400);
    assert.equal(issuer.issue({ secret: 'right', machineCode: 'not-a-code' }).status, 400);
    assert.equal(issuer.issue({ secret: 'right', machineCode }).status, 200);
    assert.equal(issuer.issue({ secret: 'right', machineCode }).status, 200);
    assert.equal(issuer.issue({ secret: 'right', machineCode }).status, 429);
});

test('CI 密钥：环境变量优先，其次数据目录文件；比较不泄露长度差异', () => {
    const file = path.join(dir, 'ci-secret');
    fs.writeFileSync(file, '  from-file \n');
    assert.equal(readSecret({ env: {}, secretFile: file }), 'from-file');
    assert.equal(readSecret({ env: { DESKTOP_LICENSE_CI_SECRET: 'from-env' }, secretFile: file }), 'from-env');
    assert.equal(readSecret({ env: {}, secretFile: path.join(dir, 'missing') }), '');
    assert.equal(sameSecret('abc', 'abc'), true);
    assert.equal(sameSecret('abc', 'abcd'), false);
    assert.equal(sameSecret('', ''), false);
});

test('冒烟脚本与工作流：有密钥时先换短期授权，并要求后端在独立进程运行', () => {
    const script = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'desktop-smoke-test.js'), 'utf8');
    assert.match(script, /DRAGON_CI_LICENSE_SECRET/);
    assert.match(script, /\/ci-issue/);
    assert.match(script, /checkBackendProcess\(dir\)/);
    const workflow = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'build.yml'), 'utf8');
    assert.match(workflow, /DRAGON_CI_LICENSE_SECRET: \$\{\{ secrets\.DRAGON_CI_LICENSE_SECRET \}\}/);
    const route = fs.readFileSync(path.join(__dirname, '..', 'backend', 'routes', 'desktop-license-public.js'), 'utf8');
    assert.match(route, /router\.post\('\/ci-issue'/);
});

test('冒烟测试签发失败即退出，已签发的授权只写入本次启动的临时目录', async () => {
    const { promisify } = require('node:util');
    const execFile = promisify(require('node:child_process').execFile);
    const runner = fs.mkdtempSync(path.join(dir, 'runner-'));
    const capture = path.join(dir, 'launched.json');
    const preload = path.join(dir, 'smoke-fixture.cjs');
    const fixtureToken = 'fixture-license';
    fs.writeFileSync(preload, `
        const fs = require('node:fs'), path = require('node:path');
        global.fetch = async () => Response.json(
            process.env.FIXTURE_ISSUE === 'ok' ? { token: 'fixture-license', expiresAt: 7200000 } : {},
            { status: process.env.FIXTURE_ISSUE === 'ok' ? 200 : 503 }
        );
        if (process.env.DRAGON_SMOKE_PROFILE) {
            const profile = process.env.DRAGON_SMOKE_PROFILE;
            const license = JSON.parse(fs.readFileSync(path.join(profile, 'desktop-license.json')));
            fs.writeFileSync(process.env.FIXTURE_CAPTURE, JSON.stringify({ profile, license }));
            fs.writeFileSync(path.join(profile, 'desktop-license-public-status.json'), JSON.stringify({ valid: false }));
        }
    `);
    const run = issue => execFile(process.execPath, [
        path.join(__dirname, '../scripts/desktop-smoke-test.js'), '--app', process.execPath,
        '--unpacked', runner, '--timeout', '1'
    ], { env: { ...process.env, DRAGON_SMOKE_PROFILE: '', DRAGON_CI_LICENSE_SECRET: 'fixture-secret',
        FIXTURE_ISSUE: issue, FIXTURE_CAPTURE: capture, RUNNER_TEMP: runner,
        HOME: dir, APPDATA: dir, XDG_CONFIG_HOME: dir, NODE_OPTIONS: '--require ' + JSON.stringify(preload.split(path.sep).join('/')) } });
    await assert.rejects(run('failed'), error => error.code === 1 && /HTTP 503/.test(error.stderr));
    assert.equal(fs.existsSync(capture), false);
    assert.deepEqual(fs.readdirSync(runner), []);
    await assert.rejects(run('ok'), error => error.code === 1 && /已注入 CI License/.test(error.stderr));
    const launched = JSON.parse(fs.readFileSync(capture));
    assert.equal(path.dirname(launched.profile), runner);
    assert.deepEqual(launched.license, { token: fixtureToken });
    assert.deepEqual(fs.readdirSync(runner), []);
});
