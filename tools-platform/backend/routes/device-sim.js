'use strict';
// 网页版卡片：网页本身（/card/）、登录（/api/device/web）、程序下载（/api/device/sim）。
// 登录见 models/device-web.js，程序见 models/device-sim.js，协议见 docs/device-voice.md。
const express = require('express');
const fs = require('fs');
const path = require('path');
const { getPublicUrl } = require('../models/device-hello');
const { versionAssetUrls } = require('../models/asset-versioning');
const store = require('../models/device-sim');
const web = require('../models/device-web');
const { deviceRoute } = require('./device-library');

const fail = (res, status, code, error) => res.status(status).json({ code, error });

/**
 * /card/、/gate/ 和 /hid/：里面没有任何私人内容，不用登录；每次打开都核对有没有新的。
 * private 是给 Cloudflare 看的：只写 no-cache 会被它改成缓存 4 小时，新页面就配上了旧样式。
 */
const pageHeaders = res => { res.setHeader('Cache-Control', 'private, no-cache'); res.setHeader('Referrer-Policy', 'no-referrer'); };
const createPageRouter = (directory = path.join(__dirname, '../../frontend/card')) => express.static(directory, { setHeaders: pageHeaders });
/** /gate/ 和 /hid/：样式和脚本的地址带上内容的指纹，已经存在手机里的旧文件也用不上了。 */
function createGatePageRouter(directory = path.join(__dirname, '../../frontend/gate')) {
    const router = express.Router();
    router.get(['/', '/index.html'], async (req, res, next) => {
        if (!req.originalUrl.split('?')[0].endsWith('/') && req.path === '/') return next();   // /gate 先转到 /gate/
        try {
            const html = await fs.promises.readFile(path.join(directory, 'index.html'), 'utf8');
            pageHeaders(res); res.type('html').send(versionAssetUrls(html, { publicDir: path.dirname(directory), baseDir: directory }));
        } catch (error) { next(error); }
    });
    router.use(createPageRouter(directory));
    return router;
}

function createDeviceRouter({ keys = require('../models/device-keys-repository'), publicUrl = getPublicUrl } = {}) {
    const router = express.Router();
    router.post('/web/challenge', (_req, res) => res.set('Cache-Control', 'no-store').json({ nonce: web.challenge() }));
    router.post('/web/open', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            const { nonce, signature } = req.body || {};
            const keyHash = typeof nonce === 'string' && typeof signature === 'string' ? web.redeem({ nonce, signature }, await keys.activeKeyHashes()) : null;
            const pass = keyHash && await keys.openWeb({ keyHash });
            if (!pass) return fail(res, 401, 'DEVICE_WEB_REFUSED', '没有认出这张卡片，请刷新网页再试');
            res.json({ ...pass, publicUrl: await publicUrl() });
        } catch (error) {
            console.error('[device] web open failed:', error.message);
            fail(res, 500, 'DEVICE_WEB_ERROR', '登录没有成功');
        }
    });
    const route = deviceRoute(keys);
    // 快到期时换一张新的
    router.post('/web/renew', route(async ({ res, device, username }) => {
        const pass = device.web && await keys.openWeb({ id: web.cardOf(device.id), username });
        if (!pass) return fail(res, 401, 'DEVICE_WEB_REFUSED', '请重新打开');
        res.json({ ...pass, name: device.name, publicUrl: await publicUrl() });
    }));
    router.get('/sim', route(async ({ res }) => {
        const info = await store.current();
        if (!info) return fail(res, 404, 'SIM_NONE', '还没有发布网页版卡片');
        res.json({ version: info.version, core: info.core, art: info.art, apps: info.apps });
    }));
    router.get('/sim/:sha256', route(async ({ req, res }) => {
        const file = store.fileOf(req.params.sha256), art = (await store.current())?.art?.sha256 === req.params.sha256;
        await new Promise((resolve, reject) => {
            if (!file) return resolve(fail(res, 404, 'SIM_UNKNOWN', '没有这个文件'));
            // 名字就是内容，存在浏览器里不会过时
            res.sendFile(file, { cacheControl: false, headers: { 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Type': art ? 'application/json' : 'application/wasm' } }, error => {
                if (error?.code === 'ENOENT') { res.removeHeader('Content-Type'); resolve(fail(res, 404, 'SIM_UNKNOWN', '没有这个文件')); }
                else if (error && !res.headersSent) reject(error); else resolve();
            });
        });
    }));
    return router;
}

/** 已登录的账号打开自己的网页版卡片：没说哪台就用最近用过的那台。挂在 /api/device-web。 */
function createOwnerRouter({ keys = require('../models/device-keys-repository') } = {}) {
    const router = express.Router();
    router.post('/', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            if (!req.user?.username) return fail(res, 401, 'AUTH_REQUIRED', '请先登录');
            const mine = (await keys.listKeys(req.user.username)).filter(item => !item.revoked && !item.disabled && item.kind !== 'glasses')
                .sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
            const device = req.body?.id ? mine.find(item => item.id === req.body.id) : mine[0];
            const pass = device && await keys.openWeb({ id: device.id, username: req.user.username });
            if (!pass) return fail(res, 404, 'DEVICE_NONE', '还没有配对过卡片，请先在 设置 › 硬件设备 里配对');
            res.json({ ...pass, name: device.name });
        } catch (error) {
            console.error('[device] web open failed:', error.message);
            fail(res, 500, 'DEVICE_WEB_ERROR', '打不开网页版卡片');
        }
    });
    return router;
}

/** 登录的账号看自己的卡片有没有开着传送门或键鼠遥控；口令只给卡片的主人。挂在 /api/device-gate。 */
function createGateRouter({ keys = require('../models/device-keys-repository'), gate = require('../models/device-gate'), hid = require('../models/device-hid') } = {}) {
    const router = express.Router();
    router.get('/', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        if (!req.user?.username) return fail(res, 401, 'AUTH_REQUIRED', '请先登录');
        try {
            const cards = (await keys.listKeys(req.user.username)).filter(item => !item.revoked && !item.disabled && item.kind !== 'glasses').length;
            res.json({ cards, gates: gate.mine(req.user.username), hids: hid.mine(req.user.username) });
        } catch (error) { console.error('[device] gate list failed:', error.message); fail(res, 500, 'DEVICE_GATE_ERROR', '查不到传送门'); }
    });
    return router;
}

module.exports = { createPageRouter, createGatePageRouter, createDeviceRouter, createOwnerRouter, createGateRouter };
