// 一键催办 · WeLink 一键发送：用本机已登录的 welink-cli（内置，不用自己安装）直接发提醒，
// 代替「复制自动化脚本 → 打开 PowerShell 粘贴执行」。通道与脚本一致：专属单聊、群聊、邮件抄送、日程邀请。
// 只在桌面版 + 内网 + 默认租户可用（CLI 用的是本机登录的个人身份）；CLI 未登录时页面按钮置灰并提示登录。
// 消息内容由页面按分发策略生成后传进来，这里只做校验、逐条执行并回报每一步结果。
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const runner = require('./channels/welink-cli-runner');
const network = require('./channels/welink-network');

const ACCOUNT_RE = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,99}$/;
const GROUP_RE = /^[A-Za-z0-9_.:@-]{1,128}$/;
const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const MAX_TEXT = 30000;
const MAX_TARGETS = 300;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const LOGIN_HINT = 'WeLink CLI 未登录：请先在首页左下角账号区「扫码登录」WeLink，登录后刷新本页';

let overrides = {};
const isDesktop = () => (overrides.desktop !== undefined ? overrides.desktop : process.env.TOOLS_DESKTOP_RUNTIME === '1');

function sendError(message, statusCode = 400, code = 'EXPEDITE_WELINK_INVALID') {
    return Object.assign(new Error(message), { statusCode, code });
}

/** 页面据此决定按钮显不显示、能不能点。visible=false 时页面完全不显示按钮（非桌面版、外网、非默认租户）。 */
async function status({ refresh = false } = {}) {
    if (!isDesktop()) return { visible: false, ready: false, reason: 'NOT_DESKTOP' };
    if (!runner.tenantAllowed()) return { visible: false, ready: false, reason: 'TENANT' };
    const net = await network.checkIntranet({ refresh });
    if (!net.intranet) return { visible: false, ready: false, reason: 'NOT_INTRANET' };
    const install = await runner.detect({ refresh });
    if (!install.available) return { visible: true, ready: false, loggedIn: false, reason: 'NOT_INSTALLED', hint: install.hint || 'welink-cli 不可用' };
    let auth;
    try {
        auth = await runner.ensureLoggedIn({ refresh }); // 未登录时先借本机 WeLink PC 静默登录，不用再去首页点一下
    } catch (error) {
        auth = { loggedIn: null, error: error.message };
    }
    const loggedIn = auth.loggedIn === true;
    return {
        visible: true,
        ready: loggedIn,
        loggedIn,
        uid: auth.uid || '',
        reason: loggedIn ? '' : 'NOT_LOGGED_IN',
        hint: loggedIn ? '' : auth.autoLogin?.needScan
            ? 'WeLink CLI 需要扫码登录：本机 WeLink 未登录或会话已失效，请先登录 WeLink PC，或在首页左下角账号区「扫码登录」，然后刷新本页'
            : (auth.error || auth.autoLogin?.error ? `${LOGIN_HINT}（${String(auth.error || auth.autoLogin.error).slice(0, 120)}）` : LOGIN_HINT)
    };
}

const text = (value, label) => {
    if (typeof value !== 'string' || !value.trim()) throw sendError(`${label}不能为空`);
    if (value.length > MAX_TEXT) throw sendError(`${label}过长（最多 ${MAX_TEXT} 字）`);
    return value;
};
const accounts = (list, label) => {
    if (!Array.isArray(list) || list.length > MAX_TARGETS) throw sendError(`${label}无效`);
    return [...new Set(list.map(item => String(item || '').trim()).filter(Boolean))].map(item => {
        if (!ACCOUNT_RE.test(item)) throw sendError(`${label}里有无效的工号或邮箱：${item.slice(0, 40)}`);
        return item;
    });
};
function attachment(input, maxBytes, label) {
    if (!input) return null;
    if (typeof input.data !== 'string' || input.data.length > 4 * Math.ceil(maxBytes / 3)) throw sendError(`${label}过大`);
    const bytes = Buffer.from(input.data, 'base64');
    if (!bytes.length || bytes.length > maxBytes) throw sendError(`${label}过大或为空`);
    const ext = String(path.extname(String(input.name || ''))).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8);
    return { bytes, ext };
}

