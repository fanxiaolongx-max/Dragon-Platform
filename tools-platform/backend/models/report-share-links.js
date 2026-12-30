// 报表文件的限时免登录下载链接（一键催办发给同事的 Excel / 图片）。
// 链接只对一个文件有效，带到期时间和 HMAC 签名，改任何一处都会失效；只接受内网直接访问，经公网隧道进来的一律拒绝。
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const tenant = require('./tenant-context');

const PUBLIC_PATH = '/api/public/report-file';
const ALLOWED_DAYS = [1, 3, 7, 15, 30];
const DAY_MS = 24 * 60 * 60 * 1000;
// 只放行随快照保存的报表文件（<快照编号>_<月份>.xlsx/.png），手工调整的附件不在内
const FILE_PATTERN = /^(?!manual-adjust-)[\w-]{1,160}_\d{1,2}\.(?:xlsx|png)$/;

let signingKey = null;
function key() {
    if (signingKey) return signingKey;
    const file = path.join(tenant.BASE_DATA_DIR, 'report-share-links.key');
    try {
        const saved = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
        if (saved.length >= 32) return (signingKey = saved);
    } catch (_error) { /* 首次生成 */ }
    const fresh = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, fresh.toString('base64'), { mode: 0o600 });
    return (signingKey = fresh);
}
const sign = (tenantId, file, expires) => crypto.createHmac('sha256', key()).update(`${tenantId}\n${file}\n${expires}`).digest('hex').slice(0, 40); // 只含数字和字母，聊天软件识别链接时不会截断

const cleanIp = ip => String(ip || '').replace(/^::ffff:/i, '').trim();
function isIntranetIp(value) {
    const ip = cleanIp(value);
    if (ip === '::1') return true;
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    return parts[0] === 127 || parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168);
}
/** 公网隧道的请求也来自本机地址，但会带来源头：带了代理头且来源不是内网就不算内网访问 */
function fromIntranet(req) {
    if (!isIntranetIp(req.socket?.remoteAddress)) return false;
    if (req.headers['cf-ray'] || req.headers['cf-connecting-ip']) return false;
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map(item => item.trim()).filter(Boolean);
    return forwarded.every(isIntranetIp);
}

function fileFromPath(value) {
    const match = /^\/api\/db\/images\/([^/?#]+)$/.exec(String(value || ''));
    return match && FILE_PATTERN.test(match[1]) ? match[1] : '';
}

function createPath(tenantId, file, days, now = Date.now()) {
    if (!FILE_PATTERN.test(file) || !ALLOWED_DAYS.includes(days)) return '';
    const expires = Math.floor((now + days * DAY_MS) / 1000).toString(36);
    const team = tenantId === tenant.DEFAULT_TENANT_ID ? '' : `&team=${encodeURIComponent(tenantId)}`;
    return `${PUBLIC_PATH}/${file}?token=${expires}.${sign(tenantId, file, expires)}${team}`;
}

function verify(tenantId, file, token, now = Date.now()) {
    const [expires, signature, extra] = String(token || '').split('.');
    if (!FILE_PATTERN.test(file) || !/^[0-9a-z]{1,10}$/.test(expires || '') || !signature || extra !== undefined) return 'invalid';
    const expected = Buffer.from(sign(tenantId, file, expires));
    const actual = Buffer.from(signature);
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return 'invalid';
    return parseInt(expires, 36) * 1000 > now ? 'ok' : 'expired';
}

/** 别人能打开的内网地址：本页就是用内网地址打开的直接用；用 127.0.0.1 打开的换成本机内网 IP */
async function shareOrigin(req) {
    const host = String(req.headers.host || '');
    if (/^[\w.-]+(?::\d+)?$/.test(host) && !/^(?:localhost|127\.)/i.test(host)) return `${req.protocol}://${host}`;
    const lan = await require('./lan-share').availability().catch(() => null);
    return lan?.available ? lan.url : '';
}

/** 需登录（挂在 /api/db 下）：把报表文件地址换成限时免登录链接 */
async function handleCreate(req, res) {
    req.suppressResponseLog = true;
    res.setHeader('Cache-Control', 'no-store');
    const days = Number(req.query.days);
    if (!ALLOWED_DAYS.includes(days)) return res.status(400).json({ error: '有效期只能是 1、3、7、15 或 30 天' });
    const links = {};
    const origin = fromIntranet(req) ? await shareOrigin(req) : '';
    if (origin) {
        for (const item of [].concat(req.query.path || []).slice(0, 4)) {
            const file = fileFromPath(item);
            if (file) links[item] = origin + createPath(tenant.getTenantId(), file, days);
        }
    }
    res.json({ days, links });
}

function page(res, status, title, detail) {
    res.status(status).type('html').send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:16px/1.7 system-ui,sans-serif;max-width:460px;margin:18vh auto;padding:0 24px;color:#16324a"><h1 style="font-size:20px">${title}</h1><p>${detail}</p></body></html>`);
}

/** 免登录下载（必须挂在登录校验之前） */
function publicRouter() {
    const router = express.Router();
    router.get('/:file', (req, res) => {
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        if (!fromIntranet(req)) return page(res, 403, '只能在公司内网打开', '请连接公司内网后再打开这个链接。<br>This link only works on the company intranet.');
        const file = String(req.params.file || '');
        const tenantId = String(req.query.team || tenant.DEFAULT_TENANT_ID);
        const state = verify(tenantId, file, req.query.token);
        if (state === 'expired') return page(res, 410, '下载链接已过期', '请联系发送人重新发送。<br>This link has expired. Please ask the sender for a new one.');
        if (state !== 'ok') return page(res, 403, '下载链接无效', '链接可能没有复制完整，请从原消息重新打开。<br>This link is invalid or incomplete.');
        const target = path.join(tenant.getReportDataDir(tenantId), 'images', file);
        const options = file.endsWith('.xlsx') ? { headers: { 'Content-Disposition': `attachment; filename="Report_${file}"` } } : {};
        res.sendFile(target, { ...options, cacheControl: false, dotfiles: 'allow' }, error => {
            if (error && !res.headersSent) page(res, 404, '报表文件已不存在', '请联系发送人重新生成。<br>The report file no longer exists.');
        });
    });
    return router;
}

module.exports = { ALLOWED_DAYS, PUBLIC_PATH, createPath, fromIntranet, handleCreate, publicRouter, verify };
