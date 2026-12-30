// 桌面版激活窗口的「发邮件申请 License」：按当前网络选收件人，自动写好机器码等信息。
// 启动早期（后端未启动）就会用到，只依赖轻量模块。
const { readConfig, requestEmail } = require('./f12-license-desktop');

const MAX_MAILTO_LENGTH = 1900; // Windows 打开外部链接上限约 2081 字符
const OS_NAMES = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
const clean = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);

function buildMail({ machine, applicantName, applicantNote, clientVersion, adminUrl, now = new Date() }) {
    const applicant = clean(applicantName, 40);
    const note = clean(applicantNote, 200);
    if (!applicant) throw Object.assign(new Error('请填写申请人'), { code: 'APPLICANT_REQUIRED' });
    if (!machine || !machine.machineCode) throw Object.assign(new Error('本机设备信息尚未就绪'), { code: 'MACHINE_UNAVAILABLE' });
    const link = `${adminUrl}?${new URLSearchParams({ view: 'issue', label: applicant, machine: machine.machineCode })}`;
    const compose = (noteText, withLink) => [
        '您好，申请 Dragon Claw 桌面版 License，信息如下：',
        '',
        `申请人：${applicant}`,
        `备注：${noteText || '无'}`,
        `电脑：${machine.host || '-'}（${OS_NAMES[machine.platform] || machine.platform || '-'}）`,
        `软件版本：${clientVersion || '-'}`,
        `申请时间：${now.toLocaleString('zh-CN')}`,
        '机器码：',
        machine.machineCode,
        ...(withLink ? ['', `管理员签发入口：${link}`] : [])
    ].join('\n');
    return { subject: `[Dragon Claw License 申请] ${applicant}`, body: compose(note, true), variants: [compose(note, true), compose(note.slice(0, 40), true), compose(note.slice(0, 40), false)] };
}

function toMailto(email, mail) {
    const urls = mail.variants.map(body => `mailto:${email}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}`);
    return urls.find(url => url.length <= MAX_MAILTO_LENGTH) || urls[urls.length - 1];
}

async function prepare(form) {
    const config = readConfig();
    const mail = buildMail({ ...form, adminUrl: config.licenseAdminUrl });
    const email = await requestEmail(config, true);
    return { email, url: toMailto(email, mail), text: `收件人：${email}\n主题：${mail.subject}\n\n${mail.body}` };
}

module.exports = { MAX_MAILTO_LENGTH, buildMail, prepare, toMailto };