/** 校验并整理页面传来的发送计划。 */
function parsePlan(body = {}) {
    const plan = { single: [], groups: null, email: null, meet: null, image: null, file: null };
    if (body.single !== undefined) {
        if (!Array.isArray(body.single) || body.single.length > MAX_TARGETS) throw sendError('单聊接收人无效');
        plan.single = body.single.map(item => {
            const to = String(item?.to || '').trim();
            if (!ACCOUNT_RE.test(to)) throw sendError(`单聊接收人工号无效：${to.slice(0, 40)}`);
            return { to, text: text(item.text, `发给 ${to} 的内容`) };
        });
    }
    if (body.groups) {
        if (!Array.isArray(body.groups.ids) || body.groups.ids.length > 50) throw sendError('群聊列表无效');
        const ids = [...new Set(body.groups.ids.map(id => String(id || '').trim()).filter(Boolean))];
        for (const id of ids) if (!GROUP_RE.test(id)) throw sendError(`群聊 ID 无效：${id.slice(0, 40)}`);
        if (ids.length) plan.groups = { ids, text: text(body.groups.text, '群聊内容') };
    }
    if (body.email) {
        const users = accounts(body.email.users, '邮件收件人');
        if (users.length) plan.email = { users, subject: text(body.email.subject, '邮件主题').slice(0, 300), body: text(body.email.body, '邮件正文') };
    }
    if (body.meet) {
        const users = accounts(body.meet.users, '日程参会人');
        if (users.length) {
            if (!TIME_RE.test(String(body.meet.start || '')) || !TIME_RE.test(String(body.meet.end || ''))) throw sendError('日程时间格式无效');
            plan.meet = {
                users, subject: text(body.meet.subject, '日程主题').slice(0, 300), start: body.meet.start, end: body.meet.end,
                location: String(body.meet.location || '线上会议').slice(0, 100), body: text(body.meet.body, '日程正文')
            };
        }
    }
    plan.image = attachment(body.image, MAX_IMAGE_BYTES, '报表图片');
    plan.file = attachment(body.file, MAX_FILE_BYTES, '报表 Excel');
    const total = plan.single.length + (plan.groups?.ids.length || 0) + (plan.email ? 1 : 0) + (plan.meet ? 1 : 0);
    if (!total) throw sendError('没有可发送的内容：请先在「配置高级分发策略」里分配接收人，并至少打开一个通道');
    return plan;
}

// runner 已把非 0 退出码和 JSON 里的 success:false 判为失败
const failed = result => !result.ok;
const errorOf = result => String(result.error || result.text || '发送失败').replace(/\s+/g, ' ').slice(0, 300);

// 邮件 / 日历缺 Exchange 配置时 runner 会自动 autodiscover 并重试，成功后在这一步附带说明
const withAutodiscover = (note, result) => (result.autodiscovered
    ? { ...note, info: `已自动配置邮箱服务器（${result.autodiscovered}）` }
    : note);

async function resolveMails(users, cancelled) {
    const mails = [];
    const missing = [];
    for (const user of users) {
        if (cancelled()) break;
        if (user.includes('@')) { mails.push(user); continue; }
        const result = await runner.run(['search', 'person', '--text', user], { timeoutMs: 30000 });
        const mail = result.ok ? result.json?.search_cli_person?.data?.[0]?.personMail : '';
        if (mail) mails.push(String(mail)); else missing.push(user);
    }
    return { mails: [...new Set(mails)], missing };
}

/**
 * 逐条执行发送计划，每一步通过 onEvent 回报：
 *   { type: 'start', total } → { type: 'step', channel, target, ok, error? } × N → { type: 'done', total, sent, failed, cancelled }
 * isCancelled() 为 true（页面断开）时不再发后面的。
 */
