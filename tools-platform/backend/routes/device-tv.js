'use strict';
// 网页右下角的电视小窗（frontend/js/home/tv-window.js）：频道、画面、卡片正在看什么、遥控卡片。挂在 /api/device-tv，要登录，只管本人的卡片。
const express = require('express');
const { urlOf, createTvWeb } = require('../models/device-tv-web');

function createRouter({ keys = require('../models/device-keys-repository'), tv = require('../models/device-tv'), radio = require('../models/device-app-data'), habits = require('../models/device-tv-habits'), remote = require('../models/device-tv-remote').shared, ear = require('../models/device-tv-ear').shared, web = createTvWeb() } = {}) {
    const router = express.Router();
    const answer = work => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try {
            if (!req.user?.username) return res.status(401).json({ code: 'AUTH_REQUIRED', error: '请先登录' });
            await work(req, res, req.user.username);
        } catch (error) {
            if (!error.statusCode) console.error('[device] tv window failed:', error.message);
            if (!res.headersSent && !res.destroyed) res.status(error.statusCode || 500).json({ code: error.code || 'DEVICE_TV_ERROR', error: error.statusCode ? error.message : '电视打不开' });
        }
    };
    const none = (status, code, message) => { throw Object.assign(new Error(message), { statusCode: status, code }); };
    const cardsOf = async username => (await keys.listKeys(username)).filter(item => !item.revoked && !item.disabled && item.kind !== 'glasses')
        .sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
    const stateOf = card => ({ id: card.id, name: card.name, ...remote.state(card.id) });

    router.get('/radio', answer(async (req, res, username) => {
        const mine = await cardsOf(username);
        const cards = mine.map(card => ({ id: card.id, name: card.name, watching: remote.listening(card.id) }));
        res.json({ cards, ...(req.query.state === '1' ? {} : { channels: mine.length ? radio.radioChannels() : [] }) });
    }));
    router.get('/radio/live/:id', answer(async (req, res, username) => {
        if (!(await cardsOf(username)).length) none(404, 'DEVICE_NONE', '没有已连接的卡片');
        const found = radio.station(req.params.id) || none(404, 'STATION_UNKNOWN', '没有这个电台');
        await web.relay(found[4], { user: username, res });
    }));

    // ?state=1 只要卡片的状态：开着小窗时隔一两秒问一次
    router.get('/', answer(async (req, res, username) => {
        const mine = await cardsOf(username), cards = mine.map(stateOf);
        if (req.query.state === '1' || !mine.length) return res.json({ cards, ...(mine.length ? {} : { channels: [] }) });
        const { channels } = await tv.settings(username);
        const order = habits.lastOrder(mine[0].id) || [], rank = id => { const at = order.indexOf(id); return at < 0 ? order.length : at; };   // 和卡片上的顺序一样
        const sorted = channels.map((item, n) => [item, n]).sort((a, b) => rank(a[0][0]) - rank(b[0][0]) || a[1] - b[1]).map(([item]) => item);
        res.json({ cards, channels: sorted.map(([id, name, url]) => ({ id, name, ...(/\.m3u8(?:$|\?)/i.test(url) ? { direct: url } : {}) })) });
    }));
    router.get('/live/:id', answer(async (req, res, username) => {
        const found = tv.channel(req.params.id, (await tv.settings(username)).channels) || none(404, 'CHANNEL_UNKNOWN', '没有这个频道');
        await web.relay(found[2], { user: username, res, whole: true });
    }));
    router.get('/media', answer((req, res, username) => web.relay(urlOf(username, req.query), { user: username, res, range: /^bytes=\d*-\d*$/.test(req.headers.range || '') ? req.headers.range : '' })));
    router.get('/part/:key/:name', answer(async (req, res) => {
        const file = web.part(req.params.key, req.params.name);
        res.type('video/mp2t').sendFile(file, error => { if (error && !res.headersSent) res.status(404).end(); });
    }));
    // 卡片放到哪一句，小窗拿去对齐声音；没在放这个台时是 {}
    router.get('/:card/sound', answer(async (req, res, username) => {
        const card = (await cardsOf(username)).find(item => item.id === req.params.card) || none(404, 'DEVICE_NONE', '没有这张卡片');
        res.json(ear.read(card.id, req.query.id) || {});
    }));
    // 小窗收到的一小段声音（MP4），问是卡片的第几毫秒；没找到时是 {}
    router.post('/:card/sound', express.raw({ type: 'application/octet-stream', limit: '5mb' }), answer(async (req, res, username) => {
        const card = (await cardsOf(username)).find(item => item.id === req.params.card) || none(404, 'DEVICE_NONE', '没有这张卡片');
        if (!Buffer.isBuffer(req.body) || !req.body.length) none(400, 'TV_SOUND_BAD', '没有收到声音');
        res.json(await ear.find(card.id, req.query.id, req.body) || {});
    }));
    // { what: 'tv', id } 换台（没在看就打开电视）、{ what: 'vol', by: 1 | -1 }、{ what: 'off' }
    router.post('/:card', answer(async (req, res, username) => {
        const card = (await cardsOf(username)).find(item => item.id === req.params.card) || none(404, 'DEVICE_NONE', '没有这张卡片');
        const { what, id, by } = req.body || {};
        if (what === 'tv') { if (!tv.channel(id, (await tv.settings(username)).channels)) none(404, 'CHANNEL_UNKNOWN', '没有这个频道'); }
        else if (what === 'vol' ? ![1, -1].includes(by) : what !== 'off') none(400, 'TV_COMMAND_BAD', '不认识这个操作');
        await remote.command(card.id, { what, id, by });
        res.json({ card: stateOf(card) });
    }));
    return router;
}

module.exports = { createRouter };