async function send(plan, { onEvent = () => {}, isCancelled = () => false } = {}) {
    const state = await status({ refresh: true });
    if (!state.visible) throw sendError('WeLink 一键发送只在桌面版内网环境可用', 403, 'EXPEDITE_WELINK_UNAVAILABLE');
    if (!state.ready) throw sendError(state.hint || LOGIN_HINT, 409, 'WELINK_CLI_NOT_LOGGED_IN');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `expedite-welink-${crypto.randomBytes(3).toString('hex')}-`));
    const imagePath = plan.image ? path.join(dir, `report${plan.image.ext || '.png'}`) : '';
    const filePath = plan.file ? path.join(dir, `report${plan.file.ext || '.xlsx'}`) : '';
    if (plan.image) fs.writeFileSync(imagePath, plan.image.bytes);
    if (plan.file) fs.writeFileSync(filePath, plan.file.bytes);

    const total = plan.single.length + (plan.groups?.ids.length || 0) + (plan.email ? 1 : 0) + (plan.meet ? 1 : 0);
    const counts = { sent: 0, failed: 0 };
    const step = (channel, target, ok, error = '', extra = {}) => {
        counts[ok ? 'sent' : 'failed'] += 1;
        onEvent({ type: 'step', channel, target, ok, ...(error ? { error } : {}), ...extra });
    };
    // 正文发出去后，附件失败只记为提醒，不算这一条失败
    const sendMedia = async (base) => {
        const warnings = [];
        if (imagePath) {
            const r = await runner.run([...base, '--text', '[Image Attachment]', '--image', imagePath]);
            if (failed(r)) warnings.push(`图片：${errorOf(r)}`);
        }
        if (filePath) {
            const r = await runner.run([...base, '--text', '[File Attachment]', '--file', filePath]);
            if (failed(r)) warnings.push(`Excel：${errorOf(r)}`);
        }
        return warnings;
    };

    onEvent({ type: 'start', total });
    try {
        for (const item of plan.single) {
            if (isCancelled()) break;
            const result = await runner.run(['im', 'send-to-user', '--receiver', item.to, '--text', item.text]);
            if (failed(result)) { step('single', item.to, false, errorOf(result)); continue; }
            const warnings = await sendMedia(['im', 'send-to-user', '--receiver', item.to]);
            step('single', item.to, true, '', warnings.length ? { warning: warnings.join('；') } : {});
        }
        for (const id of plan.groups?.ids || []) {
            if (isCancelled()) break;
            const result = await runner.run(['im', 'send-to-group', '--group-id', id, '--text', plan.groups.text]);
            if (failed(result)) { step('group', id, false, errorOf(result)); continue; }
            const warnings = await sendMedia(['im', 'send-to-group', '--group-id', id]);
            step('group', id, true, '', warnings.length ? { warning: warnings.join('；') } : {});
        }
        if (plan.email && !isCancelled()) {
            const { mails, missing } = await resolveMails(plan.email.users, isCancelled);
            const note = missing.length ? { warning: `没查到邮箱：${missing.join('、')}` } : {};
            if (!mails.length) step('email', plan.email.users.join(','), false, '没有解析到任何收件人邮箱', note);
            else {
                const result = await runner.runMailbox(['mail', 'send', '--to', mails.join(','), '--subject', plan.email.subject, '--body', plan.email.body], { uid: state.uid });
                step('email', mails.join(','), !failed(result), failed(result) ? errorOf(result) : '', withAutodiscover(note, result));
            }
        }
        if (plan.meet && !isCancelled()) {
            const { mails, missing } = await resolveMails(plan.meet.users, isCancelled);
            const note = missing.length ? { warning: `没查到邮箱：${missing.join('、')}` } : {};
            if (!mails.length) step('meet', plan.meet.users.join(','), false, '没有解析到任何参会人邮箱', note);
            else {
                const result = await runner.runMailbox(['calendar', 'create', '--subject', plan.meet.subject, '--start', plan.meet.start, '--end', plan.meet.end,
                    '--location', plan.meet.location, '--attendee', mails.join(','), '--body', plan.meet.body], { uid: state.uid });
                const bad = failed(result) || /error|failed/i.test(result.text || '');
                step('meet', mails.join(','), !bad, bad ? errorOf(result) : '', withAutodiscover(note, result));
            }
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
    const done = { type: 'done', total, sent: counts.sent, failed: counts.failed, cancelled: isCancelled() };
    onEvent(done);
    return done;
}

function setOverridesForTest(next = {}) { overrides = next; }

module.exports = { status, parsePlan, send, LOGIN_HINT, setOverridesForTest };
